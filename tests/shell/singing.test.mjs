import assert from 'node:assert/strict'
import test from 'node:test'
import {liveClock,liveTransport,liveIndex,liveRecordingKey} from './live.js'
import {settingsRecord,defaults} from '../library.js'
import {create,applyOps} from '../score.js'
function fixture(t,download){
  const nodes=[],p=create({title:'歌声',kinds:['vocal'],bpm:120,bars:2})
  applyOps(p,[{op:'write',track:'vocal',notes:[[0,480,65,90,'你'],[480,480,66,85,'好']]}])
  function node(){
    const param={setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}}
    return {gain:param,pan:param,threshold:{},ratio:{},attack:{},knee:{},release:{},frequency:{},connect(n){return n},disconnect(){},start(...args){this.args=args},stop(){this.stopped=true},setPeriodicWave(){}}
  }
  class Context {
    currentTime=0;state='running';createGain=node;createStereoPanner=node;createDynamicsCompressor=node;createPeriodicWave=node
    createBufferSource(){const src=node();nodes.push(src);return src}
    createOscillator(){const src=node();nodes.push(src);return src}
    async close(){this.state='closed'}
  }
  const channel={set(){},claimLive(){},snapshot:()=>({project:p})}
  const engine=liveTransport(channel,zh=>zh,Context,download)
  t.after(()=>engine.dispose())
  const update=(project=p,mode='sing')=>engine.update(project,liveClock(project),mode)
  update();return {p,engine,nodes,update}
}
function pending(){let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
const audio={level:1,buffer:{duration:4}}
const next=()=>new Promise(resolve=>setImmediate(resolve))
test('singing and guide use distinct host stems without duplicate oscillators',async t=>{
  assert.equal(defaults().guideOnly,false);assert.equal(settingsRecord({guideOnly:true}).guideOnly,true)
  const modes=[]
  const {p,engine,nodes,update}=fixture(t,async(c,p,track,signal,mode)=>{modes.push(mode);return audio})
  assert.equal(liveIndex(p,'sing')(0,480).length,0);assert.equal(liveIndex(p,'tones')(0,480).length,0)
  update(p,'tones');engine.play();await next();assert.equal(nodes.length,1);assert.equal(nodes[0].buffer,audio.buffer)
  engine.stop();update(p,'sing');engine.play();await next();assert.deepEqual(modes,['tones','sing'])
})
test('play waits for current vocals, seeks in samples, mixer edits retain voice, later stop wins',async t=>{
  const load=pending();let calls=0
  const {engine,p,nodes,update}=fixture(t,()=>{calls++;return load.promise})
  engine.seek(480);engine.play();assert(engine.snapshot().waiting);assert.equal(nodes.length,0)
  load.resolve(audio);await next();assert(engine.snapshot().playing);assert.equal(nodes[0].args[1],.5)
  const q=structuredClone(p);q.tracks[0].gain=-8;q.tracks[0].pan=.5;q.revision++
  update(q);assert.equal(nodes.length,1);assert.equal(calls,1);assert(!nodes[0].stopped)
  const r=structuredClone(q);r.tracks[0].notes[0].lyric='我'
  assert.notEqual(liveRecordingKey(q,q.tracks[0]),liveRecordingKey(r,r.tracks[0]))
  update(r);assert(nodes[0].stopped);assert(engine.snapshot().waiting);engine.stop();assert(!engine.snapshot().waiting)
})
test('late render after stop cannot revive sound and error does not become a guide',async t=>{
  const load=pending();let calls=0
  const {engine,nodes}=fixture(t,async()=>{if(calls++)throw Error('待回录');return load.promise})
  engine.play();engine.stop();load.resolve(audio);await next();assert(!engine.snapshot().playing);assert.equal(nodes.length,0)
  engine.play();await next();assert.match(engine.snapshot().error,/待回录/);assert.equal(nodes.length,0)
})
test('vocal preview respects solo, supports real note slices and pitches unscored keys',async t=>{
  const {engine,p,nodes,update}=fixture(t,async()=>audio),track=p.tracks[0]
  engine.toggle();engine.auditionNote(track,track.notes[1]);await next();assert.deepEqual(nodes[0].args.slice(1),[.5,.5]);engine.auditionNote(track,{start:0,duration:90,key:63});assert.equal(nodes[1].buffer,undefined)
  engine.play();assert.equal(nodes.at(-1).buffer,audio.buffer);const last=nodes.at(-1);const q=structuredClone(p);q.tracks[0].mute=true;update(q);assert(last.stopped)
})
