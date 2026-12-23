import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {Workspace} from './workspace.js'
import {sdkRunner} from './sdk/submit.js'
import {environmentReport} from './environment.js'
import {sdkDir,listing} from './library.js'
import {toolsFor} from './index.js'
import {compact} from './delivery.js'

function fixture(t,parse){
  const root=mkdtempSync(join(tmpdir(),'eac-submit-'))
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert.ok(root.startsWith(join(tmpdir(),'eac-submit-')));rmSync(root,{recursive:true,force:true})})
  const w=new Workspace(root,undefined,parse),sid='session-'+randomUUID()
  const run=(args,options)=>w.run(sid,args,options)
  return {w,root,sid,run}
}
const code="s=Project('桥',bars=1,sync_id='test')\nt=s.instrument('keys',gain=-4)\nt.note(0,1,60,78)"
// Local integration fixture invokes only the fixed score interpreter.
function isolated(fragment){
  return JSON.parse(execFileSync(process.env.EAC_TEST_PYTHON||'python',['-I','-S','-B','-X','utf8',join(sdkDir,'submit.py')],{input:fragment,encoding:'utf8',timeout:10000,stdio:['pipe','pipe','pipe']}))
}
test('SDK submit validates first, stores reproducible sources, then three-way syncs with manual edits',async t=>{
  const {run,root,w}=fixture(t,isolated)
  const sample=(await run({action:'guide',topic:'submit'})).split('```python\n')[1].split('```')[0]
  const preview=await run({action:'submit',code:sample,validateOnly:true})
  assert.equal(preview.duration,30);assert.equal(preview.events,126);assert.equal(preview.written,false);assert.equal(existsSync(w.index()),false)
  const made=await run({action:'submit',code});assert.equal(made.status,'created');assert.equal(made.events,1);assert.equal(readFileSync(made.script,'utf8'),code)
  const id=made.id,project=(await run({action:'status'},{ui:true})).project
  project.tracks[0].notes[0].velocity=64
  await run({id,revision:1,action:'save',project},{ui:true})
  const path=join(root,'改稿.py');writeFileSync(path,code.replace('gain=-4','gain=-6'))
  const result=await run({action:'submit',id,revision:2,path});assert.equal(result.status,'synced');assert.equal(result.id,id);assert.notEqual(result.script,made.script)
  const current=await run({action:'get'});assert.equal(current.tracks[0].gain,-6);assert.equal(current.revision,3);assert.equal(current.tracks[0].manual,1)
  const conflict=await run({action:'submit',id,revision:3,code:code.replace(',78',',88')});assert.equal(conflict.status,'conflict');assert.equal((await run({action:'get'})).revision,3)
  assert.equal((await run({action:'read',track:'keys'})).notes[0].velocity,64)
  assert.equal(w.list().length,1);assert.equal(w.jobs.size,0)
  await assert.rejects(run({action:'submit',id,revision:1,code}),/冲突/)
  await assert.rejects(run({action:'submit',path,code}),/二选一/)
  await assert.rejects(run({action:'submit',id,code}),/同时提供/)
  await assert.rejects(run({action:'submit',path:'../out.py'}),/工作区/)
  await assert.rejects(run({action:'submit',code:'a'.repeat(131073)}),/128 KiB/)
  await assert.rejects(run({action:'submit',code},{ui:true}),/音乐工具/)
})

test('cancellation, switched project, missing sandbox and invalid response cannot write a draft',async t=>{
  const {run,w}=fixture(t,sdkRunner({}));await assert.rejects(run({action:'submit',code}),/沙箱/)
  let spawned=false
  w.parseScore=sdkRunner({subprocess:{resolveExecutable:()=> 'python',spawn:()=>{spawned=true}},sandbox:{confine:()=>{throw Error('unavailable')}}})
  await assert.rejects(run({action:'submit',code}),/unavailable/);assert.equal(spawned,false)
  const abort=new AbortController();w.parseScore=()=>{abort.abort();return isolated(code)}
  await assert.rejects(run({action:'submit',code},{signal:abort.signal}),/abort/i);assert.equal(w.list().length,0)
  w.parseScore=()=>({project:{},report:{}});await assert.rejects(run({action:'submit',code}));assert.equal(w.list().length,0)
  w.parseScore=async()=>{await run({action:'create',title:'其他稿'});return isolated(code)}
  await assert.rejects(run({action:'submit',code}),/切换/);assert.equal(w.list().length,1)
})

