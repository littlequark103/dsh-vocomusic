// Editable layers live on the track. Renderers and exporters see ordinary notes.
// Rebuild each touched note from its baseline, never from the last rounded mix.
import {isDeepStrictEqual as same} from 'node:util'
import {uid} from './base.js'
import {manualFields} from './manual.js'
import {checkMusicVoice} from './editor/voice-data.js'

const check=(ok,message)=>{if(!ok)throw Error(message)}
const bounded=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max
const integer=(v,min,max)=>Number.isInteger(v)&&bounded(v,min,max)
const label=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n&&!/[\x00-\x1f]/.test(s)
const id=s=>typeof s==='string'&&/^[\w-]{1,100}$/.test(s)
const bool={type:'boolean'},amount=(minimum,maximum,type='number')=>({type,minimum,maximum})
const params={pitchCents:amount(-1200,1200),velocityDelta:amount(-126,126,'integer'),gainDb:amount(-48,48),
  transpose:amount(-24,24,'integer'),bendScale:amount(0,4),
  bend:{type:'array',minItems:1,maxItems:4096,items:{type:'array',minItems:2,maxItems:2,items:{type:'number'}}}}
export const layerFields={
  layerId:{type:'string'},layerName:{type:'string',maxLength:80},source:{type:'string',maxLength:120,description:'自报来源标签，非手调或检测证据'},
  strength:{...amount(0,1),description:'相对基准的增量强度；移调和力度按最终合计四舍五入'},enabled:bool,locked:bool,remove:bool,
  style:{type:'object',additionalProperties:false,properties:params,description:'仅显式增量；transpose 整数半音，bendScale 作用于原始 bend，bend 为音内 [tick,音分增量][]，端点外保持首末值'},
  comfortableRange:{type:'array',minItems:2,maxItems:2,items:amount(0,127,'integer'),description:'自定义参考音域 [最低,最高] MIDI，非声库测量'}
}
export function manualNote(n){return Boolean(n.hand||n.xs||n.legacyFields?.length||manualFields(n).length)}
const fields=['key','velocity','bend','vocalCurves','consonant']
const baseline=n=>Object.fromEntries(['id','start','duration','lyric','pinyin','phonemes','tail_cents',...fields].filter(k=>n[k]!==undefined).map(k=>[k,n[k]]))
function points(curve,d,max){
  check(Array.isArray(curve)&&curve.length>0&&curve.length<=4096&&curve.every((p,i)=>Array.isArray(p)&&p.length===2&&
    integer(p[0],i?curve[i-1][0]+1:0,d)&&bounded(p[1],-max,max)),'图层曲线须为音内 tick 严格递增的 [tick,值]，请核对幅度、音长和点数')
}
export function checkStyle(style){
  check(style&&typeof style==='object'&&!Array.isArray(style)&&Object.keys(style).length,'style 需要显式参数')
  for(const [k,v] of Object.entries(style)){
    check(Object.hasOwn(params,k),'不支持的 style 参数：'+k)
    if(k==='bend'){points(v,Number.MAX_SAFE_INTEGER,1200);continue}
    const s=params[k];check((s.type==='integer'?integer:bounded)(v,s.minimum,s.maximum),'请检查 style.'+k)
  }
}
function flags(o){
  check(typeof o.enabled==='boolean'&&typeof o.locked==='boolean'&&bounded(o.strength,0,1),'enabled/locked 需要布尔值，strength 为 0–1')
}
// Allow a stale binding after a later manual edit or deletion. It is reported at
// inspection and can never be silently reapplied to a different or edited note.
export function validateLayers(t){
  const state=t.expressionLayers
  if(state===undefined)return
  check(t.kind==='vocal'&&state?.version===1&&Array.isArray(state.items)&&integer(state.items.length,1,128)&&Array.isArray(state.bases),'调教图层版本、数量或轨道类型无效')
  const bases=new Map(),layers=new Set(),used=new Set()
  for(const n of state.bases){
    check(id(n?.id)&&!bases.has(n.id)&&integer(n.duration,1,Number.MAX_SAFE_INTEGER)&&integer(n.start,0,Number.MAX_SAFE_INTEGER)&&integer(n.key,0,127)&&integer(n.velocity,1,127),'无效的调教基线')
    if(n.bend?.length)points(n.bend,n.duration,1200)
    check(n.bend==null||Array.isArray(n.bend),'基线弯音无效')
    check(n.consonant==null||bounded(n.consonant,0,n.duration),'基线声母无效')
    checkMusicVoice(n,t.kind);bases.set(n.id,n)
  }
  for(const layer of state.items){
    check(id(layer?.id)&&!layers.has(layer.id)&&label(layer.name,80)&&label(layer.source,120)&&Array.isArray(layer.edits)&&integer(layer.edits.length,1,4096),'图层名称、来源、编号或音符数无效')
    flags(layer);layers.add(layer.id)
    const ids=new Set()
    for(const e of layer.edits){
      const b=bases.get(e?.noteId)
      check(b&&!ids.has(e.noteId),'图层音符重复或缺少基线');ids.add(e.noteId);used.add(e.noteId)
      const {noteId,gain,consonant,...style}=e
      if(Object.keys(style).length)checkStyle(style)
      if(style.bend)points(style.bend,b.duration,1200)
      if(gain!==undefined)points(gain,b.duration,48)
      if(consonant!==undefined)check(integer(consonant,1,b.duration-1),'图层声母长度超出音符')
    }
  }
  check(used.size===bases.size,'存在无归属的调教基线')
}

