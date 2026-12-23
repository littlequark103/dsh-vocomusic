// Score evidence only. No render, filesystem or project mutation.
import {cautionFields} from '../manual.js'
const Q=480, end=n=>n.start+n.duration, round=x=>Math.round(x*1000)/1000
function clock(p){
  const points=[{tick:0,bpm:p.bpm,s:0}]
  for(const c of p.tempo||[]){
    const old=points.at(-1)
    if(!(c.tick>old.tick&&c.bpm>0))throw Error('变速表无效')
    points.push({...c,s:old.s+(c.tick-old.tick)/(8*old.bpm)})
  }
  return tick=>{
    let l=0,r=points.length
    while(r-l>1){const i=(l+r)>>1;if(points[i].tick<=tick)l=i;else r=i}
    const c=points[l];return c.s+(tick-c.tick)/(8*c.bpm)
  }
}
function vocals(all,sec,emit){
  const words=[]
  for(const [i,n] of all.entries()){
    const prev=all[i-1],length=round(sec(end(n))-sec(n.start))
    if(prev&&end(prev)>n.start)emit('vocalOverlap',n.start,'单声部歌声叠音；检查音尾或拆轨。','warning')
    if(!n.lyric?.trim())emit('missingLyric',n.start,'缺少字音，先核实歌词和延音。','warning')
    if(length<.08||length>12)emit('duration',n.start,`单音 ${length} 秒，核对目标引擎的时长限制。`,'warning')
    if(n.consonant>=n.duration)emit('consonant',n.start,'声母占满音符，韵腹没有余量。','warning')
    if(n.lyric==='-'){
      if(words.length&&prev&&end(prev)===n.start)words.at(-1).stop=end(n)
      else emit('orphanTie',n.start,'延音未紧接字音；核对断点，不擅添衬字。','warning')
    }else words.push({start:n.start,stop:end(n),key:n.key})
  }
  let first=0,repeated=1,longest=0,tails=[]
  for(const [i,w] of words.entries()){
    const duration=w.stop-w.start, seconds=round(sec(w.stop)-sec(w.start))
    if(seconds>=5)emit('longVowel',w.start,`同字含延音 ${seconds} 秒；用目标声库独听后段，查断声、归韵与气口。`)
    if(i>first){
      const leap=Math.abs(w.key-words[i-1].key)
      repeated=leap===0?repeated+1:1
      if(repeated===7)emit('reciting',w.start,'连续七字同起音高。若非念唱，试把信息重音移至句中并变换走向。')
      if(leap>12)emit('leap',w.start,`相邻字起音跳进 ${leap} 半音，复查换声和字头。`)
    }
    if(i+1===words.length||words[i+1].start-w.stop>=Q/2){
      const span=round(sec(w.stop)-sec(words[first].start))
      if(span>=10&&i>first)emit('breath',words[first].start,`约 ${span} 秒未见半拍气口；按词组检查连唱，必要时让乐器接话。`)
      if(i-first>=2&&duration>=Q&&duration>longest)tails.push(w.start);else tails=[]
      if(tails.length===3)emit('longTails',w.start,'连续三处推测句尾均最长且至少一拍。试短收叙述字，保留下句起点。')
      first=i+1;repeated=1;longest=0
    }else longest=Math.max(longest,duration)
  }
  return words
}

