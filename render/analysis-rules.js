import {RATE} from './audio.js';

const ms=n=>Math.round(n*RATE/1000);
const round=n=>Math.round(n*1000)/1000;
const powerDb=p=>p>0?round(10*Math.log10(p)):null;
const lead=/主奏|独奏|领奏|唢呐|二胡|笛子|竹笛|小提琴|\b(?:lead|solo|suona|erhu|dizi)\b/i;
const instruments=[
  ['古筝',/古筝|\bguzheng\b/i],['古琴',/古琴|\bguqin\b/i],['唢呐',/唢呐|\bsuona\b/i],
  ['二胡',/二胡|\berhu\b/i],['琵琶',/琵琶|\bpipa\b/i],['笛子',/笛子|竹笛|\bdizi\b/i],
  ['大锣',/大锣|\bgong\b/i],['弦乐',/弦乐|提琴|\bstrings?\b/i],
  ['吉他',/吉他|guitar|\bagml\b/i,'guitar'],['贝斯',/贝斯|贝司|\bbass\b|\babpl\b/i,'bass'],
  ['钢琴',/钢琴|piano/i,'keys'],['鼓组',/鼓组|架子鼓|\bdrums?\b/i,'drums'],
  ['歌声',/人声|主唱|歌声|\bvocals?\b/i,'vocal']
];

// The score is already in memory. Only retain events inside the requested audio range.
// Merge simultaneous pitches before looking for gaps: releasing one chord tone isn't a rest.
export function prepareScore(track,{clock,from,to}){
  const label=[track.name,track.instrument,track.role].map(x=>String(x??'').slice(0,120)).join(' ');
  const notes=[],windows=[];
  let bent=false;
  for(const n of track.notes||[]){
    const start=clock(n.start),end=clock(n.start+n.duration);
    if(end<=from||start>=to)continue;
    notes.push({start,end,key:n.key+(track.transpose||0),velocity:n.velocity});
    if(n.tail_cents || (!bent && n.bend?.some(([,v])=>v!==0)))bent=true;
  }
  notes.sort((a,b)=>a.start-b.start||a.key-b.key);
  const isLead=lead.test(label),vocal=track.kind==='vocal'||track.role==='vocal';
  const automated=track.automation?.some(([tick,v],i,points)=>i>0 && v!==points[i-1][1] &&
    clock(tick)>from && clock(points[i-1][0])<to);
  const score={track,label,notes,windows,isLead,vocal,bent,automated,run:0};
  if(track.kind==='drums'||track.clips?.length)return score;
  let until=-Infinity,run=0,previous=-Infinity;
  for(let i=0;i<notes.length;){
    const {start}=notes[i];
    let end=notes[i++].end;
    while(i<notes.length && notes[i].start===start)end=Math.max(end,notes[i++].end);
    const next=notes[i]?.start??to;
    if(start-until>=ms(105) && until>=from){
      windows.push({type:'rest',start:until+Math.min(ms(120),Math.floor((start-until)/2)),end:start-ms(15),power:0});
    }
    if(start>=from && end-start<=ms(230) && next-start>=ms(45) && start>=until){
      run=start-previous<=ms(330)?run+1:1;
      previous=start;
      score.run=Math.max(run,score.run);
      const cut=Math.min(start+ms(40),end);
      windows.push({type:'attack',start,end:cut,power:0});
      if(Math.min(end,next)-cut>=ms(20))windows.push({type:'body',start:cut,end:Math.min(end,next),power:0});
    }else run=0;
    until=Math.max(until,end);
  }
  return score;
}

