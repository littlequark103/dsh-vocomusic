import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,dirname,basename} from 'node:path';
import {createAnalysis} from './analysis.js';
import {RATE,ffmpeg,analyze} from './audio.js';
import {render} from './index.js';

const sin=(f,i)=>.2*Math.sin(2*Math.PI*f*i/RATE);
const close=(a,b,eps=.002)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<eps,`${a} != ${b}`);
const codes=r=>r.warnings.map(w=>w.code);
const clock=tick=>Math.round(tick*RATE/1000); // Synthetic score clock: tick is 1 ms.
const notes=Array.from({length:10},(_,i)=>({start:200*i,duration:80,key:60+i%3,velocity:80}));
function measure(tracks,signal,{from=0,to=RATE,total=to,markers=[],gain=1,block=997,master=1}={}){
  const m=createAnalysis({tracks,markers},tracks.map(t=>({track:t.id})),{clock,from,to,total});
  for(let start=from;start<to;start+=block){
    const size=Math.min(block,to-start)*2,buf=new Float32Array(size),sum=new Float32Array(size);
    for(const [k,t] of tracks.entries()){
      for(let j=0;j<size;j++){
        buf[j]=signal(k,start+(j>>1),j%2);
        sum[j]+=master*buf[j];
      }
      m.track(t.id,buf,start);
    }
    m.master(sum,start);
  }
  return m.finish(gain);
}

test('arbitrary block size, selected range, duplicate/unsorted markers and independent master fader',()=>{
  const tracks=[{id:'x',name:'A'}];
  const markers=[{tick:700,name:'B'},{tick:0,name:'X'},{tick:200,name:'A'},{tick:700,name:'C'},{tick:900,name:'D'}];
  const result=block=>measure(tracks,(_,i)=>i<clock(700)?1:0,{block,from:clock(250),to:clock(900),markers,gain:.5,master:.5});
  const r=result(4093);
  assert.deepEqual(r,result(103));
  assert.deepEqual(r.sections.map(s=>[s.name,s.start,s.end]),[['A',0,.45],['B / C',.45,.65]]);
  assert.equal(r.offset,.25);assert.equal(r.trackIncludesMaster,false);
  close(r.sections[0].tracks[0].rmsDb,-6.021);close(r.sections[0].rmsDb,-12.041);
  assert.equal(r.sections[1].peakDb,null);assert.equal(r.sections[1].silent,true);
  assert.equal(r.sections[1].tracks[0].rmsDb,null);
  assert.ok(codes(r).includes('near-peak'));
});

test('stereo inversion, broad bands, practical silence and genuine end vs range cut',()=>{
  const tracks=[{id:'a'},{id:'b'},{id:'c'},{id:'d'}];
  const f=(k,i,ch)=>k===3?0:sin([60,800,10000][k],i)*(k===0&&ch?-1:1);
  const r=measure(tracks,f);
  assert.equal(r.tracks[0].stereo.correlation,-1);
  for(const [i,band] of ['low','mid','high'].entries()){
    const db=r.tracks[i].bandsDb;
    assert.equal(db[band],Math.max(db.low,db.mid,db.high));
  }
  for(const c of ['phase','silent','tail'])assert.ok(codes(r).includes(c));
  assert.equal(r.tracks[3].stereo.correlation,null);
  assert.equal(codes(measure(tracks,f,{total:2*RATE})).includes('tail'),false);
});

test('hard-panned scaled copies, equal-score different timbre, octave bass, and named instrument absent',()=>{
  const tracks=[{id:'L',kind:'guitar',notes},{id:'R',kind:'guitar',notes:notes.map(n=>({...n,velocity:90}))},
    {id:'G1',name:'大锣',kind:'drums',notes},{id:'G2',name:'大锣',kind:'drums',notes},
    {id:'B',kind:'bass',notes,transpose:-12}];
  const r=measure(tracks,(k,i,ch)=>k<2?(k===ch?sin(330,i)*(1+k):0):sin(50*k,i),
    {markers:[{tick:0,name:'余焰 · 古筝尾声'}]});
  const dup=r.warnings.find(w=>w.code==='duplicate-wave');
  assert.deepEqual(dup.tracks,['L','R']);assert.equal(dup.correlation,1);
  assert.equal(dup.noteSimilarity,1);assert.equal(dup.sameVelocity,0);
  assert.ok(r.warnings.some(w=>w.code==='similar-notes'&&w.tracks.join()==='G1,G2'&&w.sameVelocity===1));
  assert.ok(codes(r).includes('bass-octave'));
  assert.equal(r.warnings.find(w=>w.code==='missing-instrument').instrument,'古筝');
});

