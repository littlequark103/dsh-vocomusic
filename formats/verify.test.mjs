import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,basename} from 'node:path';
import {project,track,svip} from './codec.js';
import {exportScore,importScore} from './index.js';
import {verifyExport,exportCapabilities} from './verify.js';

async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),'voco-verify-'));
  t.after(async()=>{
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));assert.match(basename(dir),/^voco-verify-\w{6}$/);
    await rm(dir,{recursive:true});
  });
  const p=project('核验'),v=track('合唱','vocal');p.tracks.push(v);p.revision=9;
  p.tempo=[{tick:240,bpm:93.627}];p.markers=[{tick:0,name:'首句'}];
  v.notes=[{id:'a',start:0,duration:240,key:60,velocity:74,lyric:'落',pinyin:'luo',consonant:24,bend:[[0,-21],[240,3]]},
    {id:'b',start:240,duration:240,key:60,velocity:96,lyric:'-',tail_cents:-60}];
  return {p,dir};
}

test('SVIP3 自动反读；速度取整、力度不可映射与外部回录边界',async t=>{
  const {p,dir}=await setup(t),backingPath=join(dir,'关联.wav');
  p.tracks[0].notes[0].vocalCurves={velocity:[[0,1],[230,1.1]]};
  await writeFile(backingPath,'关联测试，不解码');
  const {verification:v,path,warnings}=await exportScore(p,{dir,format:'svip3',backingPath});
  assert.equal(v.ok,true,JSON.stringify(v));assert.equal(v.tempoRounded,1);assert.equal(v.notes,2);
  assert.equal(v.velocityUnmapped,1);assert.equal(v.backingMatched,true);assert.ok(v.pitchPoints>2);
  assert.equal(v.voiceUnmapped,1);assert.equal(v.pitchNotes,2);assert.match(v.limitations.join(),/发音速度/);
  assert.equal(v.vocalSynthesized,false);assert.match(warnings.join(),/力度未映射/);
  const q=await importScore(path);
  assert.equal((await exportScore(q,{dir,name:'另存',format:'svip3'})).verification.ok,true);
  const copy=structuredClone(p);copy.tracks[0].xs={singer:'other'};
  Object.assign(copy.tracks[0].notes[0],{pinyin:'la',bend:[[0,22]],key:62});
  copy.tempo[0].tick++;copy.markers[0].name='改';
  const wrong=await verifyExport(copy,path,'');
  assert.equal(wrong.ok,false);for(const field of ['歌手','曲线','key','pinyin','速度','标记','伴奏'])assert.ok(wrong.errors.join().includes(field));
});

test('副本路径不一致明确报告，不依赖内嵌伴奏是否存在，损坏工程不通过',async t=>{
  const {p,dir}=await setup(t),dest=join(dir,'副本.svip3'),missing='D:/不读取/不存在.wav';
  await writeFile(dest,svip(p,'D:/原稿.svip3',missing));
  const report=await verifyExport(p,dest);
  assert.equal(report.ok,true);assert.equal(report.backingLinked,true);
  assert.equal(report.backingMatched,null);assert.equal(report.projectPathMatched,false);
  assert.equal((await verifyExport(p,dest,missing)).backingMatched,true);
  assert.equal((await verifyExport(p,dest,'D:/错误.wav')).ok,false);
  const bad=join(dir,'破损.svip3');await writeFile(bad,Buffer.of(18,32));
  assert.equal((await verifyExport(p,bad)).ok,false);
});

test('SVIP3 末点按源值回读；零值覆盖即使点数相同也会失败',async t=>{
  const {p,dir}=await setup(t),n=p.tracks[0].notes[0];
  n.bend=[[0,-9],[120,0],[239,-18]];
  const out=await exportScore(p,{dir,format:'svip3'});
  assert.ok(out.verification.ok);
  const raw=(await importScore(out.path)).tracks[0].notes[0].xs.pitch;
  assert.deepEqual(raw.at(-1),[239,Math.fround(60.5-.18)]);
  const bytes=await readFile(out.path),needle=Buffer.alloc(4);
  needle.writeFloatLE(60.5-.18);
  const i=bytes.indexOf(needle);assert.ok(i>0);assert.equal(i,bytes.lastIndexOf(needle));
  bytes.writeFloatLE(60.5,i);
  const damaged=join(dir,'错尾.svip3');await writeFile(damaged,bytes);
  const bad=await verifyExport(p,damaged,'');
  assert.equal(bad.ok,false);assert.equal(bad.pitchPoints,out.verification.pitchPoints);
  assert.deepEqual(bad.firstPitchMismatch.expected,raw.at(-1));
  assert.deepEqual(bad.firstPitchMismatch.actual,[239,60.5]);
  assert.match(bad.errors.join(),/音高曲线/);
});

test('一 tick、显式右端、尾音叠加、冲突末点与保留的断点哨兵',async t=>{
  const {p,dir}=await setup(t),[a,b]=p.tracks[0].notes;
  Object.assign(a,{duration:1,bend:[[0,-23]]});
  Object.assign(b,{bend:[[0,37],[239,-18]],tail_cents:350});
  const out=await exportScore(p,{dir,format:'svip3'});
  assert.ok(out.verification.ok,JSON.stringify(out.verification));
  assert.equal(out.verification.explicitTailOverlaps,1);assert.match(out.warnings.join(),/tail_cents/);
  assert.equal(exportCapabilities(p).losses.explicitTailOverlaps,1);
  const [x,y]=(await importScore(out.path)).tracks[0].notes;
  assert.deepEqual(x.xs.pitch,[[0,Math.fround(60.27)]]);
  assert.deepEqual(y.xs.pitch.at(-1),[239,Math.fround(63.82)]);
  a.bend=[[1,12]];
  assert.ok((await exportScore(p,{dir,format:'svip3',name:'端点'})).verification.ok);
  b.bend.push([240,0]);
  assert.match(exportCapabilities(p).blockers.join(),/相异末点/);
  await assert.rejects(exportScore(p,{dir,format:'svip3',name:'冲突'}),/同一 tick/);
  Object.assign(a,{key:0,bend:[[0,-150]]});
  await assert.rejects(exportScore(p,{dir,format:'svip3',name:'哨兵'}),/音高值/);
});