// Similarity is a bounded probe, not an all-sample correlation matrix. Use the stronger
// channel from each strip so two copies panned hard apart are still comparable.
function correlation(a,b){
  let xy=0,xx=0,yy=0,x=0,y=0,active=0;
  const n=a.length;
  for(let i=0;i<n;i++){
    const u=a[i],v=b[i];
    x+=u;y+=v;xx+=u*u;yy+=v*v;xy+=u*v;
    if(Math.abs(u)>.0001 && Math.abs(v)>.0001)active++;
  }
  if(active<16)return null;
  const px=xx-x*x/n,py=yy-y*y/n;
  return px>xx*.001 && py>yy*.001?round((xy-x*y/n)/Math.sqrt(px*py)):null;
}
function noteMatch(a,b){
  const n=Math.max(a.length,b.length);
  if(!n || Math.min(a.length,b.length)<n*.8)return null;
  let same=0,dynamics=0,octave=0;
  for(let i=0,j=0;i<a.length && j<b.length;){
    const u=a[i],v=b[j],delta=u.start-v.start;
    if(delta < -ms(35)){i++;continue}
    if(delta > ms(35)){j++;continue}
    const len=u.end-u.start,len2=v.end-v.start;
    if(Math.abs(len-len2)<=Math.max(ms(35),.2*Math.max(len,len2))){
      if(u.key===v.key){same++;if(u.velocity===v.velocity)dynamics++}
      if(Math.abs(u.key-v.key)===12)octave++;
    }
    i++;j++;
  }
  return {noteSimilarity:round(same/n),sameVelocity:round(dynamics/n),octaveSimilarity:round(octave/n),notes:n};
}
function doubles(channels,tracks,warn){
  // At the renderer limit (64 tracks): <= 2016 x 2048 probes, independent of audio length.
  // Each ordered note sequence is scanned at most 63 times and never cross-joined.
  for(let i=0;i<channels.length;i++){
    if(tracks[i].silent)continue;
    const a=channels[i];
    for(let j=0;j<i;j++){
      if(tracks[j].silent)continue;
      const b=channels[j],corr=correlation(a.wave,b.wave),match=noteMatch(a.score.notes,b.score.notes);
      const ids=[tracks[j].id,tracks[i].id],details={correlation:corr,...match};
      if(Math.abs(corr)>=.985){
        warn('duplicate-wave',corr<0?'波形近反相，合成单声道时可能相消。':'波形近同相，若想做真双轨，请核对是否只改了音量或声像。',ids,details);
      }else if(match && match.noteSimilarity>=.9 && (match.notes>=4 || (match.sameVelocity===1 && a.score.track.kind===b.score.track.kind))){
        warn('similar-notes','起点、时值和音高高度相似，请区分有意叠奏与复制的双轨。',ids,details);
      }else if(match?.octaveSimilarity>=.9 && match.notes>=4 && [a,b].some(m=>m.score.track.kind==='bass')){
        warn('bass-octave','贝斯与另一声部持续同节奏相差八度，请核对低八度是否需要让位。',ids,details);
      }
    }
  }
}

function performance(m,track,{from},gain,warn){
  const {notes,isLead,bent,automated,run,windows}=m.score;
  const ids=[track.id];
  if(isLead && notes.length && !bent && !automated){
    warn('lead-expression','主奏谱面未见非零弯音或变化的音量自动化；请听长音与句间力度，按需补表情。',ids,{notes:notes.length});
  }
  let rests=0,attacks=0,bodies=0,attackPower=0,restPower=0,bodyPower=0,worst=null;
  for(const w of windows){
    const power=w.power*gain*gain/(w.end-w.start);
    if(w.type==='attack'){attacks++;attackPower+=power;continue}
    if(w.type==='body'){bodies++;bodyPower+=power;continue}
    rests++;restPower+=power;
    if(!worst || power>worst.power)worst={start:w.start,end:w.end,power};
  }
  if(rests){
    track.restDb=powerDb(restPower/rests);
    const db=powerDb(worst.power);
    if(db!==null && db>Math.max(-48,track.rmsDb-12)){
      warn('rest-tail','谱面休止中仍有明显能量，请听延音、延迟或混响是否填满留白。',ids,
        {start:(worst.start-from)/RATE,end:(worst.end-from)/RATE,rmsDb:db,rests});
    }
  }
  if(attacks){
    track.attackDb=powerDb(attackPower/attacks);
    if(bodies)track.bodyDb=powerDb(bodyPower/bodies);
    track.shortRun=run;
    if(run>=8 && track.attackDb!==null){
      warn('short-attacks','连续短音起音密集，请核对拨弦轮廓和休止，避免拖成持续音。',ids,
        {run,attackDb:track.attackDb,bodyDb:track.bodyDb??null,restDb:track.restDb??null});
    }
  }
}

