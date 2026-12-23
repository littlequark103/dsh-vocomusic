// Semantic edits produce a single ordinary patch; the caller owns revision checks and commits.
import {assert, rangeOf, resolveTrack} from './score.js'
import {checkStyle,layerAction,layerFields,manualNote as manual} from './layers.js'
import {liveClock} from './shell/live.js'

const text={type:'string'}, flag={type:'boolean'}, pos={type:'integer',minimum:1}
const choice=(...values)=>({...text,enum:values})
const number=(minimum,maximum)=>({type:'number',minimum,maximum})
const ornaments={
  scoop:'上滑入',fallIn:'下滑入',overshoot:'过冲回落',legato:'连音过渡',fall:'尾音下坠',
  vibrato:'延迟颤音',vibratoRise:'渐强颤音',crescendo:'渐强',diminuendo:'渐弱',consonant:'声母时长'
}
const style={
  onset:choice('soft','firm'),vibrato:choice('late','rising'),release:choice('soft','falling'),
  pitchApproach:choice('subtle','scoop','fallIn'),intensity:number(0,1),legato:number(0,1),
  emotion:choice('gentle','energetic')
}
export const expressionFields={
  ...layerFields,
  track:text,range:{type:'array',items:{type:'integer'},minItems:2,maxItems:2,description:'[起,止) tick；与 rangeSeconds 二选一'},
  rangeSeconds:{type:'array',items:number(0,1800),minItems:2,maxItems:2},
  section:{...text,description:'段名，如副歌2；phrase 从所选段第1句计，按休止和标记估计'},phrase:pos,
  lyric:{...text,description:'忽略标点、空格和延音；重复歌词修改需指定 occurrence（从1起）'},occurrence:pos,
  noteId:text,detail:choice('summary','phrases','notes','curves'),offset:{type:'integer',minimum:0},limit:{...pos,maximum:128},
  onlySuspicious:flag,previewOnly:flag,preserveManualEdits:{...flag,description:'始终跳过明确锁、手调和外部手稿'},
  type:choice(...Object.keys(ornaments)),depthCents:number(1,300),durationMs:number(1,12000),rateHz:number(3,9),
  expression:{type:'object',properties:style,additionalProperties:false,description:'乐句首尾和长音调教；情绪为参数近似，不是演唱预测'},
  targetSinger:text,strategy:choice('preserve-accompaniment','original','octave-up','lift-low','octave-down')
}
const round=v=>Math.round(v*1e4)/1e4
const clip=(v,lo,hi)=>Math.min(hi,Math.max(lo,v))
const finish=n=>n.start+n.duration
const clean=s=>(s||'').normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu,'').toLowerCase()
function marker(s){
  const suffix=['','i','ii','iii','iv','v','vi','vii','viii','ix','x']
  return clean(s).replace(/^第([一二三四五六七八九十]|\d+)[遍段次](.+)$/u,'$2$1').replace(/([一二三四五六七八九十]|[ivx]+)$/u,(token,part,idx,str)=>{
    if(!idx||/[a-z]/.test(str[idx-1]))return token
    const i=Math.max('〇一二三四五六七八九十'.indexOf(part),suffix.indexOf(part))
    return i>0?String(i):token
  })
}
function page(rows,a){
  const {limit=10,offset=0}=a
  assert(Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>0&&limit<=128,'offset 从0开始，limit 为 1–128')
  const items=rows.slice(offset,offset+limit)
  return {items,total:rows.length,offset,next:offset+items.length<rows.length?offset+items.length:null}
}
function findTrack(p,a){
  if(a.track)return resolveTrack(p,a.track)
  if(a.noteId){const t=p.tracks.find(t=>t.notes.some(n=>n.id===a.noteId));assert(t,'未找到音符 ID');return t}
  return p.tracks.length===1?p.tracks[0]:resolveTrack(p,'主唱')
}
// Phrase IDs are assigned before restricting time or lyrics. Do not split a melisma at a marker.
function rowsFor(p,t,a,clock){
  const {seconds,tickAt}=clock,marks=[...p.markers].sort((a,b)=>a.tick-b.tick)
  const section=a.section!=null?marker(a.section):null
  let target
  if(section!==null){
    const matched=marks.filter(m=>marker(m.name)===section)
    if(matched.length===1)target=matched[0]
    else if(!matched.length){
      const suffix=/^(.+?)(\d+)$/.exec(section)
      if(suffix)target=marks.filter(m=>marker(m.name)===suffix[1])[Number(suffix[2])-1]
    }
    assert(section&&target,'段落不存在或重名，请指定段序或按 range 定位')
  }
  let [lo,hi]=rangeOf(p,a.range)
  if(a.rangeSeconds!=null){
    const r=a.rangeSeconds
    assert(!a.range&&Array.isArray(r)&&r.length===2&&r.every(Number.isFinite)&&r[0]>=0&&r[0]<r[1]&&r[1]<=clock.duration+.001,'请给出工程内的 [起,止) 秒，不与 range 混用')
    lo=round(tickAt(r[0]));hi=round(tickAt(r[1]))
  }
  if(a.phrase!=null)assert(Number.isInteger(a.phrase)&&a.phrase>0,'phrase 从1开始')
  const all=[],rows=[];let idx=-1,phrase=0,prev,sectionName='',match=section===null
  for(const n of t.notes){
    let boundary=false
    while(idx+1<marks.length&&marks[idx+1].tick<=n.start){
      sectionName=marks[++idx].name;match=section===null||marks[idx]===target;boundary=true
    }
    if(section!==null&&boundary)phrase=0
    const gap=prev?seconds(n.start)-seconds(finish(prev.n)):0
    const cue=Number.isInteger(n.estimate?.phrase)&&Number.isInteger(prev?.n.estimate?.phrase)
    if(!prev||boundary||n.lyric!=='-'&&(cue?n.estimate.phrase!==prev.n.estimate.phrase:gap>=.22||/[。！？；!?;，,]$/u.test(prev.n.lyric)))phrase++
    const r={n,i:all.length,phrase,section:sectionName,start:seconds(n.start),end:seconds(finish(n)),cut:n.start<lo||finish(n)>hi}
    all.push(r);prev=r
    if(match&&(a.phrase==null||a.phrase===phrase)&&n.start<hi&&finish(n)>lo&&(!a.noteId||a.noteId===n.id))rows.push(r)
  }
  return {all,rows}
}
function matchLyrics(rows,a){
  if(a.lyric==null){assert(a.occurrence==null,'occurrence 需配合 lyric');return {selected:rows}}
  const key=clean(a.lyric)
  assert(key&&key.length<=256,'lyric 请输入 1–256 个有效字符')
  if(a.occurrence!=null)assert(Number.isInteger(a.occurrence)&&a.occurrence>0,'occurrence 从1开始')
  // Keep a sparse UTF-16 offset index rather than copying note objects per character.
  let line='';const starts=[]
  for(const [i,r] of rows.entries()){
    const part=clean(r.n.lyric);if(!part)continue
    starts.push([line.length,i]);line+=part
  }
  const hits=[];let l=0,r=0
  for(let k=line.indexOf(key);k>=0;k=line.indexOf(key,k+key.length)){
    while(starts[l+1]?.[0]<=k)l++
    r=Math.max(l,r);while(starts[r+1]?.[0]<k+key.length)r++
    let end=starts[r][1]+1
    while(rows[end]?.n.lyric==='-'&&rows[end].n.start===finish(rows[end-1].n))end++
    if(hits.at(-1)?.[0]!==starts[l][1])hits.push([starts[l][1],end])
  }
  const matches=a.occurrence==null?hits:hits.slice(a.occurrence-1,a.occurrence)
  const selected=[];let last=-1
  for(const [start,end] of matches)for(let i=Math.max(start,last+1);i<end;i++){selected.push(rows[i]);last=i}
  return {selected,matches:hits.length}
}
function summary(rows,t){
  let min=128,max=-1,lyrics=0,pitchCurves=0,manualEdits=0,locked=0,last=0
  for(const {n} of rows){
    min=Math.min(min,n.key);max=Math.max(max,n.key);last=Math.max(last,finish(n))
    lyrics+=Array.from(clean(n.lyric)).length
    if(n.bend?.length)pitchCurves++;if(manual(n))manualEdits++;if(t.locked||n.locked)locked++
  }
  return {notes:rows.length,lyrics,phrases:new Set(rows.map(r=>r.phrase)).size,phraseSource:rows.some(r=>r.n.estimate?.phrase)?'歌词对齐行与段落':'休止、标点与段落估计',
    range:rows.length?[min,max]:null,tickRange:rows.length?[rows[0].n.start,last]:null,pitchCurves,manualEdits,locked}
}
function readRows(rows,t,a){
  const detail=a.detail||'notes'
  if(detail==='summary')return {}
  if(detail==='phrases'){
    const phrases=[]
    for(const r of rows){
      if(phrases.at(-1)?.phrase!==r.phrase)phrases.push({phrase:r.phrase,section:r.section,start:round(r.start),text:'',notes:0,end:0})
      const f=phrases.at(-1);f.end=Math.max(f.end,round(r.end));f.notes++
      if(r.n.lyric!=='-'&&f.text.length<130)f.text+=r.n.lyric||''
    }
    return page(phrases,a)
  }
  if(detail==='curves'){
    assert(rows.length===1,'曲线分页请用 noteId 定位一个音符')
    const n=rows[0].n,points=[]
    for(const [key,list] of Object.entries({bend:n.bend,...n.vocalCurves}))for(const [tick,value] of list||[])points.push([key,tick,value])
    return {noteId:n.id,units:'音内 tick；bend 单位音分',tailCents:n.tail_cents,phonemes:n.phonemes,...page(points,a)}
  }
  assert(detail==='notes','detail 请选择 summary/phrases/notes/curves')
  const q=page(rows,a)
  const origins=new Map(q.items.map(({n})=>[n.id,[]]))
  for(const l of t.expressionLayers?.items||[])for(const e of l.edits)origins.get(e.noteId)?.push({layerId:l.id,source:l.source,enabled:l.enabled,strength:l.strength})
  q.items=q.items.map(({n,start,end,phrase,section})=>({noteId:n.id,phrase,section:section.slice(0,80),lyric:n.lyric,pinyin:n.pinyin,
    key:n.key,velocity:n.velocity,start:n.start,duration:n.duration,seconds:[round(start),round(end)],bendPoints:n.bend?.length||0,
    ...(origins.get(n.id).length&&{layers:origins.get(n.id)}),...(n.estimate&&t.analysisId&&{analysisId:t.analysisId,noteIndex:n.estimate.noteIndex}),
    locked:Boolean(t.locked||n.locked),manual:manual(n),sourceConfidence:n.estimate?.confidence,reviewRequired:n.estimate?.reviewRequired}))
  return q
}

