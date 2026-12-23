import assert from 'node:assert/strict';
import {join} from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {render,analyze,compare} from './index.js';

const root=await fs.mkdtemp(fileURLToPath(new URL('./.test-',import.meta.url)));
const opts=(name,options={})=>({dir:join(root,name),cacheDir:join(root,'cache'),workspace:root,...options});
const notes=[{start:0,duration:480,key:60,velocity:105,lyric:'你'},
  {start:480,duration:480,key:62,velocity:98,lyric:'好'},
  {start:1200,duration:360,key:64,velocity:108,lyric:'呀'}];
const p={bpm:120,bars:1,beats:4,tempo:[{tick:960,bpm:100}],tracks:[
  {id:'a',name:'琴',kind:'keys',notes,fx:{mid:2,delay:.3,reverb:.2,compress:.3}},
  {id:'b',name:'唱',kind:'vocal',notes:notes.map(n=>({...n,bend:[[0,0],[240,38]]})),voice:'qixuan-2.7.0'},
  {id:'c',name:'鼓',kind:'drums',notes:notes.map((n,i)=>({...n,key:[36,38,42][i]}))}
]};
try {
  const progress=[];
  const mix=await render(p,opts('mix',{stems:true,onProgress:x=>progress.push(x)}));
  console.log('mix',mix.analysis);
  assert(mix.analysis.peakDb<0&&mix.analysis.peakDb>-40);
  assert.equal(mix.duration,2.2);assert.equal(mix.files.length,4);assert.equal(mix.cacheHits,0);
  assert.equal(progress.at(-1),1);assert.deepEqual(progress,[...progress].sort((a,b)=>a-b));
  for(const f of mix.files){const a=await analyze(f);assert.equal(a.duration,2.2);assert(!a.silent)}
  const vocal=await render(p,opts('vocal',{mode:'vocal',range:[480,1560],format:'mp3'}));
  assert.equal(vocal.tracks.length,1);assert.equal(vocal.cacheHits,1);
  assert(Math.abs(vocal.duration-.5-.75)<.03);
  const instr=await render(p,opts('instr',{mode:'instrumental',format:'flac'}));
  assert.equal(instr.tracks.length,2);assert.equal(instr.cacheHits,2);assert.equal(instr.duration,2.2);
  const main=await render(p,opts('orig',{tracks:['a']}));
  p.tracks[0].automation=[[0,-9],[600,-9],[1920,-9]];
  const low=await render(p,opts('soft',{tracks:['a']}));
  assert.equal(low.cacheHits,1);assert(Math.abs(low.analysis.rmsDb-main.analysis.rmsDb+9)<.01);
  const ab=await compare(main.path,low.path,opts('ab',{duration:1.3,offsetA:.1,offsetB:.1}));
  console.log('matched',ab.metric,ab.gainsDb,ab.after.map(x=>x.lufs));
  assert.equal(ab.files.length,3);assert.equal(ab.metric,'lufs');assert(Math.abs(ab.after[0].lufs-ab.after[1].lufs)<.2);
  assert.equal((await analyze(ab.path)).duration,3.1);
  const audio={...p,tracks:[{id:'x',kind:'audio',name:'音频',clips:[
    {start:240,length:.65,fadeIn:.1,gain:-2,path:main.path},{start:480,offset:.1,length:1,fadeOut:.1,path:low.path}]}]};
  const clips=await render(audio,opts('clip'));assert(!clips.analysis.silent);
  const silent=await render(audio,opts('silence',{range:[0,239]}));assert(silent.analysis.silent);
  await assert.rejects(compare(main.path,silent.path,opts('no-match')),/静音/);
  await assert.rejects(render(p,opts('mix')),/不覆盖/);
  await assert.rejects(render(p,opts('abort',{signal:AbortSignal.abort()})),{name:'AbortError'});
  await assert.rejects(render({...p,tracks:[{...p.tracks[0],instrument:'arbitrary'}]},opts('bad')),/不可用/);
  await assert.rejects(render(audio,opts('outside',{workspace:join(root,'clip')})),/导入工作区/);
  if(process.argv.includes('--local')){
    const voice=await render(p,opts('a2',{mode:'vocal',vocalMode:'a2'}));
    const voice2=await render(p,opts('a2again',{mode:'vocal',vocalMode:'a2',range:[0,960]}));
    console.log('A2',voice.analysis.peakDb,voice2.notices[0].hits,voice2.duration);
    assert(!voice.analysis.silent&&voice2.notices[0].hits===2&&voice2.duration===1);
    delete p.tracks[0].automation;p.tracks[0].instrument='pianoteq';
    const piano=await render(p,opts('piano',{tracks:['a']}));assert(!piano.analysis.silent);
  }
  console.log('PASS');
} finally {await fs.rm(root,{recursive:true,force:true})}
