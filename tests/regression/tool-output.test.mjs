import test from 'node:test'
import assert from 'node:assert/strict'
import {compact} from './delivery.js'
import {describeAction,surface,unpackArgs} from './tool-args.js'

const string={type:'string'},integer={type:'integer'}
const decoded=(out,args,budget=6000)=>{
  const text=compact(out,budget,args)
  assert.ok(text.length<=budget)
  return JSON.parse(text)
}
const song={id:'song',revision:6,title:'夜',parentId:'parent'}
const path='D:/示例工作区/作品/夜/混音.wav'
const r={...song,jobId:'mix',action:'render',format:'wav',status:'done',report:'measurement.json',
  levels:[['主唱',-18,-5]],sections:[['间奏',23,-14]],units:'dBFS',cacheHits:3,
  result:{...song,action:'render',format:'wav',files:[path],path,duration:160,mode:'mix',vocalMode:'a2',range:[0,1600],scope:'experiment',ready:true,
    notices:[{engine:'external-vocal',singer:'洛天依',notice:'绑定 WAV'},{engine:'sfizz',source:'g',license:'署名：演奏者'}]},
  delivery:{id:'song',revision:6,path,duration:160,scope:'experiment',ready:true,current:true,next:'evaluate'},
  analysis:{path,peakDb:-3,clipping:false,silent:false,lufs:-15,duration:160}}

test('tool-only projections: undeclared parameters remain rejected, full and paged options discoverable',()=>{
  const spec={id:string,revision:integer,jobId:string}
  const args=unpackArgs({action:'get',options:{full:true}},spec)
  assert.deepEqual(args,{action:'get',full:true})
  assert.deepEqual(unpackArgs({action:'versions',options:{offset:2,limit:3}},spec),{action:'versions',offset:2,limit:3})
  assert.deepEqual(unpackArgs({action:'job',jobId:'mix',options:{part:'notices',offset:0}},spec),{action:'job',jobId:'mix',part:'notices',offset:0})
  for(const a of [{action:'get',options:{full:'true'}},{action:'versions',options:{limit:0}},{action:'job',options:{offset:1}},{action:'job',options:{part:'invalid'}},{action:'read',options:{full:true}}])assert.throws(()=>unpackArgs(a,spec))
  const defs=[['music_project','get versions',null,spec]]
  assert.ok(describeAction(defs,'get').items[0].parameters['options.full'])
  assert.ok(describeAction(defs,'versions').items[0].parameters['options.offset'])
  const run=surface('music_run',{id:string,revision:integer,mode:string,code:string,path:string,wait:{type:'boolean'}})
  assert.deepEqual(Object.keys(run.properties),['id','revision','mode','code','path','wait'])
})

test('render or job deduplicates matching fields only; keeps audio origin, attribution, scope, measurements, paths',()=>{
  const before=structuredClone(r)
  for(const action of ['render','job']){
    const out=decoded(r,{action})
    assert.ok(out.compact);assert.ok(JSON.stringify(out).length<JSON.stringify(r).length)
    assert.equal(out.result.path,path);assert.equal(out.result.vocalMode,'a2')
    assert.deepEqual(out.result.notices,r.result.notices);assert.deepEqual(out.levels,r.levels);assert.deepEqual(out.sections,r.sections)
    assert.equal(out.analysis.lufs,-15);assert.equal(out.delivery.current,true);assert.equal(out.delivery.scope,'experiment')
    assert.deepEqual(decoded(r,{action,full:true}),r)
  }
  assert.deepEqual(before,r);assert.deepEqual(decoded(r),r)
  const stale={...r,delivery:{...r.delivery,current:false,ready:false,blockers:['工程已更改']}}
  const v=decoded(stale,{action:'job'})
  assert.equal(v.delivery.ready,false);assert.equal(v.result.ready,true);assert.deepEqual(v.delivery.blockers,['工程已更改'])
  const stem={...r,result:{...r.result,files:[path,'stem.wav']}}
  assert.deepEqual(decoded(stem,{action:'render'}).result.files,stem.result.files)
  const guide={...r,delivery:{...r.delivery,guideOnly:true,vocalSynthesized:false},result:{...r.result,guideOnly:true,vocalSynthesized:false,vocalMode:'guide'}}
  const g=decoded(guide,{action:'render'});assert.equal(g.delivery.guideOnly,true);assert.equal(g.result.vocalSynthesized,false)
})