// Context hints, not a dictionary override: never change a lyric, pronunciation or tuning here.
const secondReading=new Map(Object.entries({'叶落':'luo','音乐':'yue','快乐':'le','银行':'hang','睡着':'zhao'}))
const firstReading=new Map(Object.entries({'落叶':'luo','长大':'zhang','长夜':'chang','行走':'xing','重来':'chong','重要':'zhong','着急':'zhao','看到':'kan','长江':'chang','重新':'chong','还给':'huan','还在':'hai'}))
function diagnose(all,rows,a){
  const issues=[],summary={warning:0,suggestion:0};let voiced=0,last=-2
  const review=a.action==='pronunciationReview'
  for(const r of rows){
    const {n,i,start,end}=r,prev=all[i-1],next=all[i+1],ms=Math.round((end-start)*1000)
    const issue=(type,message,extra={},severity='warning')=>{
      summary[severity]++;issues.push({type,severity,noteId:n.id,lyric:n.lyric,time:round(start),message,...extra})
    }
    if(n.lyric&&n.lyric!=='-'){
      const py=n.pinyin?.toLowerCase().replace(/[1-5]$/,'')
      const before=prev?.phrase===r.phrase?prev.n.lyric:'',after=next?.phrase===r.phrase?next.n.lyric:''
      const hint=secondReading.get(before+n.lyric)||firstReading.get(n.lyric+after)
      if(py&&!/^[a-zü:]+$/u.test(py))issue('pinyin_format','核对拼音拼写或多字分配',{pinyin:n.pinyin})
      else if(hint&&py!==hint)issue('context_reading','结合歌词复核多音字，不自动替换',{pinyin:py||'自动',suggested:hint},'suggestion')
      else if(!py&&/^[行重长乐还着得地了落为好背朝藏数只的]$/u.test(n.lyric))issue('polyphone','自动读音，请结合上下句确认',{},'suggestion')
      else if(review&&a.onlySuspicious===false)issues.push({type:'reading',noteId:n.id,lyric:n.lyric,time:round(start),pinyin:py||'自动'})
    }
    if(review)continue
    if(n.estimate?.reviewRequired&&!manual(n))issue('transcription_review','原转谱需复核，请对照实测音高、进字与气口',{confidence:n.estimate.confidence},'suggestion')
    if(ms<80)issue('short_syllable','核对字头、音长及下一音起点',{actualMs:ms})
    if(ms>12000)issue('long_note','检查长音是否断声，保留气口',{actualMs:ms})
    if(n.lyric==='-'&&(!prev||finish(prev.n)!==n.start))issue('orphan_tie','延音没有紧接前字')
    if(n.consonant&&n.consonant>.7*n.duration)issue('short_vowel','声母占比超过70%，复核韵腹时长')
    if(prev&&start-prev.end<.4&&Math.abs(n.key-prev.n.key)>=12)issue('octave_jump','大跳可能是设计或八度误判，核对原唱',{semitones:n.key-prev.n.key,previousId:prev.n.id})
    if(n.bend?.some(([x,y],j)=>j&&Math.abs(y-n.bend[j-1][1])>300&&x-n.bend[j-1][0]<48))issue('pitch_break','音高短时突变，检查滑音连接')
    if(ms>2000&&!n.bend?.length&&!n.vocalCurves?.gain&&!n.tail_cents)issue('flat_hold','长音无手绘起伏，按风格决定是否润色',{},'suggestion')
    if(i!==last+1||start-prev.end>=.15)voiced=i
    last=i
    if(end-all[voiced].start>15&&(!next||next.start-end>=.15||r===rows.at(-1)))issue('breath','连续演唱超过15秒，核对换气位置',{},'suggestion')
  }
  issues.sort((a,b)=>Number(b.severity==='warning')-Number(a.severity==='warning'))
  return {summary,scope:'仅谱面启发式复核，未验证实际歌声或词典预测',...page(issues,a)}
}

