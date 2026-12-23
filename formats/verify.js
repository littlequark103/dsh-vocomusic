import {lstat,readFile} from 'node:fs/promises';
import path from 'node:path';
import {readSvip,grid,defaultSvipSinger} from './codec.js';
export {exportCapabilities} from './capabilities.js';

const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&
  a.replaceAll('\\','/').toLowerCase()===b.replaceAll('\\','/').toLowerCase();
const sameMarks=(a,b)=>a.length===b.length&&a.every(({tick,name},i)=>tick===b[i].tick&&name===b[i].name);
const byTime=(a,b)=>a[0]-b[0];
const unchanged=(t,ns)=>t.xs?.noteCount===ns.length&&ns.every(n=>n.xs?.start===n.start&&n.xs.duration===n.duration);
const samePoints=(a,b)=>a.length===b.length&&a.every(([x,y],i)=>x===b[i][0]&&Math.fround(y)===b[i][1]);

// An untouched imported line can contain breaks, repeated ticks, or more
// samples than its editable view. Compare against that source, not a newly
// encoded curve. Edited notes are checked against the user's cents instead.
function usesOriginal(n){
  const xs=n.xs,bend=n.bend??[];
  if(!xs?.pitch||n.tail_cents||n.duration!==xs.duration)return false;
  const samples=new Map();
  for(const [tick,value] of xs.pitch)if(value!==-1)samples.set(tick,value);
  if(bend.length!==Math.min(samples.size,4096))return false;
  const raw=[...samples];
  return bend.every(([tick,cents],i)=>{
    const [at,value]=raw[raw.length>4096?Math.round(i*(raw.length-1)/4095):i];
    const rounded=Math.round((value-xs.key-.5)*100*1e4)/1e4;
    return tick===at&&cents===Math.max(-1200,Math.min(1200,rounded));
  });
}

// Independent contract in local source ticks. Explicit samples never pass
// through the writer or its interpolation. Only synthetic tail samples need
// interpolation. An inclusive end sample must land on the last playable tick.
function sourcePoints(n){
  const {start,key,duration:d}=n,bend=n.bend??[],tail=n.tail_cents??0;
  if(usesOriginal(n))return n.xs.pitch.map(([t,y])=>[start+t,y===-1?-1:y+(key-n.xs.key)]);
  if(!bend.length&&!tail)return [];
  const cents=new Map(bend);
  if(cents.size!==bend.length)throw Error(`音高曲线 ${start} tick 重复源点`);
  if(cents.has(d)&&cents.has(d-1)&&cents.get(d)!==cents.get(d-1))throw Error(`音高曲线 ${start} tick 末点冲突`);
  if(cents.has(d))cents.set(d-1,cents.get(d));
  cents.delete(d);
  if(tail){
    if(!cents.has(0))cents.set(0,0);
    if(!cents.has(d-1))cents.set(d-1,0);
    const anchors=[[0,0],...bend,[d,0]];
    let i=1;
    for(let j=0;j<32;j++){
      const tick=Math.round(d*(.69+.31*j/32));
      if(tick>=d-1||cents.has(tick))continue;
      while(anchors[i][0]<tick)i++;
      const [a,y]=anchors[i-1],[b,z]=anchors[i];
      cents.set(tick,y+(z-y)*(tick-a)/(b-a));
    }
  }
  return [...cents].map(([t,c])=>{
    const offset=t===d-1?tail:tail*(Math.max(0,t/d-.69)/.31)**2;
    const y=key+.5+(c+offset)/100;
    if(y<0||y>127.99999)throw Error(`音高曲线 ${start+t} tick 超出可表达范围`);
    return [start+t,y];
  });
}

// Check the playback samples, not the editor's rounded, decimated bend view.
// -1 is a break; between two touching notes it belongs to the next note.
function checkPitch(source,notes,target,length,report){
  const expected=[],actual=[],breaks=new Set();
  for(const n of notes){
    const points=sourcePoints(n);
    if(points.length&&!n.xs?.pitch){
      if(n.start>0)breaks.add(n.start-1);
      breaks.add(n.start+n.duration);
    }
    for(const pt of points)expected.push(pt);
    if(expected.length>500000)throw Error('音高曲线点超过 50 万');
  }
  if(unchanged(source,notes))for(const q of source.xs.gaps||[])if(q[0]<=length)expected.push(q);
  for(const [x] of expected)breaks.delete(x);
  for(const tick of breaks)expected.push([tick,-1]);
  for(const n of target.notes)for(const [tick,y] of n.xs.pitch||[]){
    actual.push([n.start+tick,y]);
    if(y!==-1)report.pitchPoints++;
  }
  for(const q of target.xs.gaps)actual.push(q);
  expected.sort(byTime);actual.sort(byTime);
  for(let i=0;i<Math.max(expected.length,actual.length);i++){
    const a=expected[i],b=actual[i];
    if(!a||!b||a[0]!==b[0]||Math.fround(a[1])!==b[1]){
      report.firstPitchMismatch??={track:source.id,expected:a?[a[0],Math.fround(a[1])]:null,actual:b??null,units:'absolute tick, float32 SVIP3 pitch (-1=break)'};
      return false;
    }
  }
  return true;
}

