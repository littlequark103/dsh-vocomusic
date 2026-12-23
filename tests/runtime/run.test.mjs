import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {Workspace} from '../workspace.js'
import {toolsFor} from '../index.js'
import {discover} from '../render/instruments.js'

async function fixture(t){
  const parent=fs.realpathSync(tmpdir()),root=fs.mkdtempSync(join(parent,'voco-run26-'))
  t.after(()=>{assert.equal(dirname(fs.realpathSync(root)),parent);assert.match(basename(root),/^voco-run26-\w+$/);fs.rmSync(root,{recursive:true})})
  const w=new Workspace(root),sid='s';w.library.catalog=()=>discover(root)
  const p=await w.run(sid,{action:'create',kinds:['guitar','bass'],bars:2,bpm:120,ops:[{op:'write',track:'guitar',notes:[[0,240,38,90],[480,240,64,80],[960,240,61,80]]}]})
  const ref={id:p.id,revision:p.revision},get=()=>w.status(sid,{}).project
  const tools=toolsFor((agent,a,ui,signal)=>w.run(sid,a,{ui,signal}))
  const invoke=async (name,a)=>JSON.parse(await tools.find(t=>t.name===name).execute(a,{agent:{}}))
  const run=(code,mode='read',extra={})=>invoke('music_run',{action:'run',mode,...ref,code,...extra})
  return {root,w,sid,ref,get,run,invoke}
}
function done(r){assert.equal(r.status,'done',r.error);return r.result}
test('direct transcription: existing agent action forwards only a validated options.stem',async()=>{
  const tools=toolsFor((_,a)=>a),ask=(name,args)=>tools.find(x=>x.name===name).execute(args,{agent:{}}).then(JSON.parse)
  const describe=await ask('music_knowledge',{action:'parameters',query:'transcribeBand'})
  assert.match(describe.items[0].parameters['options.stem'],/other.*混合参考/)
  const args={action:'transcribeBand',id:'song',revision:7,path:'take.wav'}
  for(const stem of ['guitar','piano','bass','vocals','drums','other']){
    assert.deepEqual(await ask('music_analyze',{...args,options:{stem}}),{...args,stem})
  }
  await assert.rejects(ask('music_analyze',{...args,options:{stem:'unknown'}}),/stem/)
  await assert.rejects(ask('music_analyze',{action:'bandSummary',options:{stem:'bass'}}),/stem/)
  assert.deepEqual(await ask('music_analyze',{...args,options:{parts:['bass']}}),{...args,parts:['bass']})
})
test('direct transcription: Music Runtime accepts stem, rejects ambiguous parts before processing and protects read mode',async t=>{
  const {run,get}=await fixture(t),before=get()
  assert.match((await run('return p.transcribe(stem="other")')).error,/只读/)
  for(const [options,why] of [['stem="strings"',/stem/],['stem="drums", parts=["bass"]',/parts/],['stem="guitar", separateOnly=True',/separateOnly/],['stem="other", device="cuda"',/cpu/i]]){
    assert.match((await run(`return p.transcribe(${options})`,'draft')).error,why)
  }
  assert.deepEqual(get(),before)
})
test('direct transcription: draft uses bundled Basic Pitch on a rendered mix, no isolated stems or score mutation',{
  skip:process.platform!=='win32'||process.arch!=='x64'||!fs.existsSync(new URL('../models/band/nmp.onnx',import.meta.url)),timeout:90000
},async t=>{
  const {run,get,invoke,ref}=await fixture(t),before=get()
  const [path,...r]=done(await run('a=p.render(bars=[1,1])\nr=p.transcribe(path=a.path,stem="other")\nreturn [a.path,r.mode,r.stem,r.parts,r.stems,r.cache.separation,r.device]','draft'))
  assert.deepEqual(r,['direct','other',['other'],[],null,'cpu'])
  const agent=done(await invoke('music_analyze',{action:'transcribeBand',...ref,path,options:{stem:'other'},wait:true}))
  assert.deepEqual([agent.mode,agent.stem,agent.parts,agent.stems,agent.cache.separation,agent.device],r)
  assert.equal(agent.cache.analysis,true);assert.deepEqual(get(),before)
})
test('music_run: inspect, mutate draft, commit once and reuse a bounded result',async t=>{
  const {get,run,ref}=await fixture(t),start=get()
  assert.equal(done(await run('return p.track("guitar").measure().total')),3)
  const program='g = p.track("guitar")\nfor n in g.notes:\n    if n.key < 40:\n        n.key += 12\n'
  assert.equal(done(await run(program+'return g.notes[0].key','draft')),50);assert.deepEqual(get(),start)
  const r=await run(program+'store("keys", [n.key for n in g.notes])\np.commit("修正")\nreturn g.summary()','commit')
  assert.equal(done(r).count,3);assert.equal(r.written,true);assert.equal(get().revision,2);ref.revision=2
  assert.deepEqual(done(await run('return load("keys")')),[50,64,61]);assert.equal(done(await run('return p.version(1).diff(p).changedNotes')),1)
  const big=done(await run('return range(3000)'));assert.ok(big.ref&&fs.existsSync(big.path))
  assert.deepEqual(done(await run(`return load("${big.ref}")[2:5]`)),[2,3,4])
})
test('read-only, partial edits, cancellation, stale revisions and post-commit errors never save',async t=>{
  const {get,run,w,sid,ref}=await fixture(t),before=get()
  for(const [code,mode] of [['p.master=1','read'],['p.master=1','commit'],['p.commit()\np.master=1','commit'],['p.commit()\nreturn 2/0','commit'],['p.track("guitar").notes[0].key=150\np.commit()','commit'],['p.version(1).commit()','commit']]){
    const r=await run(code,mode);assert.equal(r.status,'failed',code);assert.deepEqual(get(),before)
  }
  let r=await run('for i in range(80000):\n    p.master=1\np.commit()','commit',{wait:false});assert.equal(r.status,'queued');w.cancel(sid);await w.queue;assert.equal(w.uiJob(sid).status,'cancelled');assert.deepEqual(get(),before)
  await w.run(sid,{action:'snapshot',...ref});await assert.rejects(run('p.commit()','commit'),/冲突/)
})
test('one call: multiple local renders, A/B, MIDI export and no score edits',async t=>{
  const {run,get}=await fixture(t),before=get()
  const r=await run('takes=[]\nfor gain in [-6, -3]:\n    q=p.fork()\n    q.track("guitar").gain=gain\n    take=q.render(bars=[1,1])\n    takes.append(take.path)\nab=audio.compare(takes[0],takes[1],duration=1)\nreturn [ab.path,p.export("mid").path]','draft')
  assert.ok(done(r).every(x=>fs.existsSync(x)));assert.deepEqual(before,get());assert.equal(r.files.length,4)
})
test('owner edits and note locks are preserved, including edits in a batch',async t=>{
  const {w,sid,get,run,ref}=await fixture(t);const p=get();p.tracks[0].notes[0].velocity=110;p.tracks[0].notes[1].locked=true
  await w.run(sid,{action:'save',...ref,project:p},{ui:true});ref.revision=2
  const code='p.track("guitar").notes[0].velocity=70\np.commit()'
  assert.match((await run(code,'commit')).error,/手调/)
  assert.match((await run(code.replace('[0]','[1]'),'commit')).error,/锁/)
  done(await run(code,'commit',{options:{reviewIds:[p.tracks[0].notes[0].id]}}));assert.equal(get().tracks[0].notes[0].velocity,70)
})
test('read path, sound handles, note creation, compatibility and explicit assignment',async t=>{
  const {run,root,get}=await fixture(t)
  const file=join(root,'test.music');fs.writeFileSync(file,'s=sounds.get("builtin")\nb=p.track("bass")\nb.note(0,240,45,80)\nx=b.assign(s)\np.commit()\nreturn [x.assigned,s.playable(45),b.notes[0].end_seconds]')
  assert.deepEqual(done(await run(undefined,'commit',{path:file})),[true,true,.25]);assert.equal(get().tracks[1].notes.length,1)
})
test('local DSP: Hann magnitude, peaks and mono audio slices',async t=>{
  const {run}=await fixture(t)
  const r=done(await run('x=[sin(2*math.pi*32*i/1024) for i in range(1024)]\ns=dsp.stft(x)[0]\nreturn [dsp.peaks(s,0.9),round(s[32],3),round(dsp.rms(x),3)]'))
  assert.deepEqual(r,[[32],1,.707]);assert.equal(done(await run('y=p.render()\nreturn len(audio.samples(y.path,0,0.5,16000))','draft')),8000)
})
test('voice layers use existing layer operations, never overwrite the baseline',async t=>{
  const {run,get,ref}=await fixture(t)
  const r=await run('v=p.add_track("vocal","合声")\nv.note(0,480,60,80,"春")\nv.perform({"velocityDelta":3},layerName="试验")\np.commit()\nreturn v.notes[0].velocity','commit')
  assert.equal(done(r),83);assert.equal(get().tracks.at(-1).expressionLayers.bases[0].velocity,80)
  ref.revision=2;assert.match((await run('p.track("合声").notes[0].velocity=75\np.commit()','commit')).error,/图层/)
})
