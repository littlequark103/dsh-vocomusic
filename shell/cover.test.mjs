import test from 'node:test'
import assert from 'node:assert/strict'
import {musicCoverInput,musicCoverUpload,musicCoverRange,musicCoverGuard,musicCoverTarget,musicCoverSinger,musicCoverArtifact,musicCoverChart,musicCoverRetry,musicCoverMemory} from './cover.js'

const t=(_,en)=>en,noop=()=>{},base={path:'"D:\\songs\\mix.m4a"',singer:'洛天依',mode:'model'}

test('separation RAM hint distinguishes missing, blocked, low and normal headroom',()=>{
  const hint=availableMiB=>musicCoverMemory({availableMiB,minimumMiB:768,parallelMiB:1450},zh=>zh)
  assert.equal(musicCoverMemory(undefined,t),'')
  assert.match(hint(700),/700 MiB.*768 MiB.*68 MiB.*缓存/)
  assert.match(hint(815),/单路/)
  assert.match(hint(1450),/重新检测/)
})

test('prepare only sends active fields and never carries an old project or mixed consent',()=>{
  const d={...base,vocalPath:'C:/v.wav',backingPath:'C:/b.wav',allowMixed:true,lyricsPath:'C:/l.lrc',lyrics:'  夏天 ',id:'old',revision:7}
  assert.deepEqual(musicCoverInput(d,t),{action:'prepareCover',path:'D:\\songs\\mix.m4a',singer:'洛天依',wait:false,lyrics:'夏天'})
  const stems=musicCoverInput({...d,mode:'stems',modelPath:'C:/unused.ckpt',lyricMode:'file'},t)
  assert.deepEqual(stems,{action:'prepareCover',path:'D:\\songs\\mix.m4a',singer:'洛天依',wait:false,vocalPath:'C:/v.wav',backingPath:'C:/b.wav',lyricsPath:'C:/l.lrc'})
  assert.throws(()=>musicCoverInput({...base,mode:'mixed'},t),/Confirm/)
  assert.equal(musicCoverInput({...base,mode:'mixed',allowMixed:true},t).allowMixed,true)
  assert.throws(()=>musicCoverInput({...base,mode:'stems'},t),/dry vocal/)
  assert.throws(()=>musicCoverInput({...base,modelPath:'relative.ckpt'},t),/absolute/)
  assert.deepEqual(musicCoverRange('','',t),{})
  assert.deepEqual(musicCoverRange('0','17.3',t),{rangeSeconds:[0,17.3]})
  for(const pair of [['','1'],['0',''],['2','2'],['-1','1'],['10','2'],['NaN','5']])assert.throws(()=>musicCoverRange(...pair,t))
})

test('dry-source upload is deduplicated, ordered and lyrics are decoded in the client',async()=>{
  const path=new File([new Uint8Array(524290)],'干声.wav'),lyricsPath=new File(['\ufeff[00:17.30]春天'],'春天.lrc')
  const input=musicCoverInput({...base,mode:'stems',drySource:true,path,lyricsPath,lyricMode:'file'},t),chunks=[]
  const result=await musicCoverUpload(input,async a=>{
    assert.equal(a.name,'干声.wav');chunks.push([a.action,a.offset,a.last]);return {path:'D:/import/干声.wav',offset:a.offset+atob(a.chunk).length}
  },noop,noop,t)
  assert.deepEqual(chunks,[['upload',0,false],['upload',524288,true]])
  assert.equal(result.path,'D:/import/干声.wav');assert.equal(result.vocalPath,result.path)
  assert.equal(result.lyrics,'[00:17.30]春天');assert.equal(result.lyricsPath,undefined)
  assert.equal(result.backingPath,undefined)
})

test('disabled, saving, dirty, conflicted and switched sessions block preparation, including between chunks',async()=>{
  const state={enabled:true,project:{id:'one',revision:1}}
  musicCoverGuard(state,'one',1,t);musicCoverGuard({enabled:true},undefined,undefined,t)
  for(const patch of [{enabled:false},{dirty:true},{saving:true},{conflict:true},{project:{id:'two',revision:1}},{project:{id:'one',revision:2}}]){
    assert.throws(()=>musicCoverGuard({...state,...patch},'one',1,t),/revision/)
  }
  const input=musicCoverInput({...base,path:new File([new Uint8Array(524290)],'src.wav')},t)
  let calls=0
  await assert.rejects(musicCoverUpload(input,async()=>{calls++;state.dirty=true;return {offset:524288,path:'D:/x.wav'}},()=>musicCoverGuard(state,'one',1,t),noop,t),/unsaved/)
  assert.equal(calls,1)
  await assert.rejects(musicCoverUpload(input,async()=>({offset:1,path:'D:/x.wav'}),noop,noop,t),/Incomplete/)
})

test('cover recovery selects by stable part id, never by duplicate name, order or a missing stale part',()=>{
  const a={id:'a',name:'主唱',kind:'vocal',notes:[{}]},b={...a,id:'b',analysisId:'second'}
  const p={tracks:[{id:'source',kind:'audio',notes:[]},a,b]}
  assert.equal(musicCoverTarget().voice,undefined)
  assert.equal(musicCoverTarget(p,null,'source').voice,undefined)
  assert.equal(musicCoverTarget(p,null,'source','second').voice,b)
  assert.equal(musicCoverTarget(p,'a','b','second').voice,a)
  assert.equal(musicCoverTarget(p,null,'b').voice,b)
  assert.equal(musicCoverTarget(p,'removed','a','second').voice,undefined)
  assert.equal(musicCoverTarget({tracks:[a]},'removed','a').voice,undefined)
  assert.equal(musicCoverTarget({tracks:[b,{...b,id:'old'}]},null,null,'second').voice,undefined)
})

