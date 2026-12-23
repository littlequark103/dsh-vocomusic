import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve,extname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {Workspace} from './workspace.js'
import {sdkDir,defaults} from './library.js'
import {toolsFor} from './index.js'
import {compact} from './delivery.js'
import {closeSfizz} from './sound/sfizz.js'
import {analyze} from './render/audio.js'
import {create,applyOps} from './score.js'
import {render} from './render/index.js'

function setup(t,local=false){
  const root=mkdtempSync(join(tmpdir(),'eac-production-'))
  t.after(()=>{closeSfizz();assert.equal(dirname(root),resolve(tmpdir()));assert.ok(root.startsWith(join(tmpdir(),'eac-production-')));rmSync(root,{recursive:true,force:true})})
  const parse=code=>JSON.parse(execFileSync(process.env.EAC_TEST_PYTHON||'python',['-I','-S','-B','-X','utf8',join(sdkDir,'submit.py')],{input:code,timeout:10000,encoding:'utf8'}))
  const w=new Workspace(root,()=>({...defaults(),includeDefaults:local}),parse)
  const run=(a,o)=>w.run('test',a,o)
  return {w,root,run}
}
const code=["s=Project('交付测试',bars=2,bpm=120,sync_id='prod')","a=s.section(1,1,'吉他')","s.marker(4,'古筝尾声')",
  'def riff(t):',"    p=Phrase([(0,.35,50,100),(.5,.2,57,82)],length=1)","    t.play(p,at=a.bar(1),repeat=4)",
  "for name in ['左吉他','右吉他']:","    g=s.instrument('guitar',name=name,gain=-6)","    g.rig(amp='crunch',cabinet='4x12',drive=.25,outputDb=-6)","    riff(g)"].join('\n')
test('prepare → produce → remix via public tools, one mix, revision and analysis scope',async t=>{
  const {run,w}=setup(t),[project,study]=toolsFor((_,a)=>run(a)),call=async a=>JSON.parse(await project.execute(a,{agent:{}}))
  assert.ok(study.parameters.properties.action.enum.includes('audit'))
  const ready=await call({action:'prepare',instruments:['不存在','builtin']});assert.ok(ready.environment);assert.equal(ready.items.length,2)
  const dry=await call({action:'produce',code,validateOnly:true,outputs:['wav']});assert.equal(dry.status,'validated',JSON.stringify(dry));assert.equal(existsSync(w.index()),false)
  const made=await call({action:'produce',code,outputs:['wav','mp3','flac','eamusic','mid'],exactSeconds:4})
  assert.equal(made.status,'done',JSON.stringify(made));assert.equal(made.revision,1);assert.equal(made.delivery.ready,true);assert.equal(made.duration,4)
  assert.deepEqual(made.files.map(x=>extname(x)),['.wav','.mp3','.flac','.eamusic','.mid']);assert.ok(made.files.every(existsSync));assert.equal(made.levels.length,2)
  const log=JSON.parse(readFileSync(made.report,'utf8'));assert.equal(log.extra.length,2);assert.equal(log.diagnostics.sections.length,2)
  assert.equal(log.diagnostics.master.rmsDb.toFixed(1),made.analysis.rmsDb.toFixed(1));assert.equal(made.cacheHits,0)
  const {id,revision}=made
  assert.equal((await run({action:'preflight',id,revision})).ok,true)
  const remix=await call({action:'remix',id,revision,adjustments:[{track:'左吉他',gainDelta:-3,pan:-.8},{track:'右吉他',pan:.8}],render:true,stems:true})
  assert.equal(remix.status,'done',JSON.stringify(remix));assert.equal(remix.cacheHits,2);assert.equal(remix.revision,2);assert.equal(remix.files.length,3)
  assert.notEqual(remix.path,made.path);assert.equal((await run({action:'get'})).saved.latestFullMix.path,remix.path)
  await assert.rejects(run({action:'produce',id,revision,outputs:['mp3']}),/冲突/)
  const sync=await call({action:'produce',id,revision:2,code:code.replace('50,100','50,94'),outputs:['mid']})
  assert.equal(sync.status,'done');assert.equal(sync.revision,3);assert.equal(sync.files.length,1);assert.equal((await run({action:'get'})).tracks[0].gain,-9)
  const reimport=await call({action:'produce',path:made.files[3],outputs:['wav']});assert.notEqual(reimport.id,id);assert.equal(reimport.status,'done',reimport.error)
  assert.deepEqual(readFileSync(made.path),readFileSync(reimport.path))
})

