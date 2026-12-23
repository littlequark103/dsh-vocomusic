import test from 'node:test'
import assert from 'node:assert/strict'
import {blank,track,uid} from './base.js'
import {mergeScore} from './sync.js'

function note(start=0,key=60){return {id:uid(),start,duration:240,key,velocity:90}}
function fixture(){
  const b={...blank(),id:'sdkp_'+'1'.repeat(32),tracks:[track('keys'),track('bell')]}
  b.tracks[0].notes=[note(),note(480)]
  b.tracks[1].notes=[note(960,72)]
  const c={...structuredClone(b),id:uid(),revision:5}, i=structuredClone(b)
  return [b,c,i]
}
const first=p=>p.tracks[0].notes[0]
function reject(b,c,i,expected){
  const result=mergeScore(b,c,i)
  assert.ok(result.conflicts.length,'必须报告冲突')
  assert.match(JSON.stringify(result.conflicts),expected)
  assert.deepEqual(result.project,c,'有冲突时不交出部分合并结果')
  assert.notEqual(result.project,c)
}

test('sync: local, hand-edited and source changes coexist across two syncs without aliasing',()=>{
  const [b,c,i]=fixture()
  c.master=-3;c.tracks[0].fx.low=2
  Object.assign(first(c),{velocity:80,hand:true,manualFields:['velocity']})
  i.title='改标题';i.bpm=120;i.tracks[0].fx.reverb=.1;i.tracks[0].pan=.5
  first(i).duration=320;first(i).bend=[[0,5],[160,0]]
  const snapshot=structuredClone([b,c,i])
  const {project:p,summary,conflicts}=mergeScore(b,c,i)
  assert.deepEqual(conflicts,[]);assert.equal(summary.updatedNotes,1);assert.equal(summary.keptNotes,1)
  assert.equal(p.id,c.id);assert.equal(p.revision,5);assert.equal(p.master,-3);assert.equal(p.title,i.title)
  assert.equal(p.bpm,120);assert.equal(p.tracks[0].pan,.5)
  assert.deepEqual(p.tracks[0].fx,{...c.tracks[0].fx,reverb:.1})
  assert.deepEqual(first(p),{...first(c),duration:320,bend:first(i).bend})
  const next=structuredClone(i);first(next).bend=[[0,10]]
  const second=mergeScore(i,p,next)
  assert.deepEqual(second.conflicts,[])
  assert.deepEqual(first(second.project),{...first(p),bend:[[0,10]]})
  first(p).bend[0][0]=77;first(p).manualFields.push('key')
  assert.deepEqual([b,c,i],snapshot)
})

test('sync: concurrent edits, manual edits equal to baseline, and explicit locks are protected',()=>{
  for(const change of [
    c=>{first(c).velocity=40},
    c=>{Object.assign(first(c),{hand:true,manualFields:['velocity']})},
    c=>{first(c).hand=true},
    c=>{first(c).locked=true},
    c=>{c.tracks[0].locked=true},
    c=>{first(c).xs={old:true}}
  ]){
    const [b,c,i]=fixture();change(c);first(i).velocity=100;i.title='并发'
    reject(b,c,i,/锁定|字段|手调/)
  }
  const [b,c,i]=fixture();i.master=-1;c.master=-3
  i.tracks[0].pan=.5;c.tracks[0].pan=.3
  const r=mergeScore(b,c,i)
  assert.deepEqual(r.conflicts.map(x=>x.field),['master','pan'])
  c.master=-1;c.tracks[0].pan=.5
  assert.deepEqual(mergeScore(b,c,i).conflicts,[])
})

test('sync: additions, removals, independent local tracks, and stable track order',()=>{
  const [b,c,i]=fixture()
  const local=track('bass'),localNote=note(720),newNote=note(1200),newTrack=track('pad')
  c.tracks.push(local);c.tracks[0].notes.push(localNote)
  i.tracks[0].notes.splice(1,1,newNote);i.tracks.splice(1,1,newTrack)
  const {project:p,conflicts,summary}=mergeScore(b,c,i)
  assert.deepEqual(conflicts,[])
  assert.deepEqual(p.tracks.map(t=>t.id),[b.tracks[0].id,newTrack.id,local.id])
  assert.deepEqual(p.tracks[0].notes,[first(b),localNote,newNote])
  assert.equal(summary.addedNotes,1);assert.equal(summary.removedNotes,2)
  assert.equal(summary.addedTracks,1);assert.equal(summary.removedTracks,1)
  const [b2,c2,i2]=fixture();i2.tracks.reverse()
  assert.deepEqual(mergeScore(b2,c2,i2).project.tracks,i2.tracks)
})