test('a reopened analysis restores its own singer; explicit overrides cannot transfer to a different analysis',()=>{
  const current={analysisId:'a',singer:'beike-0.6.0'}
  assert.equal(musicCoverSinger(current,null,'洛天依'),'deepseek贝壳')
  assert.equal(musicCoverSinger(current,{id:'other',singer:'绮萱'},'洛天依'),'deepseek贝壳')
  assert.equal(musicCoverSinger(current,{id:'a',singer:'绮萱'},'洛天依'),'绮萱')
  assert.equal(musicCoverSinger({analysisId:'b',singer:'custom'},null,'洛天依'),'custom')
})

test('new pending analysis B must not get paired with selected part A or displace A when charting',()=>{
  const a={id:'v1',name:'主唱',kind:'vocal',notes:[{}],analysisId:'A'},b={...a,id:'v2',analysisId:'B'}
  for(const tracks of [[a],[b,a]]){
    const {voices,voice}=musicCoverTarget({tracks},'v1','v2','B')
    for(const view of ['vocal-pitch','spectrogram','notes','lyrics-beats'])assert.deepEqual(musicCoverChart(voices,voice,'B',view),{analysisId:'A',track:'v1'})
  }
  assert.equal(musicCoverChart([a,b],null,'B','notes'),null)
  assert.equal(musicCoverChart([a],{id:'unmatched'},'B','notes'),null)
  assert.deepEqual(musicCoverChart([],null,'B','notes'),{analysisId:'B'})
  assert.deepEqual(musicCoverChart([a,b],a,'B','arrangement'),{analysisId:'B'})
})

test('retry uses the current project revision and exact source without sending new-project fields or uploading the old file',async()=>{
  const p={id:'p',revision:8,assets:[{role:'reference',id:'x',path:'D:/work/x.wav'},{role:'reference',id:'y',path:'D:/work/y.wav'}]}
  const summary={id:'p',sourceRevision:3,sourceAssetId:'x'},d={...base,title:'New',mode:'stems',drySource:true,lyrics:'歌词',backingPath:'D:/work/b.wav',path:new File(['x'],'old.wav')}
  for(const status of ['failed','cancelled']){
    const retry=musicCoverRetry(p,{id:'p',action:'prepareCover',status,assetId:'y'},summary)
    const request=musicCoverInput(d,t,retry)
    assert.deepEqual(request,{action:'prepareCover',id:'p',revision:8,assetId:'y',singer:'洛天依',vocalPath:'D:/work/y.wav',backingPath:'D:/work/b.wav',lyrics:'歌词',wait:false})
    assert.deepEqual(await musicCoverUpload(request,()=>assert.fail('should not upload'),noop,noop,t),request)
  }
  const stale=musicCoverRetry(p,null,summary)
  assert.equal(stale.assetId,'x');assert.equal(stale.revision,8)
  assert.equal(musicCoverRetry(p,{id:'other',action:'prepareCover',assetId:'x'},null),null)
  assert.equal(musicCoverRetry(p,null,{...summary,sourceAssetId:'gone'}),null)
  assert.equal(musicCoverRetry({...p,coverSource:'x'},null,null).assetId,'x')
  assert.throws(()=>musicCoverInput(d,t,{...stale,revision:0}),/Check/)
  assert.throws(()=>musicCoverInput({...d,mode:'mixed'},t,stale),/Confirm/)
  const mixed=musicCoverInput({...d,mode:'mixed',allowMixed:true},t,stale)
  assert.equal(mixed.allowMixed,true);assert.equal(mixed.path,undefined);assert.equal(mixed.vocalPath,undefined)
  const model=musicCoverInput({...d,mode:'model',modelPath:'D:/work/model.ckpt'},t,stale)
  assert.equal(model.modelPath,'D:/work/model.ckpt');assert.equal(model.lyrics,'歌词');assert.equal(model.title,undefined)
})

test('recovery never labels unfinished exports, cancelled charts or cross-version results as usable',()=>{
  const job={id:'p',revision:3,jobId:'j',status:'done',result:{id:'p',revision:3,format:'svip3',path:'score.svip3',scoreVerified:true}}
  const restore=x=>musicCoverArtifact(x,'p',3,'a')
  assert.equal(restore(job).scoreVerified,true)
  for(const status of ['queued','running','cancelling','cancelled'])assert.equal(restore({...job,status}),null)
  assert.equal(restore({...job,revision:4}),null)
  assert.equal(restore({...job,id:'q'}),null)
  assert.equal(restore({...job,status:'failed',result:{...job.result,scoreVerified:false}}).failed,true)
  const graph={...job,action:'visualize',result:{path:'plot.png',analysisId:'a'}}
  assert.equal(restore(graph).graph,true)
  assert.equal(restore({...graph,status:'failed'}),null)
  assert.equal(restore({...graph,result:{...graph.result,analysisId:'b'}}),null)
})