test('non-audio freedom, partial success, aggregate preflight, explicit selection, stale revision and cancellation',async t=>{
  const {w,run}=setup(t)
  const bad=code.replace("instrument('guitar'","instrument('sfz-0123456789abcdef',kind='guitar'")
  const failed=await run({action:'produce',code:bad,outputs:['wav','mid']});assert.equal(failed.status,'failed');assert.equal(failed.written,false);assert.ok(failed.errors.length>=2);assert.equal(w.list().length,0)
  const ok=await run({action:'produce',code:bad,outputs:['mid','lrc']});assert.equal(ok.status,'partial',JSON.stringify(ok));assert.equal(ok.files.length,1);assert.equal(ok.delivery.ready,false)
  const item=await run({action:'produce',code});assert.equal(item.written,true);assert.deepEqual(item.files,[])
  const {id,revision}=item
  const queued=await run({action:'produce',id,revision,wait:false,outputs:['wav']});assert.equal(queued.status,'queued');await run({action:'cancel',jobId:queued.jobId});await w.queue;assert.equal((await run({action:'job'})).status,'cancelled')
  const r=await run({action:'produce',id,revision,outputs:['wav'],tracks:['左吉他'],range:[0,1920]});assert.equal(r.delivery.scope,'selection');assert.equal(r.analysis.duration,2)
  const conflict=await run({action:'remix',id,revision,adjustments:[{track:'右吉他',gainDelta:22}],outputs:['wav']});assert.equal(conflict.status,'failed');assert.equal((await run({action:'get'})).revision,1)
  const prev=await run({action:'produce',id,revision,outputs:['wav'],wait:false});await w.queue;assert.equal(prev.status,'queued');assert.equal((await run({action:'job'})).delivery.current,true)
  await run({action:'edit',id,revision,ops:[{op:'track',track:'右吉他',set:{pan:.25}}]});assert.equal((await run({action:'job'})).delivery.current,false)
})

test('prepare and production keep key evidence under tight output budgets',()=>{
  const terms=Array.from({length:12},(_,i)=>({query:'乐器'+i,items:[{id:'sfz-0000000000000000',name:'音色',kinds:['guitar'],available:true,limitations:'示例'.repeat(200)}]}))
  for(const budget of [2000,6000]){
    const text=compact({environment:{ffmpeg:true},items:terms,sdk:{time:'拍'}},budget)
    assert.ok(text.length<=budget);const x=JSON.parse(text);assert.equal(x.items.length,12);assert.ok(x.items.every(r=>r.items[0].id))
    const job=JSON.parse(compact({action:'produce',id:'draft',revision:1,status:'done',report:'metrics',files:Array(64).fill('a'.repeat(250)),levels:Array(64).fill(['g',1,2]),path:'master',analysis:{lufs:-18}},budget))
    assert.equal(job.path,'master');assert.equal(job.report,'metrics');assert.equal(job.analysis.lufs,-18)
  }
})

test('actual folk solo mappings: each measured with the same notes, not substituted',{skip:process.env.EAC_SFIZZ_TEST!=='1',timeout:180000},async t=>{
  const {w,root}=setup(t,true),catalog=await w.library.catalog(),p=create({title:'音色验证',bars:9,bpm:120})
  p.tracks=[]
  const ops=[]
  for(const key of ['suona-oboe_sustain','suona-oboe_staccato','suona-oboe_vibrato','xiao_sustain','xiao_vibrato','xiao_staccato','guzheng_pluck']){
    for(const suffix of ['_solo','_balanced_solo']){
      const name=key+suffix,source=catalog.instruments.find(x=>x.path?.endsWith(name+'.sfz'))
      assert.ok(source?.available,name)
      const pitches=key.startsWith('suona')?[58,62,65,70,74,77,82,86,89]:key.startsWith('xiao')?[56,58,60,62,65,67,69,70,72]:[43,50,55,57,60,62,65,67,72]
      ops.push({op:'addTrack',name,kind:source.kinds[0],alias:name},{op:'track',track:name,set:{instrument:source.id,gain:-14}},
        {op:'write',track:name,notes:pitches.flatMap((k,i)=>[[i*1920,720,k,96],[i*1920+960,720,k,96]])})
    }
  }
  p.markers=Array.from({length:9},(_,i)=>({name:String(i),tick:1920*i}));applyOps(p,ops)
  const a=await render(p,{dir:root,catalog,workspace:root,analysis:true})
  const levels=a.diagnostics.sections
  for(const [i,x] of a.diagnostics.tracks.entries()){
    const arr=levels.map(s=>s.tracks[i].rmsDb);assert.ok(arr.every(Number.isFinite))
    console.log(x.name,'worst adjacent delta dB',Math.max(...arr.slice(1).map((v,j)=>Math.abs(v-arr[j]))).toFixed(2))
  }
})

test('optional real project: imported copy only, shared master and cached remix',{skip:!process.env.EAC_REAL_SCORE,timeout:180000},async t=>{
  const {root,run}=setup(t,true),path=join(root,'source.eamusic');copyFileSync(process.env.EAC_REAL_SCORE,path)
  const start=performance.now(),mix=await run({action:'produce',path,outputs:['wav','mp3','mid','eamusic'],exactSeconds:45})
  assert.equal(mix.status,'done',JSON.stringify(mix));assert.equal(mix.levels.length,14);assert.equal(mix.events,1839);assert.equal(mix.delivery.ready,true)
  const warnings=JSON.parse(readFileSync(mix.report,'utf8')).diagnostics.warnings
  assert.ok(mix.warnings.some(x=>x.includes('未充分起响')))
  console.log('mix',Math.round(performance.now()-start),'ms',mix.analysis.lufs,mix.analysis.truePeakDb,createHash('sha256').update(readFileSync(mix.path)).digest('hex'),warnings.map(x=>x.message))
  assert.ok(warnings.some(x=>x.code==='duplicate-wave'));assert.ok(warnings.some(x=>x.code==='missing-instrument'))
  const t0=performance.now(),r=await run({action:'remix',id:mix.id,revision:1,adjustments:[{track:'唢呐·踏焰',gainDelta:-1}],outputs:['wav']})
  assert.equal(r.status,'done',r.error);assert.equal(r.cacheHits,14);console.log('remix',Math.round(performance.now()-t0),'ms',r.cacheHits,'cache hits')
  assert.equal((await analyze(r.path)).duration,45)
})
