import test from 'node:test'
import assert from 'node:assert/strict'
import {createMusicChannel} from './state.js'
import {liveClock,liveTransport} from './live.js'

const bytes={chunk:'YQ==',size:1}
const done={jobId:'render-1',status:'done',result:{path:'result.wav'}}
const deferred=()=>Promise.withResolvers()

// Only transport ports are injected: no DOM, UI, React or wall-clock waits.
async function fixture(t,channels=new Map(),sid='one'){
  const calls=[],players=[],hooks={}
  const status={enabled:true,id:'p',project:{id:'p',revision:1,tracks:[]}}
  async function command(s,a){
    assert.equal(s,sid);calls.push(a)
    if(hooks[a.action])return hooks[a.action](a)
    if(a.action==='status')return {...status}
    if(a.action==='chunk')return bytes
    if(a.action==='render'||a.action==='export')return {jobId:done.jobId}
    throw Error(`Unexpected command: ${a.action}`)
  }
  function player(){
    const events={}
    const output={currentTime:0,duration:12,paused:true,starts:[],
      addEventListener(name,fn){events[name]=fn},emit(name){events[name]()},
      async play(){this.starts.push(this.currentTime);await hooks.play?.();this.paused=false;this.emit('play')},
      pause(){this.paused=true},removeAttribute(name){delete this[name]},load(){this.unloaded=true}}
    players.push(output);return output
  }
  const c=createMusicChannel(sid,command,s=>s,channels,player)
  const ready=deferred(),leave=c.subscribe(()=>{if(c.snapshot()?.enabled)ready.resolve()})
  t.after(()=>c.dispose());await ready.promise
  return {c,players,hooks,status,calls,leave}
}
function stopped(c){
  const {playing,buffering,pendingPlay,source,time,duration,loop,cueSeconds}=c.snapshot()
  assert.deepEqual([playing,buffering,pendingPlay,source,time,duration,loop,cueSeconds],[false,false,false,'',0,0,false,0])
}

test('pause preserves cue, seek is silent, stop clears the loop and explicit restart starts at zero',async t=>{
  const {c,players,calls}=await fixture(t)
  c.set({cueSeconds:2});c.setLoop(true);await c.listen('a.wav',2)
  const [out]=players
  assert.equal(c.snapshot().transportMode,'file');assert.equal(c.snapshot().cueFile,'a.wav')
  assert.equal(c.snapshot().cueSeconds,0);assert.equal(out.loop,true)
  out.currentTime=4;c.pause();assert.equal(c.snapshot().time,4)
  c.seekFile(19);assert.equal(c.snapshot().time,12);c.seekFile(-1);assert.equal(out.currentTime,0)
  c.seekFile(6);assert.equal(out.paused,true);await c.listen('a.wav');await c.listen('a.wav',1)
  assert.deepEqual(out.starts,[2,6,1]);assert.equal(calls.filter(x=>x.action==='chunk').length,1)
  c.set({cueSeconds:8});c.stop();stopped(c)
  assert.ok(out.muted&&out.unloaded&&out.paused&&!out.loop&&!out.src);assert.equal(out.currentTime,0)
  out.currentTime=9;out.emit('timeupdate');stopped(c)
  await c.listen('a.wav');assert.deepEqual(players[1].starts,[0]);assert.ok(c.snapshot().playing)
})

test('removing a cached render from history stops it rather than relabelling its audio',async t=>{
  const {c,players,status}=await fixture(t)
  status.outputs=[{path:'old.wav'}];await c.sync();await c.listen('old.wav')
  status.outputs=[{path:'new.wav'}];await c.sync();stopped(c)
  assert.equal(players[0].unloaded,true);assert.match(c.snapshot().error,/过期/)
  assert.equal(c.snapshot().cueFile,'');assert.equal(c.snapshot().transportMode,'live')
})

test('a stop from another session invalidates both pending chunks and late play events',async t=>{
  const channels=new Map(),a=await fixture(t,channels),b=await fixture(t,channels,'two')
  const chunk=deferred();a.hooks.chunk=()=>chunk.promise
  const pending=a.c.listen('waiting.wav');assert.equal(a.c.snapshot().buffering,true)
  b.c.stop();chunk.resolve({...bytes,size:3});await pending;stopped(a.c);stopped(b.c)
  assert.equal(a.players.length,0);assert.equal(a.calls.filter(x=>x.action==='chunk').length,1)
  const playing=deferred(),started=deferred();delete a.hooks.chunk
  a.hooks.play=()=>{started.resolve();return playing.promise}
  const late=a.c.listen('old.wav');await started.promise;b.c.stop()
  await b.c.listen('new.wav');playing.resolve();await late
  stopped(a.c);assert.ok(a.players[0].paused&&a.players[0].muted);assert.ok(b.c.snapshot().playing)
  a.c.stop();stopped(b.c)
})

test('a superseded play promise cannot pause a newer same-file play or publish its rejection',async t=>{
  const {c,hooks,players}=await fixture(t),playing=deferred(),started=deferred()
  hooks.play=()=>{started.resolve();return playing.promise}
  const late=c.listen('a.wav');await started.promise;c.pause();delete hooks.play
  await c.listen('a.wav',4);playing.reject(Error('old AbortError'));await late
  assert.ok(c.snapshot().playing&&!players[0].paused);assert.equal(c.snapshot().error,'')
  assert.equal(c.snapshot().time,4);assert.equal(players.length,1)
})

test('pause or last unmount while buffering leaves no false loaded file or delayed sound',async t=>{
  const {c,hooks,players,leave}=await fixture(t)
  const read=deferred();hooks.chunk=()=>read.promise
  const first=c.listen('incomplete.wav');c.pause();assert.equal(c.snapshot().source,'')
  const second=c.listen('retry.wav');leave();read.resolve(bytes);await Promise.all([first,second])
  stopped(c);assert.equal(players.length,0)
})