function instrumentCheck(section,channels,warn){
  if(section.combined || /无伴奏|无主唱|无人声|纯伴奏|去掉|静音|休止|不含|without/i.test(section.name))return;
  for(const [name,pattern,kind] of instruments){
    if(!pattern.test(section.name) || section.name.includes('无'+name))continue;
    const ids=[];
    let found=false;
    for(const [i,{score}] of channels.entries()){
      if(!pattern.test(score.label) && !(kind && (score.track.kind===kind || score.track.role===kind)))continue;
      const t=section.tracks[i];
      ids.push(t.id);
      if(!t.silent && t.peakDb>-65)found=true;
    }
    if(!found)warn('missing-instrument',`段落点名${name}，所选混音中未识别到对应的活动轨；请核对命名、静音和选轨。`,ids.slice(0,4),
      {instrument:name,section:section.name,start:section.start,end:section.end});
  }
}

function overlap(a,b){
  let active=0,both=0;
  for(let i=0;i<a.activity.length;i++){
    if(a.activity[i]>(a.l+a.r)*.0005){
      active++;
      if(b.activity[i]>(b.l+b.r)*.0005)both++;
    }
  }
  return active?both/active:0;
}
function masking(section,index,channels,gain,warn){
  // Find the two strongest strips per band. Never compare every sample or every pair per section.
  for(const band of ['low','mid']){
    const parts=channels.map(m=>m.parts[index]);
    let first=-1,second=-1;
    for(const [i,p] of parts.entries()){
      if(first<0||p[band]>parts[first][band]){second=first;first=i}
      else if(second<0||p[band]>parts[second][band])second=i;
    }
    if(second<0)continue;
    for(const [i,a] of parts.entries()){
      const {track,vocal,isLead}=channels[i].score;
      if(band==='low'?track.kind!=='bass':!(vocal||isLead))continue;
      const j=i===first?second:first,b=parts[j];
      if(a[band]<.1*(a.l+a.r) || b[band]<a[band]*.8 || a[band]*gain*gain<2*a.n*1e-6)continue;
      const fraction=overlap(a,b);
      if(fraction<.5)continue;
      const target=band==='low'?'贝斯低频':'前景中频';
      warn('masking',`${target}与另一轨能量接近或被盖过，请在段落内复听是否需要让位。`,[track.id,channels[j].score.track.id],
        {section:section.name,start:section.start,end:section.end,band,overlap:round(fraction),deltaDb:powerDb(b[band]/a[band])});
    }
  }
}

export function diagnose(report,channels,ctx,gain){
  const {tracks,master,sections}=report;
  const groups=new Map();
  let warningCount=0;
  function warn(code,message,tracks,details={}){
    warningCount++;
    if(!groups.has(code))groups.set(code,[]);
    const examples=groups.get(code);
    if(examples.length<6)examples.push({code,message,tracks,...details});
  }
  function checkLevels(m,ids){
    if(m.silent){warn('silent','所选区间为静音或近静音，请核对选区与路由。',ids);return}
    if(m.preTrimPeakDb>=-.5)warn('near-peak','共用衰减前样本峰值接近或超过满刻度，请检查增益余量。',ids,{preTrimPeakDb:m.preTrimPeakDb});
    if(m.stereo.correlation<-.35)warn('phase','左右声道负相关，请折叠为单声道核对相消。',ids,{correlation:m.stereo.correlation});
    if(ctx.to===ctx.total && report.duration>=.1 && m.edgeDb!==null && m.edgeDb>-48 && m.tailDb>-45){
      warn('tail','工程末尾仍有明显声音，请检查是否截断尾音。',ids,{tailDb:m.tailDb,edgeDb:m.edgeDb});
    }
  }
  checkLevels(master,[]);
  for(const [i,t] of tracks.entries()){
    checkLevels(t,[t.id]);
    if(!t.silent)performance(channels[i],t,ctx,gain,warn);
  }
  doubles(channels,tracks,warn);
  for(const [i,s] of sections.entries()){
    instrumentCheck(s,channels,warn);
    masking(s,i,channels,gain,warn);
  }
  // Keep different issues visible even when dozens of strips share the same symptom.
  const warnings=[];
  for(let i=0;i<6;i++)for(const group of groups.values())if(group[i] && warnings.length<32)warnings.push(group[i]);
  return {warnings,warningCount};
}