test('version pages advance, including full paths, without losing latest metadata or changing source arrays',()=>{
  const a=Array.from({length:55},(_,i)=>({revision:55-i,manual:i%2===0,label:'修订 '+i,file:'path'.repeat(80)+i,baseline:'B',updated:i}))
  const d=decoded(a,{action:'versions'});assert.equal(d.total,55);assert.equal(d.items.length,6);assert.equal(d.next,6);assert.ok(d.items[0].manual)
  assert.deepEqual(decoded(a.slice(0,1),{action:'versions'}),a.slice(0,1))
  let offset=0,items=[]
  while(offset!==null){const page=decoded(a,{action:'versions',offset,full:true},2000);assert.ok(page.next==null||page.next>offset);items.push(...page.items);offset=page.next}
  assert.deepEqual(items,a)
})

test('get, edit, import, snapshot preserve user locks, external vocal, affected tracks, warnings, and rebind',()=>{
  const lead={id:'voice',kind:'vocal',pendingSinger:'洛天依',mute:true,locked:true,manual:3,protected:2}
  const data={...song,file:'v6.json',tracks:[lead,{kind:'guitar',id:'g',notes:8,gain:-5,mute:false,locked:false,solo:false,clips:0}],
    rebind:'重新关联',notices:['重新关联','手调'],warnings:['保留'],outputs:[{path},{path:'old'}]}
  for(const action of ['get','edit','import','snapshot']){
    const x=decoded(data,{action});assert.equal(x.rebind,data.rebind);assert.equal(x.file,data.file);assert.equal(x.revision,6);assert.deepEqual(x.warnings,data.warnings)
    assert.deepEqual((x.tracks||x.vocals)[0],lead);assert.equal(x.notices[0],'手调')
    if(action==='snapshot')assert.equal(x.trackCount,2);else assert.equal(x.tracks[1].gain,-5)
    assert.deepEqual(decoded(data,{action,full:true}),data)
  }
})

test('oversize attributions, paths and failures can be retrieved by job without replaying writes',()=>{
  const notices=Array.from({length:40},(_,i)=>({track:i,license:'版权声明'.repeat(20),engine:i===39?'external-vocal':'sfizz'}))
  const files=[path,...Array.from({length:40},(_,i)=>path+i)]
  const out={...r,result:{...r.result,notices,files}}
  const summary=decoded(out,{action:'render'},2000)
  assert.equal(summary.result.path,path);assert.equal(summary.noticesTotal,40);assert.deepEqual(summary.vocalEngines,['external-vocal'])
  assert.equal(summary.analysis.lufs,-15);assert.equal(summary.jobId,'mix')
  const failure={id:'project',action:'render',jobId:'failed',status:'failed',error:'无映射',preflight:{ok:false,errors:files,warnings:[]}}
  const bad=decoded(failure,{action:'job'},2000);assert.equal(bad.status,'failed');assert.equal(bad.error,'无映射');assert.ok(bad.preflight.errors.length)
  for(const [part,list] of [['notices',notices],['files',files],['errors',files]]){
    let offset=0,items=[]
    while(offset!==null){const page=decoded(part==='errors'?failure:out,{action:'job',part,offset},2000);assert.ok(page.next==null||page.next>offset);items.push(...page.items);offset=page.next}
    assert.deepEqual(items,list)
  }
})

test('runtime custom result and large-result reference survive render projection and response limits',()=>{
  for(const action of ['run','job']){
    const custom={...song,action:'run',jobId:'run-id',written:true,status:'done',rebind:'重绑',result:{path:'abc',items:[1,2],notes:'自定义'}}
    assert.deepEqual(decoded(custom,{action}),custom)
    const ref={...custom,result:{ref:'r',size:200000,path},files:[path,...Array(80).fill(path)]}
    const x=decoded(ref,{action},2000);assert.equal(x.jobId,'run-id');assert.deepEqual(x.result,ref.result);assert.equal(x.rebind,'重绑');assert.equal(x.written,true);assert.equal(x.revision,6);assert.equal(x.files[0],path)
  }
})
