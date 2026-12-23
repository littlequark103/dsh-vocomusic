import {randomUUID} from 'node:crypto';
import {open, lstat} from 'node:fs/promises';
import path from 'node:path';
import {project, track, grid, secondsAt, check, readMidi, readSvip} from './codec.js';
import {checkMusicVoice} from '../editor/voice-data.js';

const names = {vocal:'主唱',keys:'电钢琴',guitar:'吉他',bass:'贝斯',drums:'鼓组',bell:'钟琴',pad:'合成铺底'};
const num = (n,a,b) => Number.isFinite(n) && a <= n && n <= b;
const int = (n,a,b) => Number.isInteger(n) && num(n,a,b);
const str = (s,max=4096) => typeof s === 'string' && s.length <= max && !/[\x00-\x08\x0B\x0C\x0E-\x1F]/u.test(s);
const list = (a,max) => Array.isArray(a) && a.length <= max;

// Never evaluate or follow a path found in score data. Retain unknown JSON
// properties as data, not options to be merged into an application object.
function parse(bytes) {
  const obj = JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  let count = 0;
  function verify(v,depth) {
    check(++count <= 8000000 && depth <= 48, 'JSON 结构过深或节点过多');
    if (!v || typeof v !== 'object') {
      check(typeof v !== 'number' || Number.isFinite(v),'JSON 数值溢出'); return;
    }
    if (Array.isArray(v)) {for (const e of v) verify(e,depth+1); return;}
    for (const k of Object.keys(v)) {
      check(!['__proto__','prototype','constructor'].includes(k),'工程含不支持的对象属性');
      verify(v[k],depth+1);
    }
  }
  verify(obj,0); return obj;
}