function adapt(rows,a){
  const stats=list=>list.length?[list.reduce((m,x)=>Math.min(m,x)),list.reduce((m,x)=>Math.max(m,x))]:null
  const range=a.comfortableRange
  if(range!=null)assert(Array.isArray(range)&&range.length===2&&range.every(x=>Number.isInteger(x)&&x>=0&&x<=127)&&range[0]<=range[1],'comfortableRange 需要 [最低,最高] MIDI')
  const keys=rows.map(r=>r.n.key),low=new Set()
  for(const r of rows)if(r.n.key<(range?.[0]??48))low.add(r.phrase)
  const higher=keys.map(x=>x+12),lifted=rows.map(r=>r.n.key+(low.has(r.phrase)?12:0))
  const variants=[['original',keys],['octave-up',higher],['lift-low',lifted]]
  if(range||a.strategy==='octave-down')variants.push(['octave-down',keys.map(x=>x-12)])
  const options=variants.map(([strategy,v])=>({strategy,range:stats(v),changed:v.filter((k,i)=>keys[i]!==k).length,valid:v.every(k=>k>=0&&k<=127),
    ...(range&&{below:v.filter(k=>k<range[0]).length,above:v.filter(k=>k>range[1]).length})}))
  if(a.strategy)assert(expressionFields.strategy.enum.includes(a.strategy),'不支持的音域方案')
  return {targetSinger:a.targetSinger,proposalOnly:true,comfortableRange:range??null,options,lowPhrases:[...low].slice(0,24),
    note:`不换歌手、不移调伴奏、不改谱；lift-low 对照将含 MIDI ${range?.[0]??48} 以下音的所选乐句升八度。${range?'自定参考区间，':''}非歌手实测音域。`}
}

