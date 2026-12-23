// Keep browser File objects in the studio until the user explicitly starts a new project.
// Only paths or lyrics (never raw binary) are sent to the analysis endpoint.
export function musicCoverInput(d,t,retry){
  const text=v=>String(v||'').trim(),path=v=>typeof v==='object'&&v?v:text(v).replace(/^"(.*)"$/,'$1')
  const a={action:'prepareCover',singer:d.singer,wait:false}
  if(d.pitchPolicy)a.pitchPolicy=d.pitchPolicy
  if(d.autoCorrect)a.autoCorrect=true
  if(d.reviewHints)a.reviewHints=true
  if(retry){
    const {id,revision,assetId}=retry
    if(!id||!Number.isSafeInteger(revision)||revision<1||!assetId)throw Error(t('请重新核对当前工程与原曲。','Check the current project and source.'))
    Object.assign(a,{id,revision,assetId})
  }else{
    a.path=path(d.path)
    if(!a.path)throw Error(t('请选择原曲或填写工作区内的绝对路径。','Choose a source or enter its absolute workspace path.'))
    if(text(d.title))a.title=text(d.title)
  }
  if(d.mode==='stems'){
    a.vocalPath=d.drySource?(retry?retry.sourcePath:a.path):path(d.vocalPath)
    if(!a.vocalPath)throw Error(t('请提供干声，或勾选「原曲即干声」。','Supply a dry vocal or select “Source is a dry vocal”.'))
    if(path(d.backingPath))a.backingPath=path(d.backingPath)
  }else if(d.mode==='model'){
    if(path(d.modelPath))a.modelPath=path(d.modelPath)
    if(d.device)a.device=d.device
    if(d.recompute)a.reuseCache=false
  }else if(d.mode==='mixed'&&d.allowMixed===true)a.allowMixed=true
  else throw Error(t('混合音频可能干扰音高检测，请先确认。','Confirm that the mix may interfere with pitch detection.'))
  if(d.lyricMode==='file'&&path(d.lyricsPath))a.lyricsPath=path(d.lyricsPath)
  if(d.lyricMode!=='file'&&text(d.lyrics))a.lyrics=text(d.lyrics)
  for(const k of ['path','vocalPath','backingPath','modelPath','lyricsPath']){
    const v=a[k];if(!v)continue
    if(typeof v==='string'){
      if(!/^(?:[a-z]:[\\/]|\/)/i.test(v))throw Error((k==='modelPath'?t('请填写工作区或共享模型目录内的绝对路径：','Enter an absolute path in the workspace or shared model directory: '):t('请填工作区内绝对路径；工作区外请点「选择文件」：','Enter an absolute workspace path, or use Browse for external files: '))+v)
    }else if(k==='lyricsPath'){
      if(!/\.(txt|lrc|srt|yrc|krc)$/i.test(v.name)||!v.size||v.size>524288)throw Error(t('请选择不超过 512 KiB 的 UTF-8 明文歌词。','Use nonempty UTF-8 plain lyrics up to 512 KiB.'))
    }else if(!/\.(mp3|m4a|wav|flac|ogg)$/i.test(v.name)||!v.size||v.size>536870912)throw Error(t('请选择不超过 512 MiB 的非空音频。','Choose nonempty audio up to 512 MiB.'))
  }
  return a
}
export function musicCoverRange(start,end,t){
  if(!start&&!end)return {}
  if(!start||!end||![+start,+end].every(Number.isFinite)||+start<0||+start>=+end)throw Error(t('请填写有效的起止秒数，或同时留空。','Enter a valid start and end in seconds or leave both blank.'))
  return {rangeSeconds:[+start,+end]}
}
export function musicCoverGuard(state,id,revision,t){
  if(!state?.enabled||state.dirty||state.saving||state.conflict||state.project?.id!==id||state.project?.revision!==revision)
    throw Error(t('草稿未保存或工程版本已变化，请核对后重试。','The draft is unsaved or the revision changed. Check the project and retry.'))
}
// Never substitute another part for an explicit selection, even when names match.
export function musicCoverTarget(project,explicit,selected,analysisId){
  const voices=project?.tracks.filter(x=>x.kind==='vocal'&&x.notes?.length)||[]
  const matches=analysisId?voices.filter(x=>x.analysisId===analysisId):[]
  const voice=explicit?voices.find(x=>x.id===explicit):voices.find(x=>x.id===selected)||
    (matches.length===1?matches[0]:voices.length===1?voices[0]:undefined)
  return {voices,voice}
}
// A completed, not-yet-applied take is a separate object from the selected score.
// Never overlay one recording's F0 on another part just because its analysis is newer.
export function musicCoverChart(voices,voice,latestId,view){
  if(view==='arrangement'||!voices.length)return latestId?{analysisId:latestId}:null
  if(!voice?.analysisId)return null
  return {analysisId:voice.analysisId,track:voice.id}
}
export function musicCoverRetry(project,job,latest){
  if(!project?.id||!Number.isSafeInteger(project.revision))return null
  const source=job?.id===project.id&&['prepareCover','separate','transcribeMelody','alignLyrics'].includes(job.action)&&job.assetId||
    (latest?.id===project.id&&latest.sourceAssetId)||project.coverSource
  const matches=(project.assets||[]).filter(x=>source?x.id===source:x.role==='reference')
  if(matches.length!==1||!matches[0].id||!matches[0].path)return null
  const asset=matches[0]
  return {id:project.id,revision:project.revision,assetId:asset.id,sourcePath:asset.path,name:asset.name||asset.path}
}
export function musicCoverSinger(current,choice,fallback){
  const requested=choice?.id===current?.analysisId&&choice?.singer||current?.singer||fallback
  return new Map([['qixuan-2.7.0','绮萱'],['beike-0.6.0','deepseek贝壳'],['贝壳','deepseek贝壳'],['luotianyi','洛天依']]).get(requested)||requested
}
export function musicCoverArtifact(job,id,revision,analysisId){
  if(!id||job?.id!==id||job.revision!==revision||!job.result?.path)return null
  const r=job.result,graph=job.action==='visualize'
  if(graph){if(job.status!=='done'||!analysisId||analysisId!==r.analysisId)return null}
  else if(!['done','failed'].includes(job.status)||r.format!=='svip3'||r.id!==id||r.revision!==revision)return null
  return {version:id+':'+revision,jobId:job.jobId,path:r.path,graph,analysisId:r.analysisId,
    portable:r.portable,revealWarning:r.revealWarning,candidateOnly:!!r.candidateOnly,
    warnings:r.warnings||r.info?.warnings||[],scoreVerified:r.scoreVerified,backingLinked:r.backingLinked,verification:r.verification,
    failed:job.status!=='done'||r.scoreVerified===false}
}
export function musicCoverUpload(a,rpc,verify,progress,t){
  return (async()=>{
    const data={...a},uploaded=new Map()
    if(typeof data.lyricsPath==='object'){
      const bytes=await data.lyricsPath.arrayBuffer();verify()
      data.lyrics=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();delete data.lyricsPath
      if(!data.lyrics)throw Error(t('歌词文件为空。','Empty lyrics file.'))
    }
    if(data.lyrics?.length>65536)throw Error(t('歌词不能超过 65536 字符。','Lyrics must not exceed 65,536 characters.'))
    for(const key of ['path','vocalPath','backingPath']){
      const file=data[key];if(!file||typeof file==='string')continue
      if(!uploaded.has(file)){
        for(let offset=0;offset<file.size;){
          verify();progress(file.name,offset/file.size)
          const bytes=new Uint8Array(await file.slice(offset,offset+524288).arrayBuffer());verify()
          if(!bytes.length)throw Error(t('音频读取中断。','Incomplete audio file.'))
          let bin='';for(let i=0;i<bytes.length;i+=16384)bin+=String.fromCharCode(...bytes.subarray(i,i+16384))
          const last=offset+bytes.length===file.size
          const result=await rpc({action:'upload',name:file.name,offset,chunk:btoa(bin),last});verify()
          offset+=bytes.length
          if(result?.offset!==offset||!result.path)throw Error(t('文件上传不完整，请重试。','Incomplete upload. Try again.'))
          if(last)uploaded.set(file,result.path)
        }
      }
      data[key]=uploaded.get(file)
    }
    verify();return data
  })()
}