export function review(p,options={}){
  if(!Array.isArray(p?.tracks)||!(p.bpm>0&&p.beats>0&&p.bars>0))throw Error('需要 v0.2 工程对象')
  const bar=p.beats*Q,total=bar*p.bars,range=options.range??[0,total],limit=options.limit??20
  if(!Array.isArray(range)||range.length!==2||!range.every(Number.isInteger)||range[0]<0||range[1]>total||range[0]>=range[1])throw Error('区间须为绝对 tick [start,end)')
  if(!Number.isInteger(limit)||limit<1)throw Error('limit 应为正整数')
  const [a,b]=range,sec=clock(p),tracks=[],warnings=[],tips=[],cap=Math.min(limit,80)
  let count=0,notes=0
  const selected=p.tracks.filter(t=>options.trackId==null||t.id===options.trackId)
  if(options.trackId!=null&&!selected.length)throw Error('未找到指定轨道')
  const inRange=n=>n.start>=a&&n.start<b
  const singers=[]
  for(const t of selected){
    const perCode=new Map()
    const emit=(code,tick,message,level='tip',extra={})=>{
      if(tick<a||tick>=b)return
      count++
      const seen=perCode.get(code)||0
      if(seen>=3)return
      perCode.set(code,seen+1)
      const list=level==='warning'?warnings:tips
      if(list.length<cap)list.push({code,level,trackId:t.id,tick,bar:1+Math.floor(tick/bar),beat:round(1+tick%bar/Q),second:round(sec(tick)),message,...extra})
    }
    const all=[...(t.notes||[])].sort((x,y)=>x.start-y.start),part=all.filter(inRange)
    const stats={trackId:t.id,kind:t.kind,notes:part.length,locked:!!t.locked,mute:!!t.mute,solo:!!t.solo,
      protectedNotes:part.filter(n=>t.locked||n.locked).length,cautionNotes:part.filter(n=>cautionFields(n).length).length}
    tracks.push(stats);notes+=part.length
    if(t.kind==='audio'){stats.clips=(t.clips||[]).filter(c=>sec(c.start)<sec(b)&&sec(c.start)+c.length>sec(a)).length;continue}
    if(!part.length)continue
    const keys=part.map(n=>n.key+(t.transpose||0))
    if(t.kind!=='drums')stats.pitch=[Math.min(...keys),Math.max(...keys)]
    if(t.kind==='vocal'){
      const words=vocals(all,sec,emit).filter(inRange)
      stats.words=words.length
      stats.opening={ticks:words.slice(0,8).map(w=>w.start),intervals:words.slice(1,8).map((w,i)=>w.key-words[i].key)}
      const attacks=new Map(part.filter(n=>n.lyric&&n.lyric!=='-').map(n=>[n.start,n.lyric]))
      for(const peer of singers){
        let run=0,start=0
        for(const [tick,text] of attacks){
          const other=peer.attacks.get(tick)
          if(other&&other!==text&&(!run||tick-start<=bar*2)){if(!run)start=tick;run++}else run=0
          if(run===4){emit('parallelTexts',start,'两轨连续四次同刻起不同字，试交替接话或统一副歌唱词。','tip',{otherTrackId:peer.id});break}
        }
      }
      singers.push({id:t.id,attacks})
    }else{
      if(part.length>=16&&part.every(n=>n.velocity===part[0].velocity))emit('flatVelocity',part[0].start,'力度完全相同。若目标为真人演奏，可区分触键重心和弱拍；程序化律动可保留。')
      const last=new Map()
      for(const n of part){
        if(last.get(n.key)>n.start)emit('sameKeyOverlap',n.start,'同键叠音，核对重触与释放。')
        last.set(n.key,Math.max(end(n),last.get(n.key)||0))
      }
      const box=t.instrument==='abpl'?[28,64]:t.instrument==='agml'?[40,76]:null
      const out=box&&part.find((_,i)=>keys[i]<box[0]||keys[i]>box[1])
      if(out)emit('ampleRange',out.start,`本机 Ample ${t.instrument.toUpperCase()} 实响 ${out.key+(t.transpose||0)} 超出已测 ${box.join('–')}；不要自动移调。`,'warning')
    }
  }
  const findings=warnings.concat(tips).slice(0,cap)
  return {scope:'仅按谱面起音统计（含静音轨），不读取音频、未听评。半拍空隙推测分句；连字符并入前字。技术警示供核对，风格提示可忽略；不作艺术评分、不阻断文件交付。',
    summary:{range:[a,b],seconds:round(sec(b)-sec(a)),notes,tracks:tracks.length,findings:count},tracks,findings,omitted:count-findings.length}
}
