import test from 'node:test'
import assert from 'node:assert/strict'
import {musicBandInput,musicBandApply,musicBandReport,musicBandCanMute,musicBandAudio,musicBandStatus,musicBandCompletion} from './band.js'
import {musicEnvClass} from './environment.js'
import {musicCoverGuard,musicCoverUpload} from './cover.js'

const t=(_,en)=>en
test('optional pack and empty notes are not failures or candidate tracks',()=>{
  assert.equal(musicEnvClass('empty'),'other');assert.equal(musicEnvClass('unavailable'),'issue')
  assert.match(musicBandCompletion({mode:'direct',tracks:[{count:0}]},t),/No notes/)
  assert.match(musicBandCompletion({mode:'sixStem',tracks:[]},t),/Separation complete/)
  assert.match(musicBandCompletion({tracks:[{count:0},{count:2}]},t),/1 candidate/)
})
const p={id:'score',revision:4,tracks:[{id:'audio',backing:true,assetId:'song'}]}
const draft={source:'backing',parts:['guitar','bass'],mode:'score',device:'auto',splitLead:true,threshold:'',quantize:0}
const analysis={id:p.id,revision:p.revision,analysisId:'result',source:{assetId:'song'},stems:[{stem:'bass',path:'do-not-send'}],
  tracks:[{id:'part-0',stem:'guitar',count:0},{id:'part-1',stem:'bass',count:3},{id:'part-2',stem:'guitar',count:5}]}
test('band: only active controls travel to the host; separate-only does not inherit thresholds or part choices',()=>{
  const a=musicBandInput({...draft,path:'unrelated',assetId:'old'},p,[],t)
  assert.deepEqual(a,{action:'transcribeBand',id:'score',revision:4,device:'auto',parts:['bass','guitar'],wait:false,quantize:0,splitLead:true})
  const b=musicBandInput({...draft,mode:'stems',parts:[],threshold:'garbage',device:'cpu'},p,[],t)
  assert.deepEqual(b,{action:'transcribeBand',id:'score',revision:4,device:'cpu',parts:['drums','bass','guitar','piano','other','vocals'],separateOnly:true,wait:false})
  const c=musicBandInput({...draft,parts:['bass'],threshold:'0',quantize:.5,device:'cuda',source:'asset',assetId:'one'},p,[{id:'one',exists:true}],t)
  assert.equal(c.threshold,0);assert.equal(c.quantize,.5);assert.equal(c.assetId,'one');assert.equal(c.splitLead,false);assert.equal(c.device,'cuda')
  for(const bad of [{source:'file',path:'a.wav'},{source:'file',path:'D:/a.txt'},{source:'asset',assetId:'bad'},{parts:[]},{device:'other'},{threshold:-.1},{quantize:2}])
    assert.throws(()=>musicBandInput({...draft,...bad},p,[{id:'bad',exists:false}],t))
})

test('direct mode: no six-stem options, stale guitar controls, or implied isolated recordings',async()=>{
  for(const stem of ['guitar','piano','bass','vocals','drums','other']){
    const d={...draft,mode:'direct',stem,source:'asset',assetId:'one',threshold:'0'}
    const a=musicBandInput(d,p,[{id:'one',exists:true}],t)
    assert.deepEqual(a,{action:'transcribeBand',id:'score',revision:4,device:'auto',stem,assetId:'one',wait:false,quantize:0,threshold:0,splitLead:stem==='guitar'})
    assert.equal(musicBandInput({...d,source:'file',path:'D:/solo.wav',parts:[]},p,[],t).path,'D:/solo.wav')
  }
  for(const bad of [{stem:'strings'},{stem:''},{stem:'bass',device:'cuda'}])assert.throws(()=>musicBandInput({...draft,mode:'direct',...bad},p,[],t))
  const result=musicBandReport({...analysis,mode:'direct',stem:'other'},p,'result',t)
  assert.deepEqual(result.stems,[])
  await assert.rejects(musicBandAudio(()=>assert.fail('no separated audio'),result,'bass',new AbortController().signal,()=>{},t),/Invalid/)
  assert.deepEqual(musicBandApply(p,result,['part-1'],false,t).tracks,['part-1'])
})

