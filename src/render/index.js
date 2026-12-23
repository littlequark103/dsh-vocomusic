import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {RATE,abort,number,db,ff,raw,input,encode,media,fresh,analyze} from './audio.js';
import {discover,external,prepareSource,auditionKeys,ramp,synth} from './instruments.js';
import {performanceTrack} from './performance.js';
import {prepareRig,applyRig} from './rig.js';
import {createAnalysis} from './analysis.js';
import {verifiedExternal,validateExternal} from '../external.js';
export {discover,selectTracks,clockFor,effects,checkedPoints};
export {analyze,compare} from './audio.js';

const BLOCK=32768, FRAME=8;
const frames=sec=>Math.round(sec*RATE);
function clockFor(p,last) {
  const map=[{tick:0,bpm:number(p.bpm,30,300,'BPM'),sec:0}];
  for(const {tick,bpm} of p.tempo||[]){
    const prev=map.at(-1);
    number(tick,prev.tick+1,last,'速度位置');number(bpm,30,300,'BPM');
    map.push({tick,bpm,sec:prev.sec+(tick-prev.tick)/(prev.bpm*8)});
  }
  const clock=tick=>frames(clock.seconds(tick));
  clock.seconds=tick=>{
    let lo=0,hi=map.length;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(map[mid].tick>tick)hi=mid;else lo=mid}
    const e=map[lo];return e.sec+(tick-e.tick)/(e.bpm*8);
  };
  // Insert knots at tempo changes so linear tick ramps stay linear on the editor grid.
  clock.curve=(points,origin=0)=>{
    const result=[];
    if(!points.length)return result;
    let lo=0,hi=map.length;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(map[mid].tick>points[0][0]+origin)hi=mid;else lo=mid}
    for(const [i,[x,v]] of points.entries()){
      while(hi<map.length && map[hi].tick<origin+x){
        const [a,u]=points[i-1],tick=map[hi++].tick;
        if(tick>a+origin)result.push([clock(tick),u+(v-u)*(tick-origin-a)/(x-a)]);
      }
      result.push([clock(origin+x),v]);
    }
    return result;
  };
  return clock;
}
function checkedPoints(points,last,low,high) {
  if(!Array.isArray(points)||points.length>100000)throw Error('控制曲线数据异常');
  let prev=0;
  for(const [x,y] of points){prev=number(x,prev,last,'控制点位置');number(y,low,high,'控制点数值')}
}
function selectTracks(p,o) {
  if(!Array.isArray(p.tracks)||p.tracks.length>64)throw Error('最多 64 轨');
  const mode=o.mode||'mix';
  if(!['mix','vocal','vocals','instrumental','accompaniment'].includes(mode))throw Error('不支持的混音模式');
  if(o.tracks && (!Array.isArray(o.tracks)||o.tracks.some(id=>!p.tracks.some(t=>t.id===id))))throw Error('选中的轨道不存在');
  const solo=p.tracks.some(t=>!t.mute&&t.solo);
  const selected=p.tracks.filter(t=>{
    if (o.tracks?.length ? !o.tracks.includes(t.id) : t.mute || (solo&&!t.solo))return false;
    const vocal=t.kind==='vocal'||(t.kind==='audio'&&t.role==='vocal');
    return vocal ? o.vocalMode!=='off'&&!['instrumental','accompaniment'].includes(mode) : !['vocal','vocals'].includes(mode);
  });
  if(!selected.length) throw Error('没有可渲染轨道，请检查独奏、静音与导出选择');
  return selected;
}
function effects(fx={}) {
  const filters=[];
  for(const [k,f] of [['low',150],['mid',1100],['high',6500]]) {
    const g=number(fx[k]??0,-12,12,k);
    if(g)filters.push(`equalizer=f=${f}:t=q:w=.75:g=${g}`);
  }
  const c=number(fx.compress??0,0,1), d=number(fx.delay??0,0,1),r=number(fx.reverb??0,0,1);
  if(c)filters.push(`acompressor=threshold=${db(-18)}:ratio=${1+5*c}:attack=12:release=160`);
  if(d)filters.push(`aecho=1:1:227|454:${.32*d}|${.14*d}`);
  if(r)filters.push(`aecho=1:1:29|47|71|113|177|263:${[.15,.12,.1,.085,.06,.035].map(x=>x*r).join('|')}`);
  return filters;
}
async function load(handle,data,start){
  let offset=0;
  while(offset<data.byteLength){
    const {bytesRead}=await handle.read(data,offset,data.byteLength-offset,start*FRAME+offset);
    if(!bytesRead)throw Error('渲染缓存读取不完整');offset+=bytesRead;
  }
}
async function overlay(file,clip,from,signal){
  const src=await fs.open(clip,'r'),dest=await fs.open(file,'r+');
  try {
    const length=Math.min((await src.stat()).size/FRAME,(await dest.stat()).size/FRAME-from);
    if(length<=0)throw Error('音频片段没有可读样本');
    for(let i=0;i<length;i+=BLOCK){
      abort(signal);
      const buf=new Float32Array(Math.min(BLOCK,length-i)*2),target=new Float32Array(buf.length);
      await load(src,buf,i);await load(dest,target,from+i);
      for(let j=0;j<buf.length;j++)target[j]+=buf[j];
      const {bytesWritten}=await dest.write(target,0,target.byteLength,(from+i)*FRAME);
      if(bytesWritten!==target.byteLength)throw Error('音频片段写入不完整');
    }
  } finally {await src.close();await dest.close()}
}
async function addClip(c,src,body,ctx) {
  const {tmp,signal,clock}=ctx;
  const wav=join(tmp,'clip.raw'), len=number(c.length,.001,1800,'素材时长');
  const off=number(c.offset??0,0,86400), a=number(c.fadeIn??0,0,len), b=number(c.fadeOut??0,0,len);
  const filter=[`atrim=start=${off}:duration=${len}`,'asetpts=PTS-STARTPTS',`volume=${number(c.gain??0,-60,12)}dB`];
  if(a)filter.push(`afade=t=in:d=${a}`);
  if(b)filter.push(`afade=t=out:st=${len-b}:d=${b}`);
  await ff([...input(src),'-map','0:a:0','-af',filter.join(','),'-ar','48000','-ac','2','-f','f32le',wav],signal);
  await overlay(body,wav,clock(c.start),signal);await fs.unlink(wav);
}
async function renderTrack(p,t,ctx) {
  const {o,catalog,total,clock,cache,signal,end}=ctx;
  validateExternal(t);
  if(t.pendingSinger&&t.notes?.length&&o.vocalMode==='a2')throw Error(`「${t.name}」${t.pendingSinger} 待回录，请先绑定外部干声 WAV，或改用导音`);
  const frozen=t.externalVocal&&o.vocalMode==='a2'?t.externalVocal:null;
  const wav=frozen?await verifiedExternal(o.workspace,p,t,signal):null;
  let id=String(t.instrument||'builtin').toLowerCase();
  if(t.kind==='vocal')id=frozen?'external-vocal':o.vocalMode==='a2'?'a2':'builtin';
  if(t.kind==='audio')id='builtin';
  const inst=catalog.instruments.find(i=>i.id===id);
  if(!frozen)t=performanceTrack(t,id,inst,ctx.notices);
  if(t.notes?.length){
    if(!frozen&&(id==='a2' ? !catalog.a2||t.kind!=='vocal' : !inst?.available || inst.disabled || !inst.kinds.includes(t.kind)))throw Error(`${id} 不可用或与轨道不符`);
    if(id==='a2'){
      const voice=({'qixuan':'qixuan-2.7.0','beike':'beike-0.6.0'})[t.voice]||t.voice||'qixuan-2.7.0';
      if(!catalog.voices?.some(v=>v.id===voice&&v.available&&!v.disabled))throw Error(`${voice} 声库未启用或不可用`);
    }
    let sum=0;
    for(const n of t.notes){
      number(n.start,0,end-1);number(n.duration,1,end-n.start);number(n.velocity,1,127);
      const [lo,hi]=inst?.range??[0,127];number(n.key,lo,hi,`${id} ${t.transpose?'移调后':''}实响 MIDI ${n.key}`);
      if(![n.start,n.duration,n.key,n.velocity].every(Number.isInteger))throw Error('音符须使用整数');
      checkedPoints(n.bend??[],n.duration,-1200,1200);
      sum+=clock(n.start+n.duration)-clock(n.start);
    }
    if(sum>Math.max(300*RATE,total*100))throw Error('声部总时长异常');
  }
  const clips=[];
  for(const c of t.clips||[]){
    number(c.start,0,end);
    if(!o.workspace)throw Error('工程音频片段须提供受信任工作区');
    const src=await media(c.path,o.workspace),s=await fs.stat(src);
    clips.push({src,mtime:s.mtimeMs,size:s.size,c});
  }
  const fx=effects(t.fx);
  const profile=!frozen&&t.notes?.length&&id!=='a2'?await prepareSource(inst,t,signal):null;
  abort(signal);
  if(profile&&id!=='builtin'){
    const {engine,preset}=profile;
    const detail=typeof preset==='string'?preset:preset?`bank ${preset.bank} · program ${preset.program}`:'';
    ctx.notices.push({track:t.id,source:id,engine,preset,license:inst.license,
      notice:[inst.name,detail&&!inst.name?.includes(detail)?detail:null,inst.notice].filter(Boolean).join(' · ')});
  }
  // Preserve existing cache entries for unchanged scores; controls also distinguish rounded velocities.
  const identity=['render-v4',p.bpm,p.beats,p.bars,p.tempo,id,profile,t.kind,t.voice,t.role,t.notes,clips,fx];
  if(frozen){
    identity.push(['external-v1',frozen.sha256,frames(frozen.offsetSeconds)]);
    const trimmed=frozen.offsetSeconds<0||frames(frozen.offsetSeconds+frozen.duration)>total;
    ctx.notices.push({track:t.id,engine:id,singer:frozen.singer,offsetSeconds:frozen.offsetSeconds,
      notice:`${t.name} · 外部干声 WAV（标注：${frozen.singer}）· 起点 ${frozen.offsetSeconds} s${trimmed?' · 时间轴外已裁去':''} · 不是 A2 合成，需人工核对对齐和授权`});
  }
  if(id==='builtin'&&t.kind==='vocal'&&t.notes.some(n=>n.bend?.length||n.vocalCurves?.gain))identity.push('guide-curves-v2');
  const rig=await prepareRig(t.rig,o.workspace,signal);
  if(rig){
    identity.push(rig.identity);
    const cab=t.rig.cabinet;
    ctx.notices.push({track:t.id,engine:'rig',notice:`处理链 · ${t.rig.amp??'无音箱'} · ${typeof cab==='string'?cab+' 模拟 IR':cab?'用户 WAV IR':'无箱体'}`});
  }
  const {transpose=0,tuningCents=0,performance:{attack='normal',dynamics='natural'}={}}=t;
  if(transpose||tuningCents||attack!=='normal'||dynamics!=='natural')identity.push(['performance-v1',transpose,tuningCents,attack,dynamics]);
  const key=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const dest=join(cache,key+'.f32');
  if(o.readCache&&id!=='a2'&&!o.refresh){
    const shared=join(o.readCache,key+'.f32'),s=await fs.lstat(shared).catch(()=>null);
    if(s?.isFile()&&s.size===total*FRAME)return {file:shared,id,hit:true,preset:profile?.preset};
  }
  // A2's own phrase cache verifies the bank fingerprint on each call.
  const saved=await fs.lstat(dest).catch(()=>null);
  if(id!=='a2' && !o.refresh && saved?.isFile() && saved.size===total*FRAME) return {file:dest,id,hit:true,preset:profile?.preset};
  const tmp=await fs.mkdtemp(join(cache,'.eac-'));
  try {
    const body=join(tmp,'dry.raw'),sub={...ctx,tmp,source:inst,profile};
    if(frozen){
      const shift=frames(frozen.offsetSeconds),filters=[`aresample=${RATE}`,'asetpts=PTS-STARTPTS'];
      if(shift<0)filters.push(`atrim=start_sample=${-shift}`,'asetpts=PTS-STARTPTS');
      if(shift>0)filters.push(`adelay=${shift}S:all=1`);
      filters.push(`apad=whole_len=${total}`,`atrim=end_sample=${total}`);
      await ff([...input(wav),'-map','0:a:0','-af',filters.join(','),'-ac','2','-f','f32le',body],signal);
      // Guard replacement while decoding; never persist stale audio under the old key.
      await verifiedExternal(o.workspace,p,t,signal);
    }else if(!t.notes?.length){
      const blank=await fs.open(body,'wx');try{await blank.truncate(total*FRAME)}finally{await blank.close()}
    } else if(id==='builtin')await synth(t,clock,total,body,signal);
    else {
      const src=await external(p,t,id,clock,sub);
      await ff([...input(src),'-map','0:a:0','-af',`aresample=${RATE},apad=whole_len=${total},atrim=end_sample=${total}`,'-ac','2','-f','f32le',body],signal);
    }
    for(const {src,c} of clips)await addClip(c,src,body,sub);
    let ready=rig?await applyRig(body,rig,sub):body;
    if(fx.length){
      const preFx=ready;
      ready=join(tmp,'wet.raw');
      await ff([...raw(preFx),'-af',[...fx,`atrim=end_sample=${total}`].join(','),'-f','f32le',ready],signal);
    }
    if((await fs.stat(ready)).size!==total*FRAME)throw Error('分轨长度不正确');
    // A2 stays job-local, avoiding race between two different bank revisions.
    const file=id==='a2'?join(ctx.tmp,key+'.a2-'+ctx.notices.length+'.raw'):dest;
    if(id==='a2')await fs.copyFile(ready,file);else await fs.rename(ready,file);
    return {file,id,hit:false,preset:profile?.preset};
  } finally {await fs.rm(tmp,{recursive:true,force:true})}
}

