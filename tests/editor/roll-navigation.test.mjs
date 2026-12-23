import test from 'node:test'
import assert from 'node:assert/strict'
import {musicHeadTick,musicLuoMonitor,musicRollThumb,musicRollWheel,musicRollWindow,musicSelectionWindow} from './editor.js'

test('continuous viewport crosses bars, keeps a full final page and never changes note selection',()=>{
  const bar=1920,total=bar*11,span=4*bar
  const start=musicRollWindow(-300,span,total),end=musicRollWindow(total,span,total)
  assert.deepEqual(start,{left:0,right:span,span,max:total-span})
  assert.deepEqual(end,{left:total-span,right:total,span,max:total-span})
  assert.deepEqual(musicRollWindow(150,span,bar),{left:0,right:bar,span:bar,max:0})
  const notes=[{start:span-60,duration:240},{start:90,duration:60}],before=structuredClone(notes)
  for(const x of [span-1,span,span+1,span+147.6]){
    const view=musicRollWindow(x,span,total)
    assert.equal(view.left,Math.round(x));assert.equal(view.right-view.left,span)
    assert.equal(musicSelectionWindow(notes,null,view.left,view.right).hidden,1)
  }
  assert.deepEqual(notes,before)
})

test('thumb travel maps to absolute ticks, including very long scores and the end',()=>{
  for(const count of [2,3,64,2048]){
    const total=count*1920,span=1920,max=total-span
    for(const x of [0,64,max/2,max-1,max]){
      const {width,start}=musicRollThumb(x,span,total)
      assert(width>=.04&&width<1);assert(start>=0&&start+width<=1)
      assert.equal(musicHeadTick(0,max,start/(1-width)),x)
    }
  }
  assert.deepEqual(musicRollThumb(0,1920,1920),{width:1,start:0})
})

test('wheel distinguishes normal pitch scrolling, Shift, horizontal trackpads, line and page units',()=>{
  const delta=(deltaX,deltaY,extra={})=>musicRollWheel({deltaX,deltaY,...extra},960,7680)
  assert.equal(delta(0,120),0);assert.equal(delta(1,30),0);assert.equal(delta(20,0),160)
  assert.equal(delta(0,-120,{shiftKey:true}),-960);assert.equal(delta(120,0,{shiftKey:true}),960)
  assert.equal(delta(2,0,{deltaMode:1}),320);assert.equal(delta(-1,0,{deltaMode:2}),-7680)
  assert.equal(delta(.01,0),1);assert.equal(delta(-.01,0),-1)
  assert.equal(delta(45,0,{ctrlKey:true}),0);assert.equal(delta(30,0,{metaKey:true}),0)
})

test('dragging a playhead in either view resolves the same tick without snapping to a note grid',()=>{
  const left=3923,right=11603,total=19200
  for(const at of [left,left+4,7531,10499,right]){
    assert.equal(musicHeadTick(left,right,(at-left)/(right-left)),at)
    assert.equal(musicHeadTick(0,total,at/total),at)
  }
  assert.equal(musicHeadTick(left,right,-.4),left);assert.equal(musicHeadTick(left,right,1.4),right)
})

test('Luo monitoring is transient, vocal-only and independent of real user locks',()=>{
  const detect=t=>t.pendingSinger==='洛天依'||t.externalVocal?.singer==='洛天依'
  for(const details of [{pendingSinger:'洛天依'},{externalVocal:{singer:'洛天依'}}])for(const locked of [false,true]){
    const t=Object.freeze({kind:'vocal',locked,...details})
    assert.equal(musicLuoMonitor(t,false,detect),true)
    assert.equal(musicLuoMonitor(t,true,detect),false)
    assert.equal(t.locked,locked)
    assert.equal(musicLuoMonitor({...t,kind:'audio'},false,detect),false)
  }
  assert.equal(musicLuoMonitor({kind:'vocal',pendingSinger:'其他歌手'},false,detect),false)
  assert.equal(musicLuoMonitor({kind:'vocal'},false),false)
})
