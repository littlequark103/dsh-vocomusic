// Local, read-only observations. Analysis candidates are projected into the
// project clock for navigation only; they are never committed as a score.
import fs from 'node:fs'
import {join} from 'node:path'
import {uid} from './base.js'
import {assert,rangeOf,resolveTrack} from './score.js'
import {workDir} from './assets.js'
import {selectRows} from './expression.js'
import {liveClock} from './shell/live.js'
import {worker} from './perception/host.js'
import {readEvidence} from './perception/pipeline.js'
import {auditionLocal} from './inspect-audio.js'

const round=v=>Math.round(v*10000)/10000
const end=n=>n.start+n.duration
const text=ns=>ns.map(n=>n.lyric==='-'?'':n.lyric||'').join('').slice(0,120)
function page(array,{limit=8,offset=0}){
  assert(Number.isInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=128,'offset 从 0 开始，limit 为 1–128')
  const items=array.slice(offset,offset+limit)
  return {total:array.length,offset,items,next:offset+items.length<array.length?offset+items.length:null}
}
function distribution(values){
  if(!values.length)return {count:0}
  const v=values.slice().sort((a,b)=>a-b),abs=v.map(Math.abs).sort((a,b)=>a-b)
  const q=(a,f)=>{const x=f*(a.length-1),i=Math.floor(x);return round(a[i]+(a[Math.ceil(x)]-a[i])*(x-i))}
  return {count:v.length,min:round(v[0]),max:round(v.at(-1)),median:q(v,.5),absP90:q(abs,.9),zero:v.filter(x=>!x).length}
}

function projectDraft(report,clock){
  if(!report?.notes?.length)return
  const notes=[],tick=x=>Math.round(clock.tickAt(x/(report.bpm*8)))
  const phrases=(report.phrases||[]).filter(row=>!row.unaligned&&row.text)
  let phrase=0
  for(const [index,n] of report.notes.entries()){
    const start=tick(n.start),duration=tick(end(n))-start
    if(duration<=0)continue
    while(phrase+1<phrases.length&&phrases[phrase+1].start<=n.start/(report.bpm*8)+.001)phrase++
    const bend=n.bend?.map(([dt,c])=>[tick(n.start+dt)-start,c])
    const estimate={confidence:n.confidence,reviewRequired:n.reviewRequired,phrase:phrases.length?phrase+1:undefined}
    notes.push({...n,id:`candidate-${index+1}`,noteIndex:index,start,duration,bend,estimate})
  }
  return {id:'analysis-draft',name:'分析候选（未写入）',kind:'vocal',notes}
}

function chooseTrack(p,a){
  if(a.track==='analysis-draft'&&!p.tracks.some(t=>t.id===a.track))return
  if(a.track)return resolveTrack(p,a.track)
  if(a.noteId)return p.tracks.find(t=>t.notes.some(n=>n.id===a.noteId))
  const singing=p.tracks.filter(t=>t.kind==='vocal'&&t.notes.length)
  if(singing.length>1){
    const exact=singing.find(t=>t.name==='主唱')
    if(exact)return resolveTrack(p,'主唱')
    assert(!a.lyric&&!a.phrase&&!a.section&&a.action==='audition','多个歌声轨，请用 track 指定要观察的声部')
    return
  }
  return singing[0]||p.tracks.find(t=>t.notes.length)
}

function selection(p,a,t,clock){
  const anchored=a.lyric!=null||a.phrase!=null||a.section!=null||a.noteId!=null
  assert(a.occurrence==null||a.lyric,'occurrence 需要配合 lyric')
  let range,chosen
  if(anchored||(!a.range&&!a.rangeSeconds&&t?.notes.length)){
    assert(t&&t.kind!=='audio','没有匹配的乐谱轨，请按秒定位或先转录')
    const {matches,selected}=selectRows({...p,tracks:[t]},{...(anchored?a:{phrase:1}),track:t.id})
    assert(!(matches>1&&a.occurrence==null),`命中 ${matches} 处，请指定 occurrence（从 1 开始）`)
    assert(selected.length,'没有匹配的音符；检查轨道、歌词、出现次数或分析候选')
    chosen=selected.map(r=>r.n)
    range=[chosen[0].start,chosen.reduce((v,n)=>Math.max(v,end(n)),0)]
    if(!anchored&&clock.seconds(range[1])-clock.seconds(range[0])>60){
      range[1]=clock.tickAt(clock.seconds(range[0])+15);chosen=undefined
    }
  }else if(a.rangeSeconds!=null){
    const s=a.rangeSeconds
    assert(!a.range&&Array.isArray(s)&&s.length===2&&s.every(Number.isFinite)&&s[0]>=0&&s[0]<s[1]&&s[1]<=clock.duration+.001,'请指定工程内非空 rangeSeconds，不与 range 混用')
    range=s.map(clock.tickAt)
  }else if(a.range!=null)range=rangeOf(p,a.range)
  else range=[0,clock.tickAt(15)]
  const bars=a.contextBars??0
  assert(Number.isInteger(bars)&&bars>=0&&bars<=8,'contextBars 为 0–8')
  const pad=bars*p.beats*480
  const lo=clock.seconds(range[0]-pad),hi=clock.seconds(range[1]+pad)
  assert(hi>lo&&hi-lo<=60.00001,'局部观察最长 60 秒，请缩小区间或 contextBars')
  const notes=t?.notes||[]
  const selected=chosen||notes.filter(n=>n.start<range[1]&&end(n)>range[0])
  const local=pad?notes.filter(n=>n.start<range[1]+pad&&end(n)>range[0]-pad):selected
  const i=selected.length?notes.indexOf(selected[0]):notes.findIndex(n=>n.start>=range[0]),at=i<0?notes.length:i
  const after=at+selected.length
  return {lo,hi,range,selected,local,context:{before:text(notes.slice(Math.max(0,at-12),at)),selected:text(selected),after:text(notes.slice(after,after+12))}}
}

