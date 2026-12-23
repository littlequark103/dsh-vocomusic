import {extname} from 'node:path'
import {access,check} from './audit-io.js'
import {soundfont} from './audit-sf2.js'
import {sfz,drumMap} from './audit-sfz.js'
import {measure} from './audit-measure.js'

const cache=new Map()
const numeric=(a,b)=>a-b
const unique=a=>[...new Set(a)].sort(numeric)
const empty={range:[],mappedRanges:[],mappingComplete:false,regions:0,sampleCount:0,rootKeys:[],velocityLayers:0,roundRobin:0,maxLayers:0,aliases:[],maxTranspose:0}
const ranges=keys=>keys.reduce((out,k)=>{
  if(out.at(-1)?.[1]===k-1)out.at(-1)[1]=k
  else out.push([k,k])
  return out
},[])

// Count overlapping layers at velocity boundaries. Sequence positions are
// exclusive, as are disjoint random intervals. Different sequence lengths may
// not coincide, so their summed maxima are a conservative upper bound.
function layers(zones,stats,budget) {
  const velocities=unique(zones.map(r=>r.min))
  check((budget.left-=velocities.length*zones.length)>=0,'分区交叉展开过多')
  stats.velocityLayers=Math.max(stats.velocityLayers,new Set(zones.map(r=>r.min*128+r.max)).size)
  for(const vel of velocities){
    const seqs=new Map(),choices=new Set();let always=0
    for(const z of zones) {
      if(vel<z.min||vel>z.max)continue
      if(!z.seq||z.seq===1&&z.left===0&&z.right===1){always++;continue}
      if(!seqs.has(z.seq))seqs.set(z.seq,new Map())
      const slots=seqs.get(z.seq)
      if(!slots.has(z.pos))slots.set(z.pos,[])
      slots.get(z.pos).push([z.left,1],[z.right,-1])
      choices.add(`${z.seq}:${z.pos}:${z.left}:${z.right}`)
    }
    let simultaneous=always
    for(const slots of seqs.values()){
      let peak=0
      for(const events of slots.values()){
        let count=0
        for(const [,delta] of events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]))peak=Math.max(peak,count+=delta)
      }
      simultaneous+=peak
    }
    stats.maxLayers=Math.max(stats.maxLayers,simultaneous)
    if(choices.size>1)stats.roundRobin=Math.max(stats.roundRobin,choices.size)
  }
}

function describe(bank,kit) {
  const {warnings,rows}=bank,attacks=rows.filter(r=>!r.release),byKey=new Map(),signatures=new Map(),budget={left:4000000}
  const stats={...empty,mappingComplete:bank.mappingComplete??true,regions:rows.length,sampleCount:new Set(rows.map(r=>r.sample)).size,
    rootKeys:unique(attacks.map(r=>r.root).filter(Number.isInteger)),releaseRegions:rows.length-attacks.length}
  if(bank.preset){stats.preset=bank.preset;stats.bankSampleCount=bank.bankSampleCount}
  let previous
  for(let k=0;k<=127;k++) {
    const note=kit?drumMap[k]:k
    if(note==null)continue
    const zones=attacks.filter(r=>note>=r.lo&&note<=r.hi)
    if(!zones.length)continue
    byKey.set(k,zones)
    if(!previous||previous.length!==zones.length||zones.some((r,i)=>r!==previous[i])) {
      layers(zones,stats,budget);previous=zones
    }
    for(const r of zones)if(r.root!=null)stats.maxTranspose=Math.max(stats.maxTranspose,Math.abs(((r.fixed??note)-r.root)*r.track+r.tune)/100)
    const sig=[...new Set(zones.map(r=>r.sample))].sort().join(',')
    if(!signatures.has(sig))signatures.set(sig,[])
    signatures.get(sig).push(k)
  }
  check(byKey.size,'没有可用的起音采样区')
  stats.aliases=[...signatures.values()].filter(a=>a.length>1)
  stats.mappedRanges=ranges([...byKey.keys()]);stats.range=[stats.mappedRanges[0][0],stats.mappedRanges.at(-1)[1]]
  stats.maxTranspose=Math.round(stats.maxTranspose*100)/100
  if(stats.mappedRanges.length>1)warnings.add('音域内有未映射键，请按连续键段选音。')
  if(stats.maxTranspose>=12)warnings.add(`最大移调 ${stats.maxTranspose} 半音；边缘键可能出现明显拉伸或音色变化。`)
  if(stats.aliases.length)warnings.add(`${stats.aliases.length} 组键共用相同起音采样集合，不一定同音高。`)
  if(stats.maxLayers>1)warnings.add(`同键同力度最多 ${stats.maxLayers} 个重叠起音区（含可能的左右声道）；不等于轮替。`)
  if(kit)warnings.add('键域与别名按 Salamander 宿主 GM 输入统计，根键为原映射编号。')
  const summary=`${stats.regions} 区 · ${stats.sampleCount} 个原始采样引用 · ${stats.rootKeys.length} 个根键 · 最多 ${stats.velocityLayers} 力度区 / ${stats.roundRobin||'无'}轮替或随机 / ${stats.maxLayers} 叠层 · 最大移调 ${stats.maxTranspose} 半音`
  return {stats,summary,byKey}
}

