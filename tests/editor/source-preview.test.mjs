import assert from 'node:assert/strict'
import test from 'node:test'
import {musicRollLocation,musicRollNoteStyle} from './editor.js'
import {hasLivePart,liveClock,liveExpression,liveIndex,livePlan,liveTransport} from '../shell/live.js'

const note=(key,start=0)=>({id:`n${key}`,key,start,duration:240,velocity:80})
function guitar(){
  return {id:'g',kind:'guitar',instrument:'agml',color:'var(--brand)',transpose:2,tuningCents:10,
    sourcePolicy:{instrument:'agml',switches:[20],ignoreSwitches:[21],silentKeys:[38,78],ignoreTuning:true,ignorePitch:true},
    notes:[note(20),note(21),note(36),note(76),{...note(38),bend:[[0,20],[60,0]],tail_cents:10}]}
}

test('roll location uses score time, preserves off-page selection and clamps at both ends',()=>{
  const notes=[note(36,121278),note(76,180000)],ids=['n76','n36'],request={track:'g',ids,token:'one'}
  const locate=(track='g',selected=notes,r=request)=>musicRollLocation(track,selected,r,7680,193920)
  assert.deepEqual(locate(),{left:119358,key:36})
  assert.deepEqual(ids,['n76','n36'])
  assert.deepEqual(locate('g',[note(36,0)]),{left:0,key:36})
  assert.deepEqual(locate('g',[note(76,193680)]),{left:186240,key:76})
  assert.equal(locate('other'),null)
  assert.equal(locate('g',[note(65)]),null)
  assert.equal(locate('g',notes,{}),null)
})

test('silent notes stay gray and selectable, return to normal on pitch or patch change',()=>{
  const track=guitar(),copy=structuredClone(track),n=track.notes[2]
  const plain=musicRollNoteStyle(track,n,false),picked=musicRollNoteStyle(track,n,true)
  assert.equal(plain.fill,'var(--sub)');assert.equal(picked.fill,plain.fill)
  assert.equal(picked.stroke,'var(--brand)');assert.ok(picked.strokeWidth>plain.strokeWidth)
  assert.equal(picked.pointerEvents,undefined)
  for(const key of [20,21,38])assert.equal(musicRollNoteStyle(track,note(key),false)['data-silent'],undefined)
  assert.equal(musicRollNoteStyle({...track,instrument:'builtin'},n,false).fill,track.color)
  assert.equal(musicRollNoteStyle({...track,transpose:0},n,false).fill,track.color)
  assert.deepEqual(track,copy)
})

test('live scheduling drops muted and switch keys without changing original pitches or timing',()=>{
  const track=guitar(),p={tracks:[track]},copy=structuredClone(p)
  const events=liveIndex(p)(0,480)
  assert.equal(events.length,1);assert.equal(events[0].note.key,38)
  assert.equal(events[0].note.bend,undefined);assert.equal(events[0].note.tail_cents,undefined)
  assert.equal(liveExpression(events[0].track,events[0].note).hz,440*2**((40-69)/12))
  assert.equal(hasLivePart(p),true)
  assert.equal(hasLivePart({tracks:[{...track,notes:track.notes.slice(0,4)}]}),false)
  const old=livePlan(new Map(),events,0)
  const muted={...track,sourcePolicy:{...track.sourcePolicy,silentKeys:[38,40,78]}}
  assert.equal(livePlan(old.next,liveIndex({tracks:[muted]})(60,120),60).cancel.length,1)
  assert.equal(liveIndex({tracks:[{...track,instrument:'builtin'}]})(0,480).length,5)
  assert.deepEqual(p,copy)
})

test('guide clicks skip silent keys and play a newly added compatible note just once',t=>{
  const frequencies=[]
  function node(){
    const param={setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}}
    return {gain:param,pan:param,threshold:{},ratio:{},attack:{},knee:{},release:{},frequency:{},
      connect(n){return n},disconnect(){},start(){frequencies.push(this.frequency.value)},stop(){},setPeriodicWave(){}}
  }
  class Context {
    currentTime=0;state='running';createGain=node;createStereoPanner=node;createDynamicsCompressor=node;createPeriodicWave=node;createOscillator=node
    async close(){this.state='closed'}
  }
  const track=guitar(),p={id:'p',tracks:[track],bars:2,beats:4,bpm:120}
  const engine=liveTransport({claimLive(){},set(){}},zh=>zh,Context)
  t.after(()=>engine.dispose());engine.update(p,liveClock(p),'tones');engine.toggle()
  for(const n of track.notes.slice(0,4))engine.auditionNote(track,n)
  engine.auditionNote(track,{...note(76),id:undefined})
  assert.deepEqual(frequencies,[])
  engine.auditionNote(track,{...note(67),bend:[[0,20],[60,0]]})
  assert.equal(engine.snapshot().error,'');assert.deepEqual(frequencies,[440])
})
