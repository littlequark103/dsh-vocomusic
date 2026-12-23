// Shared by the catalog, the client and source lookup. A series is a display
// attribute only; neither its name nor the grouping key is a playable source ID.
export function musicSeries(x){
  if(x.series)return x.series
  if(x.engine==='pianoteq'||/^pianoteq(?:-|$)/i.test(x.id)||/^pianoteq\s+\d+/i.test(x.name))return 'Pianoteq'
  if(/(?:^|[^a-z0-9])sc[-_ ]?88(?!\d)/i.test([x.name,x.path].join(' ')))return 'Roland SC-88'
  if(/^VPO · /.test(x.name))return 'VPO · Virtual Playing Orchestra'
  if(/^Karoryfer · 电吉他 · /.test(x.name))return 'Karoryfer · Black & Green'
  if(/^(?:MDMAG\b|MDM Acoustic Guitar\b)/i.test(x.name))return 'MDM Acoustic Guitar'
  if(/^Simple Musicbox\b/i.test(x.name))return 'Simple Musicbox'
  if(/^VOCALOID/i.test(x.name))return 'VOCALOID'
  return /^(京剧锣鼓|笙|箫音色|古筝音色|唢呐音色) · /.exec(x.name)?.[1]
}

export function musicGroups(rows){
  const groups=new Map()
  for(const x of rows){
    const series=musicSeries(x),key=series?'series:'+series:'item:'+x.id
    if(!groups.has(key))groups.set(key,{key,series,items:[]})
    groups.get(key).items.push(x)
  }
  return [...groups.values()]
}

export function musicChoice(groups,key){
  const group=groups.find(g=>g.key===key)
  return group?.items.length===1?{source:group.items[0]}:group?{browse:key}:null
}
export function musicSeriesPage(items,offset,perPage,open){
  const start=Math.min(offset,Math.max(0,Math.floor((items.length-1)/perPage)*perPage))
  return {start,members:open?items.slice(start,start+perPage):[]}
}

function musicSearchText(s){
  return s.toLowerCase().replace(/sc[\s_-]?88/g,'sc88').replace(/[_-]+/g,' ')
    .replace(/唢呐|古筝|箫|独奏|长音|颤音|断奏|拨弦/g,' $& ')
    .replace(/失真(?:电)?吉他/g,' distortion guitar ').replace(/过载(?:电)?吉他/g,' overdriven guitar ').replace(/吉他/g,' guitar ')
    .replace(/合成音色|合成器?/g,' synth ').replace(/贝斯|贝司/g,' bass ').replace(/锯齿波/g,' saw wave ').replace(/方波/g,' square ')
    .replace(/钟琴/g,' glockenspiel ').replace(/钢片琴/g,' celesta ').replace(/八音盒|music\s*box/g,' music box ')
    .replace(/\bsyn(?:th)?[.\s]*(bass|strings|brass)\b/g,'synth $1').replace(/\bslap\s*bass\b/g,'slap bass')
    .replace(/\s+/g,' ').trim()
}

function musicWord(text,word){
  // Substring search is useful for articulations, but Bassoon / bassdrum
  // are not bass presets. SlapBass and SynBass were split above.
  return word==='bass'?/\bbass\b/.test(text):text.includes(word)
}

// Tokens can span the family and a child (including a bank:program), but must
// never combine two unrelated preset names to produce a match.
export function musicSourceMatch(x,query,extra='',presetOnly=false){
  const raw=String(query||'').trim().toLowerCase()
  if(/^(?:pianoteq-(?:b|w2)|sf[2z]-[a-f0-9]{16})$/.test(raw))return {matched:x.id===raw,exact:true}
  if(x.variant&&/^(?:suona-oboe|xiao|guzheng)(?:_\w+_solo|\w*\.sfz)$/.test(raw))return {matched:x.name.toLowerCase().endsWith(' · '+raw.replace(/\.sfz$/,'')),exact:true}
  const q=musicSearchText(raw)
  if(!q)return {matched:true}
  const words=q.split(/\s+/).filter(Boolean)
  // Track compatibility is a separate filter. A bank accepting bass parts
  // does not imply that its grand piano is a bass. Never search UI-added
  // role labels, path or an arbitrary default patch as part of a preset.
  const bank=!!x.presets?.length
  // The series name contains both colours, but the two guitars are distinct.
  const series=musicSeries(x),familyLabel=series==='Karoryfer · Black & Green'?'Karoryfer':series
  const source=musicSearchText([familyLabel,x.id,x.name,x.engine,x.format,x.category,...x.articulations||[],...(bank?[]:[x.preset,extra,...x.searchTerms||[]])].join(' '))
  const matchesSource=words.every(w=>musicWord(source,w))
  if(!bank)return {matched:matchesSource}
  const family=new Set(musicSearchText([series,x.id,x.format].join(' ')).split(' '))
  const remaining=words.filter(w=>/^\d+:\d+$/.test(w)||!family.has(w))
  if(!remaining.length)return {matched:true}
  const accepts=p=>{
    const code=`${p.bank}:${p.program}`,preset=musicSearchText(`${code} ${p.name}`)
    return remaining.every(w=>/^\d+:\d+$/.test(w)?w===code:musicWord(preset,w))
  }
  const preset=x.presets?.find(accepts)
  if(!preset&&matchesSource&&!presetOnly)return {matched:true}
  return {matched:!!preset,preset,accepts}
}

// Search never changes a track. Retain its actual preset as a labelled option
// even when it is outside the matched set, until the user chooses another.
export function musicTrackPresets(source,current,query){
  const all=source?.presets||[],active=current||all[0]
  const same=p=>p.bank===active?.bank&&p.program===active?.program
  const match=source&&musicSourceMatch(source,query)
  const hits=!match?.matched?[]:match.accepts?all.filter(match.accepts):all
  return {active,other:active&&!hits.some(same)?all.find(same)||active:null,hits}
}
