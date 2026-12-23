import {isDeepStrictEqual as same} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {at,end} from './base.js';
import {clockFor,compare,render,selectTracks} from './render/index.js';

const timeFields=['bpm','beats','bars','tempo'];
const trackSound=['kind','gain','pan','mute','solo','instrument','preset','voice','role','fx','rig','automation',
  'tuningCents','transpose','performance','sourcePolicy','pendingSinger','externalVocal'];
const curves=['bend','tail_cents','vocalCurves'];
const noteSound=['start','duration','key','velocity','lyric','pinyin','consonant','phonemes',...curves];
const differs=(x,y,keys)=>keys.some(k=>!same(x?.[k],y?.[k]));
const index=items=>new Map(items?.map(v=>[v.id,v]));
const union=(a,b)=>new Set([...a.keys(),...b.keys()]);
const round=x=>Math.round(x*1e6)/1e6;

// Stable IDs avoid interpreting a moved note as a deletion plus an insertion.
// Report the union of BOTH sides. Metadata-only edits have no audio window.
export function changes(before,after,a={}){
  if(before.id!==after.id)throw Error('只能对照同一工程的两个版本');
  const contextBars=a.contextBars??2;
  if(!Number.isInteger(contextBars)||contextBars<0||contextBars>16)throw Error('contextBars 须为 0–16 的整数');
  const left=index(before.tracks),right=index(after.tracks),timingChanged=differs(before,after,timeFields);
  const fields=[...timeFields,'master','markers','title','key'].filter(k=>!same(before[k],after[k]));
  const result={from:before.revision,to:after.revision,fields,changedTracks:0,unchangedTracks:0,
    changedNotes:0,changedLyrics:0,changedCurves:0,changedClips:0,addedNotes:0,removedNotes:0,
    timingChanged,affectedAudio:null,range:null,contextBars};
  const time=clockFor(after,end(after)).seconds,duration=time(end(after));
  let lo=Infinity,hi=-Infinity,whole=timingChanged||fields.includes('master');
  const affected=new Set();
  function include(item){
    if(!item||whole)return;
    const start=time(item.start);
    lo=Math.min(lo,start);
    hi=Math.max(hi,item.duration!=null?time(item.start+item.duration):start+item.length);
  }
  for(const id of union(left,right)){
    const x=left.get(id),y=right.get(id);
    if(same(x,y)){result.unchangedTracks++;continue}
    result.changedTracks++;
    // A solo or a mixer/patch change can affect an entire bus, including tails.
    if((x&&y&&differs(x,y,trackSound))||Boolean(x?.solo)!==Boolean(y?.solo)||((!x||!y)&&(x||y).externalVocal)){
      whole=true;affected.add(id);
    }
    const old=index(x?.notes),now=index(y?.notes);
    for(const key of union(old,now)){
      const prev=old.get(key),next=now.get(key);
      if(same(prev,next))continue;
      result.changedNotes++;
      if(!prev)result.addedNotes++;
      if(!next)result.removedNotes++;
      if(prev?.lyric!==next?.lyric)result.changedLyrics++;
      if(differs(prev,next,curves))result.changedCurves++;
      if(differs(prev,next,noteSound)){affected.add(id);include(prev);include(next)}
    }
    const earlier=index(x?.clips),later=index(y?.clips);
    for(const key of union(earlier,later)){
      const prev=earlier.get(key),next=later.get(key);
      if(same(prev,next))continue;
      result.changedClips++;affected.add(id);include(prev);include(next);
    }
  }
  result.affectedTracks=[...affected];
  if(whole){
    result.affectedAudio=[0,round(Math.max(duration,clockFor(before,end(before)).seconds(end(before))))];
    if(!timingChanged)result.range=[0,end(after)];
  }else if(lo<hi){
    result.affectedAudio=[round(lo),round(hi)];
    // At least 250 ms of attack/lead-in and 1 s for built-in delay + reverb,
    // even when zero bars were requested. This only crops the final bus.
    const pad=contextBars*after.beats*480;
    result.range=[Math.max(0,Math.floor(Math.min(at(after,lo)-pad,at(after,lo-.25)))),
      Math.min(end(after),Math.ceil(Math.max(at(after,hi)+pad,at(after,hi+1))))];
  }
  return result;
}

// Render keeps full-track DSP / synthesis context and reuses the existing track
// and A2 phrase caches. Only the mix, encode and loudness pass are windowed.
export async function renderChanges(before,after,params={}){
  const {dir,workspace,signal,onProgress=()=>{}}=params;
  signal?.throwIfAborted();
  const delta=changes(before,after,params);
  if(delta.timingChanged)throw Error('拍号、长度或速度图不同，不能自动等时对照；请分别渲染后指定起点比较');
  if(!delta.range)throw Error('两个版本没有可试听的声音变更');
  if(!dir||!isAbsolute(dir)||/^[/\\]{2}/.test(dir))throw Error('需要本机专用输出目录');
  const versions=[before,after],audible=new Set(versions.flatMap(p=>selectTracks(p,params).map(t=>t.id)));
  if(!delta.fields.includes('master')&&!delta.affectedTracks.some(id=>audible.has(id)))throw Error('修改轨道未参与本次混音，请核对静音、独奏和选轨');
  const temp=await mkdtemp(join(dir,'.changes-'));
  try{
    const mixes=[];
    for(const [i,p] of versions.entries()){
      signal?.throwIfAborted();
      mixes.push(await render(p,{...params,dir:temp,format:'wav',sampleRate:48000,bitDepth:32,
        stems:false,analysis:false,cacheDir:params.cacheDir??join(dir,'.render-cache'),range:delta.range,
        mixName:i?'new':'old',onProgress:(v,label)=>onProgress((i+v)*.4,`v${p.revision} · ${label}`)}));
    }
    const [old,now]=mixes;
    if(old.analysis.silent||now.analysis.silent)throw Error('至少一个版本的变更区间为静音，不能等响对照；请增加 contextBars 或分别渲染');
    const ab=await compare(old.path,now.path,{workspace,dir,signal,gap:.5,onProgress:(v,s)=>onProgress(.8+.2*v,s)});
    const notice=`A：v${before.revision}，B：v${after.revision}；保留完整分轨效果和歌声上下文，按相同时间范围混音，仅供等响对照。`;
    const notices=[{engine:'changes',notice},...ab.notices];
    const seen=new Set();
    for(const m of mixes)for(const n of m.notices)if(!seen.has(n.notice)){seen.add(n.notice);notices.push(n)}
    return {path:ab.path,files:ab.files,range:delta.range,changes:delta,format:'wav',scope:'comparison',
      cacheHits:old.cacheHits+now.cacheHits,bStart:ab.bStart,metric:ab.metric,gainsDb:ab.gainsDb,
      measured:ab.after.map(x=>x[ab.metric]),notices,warnings:[...new Set([...ab.warnings,...old.warnings,...now.warnings])]};
  }finally{
    if(dirname(resolve(temp))!==resolve(dir)||!/^\.changes-[A-Za-z0-9]{6}$/.test(basename(temp)))throw Error('临时试听目录异常，已停止清理');
    await rm(temp,{recursive:true,force:true});
  }
}
