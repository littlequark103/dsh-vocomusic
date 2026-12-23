// node --test render/catalog.test.mjs; set EAC_LOCAL_INSTRUMENT_TEST=1 for private banks.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {audition,render} from './index.js';
import {catalog as inventory} from '../sound/catalog.js';
import {prepareSource} from './instruments.js';

const home=dirname(fileURLToPath(import.meta.url));
const local=process.env.EAC_LOCAL_INSTRUMENT_TEST==='1';
async function fixture(t){
  const root=await fs.mkdtemp(join(home,'.instrument-test-'));
  t.after(async()=>{assert.equal(dirname(root),home);assert(root.startsWith(join(home,'.instrument-test-')));await fs.rm(root,{recursive:true,force:true})});
  return {root,options:(name,catalog,opts={})=>({workspace:root,dir:join(root,name),cacheDir:join(root,'cache'),catalog,...opts})};
}
test('preview resolves trusted catalog id only; disabled, voice, unknown, canceled and stale choices are refused',async t=>{
  const {options}=await fixture(t);
  const catalog={ffmpeg:true,a2:true,voices:[{id:'beike-0.6.0',available:false,disabled:true}],instruments:[
    {id:'builtin',engine:'builtin',name:'导音',available:true,kinds:['keys','drums']},
    {id:'dummy',available:true,engine:'discovery',kinds:['keys']},{id:'off',disabled:true,available:true,kinds:['keys']}]};
  const preview=await audition({id:'builtin',path:'ignored',engine:'sfz'},options('built',catalog));
  assert.equal(preview.tracks[0].engine,'builtin');assert(!preview.analysis.silent);assert.equal(preview.cacheHits,0);
  const cached=await audition('builtin',options('built-repeat',catalog));assert.equal(cached.cacheHits,1);
  await assert.rejects(audition('off',options('off',catalog)),/不可用/);
  await assert.rejects(audition('dummy',options('discover',catalog)),/未适配/);
  await assert.rejects(audition('builtin',options('old',catalog,{preset:{bank:0,program:0}})),/清空旧预设/);
  await assert.rejects(audition('builtin',options('voice',catalog,{kind:'vocal'})),/乐器轨/);
  await assert.rejects(audition('builtin',options('cancel',catalog,{signal:AbortSignal.abort()})),{name:'AbortError'});
  await assert.rejects(render({beats:4,bars:1,bpm:110,tracks:[{id:'x',kind:'vocal',voice:'beike',notes:[{}]}]},options('disabled',catalog,{vocalMode:'a2'})),/未启用/);
});
test('bank/program and on-disk metadata affect cache identity; an out-of-root file is rejected',async t=>{
  const {root}=await fixture(t),path=join(root,'dummy.sf2');await fs.writeFile(path,'test');
  const source={id:'sf2-test',engine:'sf2',root,path,presets:[{bank:0,program:0},{bank:0,program:1}]};
  const before=await prepareSource(source,{}),other=await prepareSource(source,{preset:source.presets[1]});
  assert.notDeepEqual(before,other);assert.deepEqual(before,await prepareSource(source,{preset:source.presets[0]}));
  await fs.appendFile(path,'x');assert.notDeepEqual(before,await prepareSource(source,{}));
  const child=join(root,'nested');await fs.mkdir(child);
  await assert.rejects(prepareSource({...source,root:child},{}),/配置目录/);
  await assert.rejects(prepareSource(source,{preset:{bank:1,program:1}}),/没有指定预设/);
  await assert.rejects(prepareSource(source,{preset:{bank:0,program:1.2}}),/整数/);
});
test('optional local piano, Ample and SF2 adapters: actual notes, cache, alternate banks', {skip:!local},async t=>{
  const {root,options}=await fixture(t);
  const catalog=await inventory(join(home,'../../..'));
  const audio=[];
  for(const id of ['pianoteq','pianoteq-b','pianoteq-w2','agml','abpl']){
    const result=await audition(id,options(id,catalog));
    assert(!result.analysis.silent);assert.equal(result.cacheHits,0);assert.equal(result.tracks[0].engine,id);
    const row=catalog.instruments.find(i=>i.id===id);assert.equal(result.tracks[0].preset,row.preset);
    console.log(id,result.analysis.peakDb);audio.push(result.analysis.rmsDb);
  }
  assert.equal(new Set(audio.slice(0,3)).size,3);
  const bank=catalog.instruments.find(i=>i.engine==='sf2'&&/SC[-_]88/i.test(i.name));assert(bank?.available);
  for(const [i,[b,program]] of [[0,0],[0,1],[128,0],[0,0]].entries()){
    const preset={bank:b,program},result=await audition(bank,options('sf2-'+i,catalog,{preset}));
    assert(!result.analysis.silent);assert.equal(result.cacheHits,i===3?1:0);assert.deepEqual(result.tracks[0].preset,preset);
    console.log(bank.name,b,program,result.analysis.peakDb,result.cacheHits);
  }
  for(const re of [/MuldjordKit/i,/JingPerc/i]){
    const inst=catalog.instruments.find(i=>i.engine==='sf2'&&re.test(i.name));assert(inst?.available);
    const result=await audition(inst,options(inst.id,catalog));assert(!result.analysis.silent);
    console.log(inst.name,result.tracks[0].preset,result.analysis.peakDb);
  }
});

test('optional local SFZ: actual kits, dry guitars, strings, winds, bends and sample invalidation',{skip:!local},async t=>{
  const {root,options}=await fixture(t),catalog=await inventory(root);
  for(const re of [/Salamander Drumkit/,/green_twang$/i,/black_twang$/i,/1st-violin-SEC-sustain$/i,/Hohner_实响/,/Button Accordion HN tuned$/i]){
    const inst=catalog.instruments.find(i=>i.format==='sfz'&&re.test(i.name));assert(inst?.available,`unavailable: ${re}`);
    const result=await audition(inst,options(inst.id,catalog));
    assert(!result.analysis.silent);assert(result.notices.some(n=>n.license===inst.license));
    console.log(inst.name,result.analysis.peakDb);
  }
  const sample=await audition('builtin',options('sample',catalog));
  const path=join(root,'tone.sfz');
  await fs.writeFile(path,'<region> sample=sample/mix.wav pitch_keycenter=60 lokey=48 hikey=72',{flag:'wx'});
  const {probeSFZ}=await import('../sound/sfz.js');
  const source={...await probeSFZ(path,{root}),root,path,id:'sfz-test',name:'Sample fixture',kinds:['keys']};
  assert(source.available,source.notice);
  const testCatalog={...catalog,instruments:[source]};
  const p={beats:4,bars:1,bpm:120,tempo:[{tick:480,bpm:90}],tracks:[{id:'a',kind:'keys',instrument:source.id,notes:[
    {start:240,duration:720,velocity:100,key:60,bend:[[0,0],[720,200]]},
    {start:1152,duration:560,velocity:95,key:64,tail_cents:-50}
  ]}]};
  const first=await render(p,options('test-bend',testCatalog));assert(!first.analysis.silent);
  const second=await render(p,options('test-bend-again',testCatalog));assert.equal(second.cacheHits,1);
  await fs.utimes(sample.path,new Date(),new Date(Date.now()-10000));
  const updated=await render(p,options('changed-sample',testCatalog));assert.equal(updated.cacheHits,0);
});
