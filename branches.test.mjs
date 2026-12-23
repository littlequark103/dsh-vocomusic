import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {Workspace} from './workspace.js'
import {create} from './score.js'

function fixture(t,setup=()=>{}){
  const temp=fs.realpathSync(tmpdir()),prefix=join(temp,'voco-branch-test-'),dir=fs.mkdtempSync(prefix)
  t.after(()=>{
    assert.equal(dirname(dir),temp);assert.ok(dir.startsWith(prefix));assert.equal(fs.realpathSync(dir),dir)
    fs.rmSync(dir,{recursive:true})
  })
  const w=new Workspace(dir),sid='forktest'
  const score=create({kinds:['vocal'],ops:[{op:'write',track:'vocal',notes:[[0,120,60,89,'甲'],[240,120,62,90,'乙'],[480,120,64,88,'丙']]}]})
  setup(score.tracks[0]);const root=w.commit(sid,score,'v1')
  const current=()=>w.status(sid,{}).project
  const run=(action,args={},ctx)=>{
    const {id,revision}=current()
    return w.run(sid,{id,revision,action,...args},ctx)
  }
  const edit=(i,set)=>run('edit',{ops:[{op:'patch',track:'vocal',notes:[[score.tracks[0].notes[i].id,set]]}]})
  const open=({id})=>run('open',{id})
  return {w,sid,root,run,current,open,edit}
}
const pick=({id,revision},extra={})=>({branchId:id,branchRevision:revision,track:'vocal',range:[0,480],...extra})

test('historical fork preserves IDs, source history and active project; compare paginates, preview never writes',async t=>{
  const {root,current,run,edit,open,w,sid}=fixture(t)
  const first=current();await edit(2,{key:65});const original=current()
  const fork=await run('branch',{from:1,title:'草案'})
  assert.equal(fork.parentRevision,1);assert.equal(fork.activeId,root.id);assert.deepEqual(current(),original)
  await open(fork);assert.deepEqual(current().tracks,first.tracks)
  await edit(0,{bend:[[0,-33],[119,-18]]});const part=await edit(1,{lyric:'新'})
  await open(root)
  const page=await run('compareBranches',pick(part,{limit:1}))
  assert.equal(page.total,2);assert.equal(page.next,1);assert.deepEqual(page.items[0].fields,['bend'])
  const args=pick(part),preview=await run('mergeBranch',args)
  assert.equal(preview.status,'preview');assert.equal(preview.written,false);assert.deepEqual(current(),original)
  const merged=await run('mergeBranch',{...args,previewOnly:false})
  assert.equal(merged.status,'merged');assert.equal(merged.revision,3);assert.equal(current().tracks[0].notes[2].key,65)
  assert.deepEqual(current().tracks[0].notes[0].bend,[[0,-33],[119,-18]])
  assert.equal((await run('mergeBranch',{...args,previewOnly:false})).status,'unchanged')
  assert.deepEqual(w.load(w.check(sid,merged),1),first);assert.deepEqual(w.load(w.check(sid,merged),2),original)
  await open(part);assert.equal(current().revision,part.revision)
})

test('sibling notes merge independently; simultaneous edits and stale source or target revisions do not write',async t=>{
  const {current,run,edit,open}=fixture(t)
  const a=await run('branch',{title:'A'}),b=await run('branch',{title:'B'})
  await open(b);const second=await edit(1,{velocity:80})
  await open(a);await edit(0,{key:64})
  const args=pick(second,{previewOnly:false})
  await assert.rejects(run('mergeBranch',{...args,branchRevision:1}),/版本冲突/)
  await assert.rejects(run('mergeBranch',{...args,revision:1}),/版本冲突/)
  assert.equal((await run('mergeBranch',args)).status,'merged')
  assert.equal(current().tracks[0].notes[0].key,64);assert.equal(current().tracks[0].notes[1].velocity,80)
  await open(b);const newer=await edit(0,{key:65});await open(a)
  const before=current(),r=await run('mergeBranch',pick(newer,{previewOnly:false}))
  assert.equal(r.status,'conflict');assert.deepEqual(current(),before)
})