// Candidate ranking compares equal-note windows, allowing a global key change
// and tempo scaling. Return the alignment and differences, not a correction.
function compareMelody(ctx){
  const {a,p,t,clock,selected:A}=ctx
  assert(A.length&&A.length<=128,'请指定包含 1–128 个音符的参考乐句')
  assert(t.notes.every((n,i,ns)=>!i||end(ns[i-1])<=n.start),'逐音比较只支持单声部旋律')
  const explicit=[a.rangeB,a.phraseB,a.occurrenceB].filter(x=>x!=null).length
  assert(explicit<=1,'请只指定 rangeB、phraseB 或 occurrenceB 之一')
  const span=ns=>end(ns.at(-1))-ns[0].start
  const spanA=span(A)
  const describe=ns=>({lyric:text(ns),range:[ns[0].start,end(ns.at(-1))],seconds:[round(clock.seconds(ns[0].start)),round(clock.seconds(end(ns.at(-1))))],notes:ns.length})
  function measure(B,detail){
    const spanB=span(B),shifts=A.map((n,i)=>B[i].key-n.key)
    const sorted=shifts.slice().sort((a,b)=>a-b),left=sorted[(sorted.length-1)>>1],right=sorted[sorted.length>>1]
    const shift=Math.abs(left)<=Math.abs(right)?left:right
    let pitch=0,rhythm=0,peak=0
    const diffs=[]
    for(let i=0;i<A.length;i++){
      const x=A[i],y=B[i],d=shifts[i]-shift
      const dt=(y.start-B[0].start)*spanA/spanB-(x.start-A[0].start)
      const len=y.duration*spanA/spanB-x.duration
      pitch+=Math.abs(d);rhythm+=Math.abs(dt)+Math.abs(len)
      if(Math.abs(d)>Math.abs(shifts[peak]-shift))peak=i
      if(detail)diffs.push({index:i+1,a:x.id,b:y.id,keys:[x.key,y.key],residualSemitones:d,onsetDeltaTicks:round(dt),durationDeltaTicks:round(len)})
    }
    const pitchMae=round(pitch/A.length),rhythmMaeTicks=round(rhythm/(2*A.length))
    return {shift,pitchMae,rhythmMaeTicks,largest:{index:peak+1,semitones:shifts[peak]-shift},distance:round(pitchMae+rhythmMaeTicks/480),diffs:detail?diffs:undefined}
  }
  const common={reference:describe(A),method:'按音符顺序比较；扣除中位移调、按总 tick 等比对齐。距离=平均绝对半音差+平均起点/时值偏差(拍)。不改谱。'}
  if(explicit){
    assert(a.occurrenceB==null||a.lyric,'occurrenceB 需指定 lyric')
    const args=a.rangeB!=null?{range:a.rangeB}:a.phraseB!=null?{phrase:a.phraseB,section:a.section}:{lyric:a.lyric,occurrence:a.occurrenceB,section:a.section}
    const {selected:B}=selection(p,args,t,clock)
    assert(B.length,'对照区间无音符')
    if(B.length!==A.length)return {...common,comparison:describe(B),aligned:false,reason:'音符数量不同，未强行配对；请缩小到对应片段'}
    const {diffs,...metrics}=measure(B,true)
    return {...common,comparison:describe(B),aligned:true,...metrics,...page(diffs,a)}
  }
  assert(A.length>=2,'自动搜索至少需要两个音符，单音请指定对照位置')
  const rows=[]
  for(let i=0;i<=t.notes.length-A.length;i++){
    if(t.notes[i].start<end(A.at(-1))&&end(t.notes[i+A.length-1])>A[0].start)continue
    const ns=t.notes.slice(i,i+A.length)
    rows.push({i,...measure(ns,false)})
  }
  rows.sort((a,b)=>a.distance-b.distance||Math.abs(a.shift)-Math.abs(b.shift)||a.i-b.i)
  const result=page(rows,a)
  result.items=result.items.map(({i,...metrics})=>({...describe(t.notes.slice(i,i+A.length)),...metrics}))
  return {...common,mode:'ranked-candidates',...result}
}