const musicCoverCSS=`
.mw .mwModal[data-page=cover]{width:min(740px,94vw)}
.mw .mwCover fieldset{margin:0;padding:0;border:0;min-width:0}
.mw .mwCover .mwCoverSection{border:1px solid var(--b);border-radius:12px;padding:13px;min-width:0}
.mw .mwCover .mwCoverSection>summary{padding:0;font-weight:600}
.mw .mwCover .mwCoverSection[open]>summary{margin-bottom:12px}
.mw .mwCover .mwCoverLine{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px;min-width:0}
.mw .mwCover .mwCoverField{display:flex;flex-direction:column;min-width:0;gap:4px}
.mw .mwCover .mwCoverField .mwfield{width:100%}
.mw .mwCover .mwCoverField textarea{resize:vertical;min-height:70px}
.mw .mwCover .mwCoverStats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,100px),1fr));gap:6px}
.mw .mwCover .mwCoverStat{background:var(--dsw-alias-bg-base);padding:7px 10px;border-radius:8px;display:grid;min-width:0}
.mw .mwCover .mwCoverStat strong{font-size:15px}
.mw .mwCover .mwCoverNote{padding:8px 11px;border-inline-start:3px solid var(--brand);background:color-mix(in srgb,var(--brand) 6%,transparent);border-radius:5px}
.mw .mwCover .mwCoverPath{width:100%;user-select:text}
.mw .mwCover .mwCoverFinding{padding:7px 0;border-bottom:1px solid var(--b)}
.mw .mwCover .mwCoverFinding b{font-variant-numeric:tabular-nums}
.mw .mwCover .mwbt{white-space:normal}
.mw .mwCover .mwfield[type=number]{width:108px;flex:1 1 108px}
.mw .mwCover :is(button,input,textarea,select,summary):focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.mw .mwCover progress{width:100%}
.mw .mwCover img{width:100%;height:auto;border:1px solid var(--b);border-radius:8px}
.mw .mwCover pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;user-select:text}
`

export function musicCoverMemory(ram,t){
  if(!Number.isFinite(ram?.availableMiB))return ''
  const {availableMiB:free,minimumMiB:min,parallelMiB}=ram
  const snapshot=t(`检测时可用物理内存 ${free} MiB · 新分离至少 ${min} MiB。`,`Available RAM at check: ${free} MiB · new inference needs at least ${min} MiB. `)
  if(free<min)return snapshot+t(`还差 ${min-free} MiB，请释放内存后重新检测；完整缓存仍可复用。`,`Free at least ${min-free} MiB more and check again. Complete cached results can still be reused.`)
  return snapshot+(free<parallelMiB?t('按当前余量将单路推理，保持原分块长度。','Single worker at this level, original window length.'):t('开始推理时会重新检测。','Rechecked before inference.'))
}

