import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {apply} from './index.js'
import {Workspace} from './workspace.js'
import {defaults} from './library.js'
import {musicTargetRows,musicTargetLease,musicSwitchGate} from './shell/targets.js'
import {createMusicChannel} from './shell/state.js'
import {closeSfizz} from './sound/sfizz.js'

function temp(t){
  const root=mkdtempSync(join(tmpdir(),'eac-07-'))
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert.ok(root.startsWith(join(tmpdir(),'eac-07-')));rmSync(root,{recursive:true,force:true})})
  return root
}
const demo={action:'create',title:'预听',bpm:120,bars:1,kinds:['keys'],ops:[{op:'write',track:'keys',notes:[[0,240,62],[480,240,66]]}]}
test('before the first prompt: explicit enable captures tools, cold target listing has no resume side effects',async t=>{
  const root=temp(t),otherRoot=temp(t),active=new Map([['other',true],['archived',true],['remote',true],['migration',true]])
  const blank={id:'blank',session:{dir:root}},agents=new Map([['blank',blank]]),resumed=[]
  let call,registry,section
  const ctx={agents,workingDirectory:{get:s=>s.dir,host:s=>s.host,defaultDirectory:root},get:k=>k==='workspaceRegistry'?{archivedSessionIds:['archived']}:undefined,
    tools:{include:r=>registry=r},systemPrompt:{section:s=>section=s,context:()=>{}},connection:{rpc:{handle:(_,f)=>call=f}},effect:f=>t.after(f()),
    storageDomain:{open:async({name})=>{const records=name==='eacmusic'?active:new Map();return {table:()=>({get:id=>records.get(id),keys:()=>records.keys(),put:(id,v)=>records.set(id,v),delete:id=>records.delete(id)}),close(){}}}},
    sessionController:{projections:async({sessionId})=>({kind:sessionId==='migration'?'migration-required':'sequenced',values:{workingDirectory:otherRoot,workingDirectoryHost:sessionId==='remote'?{id:'other'}:null}}),
      resolveAgent:async id=>{resumed.push(id);const agent={id,session:{dir:otherRoot}};agents.set(id,agent);return {agent}}}}
  await apply(ctx)
  const signal=new AbortController().signal
  const rpc=(sessionId,data,kind='owner')=>call(sessionId?'run':'home',{sessionId,data},signal,{signal,principal:{kind}})
  const toggle=enabled=>rpc('blank',{action:'toggle',enabled})
  assert.equal(registry.getAll(blank).length,0);assert.equal((await toggle(true)).value.enabled,true)
  assert.equal(registry.getAll(blank).length,9);assert.match(section.text({scope:blank}),/VocoMusic/)
  assert.equal((await rpc(null,{action:'targets'},'guest')).ok,false)
  assert.deepEqual((await rpc(null,{action:'targets'})).value.ids,['other','remote','migration','blank'])
  for(const id of ['off','archived','remote','migration'])assert.equal((await rpc(id,{action:'bind'})).ok,false)
  assert.equal((await rpc('other',{action:'bind'},'guest')).ok,false);assert.deepEqual(resumed,[])
  assert.equal((await rpc('other',{action:'bind'})).value.workspace,otherRoot);assert.deepEqual(resumed,['other'])
  const project=(await rpc('other',demo)).value
  assert.equal((await rpc('blank',{action:'status'})).value.project,null)
  assert.equal((await rpc('other',{action:'status'})).value.project.id,project.id)
  await toggle(false);assert.equal(registry.getAll(blank).length,0);assert.equal(registry.getAll(agents.get('other')).length,9)
  assert.equal((await rpc('blank',{action:'bind'})).ok,false)
})
test('only known sessions are selectable; rejected or cancelled leases release exactly once',async()=>{
  const list={ids:['a','b','c','d'],byId:{a:{},b:{},c:{},d:{origin:'subagent'},e:{}}}
  assert.deepEqual(musicTargetRows(list,['b','d','e'],'a').map(x=>x.id),['a','b'])
  assert.deepEqual(musicTargetRows(list,['b','d','e'],undefined).map(x=>x.id),['b'])
  let releases=0
  const binding={session:{getSnapshot:()=>({openState:'cold',removed:false})}}
  const sessions={binding:()=>binding,retain(id,o){assert.equal(id,'b');assert.equal(o.connection,false);return {binding,ready:Promise.resolve(binding),release:()=>releases++}}}
  const ctrl=new AbortController(),ok=async id=>({id,enabled:true})
  let holder=musicTargetLease(sessions,'b',ctrl.signal,ok);await holder.ready;assert.equal(holder.valid(),true);holder.release();holder.release();assert.equal(releases,1)
  holder=musicTargetLease(sessions,'b',ctrl.signal,async()=>({enabled:false}));await assert.rejects(holder.ready);assert.equal(releases,2)
  holder=musicTargetLease(sessions,'b',ctrl.signal,ok);ctrl.abort();await assert.rejects(holder.ready);assert.equal(releases,3)
})
test('composer gate does not remove someone else’s block and always clears its own on failure',async()=>{
  let v;const store={getSnapshot:()=>v},gate=musicSwitchGate({storeFor:()=>store,set:(_,val)=>v=val},'saving')
  await assert.rejects(gate.run('a',()=>{assert.equal(v.reason,'saving');throw Error('failed')}),/failed/);assert.equal(v,undefined)
  await gate.run('a',()=>{v={reason:'different'}});assert.equal(v.reason,'different')
  await assert.rejects(gate.run('a',()=>assert.fail()),/different/);gate.dispose();assert.equal(v.reason,'different')
})
test('an external disable preserves pending manual lyrics rather than clearing the draft',async()=>{
  let enabled=true
  const c=createMusicChannel('a',async()=>({enabled,project:{id:'demo',revision:2,tracks:[{notes:[{lyric:'雨'}]}]}}),z=>z)
  await c.sync();c.edit('歌词',p=>{p.tracks[0].notes[0].lyric='雪'});enabled=false;await c.sync()
  assert.equal(c.snapshot().project.tracks[0].notes[0].lyric,'雪');assert.ok(c.snapshot().conflict)
  enabled=true;await c.sync();assert.ok(c.snapshot().enabled);assert.equal(c.snapshot().project.tracks[0].notes[0].lyric,'雪');c.dispose()
})
test('auto preview is current-only, bounded, isolated, cancellable and does not replace delivery or manual jobs',async t=>{
  const w=new Workspace(temp(t),()=>({...defaults(),includeDefaults:false})),run=a=>w.run('one',a,{ui:true}),status=()=>run({action:'status'})
  const {id}=await run(demo),manual=await run({action:'render',id,revision:1,wait:true});assert.equal(manual.status,'done',manual.error)
  const preview=revision=>run({action:'render',autoPreview:true,id,revision,format:'wav',analysis:true})
  const paths=[]
  for(let revision=2;revision<5;revision++){
    await run({action:'edit',id,revision:revision-1,ops:[{op:'track',track:'keys',set:{gain:-revision}}]})
    const job=await preview(revision);assert.equal(job.autoPreview,true);assert.equal((await preview(revision)).status,'skipped')
    await w.queue;const {outputs,job:complete}=await status();assert.equal(complete.status,'done',complete.error);assert.equal(complete.cacheHits,1)
    assert.equal(outputs[0].revision,revision);assert.ok(outputs[0].autoPreview);assert.ok(complete.levels.length)
    paths.push(outputs[0].path);assert.equal(readFileSync(outputs[0].path).toString('ascii',0,4),'RIFF')
    assert.equal((await run({action:'job'})).jobId,manual.jobId)
    assert.equal((await run({action:'get'})).saved.latestFullMix.path,manual.result.path)
  }
  assert.equal(existsSync(paths[0]),false);assert.equal(existsSync(manual.result.path),true)
  await assert.rejects(w.run('two',{action:'chunk',path:paths[2],offset:0},{ui:true}),/试听记录/)
  await assert.rejects(preview(2),/版本冲突/)
  const next=await preview(4);await run({action:'cancel',jobId:next.jobId});await w.queue;assert.equal((await status()).job.status,'cancelled')
  const prior=await preview(4);assert.ok(prior.autoPreview);await run({action:'edit',id,revision:4,ops:[{op:'project',set:{bpm:115}}]});await w.queue
  assert.equal((await status()).outputs.some(x=>x.autoPreview),false)
})

