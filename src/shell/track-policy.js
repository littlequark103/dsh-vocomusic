// The singer is metadata, never a guess from a user-editable track title.
export function isLuoTrack(track){
  if(track?.kind!=='vocal')return false
  return [track.pendingSinger,track.externalVocal?.singer,track.singer,track.xs?.singer].some(value=>
    typeof value==='string'&&/洛天依|luo[ _-]*tian[ _-]*yi|^洛(?:[（(]|$)|^75805007-db40-4125-a22e-87742c6d3e65$/i.test(value.trim()))
}

export function musicLuoRetakes(project,bindings){
  return project?.tracks.filter(t=>isLuoTrack(t)&&t.notes.length&&['pending','stale'].includes(bindings?.[t.id]))||[]
}

// Shared by the menu and the host. An empty, unbound placeholder has no score to protect.
export function musicTrackRestrictions(project,track,guideOnly){
  const readOnly=isLuoTrack(track)&&!guideOnly&&!!(track.notes.length||track.externalVocal)
  const lockedNotes=track.notes.some(n=>n.locked)
  return {readOnly,lockedNotes,rename:!track.locked,
    source:!track.locked&&track.kind!=='audio',
    remove:!track.locked&&!readOnly&&!lockedNotes&&project.tracks.length>1}
}

// Report differences without editing the original tuning or inventing a conversion.
export function musicSingerWarnings(track,voice,t,symbols){
  if(track?.kind!=='vocal'||!voice)return []
  const notes=track.notes,warnings=[]
  if(voice==='洛天依'){
    if(notes.some(n=>n.phonemes?.length||Object.keys(n.vocalCurves||{}).length))warnings.push(t('SVIP3 无法完整传递 A2 手调音素和歌声参数曲线，请在 X Studio 复核。','SVIP3 cannot fully transfer A2 phoneme edits or vocal curves. Check them in X Studio.'))
    return warnings
  }
  if(voice==='beike-0.6.0'||voice==='beike'){
    for(const [key,label] of [['breathiness',t('气声','breathiness')],['voicing',t('有声度','voicing')]]){
      const count=notes.filter(n=>n.vocalCurves?.[key]?.length).length
      if(count)warnings.push(t(`贝壳不支持${label}曲线（${count} 个音符）。请换用兼容声库或手动处理后再合成。`,`Beike cannot render ${label} curves (${count} notes). Choose another bank or adjust before synthesis.`))
    }
  }
  if(notes.some(n=>n.xs?.vibrato?.length)||Object.values(track.xs?.lines||{}).some(line=>line?.length))warnings.push(t('本地歌手不会模拟 X Studio 的原生颤音参数或附加参数线。','Local singers do not reproduce native X Studio vibrato settings or extra parameter lanes.'))
  if(notes.some(n=>Math.abs(n.tail_cents)>300))warnings.push(t('本地歌手的尾音偏移上限为 ±300 音分，此轨有超限音符。','Some tail pitches exceed the local ±300 cent limit.'))
  if(notes.some(n=>n.consonant!=null&&n.consonant>=n.duration))warnings.push(t('本地歌手要求声母短于音符，请检查声母时长。','Local singers require consonants shorter than their notes.'))
  if(symbols){
    const allowed=new Set(symbols),missing=new Set()
    for(const n of notes)for(const ph of n.phonemes||[])if(!allowed.has(ph.symbol))missing.add(ph.symbol)
    if(missing.size)warnings.push(t('目标声库不支持以下手调音素：','Unsupported manual phonemes: ')+[...missing].join('、'))
  }
  return warnings
}
