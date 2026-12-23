import path from 'node:path';
import {lstat,opendir} from 'node:fs/promises';
import {check} from './codec.js';
import {validate,importScore} from './score.js';

const pitches=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const templates={'':[0,4,7],m:[0,3,7],dim:[0,3,6],aug:[0,4,8],sus2:[0,2,7],sus4:[0,5,7],
  '7':[0,4,7,10],maj7:[0,4,7,11],m7:[0,3,7,10],m7b5:[0,3,6,10],dim7:[0,3,6,9]};
const round=x=>Math.round(x*10000)/10000;
const ends=n=>n.start+n.duration;
const melodic=p=>p.tracks.filter(t=>!['audio','drums'].includes(t.kind)&&t.notes.length);
function bound(v,def,min,max,key) {
  v??=def;
  check(Number.isInteger(v)&&v>=min&&v<=max,`${key} 须在 ${min}–${max}`); return v;
}
function select(tracks,id) {
  if(id==null||id==='') return tracks;
  const hit=tracks.filter(t=>t.id===id);
  if(!hit.length) hit.push(...tracks.filter(t=>t.name===id));
  check(hit.length===1,'请指定存在、有音符且非鼓组的唯一轨道 ID 或名称');return hit;
}

function identify(weights,bass) {
  const total=weights.reduce((a,b)=>a+b,0), bassPc=bass%12;
  const pcs=pitches.filter((_,i)=>weights[i]>0);
  if(pcs.length<3) return {chord:null,pitches:pcs,bass:pitches[bassPc]??null};
  const candidates=[];
  for(let root=0;root<12;root++) {
    if(!weights[root]) continue;
    for(const [suffix,intervals] of Object.entries(templates)) {
      const members=intervals.map(i=>(root+i)%12);
      if(!members.every(i=>weights[i])) continue;
      const coverage=members.reduce((s,i)=>s+weights[i],0)/total;
      const strength=Math.min(...members.map(i=>weights[i]))/total;
      const rank=coverage + (bassPc===root ? .045 : 0) + .08*strength - (members.length===4 ? .035 : 0);
      const name=pitches[root]+suffix+(root===bassPc?'':'/'+pitches[bassPc]);
      candidates.push({name,coverage,rank});
    }
  }
  candidates.sort((a,b)=>b.rank-a.rank);
  const best=candidates[0];
  return {chord:best?.coverage>=.65?best.name:null,pitches:pcs,bass:pitches[bassPc],
    coverage:round(best?.coverage??0),alternatives:candidates.slice(1,3).map(c=>c.name)};
}
function harmony(p,tracks,[start,end],o) {
  const step=bound(o.step??o.stepTicks,480*p.beats,30,480*12*8,'分析步长'), size=Math.ceil((end-start)/step);
  check(size<=4096,'和声窗口过多，请缩小区间或增大步长');
  const windows=Array.from({length:size},()=>({weights:new Float64Array(12),bass:Infinity}));
  let visits=0;
  for(const t of tracks) for(const n of t.notes) {
    const on=Math.max(n.start,start), off=Math.min(ends(n),end);
    for(let i=Math.floor((on-start)/step);i<size&&start+i*step<off;i++) {
      check(++visits<=2500000,'重叠发声过密，请缩小分析范围');
      const tick=start+i*step, w=windows[i];
      const overlap=Math.min(tick+step,off)-Math.max(tick,on);
      w.weights[n.key%12]+=overlap*(.5+n.velocity/254); w.bass=Math.min(w.bass,n.key);
    }
  }
  return {action:'harmony',range:[start,end],step,tracks:tracks.map(t=>t.name),
    method:'按区间内实响时值和力度加权；最低音作转位提示；不含鼓或音频。coverage 是覆盖权重而非正确率。',
    windows:windows.map(({weights,bass},i)=>({start:start+i*step,end:Math.min(end,start+(i+1)*step),...identify(weights,bass)}))};
}