function checked(value,form,name){
  assert(form&&(form.enum?form.enum.includes(value):Number.isFinite(value)&&value>=form.minimum&&value<=form.maximum),`请检查参数 ${name}`)
  return value
}
function controls(a){
  for(const key of ['depthCents','durationMs','rateHz'])if(a[key]!=null)checked(a[key],expressionFields[key],key)
  if(a.action==='ornament'){
    assert(Object.hasOwn(ornaments,a.type),'请选择有效的装饰动作')
    return {type:a.type}
  }
  const e=a.expression
  assert(e&&typeof e==='object'&&!Array.isArray(e)&&Object.keys(e).length,'express 需要 expression 参数')
  for(const [k,v] of Object.entries(e))checked(v,style[k],k)
  const base=e.emotion==='gentle'?{onset:'soft',intensity:.35,release:'soft'}:e.emotion==='energetic'?{onset:'firm',intensity:.8}:{}
  return {...base,...e}
}

// Merge in seconds so a tempo change within a note does not change vibrato rate.
function tuned(r,prev,first,last,e,a,clock){
  const {n,start,end}=r,d=n.duration,ms=(end-start)*1000,patch={}
  const type=e.type,depth=a.depthCents??(e.pitchApproach==='subtle'?25:55),rate=a.rateHz??5.4
  const span=Math.min(ms,a.durationMs??95),tail=Math.min(ms,a.durationMs??150)
  const mod=[],ticks=new Set([0,d]),gain=[]
  const tick=x=>clip(Math.round(clock.tickAt(start+x/1000)-n.start),0,d)
  function add(from,to,fn,count=5){
    for(let j=0;j<=count;j++)ticks.add(tick(from+(to-from)*j/count))
    mod.push(x=>x>=from-.001&&x<=to+.001?fn(clip((x-from)/(to-from),0,1)):0)
  }
  if(type==='consonant'){
    if(n.lyric!=='-'&&!n.phonemes&&d>1)patch.consonant=clip(tick(Math.min(ms*.65,a.durationMs??60)),1,d-1)
  }
  const onset=type||(first?e.pitchApproach:null)
  if(['scoop','subtle','fallIn'].includes(onset))add(0,span,z=>(onset==='fallIn'?1:-1)*depth*(1-z)**2)
  if(type==='overshoot')add(0,span,z=>depth*Math.sin(z*Math.PI))
  if((type==='legato'||e.legato>0)&&prev&&finish(prev.n)===n.start){
    const delta=clip(100*(prev.n.key-n.key),-depth,depth)*(e.legato??1)
    if(delta)add(0,span,z=>delta*(1-z)**2)
  }
  if(type==='fall'||last&&e.release==='falling')add(ms-tail,ms,z=>-depth*z*z)
  if(type==='vibrato'||type==='vibratoRise'||e.vibrato){
    const len=Math.min(ms,a.durationMs??ms*.58),cycles=rate*len/1000
    if(cycles>=1.4){
      const rising=type==='vibratoRise'||e.vibrato==='rising'
      add(ms-len,ms,z=>(a.depthCents??25)*Math.sin(z*cycles*Math.PI*2)*Math.min(1,z*(rising?1.2:5),(1-z)*8),Math.ceil(cycles*12))
    }
  }
  if(mod.length){
    const old=n.bend||[];for(const [x] of old)ticks.add(x)
    // d and d-1 share a single audible endpoint in SVIP3. Choose only for
    // generated knots; an explicitly conflicting pair must reach the exporter.
    const lastTick=old.at(-1)?.[0]
    if(lastTick===d-1||d===1&&lastTick!==d)ticks.delete(d)
    else if(old.at(-2)?.[0]!==d-1)ticks.delete(d-1)
    const ordered=[...ticks].sort((x,y)=>x-y);let j=0
    patch.bend=ordered.map(x=>{
      while(j+1<old.length&&old[j+1][0]<=x)j++
      const [x0,y0]=old[j]&&old[j][0]<=x?old[j]:[0,0], [x1,y1]=old[j]&&old[j][0]>x?old[j]:old[j+1]||[d,y0]
      const origin=x===x0?y0:y0+(y1-y0)*(x-x0)/(x1-x0)
      const time=x===d-1&&x>0?ms:(clock.seconds(n.start+x)-start)*1000,delta=mod.reduce((v,f)=>v+f(time),0)
      return [x,clip(origin+Math.round(delta),-1200,1200)]
    })
    if(patch.bend.length>4096)return {reason:'curveLimit'}
  }
  if(type==='crescendo')gain.push([0,-5],[d,0])
  if(type==='diminuendo')gain.push([0,0],[d,-5])
  if(first&&e.onset)gain.push([0,e.onset==='soft'?-4:2],[tick(Math.min(span,ms*.35)),0])
  if(last&&e.release==='soft')gain.push([tick(Math.max(ms*.65,ms-tail)),0],[d,-5])
  if(gain.length){
    if(n.vocalCurves?.gain)return {reason:'existingGain'}
    patch.vocalCurves={...n.vocalCurves,gain:[...new Map(gain)]}
  }
  if(e.intensity!=null)patch.velocity=clip(n.velocity+Math.round((e.intensity-.5)*36),1,127)
  for(const k of Object.keys(patch))if(patch[k]===n[k])delete patch[k]
  return {patch}
}

