import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {Workspace} from './workspace.js'
import {defaults} from './library.js'
import {applyOps,create} from './score.js'
import {exportScore} from './formats/index.js'
import {isLuoTrack,musicLuoRetakes} from './shell/track-policy.js'
import {toolsFor} from './index.js'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'voco10-')),cfg=defaults(),opened=[]
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert(root.startsWith(join(tmpdir(),'voco10-')));rmSync(root,{recursive:true,force:true})})
  const desktop={canOpen:()=>true,open:async(data,signal)=>{assert(!signal.aborted);assert.equal(data.action,'reveal');assert(existsSync(data.path));opened.push(data.path);return {opened:true}}}
  const w=new Workspace(root,()=>cfg,undefined,()=>desktop),sid='voco-test'
  const run=(data,ui=true)=>w.run(sid,data,{ui,signal:new AbortController().signal})
  const current=()=>w.status(sid,{}).project
  function edit(ops,ui=true){const {id,revision}=current();return run({action:'edit',ops,id,revision},ui)}
  return {root,w,run,cfg,opened,desktop,edit,current}
}
const notes=[[0,480,64,90,'你'],[480,240,66,90,'好']]

test('real host track operations keep selected preset and separate roles; unavailable or invalid choices are atomic',async t=>{
  const {run,w,current,edit}=fixture(t)
  await run({action:'create',kinds:['keys']})
  const instrument='sf2-0000000000000000',preset={bank:1,program:2},voice='qixuan-2.7.0'
  const bank={id:instrument,available:true,kinds:['keys','pad'],presets:[preset]}
  w.library.catalog=async()=>({instruments:[bank],a2:true,voices:[{id:voice,available:true}]})
  const list=[{op:'addTrack',kind:'pad',name:'采样',instrument,preset},...['warm','bright'].map(role=>({op:'addTrack',kind:'vocal',voice,role,name:role}))]
  await edit(list);const [k,s,a,b]=current().tracks
  assert.deepEqual(s.preset,preset);assert.equal(s.instrument,instrument);assert.notEqual(a.id,b.id);assert.equal(a.role,'warm');assert.equal(b.role,'bright')
  await assert.rejects(edit([{...list[0],preset:{bank:2,program:3}}]),/预设/)
  const kit={bank:128,program:0};bank.kinds.push('drums');bank.presets.push(kit)
  await assert.rejects(edit([{...list[0],preset:kit}],false),/鼓组/)
  bank.disabled=true;await assert.rejects(edit([list[0]]),/停用/);assert.equal(current().revision,2)
})
test('empty Luo → SVIP3 → only manual edits require guide tones, mixer remains writable',async t=>{
  const {root,cfg,current,run,edit}=fixture(t)
  await run({action:'create',kinds:['keys'],bpm:120,bars:1});await edit([{op:'addTrack',kind:'vocal',name:'角色甲',singer:'洛天依'}])
  let p=current();const track=p.tracks[1].id,id=p.id
  assert(isLuoTrack(p.tracks[1]));assert.equal(p.tracks[1].voice,undefined)
  await assert.rejects(edit([{op:'write',track,notes}]),/X Studio/)
  const src=create({kinds:['vocal'],bpm:120,bars:2});applyOps(src,[{op:'write',track:'vocal',notes}]);src.tracks[0].notes[0].bend=[[0,10],[300,30]]
  const scorePath=(await exportScore(src,{format:'svip3',dir:root})).path
  await run({action:'importVocalScore',id,revision:2,track,scorePath});p=current();assert.equal(p.tracks[1].notes[0].lyric,'你');assert(p.tracks[1].notes[0].bend.length)
  p.tracks[1].notes[0].lyric='我';await assert.rejects(run({action:'save',id,revision:3,project:p}),/X Studio/)
  await assert.rejects(edit([{op:'project',set:{bpm:134}}]),/X Studio/)
  await edit([{op:'track',track,set:{gain:-6,pan:.2,mute:true}}]);p=current();assert.equal(p.tracks[1].gain,-6)
  cfg.guideOnly=true;p.tracks[1].notes[0].lyric='我';await run({action:'save',id,revision:4,project:p});assert.equal(current().tracks[1].notes[0].lyric,'我')
  cfg.guideOnly=false;await assert.rejects(edit([{op:'transform',track,ids:[p.tracks[1].notes[0].id],shift:0,semitones:1}]),/X Studio/)
  const changed=await edit([{op:'patch',track,notes:[[p.tracks[1].notes[0].id,{lyric:'他'}]]}],false)
  assert.match(changed.rebind,/角色甲.*X Studio/);assert(changed.notices.some(n=>n.includes('手调')))
  assert.equal(current().tracks[1].notes[0].lyric,'他');assert.deepEqual(current().tracks[1].notes[0].bend,p.tracks[1].notes[0].bend)
})
test('music_project builds an exact cast, honors defaults and explicit choices, and reports only affected Luo parts',async t=>{
  const {w,run,cfg,current}=fixture(t),instrument='sf2-aaaaaaaaaaaaaaaa',preset={bank:1,program:4}
  cfg.defaults.keys=instrument;cfg.presets.keys=preset
  w.library.catalog=async()=>({a2:true,voices:[{id:'beike-0.6.0',available:true}],instruments:[{id:'builtin',available:true,kinds:['keys']},{id:instrument,available:true,kinds:['keys'],presets:[preset]}]})
  const tool=toolsFor((_,a,ui)=>run(a,ui),()=>({...cfg,budget:2000})).find(x=>x.name==='music_project')
  const call=async a=>JSON.parse(await tool.execute(a,{}))
  const cast=['甲','乙'].flatMap(alias=>[{op:'addTrack',kind:'vocal',singer:'洛天依',name:'角色'+alias,alias},{op:'write',track:alias,notes}])
  const created=await call({action:'create',kinds:[],ops:[...cast,{op:'addTrack',kind:'keys'},{op:'addTrack',kind:'keys',instrument:'builtin'},
    {op:'addTrack',kind:'vocal',voice:'beike-0.6.0',role:'bright'},{op:'addTrack',kind:'audio'}]})
  assert.match(created.rebind,/角色甲.*角色乙/);const p=current();assert.equal(p.tracks.length,6)
  const [a,b,k,i,v]=p.tracks;assert.deepEqual(k.preset,preset);assert.equal(i.instrument,'builtin');assert.equal(i.preset,undefined);assert.equal(v.role,'bright')
  const edit=(...ops)=>call({action:'edit',id:p.id,revision:current().revision,ops})
  const patch={op:'patch',track:a.id,notes:[[a.notes[0].id,{key:65}]]}
  await assert.rejects(run({action:'edit',agentScore:true,ui:false,id:p.id,revision:p.revision,ops:[patch]}),/X Studio/)
  const changed=await edit(patch);assert.match(changed.rebind,/角色甲.*重新导出.*关联/);assert(!changed.rebind.includes('角色乙'))
  assert.equal((await edit(patch)).rebind,undefined)
  assert.equal((await edit({op:'track',track:b.id,set:{gain:-4,mute:true}})).rebind,undefined)
  assert.match((await edit({op:'project',set:{bpm:137}})).rebind,/角色甲.*角色乙/)
  await edit({op:'patch',track:a.id,notes:[[a.notes[0].id,{locked:true}]]},{op:'track',track:b.id,set:{locked:true}})
  await assert.rejects(edit(patch),/锁定/);await assert.rejects(edit({...patch,track:b.id}),/锁定/)
  assert.deepEqual(musicLuoRetakes(p,w.bindingStates(p)),[a,b]);assert.deepEqual(musicLuoRetakes(p,{[a.id]:'current',[b.id]:'stale'}),[b])
})
test('SDK sync and produce preserve new pending singers and return actionable notices',async t=>{
  const {w,run,current}=fixture(t),p=create({kinds:['keys']});p.id='sdkp_'+'d'.repeat(32)
  applyOps(p,[{op:'write',track:'keys',notes:[[0,240,60]]}])
  w.parseScore=async()=>({project:structuredClone(p),report:{warnings:[],warning_count:0}})
  const start=await run({action:'submit',code:'initial'},false)
  applyOps(p,[{op:'addTrack',kind:'vocal',name:'主唱',singer:'洛天依'},{op:'write',track:'vocal',notes}])
  const add=await run({action:'submit',code:'cast',id:start.id,revision:start.revision},false)
  assert.match(add.rebind,/主唱/);assert.equal(current().tracks[1].pendingSinger,'洛天依')
  p.tracks[1].notes[0].key=67
  const update=await run({action:'produce',code:'new note',id:add.id,revision:add.revision,outputs:[]},false)
  assert.equal(update.status,'done');assert.match(update.rebind,/主唱/);assert.equal(current().tracks[1].notes[0].key,67)
})
test('export, finish and produce each request reveal once; no replay on status, no popup on failure, no popup on monitor',async t=>{
  const {w,run,current,desktop,opened}=fixture(t)
  await run({action:'create',kinds:['keys'],bars:1,ops:[{op:'write',track:'keys',notes:[[0,240,60]]}]})
  const {id,revision}=current(),ref={id,revision}
  const single=await run({...ref,action:'export',format:'mid',wait:true});assert.equal(single.status,'done');assert.equal(opened[0],single.result.path)
  const batch=await run({...ref,action:'finish',formats:['eamusic','mid']});assert.equal(batch.files.length,2);assert.equal(opened.length,2);assert.equal(opened[1],batch.files[0])
  const queued=await run({...ref,action:'export',format:'musicxml'});assert(queued.jobId);await w.queue;current();current();assert.equal(opened.length,3)
  const prod=await run({...ref,action:'produce',outputs:['mid','eamusic'],wait:true},false);assert.equal(prod.status,'done');assert.equal(opened.length,4)
  const bad=await run({...ref,action:'export',format:'svip3',wait:true});assert.equal(bad.status,'failed');assert.equal(opened.length,4)
  await run({...ref,action:'render',autoPreview:true,vocalMode:'guide'});await w.queue;assert.equal(opened.length,4)
  desktop.canOpen=()=>false;const backup=await run({...ref,action:'export',format:'mid',wait:true});assert.equal(backup.status,'done');assert(existsSync(backup.result.path));assert.match(backup.result.revealWarning,/定位/)
})
