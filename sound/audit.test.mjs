import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile,stat} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {auditSource} from './audit.js'

const here=dirname(fileURLToPath(import.meta.url))
async function fixture(t,format='sfz') {
  const root=await mkdtemp(join(here,'audit-test-'))
  t.after(async()=>{assert.equal(dirname(root),here);assert.ok(root.startsWith(join(here,'audit-test-')));await rm(root,{recursive:true,force:true})})
  return {id:'test',path:join(root,'instrument.'+format),root,format}
}
const u16=(...values)=>{const b=Buffer.alloc(values.length*2);values.forEach((n,i)=>b.writeUInt16LE(n,i*2));return b}
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
function chunk(id,...body){const data=Buffer.concat(body);return Buffer.concat([Buffer.from(id),u32(data.length),data,Buffer.alloc(data.length%2)])}
function tone(gain=10000) {
  const b=Buffer.alloc(16000)
  for(let i=800;i<4800;i++)b.writeInt16LE(Math.round(Math.sin(i*Math.PI/10)*gain*(4800-i)/4000),i*2)
  return b
}
const wave=gain=>chunk('RIFF',Buffer.from('WAVE'),chunk('fmt ',u16(1,1),u32(8000),u32(16000),u16(2,16)),chunk('data',tone(gain)))
function font(sampleEnd=8000) {
  const name=s=>Buffer.from(s.padEnd(20,'\0'))
  const phdr=chunk('phdr',name('Probe'),u16(7,2,0),Buffer.alloc(12),name('EOP'),u16(0,0,1),Buffer.alloc(12))
  const pbag=chunk('pbag',u16(0,0,2,0)),pgen=chunk('pgen',u16(43,60+62*256,41,0,0,0))
  const inst=chunk('inst',name('Probe'),u16(0),name('EOI'),u16(2))
  const ibag=chunk('ibag',u16(0,0,1,0,3,0)),igen=chunk('igen',u16(58,62,43,61+64*256,53,0,0,0))
  const shdr=chunk('shdr',name('Tone'),u32(0),u32(sampleEnd),u32(1000),u32(2000),u32(8000),u16(60,0,1),name('EOS'),Buffer.alloc(26))
  return chunk('RIFF',Buffer.from('sfbk'),chunk('LIST',Buffer.from('INFO')),chunk('LIST',Buffer.from('sdta'),chunk('smpl',tone())),
    chunk('LIST',Buffer.from('pdta'),phdr,pbag,chunk('pmod',Buffer.alloc(10)),pgen,inst,ibag,chunk('imod',Buffer.alloc(10)),igen,shdr))
}

test('SF2 intersects instrument/preset gates and uses global root override; never substitutes another preset',async t=>{
  const inst=await fixture(t,'sf2'),preset={bank:2,program:7}
  await writeFile(inst.path,font())
  const a=await auditSource(inst,{preset,deep:true,keys:[61]})
  assert.equal(a.status,'ok');assert.equal(a.preset.name,'Probe');assert.deepEqual(a.mappedRanges,[[61,62]])
  assert.deepEqual(a.rootKeys,[62]);assert.equal(a.maxTranspose,1);assert.equal(a.measurements.keys[0].onsetMs,100)
  assert.equal((await auditSource(inst,{preset:{bank:0,program:0}})).status,'invalid')
  await writeFile(inst.path,font(8001));assert.equal((await auditSource(inst,{preset})).status,'invalid')
  await writeFile(inst.path,font().subarray(0,64));assert.equal((await auditSource(inst)).status,'invalid')
})