test('reject batch with protected edits, boundary crossings, new overlap, or track lock',async t=>{
  const {root,current,run,open,edit,w,sid}=fixture(t,track=>{track.notes[0].hand=true;track.notes[0].manualFields=['key']})
  const f=await run('branch'),g=await run('branch'),h=await run('branch')
  await open(f);await edit(1,{key:63});const manual=await edit(0,{key:55})
  await open(g);const moved=await edit(1,{start:600})
  await open(h);const extra=await run('edit',{ops:[{op:'write',track:'vocal',notes:[[120,120,68]]}]})
  await open(root)
  const reject=async (branch,reason)=>{
    const before=current(),result=await run('mergeBranch',pick(branch,{previewOnly:false}))
    assert.equal(result.status,'conflict');assert.ok(result.conflicts.some(c=>reason.test(c.reason)));assert.deepEqual(current(),before)
  }
  await reject(manual,/手调/);await reject(moved,/边界/)
  await edit(0,{duration:180});await reject(extra,/重叠/)
  const saved=current();saved.tracks[0].notes[1].locked=true;w.commit(sid,saved,'锁音',w.check(sid,saved),true)
  await reject(manual,/锁定/)
  const locked=current();locked.tracks[0].locked=true;w.commit(sid,locked,'锁轨',w.check(sid,locked),true)
  await reject(extra,/轨道已锁定/)
})

test('parent-to-child merge picks insertions/deletions only inside selection and protects inactive layers',async t=>{
  const {w,sid,current,run,open}=fixture(t)
  const f=await run('branch')
  const source=await run('edit',{ops:[{op:'replace',track:'vocal',range:[0,480],expected:2,notes:[[0,100,72]]}]})
  await open(f)
  const saved=current(),track=saved.tracks[0],note=track.notes[1]
  track.expressionLayers={version:1,bases:[{...note}],items:[{id:'layer',name:'test',source:'test',enabled:false,locked:true,strength:1,edits:[{noteId:note.id,pitchCents:10}]}]}
  w.commit(sid,saved,'图层',w.check(sid,saved))
  const before=current(),blocked=await run('mergeBranch',pick(source,{previewOnly:false}))
  assert.equal(blocked.status,'conflict');assert.match(blocked.conflicts[0].reason,/图层/);assert.deepEqual(current(),before)
  const result=await run('mergeBranch',pick(source,{range:[0,120],previewOnly:false}))
  assert.equal(result.status,'merged');assert.equal(result.addedNotes,1);assert.equal(result.removedNotes,1)
  assert.deepEqual(current().tracks[0].notes.map(n=>n.key),[72,62,64]);assert.deepEqual(current().tracks[0].expressionLayers,track.expressionLayers)
})

test('never merge a non-identical experiment, unrelated project or interrupted operation',async t=>{
  const {run,open,root,current}=fixture(t)
  const trial=await run('experiment',{ops:[{op:'transform',track:'vocal',range:[0,120],semitones:2}]})
  await assert.rejects(run('mergeBranch',pick(trial,{previewOnly:false})),/原样分支/)
  const other=await run('create',{title:'other',kinds:['keys']});await open(root)
  await assert.rejects(run('mergeBranch',pick(other,{previewOnly:false})),/父子工程/)
  await assert.rejects(run('branch',{}, {signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.equal(current().revision,1)
})

test('inherited branch reuses verified audio bytes with separate roles; never delete reused assets',async t=>{
  const {w,run,open,current}=fixture(t),file=join(w.root,'a.wav'),copy=join(w.root,'b.wav')
  const wav=Buffer.alloc(16044)
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40)
  fs.writeFileSync(file,wav);fs.writeFileSync(copy,wav)
  const first=await run('importAudio',{path:file})
  await open(await run('branch'))
  const another=await run('importAudio',{path:copy,role:'backing'})
  assert.equal(another.reused,true);assert.equal(another.bytesSaved,wav.length)
  assert.notEqual(another.assetId,first.assetId);assert.equal(another.asset.path,first.asset.path)
  assert.equal(current().tracks[1].mute,true);assert.equal(current().tracks[2].backing,true)
  await assert.rejects(run('importAudio',{path:copy,track:'vocal'}),/空录音轨/)
  assert.deepEqual(fs.readFileSync(first.asset.path),wav);assert.equal(fs.readdirSync(dirname(first.asset.path)).length,1)
  const changed=Buffer.from(wav);changed[60]=2;fs.writeFileSync(first.asset.path,changed)
  const newCopy=await run('importAudio',{path:copy})
  assert.notEqual(newCopy.asset.path,first.asset.path);assert.deepEqual(fs.readFileSync(newCopy.asset.path),wav)
  assert.deepEqual(fs.readFileSync(first.asset.path),changed);assert.deepEqual(fs.readFileSync(file),wav)
})
