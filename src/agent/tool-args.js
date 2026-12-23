// Drop irrelevant placeholders before they can affect an action. Never coerce
// zero, false, or an explicit empty backing selection to a missing value.
const rev='id revision ',page='offset limit',identity=rev+'assetId ',sel=rev+'track range rangeSeconds section phrase lyric occurrence noteId '+page
const score=rev+'format wait backingPath portable'
const render=rev+'format wait sampleRate bitDepth stems tracks mode vocalMode range analysis exactSeconds purpose reviewHints'
const input=identity+'path title analysisId vocalPath backingPath singer wait '
const transcribe=input+'lyrics lyricsPath bpm allowMixed pitchPolicy autoCorrect reviewHints '
const inspect=sel+' contextBars analysisId visualize detail tracks'
// Response projection only. It never alters the renderer, UI or persisted project.
const shortActions=new Set(['get','versions','snapshot','edit','import','render','job','export','exportSvip'])
const response={
  full:{type:'boolean',description:'true 保留原始字段，仍受返回预算限制'},
  part:{type:'string',enum:['notices','files','warnings','errors','levels','sections','findings']},
  offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}
}
function responseSpec(action){
  if(!shortActions.has(action))return {}
  const {full,offset,limit}=response
  return action==='job'?response:action==='versions'?{full,offset,limit}:{full}
}
const keys={
  run:rev+'mode code path wait timeoutMs reviewIds seed',bandEnvironment:'op device',
  transcribeBand:rev+'assetId path stem device parts quantize gridTicks tuning frets threshold splitLead separateOnly wait',
  bandSummary:rev+'analysisId detail track offset limit',applyBand:rev+'analysisId tracks muteBacking',
  capabilities:'intent singer refresh device',guide:'topic',knowledgeSearch:'query '+page,knowledgeRead:'id '+page,voiceWish:'query',parameters:'query',
  workspaceCheck:'',initialize:'',repair:'',start:'',get:'',open:'id',list:page,job:'jobId wait timeoutMs until notify',cancel:'jobId',
  branch:rev+'from title',compareBranches:rev+'branchId branchRevision track range '+page,mergeBranch:rev+'branchId branchRevision track range previewOnly label',
  prepare:'queries instruments sdk audit deep refresh limit',audit:'source bank program deep keys refresh',
  sources:'queries query kind source refresh '+page,analyze:'path',listen:'path offsetA duration focus',review:'track range limit',
  phonemes:'track '+page,history:'query maxFiles refresh '+page,probeModel:'modelPath deep refresh device',
  prepareCover:transcribe+'modelPath workers deep refresh device reuseCache',transcribeMelody:transcribe,alignLyrics:transcribe,separate:identity+'path title modelPath workers wait deep refresh device reuseCache',
  analysisSummary:rev+'analysisId detail '+page,applyAnalysis:rev+'analysisId singer name',
  visualize:rev+'analysisId view rangeSeconds track overlays wait from candidateOnly',
  locate:sel,read:sel+' detail',diagnose:sel+' onlySuspicious',pronunciationReview:sel+' onlySuspicious',
  inspectPhrase:inspect+' audition',audition:inspect,compareMelody:sel+' contextBars rangeB occurrenceB phraseB',measureScore:sel+' detail bands',
  perform:sel+' type depthCents durationMs rateHz expression style layerName source strength enabled locked previewOnly label',
  layers:rev+'track '+page,setLayer:rev+'track layerId enabled strength locked remove previewOnly label',compareLayer:rev+'track layerId '+page,
  adaptSinger:sel+' targetSinger strategy comfortableRange',ornament:sel+' type depthCents durationMs rateHz previewOnly preserveManualEdits label',
  express:sel+' expression depthCents durationMs rateHz previewOnly preserveManualEdits label',bindVocal:rev+'track path scorePath singer offsetSeconds',
  unbindVocal:rev+'track',importVocalScore:rev+'track scorePath',verifyExport:rev+'path backingPath',
  exportCapabilities:rev+'format singer',exportSvip:rev+'portable backingPath wait',
  listAssets:rev+page,inspectAudio:identity+'path',relinkAssets:identity+'path track',replaceAudio:identity+'path track',
  bindBacking:identity+'track',editAudio:identity+'track clipId offsetSeconds start sourceIn length gain mute fadeIn fadeOut',
  importAudio:rev+'title bpm bars beats key path role name track start offsetSeconds sourceIn length gain mute fadeIn fadeOut',
  addAudioTrack:identity+'name role track start offsetSeconds sourceIn length gain mute fadeIn fadeOut',
  motif:'track range notes limit stepTicks maxFiles comparePath history',harmony:'track range notes limit stepTicks maxFiles comparePath history',
  preset:'format sampleRate bitDepth vocalMode mode stems offsetA offsetB duration analysis',
  produce:render+' code path master adjustments label validateOnly refresh outputs render backingPath',
  remix:render+' code path master adjustments label validateOnly refresh outputs render backingPath',
  compare:rev+'path pathB duration offsetA offsetB wait',handoff:rev+'path wait allowGuide',render,renderChanges:rev+'from contextBars mode vocalMode wait tracks',
  finish:rev+'formats backingPath',diff:rev+'from to summaryOnly contextBars',snapshot:rev+'label',versions:rev,restore:rev+'from',
  create:'title bpm beats bars key kinds markers tempo ops',submit:rev+'code path label validateOnly',sync:rev+'path label',edit:rev+'ops label',
  experiment:rev+'title path ops',import:rev+'append track path start singer',check:'track range limit',preflight:rev+'vocalMode refresh'
}
export function projectArgs(a){
  if(a.validateOnly===true&&!['produce','remix','submit'].includes(a.action))throw Error('此操作不支持 validateOnly，未执行；仅 submit、produce、remix 可预检')
  if(a.previewOnly===true&&!['ornament','express','diagnose','pronunciationReview','adaptSinger','perform','setLayer','mergeBranch'].includes(a.action))throw Error('此操作不支持 previewOnly，未执行')
  if(a.action==='exportSvip')return projectArgs({...a,action:'export',format:'svip3',wait:a.wait??true})
  if(a.portable===true&&(a.action!=='export'||a.format!=='svip3'))throw Error('portable 仅用于 SVIP3 导出')
  const scope=a.action==='export'?(!a.format?render+' backingPath':['wav','flac','mp3'].includes(a.format)?render:score):keys[a.action]
  const allow=scope==null?null:new Set([...scope.trim().split(' '),...Object.keys(responseSpec(a.action))])
  const out=Object.fromEntries(Object.entries(a).filter(([k,v])=>k==='action'||v!=null&&(!allow||allow.has(k))))
  if(out.action==='express'&&out.expression&&typeof out.expression==='object'&&!Array.isArray(out.expression))out.expression=Object.fromEntries(Object.entries(out.expression).filter(([,v])=>v!=null))
  if(out.action==='read'&&out.detail==null&&['lyric','noteId','section','phrase','occurrence','rangeSeconds'].some(k=>out[k]!=null))out.detail='notes'
  if(out.action==='export'&&out.format==='svip3'&&out.backingPath===''&&a.mode&&a.range&&a.tracks)throw Error('空伴奏与音频占位参数混用。请用 exportSvip(id,revision) 自动关联，或明确重提仅含谱面选项的请求。')
  return out
}

