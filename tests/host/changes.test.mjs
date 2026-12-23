import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,stat} from 'node:fs/promises';
import {join,resolve,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {blank,track} from './base.js';
import {changes,renderChanges} from './changes.js';

function setup(){
  const a=blank();a.bars=6;a.bpm=120;a.revision=5;
  a.tracks=[track('keys'),track('bass')];
  a.tracks[0].notes.push({id:'main',start:3840,duration:480,key:60,velocity:85});
  a.tracks[1].notes.push({id:'bass',start:3600,duration:1200,key:40,velocity:85});
  const b=structuredClone(a);b.revision++;
  return {a,b,n:b.tracks[0].notes[0]};
}

test('diff uses note IDs and both sides of moves, lyrics, curves, adds and removals',()=>{
  const {a,b,n}=setup();n.start+=480;n.bend=[[0,-20]];n.lyric='落';
  const d=changes(a,b,{contextBars:0});
  assert.deepEqual(d.affectedAudio,[4,5]);assert.deepEqual(d.range,[3600,5760]);
  assert.equal(d.changedTracks,1);assert.equal(d.unchangedTracks,1);
  assert.equal(d.changedLyrics,1);assert.equal(d.changedCurves,1);assert.equal(d.changedNotes,1);
  assert.equal(d.addedNotes,0);assert.equal(a.tracks[0].notes[0].start,3840);
  b.tracks[0].notes.length=0;
  assert.equal(changes(a,b).removedNotes,1);assert.equal(changes(b,a).addedNotes,1);
  assert.deepEqual(changes(a,b).range,[0,8160]);
});

test('metadata-only edits, tempo maps, changed tracks, clips and boundaries',async()=>{
  const {a,b,n}=setup();b.title='只改标题';n.locked=true;
  assert.equal(changes(a,b).range,null);
  await assert.rejects(renderChanges(a,b),/没有可试听/);
  b.bpm=90;assert.equal(changes(a,b).timingChanged,true);
  await assert.rejects(renderChanges(a,b),/等时对照/);
  b.bpm=a.bpm;b.tempo=a.tempo=[{tick:1920,bpm:60}];
  n.key++;assert.deepEqual(changes(a,b).affectedAudio,[6,7]);
  assert.deepEqual(changes(a,b,{contextBars:0}).range,[3720,4800]);
  b.tracks[1].fx.reverb=.1;assert.deepEqual(changes(a,b).range,[0,11520]);
  assert.throws(()=>changes(a,b,{contextBars:-1}),/contextBars/);
  assert.throws(()=>changes(a,{...b,id:'other'}),/同一工程/);
  const {a:x,b:y}=setup();const audio=track('audio');audio.clips=[{id:'clip',start:960,length:2}];y.tracks.push(audio);
  const diff=changes(x,y);assert.equal(diff.changedClips,1);assert.deepEqual(diff.affectedAudio,[1,3]);
  assert.deepEqual(diff.range,[0,6720]);
});

test('real cached full-context render, local window and matched A/B, never replaces existing output',async t=>{
  const {a,b,n}=setup();n.key=62;
  const dir=await mkdtemp(join(tmpdir(),'voco-delta-'));
  t.after(async()=>{
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));assert.match(basename(dir),/^voco-delta-\w{6}$/);
    await rm(dir,{recursive:true});
  });
  const catalog={ffmpeg:true,instruments:[{id:'builtin',available:true,kinds:['keys','bass']}]};
  const o={dir,workspace:dir,catalog,contextBars:0};
  await assert.rejects(renderChanges(a,b,{...o,signal:AbortSignal.abort()}),{name:'AbortError'});
  const ab=await renderChanges(a,b,o);
  assert.equal(ab.scope,'comparison');assert.equal(ab.cacheHits,1);
  assert.equal(ab.bStart,2.25);assert.equal(ab.files.length,3);assert.equal(basename(ab.path),'AB.wav');
  assert.ok(Math.abs(ab.measured[0]-ab.measured[1])<.5);
  for(const path of ab.files)assert.ok((await stat(path)).size>44);
  await assert.rejects(renderChanges(a,b,o),/不覆盖/);
  assert.ok(!(await readdir(dir)).some(s=>s.startsWith('.changes-')));
});