test('band: direct and optional engines remain independently selectable, including legacy CUDA checks',()=>{
  const d={...draft,mode:'direct',stem:'other',parts:[]},six={available:true,inferenceTested:true,separation:{device:'cuda'},poly:{device:'cpu'}}
  const defaults={available:false,basic:{available:true},sixStem:{available:false}}
  assert.equal(musicBandStatus(d,defaults).ready,true)
  assert.equal(musicBandStatus({...d,device:'cuda'},defaults).ready,false)
  assert.equal(musicBandStatus(draft,defaults).ready,false)
  assert.equal(musicBandStatus(draft,six).ready,true)
  assert.equal(musicBandStatus(d,six).ready,false)
  const extended={available:true,basic:{available:false},sixStem:six}
  assert.equal(musicBandStatus(d,extended).ready,false)
  assert.equal(musicBandStatus({...draft,mode:'stems',device:'cuda'},extended).ready,true)
  assert.equal(musicBandStatus({...draft,device:'cuda'},extended).unavailable,true)
  assert.equal(musicBandStatus({...draft,device:'cuda',parts:['drums']},extended).ready,true)
})

test('band: local audio copies by chunk only on start, with revision and session guards',async()=>{
  const file=new File([new Uint8Array(524289)],'score.wav'),d=musicBandInput({...draft,source:'file',path:file},p,[],t)
  const state={enabled:true,project:p},guard=()=>musicCoverGuard(state,p.id,p.revision,t)
  const indices=[]
  const rpc=async a=>{indices.push(a.offset);return {path:'D:/target.wav',offset:a.offset+atob(a.chunk).length}}
  const data=await musicCoverUpload(d,rpc,guard,()=>{},t)
  assert.equal(data.path,'D:/target.wav');assert.equal(data.assetId,undefined);assert.deepEqual(indices,[0,524288]);assert.equal(d.path,file)
  await assert.rejects(musicCoverUpload(d,async a=>{state.enabled=false;return rpc(a)},guard,()=>{},t),/revision/)
  assert.deepEqual(indices,[0,524288,0])
})

test('band: import pins current revision, excludes empty or previously imported parts, and mutes only the matching backing on request',()=>{
  assert.equal(musicBandReport({available:false},p,null,t),null)
  assert.throws(()=>musicBandReport(analysis,{...p,id:'other'},null,t),/revision/)
  assert.throws(()=>musicBandReport(analysis,p,'other-analysis',t),/revision/)
  const r=musicBandReport(analysis,p,'result',t)
  assert.equal(musicBandCanMute(p,r),true);assert.equal(musicBandCanMute(p,{...r,source:{}}),false)
  assert.deepEqual(musicBandApply(p,r,['part-1'],false,t),{action:'applyBand',id:p.id,revision:4,analysisId:'result',tracks:['part-1'],muteBacking:false})
  assert.equal(musicBandApply(p,r,['part-1'],true,t).muteBacking,true)
  for(const selected of [[],['part-1','part-1'],['part-0'],['part-3']])assert.throws(()=>musicBandApply(p,r,selected,false,t),/Select/)
  assert.throws(()=>musicBandApply({...p,tracks:[{...p.tracks[0],locked:true}]},r,['part-1'],true,t),/backing/)
  assert.throws(()=>musicBandApply({...p,tracks:Array(64).fill({})},r,['part-1'],false,t),/64/)
  const after={...p,revision:5,tracks:[...p.tracks,{bandAnalysisId:'result',bandPart:'part-1'}]}
  assert.throws(()=>musicBandApply(after,r,['part-2'],false,t),/Revision/)
  const resumed=musicBandReport(analysis,after,null,t)
  assert.throws(()=>musicBandApply(after,resumed,['part-1'],false,t),/Select/)
  assert.equal(musicBandApply(after,resumed,['part-2'],false,t).revision,5)
})

test('band: preview never sends a path, validates sizes and aborts stale audio loads',async()=>{
  const r=musicBandReport(analysis,p,null,t),stop=new AbortController(),steps=[]
  const rpc=async a=>{assert.deepEqual(a,{action:'bandChunk',id:'score',revision:4,analysisId:'result',stem:'bass',offset:steps.length*2});return {chunk:btoa('xy'),size:4}}
  const blob=await musicBandAudio(rpc,r,'bass',stop.signal,x=>steps.push(x),t)
  assert.equal(await blob.text(),'xyxy');assert.deepEqual(steps,[.5,1])
  await assert.rejects(musicBandAudio(rpc,r,'guitar',stop.signal,()=>{},t),/Invalid/)
  await assert.rejects(musicBandAudio(async()=>({size:1,chunk:btoa('ab')}),r,'bass',stop.signal,()=>{},t),/Invalid/)
  await assert.rejects(musicBandAudio(async()=>{stop.abort();return {size:2,chunk:btoa('xy')}},r,'bass',stop.signal,()=>{},t),{name:'AbortError'})
})