// Sum piecewise-linear curves on the union of their knots, extending endpoints
// rather than inventing a zero at duration. Never saturate or drop user points.
function mixCurve(base,curves,offset,scale,d,low,high,pitch=false){
  if(!curves.length&&!offset&&scale===1)return base
  const terms=base?.length?[[base,scale],...curves]:curves
  const ticks=new Set()
  for(const [line] of terms)for(const [x] of line)ticks.add(x)
  if(offset){ticks.add(0);ticks.add(d)}
  if(pitch&&ticks.has(d-1)&&ticks.has(d)){
    // Explicit baseline and style knots win over synthesized ornament endpoints.
    // Preserve both explicit offsets so the format adapter can report conflicts.
    const explicit=terms.filter(([, ,generated])=>!generated)
    const has=x=>explicit.some(([line])=>line.some(([at])=>at===x))
    if(!has(d)&&(has(d-1)||d===1))ticks.delete(d)
    else if(!has(d-1))ticks.delete(d-1)
  }
  check(ticks.size<=4096,'叠加后单曲线超过 4096 点，请简化增量曲线')
  const indices=terms.map(()=>0)
  return [...ticks].sort((a,b)=>a-b).map(x=>{
    let value=offset
    terms.forEach(([line,w,generated],i)=>{
      const at=generated&&x===d-1&&x>0?d:x
      while(indices[i]+1<line.length&&line[indices[i]+1][0]<=at)indices[i]++
      const [a,u]=line[indices[i]],next=line[indices[i]+1]
      value+=w*(!next||at<=a?u:u+(next[1]-u)*(at-a)/(next[0]-a))
    })
    check(bounded(value,low,high),`叠加后曲线超出 ${low}～${high}，请调整强度`)
    return [x,value]
  })
}
function compose(b,parts){
  const n={...b},pitch=[],gain=[]
  let cents=0,db=0,scale=1,key=0,velocity=0
  for(const [l,e] of parts||[]){
    const w=l.enabled?l.strength:0
    if(!w)continue
    key+=w*(e.transpose??0);velocity+=w*(e.velocityDelta??0)
    cents+=w*(e.pitchCents??0);db+=w*(e.gainDb??0);scale+=w*((e.bendScale??1)-1)
    if(e.bend)pitch.push([e.bend,w,l.method!=='style'])
    if(e.gain)gain.push([e.gain,w])
    if(e.consonant!=null)n.consonant=Math.round((n.consonant??0)*(1-w)+e.consonant*w)
  }
  n.key=Math.round(b.key+key);n.velocity=Math.round(b.velocity+velocity)
  check(integer(n.key,0,127)&&integer(n.velocity,1,127),'叠加后音高或力度越界，请调整强度')
  if(cents||pitch.length||scale!==1&&b.bend?.length)n.bend=mixCurve(b.bend,pitch,cents,scale,b.duration,-1200,1200,true)
  if(db||gain.length)n.vocalCurves={...b.vocalCurves,gain:mixCurve(b.vocalCurves?.gain,gain,db,1,b.duration,-36,12)}
  return n
}
function index(state){
  const parts=new Map()
  for(const layer of state.items)for(const e of layer.edits){
    if(!parts.has(e.noteId))parts.set(e.noteId,[])
    parts.get(e.noteId).push([layer,e])
  }
  return parts
}
function describe({edits,...l}){return {...l,notes:edits.length}}
function snapshot(n){
  const span=p=>p?.length?[Math.min(...p.map(x=>x[1])),Math.max(...p.map(x=>x[1]))]:undefined
  return {key:n.key,velocity:n.velocity,bendPoints:n.bend?.length||0,cents:span(n.bend),startCents:n.bend?.[0]?.[1],endCents:n.bend?.at(-1)?.[1],gainDb:span(n.vocalCurves?.gain),consonant:n.consonant}
}
function issue(t,n,expected){
  if(!n)return 'missing'
  if(t.locked||n.locked)return 'locked'
  if(manualNote(n))return 'manual'
  if(!same(baseline(n),expected))return 'changed'
}
// This is an in-process transaction, not a public edit op accepting raw state.
// A JSON patch cannot forge one or replace a baseline via a track property.
const pending=new WeakMap()
export function applyLayer(t,op){
  const tx=pending.get(op)
  check(tx&&tx.track===t.id&&same(t.expressionLayers,tx.previous),'图层方案已变化，请重新预览')
  const byId=new Map(t.notes.map(n=>[n.id,n]))
  for(const [noteId,before] of tx.changes)check(!issue(t,byId.get(noteId),before),'目标音符已被修改或锁定，未应用图层')
  for(const [noteId,,after] of tx.changes){
    const n=byId.get(noteId)
    for(const k of fields){if(Object.hasOwn(after,k))n[k]=structuredClone(after[k]);else delete n[k]}
  }
  if(tx.state.items.length)t.expressionLayers=tx.state
  else delete t.expressionLayers
}

