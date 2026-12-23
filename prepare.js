// Read-only composition lookup. Keep the caller's Library, including its settings,
// disabled sources and catalog cache. A match is not an audition or a track edit.
import {checkQueries,listing} from './library.js'
import {readFileSync,statSync} from 'node:fs'
import {dirname,basename,join,relative} from 'node:path'
import {dataPath} from './data-paths.js'
import {shared} from './local-install.js'
import {trustedPath} from './resources.js'

// Snapshots belong to the scanned library, not to the distributable plugin.
// A missing snapshot or a changed bank is not a reason to block composition.
const snapshots=new Map()
export function reference(x,bank,program){
  if(!x.available||x.disabled||!x.fingerprint)return
  if(!x.root||basename(x.root)!=='采样')return
  try{
    const owner=dirname(x.root),global=shared.root&&[shared.root,shared.pack].some(p=>!relative(p,owner))
    if(!global&&basename(owner)!=='VocoMusic')return
    const file=global?trustedPath(join(shared.root,'记录','reference.json'),true):dataPath(dirname(owner),'记录','reference.json'),st=statSync(file)
    if(!st.isFile()||st.size>16*1024*1024)return
    if(snapshots.get(file)?.time!==st.mtimeMs){
      if(snapshots.size>=4)snapshots.clear()
      snapshots.set(file,{time:st.mtimeMs,patches:JSON.parse(readFileSync(file,'utf8')).patches})
    }
    const row=snapshots.get(file).patches[[x.id,bank,program].join(':')]
    return row?.fingerprint===x.fingerprint&&row.measured?row:undefined
  }catch{return undefined}
}

const drumAliases={kick:36,snare:38,hat:42,open:46,tom:45,crash:49,ride:51,pedal:44}
const sdk={
  time:'拍从 0、小节从 1 起；480 tick/拍；C4=60。submit/produce 预置 SDK，无需 import/save。',
  signatures:[
    's=Project(title,bpm=110,bars=16,beats=4); s.bar(n,beat=0); s.section(first,bars,name=None)',
    't=s.instrument(id,kind=kind); SF2 加 bank=…,program=…；s.vocal(voice); d=s.drums(id)',
    't.note(start,duration,key,velocity=90,lyric=None); t.notes(rows,at=0,repeat=1,step=None)',
    'd.drums([(at,key,velocity)],repeat=1,step=None); t.phrase(start,lyrics,[(key,duration)])',
    't.play(Phrase([(at,dur,key,vel)],length=n)); t.play_pattern(Pattern([(at,dur,vel)],length=n),pitches)',
  ],
  more:'music_knowledge guide(topic="submit")',
}

// This is a score target, never an A2 voice, sample or playable instrument ID.
export function externalSinger(query){
  if(typeof query!=='string'||!/^(洛天依|luotianyi)$/i.test(query.replace(/[\s_-]/g,'')))return
  return {id:'luotianyi',name:'洛天依',engine:'xstudio',status:'external_only',score:true,localRender:false,
    externalRender:'X Studio',export:['svip3'],deliveryTarget:'svip3',bindDryVocal:true}
}

function capabilities(x,bank){
  if(x.disabled||!x.available||x.engine==='discovery'||!x.kinds?.length)return []
  if(x.engine==='a2')return ['vocalMode=a2']
  const drums=bank===128||x.id==='salamander'||x.kinds.every(k=>k==='drums')
  if(drums)return ['drums']
  const caps=['transpose','velocity']
  if(['builtin','sfz','sfizz'].includes(x.engine))caps.push('tuningCents','bend')
  if(x.engine==='sf2')caps.push('bend')
  return caps
}

function candidate(x,hit){
  // A bank-only match has no chosen program. Show the renderer's actual default
  // as such, not an invented GM patch or a range borrowed from another preset.
  const fallback=hit.bank==null?x.presets?.[0]:undefined
  const bank=hit.bank??fallback?.bank,program=hit.program??fallback?.program
  const range=fallback?x.keyRanges?.[0]:hit.range
  const mappedRange=bank!=null?range:x.mappedRange
  const single=bank===0&&x.singleSampleGuitars?.includes(program)
  const limits=[x.notice?.replace(/^sfizz · \d+ 个采样引用；仅静态检查，需实际试奏。\s*/,''),
    single?'本机 SC-88 此吉他为单采样跨键移调，极端音区音色会变。':'',x.traits?.summary].filter(Boolean)
  const item={...hit,engine:x.engine,format:x.format,bank,program,range,mappedRange,testedRange:x.testedRange,
    capabilities:capabilities(x,bank),limitations:limits.join(' ').slice(0,320)||undefined}
  if(fallback)item.defaultPreset=fallback.name
  if(x.articulations?.length)item.articulations=x.articulations.slice(0,10)
  if(x.switches?.length)item.switches=x.switches.slice(0,16)
  if(x.keyAliases)item.keyAliases=x.keyAliases
  const sample=reference(x,bank,program)
  if(sample){item.rawRmsDb=sample.rmsDb;item.rawAttackMs=sample.attackMs;item.referenceStatus=sample.status}
  if(x.keys?.length&&hit.kinds.length===1&&hit.kinds[0]==='drums'&&x.keys.length<=32)item.keys=x.keys
  return item
}

