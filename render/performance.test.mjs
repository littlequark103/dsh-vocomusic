import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {render} from './index.js';
import {ff,RATE} from './audio.js';
import {performanceTrack} from './performance.js';
import {closeSfizz,inspectSfizz} from '../sound/sfizz.js';

const chord=[69,76].map(key=>({key,start:0,duration:1440,velocity:90}));
const builtin={id:'builtin',engine:'builtin',available:true,kinds:['keys','bell','drums']};
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'eac-track-tune-'));
  t.after(async()=>{
    closeSfizz();assert.equal(dirname(root),resolve(tmpdir()));assert(root.startsWith(join(tmpdir(),'eac-track-tune-')));
    await rm(root,{recursive:true,force:true,maxRetries:5});
  });
  let id=0;
  const take=(track={},inst=builtin,opts={})=>render({bpm:120,bars:1,beats:4,tracks:[
    {id:'x',kind:'keys',instrument:inst.id,notes:chord,...track}
  ]},{catalog:{ffmpeg:true,instruments:[inst]},dir:join(root,'out'+id++),cacheDir:join(root,'cache'),bitDepth:32,...opts});
  return {root,take};
}

// Measure the two simultaneous voices independently; don't just trust a returned tuning field.
async function verifyPitch(result,cents){
  const bytes=await readFile(result.path),offset=bytes.indexOf('data')+8;
  assert(offset>8);assert.equal(result.analysis.sampleRate,RATE);assert.equal(result.analysis.channels,2);
  const tone=hz=>{
    let real=0,imag=0;
    for(let i=0;i<RATE;i++){
      const sample=bytes.readFloatLE(offset+(i+RATE/5)*8)*(.5-.5*Math.cos(2*Math.PI*i/RATE));
      const a=2*Math.PI*i*hz/RATE;
      real+=Math.cos(a)*sample;imag+=Math.sin(a)*sample;
    }
    return Math.hypot(real,imag)/RATE;
  };
  for(const {key} of chord){
    const hz=440*2**((key-69+cents/100)/12),level=tone(hz);
    assert(level>.0001,`missing ${hz} Hz`);
    assert(level>tone(hz-.5)&&level>tone(hz+.5),`peak not centered at ${hz} Hz`);
  }
}

test('performance maps velocity only, preserves original score, bends and known switches',()=>{
  const t={notes:[1,60,80,100,127].map((velocity,i)=>({key:i+60,velocity,bend:[[0,0],[90,10]]}))};
  const before=structuredClone(t);
  const map=(performance,transpose=0,inst=builtin)=>performanceTrack({...t,performance,transpose},inst.id,inst,[]).notes;
  const velocities=performance=>map(performance).map(n=>n.velocity);
  assert.deepEqual(velocities({attack:'normal',dynamics:'natural'}),[1,60,80,100,127]);
  assert.deepEqual(velocities({dynamics:'even'}),[29,67,80,93,111]);
  assert.deepEqual(velocities({dynamics:'wide'}),[1,55,80,105,127]);
  assert.deepEqual(velocities({attack:'soft'}),[1,51,68,85,108]);
  assert.deepEqual(velocities({attack:'firm'}),[1,69,92,115,127]);
  const out=map({attack:'soft',dynamics:'even'},12,{...builtin,switches:[60]});
  assert.deepEqual(out[0],before.notes[0]);assert.deepEqual(out[1],{...before.notes[1],key:73,velocity:57});
  assert.throws(()=>map({},12,{...builtin,switches:[72]}),/切换键/);
  assert.deepEqual(t,before);
});

