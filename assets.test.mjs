import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {assets,assetPath,backingOf,workDir,attachDerived,verifyAsset} from './assets.js'
import {manualCheck,validate,applyOps} from './score.js'
import {mergeScore} from './sync.js'
import {Workspace} from './workspace.js'
import {exportScore,importScore} from './formats/index.js'
import {render} from './render/index.js'

function wav(hz,rate=44100){
  const b=Buffer.alloc(44+rate*2)
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(rate*2,40)
  for(let i=0;i<rate;i++)b.writeInt16LE(Math.round(10000*Math.sin(i*2*Math.PI*hz/rate)),44+i*2)
  return b
}
function fixture(t){
  const dir=fs.mkdtempSync(join(tmpdir(),'voco-assets-'))
  t.after(()=>{
    assert.equal(dirname(dir),resolve(tmpdir()));assert.ok(dir.startsWith(join(tmpdir(),'voco-assets-')))
    assert.equal(fs.realpathSync(dir),dir);fs.rmSync(dir,{recursive:true,force:true})
  })
  const w=new Workspace(fs.mkdtempSync(join(dir,'project-'))),path=join(w.root,'原曲.wav'),second=join(w.root,'伴奏.wav'),sid='assets'
  fs.writeFileSync(path,wav(440));fs.writeFileSync(second,wav(550,48000))
  const current=()=>w.status(sid,{}).project
  const run=(action,a={},ctx)=>{
    const p=w.state(sid).id&&current()
    return assets(w,sid,{...(p&&{id:p.id,revision:p.revision}),action,...a},ctx)
  }
  return {dir,w,path,second,current,run,sid}
}

test('audio-first project stores an independent immutable copy, probes actual audio, and survives renaming and score append',async t=>{
  const {w,path,second,current,run,sid}=fixture(t)
  const info=await run('inspectAudio',{path})
  assert.equal(info.sampleRate,44100);assert.equal(info.channels,1);assert.equal(info.duration,1)
  assert.equal(info.sha256,createHash('sha256').update(wav(440)).digest('hex'))
  assert.equal(w.state(sid).id,undefined)
  const first=await run('importAudio',{path,title:'首稿',bpm:120})
  assert.equal(first.assetId,first.asset.id);assert.equal(first.revision,1);assert.equal(first.tracks[0].mute,true)
  const dir=join(w.root,'VocoMusic','作品','首稿')
  assert.equal(dirname(first.asset.path),join(dir,'原始素材'));assert.notEqual(path,first.asset.path)
  assert.deepEqual(fs.readFileSync(first.asset.path),fs.readFileSync(path))
  assert.equal((await run('inspectAudio',{assetId:first.assetId})).integrity,'verified')
  assert.equal(assetPath(current(),first.assetId),first.asset.path)
  assert.equal(await verifyAsset(w,current(),first.assetId),first.asset.path)
  assert.equal((await assets(w,sid,{action:'listAssets'})).items[0].id,first.assetId)
  const change=current();change.title='新标题'
  applyOps(change,[{op:'addTrack',kind:'vocal',singer:'洛天依',name:'主唱'},{op:'write',track:'主唱',notes:[[0,240,60,78,'你',{pinyin:'ni',locked:true}]]}])
  change.tracks[1].notes[0].hand=true
  w.commit(sid,change,'转谱',w.check(sid,first),false,{agentScore:true})
  assert.equal(workDir(w,w.check(sid,current())),dir)
  const back=await run('importAudio',{path:second,role:'backing'})
  assert.equal(backingOf(current()),back.asset.path);assert.equal(dirname(back.asset.path),join(dir,'原始素材'))
  assert.equal(current().tracks[1].notes[0].hand,true);assert.equal(current().tracks[1].notes[0].locked,true)
  const list=await run('listAssets',{limit:1});assert.equal(list.total,2);assert.equal(list.next,1);assert.equal(list.items[0].exists,true)
  const score=await exportScore(current(),{dir,format:'eamusic'}),p=validate(await importScore(score.path))
  assert.equal(backingOf(p),back.asset.path);assert.deepEqual(p.assets,current().assets)
  assert.deepEqual(fs.readFileSync(path),wav(440));assert.deepEqual(fs.readFileSync(second),wav(550,48000))
  await assert.rejects(run('editAudio',{track:back.trackId,revision:1,gain:-1}),/版本冲突/)
})

