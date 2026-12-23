import test from 'node:test'
import assert from 'node:assert/strict'
import {monitorRevision,studioPreview,musicBackingCandidate,musicRenderSelection} from './desk.js'

test('render derives selected-note bounds, SVIP references exclude disposable monitor files',()=>{
  const p={tracks:[{id:'v',notes:[{id:'a',start:480,duration:120},{id:'b',start:0,duration:120}]}]}
  assert.deepEqual(musicRenderSelection(p,{track:'v',ids:['a','b']}).range,[0,600])
  assert.deepEqual(musicRenderSelection(p,{track:'v',ids:['a'],range:[0,100]}).range,[0,100])
  assert.equal(musicBackingCandidate({autoPreview:true,scope:'full',ready:true}),false)
  assert.equal(musicBackingCandidate({scope:'backing',ready:true}),true)
})

test('opening, switching and enabling never trigger an automatic render; rapid edits keep latest version',()=>{
  const start=monitorRevision(null,'one',3,true)
  assert.equal(start.pending,false)
  const task=monitorRevision(monitorRevision(start,'one',4,true),'one',5,true)
  assert.deepEqual(task,{id:'one',revision:5,pending:true})
  assert.equal(monitorRevision(task,'one',5,true),task)
  assert.equal(monitorRevision(task,'two',6,true).pending,false)
  assert.equal(monitorRevision(task,'one',6,false),null)
})
test('new monitor preview beats old full mix without interrupting active playback',()=>{
  const old={revision:1,scope:'full',ready:true,path:'old'},fresh={...old,revision:2,path:'new',autoPreview:true}
  assert.equal(studioPreview([fresh,old],'old',2,false),fresh)
  assert.equal(studioPreview([fresh,old],'old',2,true),old)
  assert.equal(studioPreview([],'old',1,false),undefined)
})
