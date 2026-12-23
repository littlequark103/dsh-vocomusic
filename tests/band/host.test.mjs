import {Workspace} from '../workspace.js'
import {toolsFor} from '../index.js'
import {addBand,computeBand} from './host.js'
import {create} from '../score.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'

test('direct transcription validates stem, parts, device and separation before opening audio',async()=>{
  for(const [options,match] of [[{stem:'../../drums'},/stem/],[{stem:null},/stem/],
    [{stem:'bass',parts:['piano']},/parts/],[{stem:'piano',separateOnly:true},/separateOnly/],
    [{stem:'other',device:'cuda'},/cpu/]]){
    await assert.rejects(computeBand(null,null,{},options,{}),match)
  }
})
function chord(){
  const rate=44100,n=rate*3,b=Buffer.alloc(44+n*2)
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40)
  for(let i=0;i<n;i++){
    const t=i/rate;let x=0
    for(const f of [261.626,329.628,391.995])for(let h=1;h<=4;h++)x+=.14/h*Math.sin(2*Math.PI*f*h*t)*Math.exp(-h*.9*(t%1.5))
    b.writeInt16LE(Math.round(32767*x),44+2*i)
  }
  return b
}
test('bundled CPU: all direct inputs, evidence, cache and safe append without stems',{skip:process.platform!=='win32'||process.arch!=='x64',timeout:120000},async t=>{
  const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,'voco-band-direct-'))
  t.after(()=>{assert.equal(fs.realpathSync(dir),dir);assert.equal(path.dirname(dir),parent);assert.match(path.basename(dir),/^voco-band-direct-\w+$/);fs.rmSync(dir,{recursive:true})})
  const w=new Workspace(dir),sid='direct',file=path.join(dir,'chord.wav')
  fs.writeFileSync(file,chord())
  const p=await w.run(sid,{action:'create',kinds:['keys'],bpm:80,bars:4,title:'直接转录测试'})
  const ref={id:p.id,revision:1}
  const transcribe=async stem=>{
    const job=await w.run(sid,{action:'transcribeBand',...ref,path:'chord.wav',stem,wait:true})
    assert.equal(job.status,'done',job.error)
    const r=job.result
    assert.equal(r.mode,'direct');assert.equal(r.stem,stem);assert.deepEqual(r.stems,[]);assert.deepEqual(r.parts,[stem]);assert.equal(r.cache.separation,null)
    assert.equal(r.device,'cpu');assert.equal(r.engines.source,'bundled');assert.equal(r.engines.separation,undefined)
    assert.ok(r.evidence[stem]);assert.equal(r.tracks[0].stem,stem)
    assert.ok(!fs.existsSync(path.join(path.dirname(r.report),'input.wav')))
    return r
  }
  const keys=new Set()
  for(const stem of ['guitar','piano','other','drums','bass','vocals']){
    const r=await transcribe(stem);assert.equal(r.cache.analysis,false);keys.add(r.analysisKey)
    if(stem==='other'){
      assert.match(r.tracks[0].name,/混合/);assert.match(r.limitations[0],/不是独立分轨/)
      const {items}=await w.run(sid,{action:'bandSummary',...ref,analysisId:r.analysisId,detail:'notes',track:'part-0'})
      assert.ok([60,64,67].every(k=>items.some(n=>n.key===k)))
    }
  }
  assert.equal(keys.size,6)
  const cached=await transcribe('piano');assert.equal(cached.cache.analysis,true)
  const added=await w.run(sid,{action:'applyBand',...ref,analysisId:cached.analysisId,tracks:['part-0']})
  assert.equal(added.revision,2);assert.ok(added.added[0].count)
  fs.writeFileSync(file,Buffer.alloc(50))
  await assert.rejects(w.run(sid,{action:'bandSummary',...ref,revision:2,analysisId:cached.analysisId,detail:'notes',track:'part-0'}),/更换/)
})

test('same cached candidate cannot be appended twice even with a fresh job id',()=>{
  const p=create({kinds:['keys']}),rec={analysisId:'a',analysisKey:'cache',tracks:[{id:'part-0'}],source:{}},data={tracks:[{name:'吉他',kind:'guitar',notes:[{start:0,duration:60,key:67,velocity:89,index:17}]}]}
  addBand(p,rec,data,['part-0']);assert.equal(p.tracks.at(-1).notes[0].sourceIndex,17)
  assert.throws(()=>addBand(p,{...rec,analysisId:'b'},data,['part-0']),/重复/)
  assert.equal(p.tracks.length,2)
})
test('a single program separates a local WAV, imports all nonempty parts, exports and commits once',{skip:!process.env.VOCO_BAND_WAV,timeout:600000},async t=>{
  const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,'voco26-song-'))
  t.after(()=>{assert.equal(path.dirname(fs.realpathSync(dir)),parent);assert.match(path.basename(dir),/^voco26-song-\w+$/);fs.rmSync(dir,{recursive:true})})
  const w=new Workspace(dir),sid='song'
  fs.copyFileSync(process.env.VOCO_BAND_WAV,path.join(dir,'back.wav'))
  const tools=toolsFor((_,a)=>w.run(sid,a)),tool=async(name,a)=>JSON.parse(await tools.find(x=>x.name===name).execute(a,{agent:{}}))
  const p=await w.run(sid,{action:'create',kinds:['keys'],bpm:104,bars:101,title:'整曲隔离测试'}),ref={id:p.id,revision:1}
  const code=['r=p.transcribe(parts=["drums","bass","guitar","piano","other"],path="back.wav",splitLead=True)','parts=[t.id for t in r.tracks if t.count > 0]','added=p.add_band(r.analysisId,parts)','m=p.export("mid")','p.commit("本地分谱")','return [r.duration,r.tracks,r.cache,added,m.path]'].join('\n')
  const a=await tool('music_run',{action:'run',...ref,mode:'commit',code})
  assert.equal(a.status,'done',a.error);assert.equal(a.revision,2);assert.ok(fs.statSync(a.result[4]).size>20)
  t.diagnostic(`seconds ${a.result[0]}: ${a.result[1].map(x=>x.name+':'+x.count).join(' / ')}`)
  const b=await tool('music_analyze',{action:'transcribeBand',id:p.id,revision:2,path:'back.wav',wait:true,options:{parts:['drums','bass','guitar','piano','other'],splitLead:true}})
  assert.equal(b.status,'done',b.error);assert.deepEqual(b.result.cache,{analysis:true,separation:true})
  const c=await tool('music_analyze',{action:'bandSummary',id:p.id,revision:2});assert.ok(c.tracks.every(t=>!t.count||t.imported))
  const v=await tool('music_run',{action:'run',mode:'read',code:'g=p.tracks[1]\nreturn [g.measure().total,len(g.overlaps()),g.measure().key]'})
  assert.equal(v.status,'done',v.error);assert.equal(v.result[0],a.result[3][0].count)
  const edited=await w.run(sid,{action:'edit',id:p.id,revision:2,ops:[{op:'project',set:{bpm:100}}]})
  const latest=await w.run(sid,{action:'bandSummary',id:p.id,revision:edited.revision});assert.ok(latest.gridChanged)
  await assert.rejects(w.run(sid,{action:'applyBand',id:p.id,revision:edited.revision,analysisId:c.analysisId,tracks:['part-0']}),/速度/)
})
