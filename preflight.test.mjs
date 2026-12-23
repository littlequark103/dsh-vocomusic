import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {preflight} from './preflight.js'
import {sfizzAvailable} from './sound/sfizz.js'

const builtin={id:'builtin',available:true,engine:'builtin',kinds:['keys','bass','drums','vocal']}
const catalog={ffmpeg:true,a2:true,voices:[{id:'qixuan-2.7.0',available:true}],instruments:[builtin]}
const note=(key=60,start=0,extra={})=>({start,key,velocity:80,duration:240,...extra})
const track=(id,opts={})=>({id,name:'轨道 '+id,kind:'keys',notes:[note()],...opts})
const project=(...tracks)=>({bpm:120,bars:1,beats:4,tracks})
const check=(p,opts={})=>preflight(p,{catalog,...opts})
const codes=(r,id)=>r.errors.filter(e=>e.track===id).map(e=>e.code)

test('默认检查全轨并收齐错误，不改动音符、原次序、力度或工程',async()=>{
  const source={...builtin,id:'agml',engine:'ample',disabled:true,kinds:['guitar'],range:[40,76]}
  const p=project(track('solo',{solo:true}),track('muted',{mute:true,instrument:'missing'}),
    track('wrong',{instrument:'agml',notes:[note(77,240),note(48,0,{tail_cents:60})],tuningCents:10}),
    track('preset',{preset:{bank:0,program:1}}),track('fx',{rig:{drive:2}}),
    track('high',{transpose:12,notes:[note(122)],performance:{attack:'soft'}}))
  const original=structuredClone(p)
  const r=await check(p,{tracks:['solo'],catalog:{...catalog,instruments:[builtin,source]}})
  assert.equal(r.checked,6);assert.equal(r.ok,false)
  assert.deepEqual(codes(r,'muted'),['source'])
  assert.deepEqual(codes(r,'wrong').sort(),['bend','kind','performance','range','source'])
  assert.deepEqual(codes(r,'fx'),['rig']);assert.deepEqual(codes(r,'preset'),['preset'])
  assert.match(r.errors.find(e=>e.track==='high').message,/移调后实响 MIDI 134/)
  assert.deepEqual(p,original)
})

test('只检渲染选择：显式列表覆盖静音独奏，仍遵循音频角色、混音模式和关闭人声',async()=>{
  const p=project(track('s',{solo:true}),track('m',{mute:true,instrument:'missing'}),
    track('v',{kind:'vocal'}),track('a',{kind:'audio',role:'vocal',notes:[]}))
  const selected=opts=>check(p,{selectedOnly:true,...opts})
  assert.equal((await selected()).checked,1);assert.equal((await selected()).ok,true)
  assert.deepEqual(codes(await selected({tracks:['m','v','a'],vocalMode:'off'}),'m'),['source'])
  assert.equal((await selected({tracks:['m','v','a'],mode:'vocals'})).checked,2)
  assert.equal((await selected({tracks:['s','v','a'],mode:'accompaniment'})).checked,1)
  for(const options of [{tracks:['invalid']},{mode:'bad'},{mode:'vocal'}]){
    const r=await selected(options);assert.equal(r.checked,0);assert.deepEqual(codes(r,undefined),['selection'])
  }
})

test('A2 复用未量化速度图，检查声库、单字、连音、句长与手绘曲线',async()=>{
  const v=(id,notes,opts={})=>track(id,{kind:'vocal',notes,...opts})
  const n=(start,lyric,more)=>note(60,start,{lyric,...more})
  const p={...project(v('ok',[n(240,'-'),n(0,'女',{pinyin:'Nü'})],{voice:'qixuan'}),
    v('bad',[n(0,'-'),n(200,'你好',{consonant:240,bend:[[0,0],[0,10]]}),n(500,'你',{duration:40,pinyin:'ni3'})],{voice:'beike',role:'alien'}),
    v('long',Array.from({length:4},(_,i)=>n(960+i*2400,'啊',{duration:2400})))),
    bars:7,tempo:[{tick:960,bpm:30}]}
  const before=structuredClone(p)
  const r=await check(p,{vocalMode:'a2'})
  assert.deepEqual(codes(r,'ok'),[]);assert.deepEqual(codes(r,'long'),['a2-line'])
  for(const code of ['voice','role','overlap','a2-curve','lyric','slur','pinyin','consonant','a2-length'])assert.ok(codes(r,'bad').includes(code),code)
  assert.deepEqual(p,before)
  assert.deepEqual(codes(await check(project(p.tracks[0]),{vocalMode:'a2',catalog:{...catalog,a2:false}}),'ok'),['a2'])
  assert.equal((await check(project(p.tracks[1]))).ok,true)
})