// One upper note per onset; preserve actual tick spacing and relative accents.
function line(t,start=0,end=Infinity) {
  const hits=t.notes.filter(n=>n.start>=start&&n.start<end).sort((a,b)=>a.start-b.start||b.key-a.key);
  return hits.filter((n,i)=>!i||n.start!==hits[i-1].start);
}
function describe(notes,beats) {
  const diffs=field=>notes.slice(1).map((n,i)=>n[field]-notes[i][field]);
  return {start:notes[0].start,end:ends(notes.at(-1)),pitches:notes.map(n=>n.key),intervals:diffs('key'),
    onsetIntervals:diffs('start'),barOffsets:notes.map(n=>n.start%(beats*480)),durations:notes.map(n=>n.duration),
    velocities:notes.map(n=>n.velocity),rests:notes.slice(1).map((n,i)=>n.start-ends(notes[i]))};
}
function matchScore(q,notes,i) {
  const size=q.pitches.length;
  const stretch=(notes[i+size-1].start-notes[i].start)/(q.onsetIntervals.reduce((a,b)=>a+b,0));
  let exact=0, melodic=0, rhythm=0, duration=0, accents=0;
  for(let j=0;j<size;j++) {
    const n=notes[i+j];
    const d=q.durations[j]*stretch;
    duration+=Math.min(n.duration,d)/Math.max(n.duration,d);
    if(!j) continue;
    const prev=notes[i+j-1], interval=n.key-prev.key, wanted=q.intervals[j-1];
    if(interval===wanted) exact++;
    melodic+=interval===wanted ? 1 : Math.sign(interval)===Math.sign(wanted) ? .5/(1+Math.abs(interval-wanted)/2) : 0;
    const actual=n.start-prev.start, target=q.onsetIntervals[j-1]*stretch;
    rhythm+=Math.min(actual,target)/Math.max(actual,target);
    accents+=1-Math.min(1,Math.abs(n.velocity-prev.velocity-q.velocities[j]+q.velocities[j-1])/40);
  }
  const pitch=melodic/(size-1), timing=rhythm/(size-1);
  return {score:round(.65*pitch+.22*timing+.08*duration/size+.05*accents/(size-1)),
    exactIntervals:exact,timing:round(timing),stretch:round(stretch),transpose:notes[i].key-q.pitches[0]};
}

async function library(workspace,o,visit) {
  check(path.isAbsolute(workspace),'历史检索需要工作区绝对路径');
  const root=path.join(workspace,'作品'), max=bound(o.maxFiles,100,1,500,'文件上限');
  const state={root,scanned:0,matchedFiles:0,indexed:0,skipped:0,linksSkipped:0,partial:false,errors:[]};
  const errors=(file,e)=>{state.skipped++;if(state.errors.length<12) state.errors.push({file,error:e.message});};
  const r=await lstat(root).catch(e=>{if(e.code!=='ENOENT')throw e});if(!r)return state;check(r.isDirectory(),'作品目录不可为链接');
  const dirs=[root],files=[];
  while(dirs.length) {
    const dir=dirs.shift();
    try {
      for await(const e of await opendir(dir)) {
        if(++state.scanned>20000) {state.partial=true;dirs.length=0;break;}
        if(e.isSymbolicLink()) {state.linksSkipped++;continue;}
        if(e.name.startsWith('.')) continue;
        if(o.ignoreRevisions && /^(?:v\d+-[a-f0-9]{8}|source-[\da-f-]+)\.json$/i.test(e.name) && ['工程','试验','EAC Music'].includes(path.basename(path.dirname(dir)))) continue;
        const file=path.join(dir,e.name);
        if(e.isDirectory()) {dirs.push(file);continue;}
        if(!e.isFile()||!/(?:\.eamusic|\.svip3|\.midi?|\.json)$/i.test(file)) continue;
        if(o.query&&!path.relative(root,file).toLowerCase().includes(String(o.query).toLowerCase())) continue;
        const st=await lstat(file);
        if(!st.isFile()) continue;
        files.push({file,mtimeMs:st.mtimeMs,size:st.size});
      }
    } catch(e){errors(dir,e);state.partial=true;}
  }
  files.sort((a,b)=>Number(/\.json$/i.test(a.file))-Number(/\.json$/i.test(b.file)) || b.mtimeMs-a.mtimeMs || a.file.localeCompare(b.file));
  state.matchedFiles=files.length; let bytes=0;
  for(const file of files) {
    if(state.indexed>=max||bytes+file.size>128*1024*1024){state.partial=true;break;}
    bytes+=file.size;
    try {
      const p=await importScore(file.file,{maxBytes:file.size});
      if(visit(p,file)===false) {state.partial=true;break;}
      state.indexed++;
    } catch(e){errors(file.file,e);}
  }
  return state;
}

