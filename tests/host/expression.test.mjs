import {test} from 'node:test'
import assert from 'node:assert/strict'
import {create,applyOps} from './score.js'
import {expression,expressionFields} from './expression.js'

function score(){
  return create({title:'春分',bpm:120,bars:8,beats:4,tempo:[{tick:4080,bpm:60}],markers:[{tick:0,name:'副歌 I'},{tick:3840,name:'副歌 II'}],kinds:[],ops:[
    {op:'addTrack',kind:'vocal',name:'天依',singer:'洛天依'},
    {op:'write',track:'天依',notes:[[0,480,60,92,'叶',{pinyin:'ye'}],[480,480,62,87,'落',{pinyin:'luo'}],[960,240,65,90,'-'],
      [1920,480,60,92,'春'],[2400,480,60,92,'风'],[3840,480,47,88,'叶',{pinyin:'ye'}],[4320,480,62,87,'落',{pinyin:'la'}],[4800,240,65,90,'-'],[5760,32,60,90,'起']]}
  ]})
}
const query=(p,action,fields={})=>expression(p,{action,...fields}).result

test('locate resolves normalized markers, repeated lyrics, ties, seconds and local phrase indices',()=>{
  const p=score(),before=structuredClone(p)
  const q=query(p,'locate',{lyric:'叶，落',occurrence:2})
  assert.equal(q.matches,2);assert.equal(q.notes,3);assert.deepEqual(q.tickRange,[3840,5040]);assert.deepEqual(q.items[0].seconds,[4,4.75])
  assert.equal(query(p,'locate',{section:'副歌二',phrase:1}).notes,3)
  assert.equal(query(p,'locate',{section:'副歌2',phrase:2}).items[0].lyric,'起')
  assert.equal(query(p,'locate',{lyric:'不存在'}).notes,0)
  assert.equal(query(p,'locate',{rangeSeconds:[4.75,5.75]}).notes,1)
  assert.throws(()=>query(p,'locate',{section:'副歌3'}),/段落/)
  assert.throws(()=>query(p,'locate',{occurrence:1}),/lyric/)
  assert.deepEqual(p,before)
})
test('summary, phrases, note and curve pagination leave the project intact',()=>{
  const p=score(),n=p.tracks[0].notes[0];n.bend=[[0,10],[240,22],[480,0]]
  const s=query(p,'read',{detail:'summary'})
  assert.deepEqual([s.notes,s.lyrics,s.phrases,s.pitchCurves],[9,7,4,1]);assert.equal(s.items,undefined)
  const a=query(p,'read',{detail:'phrases',offset:2,limit:1});assert.equal(a.next,3);assert.equal(a.items[0].text,'叶落')
  const b=query(p,'read',{detail:'curves',noteId:n.id,offset:1,limit:1});assert.deepEqual(b.items,[['bend',240,22]]);assert.equal(b.next,2)
  assert.throws(()=>query(p,'read',{detail:'curves'}),/noteId/)
})
test('local heuristics flag exact suspicious notes without changing them',()=>{
  const p=score(),n=p.tracks[0].notes
  const r=query(p,'pronunciationReview');assert.equal(r.total,1);assert.equal(r.items[0].noteId,n[6].id);assert.equal(r.items[0].suggested,'luo')
  const d=query(p,'diagnose',{section:'副歌2'});assert.ok(d.items.some(x=>x.type==='octave_jump'));assert.ok(d.items.some(x=>x.type==='short_syllable'&&x.noteId===n[8].id))
  const plan=expression(p,{action:'adaptSinger',targetSinger:'洛天依'});assert.equal(plan.ops,undefined);assert.equal(plan.result.options[2].changed,3);assert.equal(n[6].pinyin,'la')
})
test('all ornament patches survive actual edit validation; seconds track tempo changes',()=>{
  const p=score(),n=p.tracks[0].notes[6],before=structuredClone(p)
  for(const type of expressionFields.type.enum){
    const {result,ops}=expression(p,{action:'ornament',type,noteId:n.id,previewOnly:true})
    assert.equal(result.changed,1,type);const updated=applyOps(structuredClone(p),ops)
    assert.notDeepEqual(updated.tracks[0].notes[6],n);assert.deepEqual(p,before)
  }
  const {ops}=expression(p,{action:'ornament',type:'scoop',noteId:n.id,durationMs:100,depthCents:65})
  const bend=ops[0].notes[0][1].bend;assert.deepEqual(bend[0],[0,-65]);assert.deepEqual(bend.at(-2),[48,0])
})
test('lock and hand edits win over style requests, including legacy and external notes',()=>{
  const p=score(),t=p.tracks[0],n=t.notes
  n[0].locked=true;n[1].hand=true;n[2].legacyFields=['key'];n[3].xs={};n[4].manualFields=['velocity']
  n[5].bend=[[0,25],[400,37],[480,0]]
  const a={action:'express',track:'天依',preserveManualEdits:false,expression:{emotion:'gentle',vibrato:'late',pitchApproach:'subtle',release:'falling'}}
  const {result,ops}=expression(p,a);assert.deepEqual(result.skipped,{locked:1,manual:4});assert.equal(result.changed,4)
  const u=applyOps(structuredClone(p),ops).tracks[0].notes
  assert.deepEqual(u.slice(0,5),n.slice(0,5));assert.equal(u[5].bend[0][1],0);assert.ok(u[5].bend.some(([x])=>x===400))
  t.locked=true;assert.equal(expression(p,a).ops,undefined)
})
test('mutations do not silently broaden empty or ambiguous selection',()=>{
  const p=score(),a={action:'ornament',type:'scoop'}
  assert.throws(()=>expression(p,a),/明确/)
  assert.throws(()=>expression(p,{...a,lyric:'叶落'}),/多次/)
  assert.throws(()=>expression(p,{...a,noteId:'absent'}),/未找到/)
  assert.throws(()=>expression(p,{...a,track:'主唱',depthCents:NaN}),/depthCents/)
  assert.throws(()=>expression(p,{action:'express',track:'天依',expression:{unknown:1}}),/unknown/)
  assert.throws(()=>query(p,'locate',{rangeSeconds:[.5,0]}),/工程内/)
  assert.throws(()=>expression(p,{...a,track:'天依',noteId:''}),/不能为空/)
  const partial=expression(p,{...a,range:[30,500]})
  assert.equal(partial.ops,undefined);assert.equal(partial.result.skipped.partialNote,2)
  p.markers[0].name=p.markers[1].name='副歌'
  assert.throws(()=>expression(p,{...a,section:'副歌'}),/重名/)
  assert.deepEqual(query(p,'locate',{section:'第二遍副歌'}).tickRange,[3840,5792])
})
