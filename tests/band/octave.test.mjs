import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import {Workspace} from '../workspace.js'
import {toolsFor} from '../index.js'

test('bandSummary advertises octaveReview and accepts it in Agent options',async()=>{
  const tools=toolsFor((_,a)=>a)
  const call=(name,args)=>tools.find(t=>t.name===name).execute(args,{agent:{}})
  assert.match(await call('music_knowledge',{action:'parameters',query:'bandSummary'}),/octaveReview/)
  const r=JSON.parse(await call('music_analyze',{action:'bandSummary',options:{detail:'octaveReview'}}))
  assert.equal(r.detail,'octaveReview')
})

// Optional QA-2333 fixture: point at its original 48 kHz piano stem, not the mix.
test('bundled CPU: QA piano review, raw override, report cache and safe append',{
  skip:!process.env.VOCO_TEST_QA_PIANO,timeout:90000
},async t=>{
  const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,'vm-octave-'))
  t.after(()=>{
    assert.equal(fs.realpathSync(dir),dir);assert.equal(path.dirname(dir),parent)
    assert.match(path.basename(dir),/^vm-octave-\w+$/);fs.rmSync(dir,{recursive:true})
  })
  fs.copyFileSync(process.env.VOCO_TEST_QA_PIANO,path.join(dir,'piano.wav'))
  const w=new Workspace(dir),sid='qa-octave'
  const p=await w.run(sid,{action:'create',kinds:['keys'],bpm:120,bars:8,title:'弱八度测试'})
  const tools=toolsFor((_,a)=>w.run(sid,a))
  const call=async (args,name='music_analyze')=>JSON.parse(await tools.find(t=>t.name===name).execute(
    {id:p.id,revision:p.revision,...args},{agent:{}}))
  const transcribe=async options=>{
    const job=await call({action:'transcribeBand',path:'piano.wav',options:{stem:'piano',...options},wait:true})
    assert.equal(job.status,'done',job.error);return job.result
  }
  const detail=async (r,options)=>call({action:'bandSummary',analysisId:r.analysisId,options})
  const all={detail:'notes',track:'part-0',limit:64}
  const raw=await transcribe({threshold:.35}),r=await transcribe({})
  assert.equal(raw.tracks[0].count,34);assert.equal(r.tracks[0].count,32)
  assert.equal(r.cache.analysis,false);assert.equal((await transcribe({})).cache.analysis,true)
  assert.equal(r.tracks[0].octaveReviewCount,2)
  assert.equal((await detail(raw,{detail:'octaveReview'})).total,0)
  const review=(await detail(r,{detail:'octaveReview'})).items
  assert.deepEqual(review.map(n=>[n.key,n.index,n.lowerIndex]),[[77,14,13],[79,23,22]])
  assert.deepEqual((await detail(r,{detail:'octaveReview',offset:1,limit:1})).items,review.slice(1))
  const result=await call({action:'run',mode:'read',code:`return p.band("${r.analysisId}").octaveReview`},'music_run')
  assert.deepEqual(result.result,review)
  const kept=(await detail(r,all)).items,original=(await detail(raw,all)).items
  const combined=[...kept,...review.map(({lowerIndex,stem,...n})=>n)].sort((a,b)=>a.index-b.index)
  assert.deepEqual(combined,original)
  const applied=await call({action:'applyBand',analysisId:r.analysisId,options:{tracks:['part-0']}})
  assert.equal(applied.added[0].count,32)
})