// The editor score is not synthesized audio. Interpolate between written bend
// points for comparison; never fill gaps in the recording or correct octaves.
function frameOverlay(frames,notes,clock){
  if(notes.some((n,i)=>i&&n.start<end(notes[i-1])))return null
  let index=0,point=0
  return frames.map(([seconds,midi])=>{
    const tick=clock.tickAt(seconds)
    while(index<notes.length&&tick>=end(notes[index])-1e-7){index++;point=0}
    const n=notes[index]
    if(!n||tick<n.start-1e-7)return null
    const curve=n.bend||[],dt=tick-n.start
    while(point<curve.length&&curve[point][0]<=dt)point++
    const prev=curve[point-1],next=curve[point]
    const cents=prev&&next?prev[1]+(next[1]-prev[1])*(dt-prev[0])/(next[0]-prev[0]):prev?.[1]??next?.[1]??null
    return [n.id,n.key,cents==null?null:round(cents),midi>0?round((midi-n.key)*100-(cents??0)):null]
  })
}

function observe(ctx){
  const {a,evidence:e,t,clock,local,lo,hi}=ctx,r=e?.report
  const frames=(r?.frames||[]).filter(x=>x[0]>=lo&&x[0]<hi)
  const syllables=(r?.syllables||[]).filter(s=>s.onset<hi&&s.offset>lo)
  const measured=frames.filter(x=>x[1]>0)
  const bends=local.flatMap(n=>(n.bend||[]).filter(([dt])=>{
    const time=clock.seconds(n.start+dt);return time>=lo&&time<hi
  }).map(([,v])=>v))
  const overview={noteCount:local.length,scoreBendCents:distribution(bends),measuredMidi:distribution(measured.map(x=>x[1])),
    frameCount:frames.length,syllableCount:syllables.length,reviewCount:local.filter(n=>n.estimate?.reviewRequired).length,
    trackTranspose:t?.transpose||0,trackTuningCents:t?.tuningCents||0}
  if(r){
    overview.f0Source=e.mixedEstimate?'mixed-estimate':'reference-vocal'
    const breaths=(r.breaths||[]).filter(b=>b.start<hi&&b.end>lo)
    overview.breathCount=breaths.length;overview.breaths=breaths.slice(0,8)
    overview.syllables=syllables.slice(0,6).map(({lyric,onset,vowelStart,offset,confidence})=>({lyric,onset,vowelStart,offset,confidence}))
    overview.timing='原录音时间轴；音节边界为估计，未假设原唱与谱面逐字对应。'
  }
  if(a.detail==='summary')return {summary:overview}
  if(a.detail==='frames'){
    const result=page(frames,{limit:24,...a})
    const peaks=new Map((r?.pitchCandidates||[]).filter(x=>x[0]>=lo&&x[0]<hi).map(([s,...v])=>[s,v]))
    const overlay=frameOverlay(frames,local,clock)
    if(overlay)overview.sourceMinusWrittenCents=distribution(overlay.map(x=>x?.[3]).filter(Number.isFinite))
    overview.overlay=overlay?'谱面未套轨移调或歌手；弯音按 tick 线性插值、两端保持；无点为 null，差值以音符键为准。非合成实测。':'复调音符重叠，未配对。'
    return {summary:overview,columns:['seconds','gatedMidiOrZero','confidence','rmsDb','highDb','preGateCandidates[midi,periodicity]','score[noteId,key,bendCents,sourceMinusWrittenCents]'],...result,
      items:result.items.map((row,i)=>[...row,peaks.get(row[0])??null,overlay?.[result.offset+i]??null])}
  }
  if(a.detail==='curves'){
    const result=page(local.flatMap(n=>(n.bend||[]).map(([dt,c])=>[n.id,dt,c,round(clock.seconds(n.start+dt))])),{limit:24,...a})
    return {summary:overview,columns:['noteId','relativeTick','bendCents','seconds'],scope:'与区间相交的完整音符',...result}
  }
  assert(!a.detail||a.detail==='notes','detail 选 summary、notes、frames 或 curves')
  const result=page(local,a)
  result.items=result.items.map(n=>{
    const first=clock.seconds(n.start),last=clock.seconds(end(n)),bend=n.bend||[]
    const pitches=measured.filter(f=>f[0]>=first&&f[0]<last).map(f=>f[1])
    return {noteId:n.id,noteIndex:n.noteIndex,lyric:n.lyric,pinyin:n.pinyin,key:n.key,velocity:n.velocity,start:n.start,duration:n.duration,
      seconds:[round(first),round(last)],consonantTicks:n.consonant,tailCents:n.tail_cents,phonemes:n.phonemes,
      bend:bend.length>8?[...bend.slice(0,4),...bend.slice(-4)]:bend,bendCount:bend.length,bendTruncated:bend.length>8||undefined,
      confidence:n.estimate?.confidence,reviewRequired:n.estimate?.reviewRequired,sourceMidi:pitches.length?distribution(pitches):undefined}
  })
  return {summary:overview,...result}
}