export function layerAction(p,t,a,page,proposal){
  const prev=t.expressionLayers??{version:1,bases:[],items:[]},parts=index(prev),byId=new Map(t.notes.map(n=>[n.id,n]))
  const bases=new Map(prev.bases.map(n=>[n.id,n]))
  const blockedById=new Map()
  function conflicts(noteId){
    if(!blockedById.has(noteId))blockedById.set(noteId,issue(t,byId.get(noteId),compose(bases.get(noteId),parts.get(noteId))))
    return blockedById.get(noteId)
  }
  if(a.action==='layers'){
    const list=page(prev.items,a)
    list.items=list.items.map(l=>({...describe(l),blocked:l.edits.filter(e=>conflicts(e.noteId)).length}))
    return {result:list}
  }
  const creating=a.action==='perform',items=prev.items.slice()
  let layer,removed=false
  if(creating){
    if(!proposal.edits.length)return {result:{changed:0,skipped:proposal.skipped}}
    for(const e of proposal.edits)if(!bases.has(e.noteId))bases.set(e.noteId,baseline(byId.get(e.noteId)))
    layer={id:uid(),name:a.layerName??a.type??'演唱表现',source:a.source??'agent',actor:'agent',fromRevision:p.revision,
      method:a.type??(a.expression?'expression':'style'),enabled:a.enabled??true,locked:a.locked??false,strength:a.strength??1,edits:proposal.edits}
    items.push(layer)
  }else{
    const i=items.findIndex(l=>l.id===a.layerId)
    check(i>=0,'请用 layers 查询当前轨道的 layerId')
    const old=items[i]
    if(a.action==='compareLayer'){
      const rows=page(old.edits,a)
      rows.items=rows.items.map(({noteId})=>{
        const b=bases.get(noteId),list=parts.get(noteId)
        const mix=enabled=>snapshot(compose(b,list.map(([l,e])=>[l===old?{...l,enabled}:l,e])))
        return {noteId,lyric:b.lyric,start:b.start,blocked:conflicts(noteId),off:mix(false),on:mix(true)}
      })
      return {result:{layer:describe(old),scope:'谱面开关对照，非真实歌声；blocked 表示不可写',...rows}}
    }
    check(a.action==='setLayer','未知图层操作')
    check(a.remove===undefined||typeof a.remove==='boolean','remove 需要布尔值')
    const delta=Object.fromEntries(['strength','enabled','locked'].filter(k=>a[k]!==undefined).map(k=>[k,a[k]]))
    check(a.remove?!Object.keys(delta).length:Object.keys(delta).length,'请单独 remove:true，或指定 strength、enabled、locked')
    check(!old.locked||a.locked===false&&Object.keys(delta).length===1,'图层已锁定，请先单独解锁')
    layer={...old,...delta};flags(layer)
    if(a.remove){items.splice(i,1);removed=true}
    else if(same(layer,old))return {result:{layer:describe(old),changed:0}}
    else items[i]=layer
  }
  const next=index({items}),state={version:1,items,bases:[...bases.values()].filter(n=>next.has(n.id))}
  if(items.length)validateLayers({kind:t.kind,expressionLayers:state})
  const changes=[],sample=[]
  for(const {noteId} of layer.edits){
    const b=bases.get(noteId),before=compose(b,parts.get(noteId)),blocked=issue(t,byId.get(noteId),before)
    check(!blocked,`图层音符 ${noteId} 已变化或受保护（${blocked}），未写入；请核对版本与手调`)
    const after=compose(b,next.get(noteId))
    if(!same(before,after)){
      changes.push([noteId,before,after])
      if(sample.length<4)sample.push({noteId,lyric:b.lyric,before:snapshot(before),after:snapshot(after)})
    }
  }
  const op={op:'performanceLayer',track:t.id}
  pending.set(op,structuredClone({track:t.id,previous:t.expressionLayers,state,changes}))
  const warnings=[]
  if(layer.edits.some(e=>e.velocityDelta||e.gain||e.gainDb))warnings.push('力度、增益不保证映射到外部歌声格式。')
  if(a.expression?.emotion)warnings.push('情绪为显式选择的参数近似，非实际听感。')
  return {result:{layer:describe(layer),changed:changes.length,removed,skipped:proposal?.skipped,sample,warnings},ops:[op]}
}