test('a later explicit listen wins over an out-of-order render response',async t=>{
  const {c,hooks,status,calls}=await fixture(t),entered=deferred(),job=deferred()
  hooks.render=()=>{entered.resolve();return job.promise}
  const original=c.request({action:'render'},true);await entered.promise
  await c.listen('selected.wav',3);status.job=done;job.resolve(done);await original;await c.sync()
  assert.deepEqual(calls.filter(a=>a.action==='chunk').map(a=>a.path),['selected.wav'])
  assert.equal(c.snapshot().time,3);assert.equal(c.snapshot().pendingPlay,false)
})

for(const step of ['save','render','status','queued'])test(`stop during ${step} cannot arm delayed render playback`,async t=>{
  const {c,status,hooks,calls,players}=await fixture(t),entered=deferred(),gate=deferred()
  if(step==='save')c.edit('tempo',p=>{p.bpm=120})
  status.job=step==='queued'?{...done,status:'running'}:done
  hooks[step]=()=>{entered.resolve();return gate.promise}
  const request=c.request({action:'render'},true)
  if(step==='queued')await request;else await entered.promise
  assert.equal(c.snapshot().pendingPlay,true);c.stop();stopped(c)
  if(step==='save')status.project={...status.project,revision:2}
  status.job=done;gate.resolve(step==='save'?{revision:2}:step==='render'?done:status)
  await request;await c.sync();stopped(c)
  assert.equal(players.length,0);assert.ok(!calls.some(a=>['cancel','chunk'].includes(a.action)))
})

test('only explicit current-revision play can consume a completed job, once; stop leaves export intact',async t=>{
  const {c,hooks,status,calls}=await fixture(t);status.job=done
  await c.request({action:'render'});await c.request({action:'render',autoPreview:true},true)
  const gate=deferred(),entered=deferred();hooks.export=()=>{entered.resolve();return gate.promise}
  const exporting=c.request({action:'export'});await entered.promise;c.stop();gate.resolve(done)
  assert.equal(await exporting,done);assert.ok(!calls.some(a=>['cancel','chunk'].includes(a.action)))
  status.job={...done,status:'running'};await c.request({action:'render'},true)
  status.project={...status.project,revision:2};status.job=done;await c.sync()
  assert.ok(!calls.some(a=>a.action==='chunk'));assert.equal(c.snapshot().pendingPlay,false)
  await c.request({action:'render'},true);await c.sync()
  assert.deepEqual(calls.filter(a=>a.action==='chunk').map(a=>a.path),['result.wav'])
})

test('project switch and last subscriber leaving invalidate old audio without stopping another session',async t=>{
  const channels=new Map(),{c,hooks,status,leave}=await fixture(t,channels),other=await fixture(t,channels,'two')
  const chunk=deferred();hooks.chunk=()=>chunk.promise
  const result=c.listen('first.wav');status.id='q';status.project={...status.project,id:'q'}
  await c.sync();chunk.resolve(bytes);await result;stopped(c);assert.equal(c.snapshot().cueFile,'')
  await other.c.listen('other.wav');leave();assert.equal(other.c.snapshot().playing,true)
})

test('one live graph per channel: sidebar stop cuts held and point voices, late resume cannot revive it',async t=>{
  const {c,status}=await fixture(t),contexts=[],resume=deferred()
  function node(){
    const param={setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}}
    return {gain:param,pan:param,threshold:{},knee:{},ratio:{},attack:{},release:{},frequency:{},
      connect(next){return next},disconnect(){this.disconnected=true},start(){},stop(){},setPeriodicWave(){}}
  }
  class Context {
    currentTime=0;state='suspended';osc=[]
    constructor(){contexts.push(this);this.destination=node()}
    createGain(){const gain=node();gain.connect=n=>{if(n===this.destination)this.out=gain;return n};return gain}
    createStereoPanner=node;createPeriodicWave=node
    createOscillator(){const voice=node();this.osc.push(voice);return voice}
    resume(){return resume.promise}
    async close(){this.state='closed'}
  }
  const n={id:'n',key:60,start:0,duration:960},track={id:'t',kind:'keys',notes:[n]}
  const p={...status.project,tracks:[track],bpm:120,bars:2,beats:4}
  const full=c.livePreview((channel,tr)=>liveTransport(channel,tr,Context)),side=c.livePreview(liveTransport)
  assert.equal(full,side);const detachFull=full.mount(true),detachSide=side.mount(false)
  full.update(p,liveClock(p),'guide');full.seek(10);full.play();full.auditionNote(track,n)
  assert.equal(side.snapshot().playing,true);assert.equal(c.snapshot().transportMode,'live')
  assert.equal(contexts[0].osc.length,2);c.pause();assert.equal(full.snapshot().playing,true)
  detachSide();assert.equal(full.snapshot().playing,true);c.stop();stopped(c)
  assert.deepEqual(side.snapshot(),{enabled:false,playing:false,tick:0,error:'',waiting:false,preparing:''})
  assert.ok(contexts[0].out.disconnected);assert.equal(contexts[0].state,'closed')
  side.auditionNote(track,n);assert.equal(contexts.length,1)
  full.play();resume.resolve();await resume.promise;assert.equal(contexts.length,2);assert.ok(full.snapshot().playing)
  await c.listen('a.wav');assert.equal(side.snapshot().enabled,false);assert.ok(contexts[1].out.disconnected)
  full.play();assert.equal(c.snapshot().playing,false);detachFull();assert.ok(contexts[2].out.disconnected)
  side.play();assert.equal(contexts.length,3)
})
