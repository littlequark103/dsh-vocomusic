import {isDeepStrictEqual as same} from 'node:util'
import {validate} from './score.js'
import {manualFields,cautionFields} from './manual.js'

// Only score content travels from the SDK into the working copy. In particular
// never accept identity, author/hand flags, editor commands or envelope history
// from a patch. Never infer entity identity from names, indices or nearby notes.
const projectKeys = 'title key bpm beats bars master tempo markers'.split(' ')
const trackKeys = 'kind name color gain pan mute solo locked instrument preset voice role singer automation tuningCents transpose rig'.split(' ')
const noteKeys = 'start duration key velocity lyric pinyin consonant tail_cents bend phonemes vocalCurves locked'.split(' ')
const subkeys = {fx:['low','mid','high','compress','delay','reverb'],performance:['attack','dynamics']}
const pick = (obj,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]]))
const byId = list => new Map(list.map(row=>[row.id,row]))
const contentNote = n => ({id:n.id,...pick(n,noteKeys)})
function contentTrack(t){
  const out={id:t.id,...pick(t,trackKeys),notes:t.notes.map(contentNote),clips:t.clips}
  // A new SDK lane may request an external singer, never an audio binding.
  if(t.pendingSinger)out.pendingSinger=t.pendingSinger
  for(const [field,keys] of Object.entries(subkeys))if(t[field])out[field]=pick(t[field],keys)
  return out
}

