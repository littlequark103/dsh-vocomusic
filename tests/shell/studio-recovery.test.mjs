import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnosticSummary} from '../production.js'
import {musicMeasurementData,musicRecoveryAudio} from './studio.js'
import {createMusicChannel} from './state.js'

const report={tracks:[{id:'d',name:'鼓组',rmsDb:-45.453,peakDb:-18.999}],
  sections:[{name:'开头',start:0,rmsDb:null}],warnings:[{tracks:['d'],message:'试听'}],warningCount:5}

test('render summary without reviewHints keeps levels and sections without generating hints',()=>{
  const job=Object.freeze({...diagnosticSummary(report),report:'diagnostics.json'})
  assert.equal('findings' in job,false)
  assert.deepEqual(musicMeasurementData(job),{levels:[['鼓组',-45.453,-18.999]],sections:[['开头',0,null]],
    findings:[],findingCount:0,report:'diagnostics.json'})
})

test('explicit hints retain the total count and tolerate missing or invalid optional fields',()=>{
  const job=diagnosticSummary(report,true)
  assert.deepEqual(musicMeasurementData(job).findings,['鼓组 · 试听'])
  assert.equal(musicMeasurementData(job).findingCount,5)
  assert.deepEqual(musicMeasurementData({levels:[null,{},[],[{},0,1]],sections:'invalid',report:[],
    findings:[null,'',{},'提示'],findingCount:-1}),{levels:[],sections:[],findings:['提示'],findingCount:1,report:''})
  for(const x of [null,undefined,{}, {levels:[],findings:{length:50}}]){
    assert.deepEqual(musicMeasurementData(x),{levels:[],sections:[],findings:[],findingCount:0,report:''})
  }
})

test('recovery only plays an existing audio output from the current project, never a stale measurement substitute',()=>{
  const mix={id:'p',path:'mix.wav',revision:11},old={id:'p',path:'old.mp3',revision:5}
  const s={project:{id:'p',revision:11},outputs:[null,{}, {id:'other',path:'other.wav'},
    {id:'p',path:'project.eamusic'},old,mix],job:{id:'p',result:{path:'mix.wav'}}}
  assert.equal(musicRecoveryAudio(s),mix)
  assert.equal(musicRecoveryAudio(s,old.path),old)
  assert.equal(musicRecoveryAudio(s,'expired.wav'),undefined)
  assert.equal(musicRecoveryAudio(s,'other.wav'),undefined)
  assert.equal(musicRecoveryAudio({...s,job:{id:'p',result:old}}),mix)
  assert.equal(musicRecoveryAudio({...s,job:null}),mix)
  assert.equal(musicRecoveryAudio({...s,outputs:{}}),undefined)
  assert.equal(musicRecoveryAudio(null),undefined)
})

test('retry refreshes through status without discarding or submitting an unsaved score',async t=>{
  const calls=[]
  const c=createMusicChannel('session',async(s,a)=>{
    calls.push(a.action)
    return {enabled:true,id:'p',revision:11,project:{id:'p',revision:11,title:'saved'}}
  },zh=>zh)
  t.after(()=>c.dispose())
  const draft={id:'p',revision:11,title:'draft'}
  c.set({enabled:true,dirty:true,project:draft})
  await c.sync(true)
  assert.equal(c.snapshot().project,draft)
  assert.equal(c.snapshot().dirty,true)
  assert.deepEqual(calls,['status'])
  c.set({dirty:false})
})
