import test from 'node:test'
import assert from 'node:assert/strict'
import {musicLyricScope,musicLyricChars,musicLyricPlan,musicApplyLyrics} from './editor.js'
import {musicLyricPopupRanges,musicLyricPopupPosition,musicLyricBaseline,musicLyricPreview} from './lyrics.js'

const note=(id,start,lyric)=>({id,start,lyric,key:63,duration:240})
const score=()=>({kind:'vocal',notes:[note('d',1200,'落'),note('b',240,'风'),note('c',960,'雨'),note('a',0,'春')]})
const ranges=(track,id,selectedIds)=>musicLyricPopupRanges(track,{id,selectedIds},musicLyricScope)
const ids=rows=>rows.map(n=>n.id)
const plan=(track,base,targets,text,from=false)=>musicLyricPreview(track,base,targets,text,from,musicLyricChars,musicLyricPlan)

test('a note menu anchors to the clicked syllable while preserving an exact sparse group',()=>{
  const track=score(),before=structuredClone(track),r=ranges(track,'c',['c','a'])
  assert.equal(r.hit.lyric,'雨')
  assert.deepEqual(ids(r.selection),['a','c'])
  assert.deepEqual(ids(r.from),['c','d'])
  assert.deepEqual(ids(r.phrase),['c','d'])
  assert.deepEqual(ids(r.all),['a','b','c','d'])
  assert.equal(r.next.id,'d');assert.equal(r.previous.id,'b');assert.deepEqual(track,before)
})

test('menu outside an earlier selection uses only the new note; removed IDs are never retargeted',()=>{
  const track=score()
  assert.deepEqual(ids(ranges(track,'b',['a','d']).selection),['b'])
  assert.deepEqual(ids(ranges(track,'b',['b','missing']).selection),[])
  assert.equal(ranges(track,'missing',['a']),null)
  assert.equal(ranges(track,'a').previous,null);assert.equal(ranges(track,'d').next,null)
})

test('quick edits validate one syllable and preserve manual curves, locked notes and ties',()=>{
  const track=score(),hit=ranges(track,'b').hit
  hit.bend=[[0,2],[120,80]];hit.hand=true;hit.pinyin='feng'
  const base=musicLyricBaseline([hit]),before=structuredClone(track)
  assert.equal(plan(track,base,[hit],'秋天').error,'length')
  const p=plan(track,base,[hit],'天');assert.equal(p.review,1);assert.equal(p.pronunciation,1)
  assert.deepEqual(track,before)
  hit.locked=true;assert.equal(musicApplyLyrics(track,p.targets,'天').error,'locked');delete hit.locked
  assert.equal(musicApplyLyrics(track,p.targets,'天').changes.length,1)
  before.notes[1].lyric='天';assert.deepEqual(track,before)
  assert.equal(plan(track,base,[hit],'云').error,'stale')
  assert.equal(musicApplyLyrics(track,[hit],'-').changes.length,1)
  assert.equal(musicApplyLyrics(track,[ranges(track,'c').hit],'-').error,'tie')
})

test('pasting a phrase starts at the context note, never the first note of its selection',()=>{
  const track=score(),r=ranges(track,'c',['a','c']),base=musicLyricBaseline(r.from)
  const p=plan(track,base,r.from,'星，—',true)
  assert.deepEqual(ids(p.targets),['c','d']);assert.deepEqual(p.chars,['星','-'])
  assert.equal(plan(track,base,r.from,'星，月，风',true).error,'length')
  assert.deepEqual(ids(musicApplyLyrics(track,p.targets,'星，—').changes),['c','d'])
  assert.deepEqual(track.notes.map(n=>n.lyric),['-','风','星','春'])
})

test('anchored one-note editor and menu stay on-screen and flip above bottom notes',()=>{
  const pos=musicLyricPopupPosition
  assert.deepEqual(pos({x:40,y:50},120,38,900,700),{left:40,top:56})
  assert.deepEqual(pos({x:892,y:697},180,152,900,700),{left:714,top:533})
  assert.deepEqual(pos({x:-100,y:-50},150,36,220,100),{left:6,top:6})
  for(const h of [240,480,800])for(const w of [224,480,900])for(const x of [0,w/2,w])for(const y of [0,h/2,h]){
    const {left,top}=pos({x,y},172,185,w,h)
    assert.ok(left>=6&&left+172<=w-6&&top>=6&&top+185<=h-6)
  }
})