test('sync: local deletion is not resurrected; delete/edit conflicts stop all writes',()=>{
  const [b,c,i]=fixture()
  c.tracks[0].notes.shift();c.tracks.pop()
  assert.deepEqual(mergeScore(b,c,i).project,c)
  first(i).key=62;i.tracks[1].pan=.2
  reject(b,c,i,/本地已删除/)
  const [b2,c2,i2]=fixture()
  first(c2).duration=241;c2.tracks[1].notes[0].locked=true
  i2.tracks[0].notes.shift();i2.tracks.pop()
  reject(b2,c2,i2,/源稿删除/)
})

test('sync: incoming origin/permissions never enter existing or added objects',()=>{
  const [b,c,i]=fixture()
  const fake={hand:true,manualFields:['key'],provenance:{key:'user'},legacyFields:['velocity'],clearManual:true}
  Object.assign(i,fake);Object.assign(i.tracks[0],fake)
  Object.assign(first(i),fake);i.tracks[0].notes.push({...note(1440),...fake})
  i.tracks.push({...track('pad'),...fake,notes:[{...note(),...fake}]})
  const r=mergeScore(b,c,i);assert.deepEqual(r.conflicts,[])
  assert.doesNotMatch(JSON.stringify(r.project),/hand|manualFields|provenance|legacyFields|clearManual/)
  Object.assign(first(c),{hand:true,manualFields:['key']});first(i).key=67
  reject(b,c,i,/受保护/)
})

test('sync: mismatched, ambiguous, duplicate and moved ids never use fuzzy matching',()=>{
  const [b,c,i]=fixture()
  reject(null,c,i,/基线/)
  reject(b,c,{...i,id:uid()},/基线/)
  i.tracks[1].id='sdkdup_1';reject(b,c,i,/身份不明确/)
  i.tracks[1].id=b.tracks[1].id;i.tracks[1].notes.push(first(i))
  reject(b,c,i,/重复/)
  i.tracks[0].notes.shift();reject(b,c,i,/跨轨/)
  const [old,local,src]=fixture();old.id=src.id=uid()
  for(const n of src.tracks[0].notes)n.id=uid()
  reject(old,local,src,/旧稿/)
})

test('sync: legacy tuning is conservative, SDK edits are repeatable, and locks cannot be cleared',()=>{
  const [b,c,i]=fixture()
  first(b).bend=[[0,10]];first(c).bend=[[0,10]];first(i).bend=[[0,20]]
  assert.deepEqual(first(mergeScore(b,c,i).project).bend,[[0,20]])
  first(c).legacyFields=['bend'];reject(b,c,i,/受保护/);delete first(c).legacyFields
  b.id=i.id=uid();reject(b,c,i,/受保护/)
  first(b).locked=first(c).locked=true;first(i).locked=false
  reject(b,c,i,/锁定/)
})

test('sync: cross-field invalidity and simultaneous musical collisions become conflicts',()=>{
  const [b,c,i]=fixture()
  first(c).bend=[[240,0]];first(i).duration=120
  reject(b,c,i,/不合法/)
  const [b2,c2,i2]=fixture()
  c2.tracks[0].notes.push(note(960));i2.tracks[0].notes.push(note(960))
  reject(b2,c2,i2,/同音重复/)
  const [b3,c3,i3]=fixture()
  for(const p of [b3,c3,i3])p.tracks[0].kind='vocal'
  first(c3).duration=440;i3.tracks[0].notes[1].start=360
  reject(b3,c3,i3,/人声/)
})

test('sync: track settings merge independently and optional fields may be removed',()=>{
  const [b,c,i]=fixture()
  for(const p of [b,c,i]){
    p.tracks[0].performance={attack:'normal',dynamics:'natural'}
    p.tracks[0].tuningCents=-10
  }
  c.tracks[0].performance.attack='firm'
  i.tracks[0].performance.dynamics='wide';i.tracks[0].transpose=2
  delete i.tracks[0].tuningCents
  const r=mergeScore(b,c,i)
  assert.deepEqual(r.conflicts,[])
  const t=r.project.tracks[0]
  assert.deepEqual(t.performance,{attack:'firm',dynamics:'wide'})
  assert.equal(t.transpose,2);assert.ok(!Object.hasOwn(t,'tuningCents'))
  i.tracks[0].performance.attack='soft'
  reject(b,c,i,/performance.attack/)
})

test('sync: conflict previews are bounded even when the entire track conflicts',()=>{
  const [b,c,i]=fixture()
  b.tracks[0].notes=Array.from({length:96},(_,k)=>note(240*k))
  c.tracks[0].notes=b.tracks[0].notes.map(n=>({...n,velocity:60}))
  i.tracks[0].notes=b.tracks[0].notes.map(n=>({...n,velocity:70}))
  const result=mergeScore(b,c,i)
  assert.equal(result.conflicts.length,32);assert.equal(result.summary.conflicts,96)
  assert.deepEqual(result.project,c)
})