async function draw(ctx){
  const {p,t,dir,signal,lo,hi,evidence:e,selected}=ctx
  const project=join(dir,'local.json'),file=join(dir,'view.png')
  const {title,bpm,bars,beats,tempo}=p
  const tracks=t?[{id:t.id,name:t.name,kind:t.kind,notes:ctx.local}]:[]
  fs.writeFileSync(project,JSON.stringify({title,bpm,bars,beats,tempo,tracks}),{flag:'wx'})
  return worker({action:'visualize',source:e?.vocal||e?.source||'',analysis:e?.reportPath,project,file,
    options:{view:selected.length===1?'word-review':'phrase-review',track:t?.id,rangeSeconds:[lo,hi]}},signal)
}

export async function inspectMusic(w,sid,p,a,{guard=()=>{},signal}={}){
  assert(['inspectPhrase','audition','compareMelody'].includes(a.action),'未知观察操作')
  const verify=()=>{signal?.throwIfAborted();guard();return w.check(sid,p)}
  assert((a.id==null||a.id===p.id)&&(a.revision==null||a.revision===p.revision),'工程或版本不匹配，请先重新读取')
  const m=verify(),clock=liveClock(p),audio=a.action==='audition'||a.audition===true
  assert(audio||a.tracks==null,'tracks 用于试听；请用 audition 或同时传 audition:true，谱面定位用 track')
  let t=chooseTrack(p,a)
  const id=a.analysisId||t?.analysisId
  let evidence,sourceWarning
  if(a.action!=='compareMelody'||!t||a.analysisId){
    try{evidence=await readEvidence(w,m,p,id,signal,!!(audio||a.visualize))}
    catch(err){
      verify()
      if(a.analysisId||!t||a.track==='analysis-draft')throw err
      sourceWarning='原分析不可用，不叠加或改用其他分析：'+err.message.slice(0,200)
    }
    assert(!a.analysisId||evidence,'未找到当前工程或可信父分支的匹配分析，请核对 analysisId')
    if(id&&!evidence)sourceWarning??='本轨原分析不可用，仅展示当前谱面与已有录音。'
  }
  verify()
  const draft=!t&&projectDraft(evidence?.report,clock)
  assert(a.track!=='analysis-draft'||draft||t,'没有可用的分析草稿')
  if(draft)t=draft
  if(!t&&p.tracks.length===1&&p.tracks[0].kind==='audio')t=p.tracks[0]
  const sel=selection(p,a,t,clock)
  const ctx={w,sid,m,p,t,a,evidence,clock,signal,verify,...sel}
  const out={id:p.id,revision:p.revision,track:t?.id,trackName:t?.name,scoreSource:draft?'analysis-candidate':t?.kind==='audio'||!t?'none':'project',
    analysisId:evidence?.analysisId,sourceProjectId:evidence?.sourceProjectId,sourceRevision:evidence?.sourceRevision,sourceWarning,
    range:sel.range.map(round),rangeSeconds:[round(sel.lo),round(sel.hi)],lyrics:sel.context}
  if(draft)out.candidateIds='分析报告 noteIndex 从 0 起，candidate-1 对应 noteIndex 0；仅用于只读定位。'
  const bar=p.beats*480
  out.bars=[Math.floor(sel.range[0]/bar)+1,Math.ceil(sel.range[1]/bar)]
  out.section=p.markers.filter(mark=>mark.tick<=sel.range[0]).sort((a,b)=>b.tick-a.tick)[0]?.name.slice(0,80)
  if(a.action==='compareMelody')return {...out,...compareMelody(ctx)}
  Object.assign(out,observe(ctx))
  if(a.visualize||audio)ctx.dir=w.folder(join(workDir(w,m),'分析','局部观察',uid()))
  if(a.visualize){
    try{out.visual=await draw(ctx)}catch(err){verify();out.visual={error:err.message.slice(0,260)}}
  }
  if(audio){
    assert(sel.hi-sel.lo>=.01,'截取试听至少需要 10 ms')
    out.audition=await auditionLocal(ctx)
    out.path=out.audition.ab?.path||out.audition.clips[0]?.path
  }
  verify()
  return out
}