test('SFZ resolves inheritance, gaps, release triggers, layers, aliases, RR and include/sample cache invalidation',async t=>{
  const inst=await fixture(t),a=join(inst.root,'a 1.wav'),b=join(inst.root,'b.wav'),inc=join(inst.root,'map.inc')
  await writeFile(a,wave());await writeFile(b,wave(700))
  await writeFile(inst.path,'<global> ampeg_release=0.2\n<group> lokey=c4 hikey=c#4 pitch_keycenter=60\n#include "map.inc"\n<group> key=64\n<region> sample=b.wav\n<region> key=67 trigger=release sample=a 1.wav')
  const map='<region> lovel=1 hivel=90 sample=b.wav\n<region> lovel=91 seq_length=2 seq_position=1 sample="a 1.wav"\n<region> lovel=91 seq_length=2 seq_position=2 sample=b.wav'
  await writeFile(inc,map)
  const opts={deep:true,keys:[60,64]}
  const s=await auditSource(inst,opts)
  assert.equal(s.status,'ok');assert.equal(s.sampleCount,2);assert.equal(s.regions,5);assert.equal(s.releaseRegions,1)
  assert.equal(s.velocityLayers,2);assert.equal(s.roundRobin,2);assert.equal(s.maxLayers,1)
  assert.deepEqual(s.aliases,[[60,61]]);assert.deepEqual(s.mappedRanges,[[60,61],[64,64]])
  assert.equal(s.measurements.keys[0].declaredReleaseMs,200);assert.ok(s.measurements.keys[0].tailMs>400)
  assert.equal(s.measurements.anomalies.length,1);assert.equal(s.cached,false)
  s.aliases.length=0
  const hit=await auditSource(inst,opts);assert.equal(hit.cached,true);assert.equal(hit.aliases.length,1)
  await writeFile(b,wave(10000));const fresh=await auditSource(inst,opts)
  assert.equal(fresh.cached,false);assert.equal(fresh.measurements.anomalies.length,0)
  await writeFile(inc,map+'\n<region> sample=b.wav');assert.equal((await auditSource(inst,opts)).maxLayers,2)
  assert.equal((await auditSource(inst)).measurements,undefined)
  await writeFile(inst.path,'<region> key=64 sample=b.wav')
  assert.equal(dirname(inc),inst.root);await rm(inc)
  assert.deepEqual((await auditSource(inst)).range,[64,64])
})

test('SFZ random choices are not additive; names alone never imply round robin',async t=>{
  const inst=await fixture(t)
  for(const n of [1,2])await writeFile(join(inst.root,`rr${n}.wav`),wave())
  await writeFile(inst.path,'<group> key=60 <region> hirand=0.5 sample=rr1.wav <region> lorand=0.5 sample=rr2.wav')
  const rr=await auditSource(inst);assert.equal(rr.roundRobin,2);assert.equal(rr.maxLayers,1)
  await writeFile(inst.path,'<group> key=60 <region> sample=rr1.wav <region> sample=rr2.wav')
  const layered=await auditSource(inst);assert.equal(layered.roundRobin,0);assert.equal(layered.maxLayers,2)
})

test('untrusted references, recursion, missing media and unsupported engines are explicit; abort propagates',async t=>{
  const inst=await fixture(t)
  for(const text of ['#include "instrument.sfz"','<region> sample=../outside.wav','<region> sample=//remote/x.wav','<region> sample=missing.wav','<region> key=128 sample=x.wav']){
    await writeFile(inst.path,text);const bad=await auditSource(inst);assert.equal(bad.status,'invalid');assert.equal(bad.mappingComplete,false)
  }
  assert.equal((await auditSource({id:'v',format:'vst3'})).status,'unsupported')
  await assert.rejects(auditSource(inst,{signal:AbortSignal.abort()}),{name:'AbortError'})
})

const local=async path=>!!(await stat(path).catch(()=>null))?.isFile()
const samples=join(here,'../../../VocoMusic/采样')
const sc=join(samples,'soundfonts/Roland_SC-88.sf2'),jing=join(samples,'音源/戏曲音源整理/JingPerc/JingPerc.sfz')
test('local SC-88 actual PCM and JingPerc WAV map',{skip:!(await local(sc)&&await local(jing))},async()=>{
  const a=await auditSource({id:'sc',path:sc},{preset:{bank:0,program:0},deep:true,keys:[60]})
  assert.equal(a.status,'ok');assert.equal(a.preset.name,'Grand Piano');assert.ok(a.measurements.keys[0].rmsDb<0)
  const b=await auditSource({id:'jing',path:jing},{deep:true,keys:[36,42]})
  assert.equal(b.status,'ok');assert.deepEqual(b.range,[36,47]);assert.equal(b.measurements.keys.length,2)
  assert.ok(b.roundRobin>1);assert.ok(b.velocityLayers>1);assert.equal(b.maxLayers,1)
})