test('tool declarations expose submit and queries; bounded batches preserve terms and offsets',async()=>{
  const tools=toolsFor(()=>{}),study=tools.find(t=>t.name==='music_study')
  assert.deepEqual(tools.filter(t=>t.parameters.properties.action.enum.includes('submit')).map(t=>t.name),['music_compose']);assert.equal(study.parameters.properties.queries.maxItems,12)
  const cat={instruments:[{name:'SC-88',format:'sf2',id:'sf2-1234567812345678',available:true,presets:Array.from({length:12},(_,program)=>({name:'Synth Bass '+program,bank:0,program}))}]}
  const batch=listing(cat,{source:'SC-88',queries:Array(12).fill('Bass'),limit:10,offset:1})
  for(const budget of [2000,4500,6000]){
    const text=compact(batch,budget),out=JSON.parse(text);assert.ok(text.length<=budget);assert.equal(out.items.length,12)
    for(const row of out.items){assert.equal(row.query,'Bass');assert.equal(row.next,1+row.items.length)}
    if(budget>2000)assert.ok(out.items.every(x=>x.items.length>=1))
  }
  assert.ok(batch.items.every(x=>x.items.length===10))
})

// Use the installed DSH providers in a disposable Cordis context, never the live profile.
test('real DSH read-only sandbox and managed subprocess → submit → render', {skip:process.env.EAC_DSH_SUBMIT_TEST!=='1',timeout:45000},async t=>{
  const require=createRequire(import.meta.url),load=name=>require(require.resolve('@deepseek-ai/'+name,{paths:[process.env.DSH_INSTALL_DIR]}))
  const {Context}=load('cordis'),ctx=new Context()
  const {w,run}=fixture(t)
  const fibers=['dsh-sandbox-local','dsh-subprocess-local'].map(k=>ctx.plugin(load(k).default,{}))
  try{
    await new Promise(resolve=>setImmediate(resolve))
    const services={sandbox:ctx.get('sandbox'),subprocess:ctx.get('subprocess')}
    w.parseScore=sdkRunner(services)
    const report=await environmentReport(w,services,{sid:'session-'+randomUUID(),deep:true,signal:AbortSignal.timeout(20000)})
    for(const key of ['sdk','ffmpeg']){const item=report.rows.find(x=>x.id===key);assert.equal(item.status,'verified',item.error)}
    assert.equal(w.list().length,0);assert(!existsSync(w.index()))
    let piece=code
    if(process.env.EAC_CATALOG_LOCAL==='1'){
      const batch=await run({action:'sources',source:'SC-88',queries:['Synth Bass','Saw Wave']})
      const [bass,lead]=batch.items.map(q=>q.items[0]);assert.equal(bass.program,38);assert.equal(lead.program,81)
      piece=["s=Project('桥',bpm=144,bars=18,sync_id='test')",
        `b=s.instrument('${bass.id}',kind='bass',bank=${bass.bank},program=${bass.program})`,
        `l=s.instrument('${lead.id}',kind='keys',bank=${lead.bank},program=${lead.program})`,
        "s.drums().drums([(0,'kick',99),(.5,'hat',70)],repeat=72,step=1)",
        'for i in range(18):','    b.note(i*4,1,41,96)','    l.note(i*4+1,1,65,82)'].join('\n')
    }
    const submitted=await run({action:'submit',code:piece});assert.equal(submitted.status,'created');assert.equal(submitted.title,'桥')
    await assert.rejects(run({action:'submit',code:'import os'}),/第 1 行/)
    const mix=await run({action:'render',id:submitted.id,revision:submitted.revision,wait:true});assert.equal(mix.status,'done',mix.error);assert.equal(mix.delivery.ready,true)
    if(process.env.EAC_CATALOG_LOCAL==='1'){assert.equal(mix.analysis.duration,30);assert.equal(mix.analysis.silent,false);assert.equal(mix.analysis.clipping,false)}
    const setup=await run({action:'prepare',instruments:['古筝','节奏吉他','大锣']})
    assert.equal(setup.environment.sdkReady,true)
    const fragment=["s=Project('短流程',bars=1,bpm=120)","g=s.instrument('guitar')",'def play(t):',
      '    t.play(Phrase([(i,.35,k,96) for i,k in enumerate([50,57,52])],length=3))',
      'play(g)',"g.rig(drive=.2,amp='clean',cabinet='1x12')"].join('\n')
    const made=await run({action:'produce',code:fragment,outputs:['wav','mp3','mid','eamusic']})
    assert.equal(made.status,'done',made.error);assert.equal(made.files.length,4);assert.equal(made.levels.length,1)
    assert.equal(made.events,3);assert.equal(made.delivery.ready,true)
  }finally{await Promise.all(fibers.map(f=>f.dispose()))}
})