function checkSelection(rows,a,matches){
  assert(rows.length,'未定位到音符')
  assert(a.track||a.noteId||a.lyric||a.section||a.range||a.rangeSeconds||a.phrase,'请明确指定轨道或目标音符')
  assert(!matches||matches===1||a.occurrence!=null,'歌词多次出现，请用 occurrence 指定一次')
  const limit=a.action==='perform'?4096:512
  assert(rows.length<=limit,`单次调教最多${limit}个音符，请分段操作`)
}
function performance(rows,all,t,a,clock,matches){
  checkSelection(rows,a,matches)
  assert([a.style,a.type,a.expression].filter(v=>v!=null).length===1,'perform 请在 style、type、expression 中选择一种')
  if(a.style){
    checkStyle(a.style)
    assert(a.depthCents==null&&a.durationMs==null&&a.rateHz==null,'style 使用显式增量，勿混用装饰参数')
    assert(!a.style.bend||a.style.bend.length*rows.length<=500000,'图层曲线过大，请分段处理')
  }
  const e=a.style?null:controls({...a,action:a.type?'ornament':'express'}),edits=[],skipped={}
  const skip=reason=>{skipped[reason]=(skipped[reason]||0)+1}
  for(const [j,r] of rows.entries()){
    const {n,i,phrase}=r
    if(t.locked||n.locked){skip('locked');continue}
    if(manual(n)){skip('manual');continue}
    if(r.cut){skip('partialNote');continue}
    if(a.style){edits.push({noteId:n.id,...a.style});continue}
    // Generate the ornament once against a neutral voice. The actual baseline
    // is mixed only by the layer engine, never baked into an increment.
    const neutral={...n,bend:undefined,vocalCurves:undefined,velocity:64}
    const {patch,reason}=tuned({...r,n:neutral},all[i-1],rows[j-1]?.phrase!==phrase,rows[j+1]?.phrase!==phrase,e,a,clock)
    if(reason||!Object.keys(patch).length){skip(reason||'notApplicable');continue}
    const edit={noteId:n.id}
    if(patch.bend)edit.bend=patch.bend
    if(patch.vocalCurves)edit.gain=patch.vocalCurves.gain
    if(patch.velocity!=null)edit.velocityDelta=patch.velocity-64
    if(patch.consonant!=null)edit.consonant=patch.consonant
    edits.push(edit)
  }
  return {edits,skipped}
}
function edits(rows,all,t,a,clock,matches){
  checkSelection(rows,a,matches)
  const e=controls(a),changes=[],skipped={},sample=[]
  const layered=new Set(t.expressionLayers?.bases.map(b=>b.id))
  const skip=reason=>{skipped[reason]=(skipped[reason]||0)+1}
  for(const [j,r] of rows.entries()){
    const {n,i,phrase}=r
    if(t.locked||n.locked){skip('locked');continue}
    if(manual(n)){skip('manual');continue}
    if(r.cut){skip('partialNote');continue}
    if(layered.has(n.id)){skip('layered');continue}
    const {patch,reason}=tuned(r,all[i-1],rows[j-1]?.phrase!==phrase,rows[j+1]?.phrase!==phrase,e,a,clock)
    if(reason||!Object.keys(patch).length){skip(reason||'notApplicable');continue}
    changes.push([n.id,patch])
    if(sample.length<4)sample.push({noteId:n.id,lyric:n.lyric,time:round(r.start),fields:Object.keys(patch),bendPoints:patch.bend?.length,
      startCents:patch.bend?.[0]?.[1],endCents:patch.bend?.at(-1)?.[1],velocity:patch.velocity,consonant:patch.consonant})
  }
  const warnings=[]
  if(skipped.layered)warnings.push('已有调教图层的音符请用 perform 叠加。')
  if(changes.some(([,v])=>v.vocalCurves||v.velocity))warnings.push('力度与增益曲线供本地试听；SVIP3 不等价映射。')
  if(e.emotion)warnings.push('情绪仅近似映射至起音、力度和收束，非演唱效果保证。')
  const result={changed:changes.length,skipped,sample,warnings}
  return {result,...(changes.length?{ops:[{op:'patch',track:t.id,notes:changes}]}:{})}
}