function fader(t,clock,end) {
  const auto=t.automation??[];checkedPoints(auto,end,-120,24);
  const points=clock.curve(auto);
  const gain=db(number(t.gain??0,-60,12)),pan=number(t.pan??0,-1,1);
  // Stereo balance (unity centre); automation is a dB offset to the track fader.
  return {left:gain*Math.cos(Math.max(0,pan)*Math.PI/2),right:gain*Math.cos(Math.max(0,-pan)*Math.PI/2),
    level:points.length?ramp(points,0):null};
}
async function mix(p,rows,ctx,measureOnly=false) {
  const {o,tmp,from,to,signal,progress}=ctx;
  const meter=o.analysis===true?createAnalysis(p,rows,ctx):null;
  const master=db(number(p.master??0,-60,12)), path=join(tmp,'mix.raw');
  let peak=0,busPeak=0;
  const handles=[];
  async function open(file,flags){const handle=await fs.open(file,flags);handles.push(handle);return handle}
  try {
    const out=measureOnly?null:await open(path,'wx');
    for(const [i,row] of rows.entries()){
      row.in=await open(row.file,'r');row.peak=0;
      if(o.stems){row.stem=join(tmp,`${i}.raw`);row.out=await open(row.stem,'wx')}
    }
    for(let start=from;start<to;start+=BLOCK){
      abort(signal);
      const n=Math.min(to-start,BLOCK),sum=new Float32Array(n*2),src=new Float32Array(n*2);
      for(const row of rows){
        await load(row.in,src,start);
        const {level,left,right}=row;
        for(let i=0;i<n;i++){
          const x=i*2, k=level?db(level(start+i)):1;
          src[x]*=left*k;src[x+1]*=right*k;
          sum[x]+=src[x];sum[x+1]+=src[x+1];
          row.peak=Math.max(row.peak,Math.abs(src[x]),Math.abs(src[x+1]));
        }
        meter?.track(row.track,src,start);
        if(row.out)await row.out.writeFile(src);
      }
      for(let j=0;j<sum.length;j++){sum[j]*=master;busPeak=Math.max(busPeak,Math.abs(sum[j]))}
      if(!Number.isFinite(busPeak))throw Error('音频样本异常');
      meter?.master(sum,start);
      if(out)await out.writeFile(sum);
      if((start-from)%(BLOCK*12)===0)progress(.60+.19*(start+n-from)/(to-from),'混音与自动化');
    }
    peak=Math.max(busPeak,...rows.map(r=>r.peak));
  } finally {await Promise.all(handles.map(h=>h.close()))}
  const gain=peak>.88 ? .88/peak : 1;
  return {path,busPeak,gain,diagnostics:meter?.finish(gain)};
}