test('auto monitor: real sampler and SoundFont render, one edited track invalidates only its own cache',{skip:process.env.EAC_SFIZZ_TEST!=='1',timeout:90000},async t=>{
  const w=new Workspace(temp(t)),sid='session-monitor',run=a=>w.run(sid,a,{ui:true})
  t.after(()=>closeSfizz())
  const prepared=await run({action:'prepare',sdk:false,instruments:['古筝','SC-88 0:29']})
  const [z,g]=prepared.items.map(q=>q.items[0])
  const {id}=await run({action:'create',bars:2,bpm:120,kinds:['keys','guitar'],ops:[
    {op:'track',track:'keys',set:{instrument:z.id,gain:-10}},
    {op:'track',track:'guitar',set:{instrument:g.id,preset:{bank:g.bank,program:g.program}}},
    {op:'write',track:'keys',notes:[[0,360,62,95],[480,400,67,86]]},
    {op:'write',track:'guitar',notes:[[0,420,50,84],[480,320,57,96]]}
  ]})
  const measure=async revision=>{
    const submitted=await run({action:'render',autoPreview:true,id,revision})
    await w.queue
    const {job}=await run({action:'status'})
    assert.equal(job.jobId,submitted.jobId);assert.equal(job.status,'done',job.error);assert.equal(job.levels.length,2)
    assert.equal(job.analysis.silent,false);assert.equal(job.analysis.duration,4)
    assert.equal((await run({action:'chunk',offset:0,path:job.result.path})).size>0,true)
    return job
  }
  const first=await measure(1);assert.equal(first.cacheHits,0)
  const project=(await run({action:'status'})).project;project.tracks[1].notes[0].key=55
  await run({action:'save',project,id,revision:1})
  const second=await measure(2);assert.equal(second.cacheHits,1);assert.notDeepEqual(first.levels[1],second.levels[1])
  const user=await run({action:'render',format:'wav',id,revision:2,wait:true})
  assert.equal(user.status,'done',user.error);assert.equal(user.result.autoPreview,undefined)
  assert.equal((await run({action:'status'})).job.jobId,user.jobId)
})
