import {isDeepStrictEqual as same} from 'node:util'

const fields='key start duration velocity lyric pinyin consonant tail_cents bend phonemes vocalCurves'.split(' ')
const names=value=>Array.isArray(value)?fields.filter(key=>value.includes(key)):[]
const ownKeys=n=>fields.filter(k=>Object.hasOwn(n,k))
export function manualFields(n){
  const marked=names(n.manualFields)
  return marked.length?marked:n.hand?ownKeys(n):[]
}
export function cautionFields(n){
  const keys=new Set([...manualFields(n),...names(n.legacyFields)])
  if(n.xs)for(const k of ownKeys(n))keys.add(k)
  for(const k of ['pinyin','consonant','tail_cents','bend','phonemes','vocalCurves'])if(k==='bend'?n.bend?.length:n[k]!=null)keys.add(k)
  return [...keys]
}
function reset(n){
  for(const k of ['hand','manualFields','legacyFields','clearManual','provenance'])delete n[k]
}
// Imports can carry warnings from another editor, not proof of a local edit.
export function stripManual(project,{external=false}={}){
  for(const t of project.tracks)for(const n of t.notes){
    const marked=external?[...new Set([...names(n.legacyFields),...manualFields(n)])]:[]
    reset(n)
    if(marked.length)n.legacyFields=marked
  }
  return project
}
// Called only for an owner UI save. Derive changed fields from the stored
// revision; never trust an incoming provenance label or unmark unrelated data.
export function markManual(before,after){
  const tracks=new Map(before.tracks.map(t=>[t.id,t]))
  for(const track of after.tracks){
    const old=new Map((tracks.get(track.id)?.notes||[]).map(n=>[n.id,n]))
    for(const n of track.notes){
      const prev=old.get(n.id),clear=n.clearManual===true
      reset(n)
      if(prev?.legacyFields?.length)n.legacyFields=names(prev.legacyFields)
      const changes=prev?fields.filter(k=>!same(n[k],prev[k])):ownKeys(n)
      if(!changes.length&&!clear&&prev){
        if(prev.hand)n.hand=true
        if(prev.manualFields)n.manualFields=names(prev.manualFields)
        continue
      }
      const marked=[...new Set([...(prev&&!clear?manualFields(prev):[]),...changes])]
      if(marked.length){n.manualFields=marked;n.hand=true}
    }
  }
  return after
}