test('invalid controls, unsupported tuning and transposed out-of-range notes are rejected',async t=>{
  const {take}=await fixture(t);
  for(const opt of [{transpose:25},{transpose:.1},{tuningCents:-100.1},{tuningCents:NaN},{performance:{attack:'x'}},{performance:{dynamics:'x'}},{performance:{slide:true}},{performance:null}])
    await assert.rejects(take(opt),/移调|调音|attack|dynamics|performance/);
  await assert.rejects(take({transpose:1,notes:[{...chord[0],key:127}]}),/移调后实响 MIDI/);
  await assert.rejects(take({transpose:-1,notes:[{...chord[0],key:40}]},{...builtin,id:'agml',range:[40,76]}),/移调后实响 MIDI/);
  await assert.rejects(take({kind:'drums',transpose:12}),/鼓组/);
  await assert.rejects(take({preset:{bank:128},tuningCents:10}),/鼓组/);
  await assert.rejects(take({kind:'audio',performance:{attack:'soft'}}),/音频片段/);
  for(const id of ['agml','pianoteq','sf2-test','a2']){
    await assert.rejects(take({tuningCents:1,...(id==='a2'?{kind:'vocal'}:{})},{...builtin,id,engine:id},{vocalMode:'a2'}),/不支持整轨调音/);
  }
});

test('SFZ explicit transposed regions reject gaps, not the keys between audition endpoints',async t=>{
  const {root}=await fixture(t),path=join(root,'range.sfz');
  await writeFile(join(root,'fixture.wav'),'static check only');
  await writeFile(path,'<region> sample=fixture.wav lokey=60 hikey=72\n<region> sample=fixture.wav key=75');
  await inspectSfizz({root,path},undefined,[{key:65},{key:75}]);
  await assert.rejects(inspectSfizz({root,path},undefined,[{key:73}]),/无映射分区/);
});

test('builtin polyphonic pitch, velocity and cache on/off/default semantics',async t=>{
  const {take}=await fixture(t),original=structuredClone(chord);
  const baseline=await take();await verifyPitch(baseline,0);
  assert.equal((await take({transpose:0,tuningCents:0,performance:{dynamics:'natural'}})).cacheHits,1);
  const tuned=await take({tuningCents:-20});assert.equal(tuned.cacheHits,0);await verifyPitch(tuned,-20);
  const shifted=await take({transpose:12,tuningCents:-20});assert.equal(shifted.cacheHits,0);await verifyPitch(shifted,1180);
  const soft={performance:{attack:'soft'}};
  const softer=await take(soft);assert.equal(softer.cacheHits,0);assert(softer.analysis.rmsDb<baseline.analysis.rmsDb);
  assert(softer.notices.some(item=>item.notice.includes('仅映射音符力度')));
  assert.equal((await take(soft)).cacheHits,1);
  assert.equal((await take({performance:{attack:'soft',dynamics:'wide'}})).cacheHits,0);
  assert.deepEqual(chord,original);
});

test('real sfizz + compatibility SFZ: fractional tuning on simultaneous voices, reset, bend guard',{
  skip:process.env.EAC_SFIZZ_TEST!=='1',timeout:120000
},async t=>{
  const {root,take}=await fixture(t),path=join(root,'tune.sfz');
  await ff(['-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=4','-c:a','pcm_s16le',join(root,'tone.wav')]);
  await writeFile(path,'<region> sample=tone.wav lokey=60 hikey=84 pitch_keycenter=69',{flag:'wx'});
  for(const engine of ['sfizz','sfz']){
    const inst={...builtin,id:'sfz-tone',engine,root,path};
    await assert.rejects(take({transpose:9},inst),/无映射分区|实响键/);
    const result=await take({tuningCents:-20},inst);assert.equal(result.cacheHits,0);await verifyPitch(result,-20);
    assert.equal((await take({tuningCents:-20},inst)).cacheHits,1);
    await verifyPitch(await take({tuningCents:25.5,transpose:1},inst),125.5);
    await verifyPitch(await take({},inst),0);
  }
  const bent={tuningCents:-20,notes:[{...chord[0],bend:[[0,10],[1440,10]]},chord[1]]};
  await assert.rejects(take(bent,{...builtin,id:'sfz-tone',engine:'sfizz',root,path}),/弯音为通道级/);
});
