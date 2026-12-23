import {randomUUID as uid} from 'node:crypto'
import {validateRig} from './render/rig-config.js'
import {checkMusicVoice} from './editor/voice-data.js'
const kinds={vocal:'歌声',keys:'电钢琴',bell:'钟琴',bass:'贝斯',drums:'鼓组',guitar:'拨弦吉他',pad:'合成铺底',audio:'音频'};
const colors=['#66dcb9','#8eafff','#f6bc79','#b49afa','#f68e99','#7dd4ed','#c5d67f','#ed98c9'];
function timeOf(p,x,inverse=false){let tick=0,pos=0,bpm=p.bpm;for(const c of p.tempo||[]){const next=pos+(c.tick-tick)/(bpm*8);if(x<(inverse?next:c.tick))break;tick=c.tick;pos=next;bpm=c.bpm}return inverse?tick+(x-pos)*bpm*8:pos+(x-tick)/(8*bpm)}
const sec=(p,t)=>timeOf(p,t),at=(p,s)=>timeOf(p,s,true),end=p=>p.beats*p.bars*480;
function makeTrack(kind,name){return {id:uid(),name:name||kinds[kind],kind,color:colors[Object.keys(kinds).indexOf(kind)],gain:0,pan:0,mute:false,solo:false,locked:false,notes:[],clips:[],role:'natural',voice:'qixuan-2.7.0',fx:{low:0,mid:0,high:0,reverb:0,delay:0,compress:0}}}
function blank(){return {version:1,id:uid(),title:'未命名作品',bpm:110,beats:4,bars:16,tempo:[],revision:0,master:0,markers:[],tracks:['vocal','keys','bass','drums'].map(k=>makeTrack(k))}}
function valid(p){
 const must=(v,m)=>{if(!v)throw Error(m)},num=(n,a,b,integer=false)=>Number.isFinite(n)&&n>=a&&n<=b&&(!integer||Number.isInteger(n));
 must(p?.version===1&&typeof p.title==='string'&&p.title.trim()&&p.title.length<=150,'无法识别工程名称或版本');
 must(num(p.bpm,30,300)&&num(p.bars,1,2048,true)&&num(p.beats,1,12,true)&&num(p.master,-60,12),'请检查速度、总音量、拍号与长度');
 const ids=new Set();function checkId(k){must(typeof k==='string'&&/^[\w-]{1,100}$/.test(k)&&!ids.has(k),'重复或无效对象 ID');ids.add(k)}
 checkId(p.id);must(Array.isArray(p.tempo)&&p.tempo.length<=3000,'变速表异常');let prev=0;
 for(const c of p.tempo){must(num(c.tick,prev+1,end(p)-1,true)&&num(c.bpm,30,300),'变速点重复或超出范围');prev=c.tick}
 must(sec(p,end(p))<=1800,'工程最长 30 分钟');must(Array.isArray(p.markers)&&p.markers.length<=4000&&p.markers.every(m=>typeof m.name==='string'&&num(m.tick,0,end(p),true)),'分段标记超出范围');
 must(Array.isArray(p.tracks)&&p.tracks.length>0&&p.tracks.length<=64,'工程需 1 至 64 轨');let count=0;
 let voicePoints=0;
 for(const t of p.tracks){checkId(t.id);must(Object.hasOwn(kinds,t.kind)&&typeof t.name==='string'&&/^#[0-9A-Fa-f]{6}$/.test(t.color),'轨道参数无效');must(num(t.gain,-60,12)&&num(t.pan,-1,1),'轨道增益或声像超出限制');
  must(Array.isArray(t.notes)&&Array.isArray(t.clips)&&t.fx,'缺少轨道数据');for(const k of ['low','mid','high'])must(num(t.fx[k],-12,12),'均衡参数无效');for(const k of ['compress','reverb','delay'])must(num(t.fx[k],0,1),'效果参数无效');
  validateRig(t.rig);
  count+=t.notes.length+t.clips.length;must(count<=100000,'工程超过 10 万事件');t.notes.sort((a,b)=>a.start-b.start||a.key-b.key);
  for(const n of t.notes){checkId(n.id);must(num(n.key,0,127,true)&&num(n.velocity,1,127,true)&&num(n.start,0,end(p)-1,true)&&num(n.duration,1,end(p)-n.start,true),'音符越界，请调整起点、音长或小节数');
   must(n.lyric==null||typeof n.lyric==='string','歌词格式异常');if(n.bend){must(Array.isArray(n.bend)&&n.bend.length<=4096&&n.bend.every((v,i)=>Array.isArray(v)&&num(v[0],i?n.bend[i-1][0]:0,n.duration,true)&&num(v[1],-1200,1200)),'弯音超出范围')}
   must((voicePoints+=checkMusicVoice(n,t.kind))<=500000,'歌声曲线点过多')
  }
  for(const c of t.clips){checkId(c.id);must(typeof c.path==='string'&&typeof c.name==='string'&&num(c.start,0,end(p),true)&&num(c.length,.001,1800)&&num(c.offset,0,86400)&&num(c.gain,-60,12)&&num(c.fadeIn,0,c.length)&&num(c.fadeOut,0,c.length),'音频片段参数异常');must(sec(p,c.start)+c.length<=sec(p,end(p))+.001,'片段超出工程，请增加小节数')}
 }return p
}
function fitLength(p){let max=0;for(const t of p.tracks){for(const n of t.notes)max=Math.max(max,n.start+n.duration);for(const c of t.clips)max=Math.max(max,at(p,sec(p,c.start)+c.length)-.0001)}p.bars=Math.max(p.bars,Math.ceil(max/(p.beats*480)))}
export {uid,kinds,sec,at,end,makeTrack as track,blank,valid,fitLength}
