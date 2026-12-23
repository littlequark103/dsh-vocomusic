// Descriptive statistics of written notes, not a synthesizer or a style gate.
import {selectRows} from './expression.js'
import {assert} from './score.js'

const round=n=>Math.round(n*1000)/1000
function summary(values){
  if(!values.length)return {count:0}
  const data=values.slice().sort((a,b)=>a-b)
  const q=f=>{
    const i=f*(data.length-1),j=Math.floor(i)
    return round(data[j]+(data[Math.ceil(i)]-data[j])*(i-j))
  }
  return {count:data.length,min:data[0],p10:q(.1),median:q(.5),p90:q(.9),max:data.at(-1),mean:round(data.reduce((s,n)=>s+n,0)/data.length)}
}
function pitch(values,bands){
  if(!values.length)return {count:0}
  const abs=values.map(Math.abs)
  return {...summary(values),absolute:summary(abs),zero:values.filter(v=>v===0).length,
    withinCents:Object.fromEntries(bands.map(b=>[b,abs.filter(v=>v<=b).length]))}
}
export function measureScore(p,a){
  const {t,selected}=selectRows(p,a)
  const bands=a.bands??[5,10,20,50,100],{limit=12,offset=0}=a
  assert(Array.isArray(bands)&&bands.length<=24&&bands.every(b=>Number.isFinite(b)&&b>=0&&b<=1200),'bands 为 0–1200 音分的数组，最多 24 项')
  assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=128&&Number.isSafeInteger(offset)&&offset>=0,'limit 1–128，offset 从 0 起')
  assert(['summary','notes'].includes(a.detail??'summary'),'detail 仅支持 summary 或 notes')
  const all=[],inside=[],span=[],first=[],last=[],gaps=[],jumps=[],velocities=[],lengths=[],keys=[],items=[]
  let withCurve=0,constant=0,previous
  for(const [i,row] of selected.entries()){
    const {n,start,end}=row,pts=n.bend||[],v=pts.map(pt=>pt[1])
    const gap=previous&&previous.i===row.i-1?round((start-previous.end)*1000):null
    if(gap!=null){gaps.push(gap);jumps.push(n.key-previous.n.key)}
    previous=row
    const ms=round((end-start)*1000)
    velocities.push(n.velocity);lengths.push(ms);keys.push(n.key)
    let excursion=null
    if(pts.length){
      withCurve++;excursion=round(Math.max(...v)-Math.min(...v));span.push(excursion)
      if(v.every(x=>x===v[0]))constant++
      first.push(v[0]);last.push(v.at(-1))
      for(const [tick,cents] of pts){all.push(cents);if(tick>0&&tick<n.duration-1)inside.push(cents)}
    }
    if(a.detail==='notes'&&i>=offset&&items.length<limit)items.push({noteId:n.id,lyric:n.lyric,key:n.key,velocity:n.velocity,ms,gapMs:gap,points:pts.length,spanCents:excursion,first:pts[0],last:pts.at(-1),tailCents:n.tail_cents})
  }
  const result={id:p.id,revision:p.revision,track:t.id,total:selected.length,scope:'所选整音符；原谱 MIDI，未合成。bend 按控制点统计；内部点 0 < tick < 时长−1。空曲线不计为零。',
    key:summary(keys),velocity:summary(velocities),durationMs:summary(lengths),adjacentGapMs:summary(gaps),intervalSemitones:summary(jumps),
    withCurve,constant,points:pitch(all,bands),interior:pitch(inside,bands),spanCents:summary(span),firstCents:summary(first),lastCents:summary(last)}
  if(a.detail==='notes')Object.assign(result,{items,offset,next:offset+items.length<selected.length?offset+items.length:null})
  return result
}
