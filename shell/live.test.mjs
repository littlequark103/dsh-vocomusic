import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sec,at,end} from '../base.js'
import {liveClock,liveCurve,liveExpression,liveIndex,livePlan,hasLivePart,liveVocalGain,liveVoiceKey} from './live.js'

const score={bpm:120,bars:3,beats:4,tempo:[{tick:480,bpm:60},{tick:1440,bpm:137.5},{tick:3200,bpm:300}]}
const note=(id,start,duration,key=60)=>({id,key,start,duration,velocity:90})
const track=(id,kind,notes,mix={})=>({id,kind,notes,...mix})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} vs ${b}`)

test('live clock agrees with the project on boundaries, sub-ticks and inverse seek',()=>{
  const c=liveClock(score)
  assert.equal(c.duration,sec(score,end(score)))
  for(const x of [0,479.999,480,480.5,1440,3199,3200,end(score)]){
    near(c.seconds(x),sec(score,x));near(c.tickAt(c.seconds(x)),x)
  }
  for(let s=0;s<c.duration;s+=.017)near(c.tickAt(s),at(score,s))
  assert.equal(c.tickAt(-1),0);assert.equal(c.tickAt(1e5),end(score))
  assert.equal(c.seconds(-1),0);assert.equal(c.seconds(1e6),c.duration)
  assert.equal(liveClock(null).tickAt(.8),0)
  assert.deepEqual(liveIndex(null)(0,480),[])
})

test('pitch and gain follow tick-linear ramps split at tempo changes after seeking',()=>{
  const c=liveClock(score)
  assert.deepEqual(liveCurve(c,[[0,0],[1440,300]],240,360,1680),[[360,25],[480,50],[1440,250],[1680,300]])
  assert.deepEqual(liveCurve(c,[[240,-12],[480,-6],[480,-3],[960,3]],0,0,1200),
    [[0,-12],[240,-12],[480,-3],[960,3],[1200,3]])
  assert.deepEqual(liveCurve(c,[[0,-8],[480,0]],0,360,360),[[360,-2]])
  assert.deepEqual(liveCurve(c,[],0,1200,1230),[[1200,0],[1230,0]])
})

test('window index handles unsorted polyphony, long holds, half-open limits and late seek',()=>{
  const notes=Array.from({length:99999},(_,i)=>note(i,12*i,5))
  notes.reverse();notes.push(note('hold',0,1200000))
  const query=liveIndex({tracks:[track('k','keys',notes)]})
  assert.equal(notes[0].id,99998) // never sort the user draft in-place
  assert.deepEqual(query(1199981,1199988).map(x=>x.note.id),['hold'])
  assert.deepEqual(query(1199976,1199980).map(x=>x.note.id),['hold',99998])
  assert.deepEqual(query(1200000,1200500),[])
  assert.equal(query(0,1200000,129).length,129)
  assert.deepEqual(query(400,400),[])
})

test('mute overrides solo; only unmuted solo tracks exclude others; clips never synthesized',()=>{
  const p={tracks:[track('a','audio',[note(1,0,50)]),track('v','vocal',[note(2,0,50)]),
    track('k','keys',[note(3,0,50)],{mute:true,solo:true}),track('d','drums',[note(4,0,50)])]}
  const ids=mode=>liveIndex(p,mode)(0,20).map(e=>e.track.id)
  assert.deepEqual(ids('a2'),['v','d']);assert.deepEqual(ids('off'),['d'])
  p.tracks[2].mute=false;assert.deepEqual(ids(),['k'])
  p.tracks[2].solo=false;p.tracks[0].solo=true;assert.deepEqual(ids(),[])
  assert.equal(hasLivePart(p),false)
  p.tracks[0].solo=false;p.tracks[1].solo=true
  assert.equal(hasLivePart(p,'off'),false);assert.equal(hasLivePart(p,'guide'),true)
})

test('scheduler avoids double triggers and retains phase across autosave or fader edits',()=>{
  const p={tracks:[track('v','vocal',[note('a',200,400),note('b',620,40)])]}
  function step(prev,x,project=p){return livePlan(prev,liveIndex(project)(x,x+100),x)}
  const a=step(new Map(),500)
  assert.deepEqual(a.start.map(v=>v.from),[500])
  const clone=structuredClone(p)
  Object.assign(clone.tracks[0],{gain:-4,pan:.5,automation:[[0,-12],[900,0]]})
  const b=step(a.next,530,clone)
  assert.deepEqual(b.start.map(v=>v.from),[620]);assert.deepEqual(b.cancel,[])
  const c=step(b.next,540)
  assert.deepEqual(c.start,[]);assert.deepEqual(c.cancel,[])
  const d=step(c.next,600)
  assert.deepEqual(d.cancel,[]);assert.deepEqual([...d.next.keys()],['b'])
  p.tracks[0].mute=true
  const e=step(d.next,601)
  assert.equal(e.cancel[0].event.note.id,'b');assert.equal(e.next.size,0)
})

test('pitch, duration, velocity, lyric and bend edits replace held audio, not unrelated notes',()=>{
  const p={tracks:[track('v','vocal',[note('a',0,480)]),track('k','keys',[note('b',0,960)])]}
  const prior=livePlan(new Map(),liveIndex(p)(100,180),100).next
  for(const patch of [{key:61},{duration:250},{velocity:65},{lyric:'-'},{bend:[[0,80]]},{tail_cents:-60}]){
    const edited=structuredClone(p);Object.assign(edited.tracks[0].notes[0],patch)
    const plan=livePlan(prior,liveIndex(edited)(200,300),200)
    assert.deepEqual(plan.start.map(v=>v.from),[200])
    assert.deepEqual(plan.cancel.map(v=>v.event.note.id),['a'])
  }
  p.tracks[0].notes[0].duration=150
  const shortened=livePlan(prior,liveIndex(p)(200,300),200)
  assert.equal(shortened.cancel.length,1);assert.deepEqual(shortened.start,[])
})

test('mapped expression respects transpose and fine tune, but never shifts drum keys',()=>{
  const n=note(1,0,480,69),tk={kind:'bass',transpose:12,tuningCents:50,performance:{attack:'soft'}}
  const expr=liveExpression(tk,n)
  near(expr.hz,880*2**(50/1200))
  assert.ok(expr.level<liveExpression({},n).level)
  assert.equal(liveExpression({...tk,kind:'drums'},n).hz,440)
  assert.equal(n.key,69);assert.equal(n.velocity,90)
})

test('guide vocal dB gain uses note-relative ticks across tempo changes and seek; A2-only edits do not retrigger',()=>{
  const n=note('v',240,960),tk=track('vocal','vocal',[n]),clock=liveClock(score)
  const key=()=>liveVoiceKey({track:tk,note:n}),dry=key(),events=[]
  const param={setValueAtTime:(gain,time)=>events.push(['set',gain,time]),exponentialRampToValueAtTime:(gain,time)=>events.push(['ramp',gain,time])}
  liveVocalGain(param,clock,n,360,2);assert.deepEqual(events,[])
  n.vocalCurves={gain:[[0,-12],[480,0],[960,12]]};assert.notEqual(key(),dry)
  const wet=key();n.vocalCurves.breath=[[0,1]];assert.equal(key(),wet)
  liveVocalGain(param,clock,n,360,2)
  assert.deepEqual(events.map(e=>e[0]),['set','ramp','ramp','ramp'])
  for(const [i,[tick,db]] of [[360,-9],[480,-6],[720,0],[1200,12]].entries()){
    near(events[i][1],10**(db/20));near(events[i][2],2+clock.seconds(tick))
  }
  tk.kind='keys';const instrumental=key();n.vocalCurves.gain[0][1]=-36;assert.equal(key(),instrumental)
})
