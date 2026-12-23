import test from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname,resolve,isAbsolute} from 'node:path'
import {mkdtemp,rm,writeFile,readFile,rename,utimes,stat,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {bindExternal,checkExternalPath,externalStatus,verifiedExternal} from './external.js'
import {render} from './render/index.js'
import {preflight} from './preflight.js'
import {create,applyOps,validate,manualCheck,summary,page} from './score.js'
import {exportScore,importScore} from './formats/index.js'
import {Workspace} from './workspace.js'

const rate=48000
const catalog={a2:false,voices:[],ffmpeg:true,instruments:[{id:'builtin',kinds:['vocal','keys'],available:true}]}
function wav(hz=330,sr=rate){
  const b=Buffer.alloc(44+sr*2)
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(sr*2,40)
  for(let i=sr/4;i<sr/2;i++)b.writeInt16LE(Math.round(10000*Math.sin(i*2*Math.PI*hz/sr)),44+2*i)
  return b
}
async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),'eac-external-')),workspace=await mkdtemp(join(dir,'project-'))
  t.after(async()=>{assert.equal(dirname(dir),resolve(tmpdir()));assert.ok(dir.startsWith(join(tmpdir(),'eac-external-')));await rm(dir,{recursive:true,force:true})})
  const path=join(workspace,'人声.wav'),p=create({title:'冻结',kinds:['vocal','keys'],bpm:120,bars:1})
  applyOps(p,[{op:'write',track:'vocal',notes:[[0,480,60,90,'你'],[480,360,62,95,'好']]}])
  const v=p.tracks[0]
  v.voice='unknown';await writeFile(path,wav(),{flag:'wx'})
  const bind=async(shift=0)=>{v.externalVocal=await bindExternal(workspace,p,v,path,shift,'测试歌手')}
  const opts={workspace,catalog,vocalMode:'a2',mode:'vocal',bitDepth:32,cacheDir:join(workspace,'cache')}
  let index=0
  const mix=extras=>render(p,{...opts,dir:join(workspace,'out'+index++),...extras})
  return {p,v,dir,workspace,path,bind,opts,mix}
}
async function energy(path,start,end){
  const data=await readFile(path),base=data.indexOf(Buffer.from('data'))+8
  let n=0;for(let i=Math.round(start*rate);i<Math.round(end*rate);i++)n+=data.readFloatLE(base+i*8)**2
  return n/((end-start)*rate)
}
test('score freezes one lane only; mixer/ids are independent, musical edits invalidate, undo restores',async t=>{
  const {p,v,workspace,path,bind}=await setup(t)
  assert.equal(externalStatus(p,v),'none');await bind()
  assert.equal(isAbsolute(v.externalVocal.path),false);assert.equal(v.externalVocal.duration,1);assert.equal(v.externalVocal.channels,1)
  assert.equal(externalStatus(p,v),'current');assert.equal(await verifiedExternal(workspace,p,v),path)
  p.title='改名';p.master=-1;v.gain=-4;v.pan=.5;v.fx.reverb=.4;v.automation=[[0,1],[120,-2]];v.notes[0].hand=true
  v.name='改名';v.mute=true;v.solo=true;v.notes[0].id='changed'
  applyOps(p,[{op:'write',track:'keys',notes:[[0,500,60]]}])
  assert.equal(summary(p).tracks[0].externalVocal.status,'current');assert.equal(page(p,{track:'vocal'}).externalVocal.status,'current')
  for(const patch of [{lyric:'我'},{start:4},{velocity:100},{key:55},{duration:450},{pinyin:'ni'},{bend:[[10,42]]},{phonemes:[{symbol:'zh/i',ticks:480}]},{vocalCurves:{gain:[[0,-3]]}},{consonant:55},{tail_cents:10}]){
    const n=structuredClone(v);Object.assign(n.notes[0],patch);assert.equal(externalStatus(p,n),'stale')
  }
  for(const patch of [{id:'other'},{voice:'qixuan'},{role:'warm'},{transpose:1},{tuningCents:2},{performance:{attack:'firm'}},{notes:[]}])assert.equal(externalStatus(p,{...v,...patch}),'stale')
  for(const patch of [{bpm:118},{tempo:[{tick:240,bpm:118}]},{beats:5}])assert.equal(externalStatus({...p,...patch},v),'stale')
  const changed=structuredClone(p);changed.tracks[0].externalVocal.offsetSeconds=.12
  assert.throws(()=>manualCheck(p,changed),/绑定/)
  for(const format of ['eamusic','json']){
    const f=await exportScore(p,{dir:workspace,format}),q=await importScore(f.path)
    validate(q);assert.deepEqual(q.tracks[0].externalVocal,v.externalVocal);assert.equal(externalStatus(q,q.tracks[0]),'current')
  }
  assert.deepEqual(await readFile(path),wav())
})
test('AI changes a bound Luo score, rejects old take, and lets the user associate a new WAV',async t=>{
  const {workspace,path}=await setup(t),w=new Workspace(workspace),sid='bound'
  const current=()=>w.status(sid,{}),run=(data,ui=false)=>w.run(sid,{id:current().id,revision:current().revision,...data},{ui})
  await run({action:'create',kinds:[],ops:[{op:'addTrack',kind:'vocal',singer:'洛天依',name:'甲'},{op:'write',track:'甲',notes:[[0,480,60,90,'你']]}]})
  const lane=current().project.tracks[0],track=lane.id
  await run({action:'bindVocal',track,path},true);assert.equal(current().bindings[track],'current')
  const op={op:'patch',track,notes:[[lane.notes[0].id,{lyric:'我'}]]}
  await assert.rejects(run({action:'edit',ops:[op]},true),/X Studio/)
  const result=await run({action:'edit',ops:[op]});assert.match(result.rebind,/重新导出/);assert.equal(current().bindings[track],'stale')
  const p=current().project;await assert.rejects(verifiedExternal(workspace,p,p.tracks[0]),/不同步/)
  const mix=await run({action:'edit',ops:[{op:'track',track,set:{gain:-3}}]});assert.equal(mix.rebind,undefined)
  const newPath=join(workspace,'新版.wav');await writeFile(newPath,wav(440))
  await run({action:'bindVocal',track,path:newPath},true);assert.equal(current().bindings[track],'current');assert.deepEqual(await readFile(path),wav())
})
test('switching one read-only Luo part unlinks only that WAV atomically, without touching the recording',async t=>{
  const {workspace,path}=await setup(t),w=new Workspace(workspace),sid='switch',voice='beike-0.6.0'
  w.library.catalog=async()=>({a2:true,voices:[{id:voice,available:true}]})
  const state=()=>w.status(sid,{}),run=data=>w.run(sid,{id:state().id,revision:state().revision,...data},{ui:true})
  await run({action:'create',kinds:[],ops:['甲','乙'].flatMap(name=>[{op:'addTrack',kind:'vocal',name,singer:'洛天依'},
    {op:'write',track:name,notes:[[0,480,60,99,'你',{bend:[[0,10],[240,35]],vocalCurves:{breathiness:[[0,2]]}}]]}])})
  const [a,b]=state().project.tracks
  for(const lane of [a,b])await run({action:'bindVocal',track:lane.id,path})
  const before=state(),cmd={action:'manageTrack',track:a.id,op:'source',source:{kind:'vocal',voice,role:'warm'}}
  assert.equal(before.guideOnly,false);await assert.rejects(run(cmd),/确认解除/)
  await assert.rejects(run({...cmd,confirmed:true,source:{kind:'vocal',voice:'unavailable'}}),/停用/)
  assert.deepEqual(state().project,before.project)
  await run({...cmd,confirmed:true});const after=state(),part=after.project.tracks[0]
  assert.equal(after.revision,before.revision+1);assert.equal(after.guideOnly,false)
  assert.deepEqual(after.bindings,{[b.id]:'current'});assert.deepEqual(after.project.tracks[1],before.project.tracks[1])
  assert.deepEqual(part.notes,a.notes);assert.equal(part.voice,voice);assert.equal(part.role,'warm');assert(!part.pendingSinger&&!part.externalVocal)
  assert.deepEqual(await readFile(path),wav());assert.deepEqual(w.load(w.check(sid,after.project),before.revision),before.project)
})
test('actual WAV mix: sample offsets, trim, silence padding, no A2 fallback, cache and fader',async t=>{
  const {p,v,mix,bind,opts,path}=await setup(t)
  await bind(.125);assert.equal((await preflight(p,opts)).ok,true)
  const a=await mix();assert.equal(a.tracks[0].engine,'external-vocal');assert.equal(a.cacheHits,0)
  assert.equal(a.analysis.duration,2);assert.match(a.notices[0].notice,/测试歌手/)
  assert.equal(await energy(a.path,0,.375),0);assert.equal(await energy(a.path,.625,2),0)
  const rms=await energy(a.path,.375,.625);assert.ok(rms>.01)
  v.gain=-6;const b=await mix();assert.equal(b.cacheHits,1);assert.ok(Math.abs(10*Math.log10(await energy(b.path,.375,.625)/rms)+6)<.01)
  await bind(-.125);const c=await mix();assert.equal(c.cacheHits,0);assert.equal(await energy(c.path,0,.125),0)
  assert.ok(await energy(c.path,.125,.375)>.001);assert.equal(await energy(c.path,.375,2),0)
  const part=await mix({range:[120,360]});assert.equal(part.analysis.duration,.25);assert.ok(await energy(part.path,0,.25)>.001)
  const clean=await mix({mode:'instrumental'});assert.equal(clean.tracks.length,1);assert.ok(clean.analysis.silent)
  const off=await mix({mode:'mix',vocalMode:'off'});assert.ok(off.analysis.silent)
  v.notes[0].lyric='他';assert.equal(externalStatus(p,v),'stale')
  assert.equal((await preflight(p,opts)).errors[0].code,'external-vocal');await assert.rejects(mix(),/不同步/)
  const guide=await mix({vocalMode:'guide'});assert.ok(guide.notices.some(x=>x.engine==='guide'));assert.equal(guide.tracks[0].engine,'builtin')
  v.notes[0].lyric='你';assert.equal((await mix()).cacheHits,1)
  const before=await stat(path);await writeFile(path,wav(440));await utimes(path,before.atime,before.mtime)
  await assert.rejects(mix(),/已变更/);assert.equal((await preflight(p,opts)).ok,false)
  await bind();assert.equal((await mix()).cacheHits,0)
  await rename(path,path+'.moved');await assert.rejects(mix(),/不可读/)
  assert.equal((await mix({vocalMode:'guide'})).analysis.silent,false)
})
test('SVIP3 vocal can freeze a 44.1 kHz WAV without losing imported note edits',async t=>{
  const {p,v,workspace,path,opts}=await setup(t)
  await writeFile(path,wav(330,44100))
  Object.assign(v.notes[0],{pinyin:'ni',consonant:46,bend:[[0,-30],[100,60],[399,-40]]})
  const source=await exportScore(p,{dir:workspace,format:'svip3'})
  const q=await importScore(source.path),lead=q.tracks.find(t=>t.kind==='vocal')
  const prior=structuredClone(lead.notes);assert.ok(prior[0].xs.pitch.length)
  lead.externalVocal=await bindExternal(workspace,q,lead,path,.125,'洛天依')
  assert.equal(lead.externalVocal.sampleRate,44100);assert.equal(externalStatus(q,lead),'current')
  const result=await render(q,{...opts,dir:join(workspace,'recalled')})
  assert.equal(await energy(result.path,0,.37),0);assert.ok(await energy(result.path,.38,.62)>.01)
  assert.deepEqual(lead.notes,prior)
  lead.notes[0].xs.pitch[0][1]+=1;assert.equal(externalStatus(q,lead),'stale')
})
test('pending singer is not a request to use another voice; attaching a WAV is an explicit transition',async t=>{
  const {p,v,workspace,path,mix,opts}=await setup(t)
  const before=structuredClone(p)
  v.voice='qixuan';v.pendingSinger='洛天依';validate(p)
  assert.throws(()=>manualCheck(before,p),/待回录/)
  assert.equal(page(p,{track:'vocal'}).pendingSinger,'洛天依');assert.equal(summary(p).tracks[0].pendingSinger,'洛天依')
  assert.equal(externalStatus(p,v),'none');const pending=await preflight(p,opts)
  assert.deepEqual(pending.errors.map(e=>e.code),['pending-singer'])
  await assert.rejects(mix(),/洛天依 待回录/)
  const guide={vocalMode:'guide'};assert.ok((await preflight(p,{...opts,...guide})).ok)
  assert.equal((await mix(guide)).tracks[0].engine,'builtin')
  const backing={vocalMode:'off',mode:'mix',selectedOnly:true};assert.ok((await preflight(p,{...opts,...backing})).ok)
  assert.equal((await mix(backing)).tracks.length,1)
  const q=structuredClone(p);q.tracks[1].pendingSinger='洛天依';assert.throws(()=>validate(q),/待回录/)
  v.externalVocal=await bindExternal(workspace,p,v,path);assert.throws(()=>validate(p),/共存/)
  delete v.pendingSinger;validate(p);assert.equal(externalStatus(p,v),'current')
  assert.equal((await mix()).tracks[0].engine,'external-vocal')
})
test('path, lock, malformed binding, stale or missing file, unsupported and silent sources fail closed',async t=>{
  const {dir,p,v,workspace,path,bind}=await setup(t)
  const other=join(dir,'outside.wav');await writeFile(other,wav())
  for(const bad of [other,'../outside.wav','other:stream.wav','//server/x.wav','evil.mp3','NUL.wav','x./y.wav'])assert.throws(()=>checkExternalPath(workspace,bad))
  await symlink(dir,join(workspace,'link'),'junction');assert.throws(()=>checkExternalPath(workspace,'link/outside.wav'),/链接/)
  await assert.rejects(bindExternal(workspace,p,v,path,0,'洛天依',AbortSignal.abort()),{name:'AbortError'})
  await assert.rejects(bindExternal(workspace,p,p.tracks[1],path),/歌声轨道/)
  v.locked=true;await assert.rejects(bind(),/解锁/);v.locked=false
  await assert.rejects(bind(-1),/无重叠/);await assert.rejects(bind(2),/无重叠/)
  await bind();for(const patch of [{version:2},{path:other},{path:'../x.wav'},{sha256:'bad'},{fingerprint:'bad'},{duration:-2},{offsetSeconds:NaN},{channels:7},{singer:''}]){
    const q=structuredClone(p);Object.assign(q.tracks[0].externalVocal,patch);assert.throws(()=>validate(q))
  }
  await writeFile(path,wav(0));await assert.rejects(bind(),/静音/)
  await writeFile(path,Buffer.alloc(128));await assert.rejects(bind(),/真实的 WAV/)
})
