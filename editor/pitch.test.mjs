import test from 'node:test'
import assert from 'node:assert/strict'
import {musicPitchLine,musicPitchTrace,musicPitchStroke,musicPitchApply} from './editor.js'

const note=(id,start,key,extra)=>({id,start,key,duration:120,lyric:'春',velocity:77,...extra})
const track=(...notes)=>({id:'v',kind:'vocal',notes})
const stroke=(...points)=>points.reduce(musicPitchTrace,null)
function at(n,x){
  const line=musicPitchLine(n),i=line.findIndex(p=>p[0]>=x)
  const [b,y]=line[i]
  if(x===b)return y
  const [a,z]=line[i-1]
  return z+(y-z)*(x-a)/(b-a)
}

test('a sparse drag interpolates absolute pitch across steps and skips empty time',()=>{
  const a=note('a',0,60),b=note('b',120,62),c=note('c',360,64)
  const tr=track(b,c,a),before=structuredClone(tr)
  const plan=musicPitchStroke(tr,stroke([60,6060],[420,6420]))
  assert.deepEqual(tr,before)
  assert.equal(plan.changes.size,3)
  assert.equal(musicPitchApply(tr,plan),true)
  assert.equal(at(a,59),0);assert.equal(at(a,60),60);assert.equal(at(a,120),120)
  assert.equal(at(b,0),-80);assert.equal(at(b,80),0);assert.equal(at(b,120),40)
  assert.equal(at(c,0),-40);assert.equal(at(c,60),20);assert.equal(at(c,61),0)
  assert.equal(musicPitchStroke(tr,stroke([240,6240],[360,6360])).changes.size,0)
  assert.equal(musicPitchApply(tr,plan,true),true);assert.deepEqual(tr,before)
})

test('backtracking replaces traversed knots, including vertical strokes at the same tick',()=>{
  const tr=track(note('a',0,60))
  const trace=stroke([90,6090],[70,6070],[10,6010],[80,6010],[80,6050])
  const plan=musicPitchStroke(tr,trace)
  assert.equal(musicPitchApply(tr,plan),true)
  const n=tr.notes[0]
  assert.ok(n.bend.every(([t],i)=>!i||n.bend[i-1][0]<t))
  assert.equal(at(n,70),10);assert.equal(at(n,80),50);assert.equal(at(n,81),81);assert.equal(at(n,90),90)
})

test('local erasing and painting preserve every outside tick, imports and manual fields',()=>{
  for(const erase of [false,true]){
    const n=note('a',360,60,{bend:[[10,14.5],[60,90],[100,-18]],hand:true,manualFields:['bend'],xs:{pitch:[[60,61.4]]},phonemes:[{symbol:'a',ticks:120}]})
    const tr=track(n),original=structuredClone(n)
    const plan=musicPitchStroke(tr,stroke([385,6025],[420,5980],[440,6040]),erase)
    assert.equal(plan.changes.get('a').review,true)
    assert.equal(musicPitchApply(tr,plan),true)
    assert.equal(at(n,60),erase?0:-20)
    for(let x=0;x<=120;x++)if(x<25||x>80)assert.ok(Math.abs(at(n,x)-at(original,x))<1e-8)
    assert.deepEqual({...n,bend:original.bend},original)
    n.lyric='秋';original.lyric='秋'
    assert.equal(musicPitchApply(tr,plan,true),true);assert.deepEqual(n,original)
  }
})

test('protected, out-of-range and unsupported notes never receive pitch writes',()=>{
  const tr=track(note('locked',0,60,{locked:true}),note('tail',120,60,{tail_cents:35}),note('far',240,82),note('ok',360,60))
  const before=structuredClone(tr),points=stroke([0,6001],[480,6030])
  for(const blocked of [{...tr,locked:true},{...tr,kind:'drums'},{...tr,kind:'keys',instrument:'pianoteq'},{...tr,kind:'audio'}]){
    const plan=musicPitchStroke(blocked,points)
    assert.equal(musicPitchApply(blocked,plan),false)
  }
  const plan=musicPitchStroke(tr,points)
  assert.deepEqual([plan.locked,plan.tail,plan.outside],[1,1,1]);assert.deepEqual([...plan.changes.keys()],['ok'])
  assert.equal(musicPitchApply(tr,plan),true);assert.deepEqual(tr.notes.slice(0,3),before.notes.slice(0,3))
  assert.equal(musicPitchLine(tr.notes[1]).at(-1)[1],35)
})

test('stale geometry, new bends, new locks or a deleted note block the entire stroke and undo',()=>{
  for(const undo of [true,false])for(const mutate of [t=>t.notes.pop(),t=>t.notes[1].key++,t=>t.notes[1].duration--,
    t=>t.notes[1].start++,t=>t.notes[1].locked=true,t=>t.notes[1].bend=[[60,55]],t=>t.locked=true,t=>t.id='other']){
    const tr=track(note('a',0,60),note('b',120,61))
    const plan=musicPitchStroke(tr,stroke([0,6040],[240,6090]))
    if(undo)assert.equal(musicPitchApply(tr,plan),true)
    mutate(tr);const before=structuredClone(tr)
    assert.equal(musicPitchApply(tr,plan,undo),false);assert.deepEqual(tr,before)
  }
})

test('a full erase removes bend; a boundary click affects only the starting note',()=>{
  const tr=track(note('a',0,60,{bend:[[0,40],[120,0]]}),note('b',120,60))
  const erase=musicPitchStroke(tr,stroke([0,6000],[120,6000]),true)
  assert.equal(musicPitchApply(tr,erase),true);assert.equal('bend' in tr.notes[0],false)
  const click=musicPitchStroke(tr,stroke([120,6032]))
  assert.deepEqual([...click.changes.keys()],['b'])
  assert.deepEqual(click.changes.get('b').after,[[0,32],[1,0],[120,0]])
})

test('4096-point guard aborts the whole stroke, without sacrificing prior control points',()=>{
  const bend=Array.from({length:4096},(_,i)=>[i*2,1])
  const tr=track(note('a',0,60),note('b',120,60,{duration:8200,bend}))
  const before=structuredClone(tr),plan=musicPitchStroke(tr,stroke([0,6020],[121,6020]))
  assert.equal(plan.error,'limit');assert.equal(plan.changes.size,0)
  assert.equal(musicPitchApply(tr,plan),false);assert.deepEqual(tr,before)
})