async function fixture(t){
  const parent=resolve(tmpdir()),prefix=join(parent,'preflight-test-'),dir=await fs.mkdtemp(prefix)
  t.after(async()=>{assert.equal(dirname(dir),parent);assert.ok(dir.startsWith(prefix));await fs.rm(dir,{recursive:true,force:true})})
  return dir
}

test('音频片段和箱体 IR 必须在受信任工作区；检查不落盘、不解码、不自动替换',async t=>{
  const root=await fixture(t),workspace=join(root,'project')
  await fs.mkdir(workspace);await fs.writeFile(join(root,'outside.wav'),'file')
  await fs.writeFile(join(workspace,'take.wav'),'metadata check only')
  const audio=(id,path)=>track(id,{kind:'audio',notes:[],clips:[{start:0,path,length:1}]})
  const p=project(audio('ok','take.wav'),audio('bad','../outside.wav'),audio('url','https://invalid/song.wav'),
    audio('gone','gone.wav'),track('ir',{rig:{cabinet:{path:'take.wav'}}}))
  const result=await check(p,{workspace})
  assert.deepEqual(codes(result,'ok'),[]);assert.deepEqual(codes(result,'ir'),['rig'])
  for(const id of ['bad','url','gone'])assert.deepEqual(codes(result,id),['clip'])
  assert.match((await check(project(p.tracks[0]))).errors[0].message,/工作区/)
  assert.deepEqual(await fs.readdir(workspace),['take.wav'])
})

// A tiny, local metadata fixture with an intentional hole between keys 60 and 62.
// No synthesizer, native host, FFmpeg, or external sample bank is required.
function bank(){
  const chunk=(tag,...parts)=>{
    const data=Buffer.concat(parts.map(p=>typeof p==='string'?Buffer.from(p):p)),header=Buffer.alloc(8)
    header.write(tag);header.writeUInt32LE(data.length,4);return Buffer.concat([header,data])
  }
  const phdr=Buffer.alloc(76),inst=Buffer.alloc(44),shdr=Buffer.alloc(92)
  phdr.write('Piano');phdr.write('EOP',38);phdr.writeUInt16LE(1,62)
  inst.write('Tone');inst.write('EOI',22);inst.writeUInt16LE(2,42)
  shdr.write('sample');shdr.writeUInt32LE(512,24);shdr.writeUInt32LE(48000,36);shdr[40]=60;shdr[44]=1;shdr.write('EOS',46)
  return chunk('RIFF','sfbk',chunk('LIST','INFO'),chunk('LIST','sdta',chunk('smpl',Buffer.alloc(1200))),
    chunk('LIST','pdta',chunk('phdr',phdr),chunk('pbag',Buffer.from([0,0,0,0,1,0,0,0])),chunk('pmod',Buffer.alloc(10)),
      chunk('pgen',Buffer.from([41,0,0,0])),chunk('inst',inst),chunk('ibag',Buffer.from([0,0,0,0,2,0,0,0,4,0,0,0])),
      chunk('imod',Buffer.alloc(10)),chunk('igen',Buffer.from([43,0,60,60,53,0,0,0,43,0,62,80,53,0,0,0])),chunk('shdr',shdr)))
}

test('SF2 读取真实预设空键；同预设复用检测但不复用逐轨结果，弯音重叠双向检测',async t=>{
  const root=await fixture(t),path=join(root,'fixture.sf2'),preset={bank:0,program:0}
  await fs.writeFile(path,bank())
  const inst={id:'sf2-test',engine:'sf2',format:'sf2',root,path,kinds:['keys','drums'],available:true,presets:[preset]}
  const opts={catalog:{...catalog,instruments:[inst]}}
  const sf=(id,notes,extra)=>track(id,{instrument:inst.id,notes,...extra})
  const slide=note(60,120,{bend:[[0,0],[240,200]]})
  const p=project(sf('ok',[note(62,360),slide]),sf('gap',[note(60),note(58,240)],{transpose:1,preset}),
    sf('after',[note(62,350),slide]),sf('before',[slide,note(62)]),sf('kit',[slide],{kind:'drums'}),
    sf('wrong',[note()],{preset:{bank:0,program:1}}),sf('tail',[note(62,239),note(60,0,{tail_cents:20})]))
  const stat=t.mock.method(fs,'stat')
  const r=await check(p,opts)
  assert.deepEqual(codes(r,'ok'),[]);assert.deepEqual(codes(r,'gap'),['unmapped'])
  assert.match(r.errors.find(e=>e.track==='gap').message,/61.*空键.*2 处.*59/)
  assert.deepEqual(codes(r,'wrong'),['preset'])
  for(const id of ['before','after','kit','tail'])assert.deepEqual(codes(r,id),['bend'])
  assert.equal(stat.mock.calls.filter(c=>c.arguments[1]?.bigint===true).length,1)
  const valid=await check(project(p.tracks[0]),opts)
  assert.ok(valid.ok);assert.ok(valid.warnings.some(w=>w.code==='audit'))
  await fs.writeFile(path,'bad bank');assert.deepEqual(codes(await check(project(p.tracks[0]),opts),'ok'),['source'])
})

