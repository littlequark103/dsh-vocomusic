import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {RATE} from './audio.js';
import {render} from './index.js';
import {applyRig,prepareRig} from './rig.js';
import {validateRig,validateSF2Pitch} from './rig-config.js';
import {create,applyOps,summary,page} from '../score.js';
import {renderSF2,probeSF2} from '../sound/sf2.js';

const full={gate:{thresholdDb:-48,attackMs:2,releaseMs:60},pre:{highpass:85,lowpass:9500,bands:[{hz:260,q:1,gainDb:-3}]},drive:.6,amp:'crunch',cabinet:'4x12',post:{lowpass:7200},outputDb:-6};
import {fileURLToPath} from 'node:url';
const sf=fileURLToPath(new URL('../../../VocoMusic/采样/soundfonts/Roland_SC-88.sf2',import.meta.url));
const builtin={id:'builtin',engine:'builtin',available:true,kinds:['guitar']};
const note={key:69,start:0,duration:960,velocity:100};
async function fixture(t){
  const prefix=join(tmpdir(),'eac-rig-test-'),root=await fs.mkdtemp(prefix);
  t.after(async()=>{
    assert.equal(dirname(root),resolve(tmpdir()));assert(root.startsWith(prefix));
    await fs.rm(root,{recursive:true,force:true,maxRetries:4});
  });
  let seq=0;
  const take=(extra,inst=builtin)=>render({bpm:120,bars:2,beats:4,tracks:[{id:'g',kind:'guitar',instrument:inst.id,notes:[note],...extra}]},
    {workspace:root,catalog:{ffmpeg:true,instruments:[inst]},cacheDir:join(root,'cache'),dir:join(root,'out'+seq++),bitDepth:32});
  async function process(samples,rig){
    const tmp=await fs.mkdtemp(join(root,'fx-')),body=join(tmp,'body.raw');
    await fs.writeFile(body,samples);
    const file=await applyRig(body,await prepareRig(rig,root),{tmp,total:samples.length/2});
    const result=await fs.readFile(file);
    assert.equal(result.length,samples.byteLength);
    return new Float32Array(result.buffer,result.byteOffset,result.byteLength/4);
  }
  return {root,take,process};
}
function wave(samples,rate=RATE){
  const buf=Buffer.alloc(44+samples.length*2);
  buf.write('RIFF');buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);
  buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(rate,24);buf.writeUInt32LE(rate*2,28);
  buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(samples.length*2,40);
  samples.forEach((v,i)=>buf.writeInt16LE(v,44+2*i));return buf;
}
function rms(buffer){return Math.sqrt(buffer.reduce((sum,x)=>sum+x*x,0)/buffer.length)}
test('score, page, edits and strict nested validation; null and {} turn rig off',async()=>{
  const p=create({kinds:['guitar']}),track=p.tracks[0].id;
  function set(rig){applyOps(p,[{op:'track',track,set:{rig}}])}
  set(full);assert.deepEqual(summary(p).tracks[0].rig,full);assert.deepEqual(page(p,{track}).rig,full);
  for(const disabled of [undefined,null,{}])assert.equal(await prepareRig(disabled),null);
  set({});set(null);assert.equal(p.tracks[0].rig,null);
  for(const bad of [[],true,'fx',{vol:1},{gate:null},{gate:{thresholdDb:-97}},{gate:{attackMs:NaN}},{post:{lowpass:20001}},
    {pre:{highpass:500,lowpass:500}},{drive:Infinity},{amp:'fuzz'},{cabinet:'cab.wav'},{outputDb:13},{post:{foo:'x'}},
    {pre:{bands:[{hz:440,q:1}]}},{post:{bands:Array(9).fill({hz:80,gainDb:0,q:1})}}])assert.throws(()=>validateRig(bad),/rig/);
  for(const path of ['D:/a.wav','/a.wav','..\\a.wav','x/../a.wav','//a/b.wav','a:stream.wav','a.wav\0','a.mp3'])assert.throws(()=>validateRig({cabinet:{path}}),/相对 WAV/);
  await assert.rejects(prepareRig(full,null,AbortSignal.abort()),{name:'AbortError'});
});
test('DSP: gate attenuates, EQ changes a tone, nonlinear models differ, cabinet colors, WAV performs convolution',async t=>{
  const {process,root}=await fixture(t),tone=Float32Array.from({length:RATE},(_,i)=>.1*Math.sin(2*Math.PI*440*Math.floor(i/2)/RATE));
  const base=rms(tone);
  assert(rms(await process(tone,{gate:{thresholdDb:-6}}))<base*.01);
  assert(rms(await process(tone,{pre:{bands:[{hz:440,q:1,gainDb:-9}]}}))<base*.4);
  assert(rms(await process(tone,{post:{highpass:2000}}))<base*.1);
  assert(Math.abs(rms(await process(tone,{outputDb:-6}))-base*10**(-6/20))<1e-6);
  const levels=[];
  for(const rig of [{drive:.6},{amp:'clean'},{amp:'crunch'},{amp:'high-gain'},{cabinet:'1x12'},{cabinet:'4x12'},full]){
    const out=await process(tone,rig);assert(out.every(Number.isFinite));assert(rms(out)>.001);levels.push(rms(out).toFixed(5));
  }
  assert.equal(new Set(levels).size,levels.length);
  const impulse=new Float32Array(4000);impulse[512]=1;impulse[513]=-.5;
  const path='ir.wav',source=join(root,path);
  await fs.writeFile(source,wave([16384,0,0,-8192]));
  const wet=await process(impulse,{cabinet:{path}});
  for(const [i,value] of [[512,.5],[513,-.25],[518,-.25],[519,.125]])assert(Math.abs(wet[i]-value)<1e-5,`tap ${i}: ${wet[i]} != ${value}`);
  for(const rate of [8000,24000,44100,96000,192000]){
    const ir=new Int16Array(rate/50);ir[rate/100]=16384;
    await fs.writeFile(source,wave(ir,rate));
    const out=await process(impulse,{cabinet:{path}});
    const area=out.reduce((sum,x,i)=>i%2?sum:sum+x,0);
    assert(Math.abs(area-.5)<.001,`${rate} Hz: DC gain ${area}`);
  }
  await assert.rejects(prepareRig({cabinet:{path}}),/工作区/);
  for(const data of [Buffer.alloc(8),wave([0,0]),wave([1234]).subarray(0,45),wave(new Int16Array(RATE*2+1))]){
    await fs.writeFile(source,data);await assert.rejects(prepareRig({cabinet:{path}},root),/IR WAV/);
  }
});
test('render cache: bypass = original; chain before legacy fx; IR replacements invalidate even with same size and timestamp',async t=>{
  const {root,take}=await fixture(t);
  const dry=await take({});
  for(const rig of [null,{}]){
    const off=await take({rig});assert.equal(off.cacheHits,1);
    assert.deepEqual(await fs.readFile(off.path),await fs.readFile(dry.path));
  }
  const wet=await take({rig:full,fx:{mid:1}});
  assert.equal(wet.cacheHits,0);assert(!wet.analysis.silent);assert.equal(wet.analysis.frames,dry.analysis.frames);
  assert.equal((await take({rig:full,fx:{mid:1}})).cacheHits,1);
  const quieter=await take({rig:{...full,outputDb:-12},fx:{mid:1}});
  assert.equal(quieter.cacheHits,0);assert(Math.abs(wet.analysis.rmsDb-quieter.analysis.rmsDb-6)<.01);
  const path='custom.wav',src=join(root,path),rig={cabinet:{path}};
  async function replace(gain){await fs.writeFile(src,wave([gain,0]));await fs.utimes(src,1000000,1000000)}
  await replace(16384);const a=await take({rig});assert.equal((await take({rig})).cacheHits,1);
  await replace(8192);const b=await take({rig});assert.equal(b.cacheHits,0);assert(Math.abs(a.analysis.rmsDb-b.analysis.rmsDb-6.0206)<.01);
});
test('SF2 protects overlaps in either direction, range and drums, allows unaffected chords',()=>{
  const bend={...note,start:960,bend:[[0,-1200],[600,1200]]};
  assert(validateSF2Pitch({notes:[bend,note,note]}));
  for(const notes of [[note,{...bend,start:959}],[bend,{...note,start:1000}],[bend,bend],[note,{...note,tail_cents:1}]])assert.throws(()=>validateSF2Pitch({notes}),/重叠/);
  for(const opt of [{kind:'drums'},{preset:{bank:128}}])assert.throws(()=>validateSF2Pitch({...opt,notes:[bend]}),/鼓组/);
  for(const bad of [{tail_cents:-1201},{tail_cents:NaN},{bend:[[0,1201]]},{bend:[[12,0],[12,5]]},{bend:[[0,15]],tail_cents:5}])assert.throws(()=>validateSF2Pitch({notes:[{...note,...bad}]}),/SF2/);
});
test('real FluidSynth: ±1200 cents, interpolation, reset at adjacent note, tail, percussion refusal',{skip:!(await probeSF2(sf)).available},async t=>{
  const {take,root}=await fixture(t),preset={bank:0,program:80},inst={...builtin,id:'sf2-test',engine:'sf2',path:sf,preset};
  const notes=[{...note,bend:[[0,-1200],[336,-1200],[624,1200],[960,1200]]},{...note,start:960},{...note,start:1920,duration:1920,tail_cents:-1200}];
  const output=await take({notes},inst),bytes=await fs.readFile(output.path),offset=bytes.indexOf('data')+8;
  assert.equal(output.analysis.frames,RATE*4);
  function hz(start,length=.16){
    let last=0,crossings=0;
    for(let i=Math.round(start*RATE);i<Math.round((start+length)*RATE);i++){
      const x=bytes.readFloatLE(offset+8*i);if(last<0&&x>=0)crossings++;last=x;
    }
    return crossings/length;
  }
  const measured=[hz(.12),hz(.75),hz(1.3),hz(3.15),hz(3.85,.1)];
  console.log('SF2 measured Hz (down, up, reset, held, tail)',measured);
  for(const [i,expected] of [220,880,440,440,253].entries())assert(Math.abs(measured[i]-expected)<20,`expected ~${expected}, measured ${measured[i]}`);
  await assert.rejects(take({notes:[notes[0],note]},inst),/重叠/);
  const args={source:inst,preset,duration:1,out:join(root,'invalid.wav')};
  await assert.rejects(renderSF2({...args,notes:[[0,69,100,.5,[[0,50]]],[.1,62,100,.3]]}),/重叠/);
  await assert.rejects(renderSF2({...args,preset:{bank:128,program:0},notes:[[0,36,100,.5,[[0,50]]]]}),/鼓组/);
});