/** Static map audit by default. Input must be a host-resolved catalog record,
 * never a client-supplied filename. No source, score or settings are modified. */
export async function auditSource(inst,{preset,deep=false,signal,keys}={}) {
  signal?.throwIfAborted()
  const id=inst?.id,format=String(inst?.format||(typeof inst?.path==='string'?extname(inst.path).slice(1):'')).toLowerCase()
  try {
    check(['sf2','sfz'].includes(format),'仅审计 SF2 / SFZ；未加载 VST 或其他封闭音源，不能推断内部采样。','unsupported')
    check(typeof inst.path==='string'&&extname(inst.path).toLowerCase()==='.'+format,'音源路径与格式不匹配')
    const io=access(inst,signal),request=format==='sf2'?(preset??inst.preset):undefined,kit=format==='sfz'&&id==='salamander'
    if(request!=null)check(Number.isInteger(request.bank)&&Number.isInteger(request.program),'SF2 需明确指定 bank / program')
    if(deep&&keys!=null)check(Array.isArray(keys)&&keys.length<=128&&keys.every(k=>Number.isInteger(k)&&k>=0&&k<=127),'测量键需为 MIDI 0–127，最多 128 个')
    const focus=deep&&keys?.length?unique(keys):undefined
    const key=JSON.stringify([id,io.file,io.root,request?.bank,request?.program,!!deep,focus]),prev=cache.get(key)
    if(prev){
      cache.delete(key)
      // An edited program may have removed an old sample entirely. Validate
      // old dependencies separately so they cannot invalidate the new graph.
      const same=await access(inst,signal).validate([...prev.deps.keys()],prev.deps).catch(()=>false)
      signal?.throwIfAborted()
      if(same) {
        cache.set(key,prev);return {...structuredClone(prev.value),cached:true}
      }
    }
    const bank=format==='sf2'?await soundfont(io,request):await sfz(io)
    const {stats,summary,byKey}=describe(bank,kit)
    if(deep)stats.measurements=await measure(io,byKey,focus,bank)
    signal?.throwIfAborted()
    const result={id,format,...stats,status:bank.partial?'partial':'ok',summary,warnings:[...bank.warnings],cached:false}
    // Small in-memory LRU, revalidated against every include and sample on use.
    if(!bank.noCache){
      cache.set(key,{value:structuredClone(result),deps:io.deps})
      while(cache.size>48||[...cache.values()].reduce((n,v)=>n+v.deps.size,0)>24000)cache.delete(cache.keys().next().value)
    }
    return result
  }catch(e){
    signal?.throwIfAborted()
    const reason=e.code?`音源或引用资源无法读取（${e.code}）`:e.message
    return {id,format,...structuredClone(empty),status:e.status||'invalid',summary:reason,warnings:[reason],cached:false}
  }
}
