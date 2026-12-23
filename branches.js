// Forks are ordinary projects. Their parent revision (not a mutable branch name)
// identifies the immutable merge base; media and track/note identities survive.
import fs from 'node:fs'
import {isDeepStrictEqual as same} from 'node:util'
import {uid} from './base.js'
import {assert,rangeOf,resolveTrack,validate} from './score.js'
import {externalStatus} from './external.js'
import {manualFields} from './manual.js'

const index=rows=>new Map(rows?.map(row=>[row.id,row]))
const fields='start duration key velocity lyric pinyin consonant tail_cents bend phonemes vocalCurves'.split(' ')
const different=(a,b,keys)=>keys.filter(k=>!same(a?.[k],b?.[k]))
const touches=(n,r)=>n&&(!r||n.start<r[1]&&n.start+n.duration>r[0])
const noteInfo=n=>n&&({start:n.start,duration:n.duration,key:n.key,velocity:n.velocity,lyric:n.lyric,points:n.bend?.length})
const guarded=n=>n&&(n.locked||n.hand||manualFields(n).length||n.legacyFields?.length||n.xs)
const layerIds=t=>new Set(t.expressionLayers?.bases?.map(b=>b.id))

function read(file){
  const st=fs.lstatSync(file)
  assert(st.isFile()&&st.size<=52*1024*1024,'工程记录无效或过大')
  return JSON.parse(fs.readFileSync(file,'utf8'))
}
function metadata(w,id){
  const meta=read(w.meta(id))
  assert(meta.id===id,'分支工程标识不符')
  return meta
}
function ancestor(w,target,source){
  if(source.parentId===target.id)return {meta:target,revision:source.parentRevision,children:[source]}
  if(target.parentId===source.id)return {meta:source,revision:target.parentRevision,children:[target]}
  assert(target.parentId&&target.parentId===source.parentId,'请选择父子工程或直接共享父工程的两个分支')
  return {meta:metadata(w,target.parentId),revision:Math.min(target.parentRevision,source.parentRevision),children:[target,source]}
}

// Bound the detail page independently of total counts. A moved note belongs to
// both windows, even when its new position lies outside the selected range.
function compare(current,source,a){
  const range=a.range==null?null:rangeOf(current,a.range)
  const offset=Math.max(0,a.offset??0),limit=Math.max(1,Math.min(32,a.limit??8))
  const left=index(current.tracks),right=index(source.tracks)
  const ids=a.track?[resolveTrack(current,a.track).id]:new Set([...left.keys(),...right.keys()])
  const projectFields=different(current,source,['bpm','tempo','beats','bars','key','master','markers','assets'])
  const items=[],tracks=[]
  let total=0,addedNotes=0,removedNotes=0,updatedNotes=0
  for(const id of ids){
    const x=left.get(id),y=right.get(id),before=index(x?.notes),after=index(y?.notes)
    const trackFields=x&&y?different(x,y,['kind','name','locked','gain','pan','mute','solo','voice','singer','role','instrument','preset','fx','rig','automation','performance','transpose','tuningCents','clips','assetId','backing','externalVocal','pendingSinger','xs','expressionLayers']):[x?'removed':'added']
    const start=total
    for(const noteId of new Set([...before.keys(),...after.keys()])){
      const local=before.get(noteId),incoming=after.get(noteId)
      if(!touches(local,range)&&!touches(incoming,range)||same(local,incoming))continue
      if(!local)addedNotes++;else if(!incoming)removedNotes++;else updatedNotes++
      if(total++>=offset&&items.length<limit)items.push({track:id,noteId,current:noteInfo(local),source:noteInfo(incoming),
        fields:different(local,incoming,[...fields,'locked','hand','manualFields','legacyFields','xs'])})
    }
    if(total!==start||trackFields.length)tracks.push({track:id,fields:trackFields,changedNotes:total-start})
  }
  return {status:'compared',projectFields,changedNotes:total,addedNotes,removedNotes,updatedNotes,total,offset,next:offset+items.length<total?offset+items.length:null,items,tracks}
}

