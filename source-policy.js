// Shared by the piano roll, Web Audio and the offline renderer. A decision
// belongs to a specific patch, not to a note id or a permanent score edit.
export function musicSourcePolicy(track){
  const p=track?.sourcePolicy
  if(!p||p.instrument!==track.instrument||track.kind==='vocal'||track.kind==='audio')return
  if(p.bank!==track.preset?.bank||p.program!==track.preset?.program)return
  return p
}
export function musicSilentKey(track,note){
  const p=musicSourcePolicy(track)
  if(!p?.silentKeys?.length||p.ignoreSwitches?.includes(note.key))return false
  const key=note.key+(p.switches?.includes(note.key)?0:track.transpose||0)
  return p.silentKeys.includes(key)
}
export function musicPlaybackTrack(track){
  const p=musicSourcePolicy(track)
  if(!p)return track
  const notes=[]
  for(const n of track.notes){
    if(musicSilentKey(track,n)||p.ignoreSwitches?.includes(n.key))continue
    if(p.ignorePitch&&(n.bend?.length||n.tail_cents)){
      const {bend,tail_cents,...plain}=n
      notes.push(plain)
    }else notes.push(n)
  }
  return {...track,notes,...(p.ignoreTuning&&{tuningCents:0})}
}