export function selectRows(p,a){
  for(const k of ['track','noteId','section','lyric'])if(a[k]!=null)assert(typeof a[k]==='string'&&a[k].trim(),`${k} 不能为空`)
  const clock=liveClock(p),t=findTrack(p,a)
  assert(t.kind!=='audio','请指定乐谱轨')
  const {rows,all}=rowsFor(p,t,a,clock),{selected,matches}=matchLyrics(rows,a)
  return {clock,t,all,selected,matches}
}

export function expression(p,a){
  const {clock,t,all,selected,matches}=selectRows(p,a)
  const context={id:p.id,revision:p.revision,track:t.id,trackName:t.name,matches}
  if(['locate','read'].includes(a.action))return {result:{...context,...summary(selected,t),...readRows(selected,t,a)}}
  assert(t.kind==='vocal','诊断、歌手方案与调教需要歌声轨')
  if(['perform','layers','setLayer','compareLayer'].includes(a.action)){
    const proposal=a.action==='perform'?performance(selected,all,t,a,clock,matches):undefined
    const {result,ops}=layerAction(p,t,a,page,proposal)
    return {result:{...context,...result},...(ops?{ops}:{})}
  }
  if(['diagnose','pronunciationReview'].includes(a.action))return {result:{...context,...diagnose(all,selected,a)}}
  if(a.action==='adaptSinger')return {result:{...context,...adapt(selected,a)}}
  assert(['ornament','express'].includes(a.action),'未知歌声操作')
  const {result,ops}=edits(selected,all,t,a,clock,matches)
  return {result:{...context,...result},...(ops?{ops}:{})}
}
