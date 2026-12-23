import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {assess,remember,history,pinned} from './release.js'
import {Workspace} from './workspace.js'
import {compact} from './delivery.js'
import {createMusicChannel} from './shell/state.js'
import {applyOps,create as make,manualCheck,page} from './score.js'
import {markManual,stripManual} from './manual.js'

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'eac-v5-'))
  t.after(()=>{assert.equal(dirname(dir),resolve(tmpdir()));assert.ok(dir.startsWith(join(tmpdir(),'eac-v5-')));rmSync(dir,{recursive:true,force:true})})
  const w=new Workspace(dir),run=(a,ui=false)=>w.run('one',structuredClone(a),{ui})
  return {dir,w,run}
}
const create={action:'create',title:'分轨检查',bars:1,bpm:120,kinds:['keys','bell'],ops:[{op:'write',track:'keys',notes:[[0,360,60,72]]},{op:'write',track:'bell',notes:[[240,360,69,80]]}]}
test('manual is advisory; precise edits keep provenance and bulk edits require review, locks remain hard',()=>{
  const orig=applyOps(make(create),create.ops),p=structuredClone(orig)
  const n=p.tracks[0].notes[0];n.velocity=87;n.bend=[[0,0],[100,-30]];n.manualFields=['start'];n.provenance={key:'user'}
  markManual(orig,p);manualCheck(orig,p)
  assert.deepEqual(n.manualFields,['velocity','bend']);assert.equal(n.provenance,undefined)
  assert.equal(page(p,{track:'keys'}).notes[0].protected,false)
  const notices=[],patch={op:'patch',track:'keys',notes:[[n.id,{velocity:92}]]}
  applyOps(p,[patch],notices);assert.ok(notices.length);assert.equal(n.velocity,92);assert.equal(n.hand,true);assert.equal(n.bend[1][1],-30)
  const bulk={op:'transform',track:'keys',range:[0,480],semitones:1}
  assert.throws(()=>applyOps(p,[bulk]),/reviewIds/)
  applyOps(p,[{...bulk,reviewIds:[n.id]}]);assert.equal(n.key,61)
  const imported=stripManual(structuredClone(p),{external:true}).tracks[0].notes[0]
  assert.equal(imported.hand,undefined);assert.deepEqual(imported.legacyFields,['velocity','bend'])
  const unmark=structuredClone(p);unmark.tracks[0].notes[0].clearManual=true;markManual(p,unmark)
  assert.equal(unmark.tracks[0].notes[0].hand,undefined);assert.deepEqual(unmark.tracks[0].notes[0].bend,n.bend)
  n.locked=true;assert.throws(()=>applyOps(p,[patch]),/锁定/)
  assert.throws(()=>applyOps(p,[{...bulk,reviewIds:[n.id]}]),/锁定/)
  assert.throws(()=>applyOps(p,[{...patch,notes:[[n.id,{locked:false}]]}]),/锁定/)
})
test('agent tuning is not a user lock; tuning and expression are validated on edit',()=>{
  const p=applyOps(make(create),create.ops),n=p.tracks[0].notes[0]
  const patch=set=>applyOps(p,[{op:'patch',track:'keys',notes:[[n.id,set]]}])
  patch({bend:[[0,1]]});patch({bend:[[0,-20]]});assert.equal(n.hand,undefined)
  const set=value=>applyOps(structuredClone(p),[{op:'track',track:'keys',set:value}])
  assert.equal(set({tuningCents:25.5}).tracks[0].tuningCents,25.5)
  for(const bad of [{tuningCents:120},{transpose:2.5},{performance:{attack:'loud'}}])assert.throws(()=>set(bad))
  assert.throws(()=>patch({hand:true}),/不可设置/)
})
test('technical gate: normal vs strict time, inaudible, missing, stale and restricted exports',()=>{
  const p={id:'p',revision:1,beats:4,bars:1,tracks:[{id:'t',notes:[{}]}]}
  const rec={id:'p',revision:1,path:'full.wav',range:[0,1920]}
  const analysis={duration:30.6,sampleRate:48000,lufs:-26},tracks=[{id:'t',peakDb:-10}]
  const r=assess(p,rec,{analysis,tracks});assert.equal(r.ready,true);assert.equal(r.next,'deliver');assert.deepEqual(r.suggestions,[])
  for(const opt of [{current:false},{exactSeconds:30}])assert.equal(assess(p,rec,{analysis,tracks},opt).ready,false)
  for(const bad of [{clipping:true},{silent:true},{duration:0}])assert.equal(assess(p,rec,{analysis:{...analysis,...bad},tracks}).ready,false)
  assert.equal(assess(p,rec,{analysis}).ready,false)
  assert.equal(assess(p,rec,{analysis,tracks:[{id:'t',peakDb:null}]}).ready,false)
  assert.equal(assess(p,{...rec,range:[0,480]},{analysis,tracks}).scope,'selection')
  assert.equal(assess(p,{...rec,trackNames:['t']},{analysis,tracks}).scope,'stem')
  assert.equal(assess(p,rec,{analysis,tracks},{purpose:'refine'}).next,'evaluate')
  const value=JSON.parse(compact({jobId:'test',status:'done',result:{path:rec.path,notices:['x'.repeat(5000)]},delivery:r},2000));assert.equal(value.delivery.path,rec.path)
})
test('pin full mix through 24 later stem renders without unsolicited reminders',()=>{
  const m={id:'a'},mix={id:m.id,revision:2,path:'mix.wav'},state=remember({},m,mix,{ready:true,scope:'full'})
  for(let i=0;i<24;i++){
    const d={scope:'stem',ready:true},row={id:m.id,path:i+'.wav',trackNames:['铃']}
    Object.assign(state,remember(state,m,row,d,i===4?'research':'preview'))
    assert.equal(d.reminder,undefined)
  }
  assert.equal(pinned(state,m).latestFullMix.path,'mix.wav');assert.ok(history(state,m).includes(mix))
  assert.equal(pinned(state,{id:'other'}).latestFullMix,undefined)
})
test('real WAV → stem → experiment under main → reopen; only current full mix for handoff',async t=>{
  const {run,w}=fixture(t),p=await run(create),ref={id:p.id,revision:1},render={...ref,action:'render',wait:true}
  const first=await run(render);assert.equal(first.status,'done',first.error);assert.equal(first.delivery.next,'deliver');assert.ok(existsSync(first.delivery.path))
  const part=await run({...render,tracks:['bell']});assert.equal(part.delivery.scope,'stem')
  const trial=await run({action:'experiment',...ref,title:'不同音色',ops:[{op:'track',track:'bell',set:{tuningCents:-20}}]})
  assert.equal(trial.activeId,p.id);assert.equal(trial.parentId,p.id);assert.equal(w.list().find(x=>x.id===trial.id).parentId,p.id)
  const exp=await run({...render,id:trial.id});assert.equal(exp.status,'done',exp.error);assert.equal(exp.delivery.scope,'experiment')
  const info=await run({action:'get'});assert.equal(info.id,p.id);assert.equal(info.saved.latestFullMix.path,first.delivery.path);assert.equal(info.saved.latestStem.path,part.delivery.path);assert.equal(info.saved.latestExperiment.path,exp.delivery.path)
  await run({...ref,action:'snapshot'});assert.equal((await run({action:'get'})).saved.latestFullMix.current,false)
  const wrong=await run({action:'handoff',id:p.id,revision:2,wait:true});assert.equal(wrong.status,'failed')
  await run({action:'open',id:trial.id});assert.equal((await run({action:'get'})).parentId,p.id)
  await run({action:'open',id:p.id});assert.equal((await run({action:'get'})).revision,2)
})
test('quickstart runs, SDK sync preserves manual changes, conflicts atomic, restore resets baseline',async t=>{
  const {run,dir}=fixture(t),guide=await run({action:'guide',topic:'quickstart'})
  execFileSync(process.env.EAC_TEST_PYTHON||'python',['-B','-c',guide.split('```python\n')[1].split('```')[0]],{cwd:dir,stdio:'inherit',timeout:15000})
  const src=join(dir,'小样.eamusic'),data=JSON.parse(readFileSync(src,'utf8')),initial=await run({action:'import',path:src})
  const channel=createMusicChannel('one',(_sid,a)=>run(a,true),zh=>zh)
  await channel.sync();channel.edit('手调',p=>p.tracks[0].notes[0].velocity=54);await channel.flush()
  const note=channel.snapshot().project.tracks[0].notes[0];assert.equal(note.hand,true);assert.ok(note.manualFields.includes('velocity'));channel.dispose()
  const sync=(revision,name)=>{const path=join(dir,name+'.eamusic');writeFileSync(path,JSON.stringify(data));return run({action:'sync',path,id:initial.id,revision})}
  data.project.tracks[0].gain=-8
  const next=await sync(2,'mixed');assert.equal(next.status,'synced',JSON.stringify(next.conflicts));assert.equal(next.id,initial.id);assert.equal(next.revision,3)
  const check=async()=> (await run({action:'status'},true)).project.tracks[0]
  assert.equal((await check()).notes[0].velocity,54);assert.equal((await check()).gain,-8)
  data.project.tracks[0].notes[0].velocity=80;data.project.tracks[0].gain=-11
  const bad=await sync(3,'conflict');assert.equal(bad.status,'conflict');assert.equal((await check()).gain,-8);assert.equal((await run({action:'get'})).revision,3)
  await assert.rejects(sync(1,'stale'),/冲突/)
  await run({action:'restore',id:initial.id,revision:3,from:1},true)
  assert.equal((await sync(4,'retry')).status,'synced');assert.equal((await check()).notes[0].velocity,80)
  assert.equal((await run({action:'list'})).total,1)
})