test('actual rests and short attacks, melody expression, masking only with time overlap',()=>{
  const lead={id:'lead',name:'唢呐',kind:'keys',notes};
  const tracks=[lead,{id:'bed',name:'古筝',kind:'keys'}];
  const markers=[{tick:0,name:'古筝 / 唢呐'}];
  const r=measure(tracks,(k,i)=>sin(700+k*70,i)*(k+1),{to:2*RATE,markers});
  for(const c of ['rest-tail','short-attacks','lead-expression','masking'])assert.ok(codes(r).includes(c),c);
  assert.equal(r.tracks[0].shortRun,10);assert.ok(!codes(r).includes('missing-instrument'));
  close(r.tracks[0].attackDb,r.tracks[0].bodyDb);
  close(r.tracks[0].restDb,r.tracks[0].bodyDb,.05);
  const clean=measure([{...lead,automation:[[0,0],[800,-5]]},tracks[1]],
    (k,i)=>k===0?(i<RATE&&i%clock(200)<clock(80)?sin(700,i):0):i>=RATE?sin(900,i):0,{to:2*RATE,markers});
  for(const c of ['rest-tail','lead-expression','masking'])assert.ok(!codes(clean).includes(c),c);
  assert.equal(clean.tracks[0].restDb,null);
});

test('4000 markers / 64 tracks: compact report, finite data, no input mutation',()=>{
  const tracks=Array.from({length:64},(_,i)=>({id:String(i),name:'长'.repeat(1000)}));
  const markers=Array.from({length:4000},(_,tick)=>({tick,name:'鼓组'.repeat(100)}));
  const r=measure(tracks,()=>0,{markers,to:4*RATE,block:32768});
  assert.equal(r.sectionCount,4000);assert.equal(r.sections.length,16);
  assert.equal(r.sections.at(-1).combined,3985);assert.equal(r.sections.at(-1).end,4);
  assert.ok(r.warningCount>r.warnings.length && r.warnings.length<=32);
  assert.equal(tracks[0].name.length,1000);assert.equal(markers[0].name.length,200);
  assert.ok(JSON.stringify(r,(_,v)=>{if(typeof v==='number')assert.ok(Number.isFinite(v));return v}).length<160000);
});

test('builtin render + FFmpeg: analysis does not change audio or require stem export',async t=>{
  const exe=await ffmpeg().catch(()=>null);
  if(!exe)return t.skip('FFmpeg not available');
  const base=dirname(fileURLToPath(import.meta.url)),root=await fs.mkdtemp(join(base,'analysis-test-'));
  t.after(async()=>{
    assert.equal(dirname(root),base);assert.match(basename(root),/^analysis-test-[a-zA-Z0-9]{6}$/);
    await fs.rm(root,{recursive:true,force:true});
  });
  const p={bpm:120,beats:4,bars:1,master:-6,tempo:[{tick:960,bpm:100}],markers:[{tick:480,name:'主歌'},{tick:1200,name:'古筝'}],
    tracks:[{id:'a',name:'拨弦',kind:'guitar',gain:12,pan:-.6,notes,automation:[[0,12],[960,8]]}]};
  const snapshot=structuredClone(p);
  const opts={catalog:{ffmpeg:exe,instruments:[{id:'builtin',kinds:['guitar'],available:true}]},cacheDir:join(root,'cache'),range:[240,1800]};
  const plain=await render(p,{...opts,dir:join(root,'plain')});
  const tap=await render(p,{...opts,dir:join(root,'tap'),analysis:true});
  assert.deepEqual(p,snapshot);assert.equal(plain.diagnostics,undefined);assert.equal(tap.files.length,1);
  assert.deepEqual(await fs.readFile(plain.path),await fs.readFile(tap.path));
  assert.deepEqual(await fs.readdir(join(root,'tap')),['mix.wav']);
  const r=tap.diagnostics;
  assert.equal(r.offset,.25);assert.deepEqual(r.sections.map(s=>s.start),[0,.25,1.05]);
  assert.ok(tap.trimDb<0);close(r.trimDb,tap.trimDb);
  close(r.master.rmsDb,tap.analysis.rmsDb,.01);close(r.master.peakDb,tap.analysis.peakDb,.01);
  const stems=await render(p,{...opts,dir:join(root,'stems'),stems:true});
  const readback=await analyze(stems.tracks[0].path);
  close(r.tracks[0].rmsDb,readback.rmsDb,.01);close(r.tracks[0].peakDb,readback.peakDb,.01);
  close(r.tracks[0].rmsDb-r.master.rmsDb,6,.01);
});