test('按移调后的实际键提示距最近根键超过八度，鼓组除外；质量提示不阻止预检',async t=>{
  const root=await fixture(t),path=join(root,'fixture.sf2')
  await fs.writeFile(path,bank())
  const inst={id:'sf2-audit',format:'sf2',engine:'sf2',root,path,kinds:['keys','drums'],available:true}
  const p=project(track('near',{instrument:inst.id,transpose:12}),track('far',{instrument:inst.id,transpose:13}),
    track('drums',{instrument:inst.id,kind:'drums',notes:[note(77)]}))
  const r=await check(p,{catalog:{...catalog,instruments:[inst]}})
  assert.ok(r.ok);assert.equal(r.warningCount,3)
  assert.deepEqual(r.warnings.filter(w=>/最近已知根键/.test(w.message)).map(w=>w.track),['far'])
  assert.match(r.warnings.find(w=>w.track==='far').message,/73.*13 半音.*单力度层/)
})

test('本机 sfizz 静态核验：按完整采样区识别空键，分力度与重叠发声区分开',async t=>{
  if(!await sfizzAvailable().catch(()=>false))return t.skip('随包 sfizz 不可用')
  const root=await fixture(t),path=join(root,'fixture.sfz')
  await fs.writeFile(join(root,'sample.wav'),'metadata only')
  await fs.writeFile(path,['<region> sample=sample.wav lokey=60 hikey=72 hivel=60',
    '<region> sample=sample.wav lokey=60 hikey=72 lovel=61','<region> sample=sample.wav key=75'].join('\n'))
  const inst={id:'sfz-sfizz',engine:'sfizz',format:'sfz',available:true,kinds:['keys'],keys:[60,72,75],path,root}
  const p=project(track('inside',{instrument:inst.id,notes:[note(65)]}),track('gap',{instrument:inst.id,notes:[note(73)]}))
  const r=await check(p,{catalog:{...catalog,instruments:[inst]}})
  assert.deepEqual(codes(r,'inside'),[]);assert.deepEqual(codes(r,'gap'),['unmapped'])
  assert.equal(r.warnings.some(w=>/单力度层|重叠起音区/.test(w.message)),false)
})

test('sfizz 端点不是完整键表，切换键不移调；只拒绝通道级的重叠弯音',async()=>{
  const inst={id:'sfz-test',available:false,engine:'sfizz',keys:[60,72],switches:[24],kinds:['keys']}
  const row=(id,notes,opts)=>track(id,{instrument:inst.id,notes,...opts})
  const p=project(row('inside',[note(24),note(63)],{transpose:2}),row('collision',[note(25)],{transpose:-1}),
    row('overlap',[note(64),note(65,120,{tail_cents:-12})]),row('touch',[note(63),note(65,240,{tail_cents:12})]))
  const r=await check(p,{catalog:{...catalog,instruments:[inst]}})
  assert.deepEqual(codes(r,'inside'),['source']);assert.ok(codes(r,'collision').includes('performance'))
  assert.ok(codes(r,'overlap').includes('bend'));assert.deepEqual(codes(r,'touch'),['source'])
})

test('重复问题汇总有界、保留每一轨；取消不会变成普通预检失败',async()=>{
  const notes=Array.from({length:300},()=>note(127))
  const p=project(...Array.from({length:64},(_,i)=>track('t'+i,{instrument:'gone',transpose:1,notes,rig:{drive:2}})))
  const r=await check(p)
  assert.equal(r.checked,64);assert.ok(r.errorCount>=64*300);assert.ok(r.errors.length<=128)
  assert.equal(new Set(r.errors.map(e=>e.track)).size,64)
  await assert.rejects(check(p,{signal:AbortSignal.abort()}),{name:'AbortError'})
})