async function history(o) {
  const works=[];
  const scope=await library(o.workspace,o,(p,f)=>{
    works.push({path:f.file,modified:new Date(f.mtimeMs).toISOString(),title:p.title,bpm:p.bpm,beats:p.beats,bars:p.bars,
      tracks:p.tracks.map(t=>({name:t.name,kind:t.kind,notes:t.notes.length})),warnings:p.warnings?.length??0});
  });
  return {action:'history',...scope,works,method:'即时只读索引；按文件列出版本，不合并同曲，不解析音频。跳过隐藏目录、链接和无法辨认的文件。'};
}

async function motif(p,tracks,[start,end],o) {
  const t=tracks.find(t=>t.kind==='vocal')??tracks[0], src=line(t,start,end);
  const count=bound(o.notes??o.length,Math.min(8,src.length),3,64,'动机音符数');
  check(src.length>=count,'所选区间内的起音数不足');
  const query=describe(src.slice(0,count),p.beats), matches=[], limit=bound(o.limit,10,1,100,'结果数');
  const report={action:'motif',track:t.name,count,query,matches,examinedTracks:0,windows:0,partial:false,
    method:'取所选区间前 N 个起音、同刻取最高音。移调后比较音程、相对起音间距、时值与力度差。每轨返回最接近的一处；这是候选排序，不是抄袭概率。未命中不能排除相似。'};
  function compare(other,{file},same=false) {
    const candidates=select(melodic(other),file===o.comparePath?o.compareTrack:null);
    for(const cand of candidates) {
      if(o.sameKind&&cand.kind!==t.kind) continue;
      const notes=line(cand);let best=null;
      report.examinedTracks++;
      for(let i=0;i+count<=notes.length;i++) {
        if(same&&cand===t&&notes[i].start<=src[count-1].start&&notes[i+count-1].start>=src[0].start) continue;
        if((report.windows+1)*count>15000000){report.partial=true;return false;}
        report.windows++;
        const metric=matchScore(query,notes,i);
        if(!best||metric.score>best.score) best={...metric,i};
      }
      if(best) {
        const {i,...metric}=best;
        matches.push({...metric,path:file,title:other.title,track:cand.name,kind:cand.kind,...describe(notes.slice(i,i+count),other.beats),
          following:notes.slice(i+count,i+count+4).map((n,j)=>n.key-notes[i+count+j-1].key)});
        matches.sort((a,b)=>b.score-a.score||b.exactIntervals-a.exactIntervals);
        if(matches.length>limit) matches.pop();
      }
    }
  }
  if(o.comparePath) compare(await importScore(o.comparePath),{file:o.comparePath});
  else {
    if(o.includeCurrent!==false) compare(p,{file:null},true);
    if(o.workspace&&!report.partial) {
      report.library=await library(o.workspace,o,compare);
      report.partial ||= report.library.partial;
    }
  }
  return report;
}

export async function research(p,o={}) {
  if(o.action==='history') return history(o);
  validate(p);
  const length=p.bars*p.beats*480, span=o.range??[0,length];
  check(Array.isArray(span)&&span.length===2&&span.every(Number.isInteger)&&span[0]>=0&&span[0]<span[1]&&span[1]<=length,'分析范围应为工程内的 [起点,终点) tick');
  const tracks=select(melodic(p),o.track);check(tracks.length,'没有可分析的有调音符');
  if(o.action==='harmony') return harmony(p,tracks,span,o);
  if(o.action==='motif') return motif(p,tracks,span,o);
  throw Error('分析模式应为 harmony、motif 或 history');
}
