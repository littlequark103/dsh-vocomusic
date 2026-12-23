import {track} from './base.js'
import {assert,manageTrack,manualCheck} from './score.js'
import {markManual,cautionFields} from './manual.js'
import {checkPitch,inspectSource} from './preflight.js'
import {performanceTrack} from './render/performance.js'

// Never use sfizz audition keys as a whitelist. Only the exact patch or a
// complete mapping audit can establish holes inside the declared limits.
export function assignmentReport(t,inst,keys,priorSwitches=[]){
  const switches=new Set(inst.switches||[]),old=new Set(priorSwitches),map=keys&&new Set(keys)
  const [lo,hi]=inst.range??[0,127],shift=t.transpose||0
  const playable=k=>k>=lo&&k<=hi&&(!map||map.has(k))&&!switches.has(k)
  const available=Array.from({length:128},(_,i)=>i).filter(playable)
  const usable=available.filter(k=>k-shift>=0&&k-shift<=127&&!switches.has(k-shift)&&!old.has(k-shift))
  const control=new Set(),groups=new Map(),sounding=[],issues=[]
  let min=Infinity,max=-Infinity,locked=0,count=0
  for(const n of t.notes){
    const k=n.key+shift
    if(old.has(n.key)||switches.has(n.key)||switches.has(k)){
      if(old.has(n.key)&&switches.has(n.key)&&inst.samePatch)continue
      control.add(n.key);continue
    }
    min=Math.min(min,k);max=Math.max(max,k)
    if(playable(k)){sounding.push(n);continue}
    const g=groups.get(k)??{key:k,scoreKey:n.key,count:0,tick:n.start,hole:k>=lo&&k<=hi}
    g.count++;g.tick=Math.min(g.tick,n.start);groups.set(k,g);count++;if(n.locked)locked++
  }
  const rows=[...groups.values()].sort((a,b)=>a.key-b.key)
  for(const g of rows)g.octave=usable.filter(k=>(k-g.key)%12===0).sort((a,b)=>Math.abs(a-g.key)-Math.abs(b-g.key))[0]??null
  const kit=t.kind==='drums'||t.preset?.bank===128||inst.id==='salamander'
  const ignoreTuning=!!t.tuningCents&&inst.id!=='builtin'&&!['sfz','sfizz'].includes(inst.engine)
  if(ignoreTuning)issues.push(`${inst.id} 无法执行整轨微调 ${t.tuningCents} 音分。忽略后按原键演奏。`)
  if(control.size)issues.push(`原谱 MIDI ${[...control].join('/')} 涉及原音源或目标音源的奏法切换键，无法确认两边含义相同。忽略后跳过这些控制事件，不把它们当普通音播放。`)
  let ignorePitch=false
  try{
    if(kit&&sounding.some(n=>n.bend?.length||n.tail_cents))throw Error('鼓组按键位触发打击乐，不能保证执行旋律弯音或尾音')
    checkPitch({...t,notes:sounding},inst,t.preset)
  }catch(e){ignorePitch=true;issues.push(e.message+'。忽略后仅本轨播放不使用弯音和尾音，保留原曲线。')}
  const policy={instrument:inst.id,...(t.preset&&{bank:t.preset.bank,program:t.preset.program}),
    ...(switches.size&&{switches:[...switches]}),...(control.size&&{ignoreSwitches:[...control]}),
    ...(ignorePitch&&{ignorePitch}),...(ignoreTuning&&{ignoreTuning})}
  const silentKeys=Array.from({length:176},(_,i)=>i-24).filter(k=>!playable(k)&&!switches.has(k))
  const blocked=locked?'越界音符含锁定项，请先解锁。':t.expressionLayers?.length?'请先处理已有演唱图层。':null
  return {rows,count,policy,silentKeys,issues,usable,blocked,kit,
    canOctave:!blocked&&!kit&&rows.every(g=>g.octave!=null),
    actual:min===Infinity?null:[min,max],supported:available.length?[available[0],available.at(-1)]:null,
    partial:inst.engine==='sfizz'&&!map,source:inst.id,name:inst.name,preset:t.preset,kind:t.kind,track:t.id}
}