// base and incoming are the last successful and the new *source* snapshots,
// respectively. current is the editable project (whose id/revision differ).
// Saving the merged result as the next source base would lose local overrides.
export function mergeScore(base,current,incoming){
  const conflicts=[]
  const summary={addedNotes:0,removedNotes:0,updatedNotes:0,keptNotes:0,addedTracks:0,removedTracks:0,updatedTracks:0,updatedFields:0,conflicts:0}
  function conflict(reason,where={}){
    summary.conflicts++
    if(conflicts.length<32)conflicts.push({reason,...where})
  }
  const finish=project=>({project:conflicts.length?structuredClone(current):project,conflicts,summary})
  if(!base?.id||!current?.id||base.id!==incoming?.id){
    conflict('缺少同源 SDK 基线或源工程 ID 变化；请核对首稿与 sync_id')
    return finish()
  }

  // An id reused across parents could otherwise masquerade as a delete + add.
  const owners=new Map()
  for(const p of [base,current,incoming]){
    const ids=new Set([p.id])
    function check(id,owner){
      if(typeof id!=='string'||!id||ids.has(id)||owners.has(id)&&owners.get(id)!==owner)conflict('对象 ID 缺失、重复或跨轨复用',{field:id})
      ids.add(id);owners.set(id,owner)
    }
    for(const t of p.tracks){
      check(t.id,'track')
      if(typeof t.id==='string'&&t.id.startsWith('sdkdup_'))conflict('同类同名轨身份不明确；需从首稿指定唯一 sync_id',{track:t.id})
      for(const n of t.notes)check(n.id,'note:'+t.id)
      for(const c of t.clips)check(c.id,'clip:'+t.id)
    }
  }
  if(conflicts.length)return finish()
  const sdk=/^sdkp_[0-9a-f]{32}$/.test(base.id)
  const protectedKeys=n=>sdk&&!n.xs&&!n.legacyFields?.length?manualFields(n):cautionFields(n)
  const protectedNote=n=>n.locked||n.xs||protectedKeys(n).length>0
  const protectedTrack=t=>t.locked||t.notes.some(protectedNote)||t.clips.length||t.assetId||t.take||t.externalVocal||t.pendingSinger

  // Arrays (e.g. tempo, bend) are atomic; mixer controls are independent.
  function fields(b,c,i,keys,where,guard=[],prefix=''){
    const out={...c}
    for(const k of keys){
      if(same(b[k],i[k])||same(c[k],i[k]))continue
      if(guard.includes(k)||!same(c[k],b[k])){
        conflict(guard.includes(k)?'受保护字段':'双方修改同一字段',{...where,field:prefix+k})
        continue
      }
      if(Object.hasOwn(i,k))out[k]=i[k];else delete out[k]
      summary.updatedFields++
    }
    return out
  }

  function mergeNote(b,c,i,where){
    if(c.locked||c.xs){
      if(!same(contentNote(b),contentNote(i))&&!same(contentNote(c),contentNote(i)))conflict('音符已锁定或带外部手调',where)
      summary.keptNotes++;return c
    }
    const keys=protectedKeys(c)
    if(c.phonemes&&['lyric','pinyin','duration'].some(k=>!same(b[k],i[k])&&!same(c[k],i[k])))conflict('改字或改时长涉及已调音素，请先核对发音',where)
    if(c.vocalCurves&&!same(b.duration,i.duration)&&!same(c.duration,i.duration))conflict('改时长涉及歌声曲线，请先核对时间轴',where)
    const out=fields(b,c,i,noteKeys,where,keys)
    if(!same(c,out))summary.updatedNotes++
    if(!same(c,b)||keys.length)summary.keptNotes++
    return out
  }

  function mergeTrack(b,c,i,where){
    if(c.assetId||b.assetId||i.assetId){
      if(!same(contentTrack(b),contentTrack(i))||b.assetId!==i.assetId||b.backing!==i.backing)conflict('请通过素材操作修改音频轨，SDK 同步不替换录音',where)
      return c
    }
    if(c.locked){
      if(!same(contentTrack(b),contentTrack(i))&&!same(contentTrack(c),contentTrack(i)))conflict('轨道已锁定',where)
      summary.keptNotes+=c.notes.length;return c
    }
    if(!same(b.clips,i.clips))conflict('SDK 同步不修改音频片段',where)
    if(b.pendingSinger!==i.pendingSinger)conflict('外部歌手类型变化，请另建独立声部或绑定原轨',where)
    const out=fields(b,c,i,trackKeys,where)
    for(const [key,keys] of Object.entries(subkeys)){
      if(same(b[key],i[key]))continue
      const value=fields(b[key]||{},c[key]||{},i[key]||{},keys,where,[],key+'.')
      if(Object.keys(value).length)out[key]=value;else delete out[key]
    }
    out.notes=mergeList(b.notes,c.notes,i.notes,c.id)
    out.notes.sort((a,b)=>a.start-b.start||a.key-b.key)
    if(!same(c,out))summary.updatedTracks++
    return out
  }

  function mergeList(baseRows,localRows,sourceRows,track){
    const b=byId(baseRows),c=byId(localRows),i=byId(sourceRows)
    const content=track?contentNote:contentTrack
    const result=new Map(c)
    if(!sdk&&b.size&&i.size&&!sourceRows.some(row=>b.has(row.id))){
      conflict('旧稿对象 ID 全部变化，无法确认对应关系',track?{track}:{})
      return localRows.slice()
    }
    for(const [id,row] of b){
      const local=c.get(id),source=i.get(id),where=track?{track,note:id}:{track:id}
      if(!local){
        if(source&&!same(content(row),content(source)))conflict('本地已删除，源稿又修改',where)
      }else if(!source){
        if((track?protectedNote(local):protectedTrack(local))||!same(row,local)){
          conflict('源稿删除了已保护或本地改过的对象',where)
        }else{
          result.delete(id)
          if(track)summary.removedNotes++
          else {summary.removedTracks++;summary.removedNotes+=local.notes.length}
        }
      }else result.set(id,(track?mergeNote:mergeTrack)(row,local,source,where))
    }
    for(const [id,row] of i){
      if(b.has(id))continue
      const where=track?{track,note:id}:{track:id}
      if(c.has(id)){
        if(!same(content(row),content(c.get(id))))conflict('双方新增同 ID 对象',where)
      }else if(!track&&(row.clips.length||row.take||row.kind==='audio')){
        conflict('SDK 同步不添加外部音频',where)
      }else{
        result.set(id,content(row))
        if(track)summary.addedNotes++
        else {summary.addedTracks++;summary.addedNotes+=row.notes.length}
      }
    }
    if(track){
      for(const id of c.keys())if(!b.has(id))summary.keptNotes++
      return [...result.values()]
    }
    // Reorder common tracks only with agreement. Keep local-only tracks in
    // their slots; place new tracks next to the preceding source track.
    const shared=map=>[...map.keys()].filter(id=>b.has(id)&&c.has(id)&&i.has(id))
    const original=shared(b),local=shared(c),source=shared(i)
    const order=[...c.keys()].filter(id=>result.has(id))
    if(!same(original,source)&&!same(local,source)){
      if(!same(original,local))conflict('双方调整了轨道顺序',{field:'tracks'})
      else {let k=0;for(let j=0;j<order.length;j++)if(b.has(order[j]))order[j]=source[k++]}
    }
    let after=0
    for(const id of i.keys())if(result.has(id)){
      if(!c.has(id))order.splice(after,0,id)
      after=order.indexOf(id)+1
    }
    return order.map(id=>result.get(id))
  }

  const project=fields(base,current,incoming,projectKeys,{})
  project.tracks=mergeList(base.tracks,current.tracks,incoming.tracks)
  if(!conflicts.length){
    // Distinct local/source additions may collide musically despite unique IDs.
    // Validation sorts notes; work on a private copy, never on the caller's data.
    try{
      const checked=validate(structuredClone(project))
      for(const t of checked.tracks){
        let prev
        for(const n of t.notes){
          if(prev&&(prev.start===n.start&&prev.key===n.key||t.kind==='vocal'&&prev.start+prev.duration>n.start))
            conflict('合并后同音重复或人声音符重叠',{track:t.id,note:n.id})
          prev=n
        }
      }
      return finish(checked)
    }catch(error){conflict('合并后工程不合法：'+error.message)}
  }
  return finish()
}
