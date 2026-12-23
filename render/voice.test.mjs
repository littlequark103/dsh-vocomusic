import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {external,vocalInfo} from './instruments.js';

const real={skip:process.env.EAC_A2_TEST!=='1',timeout:300000};
const note={id:'n',lyric:'你',key:65,start:0,duration:480,velocity:96};
const manual=[{symbol:'zh/n',ticks:40},{symbol:'zh/i',ticks:440}];

async function fixture(t){
  const parent=resolve(tmpdir()),prefix=join(parent,'eac-test-voice-'),root=await mkdtemp(prefix);
  t.after(async()=>{
    assert.equal(dirname(root),parent);assert(root.startsWith(prefix));
    await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  return async(notes,voice='qixuan',tempo=[])=>{
    const tmp=await mkdtemp(join(root,'take-')),notices=[];
    const p={bpm:120,bars:8,beats:4,tempo};
    const file=await external(p,{id:'v',kind:'vocal',voice,role:'natural',notes},'a2',null,{tmp,notices,cache:root});
    const wav=await readFile(file),offset=wav.indexOf('data')+8;
    assert(offset>8);assert.equal(wav.readUInt32LE(24),48000);assert.equal(wav.readUInt16LE(34),24);
    const samples=Float32Array.from({length:(wav.length-offset)/3},(_,i)=>wav.readIntLE(offset+i*3,3)/8388608);
    return {samples,...notices[0]};
  };
}

test('vocalInfo refuses oversized and cancelled requests before worker startup',async()=>{
  await assert.rejects(vocalInfo({notes:Array(5001)}),/5000/);
  await assert.rejects(vocalInfo({notes:[]},AbortSignal.abort()),{name:'AbortError'});
});

test('A2 offline suggestions: large response, contextual pinyin, manual override, both banks',real,async()=>{
  for(const voice of ['qixuan','beike']){
    const notes=Array.from({length:5000},(_,i)=>({...note,id:`n${i}`,start:i*960}));
    notes[0]={...notes[0],phonemes:[{symbol:'SP',ticks:480}],consonant:60};
    notes[1].lyric='银';notes[2].lyric='行';notes[2].start=1440;
    notes[3].lyric='-';notes[3].start=1920;
    notes[4].pinyin='lü';notes[5].pinyin='aaaaaa';
    const track={voice,notes},before=structuredClone(track);
    const info=await vocalInfo(track);
    assert.deepEqual(track,before);assert.equal(info.supportsVariance,voice==='qixuan');
    for(const key of ['zh/i0','zh/n','SP','AP'])assert(info.symbols.includes(key));
    assert.equal(info.notes.length,5000);assert.equal(info.notes.at(-1).id,'n4999');
    assert.deepEqual(info.notes[0].phonemes,[{symbol:'zh/n',ticks:60},{symbol:'zh/i',ticks:420}]);
    assert.equal(info.notes[2].pinyin,'hang');assert.deepEqual(info.notes[3].phonemes,[]);
    assert.equal(info.notes[4].pinyin,'lv');assert(info.notes[5].error);
  }
});

test('A2 rejects bad timing, illegal symbols, invalid curves, unsupported variance',real,async t=>{
  const take=await fixture(t);
  await assert.rejects(take([{...note,phonemes:manual.slice(0,1)}]),/音素时长/);
  await assert.rejects(take([{...note,phonemes:[{symbol:'zh/fake',ticks:480}]}]),/不支持音素/);
  await assert.rejects(take([{...note,vocalCurves:{velocity:[[0,3]]}}]),/velocity/);
  await assert.rejects(take([{...note,vocalCurves:{voicing:[[0,1]]}}],'beike'),/贝壳不支持/);
});

test('real Beike: manual phonemes, velocity, gender, and intra-note gain',real,async t=>{
  const take=await fixture(t);
  const result=await take([{...note,phonemes:manual,vocalCurves:{gender:[[0,-.8],[480,.7]],
    velocity:[[0,1.5],[480,.7]],gain:[[0,-24],[220,-24],[240,0]]}}],'beike');
  assert.equal(result.voice,'beike-0.6.0');assert.equal(result.misses,1);
  const energy=(a,b)=>result.samples.subarray(a,b).reduce((s,v)=>s+v*v,0);
  assert(energy(12000,20000)>energy(3000,11000)*5);
});

test('real A2: edited acoustic inputs, gain, phone order and durations, slur, tempo and phrase cache',real,async t=>{
  const take=await fixture(t);
  const variants=[{},
    {vocalCurves:{gain:[[0,-18],[480,-18]]}},
    {phonemes:[{symbol:'zh/a',ticks:330},{symbol:'zh/n',ticks:150}]},
    {vocalCurves:{velocity:[[0,.55],[480,2]]}},
    {vocalCurves:{gender:[[0,-1],[480,1]]}},
    {vocalCurves:{breathiness:[[0,20],[480,12]]}},
    {vocalCurves:{voicing:[[0,-20],[480,-10]]}},
    {phonemes:[{symbol:'AP',ticks:120},{symbol:'zh/n',ticks:48},{symbol:'zh/i',ticks:252},{symbol:'SP',ticks:60}]},
    {phonemes:[{symbol:'zh/n',ticks:240},{symbol:'zh/i',ticks:240}]}
  ];
  const notes=variants.map((edit,i)=>({...note,id:`v${i}`,start:i*960,...edit}));
  notes.push({...note,start:8640,id:'head',phonemes:manual,pinyin:'aaaaaa'},
    {...note,start:9120,id:'tie',lyric:'-',key:67,vocalCurves:{gain:[[0,0],[480,-15]]}});
  const tempo=[{tick:8840,bpm:90},{tick:9380,bpm:140}];
  const first=await take(notes,'qixuan',tempo);
  assert.equal(first.misses,10);assert.equal(first.variants,false);
  const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
  const parts=variants.map((_,i)=>first.samples.subarray(48000*i,48000*i+24000));
  const diff=parts.map(x=>rms(x.map((v,i)=>v-parts[0][i])));
  const gain=20*Math.log10(rms(parts[1])/rms(parts[0]));
  t.diagnostic(`gain ${gain.toFixed(2)} dB; RMS deltas ${diff.map(x=>x.toFixed(5))}`);
  assert(Math.abs(gain+18)<2);assert(diff.slice(1).every(x=>x>.001));
  assert(rms(first.samples.subarray(468000,478000))>.001);
  const cached=await take(notes,'qixuan',tempo);
  assert.equal(cached.hits,10);assert.deepEqual(first.samples,cached.samples);
  const original=await take([note],'qixuan',tempo);
  assert.equal(original.hits,1);assert.deepEqual(original.samples.subarray(0,24000),parts[0]);
  const edited=await take([{...note,vocalCurves:{gain:[[0,-12]]}},notes[1]],'qixuan',tempo);
  assert.equal(edited.hits,1);assert.equal(edited.misses,1);
  assert(rms(edited.samples.subarray(0,24000))<rms(parts[0])*.35);
});