export function validate(p) {
  check(p?.version===1 && str(p.title,150) && p.title.trim(),'无法识别工程名称或版本');
  check(list(p.tempo,3000) && list(p.markers,4000) && num(p.master,-60,12),'变速、标记或主增益无效');
  const {length} = grid(p), sec = secondsAt(p), ids = new Set();
  const id = x => {
    check(typeof x==='string' && /^[\w-]{1,100}$/.test(x) && !ids.has(x),'重复或无效对象 ID'); ids.add(x);
  };
  id(p.id);
  check(p.revision==null || int(p.revision,0,Number.MAX_SAFE_INTEGER),'修订号无效');
  check(list(p.tracks,64) && p.tracks.length,'轨道数须为 1–64');
  for(const m of p.markers) check(str(m.name) && int(m.tick,0,length),'段落标记无效');
  let count=0, points=0, voicePoints=0;
  for(const t of p.tracks) {
    id(t.id);
    check((Object.hasOwn(names,t.kind)||t.kind==='audio') && str(t.name) && /^#[a-f\d]{6}$/i.test(t.color) && num(t.gain,-60,12) && num(t.pan,-1,1),'轨道信息无效');
    check(['low','mid','high'].every(k=>num(t.fx?.[k],-12,12)) && ['compress','reverb','delay'].every(k=>num(t.fx?.[k],0,1)),'轨道效果器无效');
    check(list(t.notes,100000) && list(t.clips,100000),'缺少音符或音频片段');
    count+=t.notes.length+t.clips.length; check(count<=100000,'工程事件超过 10 万');
    for(const n of t.notes) {
      id(n.id);
      check(int(n.start,0,length-1)&&int(n.duration,1,length-n.start)&&int(n.key,0,127)&&int(n.velocity,1,127),'音高、时值或力度越界');
      check((n.lyric==null||str(n.lyric))&&(n.pinyin==null||str(n.pinyin)),'歌词或发音无效');
      check(num(n.tail_cents??0,-1200,1200)&&int(n.consonant??0,0,1000000),'尾音或声母超出范围');
      check((voicePoints+=checkMusicVoice(n,t.kind))<=500000,'歌声参数点过多');
      if(n.bend!=null) {
        check(list(n.bend,4096)&&(points+=n.bend.length)<=500000,'手绘音高点太多');
        let last=0;
        for(const q of n.bend) {
          check(list(q,2)&&int(q[0],last,n.duration)&&num(q[1],-1200,1200),'弯音点越界或顺序无效'); last=q[0];
        }
      }
    }
    for(const c of t.clips) {
      id(c.id); check(str(c.path)&&str(c.name)&&int(c.start,0,length)&&num(c.offset,0,86400)&&num(c.length,.001,1800)&&
        num(c.gain,-60,12)&&num(c.fadeIn,0,c.length)&&num(c.fadeOut,0,c.length)&&sec(c.start)+c.length<=sec(length)+.001,'音频片段数据无效');
    }
    if(t.take?.path!=null) check(str(t.take.path),'试唱引用无效');
  }
  return p;
}

function fromEvents(s) {
  check(s?.version===1 && s.tpq===480 && list(s.events,100000),'需要 v1、480 TPQ 事件谱');
  const p = {...project(s.title),bpm:s.bpm,bars:s.bars,beats:s.beats_per_bar,tempo:s.tempo??[],markers:s.markers??[]};
  if(s.xEacTracks!=null){
    check(list(s.xEacTracks,64),'扩展轨道数据无效');
    p.tracks=s.xEacTracks.map(t=>{
      check(Object.hasOwn(names,t.kind),'扩展轨道类型无效');
      return {...track(t.name,t.kind),...t,notes:[],clips:[]};
    });
    p.master=s.master??0;
  }
  const byId=new Map(p.tracks.map(t=>[t.id,t])), legacy=new Map();
  for(const e of s.events) {
    const {track:k,xEacTrack,...n}=e;
    check(Object.hasOwn(names,k),'不支持的事件轨道');
    let t=byId.get(xEacTrack);
    if(s.xEacTracks!=null) check(t?.kind===k,'事件与扩展轨道不一致');
    else {
      if(!legacy.has(k)) {
        t=track(names[k],k); t.gain=({vocal:0,bass:-3,drums:-3,bell:-6})[k]??-4;
        p.tracks.push(t); legacy.set(k,t);
      } else t=legacy.get(k);
    }
    t.notes.push({...n,id:n.id??randomUUID(),velocity:n.velocity??96});
  }
  return p;
}

export function eventsOf(p) {
  const events=[], xEacTracks=[];
  for(const {notes,clips,take,...t} of p.tracks) {
    if(t.kind==='audio') continue;
    xEacTracks.push(t);
    for(const n of notes) events.push({...n,track:t.kind,xEacTrack:t.id});
  }
  check(events.length,'没有可导出的事件');
  return {version:1,tpq:480,title:p.title,bpm:p.bpm,beats_per_bar:p.beats,bars:p.bars,tempo:p.tempo,markers:p.markers,master:p.master,xEacTracks,events};
}

export function envelope(p,versions=p.eacEnvelope?.versions??[]) {
  check(list(versions,12),'工程快照应为最多 12 项的数组');
  for(const v of versions) validate(v.p);
  const {eacEnvelope,...body}=p;
  return {...eacEnvelope,format:'EAC-MUSIC',version:1,project:body,versions};
}

export async function importScore(absolutePath, options={}) {
  check(path.isAbsolute(absolutePath),'导入需要绝对路径');
  const ext=(options.format??path.extname(absolutePath.replace(/\.eamusic\.bak$/i,'.eamusic')).slice(1)).toLowerCase();
  check(['mid','midi','svip3','json','eamusic'].includes(ext),'仅支持 MIDI、SVIP3、EAMUSIC 或 v1 事件 JSON 输入');
  const max=Math.min(options.maxBytes??Infinity, (['json','eamusic'].includes(ext)?48:32)*1024*1024);
  const stat=await lstat(absolutePath);
  check(stat.isFile()&&stat.size>0&&stat.size<=max,'文件不是常规文件、为空或过大');
  const h=await open(absolutePath,'r');
  let bytes;
  try {
    bytes=Buffer.alloc(stat.size);
    let offset=0;
    while(offset<bytes.length){
      const {bytesRead}=await h.read(bytes,offset,bytes.length-offset,offset);
      check(bytesRead,'读取期间文件发生变化'); offset+=bytesRead;
    }
    const fresh=await h.stat();
    check(fresh.size===stat.size && fresh.mtimeMs===stat.mtimeMs,'读取期间文件发生变化');
  } finally {await h.close();}
  let p;
  if(ext==='mid'||ext==='midi') p=readMidi(bytes);
  else if(ext==='svip3') {
    p=readSvip(bytes); p.warnings.push('SVIP3 仅导入支持的演唱数据，非原文件无损编辑；保留原稿并另存。');
  } else {
    const obj=parse(bytes);
    if(obj?.format==='EAC-MUSIC') {
      const {project:body,format,version,...extra}=obj;
      check(version===1 && list(extra.versions,12),'EAC-MUSIC 版本或快照无效');
      for(const v of extra.versions) validate(v.p);
      p=body;
      if(extra.versions.length || Object.keys(extra).length>1) p.eacEnvelope=extra;
    } else if(ext==='json' && obj?.project?.tracks) {
      p=obj.project;
      validate(p);
      if(obj.drums?.length){
        check(list(obj.drums,100000),'鼓组草案不合法');
        const drum=track('鼓组 · 草案','drums');
        const last=p.beats*p.bars*480;
        drum.notes=obj.drums.map(e=>{
          check(int(e.bar,0,p.bars-1)&&num(e.beat,0,p.beats),'鼓组应为从零计数的 bar/beat');
          const start=Math.round((e.bar*p.beats+e.beat)*480);
          return {id:randomUUID(),start,duration:Math.min(90,last-start),key:e.key,velocity:e.velocity};
        });
        p.tracks.push(drum);(p.warnings??=[]).push('草案外置鼓点已还原成独立的 GM 鼓轨，按零起点小节/拍解释；如有鼓音频请避免重复播放。');
      }
    } else if(ext==='json' && obj?.events) p=fromEvents(obj);
    else if(obj?.tracks) p=obj;
    else throw Error('无法识别工程或事件谱');
  }
  validate(p);
  if(p.warnings!=null) check(list(p.warnings,1024)&&p.warnings.every(s=>str(s)),'无效的工程提示');
  if(p.tracks.some(t=>t.clips.length || t.take?.path)) {
    const msg='外部音频仅保留路径，未读取或核验媒体；使用前需确认并重新关联。';
    if(!(p.warnings??=[]).includes(msg)) p.warnings.push(msg);
  }
  for(const t of p.tracks) t.notes.sort((a,b)=>a.start-b.start || a.key-b.key);
  return p;
}