// Keep action discovery flat for providers that do not preserve schema unions.
// The legacy tools also accept their original top-level fields. Both spellings
// reach the same property/type checks, and neither may override a revision.
const core={
  music_project:'id revision title track path assetId role instruments code outputs formats',
  music_study:'query queries source kind track path limit offset',
  music_output:'id revision format path jobId wait timeoutMs vocalMode mode tracks range',
  music_compose:'id revision track detail lyric occurrence noteId code path ops',
  music_analyze:'id revision path title singer lyricsPath analysisId assetId view wait',
  music_vocal:'id revision track noteId lyric occurrence type previewOnly',
  music_inspect:'id revision track lyric occurrence noteId rangeSeconds detail',
  music_knowledge:'topic id query',
  music_run:'id revision mode code path wait'
}
const legacy=new Set(['music_project','music_study','music_output','music_knowledge'])
export function surface(name,props){
  const common=core[name].split(' '),result={}
  for(const key of common){
    const {description,...value}=props[key]
    result[key]=value
  }
  const extra=Object.keys(props).filter(k=>!common.includes(k))
  if(extra.length)result.options={type:'object',additionalProperties:true,description:'可选；查 music_knowledge parameters(query=操作名)'}
  return {properties:result,additionalProperties:legacy.has(name)}
}
export function unpackArgs(a,spec){
  spec={...spec,...responseSpec(a.action)}
  const {options,...base}=a
  if(options!=null){
    if(typeof options!=='object'||Array.isArray(options))throw Error('options 需要对象，不是字符串')
    for(const [k,v] of Object.entries(options)){
      if(v==null)continue
      if(!Object.hasOwn(spec,k)||['action','id','revision'].includes(k))throw Error('不允许的 options 字段：'+k)
      if(base[k]!=null)throw Error('请勿在 options 重复传入 '+k)
      base[k]=v
    }
  }
  const clean=projectArgs(base)
  if(clean.action==='job'&&(clean.offset!=null||clean.limit!=null)&&!clean.part)throw Error('job 分页需要 options.part')
  // Older strict providers emitted dummy top-level arguments. Keep legacy read-only
  // calls compatible, but never silently lose explicit options or editing intent.
  if(a.action==='exportSvip'&&a.format&&a.format!=='svip3')throw Error('INVALID_ARGUMENT: exportSvip 只支持 svip3')
  for(const [k,v] of Object.entries(base)){
    if(v==null||Object.hasOwn(clean,k))continue
    if(!Object.hasOwn(spec,k)||Object.hasOwn(options||{},k)||!['guide','knowledgeRead','knowledgeSearch','parameters','capabilities'].includes(a.action))
      throw Error('INVALID_ARGUMENT: '+a.action+' 不接受 '+k+'；用 parameters(query="'+a.action+'") 查询')
  }
  for(const [k,v] of Object.entries(clean)){
    if(k==='action'||v==null)continue
    const s=Object.hasOwn(spec,k)&&spec[k]
    if(!s)throw Error('当前工具不接受 '+k)
    const valid=s.type==='array'?Array.isArray(v):s.type==='integer'?Number.isSafeInteger(v):typeof v===s.type&&!Array.isArray(v)
    if(!valid||s.enum&&!s.enum.includes(v)||s.minItems>v.length||s.maxItems<v.length||s.maxLength<v.length||s.minimum>v||s.maximum<v)throw Error('请检查 '+k+' 的类型或范围')
  }
  return clean
}
export function describeAction(defs,query){
  const action=String(query||'').trim(),rows=[]
  for(const [name,actions,,props] of defs){
    if(!actions.split(' ').includes(action))continue
    const common=new Set(core[name].split(' ')),must=action==='export'?render+' backingPath portable':keys[action]??Object.keys(props).join(' ')
    const extra=responseSpec(action),schema={...props,...extra}
    const parameters={}
    for(const key of [...must.trim().split(' '),...Object.keys(extra)]){
      if(!Object.hasOwn(schema,key))continue
      const v=schema[key]
      parameters[(common.has(key)?'':'options.')+key]=v.properties?Object.fromEntries(Object.entries(v.properties).map(([k,x])=>[k,x.enum||x.type])):v.description||v.enum?.join('/')||v.type
    }
    rows.push({name,action,parameters})
  }
  if(!rows.length)throw Error('请用 query 指定操作名，例如 prepareCover')
  return {items:rows,hint:'只传适用项；options.xxx 写为 options:{xxx:值}。写入已有工程必须提供 id 和 revision。'}
}
