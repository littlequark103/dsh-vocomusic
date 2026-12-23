import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {project, track} from './codec.js';
import {importScore, exportScore, research} from './index.js';

const root=path.dirname(fileURLToPath(import.meta.url));
async function fixture(t) {
  const dir=await mkdtemp(path.join(root,'.format-test-'));
  t.after(async()=>{
    assert.equal(path.dirname(path.resolve(dir)),root);
    assert.match(path.basename(dir),/^\.format-test-[A-Za-z0-9]{6}$/);
    await rm(dir,{recursive:true});
  });
  const p=project('A & B <歌>'); p.bars=3; p.tempo=[{tick:1920,bpm:60}];p.markers=[{tick:2400,name:'合唱'}];
  const lead=track('主唱','vocal'),reply=track('接话','vocal'),keys=track('钢琴','keys'),drum=track('鼓','drums');
  p.tracks=[lead,reply,keys,drum];
  const note=(id,key,start,duration=240)=>({id,key,start,duration,velocity:90});
  lead.notes=[60,62,64,67].map((key,i)=>({...note('L'+i,key,i*240),lyric:'今日吹风'[i]}));
  Object.assign(lead.notes[0],{bend:[[0,-15],[120,30],[238,0]],consonant:45,pinyin:'jin',locked:true});
  reply.notes=lead.notes.map((n,i)=>({...note('R'+i,n.key+4,2400+i*240),lyric:n.lyric}));
  keys.notes=[note('C',48,0,2400),note('E',52,0,2400),note('G',55,0,2400),note('G2',67,400,150)];
  drum.notes=[note('D',36,0,120)];
  return {p,dir};
}

test('v0.2 EAMUSIC retains unknown metadata, locks, snapshots; no path traversal or overwrite',async t=>{
  const {p,dir}=await fixture(t);
  p.eacEnvelope={producer:'test',versions:[{name:'原始',date:'2026',p:structuredClone(p)}]};
  p.extra={opaque:'literal data'};
  const out=await exportScore(p,{dir,format:'eamusic',name:'../../CON'});
  assert.equal(path.dirname(out.path),dir); assert.deepEqual(out.files,[out.path]);
  const loaded=await importScore(out.path);assert.deepEqual(loaded,p);
  await assert.rejects(exportScore(p,{dir,format:'eamusic',name:'../../CON'}),{code:'EEXIST'});
});
test('event JSON legacy structure + independent same-kind tracks, bend & tempo',async t=>{
  const {p,dir}=await fixture(t);
  const {path:file}=await exportScore(p,{dir,format:'json'});
  const q=await importScore(file);assert.deepEqual(q.tracks,p.tracks);assert.deepEqual(q.tempo,p.tempo);
  const original=path.join(dir,'legacy.json');
  await writeFile(original,JSON.stringify({version:1,tpq:480,bpm:90,title:'旧谱',bars:4,beats_per_bar:4,events:[{track:'keys',start:0,duration:120,key:70}]}));
  assert.equal((await importScore(original)).tracks[0].notes[0].velocity,96);
});
test('SMF-1 multi-track round trip: exact times, UTF-8 lyric, tempo change and markers',async t=>{
  const {p,dir}=await fixture(t);
  const {path:file}=await exportScore(p,{dir,format:'mid'}), q=await importScore(file);
  assert.deepEqual(q.tempo,p.tempo);assert.deepEqual(q.markers,p.markers);
  const view=p=>p.tracks.map(t=>[t.kind,t.notes.map(n=>[n.start,n.duration,n.key,n.velocity,n.lyric])]);
  assert.deepEqual(view(q),view(p));
});
test('SVIP3 reimports editable pitch, consonant, pinyin, marker and original samples',async t=>{
  const {p,dir}=await fixture(t);
  const s=await exportScore(p,{dir,format:'svip3'}), q=await importScore(s.path);
  assert.equal(q.tracks.length,2); assert.deepEqual(q.markers,p.markers);
  const n=q.tracks[0].notes[0];
  assert.equal(n.consonant,45); assert.equal(n.pinyin,'jin');assert.equal(n.lyric,'今');
  assert.ok(Math.abs(n.bend[1][1]-30)<.01);
  q.tracks[0].notes[2].lyric='清';
  const r=await importScore((await exportScore(q,{dir,format:'svip3',name:'另存'})).path);
  assert.deepEqual(r.tracks[0].notes[0].xs.pitch,n.xs.pitch);
  assert.equal(r.tracks[0].notes[2].lyric,'清');
});
test('LRC uses tempo map, TXT strips timestamps; MusicXML splits bar ties, voices & chords',async t=>{
  const {p,dir}=await fixture(t);
  const text=async format=>readFile((await exportScore(p,{dir,format})).path,'utf8');
  assert.match(await text('lrc'),/\[00:03\.00\]接话：今日吹风/);
  assert.equal(await text('txt'),'主唱：今日吹风\r\n接话：今日吹风\r\n');
  const xml=await text('musicxml');
  for(const item of ['A &amp; B &lt;歌&gt;','<chord/>','<backup>','<tie type="start"/>','<tie type="stop"/>','<offset sound="yes">480</offset>','<midi-unpitched>37</midi-unpitched>']) assert.ok(xml.includes(item),item);
});
test('rejects malformed, truncated and prototype-bearing inputs without evaluating data',async t=>{
  const {dir,p}=await fixture(t);
  for(const [name,bytes] of [['bad.mid','MThd'],['bad.svip3',Buffer.from([10,32,5])],['bad.json','{"__proto__":{"evil":true}}'],['bad2.json','export default 123'],['bad3.json','['.repeat(50)+']'.repeat(50)]]) {
    const f=path.join(dir,name); await writeFile(f,bytes);await assert.rejects(importScore(f));
  }
  assert.equal({}.evil,undefined);
  p.tracks[0].notes[0].duration=-1;
  await assert.rejects(exportScore(p,{dir,format:'mid'}));
});
test('motif identifies +4 transposition, harmony detects sustained C across bar, history reports skipped data',async t=>{
  const {dir,p}=await fixture(t);
  const analysis=await research(p,{action:'harmony',track:'钢琴'});
  assert.deepEqual(analysis.windows.map(w=>w.chord),['C','C',null]);
  const res=await research(p,{action:'motif',range:[0,960]});
  assert.equal(res.matches[0].transpose,4);assert.equal(res.matches[0].score,1);
  const out=path.join(dir,'作品','已知');
  await exportScore(p,{dir:out,format:'eamusic'});await writeFile(path.join(out,'other.json'),'{}');
  const idx=await research(null,{action:'history',workspace:dir});
  assert.equal(idx.indexed,1);assert.equal(idx.skipped,1);assert.equal(idx.works[0].title,p.title);
  const found=await research(p,{action:'motif',track:'主唱',workspace:dir,includeCurrent:false});
  assert.equal(found.matches[0].path,idx.works[0].path);
});