// The host validates the project path. Only the supplied SVIP3 is read here:
// neither the embedded project path nor any audio reference is dereferenced.
// Omitted backingPath = unknown, '' = explicitly expect no accompaniment.
export async function verifyExport(p,file,backingPath){
  const result={ok:false,format:'svip3',revision:p.revision,tracks:0,notes:0,pitchNotes:0,pitchPoints:0,
    velocityUnmapped:0,voiceUnmapped:0,explicitTailOverlaps:0,tempoRounded:0,backingLinked:false,backingMatched:null,
    vocalSynthesized:false,errors:[],limitations:[]};
  const {errors,limitations}=result;
  const fail=issue=>{if(errors.length<10&&!errors.includes(issue))errors.push(issue)};
  try{
    if(typeof file!=='string'||!path.isAbsolute(file)||/^[/\\]{2}/.test(file)||!file.toLowerCase().endsWith('.svip3'))throw Error('需要本机 SVIP3 绝对路径');
    const info=await lstat(file);
    if(!info.isFile()||!info.size||info.size>32*1024*1024)throw Error('SVIP3 须为非空常规文件且不超过 32 MiB');
    const meta={},q=readSvip(await readFile(file),meta),{length,changes}=grid(p);
    const tracks=p.tracks.filter(t=>t.kind==='vocal');
    result.tracks=q.tracks.length;
    result.notes=q.tracks.reduce((sum,t)=>sum+t.notes.length,0);
    result.pitchNotes=q.tracks.reduce((sum,t)=>sum+t.notes.filter(n=>n.bend?.length).length,0);
    result.projectPathMatched=samePath(meta.path,file);
    if(!result.projectPathMatched)limitations.push('文件已移动或更名，工程内记录的原路径不同；请在 X Studio 另存并确认关联。');
    if(meta.version!=='3.0.3')limitations.push('非 SVIP3 3.0.3，未识别的扩展字段不在核验范围内。');
    if(meta.length!==length||q.beats!==p.beats||meta.meters!==1)fail('拍号或总时长');
    if(Math.abs(q.master-(p.master??0))>1e-4)fail('主增益');
    const tempi=[{tick:0,bpm:q.bpm},...q.tempo];
    result.tempoRounded=changes.filter(c=>c.bpm!==Math.round(c.bpm*100)/100).length;
    if(tempi.length!==changes.length||changes.some(({tick,bpm},i)=>tempi[i].tick!==tick||tempi[i].bpm!==Math.round(bpm*100)/100))fail('速度图');
    if(result.tempoRounded)limitations.push(`速度精度为 0.01 BPM，${result.tempoRounded} 处已取整。`);
    if(!sameMarks(p.markers||[],q.markers))fail('段落标记');
    if(!sameMarks(p.xsTones?.length?p.xsTones:[{tick:0,name:'-'}],q.xsTones))fail('调性标记');
    result.backingLinked=!!q.backingPath;
    if(meta.audioTracks!==Number(result.backingLinked)||meta.audioParts!==meta.audioTracks||!meta.aligned)fail('伴奏轨数量、引用或位置');
    if(backingPath!==undefined){
      result.backingMatched=backingPath?samePath(backingPath,q.backingPath):!meta.audioTracks;
      if(!result.backingMatched)fail('伴奏路径');
    }else if(meta.audioTracks)limitations.push('未提供预期伴奏路径，未比对来源；不读取内嵌音频引用。');
    if(tracks.length!==q.tracks.length)fail('演唱轨数量');
    for(const [i,t] of tracks.entries()){
      const dst=q.tracks[i],notes=t.notes.slice().sort((a,b)=>a.start-b.start);
      result.velocityUnmapped+=notes.filter(n=>(n.velocity??96)!==96).length;
      result.voiceUnmapped+=notes.filter(n=>n.phonemes||Object.keys(n.vocalCurves||{}).length).length;
      result.explicitTailOverlaps+=notes.filter(n=>n.tail_cents&&n.bend?.at(-1)?.[0]>=n.duration-1).length;
      if(!dst)continue;
      const trackError=x=>fail(`轨${i+1} ${x}`);
      if(dst.xs.singer!==(t.xs?.singer||defaultSvipSinger)||(t.pendingSinger==='洛天依'&&dst.xs.singer!==defaultSvipSinger))trackError('歌手 ID');
      if(t.name!==dst.name||!!t.mute!==dst.mute||!!t.solo!==dst.solo)trackError('轨名、静音或独奏');
      if(Math.abs(dst.gain-(t.gain??0))>1e-4||dst.pan!==Math.fround(t.pan??0))trackError('增益或声像');
      if(notes.length!==dst.notes.length)trackError('音符数量');
      for(const [j,n] of notes.entries()){
        const out=dst.notes[j];if(!out)break;
        for(const k of ['start','duration','key','lyric','pinyin','consonant']){
          const v=n[k]??(k==='pinyin'?'':k==='consonant'?0:k==='lyric'?'啦':undefined);
          if(v!==out[k])trackError(`音符${j+1} ${k}`);
        }
      }
      if(!checkPitch(t,notes,dst,length,result))trackError('音高曲线');
      const lines=unchanged(t,notes)?t.xs.lines||{}:{};
      for(let k=10;k<=17;k++)if(!samePoints(lines[k]||[],dst.xs.lines[k]||[]))trackError(`参数线 ${k}`);
    }
    if(result.velocityUnmapped)limitations.push(`音符力度未映射到 X Studio，${result.velocityUnmapped} 音与回读默认力度 96 不同；请保留原谱。`);
    if(result.voiceUnmapped)limitations.push(`${result.voiceUnmapped} 音含 A2 音素或发音速度、增益等歌声参数，未映射到 X Studio。`);
    if(result.explicitTailOverlaps)limitations.push(`${result.explicitTailOverlaps} 音的 tail_cents 与手绘末点重合，按叠加值写出；若只需保留手绘尾音，请移除额外尾音参数。`);
    limitations.push('仅核对谱面和引用，不代表实际发声、歌手身份或试听验收。');
    result.ok=errors.length===0;
  }catch(e){fail(`SVIP3 回读失败：${e.code||String(e.message).slice(0,160)}`)}
  return result;
}