function MusicCover({c,s,p,t,busy,setBusy,working,draft:d,update,close}){
  const [cap,caps]=React.useState(null),[refresh,reload]=React.useReducer(n=>n+1,0),[probe,checkEngine]=React.useReducer(n=>n+1,0)
  const [analysis,report]=React.useState(null),[result,show]=React.useState(null),[fault,fail]=React.useState('')
  const [upload,progress]=React.useState(null),[track,selectTrack]=React.useState(null),[times,range]=React.useState(['',''])
  const [choice,chooseSinger]=React.useState(null),[preview,showPreview]=React.useState(null)
  const [retry,setRetry]=React.useState(null)
  const [view,chooseView]=React.useState('vocal-pitch')
  const [candidateId,chooseCandidate]=React.useState(null)
  const views=[['vocal-pitch',t('人声音高','Vocal pitch')],['spectrogram',t('频谱图','Spectrogram')],['lyrics-beats',t('歌词与节拍','Lyrics & beats')],['notes',t('旋律与调教曲线','Melody & bends')],['arrangement',t('声部总览','Arrangement')]]
  views.push(['phrase-review',t('乐句对照','Phrase detail')],['word-review',t('单字对照','Syllable detail')])
  const [expanded,expand]=React.useState(true),[copied,copy]=React.useState('')
  const operation=React.useRef(null),id=p?.id,revision=p?.revision,version=id+':'+revision
  const job=s.job?.id===id&&s.job?.revision===revision?s.job:null
  const analyzing=['prepareCover','separate','transcribeMelody','alignLyrics'].includes(job?.action)
  const readyJob=analyzing&&job?.status==='done'?job.result?.analysisId:undefined
  const latest=analysis?.version===version?analysis:null
  const explicit=track&&track.id===id?track.track:null
  const {voices,voice}=musicCoverTarget(p,explicit,s.selection?.track,latest?.analysisId)
  const wanted=readyJob||undefined
  const current=latest?.requested===wanted?latest:null,info=current?.summary,analysisId=current?.analysisId
  const source=musicCoverRetry(p,s.job,current)
  const retrying=!!retry&&retry.id===id
  const staleRetry=retrying&&(!source||source.assetId!==retry.assetId||retry.revision!==revision)
  const canCompare=!!info?.notes&&voices.length>0&&view!=='arrangement'&&!voices.some(x=>x.analysisId===analysisId)
  const pendingChart=canCompare&&candidateId===analysisId
  const chart=pendingChart?{analysisId,candidateOnly:true}:musicCoverChart(voices,voice,analysisId,view)
  const chartId=chart?.analysisId
  const targetSinger=musicCoverSinger(current,choice,d.singer)
  const blocked=!!busy||working||s.conflict||s.saving||s.dirty
  const restored=musicCoverArtifact(job,id,revision,chartId)
  const saved=restored?.graph&&(voices.length>1||restored.candidateOnly!==pendingChart)?null:restored
  const own=result?.version===version&&(!result.track||result.track===voice?.id)&&(!result.graph||result.analysisId===chartId)&&(!result.jobId||result.jobId===job?.jobId)?result:null
  const res=working||busy||s.dirty||s.conflict?null:own||(!fault&&saved)
  const previewJob=res?.graph&&res.jobId===job?.jobId?res.jobId:null
  const err=e=>String(e?.message||e),text=x=>typeof x==='string'?x:x?.message||x?.notice||JSON.stringify(x)
  const row=(...v)=>h('div',{className:'mwrow'},...v),col=(...v)=>h('div',{className:'mwcol'},...v),small=(...v)=>h('span',{className:'mwsub'},...v)
  const issue=v=>v&&h('div',{role:'alert',className:'mwerr'},text(v))
  const button=(label,fn,disabled=false,active=false)=>h('button',{className:'mwbt'+(active?' active':''),type:'button',disabled:!!disabled,onClick:fn},label)
  const field=(label,node)=>h('label',{className:'mwCoverField'},small(label),node)
  const input=(key,props={})=>h('input',{className:'mwfield',value:d[key]||'',onChange:e=>update({[key]:e.target.value}),...props})
  const select=(label,value,items,set)=>field(label,h('select',{className:'mwfield',value,disabled:!!busy||working,onChange:e=>set(e.target.value)},...items.map(([key,name])=>h('option',{key,value:key},name))))
  const check=(key,label)=>h('label',{className:'mwrow'},h('input',{type:'checkbox',checked:!!d[key],onChange:e=>update({[key]:e.target.checked})}),label)
  const details=(title,v)=>h('details',null,h('summary',null,title),h('pre',{className:'mwshelf'},JSON.stringify(v,null,2)))
  const stat=(name,v)=>h('div',{className:'mwCoverStat'},small(name),h('strong',null,v??'—'))
  const file=(key,label)=>{
    const v=d[key],selected=typeof v==='object'&&v
    const set=value=>update({[key]:value,...(key==='path'?{allowMixed:false,drySource:false}:{})})
    return h('div',{className:'mwCoverField'},small(label),h('div',{className:'mwCoverLine'},
      h('input',{className:'mwfield','aria-label':label,value:selected?v.name:v||'',readOnly:!!selected,onChange:e=>set(e.target.value),placeholder:t('工作区内绝对路径；工作区外请点选择文件','Absolute workspace path; use Browse for files outside')}),
      selected?button(t('移除','Remove'),()=>set('')):h('div',null,
        h('input',{type:'file',hidden:true,accept:key==='lyricsPath'?'.lrc,.txt,.srt,.yrc,.krc':'.wav,.mp3,.flac,.m4a,.ogg',onChange:e=>{const f=e.target.files[0];if(f)set(f);e.target.value=''}}),
        h('button',{className:'mwbt',type:'button','aria-label':t('选择','Choose ')+label,onClick:e=>e.currentTarget.previousElementSibling.click()},t('选择文件','Browse')))))
  }
  React.useEffect(()=>()=>operation.current?.abort(),[])
  React.useEffect(()=>{fail('');show(null);range(['','']);selectTrack(null);chooseSinger(null);setRetry(null)},[id])
  const requestedDevice=d.mode==='model'&&d.device||'auto'
  React.useEffect(()=>{
    const ctrl=new AbortController();caps(null)
    c.rpc({action:'capabilities',intent:'cover',singer:d.singer,device:requestedDevice,...(probe?{refresh:true}:{})},ctrl.signal).then(v=>{if(!ctrl.signal.aborted)caps(v)},e=>{if(!ctrl.signal.aborted)caps({error:err(e)})})
    return ()=>ctrl.abort()
  },[c,d.singer,requestedDevice,probe])
  React.useEffect(()=>{
    if(!id||working&&analyzing)return
    const ctrl=new AbortController()
    c.rpc({action:'analysisSummary',id,revision,...(wanted?{analysisId:wanted}:{})},ctrl.signal).then(v=>{
      if(ctrl.signal.aborted)return
      if(v?.id!==id||v?.revision!==revision||wanted&&v.analysisId!==wanted){report({version,requested:wanted,error:t('分析与当前工程不匹配，请刷新。','Analysis does not match this project. Refresh to retry.')});return}
      report({...v,version,requested:wanted});if(v?.analysisId&&!retrying)expand(false)
    },e=>{if(!ctrl.signal.aborted)report({version,requested:wanted,error:err(e)})})
    return ()=>ctrl.abort()
  },[c,id,revision,working,analyzing,wanted,refresh])
  React.useEffect(()=>{
    if(!previewJob||!chartId)return
    const ctrl=new AbortController()
    c.rpc({action:'analysisImage',id,revision,analysisId:chartId,jobId:previewJob},ctrl.signal).then(v=>{
      if(!ctrl.signal.aborted&&/^data:image\/png;base64,[\w+/=]+$/.test(v?.dataUrl))showPreview({jobId:previewJob,image:v.dataUrl})
    }).catch(()=>{ /* A valid local path is still useful if the image exceeds the preview limit. */ })
    return ()=>ctrl.abort()
  },[c,id,revision,chartId,previewJob])
  function run(label,fn){return async()=>{
    if(operation.current||blocked)return
    const ctrl=operation.current=new AbortController()
    const verify=()=>{ctrl.signal.throwIfAborted();musicCoverGuard(c.snapshot(),id,revision,t)}
    setBusy(label);fail('');show(null);copy('')
    try{await c.flush();verify();await fn(verify,ctrl.signal)}
    catch(e){if(!ctrl.signal.aborted)fail(err(e))}
    finally{operation.current=null;progress(null);setBusy('')}
  }}
  const start=run(t('准备分析…','Preparing…'),async verify=>{
    if(staleRetry)throw Error(t('重测目标已变化，请重新选择。','The retry target changed. Select it again.'))
    const data=await musicCoverUpload(musicCoverInput(d,t,retrying?source:null),c.rpc,verify,(name,value)=>progress({name,value}),t)
    progress(null);verify()
    const task=await c.rpc(data)
    await c.sync(true)
    if(!task?.jobId||task.status==='failed')throw Error(task?.error||t('分析任务未启动。','Analysis could not start.'))
    update({lastSourceId:task.id});setRetry(null);expand(false);report(null);reload()
  })
  const apply=run(t('导入中…','Importing…'),async verify=>{
    verify();const saved=await c.request({action:'applyAnalysis',id,revision,analysisId,singer:targetSinger})
    const state=c.snapshot()
    musicCoverGuard(state,id,saved.revision,t)
    const added=state.project.tracks.filter(x=>x.kind==='vocal'&&x.analysisId===analysisId&&!p.tracks.some(old=>old.id===x.id))
    if(added.length===1){selectTrack({id,track:added[0].id});c.set({selection:{track:added[0].id,ids:[],range:null}})}
    show({version:id+':'+saved.revision,message:saved.keptBacking?t('已追加歌谱，保留了工程原有伴奏。','Score appended. Existing project backing retained.'):t('已导入，请在编辑器核对音符、歌词和分轨。','Imported. Check the notes, lyrics and stems in the editor.')})
  })
  const diagnose=(offset=0)=>run(t('诊断中…','Checking…'),async(verify,signal)=>{
    const diagnosis=await c.rpc({action:'diagnose',id,revision,track:voice.id,offset,limit:10},signal);verify()
    if(diagnosis.track!==voice.id||diagnosis.id!==id||diagnosis.revision!==revision)throw Error(t('诊断轨道或修订已变化。','Track or revision changed.'))
    show({version,track:voice.id,diagnosis})
  })
  const output=action=>run(action==='visualize'?t('绘图中…','Drawing…'):t('导出中…','Exporting…'),async verify=>{
    const graph=action==='visualize'
    if(graph&&!chart)throw Error(t('请先选择有匹配分析的歌声轨。','Choose a part with matching analysis.'))
    const task=await c.request({action,id,revision,wait:true,...(graph?{...chart,view,...musicCoverRange(...times,t)}:{format:'svip3',portable:!!d.portable&&hasBacking})})
    verify()
    const out=musicCoverArtifact(task,id,revision,chartId)
    if(!out)throw Error(task.error||t('尚无可用的任务结果，请检查进度。','No finished result. Check the job status.'))
    show({...out,track:graph&&!pendingChart&&view!=='arrangement'?voice?.id:undefined,caption:graph&&views.find(x=>x[0]===view)?.[1]})
  })
  const models=cap?.analysis?.models||[],available=models.filter(m=>m.path&&m.available)
  const engine=cap?.analysis,canProbe=!cap?.error&&!!engine
  const ram=canProbe&&engine.sourceSeparation&&d.mode==='model'&&engine.separationMemory
  const memoryHint=ram&&small(musicCoverMemory(ram,t))
  const missingDevice=requestedDevice==='cuda'&&canProbe&&!engine.devices?.some(x=>x.device==='cuda'&&x.available)
  const unavailable=!canProbe||!engine.pitchTracking||!cap.render?.wav||missingDevice
  const noModel=d.mode==='model'&&canProbe&&!d.modelPath?.trim()&&available.length!==1
  const diagnostics=res?.diagnosis
  const findings=diagnostics&&col(
    row(h('strong',null,t('谱面诊断','Score diagnostics')),small(t(`提示 ${diagnostics.summary?.warning||0} · 建议 ${diagnostics.summary?.suggestion||0}`,`${diagnostics.summary?.warning||0} warnings · ${diagnostics.summary?.suggestion||0} suggestions`))),
    small(t('仅检查谱面，不代表实际演唱效果。','Score checks only, not a test of synthesized vocals.')),
    h('div',{className:'mwshelf'},...(diagnostics.items||[]).map((x,i)=>h('div',{key:i,className:'mwCoverFinding'},
      row(h('b',null,(x.time??'—')+' s · '+(x.lyric||'—')),small(t(x.message||x.type,x.type?.replaceAll('_',' ')||x.message)),
        x.actualMs!=null&&small(`${x.actualMs} ms`),x.suggested&&small(`${x.pinyin||'—'} → ${x.suggested}`),
        x.noteId&&button(t('选中音符','Select note'),()=>{c.set({selection:{track:voice.id,ids:[x.noteId],range:null}});close()},blocked))))),
    row(diagnostics.offset>0&&button(t('上一页','Previous'),diagnose(Math.max(0,diagnostics.offset-10)),blocked),diagnostics.next!=null&&button(t('下一页','Next'),diagnose(diagnostics.next),blocked)),
    details(t('诊断明细','Diagnostic details'),diagnostics))
  const singers=[['绮萱',t('绮萱 · 随包本地试唱','Qixuan · bundled local singing')],['洛天依',t('洛天依 · SVIP3 工程','Luo Tianyi · SVIP3 score')],['deepseek贝壳',t('deepseek贝壳 · 外部声库','deepseek Beike · external')]]
  const autoModel=available.length===1&&!d.modelPath?.trim()?available[0]:null
  const singer=select(retrying?t('重测目标歌手','Retry singer'):t('新工程目标歌手','New project singer'),d.singer,singers,singer=>update({singer}))
  const methods=[['model',t('模型分离','Separate with model')],['stems',t('已有干声 / 伴奏','Existing vocal / backing')],['mixed',t('直接分析混音','Analyze mix directly')]]
  const retryOptions=(source||retrying)&&row(button(retrying?t('改为新建工程','Use a new project'):t('设置同工程重测','Set up retry in this project'),()=>{
    if(!retrying&&d.lastSourceId!==id)update({allowMixed:false,drySource:false,...(current?.singer&&singers.some(([x])=>x===targetSinger)?{singer:targetSinger}:{})})
    setRetry(retrying?null:source);expand(true);fail('')
  },blocked),small(t('重测须另行确认导入，只新增轨道，不覆盖已有音符或伴奏。','Review before importing. Retry adds tracks; existing notes and backing are kept.')))
  const setup=h('details',{className:'mwCoverSection',open:expanded,onToggle:e=>expand(e.currentTarget.open)},h('summary',null,retrying?t('重测当前工程 · '+p.title,'Retry · '+p.title):t('新建翻唱工程','New cover project')),
    h('fieldset',{className:'mwcol',disabled:!!busy||working},
      small(t('音频和歌词请填工作区内绝对路径；工作区外请点「选择文件」。','Audio and lyrics: enter absolute paths in the workspace. Use Browse for files outside it.')),
      retrying?h('div',{className:'mwCoverNote'},t('原曲：','Source: '),retry.name,' · v',retry.revision,staleRetry&&issue(t('当前素材或版本已变化，请退出重测并重新选择。','The source or revision changed. Exit retry mode and select again.'))):file('path',t('原曲 · WAV / FLAC / MP3 / M4A / OGG','Source · WAV / FLAC / MP3 / M4A / OGG')),
      h('div',{className:'mwgrid'},!retrying&&field(t('作品名','Title'),input('title',{placeholder:t('默认使用原曲名','Use source name'),maxLength:120})),select(t('人声来源','Vocal source'),d.mode,methods,mode=>update({mode,allowMixed:false}))),
      d.mode==='model'?col(available.length>0&&select(t('分离模型','Separation model'),available.some(m=>m.path===d.modelPath)?d.modelPath:'',[['',autoModel?.source==='bundled'?t('自动 · 随包 ViperX 1297（人声 / 伴奏）','Auto · bundled ViperX 1297 (vocals / backing)'):autoModel?t('自动 · ','Auto · ')+autoModel.name:t('自动选择或手填','Auto or manual path')],...available.map(m=>[m.path,m.name||m.path])],modelPath=>update({modelPath})),
        field(t('分离模型路径','Separation model path'),input('modelPath',{placeholder:t('留空自动匹配唯一已验证模型','Leave blank for a single verified model')})),
        noModel&&issue(available.length?t('有多个模型，请明确选择一项。','Multiple models found. Choose one.'):t('没有可用的分离模型，可指定模型路径或改用已有干声。','No usable separation model. Enter a model path or choose existing stems.')),
        small(t('模型不通过文件上传。请选择已验证模型，或填写工作区或共享模型目录内的绝对路径。','Models are not uploaded. Select a verified model or enter its absolute path in the workspace or shared model directory.')),
        engine?.modelDirectories?.length>0&&details(t('模型扫描目录','Model directories'),engine.modelDirectories)):
      d.mode==='stems'?col(small(t('分轨须从原曲零点开始，长度差小于 250 毫秒。','Stems must start at zero and match the recording length within 250 ms.')),check('drySource',t('原曲即干声','Source is a dry vocal')),!d.drySource&&file('vocalPath',t('独立干声','Dry vocal')),file('backingPath',t('伴奏（可选）','Backing (optional)')),!d.backingPath&&small(t('未指定伴奏，将只制作歌谱。','No backing selected. Only the vocal score will be prepared.'))):
      check('allowMixed',t('我同意直接分析混音。乐器、和声会干扰音高，此方式不分离伴奏。','Analyze the mix despite interference from instruments and harmonies. No backing will be separated.')),
      select(t('歌词来源','Lyrics source'),d.lyricMode||'text',[['text',t('粘贴歌词或留空','Paste lyrics or leave blank')],['file',t('歌词文件','Lyrics file')]],lyricMode=>update({lyricMode})),
      d.lyricMode==='file'?file('lyricsPath',t('明文歌词 · UTF-8 LRC / TXT / SRT / YRC / KRC','Plain lyrics · UTF-8 LRC / TXT / SRT / YRC / KRC')):h('textarea',{className:'mwfield','aria-label':t('歌词','Lyrics'),value:d.lyrics||'',rows:3,maxLength:65536,placeholder:t('每句一行，可含 LRC 时间戳','One phrase per line, optionally with LRC timestamps'),onChange:e=>update({lyrics:e.target.value})}),
      h('div',{className:'mwgrid'},select(t('候选谱音高线','Candidate bends'),d.pitchPolicy||'measured',[
        ['measured',t('按实测偏移','Measured offsets')],['none',t('只写音符','Notes only')],['legacy',t('旧版平滑与压缩','Legacy smoothing')]],pitchPolicy=>update({pitchPolicy})),
        d.mode==='model'&&select(t('分离设备','Separation device'),d.device||'auto',[
          ['auto',t('自动选择','Automatic')],['cpu','CPU'],['cuda',t('CUDA 加速（部分算子）','CUDA acceleration (partial)')]],device=>update({device}))),
      row(check('autoCorrect',t('启用旧版旋律纠偏','Legacy melody correction')),check('reviewHints',t('标记建议复核位置','Flag review candidates')),d.mode==='model'&&check('recompute',t('不复用分离缓存','Bypass separation cache'))),
      cap&&unavailable&&issue(missingDevice?t('CUDA 不可用，可改为自动选择或 CPU。','CUDA unavailable. Select Automatic or CPU.'):engine?.runtime?.reason||t('请在「环境与依赖」核对 FFmpeg 和随包 Python，再点「检测能力」。','Check FFmpeg and the bundled Python in Environment and retry.')),
      row(button(retrying?t('开始同工程重测','Retry in this project'):t('新建工程并分析','Create & analyze'),start,blocked||unavailable||noModel||staleRetry||!retrying&&!d.path||d.mode==='mixed'&&!d.allowMixed||d.mode==='stems'&&!d.drySource&&!d.vocalPath,true),small(retrying?t('不会覆盖原轨。重测后确认导入将新增轨道。','Existing tracks stay intact. Confirm import after analysis to add tracks.'):t('不会覆盖当前工程。分析完成后再确认导入。','Keeps the current project. Review before importing.')))))
  const applied=!!analysisId&&voices.some(x=>x.analysisId===analysisId),outdated=current?.sourceRevision!=null&&current.sourceRevision!==revision
  const hasBacking=p?.tracks.some(x=>x.backing),separateChart=!!voice&&voice.analysisId!==analysisId
  const knownSinger=singers.some(([name])=>name===targetSinger)
  const summary=info&&!(working&&analyzing)&&col(
    h('strong',null,applied?t('最近分析 · 已导入','Latest analysis · imported'):outdated?t('最近分析 · 已过期','Latest analysis · outdated'):t('最近分析 · 待确认导入','Latest analysis · awaiting import'),' · ',analysisId?.slice(0,8)),
    h('div',{className:'mwCoverStats'},stat(t('时长','Duration'),Number.isFinite(info.duration)?info.duration.toFixed(2)+' s':null),stat('BPM',info.bpm),stat(t('调性','Key'),info.key),stat(t('候选音符','Candidates'),info.notes),!!info.reviewRequired&&stat(t('复核标记','Review flags'),info.reviewRequired),
      stat(t('已配字','Aligned syllables'),info.lyrics),stat(t('起唱','First note'),Number.isFinite(info.firstNote)?info.firstNote+' s':null),stat(t('音域','MIDI range'),info.range?.length===2?info.range.join('–'):null)),
    info.unalignedChars>0&&issue(t(`有 ${info.unalignedChars} 个歌词字未入谱，请人工核对。结构校验通过不代表歌词完整。`,`${info.unalignedChars} lyric characters were not scored. Check them manually. File verification does not ensure complete lyrics.`)),
    small(info.hasBacking?t('含伴奏','Backing available'):t('无伴奏','No backing'),' · ',info.lyricsProvided?t('已提供歌词，逐字对齐需复核。','Lyrics provided. Check alignment.'):t('未提供歌词，需核对填词。','No lyrics. Check syllables.')),
    info.mixedEstimate&&small(t('混音粗测，注意和声干扰及八度误判。','Mix estimate: check harmony interference and octave errors.')),
    ...(info.warnings||[]).map((v,i)=>h('div',{className:'mwsub',key:i},text(v))),
    details(t('分析明细与文件路径','Analysis details & paths'),current),
    applied?small(t('此分析已导入。','Analysis imported.')):outdated?small(t('工程已变化，旧分析不可导入，请重新分析。','The score changed. Analyze again before importing.')):
      col(!!info.notes&&select(t('本次导入歌手（新增轨道）','Import singer (new track)'),knownSinger?targetSinger:'',knownSinger?singers:[['',t('确认歌手','Confirm singer')],...singers],singer=>chooseSinger({id:analysisId,singer})),
        row(button(info.notes?info.hasBacking&&!hasBacking?t('追加歌谱与伴奏','Append score & backing'):t('追加歌谱','Append score'):t('追加分轨','Append stems'),apply,blocked||!analysisId||(!info.notes&&!!current.report)||!!info.notes&&!knownSinger,true),!info.notes&&small(t('没有旋律候选。','No melody candidates.')),hasBacking&&small(t('保留原有伴奏。','Existing backing is kept.')))))
  const charts=info&&!(working&&analyzing)&&col(
    canCompare&&select(t('图表音符来源','Chart notes'),pendingChart?'candidate':'score',[
      ['score',t('已入轨歌谱','Current score')],['candidate',t('最近分析 · 尚未导入','Latest analysis · not imported')]],key=>{chooseCandidate(key==='candidate'?analysisId:null);show(null)}),
    !pendingChart&&voice&&view!=='arrangement'&&small(t('图表对应：','Chart for: '),voice.name,' · ',chartId?.slice(0,8)||t('无关联分析','No matching analysis'),separateChart&&t('（与最近分析不同）',' (not the latest analysis)')),
    select(t('分析视图','Analysis view'),view,views,chooseView),
    (view==='phrase-review'||view==='word-review')&&small(t('填写起止秒数放大指定片段；留空显示全曲。','Enter start and end times in seconds to zoom in. Leave both blank for the whole song.')),
    row(...times.map((value,i)=>h('input',{key:i,className:'mwfield mwfill',type:'number',min:0,step:0.1,disabled:!!busy||working,value,'aria-label':i?t('结束秒','End (s)'):t('开始秒','Start (s)'),placeholder:i?t('结束秒','End (s)'):t('开始秒','Start (s)'),onChange:e=>range(i?[times[0],e.target.value]:[e.target.value,times[1]])})),button(t('生成分析图','Create chart'),output('visualize'),blocked||!chart)))
  const trackPicker=voices.length>0&&select(t('分析与诊断轨道','Chart & diagnostic part'),voice?.id||'',[...(!voice?[['',t('请选择歌声轨','Choose a vocal part')]]:[]),...voices.map(x=>[x.id,`${p.tracks.indexOf(x)+1} · ${x.name}`])],v=>{selectTrack({id,track:v});show(null);fail('')})
  const review=voices.length>0&&col(
    hasBacking&&check('portable',t('SVIP3 附伴奏副本与移动后重关联说明','Include backing copy and relinking notes with SVIP3')),
    !applied&&!!info?.notes&&small(t('当前导出仅包含已入轨的歌谱，不包含上方尚未导入的分析。','Export includes existing parts only, not the pending analysis above.')),
    row(button(t('诊断歌谱','Check score'),diagnose(),blocked||!voice),button(t('导出全部歌声轨 · SVIP3','Export all vocal parts · SVIP3'),output('export'),blocked,true),button(t('回到编辑器','Back to editor'),close,!!busy)),
    small(t('新建声轨按洛天依模板导出，不携带本地声库。请保留伴奏文件。','New parts use the Luo Tianyi template, not a local voice bank. Keep linked backing files.')))
  return h('div',{className:'mwCover mwcol'},h('style',null,musicCoverCSS),
    h('div',{className:'mwCoverNote'},d.singer==='洛天依'?t('洛天依交付到 SVIP3 工程，不生成洛天依人声。实际发声请在 X Studio 验听。','Luo Tianyi delivery is an SVIP3 score, not synthesized vocals. Audition in X Studio.'):d.singer==='绮萱'?t('绮萱为免费随包声库。使用前请阅读声库须知；导入候选后可用 A2 本地试唱。','Qixuan is bundled free. Read its terms before use. Import the notes for local A2 singing.'):t('此歌手不随包提供，试唱前请确认已登记并获得授权。','This voice is not bundled. Check registration and permission before synthesis.')),
    h('fieldset',{className:'mwcol',disabled:!!busy||working},h('div',{className:'mwgrid'},singer,h('div',{className:'mwrow',style:{alignSelf:'end'}},button(t('检测能力','Check capabilities'),checkEngine,!cap),!cap?small(t('检测中…','Checking…')):cap.error?null:small(t(`可用模型 ${available.length} / ${models.length}`,`Usable models ${available.length} / ${models.length}`)))),
      canProbe&&small(engine.pitchTracking?t('音高检测可用','Pitch detection available'):t('音高检测不可用','Pitch detection unavailable'),' · ',engine.sourceSeparation?t('分离引擎已就绪','Separation engine ready'):t('分离不可用','Separation unavailable'),' · ',d.singer==='洛天依'?t('仅工程','Score only'):cap.singer?.localRender?t('本地声库已配置，未试唱','Local voice configured, not auditioned'):t('本地试唱不可用','Local voice unavailable')),
      memoryHint,cap?.error?issue(cap.error):cap&&details(t('本机能力详情','Local capabilities'),cap)),
    retryOptions,setup,
    upload&&col(small(upload.name),h('progress',{value:upload.value,max:1,'aria-label':upload.name}),button(t('取消上传','Cancel upload'),()=>operation.current?.abort())),
    (s.conflict||s.dirty||s.saving)&&small(t('请先保存或处理当前草稿冲突。','Save or resolve the current draft first.')),
    issue(fault),job?.status==='failed'&&issue(job.error||t('任务失败，请检查输入。','Task failed. Check the inputs.')),
    analyzing&&job.device&&small(job.device,job.memoryMode==='low'?t(` · 低内存单路（预检 ${job.availableMiB} MiB）`,` · Single worker (${job.availableMiB} MiB at preflight)`):'',job.totalChunks?` · ${job.completedChunks??0}/${job.totalChunks}`:'',job.estimatedRemainingSeconds!=null?t(` · 预计剩余 ${Math.ceil(job.estimatedRemainingSeconds)} 秒`,` · ~${Math.ceil(job.estimatedRemainingSeconds)} s left`):'',job.fallbackReason?' · '+job.fallbackReason:''),
    job?.status==='cancelled'&&small(t('任务已取消，不会自动导入。','Cancelled. Nothing will be imported automatically.')),
    working&&job&&h('div',{role:'status',className:'mwCoverNote'},job.status==='cancelling'?t('正在取消…','Cancelling…'):analyzing?t('分析尚未完成。可关闭窗口，稍后重新打开查看结果。','Analysis is in progress. Close and reopen this panel to review it later.'):job.action==='visualize'?t('分析图正在生成。','Creating the chart.'):job.action==='export'?t('导出尚未完成，请等待文件校验。','Export in progress. Wait for verification.'):t('任务处理中，请稍候。','A job is still in progress.')),
    p&&h('div',{className:'mwCoverSection mwcol'},row(h('strong',{className:'mwfill'},p.title+' · v'+revision),button(t('刷新摘要','Refresh summary'),reload,!!busy||working)),
      issue(current?.error),summary,!info&&!working&&!current?.error&&small(current?t('当前工程暂无已完成的分析。','No completed analysis in this project.'):t('正在读取摘要…','Loading summary…')),trackPicker,charts,review,
      res?.message&&h('div',{role:'status'},res.message),findings,
      res?.path&&col(h('strong',{role:'status'},res.graph?(res.caption||t('最近生成的分析图','Latest chart')):(res.failed?t('SVIP3 未通过校验，保留文件供排查','SVIP3 verification failed. File retained for review.'):t('已导出 SVIP3 工程','SVIP3 score exported'))),
        !res.graph&&small(res.scoreVerified===true?t('结构回读通过，未验证歌词完整性或实际歌声','Structure verified, not lyric completeness or actual singing'):t('结构待复核','Check structure'),' · ',res.backingLinked?t('已关联伴奏','Backing linked'):t('未关联伴奏','No backing linked')),
        res.verification&&details(t('工程回读报告','Score verification report'),res.verification),
        res.revealWarning&&small(res.revealWarning),
        res.portable&&col(small(t('请复制整个目录，移动后在 X Studio 重关联伴奏。','Copy the whole folder. Relink the backing in X Studio after moving it.')),
          h('div',{className:'mwCoverLine'},h('input',{className:'mwfield mwCoverPath',value:res.portable.directory,readOnly:true,'aria-label':t('便携目录','Portable folder'),onFocus:e=>e.target.select()}),button(copied===res.portable.directory?t('已复制','Copied'):t('复制目录路径','Copy folder path'),async()=>{try{await navigator.clipboard.writeText(res.portable.directory);copy(res.portable.directory)}catch{fail(t('请选中路径手动复制。','Select the path and copy it manually.'))}}))),
        previewJob&&preview?.jobId===previewJob&&h('img',{alt:res.caption||t('分析图','Chart'),src:preview.image}),
        h('div',{className:'mwCoverLine'},h('input',{className:'mwfield mwCoverPath',value:res.path,readOnly:true,'aria-label':t('结果路径','Output path'),onFocus:e=>e.target.select()}),button(copied===res.path?t('已复制','Copied'):t('复制路径','Copy path'),async()=>{try{await navigator.clipboard.writeText(res.path);copy(res.path)}catch{fail(t('请选中路径手动复制。','Select the path and copy it manually.'))}})),
        ...(res.warnings||[]).map((v,i)=>h('div',{className:'mwsub',key:i},text(v))))))
}