// Session monitor: same stereo balance, automation, master and peak guard as
// the export, without writing a second mix or encoding a temporary WAV.
export async function monitorGain(p,tracks,signal){
  const end=p.beats*p.bars*480,clock=clockFor(p,end);
  const rows=tracks.map(({track,file})=>({track:track.id,file,...fader(track,clock,end)}));
  return (await mix(p,rows,{o:{},tmp:'',from:0,to:clock(end),signal,progress:()=>{}},true)).gain;
}

export async function render(p,o={}) {
  const {dir,signal,format='wav',onProgress:progress=()=>{}}=o;
  abort(signal);
  if(!['wav','mp3','flac'].includes(format))throw Error('格式须为 wav/mp3/flac');
  if(!['a2','guide','off'].includes(o.vocalMode??'guide'))throw Error('vocalMode 须为 a2、guide 或 off');
  const end=number(p.beats,1,12)*number(p.bars,1,2048)*480, clock=clockFor(p,end),total=clock(end);
  const range=o.range??[0,end];
  if(!Array.isArray(range)||range.length!==2||!range.every(Number.isInteger)||range[0]<0||range[0]>=range[1]||range[1]>end) throw Error('无效 tick 区间');
  const [from,to]=range.map(clock),selected=selectTracks(p,o);
  const verified=new Set();
  for(const t of selected)if(t.assetId){
    const item=p.assets?.find(x=>x.id===t.assetId);
    if(!item||!o.workspace||t.clips.some(c=>resolve(o.workspace,c.path)!==resolve(o.workspace,item.path)))throw Error('音轨与登记素材不匹配，请重新关联');
    if(verified.has(item.id))continue;
    const source=await media(item.path,o.workspace),hash=createHash('sha256');
    for await(const block of createReadStream(source,{signal}))hash.update(block);
    if(hash.digest('hex')!==item.sha256)throw Error('音频素材已变化，请核对原件后使用 replaceAudio 或 relinkAssets');
    verified.add(item.id);
  }
  if(total>1800*RATE || total*FRAME*selected.length>16*1024**3)throw Error('工程超过 30 分钟或缓存超过 16 GiB，请减少轨道');
  const catalog=o.catalog??await discover(o.workspace);if(!catalog.ffmpeg)throw Error('本机未找到 FFmpeg');
  const name=o.mixName??'mix';
  if(!/^[^<>:"/\\|?*\x00-\x1f]{1,100}$/.test(name))throw Error('无效混音名');
  const path=await fresh(dir,`${name}.${format}`),files=[path],notices=[],rows=[];
  const cache=resolve(o.cacheDir??join(dir,'.render-cache'));
  await fs.mkdir(cache,{recursive:true});
  const tmp=await fs.mkdtemp(join(resolve(dir),'.mix-'));
  const ctx={o,tmp,cache,catalog,signal,progress,notices,from,to,total,clock,end};
  try {
    for(const [i,t] of selected.entries()){
      abort(signal);progress(.6*i/selected.length,`渲染 ${i+1}/${selected.length} · ${t.name??t.kind}`);
      const controls=fader(t,clock,end),row=await renderTrack(p,t,ctx);
      rows.push({...row,...controls,track:t.id,name:t.name});
      if(t.kind==='vocal' && t.notes?.length && row.id==='builtin')notices.push({track:t.id,engine:'guide',notice:'旋律导音，不是歌声合成'});
    }
    // Internal callback only, while the job-local A2 file is still alive.
    if(typeof o.monitorTrack==='function'){
      if(rows.length!==1)throw Error('监听必须指定单轨');
      return await o.monitorTrack(rows[0],total);
    }
    const bus=await mix(p,rows,ctx);
    o.onMonitorFiles?.(rows.map(row=>row.file));
    progress(.8,'编码主混音');await encode(bus.path,path,bus.gain,o);o.onEncoded?.(path);
    if(o.stems)for(const [i,row] of rows.entries()){
      progress(.83+.14*i/rows.length,`编码分轨 ${i+1}/${rows.length}`);
      const name=(row.name||'track').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,40);
      row.path=await fresh(o.stemDir??dir,`${String(i+1).padStart(2,'0')}-${name}.${format}`);
      await encode(row.stem,row.path,bus.gain,o);files.push(row.path);o.onEncoded?.(row.path);
    }
    progress(.97,'回读音量与长度');const analysis=await analyze(path,{signal});
    const tracks=rows.map(r=>({id:r.track,name:r.name,engine:r.id,preset:r.preset,path:r.path,cacheHit:r.hit,peakDb:r.peak?20*Math.log10(r.peak):null}));
    const warnings=[];
    if(analysis.silent)warnings.push('所选区间为静音');
    if(analysis.clipping)warnings.push('真峰超出 0 dBTP，请降低增益');
    await o.onBus?.({path:bus.path,gain:bus.gain});
    progress(1,'渲染完成');
    return {path,files,tracks,analysis,diagnostics:bus.diagnostics,notices,warnings,format,range,duration:analysis.duration,
      cacheHits:rows.filter(r=>r.hit).length,trimDb:20*Math.log10(bus.gain)};
  } finally {await fs.rm(tmp,{recursive:true,force:true})}
}

// Auditions use one catalog entry and a bounded local score. Never accept paths, clips or
// arbitrary project data via this endpoint. A user score can be previewed with render(range).
export async function audition(source,opts={}) {
  abort(opts.signal);
  const catalog=opts.catalog??await discover(opts.workspace);
  const id=typeof source==='string'?source:source?.id;
  const inst=catalog.instruments.find(i=>i.id===id);
  if(!inst?.available||inst.disabled)throw Error('音源未启用或不可用：'+id);
  const preset=opts.preset??(inst.engine==='sf2'?inst.preset??inst.presets?.[0]:undefined);
  const percussion=preset?.bank===128||inst.id==='salamander';
  const kind=opts.kind??(percussion&&inst.kinds.includes('drums')?'drums':inst.kinds.find(k=>k!=='vocal'&&k!=='audio'));
  if(!kind||!inst.kinds.includes(kind)||kind==='vocal'||kind==='audio')throw Error('仅可试奏受支持的乐器轨');
  const [lo,hi]=inst.range??[0,127];
  const mapped=await auditionKeys(inst,preset,opts.signal);
  const keys=(mapped??Array.from({length:128},(_,k)=>k)).filter(k=>Number.isInteger(k)&&k>=lo&&k<=hi);
  if(!keys.length)throw Error('音源没有可试奏的键位');
  const nearest=pitch=>keys.reduce((a,k)=>Math.abs(k-pitch)<Math.abs(a-pitch)?k:a);
  const notes=[];
  const add=(start,key,duration,velocity)=>notes.push({start,key:nearest(key),duration,velocity});
  if(kind==='drums'||percussion){
    // Only the *test phrase* adapts to a bank. Explicit notes in an actual project are never remapped.
    const groove=/MuldjordKit/i.test(inst.name)?[48,52,50,52,49,48,51,53,58,52,50,52,62,51,49]:
      /京剧锣鼓|JingPerc/i.test(inst.name)?[36,39,42,45,37,40,43,46,38,41,44,47,36,39,45]:
      [36,42,38,42,36,36,38,46,49,42,38,42,45,38,36];
    for(const [i,key] of groove.entries())add(i*240,key,145,[104,62,89,58][i%4]);
  }else if(kind==='bass'){
    for(const [i,key] of [36,43,48,43,40,43,36].entries())add(i*480,key,i===6?600:310,[101,72,85,65][i%4]);
  }else{
    const root=Math.min(hi,Math.max(lo,Math.min(60,hi-12)));
    const pitches=kind==='guitar'?[0,7,12,4,7,2,0]:[0,4,7,12,9,7,0];
    for(const [i,offset] of pitches.entries())add([0,480,720,1200,1920,2400,2880][i],root+offset,[392,192,432,600,360,344,600][i],[68,79,84,104,86,77,91][i]);
  }
  const track={id:'audition',name:inst.name,kind,instrument:inst.id,preset,notes};
  const result=await render({bpm:112,beats:4,bars:2,tracks:[track]},{...opts,catalog,tracks:[track.id],range:null,stems:false,mode:'mix',vocalMode:'off'});
  if(result.analysis.silent)throw Error('试奏无声，不能将此预设记为已验证');
  return result;
}
