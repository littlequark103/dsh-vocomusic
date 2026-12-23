import test from 'node:test'
import assert from 'node:assert/strict'
import {musicEditorSplit,musicSelectionWindow,musicLyricScope,musicLyricPlan,musicApplyLyrics} from './editor.js'

const note=(id,start,lyric,extra)=>({id,start,lyric,duration:240,key:60,velocity:81,...extra})
const vocal=()=>({kind:'vocal',id:'v',name:'唱',clips:[],notes:[note('c',480,'风'),note('a',0,'春'),note('d',960,'起'),note('b',240,'天')]})
const ids=ns=>ns.map(n=>n.id)

test('split preserves both minima, total height and a fractional preference after resize',()=>{
  for(const height of [0,248,332,425,720,980,1550])for(const ratio of [0,.15,.36,.5,1]){
    const {min,max,top,handle,bottom}=musicEditorSplit(height,ratio)
    assert.ok(top>=min&&top<=max&&bottom>=228)
    assert.equal(top+handle+bottom,Math.max(332,height))
  }
  assert.equal(musicEditorSplit(1012,.36).top,360)
})

test('page changes and zoom clear invisible selections and retain notes held across a boundary',()=>{
  const notes=[note('early',0,'春'),note('held',1820,'雨'),note('late',2880,'风')]
  assert.deepEqual(musicSelectionWindow(notes,null,1920,3840),{clear:false,hidden:1,first:0,last:3120})
  assert.equal(musicSelectionWindow(notes,null,3120,3840).clear,true)
  assert.equal(musicSelectionWindow(notes.slice(2),null,0,2880).clear,true)
  assert.equal(musicSelectionWindow(notes.slice(1,2),null,1920,2060).hidden,0)
  assert.equal(musicSelectionWindow([], [0,1920],1920,3840).clear,true)
  assert.equal(musicSelectionWindow([], [0,1940],1920,3840).clear,false)
  assert.equal(musicSelectionWindow([],null,1920,3840).clear,false)
})

test('lyric scope: default phrase, exact noncontiguous selection, empty pages and rest navigation',()=>{
  const {notes}=vocal(),initial=musicLyricScope(notes,[],0,960)
  assert.deepEqual(ids(initial.targets),['a','b','c']);assert.deepEqual(ids(initial.next),['d'])
  const s=musicLyricScope(notes,[notes[0],notes[1]],0,1920)
  assert.deepEqual(ids(s.targets),['a','c']);assert.deepEqual(ids(s.phrase),['a','b','c'])
  const gap=musicLyricScope(notes,[],720,960)
  assert.deepEqual(gap.targets,[]);assert.deepEqual(ids(gap.prev),['a','b','c']);assert.deepEqual(ids(gap.next),['d'])
  assert.deepEqual(ids(notes),['c','a','d','b'])
})

test('lyric transaction ignores punctuation, preserves user tuning, order and untouched notes',()=>{
  const a=vocal()
  Object.assign(a.notes[1],{pinyin:'chun',consonant:64,tail_cents:35,bend:[[0,1],[100,30]],xs:{vibrato:[1,2]},hand:true,manualFields:['bend']})
  a.notes[3].locked=true
  const before=structuredClone(a),targets=musicLyricScope(a.notes,[],0,960).targets
  const plan=musicApplyLyrics(a,targets,'秋 天，－！')
  assert.equal(plan.review,1);assert.equal(plan.pronunciation,1);assert.deepEqual(ids(plan.changes),['a','c'])
  before.notes[1].lyric='秋';before.notes[0].lyric='-';assert.deepEqual(a,before)
})

test('blocked, invalid, stale, partial and orphaned text never change any target',()=>{
  for(const [text,expected,change] of [['风','length'],['秋天风起','length'],['秋X风','character'],['-天风','tie'],
    ['秋天霜','locked',a=>a.notes[0].locked=true],['秋天霜','locked',a=>a.locked=true],
    ['秋天霜','stale',a=>a.notes[0].lyric='雪'],['秋天霜','stale',a=>a.notes.splice(0,1)]]){
    const a=vocal(),targets=musicLyricScope(structuredClone(a.notes),[],0,960).targets
    change?.(a);const before=structuredClone(a)
    assert.equal(musicApplyLyrics(a,targets,text).error,expected);assert.deepEqual(a,before)
  }
})

test('a tie follows a sung note or a chain, never an empty note or a rest',()=>{
  const a=vocal();assert.equal(musicLyricPlan(a,[a.notes[2]],'-').error,'tie')
  assert.equal(musicLyricPlan(a,[a.notes[3],a.notes[0]],'--').changes.length,2)
  a.notes[1].lyric='';assert.equal(musicLyricPlan(a,[a.notes[3]],'-').error,'tie')
})

test('single lyric uses a full Unicode character and only affects the chosen note',()=>{
  const a=vocal(),before=structuredClone(a),targets=[a.notes[1]]
  const plan=musicLyricPlan(a,targets,'𠮷');assert.equal(plan.count,1);assert.deepEqual(a,before)
  assert.deepEqual(plan.changes,[{id:'a',lyric:'𠮷'}])
  musicApplyLyrics(a,targets,'𠮷');before.notes[1].lyric='𠮷';assert.deepEqual(a,before)
})

test('draft baseline rejects time changes but preserves newer tuning when only lyrics change',()=>{
  const a=vocal(),targets=musicLyricScope(a.notes,[],0,960).targets.map(({id,start,lyric})=>({id,start,lyric}))
  a.notes[0].start++
  assert.equal(musicLyricPlan(a,targets,'秋天雨').error,'stale')
  a.notes[0].start--;a.notes[0].bend=[[0,0],[180,-28]]
  const before=structuredClone(a)
  assert.equal(musicApplyLyrics(a,targets,'秋天雨').changes.length,2)
  before.notes[1].lyric='秋';before.notes[0].lyric='雨';assert.deepEqual(a,before)
})
