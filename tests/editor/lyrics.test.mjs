import test from 'node:test'
import assert from 'node:assert/strict'
import {musicLyricScope,musicLyricChars,musicLyricPlan,musicApplyLyrics} from './editor.js'
import {musicLyricRanges,musicLyricBaseline,musicLyricPreview} from './lyrics.js'

const note=(id,start,lyric)=>({id,start,lyric,key:60,duration:240})
const vocal=()=>({kind:'vocal',notes:[note('d',960,'起'),note('b',240,'天'),note('a',0,'春'),note('c',480,'风')]})
const ids=notes=>notes.map(n=>n.id).join('')
function ranges(a,select='b',left=0,right=1200){
  const selected=a.notes.filter(n=>select.includes(n.id))
  return musicLyricRanges(a.notes,musicLyricScope(a.notes,selected,left,right),!!selected.length)
}
const preview=(a,notes,text,from=false,base=musicLyricBaseline(notes))=>musicLyricPreview(a,base,notes,text,from,musicLyricChars,musicLyricPlan)

test('chronological navigation crosses rests, stops at ends and respects sparse selections',()=>{
  const a=vocal(),r=ranges(a,'db')
  assert.equal(ids(r.selection),'bd');assert.equal(ids(r.phrase),'abc');assert.equal(ids(r.all),'abcd')
  assert.equal(ids(r.from),'bcd');assert.equal(r.previous.id,'a');assert.equal(r.next.id,'c')
  assert.equal(ranges(a,'c').next.id,'d');assert.equal(ranges(a,'d').next,null);assert.equal(ranges(a,'a').previous,null)
  assert.equal(ids(a.notes),'dbac')
  const empty=ranges(a,'',720,960)
  assert.deepEqual(empty.selection,[]);assert.deepEqual(empty.from,[]);assert.equal(empty.next,null);assert.equal(ids(empty.all),'abcd')
})

test('paste assigns just the Unicode prefix, normalizes ties and ignores punctuation',()=>{
  const a=vocal(),before=structuredClone(a),text='𠮷，\n —！',p=preview(a,ranges(a).from,text,true)
  assert.equal(p.count,2);assert.deepEqual(p.chars,['𠮷','-']);assert.equal(ids(p.targets),'bc');assert.deepEqual(a,before)
  assert.deepEqual(musicApplyLyrics(a,p.targets,text).changes,p.changes)
  before.notes[1].lyric='𠮷';before.notes[3].lyric='-';assert.deepEqual(a,before)
})

test('exact selection, phrase and all differ; no truncation at track end or implicit padding',()=>{
  const a=vocal(),r=ranges(a,'bd')
  assert.equal(ids(preview(a,r.selection,'来去').changes),'bd')
  assert.equal(ids(preview(a,r.phrase,'落叶飞').changes),'abc')
  assert.equal(ids(preview(a,r.all,'落叶飞\n舞').changes),'abcd')
  for(const p of [preview(a,r.from,'一二三四',true),preview(a,r.from,'，',true),preview(a,r.phrase,'短'),preview(a,r.all,'甲乙')]){
    assert.equal(p.error,'length');assert.deepEqual(p.changes,[])
  }
})

test('reject stale baselines including middle insertions, pitch, timing and changed text',()=>{
  for(const edit of [a=>a.notes.push(note('x',360,'月')),a=>a.notes[3].key++,a=>a.notes[3].duration--,
    a=>a.notes[3].start++,a=>a.notes[3].lyric='雨',a=>a.notes.pop()]){
    const a=vocal(),base=musicLyricBaseline(ranges(a).from)
    edit(a);const p=preview(a,ranges(a).from,'落叶',true,base)
    assert.equal(p.error,'stale');assert.deepEqual(p.changes,[])
  }
  const a=vocal(),r=ranges(a),all=musicLyricBaseline(r.all),from=musicLyricBaseline(r.from)
  a.notes.push(note('z',1200,'末'))
  assert.equal(preview(a,ranges(a).all,'落叶飞舞',false,all).error,'stale')
  assert.equal(ids(preview(a,ranges(a).from,'落叶',true,from).changes),'bc')
})

test('locked, malformed and orphan tie edits are atomic',()=>{
  for(const [text,error,edit] of [['落叶','locked',a=>a.notes[3].locked=true],['落叶','locked',a=>a.locked=true],['落X','character'],['落叶-','tie']]){
    const a=vocal();edit?.(a);const before=structuredClone(a),p=preview(a,ranges(a).from,text,true)
    assert.equal(p.error,error);assert.deepEqual(p.changes,[])
    assert.equal(musicApplyLyrics(a,p.targets,text).error,error);assert.deepEqual(a,before)
  }
})

test('manual phonemes block ties even on a continuous note; ordinary edits preserve pronunciation and curves',()=>{
  const a=vocal(),r=ranges(a),base=musicLyricBaseline(r.from)
  a.notes[1].phonemes=[{symbol:'ian',ticks:240}]
  Object.assign(a.notes[3],{bend:[[0,0],[180,-21]],pinyin:'feng',consonant:36})
  const before=structuredClone(a)
  for(const [notes,text] of [[r.selection,'-'],[r.phrase,'春-雨']]){
    const p=preview(a,notes,text);assert.equal(p.error,'phonemes');assert.equal(p.targets[p.index].id,'b')
    assert.equal(musicApplyLyrics(a,p.targets,text).error,'phonemes');assert.deepEqual(a,before)
  }
  const p=preview(a,r.from,'落叶',true,base)
  assert.equal(p.review,1);assert.equal(p.pronunciation,2)
  assert.deepEqual(Object.keys(p.targets[0]),['id','start','duration','key','lyric'])
  musicApplyLyrics(a,p.targets,'落叶');before.notes[1].lyric='落';before.notes[3].lyric='叶';assert.deepEqual(a,before)
})

test('new vocal automation requires review, is not cached, and is never rewritten by a lyric edit',()=>{
  const a=vocal(),notes=ranges(a).selection
  notes[0].vocalCurves={breath:[[0,0],[80,25]]}
  const base=musicLyricBaseline(notes),before=structuredClone(a)
  assert.ok(!('vocalCurves' in base[0]))
  assert.equal(preview(a,notes,'天',false,base).review,0)
  const p=preview(a,notes,'雨',false,base)
  assert.equal(p.review,1);assert.equal(musicApplyLyrics(a,p.targets,'雨').review,1)
  before.notes[1].lyric='雨';assert.deepEqual(a,before)
})