function sampleLevels(measurements){
  const rows=measurements?.keys?.filter(r=>Number.isFinite(r.rmsDb)&&Number.isFinite(r.peakDb))
  if(!rows?.length)return
  const rms=rows.map(r=>r.rmsDb)
  return {source:'原始样本有效段，非成品；不含音源增益与效果',velocity:measurements.velocity,
    rmsDbFS:[Math.min(...rms),Math.max(...rms)],peakDbFS:Math.max(...rows.map(r=>r.peakDb))}
}

async function auditHit(x,item,deep,signal){
  if(item.disabled||!['sf2','sfz'].includes(x.format))return {status:'unsupported'}
  const {auditSource}=await import('./sound/audit.js')
  const preset=item.bank==null?undefined:{bank:item.bank,program:item.program}
  try{
    const r=await auditSource(x,{preset,deep,signal})
    const {status,summary,range,mappingComplete,sampleCount,warnings,measurements}=r
    return {status,summary:summary?.slice(0,220),range,mappingComplete,sampleCount,warnings:warnings?.slice(0,3),
      measuredKeys:measurements?.keys?.length,anomalies:measurements?.anomalies?.length,levels:sampleLevels(measurements)}
  }catch(error){
    signal?.throwIfAborted();if(error.name==='AbortError')throw error
    return {status:'invalid',summary:String(error.message||error).slice(0,180)}
  }
}

export async function prepare(library,a={},signal){
  signal?.throwIfAborted()
  if(a.instruments!==undefined&&a.queries!==undefined)throw Error('instruments 和 queries 只选一项')
  const queries=a.instruments===undefined?a.queries:a.instruments
  if(queries!==undefined)checkQueries(queries)
  const {limit=2}=a
  if(!Number.isInteger(limit)||limit<1||limit>5)throw Error('limit 须为 1–5 的整数')
  for(const key of ['refresh','sdk','audit','deep'])if(a[key]!==undefined&&typeof a[key]!=='boolean')throw Error(key+' 须为布尔值')
  const cat=await library.catalog(a.refresh===true)
  signal?.throwIfAborted()
  const voices=cat.voices||[],pool=[...cat.instruments,...voices]
  const environment={ffmpeg:cat.ffmpeg,a2:cat.a2,sfzEngine:cat.sfzEngine,sfzError:cat.sfzError,
    instruments:cat.instruments.length,available:cat.instruments.filter(x=>x.available&&!x.disabled).length,
    voices:voices.filter(x=>x.available&&!x.disabled).slice(0,8).map(({id,name})=>({id,name})),
    partial:!!cat.partial,issues:cat.issues?.length?cat.issues.slice(0,2):undefined}
  const items=queries?listing({...cat,instruments:pool},{queries,limit}).items:[]
  const sources=new Map(pool.map(x=>[x.id,x])),audits=new Map()
  for(const row of items){
    const singer=externalSinger(row.query)
    if(singer){
      row.items.unshift({...singer,available:false,kinds:['vocal'],capabilities:['score','svip3','bindVocal'],
        limitations:'仅外部歌手工程：用 singer:"洛天依" 或 s.vocal("洛天依")；不作本地音源，交付 SVIP3 并回读，未合成歌声。见 guide xstudio。'})
      row.total++;row.items.length=Math.min(row.items.length,limit);row.next=row.total>limit?limit:null
    }
    for(const [i,hit] of row.items.entries()){
      signal?.throwIfAborted()
      if(singer&&i===0)continue
      const x=sources.get(hit.id),item=row.items[i]=candidate(x,hit)
      if(!a.audit&&!a.deep)continue
      const key=[item.id,item.bank,item.program].join(':')
      if(!audits.has(key))audits.set(key,await auditHit(x,item,!!a.deep,signal))
      signal?.throwIfAborted()
      item.audit=audits.get(key)
      if(item.audit.mappingComplete&&item.audit.range)item.mappedRange=item.audit.range
    }
  }
  return {environment,items,drumAliases:{...drumAliases},...(a.sdk===false?{}:{sdk:structuredClone(sdk)}),
    hint:'kinds 兼容轨型，testedRange 既有实测，mappedRange 映射边界。rawRmsDb / rawAttackMs 是原采样抽测范围，非混音电平；partial 为部分解析。鼓别名不替代非 GM 键表。SF2/sfizz 弯音不能叠音。可用不代表已试听或获授权。更多用 sources 查 ID/预设。'}
}
