import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,basename} from 'node:path'
import {Workspace} from './workspace.js'
import {assignmentReport} from './source-assignment.js'
import {musicSilentKey,musicPlaybackTrack} from './source-policy.js'
import {musicOutlierIds,musicMoveOverlaps,musicAssignmentText} from './shell/assignment.js'
import {performanceTrack} from './render/performance.js'
import {preflight} from './preflight.js'
import {render} from './render/index.js'
import {discover} from './render/instruments.js'
import {create} from './score.js'

const source={kind:'guitar',instrument:'builtin'}
const inst={id:'builtin',available:true,range:[40,76],name:'Test',kinds:['guitar']}
const catalog={ffmpeg:true,instruments:[inst]}
function folder(t){
  const parent=realpathSync(tmpdir()),dir=mkdtempSync(join(parent,'vm-assign-'))
  t.after(()=>{assert.equal(dirname(realpathSync(dir)),parent);assert.match(basename(dir),/^vm-assign-\w+$/);rmSync(dir,{recursive:true})})
  return dir
}
async function setup(t){
  const w=new Workspace(folder(t)),sid='test',p=()=>w.status(sid,{}).project
  w.library.catalog=async()=>catalog
  await w.run(sid,{action:'create',title:'音源',bars:1,kinds:['guitar'],ops:[{op:'write',track:'guitar',notes:[[0,120,38,90],[0,180,50,75],[600,150,81,100]]}]})
  const {id,revision,tracks:[tk]}=p()
  const run=(extra,ui=true)=>w.run(sid,{action:'edit',id,revision,ops:[{op:'assignSource',track:tk.id,source,...extra}]},{ui})
  return {p,run,tk,w,sid}
}
test('patch decisions are atomic, silent by effective key and cleared on replacement',async t=>{
  const {p,run,tk,w,sid}=await setup(t),before=p()
  const r=await run({});assert.equal(r.requires,'range');assert.deepEqual(p(),before)
  assert.deepEqual(r.rows.map(x=>x.octave),[50,69]);assert.equal(musicMoveOverlaps(tk,r.rows),1)
  assert.deepEqual(musicOutlierIds(tk,r),[tk.notes[0].id,tk.notes[2].id]);assert.match(musicAssignmentText(p(),tk,r),/D2.*A5/s)
  assert.equal((await run({preview:true,method:'mute'},false)).written,false);assert.deepEqual(p(),before)
  await run({method:'mute'});const tr=p().tracks[0]
  assert.deepEqual(tr.notes,tk.notes);assert.deepEqual(tr.notes.map(n=>musicSilentKey(tr,n)),[true,false,true]);assert.equal(musicSilentKey(tr,{key:40}),false)
  assert.deepEqual(performanceTrack(tr,'builtin',inst,[]).notes,[tk.notes[1]])
  assert.equal((await preflight(p(),{catalog})).ok,true)
  await assert.rejects(run({method:'octave'}),/冲突/)
  await w.run(sid,{action:'edit',id:p().id,revision:p().revision,ops:[{op:'track',track:tk.id,set:{instrument:'agml'}}]})
  assert.equal(p().tracks[0].sourcePolicy,undefined)
})
test('octave and explicit pitch mapping modify outliers only; refuse invalid maps and stale settings',async t=>{
  for(const method of ['octave','manual']){
    const {p,run,tk}=await setup(t),before=p()
    await assert.rejects(run({method:'manual',replacements:{38:44,81:80}}),/替代/)
    await assert.rejects(run({method,configRevision:1}),/音源库/);assert.deepEqual(p(),before)
    await run({method,replacements:{38:43,81:74}})
    const notes=p().tracks[0].notes;assert.deepEqual(notes.map(n=>n.key),method==='octave'?[50,50,69]:[43,50,74]);assert.deepEqual(notes[1],tk.notes[1]);assert.ok(notes[0].hand)
  }
})
test('technique conflicts are not range errors; ignore changes playback only',()=>{
  const t={instrument:'agml',kind:'guitar',notes:[{key:45,velocity:80,start:0,duration:90,bend:[[0,50]]},{key:36,start:180,duration:12}],tuningCents:10}
  const r=assignmentReport(t,{...inst,id:'agml'},undefined,[36]);assert.equal(r.issues.length,3);assert.equal(r.count,0)
  const tr={...t,sourcePolicy:r.policy};assert.ok(tr.notes.every(n=>!musicSilentKey(tr,n)))
  const played=musicPlaybackTrack(tr);assert.equal(played.tuningCents,0);assert.equal(played.notes.length,1);assert.equal(played.notes[0].bend,undefined);assert.deepEqual(tr.notes[0].bend,[[0,50]])
  const shifted={...tr,transpose:2,tuningCents:0,notes:[{key:45,start:0,duration:30},{key:48,start:30,duration:30}]}
  const holes=assignmentReport(shifted,{...inst,id:'agml'},[40,47,62]);assert.equal(holes.rows[0].key,50);assert.equal(holes.rows[0].hole,true);assert.equal(holes.rows[0].octave,62)
  assert.ok(musicSilentKey({...shifted,sourcePolicy:{...holes.policy,silentKeys:holes.silentKeys}},shifted.notes[1]))
})
test('temporary audition is reversible; grey notes render identically to a score without them',async t=>{
  const {w,sid,run,p}=await setup(t),before=p()
  const trial=await run({method:'mute',audition:true});assert.ok(trial.trial);await w.queue
  const j=w.uiJob(sid);assert.equal(j.status,'done',j.error);assert.ok(j.result.trial);assert.ok(statSync(j.result.path).size>100);assert.deepEqual(p(),before)
  await run({method:'mute'},false)
  const project=p(),dir=folder(t),a=await render(project,{dir,catalog,format:'wav',analysis:true})
  project.tracks[0].notes=[project.tracks[0].notes[1]];delete project.tracks[0].sourcePolicy
  const b=await render(project,{dir,catalog,format:'wav',analysis:true,mixName:'reference'})
  assert.equal(b.cacheHits,1);assert.equal(a.analysis.silent,false);assert.equal(a.analysis.peakDb,b.analysis.peakDb)
})
test('local Ample: owned test workspace, no revision before both choices, locked notes protected, split keeps ids',async t=>{
  const dir=folder(t),w=new Workspace(dir),cat=await discover(dir),sid='local'
  if(!cat.instruments.find(x=>x.id==='agml')?.available)return t.skip('Ample host unavailable')
  w.library.catalog=async()=>cat
  const p=()=>w.status(sid,{}).project
  await w.run(sid,{action:'create',kinds:['guitar'],bars:1,ops:[{op:'write',track:'guitar',notes:[[0,120,38,85],[150,240,45,85,'',{bend:[[0,50]]}]]}]})
  const before=p(),tk=before.tracks[0],run=op=>w.run(sid,{action:'edit',id:before.id,revision:before.revision,ops:[{op:'assignSource',source:{kind:'guitar',instrument:'agml'},track:tk.id,...op}]},{ui:true})
  assert.equal((await run({})).requires,'range');assert.equal((await run({method:'mute'})).requires,'technique');assert.deepEqual(p(),before)
  await run({method:'split',backup:source,ignoreTechniques:true});const [a,b]=p().tracks
  assert.deepEqual(b.notes,[tk.notes[0]]);assert.deepEqual(a.notes,[tk.notes[1]]);assert.equal(a.sourcePolicy.ignorePitch,true);assert.equal(musicSilentKey(a,a.notes[0]),false)
  assert.ok((await preflight(p(),{catalog:cat})).ok)
  const locked=create({kinds:['guitar'],ops:[{op:'write',track:'guitar',notes:[[0,120,38,80,'',{locked:true}]]}]})
  assert.equal(assignmentReport(locked.tracks[0],inst).canOctave,false)
})