test('非边界实测点仅投影源值，不补音符首尾零值',async t=>{
  const {p,dir}=await setup(t),[a,b]=p.tracks[0].notes;
  a.bend=[[10,6],[229,-11]];
  b.tail_cents=0;b.bend=[[13,-23],[234,16]];
  const out=await exportScore(p,{dir,format:'svip3'});
  assert.ok(out.verification.ok);assert.equal(out.verification.pitchPoints,4);
  const q=await importScore(out.path);
  for(const [i,n] of q.tracks[0].notes.entries()){
    const source=p.tracks[0].notes[i];
    assert.deepEqual(n.xs.pitch.filter(([,y])=>y!==-1),source.bend.map(([t,c])=>[t,Math.fround(source.key+.5+c/100)]));
  }
});

test('静态能力查询无工程可用；预览按目标计数且不修改工程',async t=>{
  const {p,dir}=await setup(t),v=p.tracks[0];
  v.notes[0].vocalCurves={velocity:[[0,1],[100,1.1]]};
  const snapshot=structuredClone(p),empty=exportCapabilities(null,{singer:'洛天依'});
  assert.equal(empty.losses,null);assert.equal(empty.matrix.velocity,'unmapped');
  for(const format of Object.keys(empty.formats))assert.equal(exportCapabilities(p,{format}).format,format);
  assert.throws(()=>exportCapabilities(null,{format:'constructor'}),{code:'UNSUPPORTED_FORMAT'});
  const pre=exportCapabilities(p,{format:'svip3'}),mid=exportCapabilities(p,{format:'midi'});
  assert.equal(pre.losses.velocityUnmapped,1);assert.equal(pre.losses.voiceUnmapped,1);
  assert.equal(mid.matrix.velocity,'native');assert.equal(mid.losses.pitchNotesUnmapped,2);
  assert.deepEqual(snapshot,p);
  const {verification}=await exportScore(p,{dir,format:'svip3'});
  for(const k of ['velocityUnmapped','voiceUnmapped','tempoRounded'])assert.equal(pre.losses[k],verification[k]);
});

test('已导入的断点和超密手绘采样，保留原始精度；增益声像按写入精度检查',async t=>{
  const {p,dir}=await setup(t),track=p.tracks[0];
  p.bars=4;p.master=-4.5;track.gain=-13.125;track.pan=.123;
  track.notes.length=1;
  const n=track.notes[0];n.duration=5000;
  const raw=Array.from({length:4200},(_,i)=>[i,i===45?-1:Math.fround(60.5+i/8000)]);
  raw.splice(14,0,[14,59.5]);
  const editable=raw.filter(([t,v])=>v!==-1&&!(t===14&&v===59.5));
  n.xs={start:0,key:n.key,duration:n.duration,pitch:raw};
  n.bend=Array.from({length:4096},(_,i)=>{
    const [at,v]=editable[Math.round(i*(editable.length-1)/4095)];
    return [at,Math.round((v-60.5)*1e6)/1e4];
  });
  const out=await exportScore(p,{dir,format:'svip3'});
  assert.ok(out.verification.ok,JSON.stringify(out.verification));
  const q=await importScore(out.path);
  assert.deepEqual(q.tracks[0].notes[0].xs.pitch,raw);
  assert.equal(q.tracks[0].notes[0].bend.length,4096);
  assert.ok((await exportScore(q,{dir,name:'手绘另存',format:'svip3'})).verification.ok);
  track.pan=0;p.master=-7;
  const bad=await verifyExport(p,out.path);
  assert.equal(bad.ok,false);assert.match(bad.errors.join(),/主增益.*声像/);
});

test('便携包独立复制、回读副本引用、明确重关联；不加载内嵌路径',async t=>{
  const {p,dir}=await setup(t),backingPath=join(dir,'来源.wav');
  await writeFile(backingPath,'原文件');p.backingPath=backingPath;
  await assert.rejects(exportScore(p,{dir,format:'svip3',portable:true}),/整曲伴奏/);
  await assert.rejects(exportScore(p,{dir,format:'mid',portable:true,backingPath}),/仅适用/);
  const out=await exportScore(p,{dir,format:'svip3',portable:true,backingPath});
  assert.ok(out.verification.ok&&out.verification.backingMatched);
  const pkg=out.portable;
  assert.equal(dirname(pkg.directory),dir);assert.equal(out.files.length,3);
  assert.ok(out.files.every(file=>dirname(file)===pkg.directory));
  assert.match(await readFile(pkg.instructions,'utf8'),/绝对路径/);
  await writeFile(backingPath,'另存');assert.equal(await readFile(pkg.backingPath,'utf8'),'原文件');
  assert.ok((await verifyExport(p,out.path,pkg.backingPath)).ok);
  assert.equal((await verifyExport(p,out.path,backingPath)).ok,false);
});