function plan(base,current,source,a){
  assert(a.track&&Array.isArray(a.range),'局部合并必须指定 track 和绝对 tick 范围 range:[起,止)')
  const range=rangeOf(current,a.range),track=resolveTrack(current,a.track)
  rangeOf(source,range)
  const lanes=[base,current,source].map(p=>p.tracks.find(t=>t.id===track.id))
  assert(lanes.every(t=>t&&t.kind===track.kind&&t.kind!=='audio'),'仅合并三版中 ID、类型一致的乐谱轨')
  const [before,local,incoming]=lanes.map(t=>index(t.notes)),result=new Map(local)
  const layers=lanes.map(layerIds),conflicts=[],items=[]
  let conflictsTotal=0,addedNotes=0,removedNotes=0,updatedNotes=0
  function conflict(reason,noteId){
    conflictsTotal++
    if(conflicts.length<12)conflicts.push({reason,noteId})
  }
  if(lanes.some(t=>t.locked))conflict('轨道已锁定')
  if(lanes.some(t=>Object.values(t.xs?.lines||{}).some(line=>line?.length)))conflict('轨道含外部手绘参数线')
  if(different(current,source,['bpm','beats','tempo']).length)conflict('两端速度图或拍号不同，请先校对时间轴')
  const elsewhere=new Set()
  for(const p of [base,current,source])for(const t of p.tracks)if(t.id!==track.id)for(const n of t.notes)elsewhere.add(n.id)
  // Notes are atomic. A branch-only change may be picked; target-only edits
  // stay intact. Never infer a deletion by just filtering the source window.
  for(const id of new Set([...before.keys(),...incoming.keys()])){
    const b=before.get(id),c=local.get(id),s=incoming.get(id),versions=[b,c,s].filter(Boolean)
    if(!versions.some(n=>touches(n,range))||same(b,s)||same(c,s))continue
    if(elsewhere.has(id)){conflict('音符 ID 跨轨移动或被复用',id);continue}
    if(versions.some(n=>n.start<range[0]||n.start+n.duration>range[1])){conflict('音符跨越范围边界，或移动前后不在同一选区',id);continue}
    if(versions.some(guarded)||layers.some(set=>set.has(id))){conflict('涉及锁定、手调、外部音符或表现图层',id);continue}
    if(!same(b,c)){conflict('双方修改或删除了同一音符',id);continue}
    if(!s){result.delete(id);removedNotes++}
    else{
      // Only the editable note payload crosses projects. No track bindings,
      // owner edit marks, lock commands or external metadata are imported.
      const n={...c,id}
      for(const key of fields){if(Object.hasOwn(s,key))n[key]=s[key];else delete n[key]}
      if(same(n,c))continue
      if(!c)addedNotes++;else updatedNotes++
      result.set(id,n)
    }
    if(items.length<8)items.push({noteId:id,current:noteInfo(c),source:noteInfo(s),fields:different(c,s,fields)})
  }
  const changedNotes=addedNotes+removedNotes+updatedNotes
  if(!conflictsTotal&&changedNotes){
    track.notes=[...result.values()]
    try{
      validate(current)
      let prev
      for(const n of track.notes){
        if(prev&&(track.kind==='vocal'&&prev.start+prev.duration>n.start||prev.start===n.start&&prev.key===n.key))conflict('合并后人声重叠或同音重复',n.id)
        prev=n
      }
    }catch(e){conflict('合并后工程无效：'+e.message)}
  }
  return {track:track.id,range,changedNotes,addedNotes,removedNotes,updatedNotes,conflictsTotal,conflicts,items,
    ...(track.externalVocal&&!conflictsTotal&&{externalVocal:externalStatus(current,track)})}
}

export function branches(w,sid,a,{guard=()=>{},signal,ui=false}={}){
  const verify=()=>{guard();signal?.throwIfAborted();return w.check(sid,a)}
  const target=verify()
  if(a.action==='branch'){
    const revision=a.from??target.revision
    assert(Number.isSafeInteger(revision)&&revision>0&&revision<=target.revision,'请指定已保存的来源版本 from')
    const fork=w.load(target,revision),record=target.versions.find(v=>v.revision===revision)
    fork.id=uid();fork.title=a.title??`${fork.title.slice(0,110)} · v${revision} 分支`
    const baseline=record.baseline?read(w.local(record.baseline)):undefined
    verify()
    const saved=w.commit(sid,fork,`从 v${revision} 建立分支`,null,false,{parent:{...target,revision},baseline})
    return {...saved,activeId:target.id,parentRevision:revision,written:true}
  }
  assert(a.action==='compareBranches'||a.action==='mergeBranch','未知分支操作')
  assert(a.branchId&&a.branchId!==target.id&&Number.isSafeInteger(a.branchRevision)&&a.branchRevision>0,'请提供另一分支 branchId 和 branchRevision')
  const checkSource=()=>{
    const other=metadata(w,a.branchId)
    assert(other.revision===a.branchRevision,'分支版本冲突：来源现为 v'+other.revision+'，请重新比较')
    return other
  }
  const other=checkSource(),origin=ancestor(w,target,other)
  const current=w.load(target),source=w.load(other)
  const info={id:target.id,revision:target.revision,branchId:other.id,branchRevision:other.revision,base:{id:origin.meta.id,revision:origin.revision},written:false}
  if(a.action==='compareBranches')return {...info,...compare(current,source,a)}
  assert(!ui,'请通过会话工具提交局部合并')
  // A legacy experiment may have been made from an unrelated import. Its
  // parent link alone is not sufficient proof of shared note identities.
  for(const child of origin.children){
    assert(Number.isSafeInteger(child.parentRevision)&&child.parentRevision>0,'分支缺少可靠来源修订')
    const first=w.load(child,1),parent=w.load(origin.meta,child.parentRevision)
    assert(same({...first,id:parent.id,title:parent.title,revision:parent.revision},parent),'首版并非父工程原样分支，请使用 branch 创建同源分支')
  }
  const result=plan(w.load(origin.meta,origin.revision),current,source,a)
  const report={...info,...result}
  if(result.conflictsTotal)return {...report,status:'conflict'}
  if(!result.changedNotes)return {...report,status:'unchanged'}
  if(a.previewOnly!==false)return {...report,status:'preview',hint:'仅预览；确认后带相同两端修订和 previewOnly:false 提交，范围仅含音符。'}
  verify();checkSource()
  const saved=w.commit(sid,current,a.label||`局部合并 ${source.title.slice(0,64)} v${source.revision} [${a.range})`,target,false,{agentScore:true})
  return {...report,revision:saved.revision,file:saved.file,rebind:saved.rebind,status:'merged',written:true}
}