test('offset, trim, fades, gain, mute and backing selection persist and reach the renderer',async t=>{
  const {w,path,run,current}=fixture(t)
  const {trackId:track,assetId,asset}=await run('importAudio',{path,bpm:120})
  await run('bindBacking',{assetId});assert.equal(backingOf(current()),asset.path)
  await run('editAudio',{track,offsetSeconds:-.2,fadeIn:.02,fadeOut:.05,gain:-5})
  let c=current().tracks[0].clips[0];assert.equal(c.offset,.2);assert.equal(c.length,.8);assert.equal(backingOf(current()),undefined)
  await run('editAudio',{track,offsetSeconds:.2})
  c=current().tracks[0].clips[0];assert.equal(c.start,192);assert.equal(c.length,1);assert.equal(c.offset,0)
  assert.equal(current().tracks[0].gain,-5)
  const output=await render(current(),{workspace:w.root,dir:join(w.root,'试听'),catalog:{ffmpeg:true,voices:[],instruments:[]},vocalMode:'guide',bitDepth:32})
  const bytes=fs.readFileSync(output.path),start=bytes.indexOf(Buffer.from('data'))+8
  function level(second){let total=0;for(let i=0;i<200;i++)total+=bytes.readFloatLE(start+(Math.round(second*48000)+i)*8)**2;return total}
  assert.ok(level(.1)<1e-8);assert.ok(level(.4)>1e-4);assert.ok(level(.2)<level(.4)/4);assert.ok(level(1.19)<level(.4)/4)
  await run('editAudio',{track,offsetSeconds:0,fadeIn:0,fadeOut:0,mute:true});assert.equal(backingOf(current()),undefined)
  await run('editAudio',{track,mute:false});assert.equal(backingOf(current()),asset.path)
  await run('editAudio',{track,sourceIn:.1,length:.4});assert.equal(backingOf(current()),undefined)
  await assert.rejects(run('editAudio',{track,length:1}),/源音频/)
  const extra=await run('addAudioTrack',{assetId,name:'副本'})
  await assert.rejects(run('bindBacking',{assetId}),/多个音轨/)
  await run('bindBacking',{track:extra.trackId});assert.ok(current().tracks[0].mute);assert.equal(backingOf(current()),asset.path)
})

test('relink requires identical bytes, replacement is versioned, and explicit locks remain authoritative',async t=>{
  const {run,path,second,current,w,sid}=fixture(t)
  const first=await run('importAudio',{path,role:'backing'}),{assetId,trackId:track}=first
  const dir=dirname(first.asset.path)
  await assert.rejects(run('relinkAssets',{assetId,path:second}),/指纹不一致/)
  assert.equal(fs.readdirSync(dir).length,1)
  fs.writeFileSync(first.asset.path,wav(220))
  assert.equal((await run('inspectAudio',{assetId})).integrity,'changed')
  await assert.rejects(run('addAudioTrack',{assetId}),/素材已变化/)
  const relinked=await run('relinkAssets',{assetId,path})
  assert.equal(relinked.assetId,assetId);assert.notEqual(relinked.asset.path,first.asset.path)
  const replacement=await run('replaceAudio',{assetId,path:second})
  assert.notEqual(replacement.assetId,assetId);assert.equal(replacement.asset.replaces,assetId)
  assert.deepEqual(fs.readFileSync(relinked.asset.path),wav(440))
  const m=w.check(sid,replacement)
  assert.equal(backingOf(w.load(m,2)),relinked.asset.path)
  const locked=current();locked.tracks[0].locked=true;w.commit(sid,locked,'保护轨道',m,true)
  const previous=current()
  for(const [action,a] of [['editAudio',{track,gain:0}],['bindBacking',{assetId}],['replaceAudio',{path,assetId:replacement.assetId}],['relinkAssets',{path:second,assetId:replacement.assetId}]])await assert.rejects(run(action,a),/锁定/)
  assert.deepEqual(current(),previous)
})

test('host-derived audio, SDK merge and UI validation preserve asset bindings',async t=>{
  const {run,current,path,second}=fixture(t),first=await run('importAudio',{path})
  const p=current(),opts={role:'backing',path:second,duration:1,sampleRate:48000,channels:1,sourceAssetId:first.assetId}
  const row=attachDerived(p,opts);assert.equal(row.asset.sourceAssetId,first.assetId);assert.equal(backingOf(p),second)
  assert.equal(attachDerived(p,opts).assetId,row.assetId);assert.equal(p.assets.length,2)
  const ref=attachDerived(p,{...opts,role:'vocalReference',path});assert.equal(ref.track.mute,true)
  const changed=structuredClone(p);changed.tracks[1].clips[0].gain=-2;manualCheck(p,changed);validate(changed)
  const merged=mergeScore(p,changed,{...structuredClone(p),title:'同源调整'})
  assert.equal(merged.conflicts.length,0);assert.deepEqual(merged.project.tracks,changed.tracks)
  assert.ok(mergeScore(p,p,changed).conflicts.length)
  changed.assets[0].path=second;assert.throws(()=>manualCheck(p,changed),/素材表/);assert.throws(()=>validate(changed),/与素材不符/)
  assert.throws(()=>attachDerived(p,{...opts,path}),/已有/)
})

test('workspace isolation, cancellation, invalid media and late revision conflicts do not commit imports',async t=>{
  const {w,dir,path,run,current,sid}=fixture(t),outside=join(dir,'外部.wav')
  fs.writeFileSync(outside,wav(330))
  await assert.rejects(run('importAudio',{path:outside}),/工作区/)
  await assert.rejects(run('importAudio',{path},{signal:AbortSignal.abort()}),{name:'AbortError'})
  const invalid=join(w.root,'伪造.wav');fs.writeFileSync(invalid,'not audio')
  await assert.rejects(run('importAudio',{path:invalid,title:'异常'}),/音频|文件/)
  assert.equal(w.state(sid).id,undefined)
  const first=await run('importAudio',{path})
  let calls=0
  await assert.rejects(run('importAudio',{path},{guard(){if(++calls===3)w.commit(sid,current(),'并发修改',w.check(sid,first))}}),/版本冲突/)
  assert.equal(current().assets.length,1);assert.equal(fs.readdirSync(dirname(first.asset.path)).length,1)
})