// Mutate only the private copy loaded for this request. Workspace commits it
// once, after checking the project and catalog revisions again.
export async function assignSource(p,op,catalog,{signal,ui=false,preview=false}={}){
  const t=p.tracks.find(t=>t.id===op.track)
  assert(t&&!['audio','vocal'].includes(t.kind)&&!t.locked,'请选择未锁定的乐器轨道')
  const before=structuredClone(p),old=catalog.instruments.find(x=>x.id===t.instrument)
  for(const key of ['preview','ignoreTechniques','audition'])assert(op[key]==null||typeof op[key]==='boolean',`${key} 需为布尔值`)
  assert(op.previewOnly==null,'assignSource 的预览开关为 preview:true')
  const prior=[...new Set([...(old?.switches||[]),...(t.sourcePolicy?.switches||[]),...(t.sourcePolicy?.ignoreSwitches||[])])]
  const spec=op.source
  const samePatch=spec?.instrument===t.instrument&&spec?.preset?.bank===t.preset?.bank&&spec?.preset?.program===t.preset?.program
  manageTrack(p,{op:'source',track:t.id,source:spec},false,catalog)
  const inst=catalog.instruments.find(x=>x.id===t.instrument)
  const {keys}=await inspectSource(inst,t.preset,signal)
  const r=assignmentReport(t,{...inst,samePatch},keys,prior)
  const byKey=new Map(r.rows.map(g=>[g.scoreKey,g]))
  const method=op.method||'strict'
  assert(['strict','mute','octave','manual','split'].includes(method),'未知音域处理方式')
  if(r.count&&method==='strict')return {...r,written:false,requires:'range'}
  if(r.count&&method==='mute')r.policy.silentKeys=r.silentKeys
  if(r.count&&['octave','manual','split'].includes(method)){
    assert(!r.blocked,r.blocked)
    const affected=t.notes.filter(n=>byKey.has(n.key))
    if(!ui&&!preview){const reviewed=new Set(op.reviewIds||[]);assert(affected.every(n=>!cautionFields(n).length||reviewed.has(n.id)),'涉及手调音符，请先核对并提供 reviewIds')}
    if(method==='split'){
      assert(p.tracks.length<64,'已达到 64 轨上限')
      const lane=track(t.kind,t.name.slice(0,130)+' · 备用')
      for(const k of ['gain','pan','solo','mute','fx','automation','rig','performance','transpose','tuningCents'])if(t[k]!==undefined)lane[k]=structuredClone(t[k])
      lane.notes=affected;t.notes=t.notes.filter(n=>!byKey.has(n.key));p.tracks.push(lane)
      const second=await assignSource(p,{track:lane.id,source:op.backup},catalog,{signal,ui,preview})
      assert(!second.requires,`备用音源仍有不兼容项，请另选：${second.count?second.count+' 个音符越界':second.issues.join('；')}`)
    }else{
      assert(method!=='octave'||r.canOctave,'无法用八度移动覆盖全部越界音，鼓组也不能自动移八度')
      for(const n of affected){
        const g=byKey.get(n.key),k=method==='octave'?g.octave:op.replacements?.[g.key]
        assert(r.usable.includes(k),'请选择每个越界音的有效替代音高')
        n.key=k-(t.transpose||0)
      }
      if(ui)markManual(before,p)
    }
    manualCheck(before,p)
    // A previously silent voice may now overlap a bent note.
    if(method!=='split'){
      const updated=assignmentReport(t,{...inst,samePatch},keys,prior)
      assert(!updated.count,'调整后仍有未映射音符')
      r.policy=updated.policy;r.issues=updated.issues
    }
  }
  if(r.issues.length&&op.ignoreTechniques!==true)return {...r,written:false,requires:'technique'}
  if(r.policy.silentKeys||r.policy.switches||r.issues.length)t.sourcePolicy=r.policy
  const played=performanceTrack(t,inst.id,inst,[])
  checkPitch(played,inst,t.preset)
  return {...r,written:false}
}
