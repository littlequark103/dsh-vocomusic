// Browser files are copied only when the owner starts an analysis. Reading a
// result, loading a stem and applying MIDI are separate, revision-pinned actions.
const musicBandParts=['drums','bass','guitar','piano','other','vocals']
// The original top-level status describes only the optional six-stem runtime.
export function musicBandStatus(d,env){
  const direct=d.mode==='direct',engine=direct?env?.basic:env?.sixStem??env
  const needsPoly=d.mode==='score'&&d.parts.some(v=>['guitar','piano','other'].includes(v))
  const unavailable=d.device==='cuda'&&(direct||(engine?.inferenceTested?
    engine.separation?.device!=='cuda'||needsPoly&&engine.poly?.device!=='cuda':
    !!engine?.tested&&Array.isArray(engine.devices)&&!engine.devices.includes('cuda')))
  const selected=direct?musicBandParts.includes(d.stem):d.mode==='stems'||d.mode==='score'&&d.parts.length>0
  return {ready:!!engine?.available&&selected&&!unavailable,unavailable}
}
export function musicBandInput(d,p,assets,t){
  const direct=d.mode==='direct'
  if(!['direct','score','stems'].includes(d.mode)||direct&&!musicBandParts.includes(d.stem))throw Error(t('请选择分析方式和输入声部。','Choose an analysis mode and input part.'))
  const parts=direct?[d.stem]:d.mode==='stems'?[...musicBandParts]:musicBandParts.filter(v=>d.parts?.includes(v))
  if(!parts.length)throw Error(t('至少选择一种乐器。','Select at least one instrument.'))
  if(!['auto','cpu','cuda'].includes(d.device))throw Error(t('请选择计算设备。','Select a device.'))
  if(direct&&d.device==='cuda')throw Error(t('直接转谱仅支持自动或 CPU。','Direct transcription supports Auto or CPU.'))
  const a={action:'transcribeBand',id:p.id,revision:p.revision,device:d.device,...(direct?{stem:d.stem}:{parts}),wait:false}
  if(d.source==='file'){
    const path=typeof d.path==='string'?d.path.trim().replace(/^"(.*)"$/,'$1'):d.path
    if(!path||typeof path==='string'&&!/^(?:[a-z]:[\\/]|\/)/i.test(path))throw Error(t('请选择音频，或填写工作区内的绝对路径。','Choose audio or enter an absolute workspace path.'))
    const name=typeof path==='string'?path:path.name
    if(!/\.(wav|flac|m4a|mp3|ogg)$/i.test(name)||typeof path!=='string'&&(!path.size||path.size>536870912))throw Error(t('请选择 512 MiB 以内的非空音频。','Choose nonempty audio up to 512 MiB.'))
    a.path=path
  }else if(d.source==='asset'){
    const item=assets.find(x=>x.id===d.assetId)
    if(!item||item.exists===false)throw Error(t('请重新选择可用的工程素材。','Select an available project asset.'))
    a.assetId=item.id
  }else if(d.source!=='backing')throw Error(t('请选择音频来源。','Choose an audio source.'))
  if(d.mode==='stems')return {...a,separateOnly:true}
  const unit=(x)=>Number.isFinite(x)&&x>=0&&x<=1
  a.quantize=Number(d.quantize)
  if(!unit(a.quantize))throw Error(t('量化强度应在 0–1 之间。','Quantization must be between 0 and 1.'))
  if(String(d.threshold??'').trim()){
    a.threshold=Number(d.threshold)
    if(!unit(a.threshold))throw Error(t('音符阈值应在 0–1 之间。','Note threshold must be between 0 and 1.'))
  }
  a.splitLead=parts.includes('guitar')&&d.splitLead===true
  return a
}

export function musicBandReport(data,project,expected,t){
  if(!data?.analysisId&&!expected)return null
  if(!data?.analysisId||expected&&data.analysisId!==expected||data.id!=null&&data.id!==project.id||data.revision>project.revision)
    throw Error(t('结果与当前工程版本不一致，请重新分析。','Result belongs to another revision. Analyze again.'))
  const imported=new Set((project.tracks||[]).filter(x=>x.bandAnalysisId===data.analysisId).map(x=>x.bandPart))
  const tracks=Array.isArray(data.tracks)?data.tracks.filter(x=>x?.id&&Number.isSafeInteger(x.count)&&x.count>=0).map(x=>({...x,imported:!!x.imported||imported.has(x.id)})):[]
  const stems=data.mode!=='direct'&&Array.isArray(data.stems)?data.stems.filter(x=>typeof x?.stem==='string'&&x.stem):[]
  return {...data,id:project.id,sourceRevision:data.revision,revision:project.revision,tracks,stems}
}

export function musicBandApply(p,r,selected,mute,t){
  if(r?.gridChanged)throw Error(t('工程速度或拍号已改，请重新转谱。','Project timing changed. Transcribe again.'))
  if(!r?.analysisId||r.id!==p.id||r.revision!==p.revision)throw Error(t('工程版本已变化，请重新检查候选。','Revision changed. Recheck candidates.'))
  const tracks=r.tracks.filter(x=>!x.imported&&x.count>0&&selected.includes(x.id)).map(x=>x.id)
  if(!tracks.length||tracks.length!==selected.length||new Set(tracks).size!==tracks.length)throw Error(t('请选择有效的候选轨道。','Select valid candidate tracks.'))
  if(p.tracks.length+tracks.length>64)throw Error(t('写入后将超过 64 轨上限，请减少所选轨道。','The project would exceed 64 tracks. Select fewer tracks.'))
  if(mute&&!musicBandCanMute(p,r))throw Error(t('没有可静音的同源伴奏。','No matching unlocked backing.'))
  return {action:'applyBand',id:p.id,revision:p.revision,analysisId:r.analysisId,tracks,muteBacking:!!mute}
}

export function musicBandAudio(rpc,r,stem,signal,onProgress,t){
  return (async()=>{
    if(!r?.analysisId||!r.stems.some(x=>x.stem===stem))throw Error(t('无效的分轨。','Invalid stem.'))
    const blocks=[];let size=0,offset=0
    do{
      signal.throwIfAborted()
      const part=await rpc({action:'bandChunk',id:r.id,revision:r.revision,analysisId:r.analysisId,stem,offset},signal)
      signal.throwIfAborted()
      if(!Number.isSafeInteger(part?.size)||part.size<=0||part.size>536870912||size&&part.size!==size||!part.chunk)throw Error(t('分轨过大或读取中断，请直接打开本机文件。','Stem is too large or incomplete. Open the local file instead.'))
      size=part.size
      const data=Uint8Array.from(atob(part.chunk),c=>c.charCodeAt(0))
      if(!data.length||offset+data.length>size)throw Error(t('分轨数据不完整。','Invalid stem data.'))
      blocks.push(data);offset+=data.length;onProgress(offset/size)
    }while(offset<size)
    return new Blob(blocks,{type:'audio/wav'})
  })()
}

function MusicBandEnvironment({c,sid,workspace,t,disabled,update}){
  const [info,setInfo]=React.useState(null),[busy,setBusy]=React.useState(''),[fault,fail]=React.useState('')
  const active=React.useRef(null),home=!c
  const call=async op=>{
    if(active.current)return
    const ctrl=active.current=new AbortController()
    setBusy(op);fail('');update?.(null)
    try{
      const data={action:'bandEnvironment',op}
      const result=await (home?musicHomeCommand(sid,{...data,workspace},ctrl.signal):c.rpc(data,ctrl.signal))
      ctrl.signal.throwIfAborted();setInfo(result);update?.(result)
    }catch(e){if(!ctrl.signal.aborted){setInfo(null);fail(String(e.message||e))}}
    finally{if(active.current===ctrl){active.current=null;setBusy('')}}
  }
  React.useEffect(()=>{
    call('status')
    return ()=>{active.current?.abort();active.current=null}
  },[c,sid,workspace])
  const small=(...v)=>h('div',{className:home?'emh-small':'mwsub'},...v)
  const row=(...v)=>h('div',{className:home?'emh-row':'mwrow'},...v)
  const btn=(op,label)=>h('button',{type:'button',className:home?'':'mwbt',disabled:!!busy||disabled,onClick:()=>call(op)},label)
  const basic=info?.basic,six=info?.sixStem??info
  const status=x=>!x?.available?t('不可用','Unavailable'):x.inferenceTested||x.tested?t('自检通过','Probe passed'):t('已检测 · 未自检','Detected · untested')
  const device=x=>x?.device&&x.device!=='unknown'?' · '+String(x.device).toUpperCase():''
  const path=(name,value)=>typeof value==='string'&&value&&h('div',{style:{userSelect:'text',overflowWrap:'anywhere'}},name,' · ',value)
  return h('section',{className:home?'emh-block emh-stack':'mwBandSection mwcol','aria-busy':!!busy},
    row(h('strong',null,t('乐器扒谱','Instrument transcription')),btn('status',t('核对资源','Refresh')),btn('probe',t('扒谱自检','Test transcription')),
      !!busy&&h('progress',{'aria-label':t('正在核对扒谱资源','Checking transcription resources')})),
    fault&&h('div',{role:'alert',className:home?'emh-fault':'mwerr'},fault),
    !busy&&info&&h('div',{'aria-live':'polite'},
      row(t('直接转谱 · 随包 Basic Pitch','Direct transcription · bundled Basic Pitch'),small(status(basic),device(basic))),
      !basic?.available&&small(basic?.message||t('请核对随包运行时与 Basic Pitch 模型。','Check the bundled runtime and Basic Pitch model.')),
      row(t('六轨分离 · Demucs（可选）','Six-stem separation · Demucs (optional)'),small(status(six),device(six))),
      !six?.available&&small(t('六轨权重不随包提供，不影响直接转谱。','Six-stem weights are not bundled or required for direct transcription.'))),
    !busy&&info&&h('details',null,h('summary',null,t('资源路径与版本','Paths and versions')),small(
      basic&&h('strong',null,t('直接转谱','Direct transcription')),path(t('检测结果','Status'),basic?.message),path('Python',basic?.python),path('Basic Pitch',basic?.onnx),
      h('strong',null,t('可选六轨扩展','Optional six-stem extension')),path(t('检测结果','Status'),six.message),
      ...[six.separation,six.poly].map((x,i)=>x&&h('div',{key:i},i?'Basic Pitch · ':'Demucs · ',x.available?String(x.device||'—').toUpperCase():String(x.error||'—'),x.fallbackReason?' · '+String(x.fallbackReason):'')),
      path('Python',six.python),path('HTDemucs',six.weights),path('Basic Pitch',six.onnx),path(t('共享目录','Shared folder'),six.root),
      Object.entries(six.versions||{}).map(([name,ver])=>`${name} ${ver}`).join(' · '),path(t('扩展说明','Extension help'),six.installGuide))))
}

const musicBandCSS=`
.mw .mwModal[data-page=band]{width:min(700px,94vw)}
.mw .mwBand fieldset{padding:0;border:0;margin:0;min-width:0}
.mw .mwBand .mwBandSection{border:1px solid var(--b);padding:13px;border-radius:12px;min-width:0;gap:10px}
.mw .mwBand .mwBandLine{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}
.mw .mwBand .mwBandLine>label{min-width:0;flex:1 1 165px;display:grid;gap:4px}
.mw .mwBand .mwBandLine .mwfield{width:100%}
.mw .mwBand .mwBandParts{display:flex;gap:6px;flex-wrap:wrap}
.mw .mwBand .mwBandParts label{display:flex;align-items:center;gap:4px;min-width:0;border:1px solid var(--b);border-radius:8px;padding:6px 9px;cursor:pointer}
.mw .mwBand .mwBandParts label:has(:checked){border-color:var(--brand);background:color-mix(in srgb,var(--brand) 8%,transparent)}
.mw .mwBand .mwBandTrack{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--b)}
.mw .mwBand .mwBandTrack:last-child{border-bottom:0}
.mw .mwBand .mwBandPath{font-size:12px;white-space:pre-wrap;user-select:text;overflow-wrap:anywhere}
.mw .mwBand .mwbt{white-space:normal}
.mw .mwBand :is(button,input,select,summary):focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.mw .mwBand audio{width:100%;height:38px}
`

function MusicBandStems({c,r,t,names,disabled}){
  const [clip,show]=React.useState(null),[pending,progress]=React.useState(null),[error,fail]=React.useState('')
  const ctrl=React.useRef(null),url=React.useRef(null),player=React.useRef(null)
  const bindPlayer=React.useCallback(node=>{
    if(player.current){musicBandPlayers.delete(player.current);player.current.pause()}
    player.current=node
    if(node)musicBandPlayers.add(node)
  },[])
  function stop(){
    ctrl.current?.abort();ctrl.current=null
    player.current?.pause()
    if(url.current)URL.revokeObjectURL(url.current)
    url.current=null
  }
  React.useEffect(()=>()=>stop(),[])
  function clear(){stop();progress(null);show(null);fail('')}
  async function preview(stem){
    clear();const token=ctrl.current=new AbortController()
    const pendingAudio={pause:()=>token.abort()}
    musicBandPlayers.add(pendingAudio)
    progress({stem,fraction:0})
    try{
      const blob=await musicBandAudio(c.rpc,r,stem,token.signal,fraction=>progress({stem,fraction}),t)
      token.signal.throwIfAborted();musicCoverGuard(c.snapshot(),r.id,r.revision,t)
      url.current=URL.createObjectURL(blob);show({stem,url:url.current})
    }catch(e){if(!token.signal.aborted)fail(String(e.message||e))}
    finally{musicBandPlayers.delete(pendingAudio);if(ctrl.current===token){ctrl.current=null;progress(null)}}
  }
  return h('section',{className:'mwBandSection mwcol'},
    h('strong',null,t('分离录音 · 不是 MIDI 回放','Separated recordings · not MIDI playback')),
    h('div',{className:'mwrow'},...r.stems.map(x=>h('button',{type:'button',key:x.stem,className:'mwbt'+(clip?.stem===x.stem?' active':''),disabled,
      onClick:()=>preview(x.stem),'aria-label':t('试听','Preview ')+(names[x.stem]||x.stem)},'▷ ',names[x.stem]||x.stem))),
    pending&&h('div',{className:'mwrow'},names[pending.stem]||pending.stem,h('progress',{className:'mwfill',max:1,value:pending.fraction,'aria-label':t('读取分轨','Loading stem')}),h('button',{type:'button',className:'mwbt',onClick:clear},t('取消读取','Cancel'))),
    clip&&h('div',{className:'mwrow'},h('span',null,names[clip.stem]||clip.stem),h('audio',{key:clip.url,controls:true,autoPlay:true,src:clip.url,ref:bindPlayer,className:'mwfill','aria-label':names[clip.stem]||clip.stem,
      onPlay:e=>{if(url.current!==clip.url){e.currentTarget.pause();return}stopMusicSample(e.currentTarget);stopLiveForFile();for(const ch of channels.values())ch.pause()},onError:()=>fail(t('无法播放此分轨，请检查本机文件。','Cannot play the stem. Check its local file.'))}),
      h('button',{type:'button',className:'mwbt',onClick:clear},t('关闭试听','Close preview'))),
    error&&h('div',{role:'alert',className:'mwerr'},error),
    h('details',null,h('summary',null,t('文件位置','File locations')),r.stems.map(x=>h('div',{className:'mwBandPath',key:x.stem},String(x.path||'—')))))
}

function MusicBandNotes({c,r,track,t,disabled}){
  const [offset,page]=React.useState(0),[data,show]=React.useState(null),[request,retry]=React.useReducer(v=>v+1,0)
  const limit=16
  React.useEffect(()=>{
    const ctrl=new AbortController();show(null)
    c.rpc({action:'bandSummary',id:r.id,revision:r.revision,analysisId:r.analysisId,detail:'notes',track:track.id,offset,limit},ctrl.signal).then(v=>{
      if(ctrl.signal.aborted)return
      if(v?.analysisId!==r.analysisId||v.offset!==offset||!Array.isArray(v.items))throw Error(t('候选已变更，请刷新。','Candidate changed. Refresh.'))
      show(v)
    }).catch(e=>{if(!ctrl.signal.aborted)show({error:String(e.message||e)})})
    return ()=>ctrl.abort()
  },[c,r.id,r.revision,r.analysisId,track.id,offset,request])
  if(!data)return h('progress',{'aria-label':t('正在读取音符','Loading notes')})
  if(data.error)return h('div',{role:'alert',className:'mwerr'},data.error,h('button',{type:'button',className:'mwbt',onClick:retry},t('重试','Retry')))
  return h('div',{className:'mwcol'},h('div',{className:'mwrow'},h('strong',{className:'mwfill'},track.name,' · ',offset+1,'–',offset+data.items.length,' / ',data.total),
    h('button',{type:'button',className:'mwbt',disabled:disabled||!offset,onClick:()=>page(Math.max(0,offset-limit))},t('上一页','Previous')),
    h('button',{type:'button',className:'mwbt',disabled:disabled||offset+limit>=data.total,onClick:()=>page(offset+limit)},t('下一页','Next'))),
    h('div',{className:'mwshelf'},h('table',{style:{width:'100%',textAlign:'left',fontVariantNumeric:'tabular-nums'}},
      h('thead',null,h('tr',null,...[t('起点 tick','Start tick'),t('时长 tick','Length ticks'),'MIDI',t('力度','Velocity')].map(label=>h('th',{key:label,scope:'col',style:{textAlign:'left'}},label)))),
      h('tbody',null,data.items.map((n,i)=>h('tr',{key:offset+i},...['start','duration','key','velocity'].map(k=>h('td',{key:k},Number.isFinite(n?.[k])?n[k]:'—'))))))))
}

export function musicBandCanMute(p,r){
  return !!r?.source?.assetId&&p.tracks.some(x=>x.backing&&!x.locked&&!x.mute&&x.assetId===r.source.assetId)
}

export function musicBandCompletion(r,t){
  const n=r.tracks?.filter(x=>x.count>0).length||0
  if(n)return t(`扒谱完成 · ${n} 条候选，尚未写入 · 查看结果`,`Transcription · ${n} candidate tracks · Review`)
  return r.mode==='direct'||r.tracks?.length?t('未检测到音符 · 查看结果','No notes detected · Review'):t('分离完成 · 试听六轨','Separation complete · Listen')
}
function MusicBandResults({r,p,c,names,t,blocked,apply}){
  const [selected,select]=React.useState([]),[mute,changeMute]=React.useState(false),[focused,focus]=React.useState(null)
  const canMute=musicBandCanMute(p,r),candidates=r.tracks.filter(x=>!x.imported&&x.count),track=r.tracks.find(x=>x.id===focused)
  const room=64-p.tracks.length,all=candidates.length>0&&candidates.length===selected.length
  const direct=r.mode==='direct',mixed=direct&&r.stem==='other'
  const info=[direct?(mixed?t('混合参考','Mixed reference'):t('直接转谱 · ','Direct · ')+names[r.stem]):t('六轨分离','Six-stem separation'),Number.isFinite(r.duration)&&`${r.duration.toFixed(1)} s`,typeof r.device==='string'&&r.device.toUpperCase(),
    r.cache?.separation&&t('复用分离','Reused stems'),r.cache?.analysis&&t('复用转谱','Reused notes'),r.sourceRevision&&'v'+r.sourceRevision].filter(Boolean)
  const heading=t('最近分析','Latest analysis')+' · '+info.join(' · ')
  const summary=(Array.isArray(r.tempoCandidates)?r.tempoCandidates:[]).filter(v=>Number.isFinite(v?.bpm)).map(v=>Math.round(v.bpm*10)/10)
  const limitations=Array.isArray(r.limitations)?r.limitations.filter(x=>typeof x==='string'):[]
  const button=(text,fn,disabled=false,active=false)=>h('button',{type:'button',className:'mwbt'+(active?' active':''),disabled:disabled||blocked||!!r.gridChanged,onClick:fn},text)
  return h(React.Fragment,null,
    h('div',{className:'mwcol'},h('strong',null,heading),
      typeof r.source?.file==='string'&&h('div',{className:'mwBandPath'},r.source.file),
      mixed&&h('span',{className:'mwsub'},t('以下是混合音频的音符参考，未分离或识别各件乐器。','These notes describe the mix. Instruments were not isolated or identified.')),
      summary.length>0&&h('span',{className:'mwsub'},t('速度候选 · 不改工程速度：','Tempo candidates · project tempo unchanged: '),summary.join(' / '),' BPM'),
      limitations.length>0&&h('details',null,h('summary',null,t('识别局限','Detection limits')),limitations.map((x,i)=>h('div',{key:i,className:'mwsub'},x)))),
    r.stems.length>0&&h(MusicBandStems,{c,r,names,t,disabled:blocked}),
    r.gridChanged&&r.tracks.length>0&&h('div',{role:'alert',className:'mwerr'},t(`这些候选按原速度 ${r.grid?.bpm} BPM 生成，速度表或拍号已改变。可继续试听分轨，写入前请重新转谱。`,`Timing changed since analysis (${r.grid?.bpm} BPM). Stems remain playable; transcribe again before importing.`)),
    r.tracks.some(x=>x.count>0)?h('section',{className:'mwBandSection mwcol'},
      h('div',{className:'mwBandLine'},h('strong',null,mixed?t('混合参考轨','Mixed reference track'):t('候选演奏轨','Candidate tracks')),
        button(all?t('取消全选','Clear selection'):t('全选可导入轨','Select available tracks'),()=>select(all?[]:candidates.map(v=>v.id)),!candidates.length)),
      h('div',null,r.tracks.map(x=>h('div',{className:'mwBandTrack',key:x.id},
        h('label',{className:'mwrow mwfill'},h('input',{type:'checkbox',checked:selected.includes(x.id),disabled:blocked||r.gridChanged||x.imported||!x.count,
          onChange:e=>select(e.target.checked?[...selected,x.id]:selected.filter(k=>k!==x.id))}),String(x.name||names[x.stem]||x.id),
          h('span',{className:'mwsub'},x.imported?t('已导入 · ','Imported · '):'',x.count,t(' 音符',' notes'),
            Array.isArray(x.range)&&x.range.length===2?' · MIDI '+x.range.join('–'):'')),
        button(focused===x.id?t('收起','Hide'):t('查看音符','Notes'),()=>focus(focused===x.id?null:x.id),!x.count)))),
      track&&h(MusicBandNotes,{key:track.id,c,r,track,t,disabled:blocked}),
      canMute&&h('label',{className:'mwrow'},h('input',{type:'checkbox',checked:mute,disabled:blocked,onChange:e=>changeMute(e.target.checked)}),t('导入时静音整条原伴奏（不删除）','Mute the original backing on import (keep track)')),
      h('span',{className:'mwsub'},t('追加为可编辑的新轨，保留已有音符和录音。导入后可更换音源。','Append editable tracks without replacing notes or recordings. You can change instruments later.')),
      selected.length>room&&h('div',{role:'alert',className:'mwerr'},t(`剩余 ${room} 条空位，请减少选择。`,`${room} slots left. Select fewer tracks.`)),
      button(t(`导入为新轨（${selected.length}）`,`Append tracks (${selected.length})`),()=>apply(r,selected,canMute&&mute),!selected.length||selected.length>room,true)):
      h('span',{className:'mwsub'},direct||r.tracks.length?t('未检测到候选音符，请检查输入声部或调整阈值。','No candidate notes. Check the input part or adjust the threshold.'):t('本次没有候选音符。要创建可编辑轨，请选择「分离并转谱」。','No candidate notes. Choose “Separate and transcribe” for editable tracks.')))
}

function MusicBand({c,s,p,t,busy,setBusy,working,close}){
  const {id,revision}=p,version=id+':'+revision,hasBacking=p.tracks.some(x=>x.backing&&x.assetId)||p.assets?.some(x=>x.role==='backing')
  const names={drums:t('鼓组','Drums'),bass:t('贝斯','Bass'),guitar:t('吉他','Guitar'),piano:t('钢琴','Piano'),other:t('其他','Other'),vocals:t('人声','Vocals')}
  const [d,update]=React.useReducer((v,b)=>({...v,...b}),{mode:'direct',stem:'other',source:hasBacking?'backing':p.assets?.length?'asset':'file',parts:musicBandParts.slice(0,4),device:'auto',quantize:0,threshold:'',path:'',assetId:''})
  const [env,resource]=React.useState(null),[latest,report]=React.useState(null),[reload,refresh]=React.useReducer(n=>n+1,0)
  const [assets,list]=React.useState(null),[page,setPage]=React.useState(0),[fault,fail]=React.useState(''),[saved,notice]=React.useState(null)
  const [upload,progress]=React.useState(null),operation=React.useRef(null)
  const job=s.job?.action==='transcribeBand'&&s.job.id===id&&s.job.revision===revision?s.job:null
  const resultId=job?.status==='done'?job.result?.analysisId:undefined
  const blocked=!!(busy||working||s.conflict||s.saving||s.dirty)
  const statusKey=version+':'+(job?.jobId||'')+':'+(job?.status||'')
  const current=latest?.key===statusKey?latest:null,choices=assets?.key===version+':'+page?assets:null
  const direct=d.mode==='direct',{ready,unavailable}=musicBandStatus(d,env)
  const badSource=d.source==='asset'?!choices?.items?.some(x=>x.id===d.assetId&&x.exists!==false):d.source==='backing'?!hasBacking:!d.path
  React.useEffect(()=>()=>{if(operation.current){operation.current.abort();operation.current=null;setBusy('')}},[c,id])
  React.useEffect(()=>{
    if(d.source!=='asset')return
    const ctrl=new AbortController(),key=version+':'+page
    c.rpc({action:'listAssets',id,revision,offset:page,limit:16},ctrl.signal).then(data=>{
      if(ctrl.signal.aborted)return
      if(data?.id!==id||data.revision!==revision||!Array.isArray(data.items))throw Error(t('素材列表已变化，请刷新。','Asset list changed. Refresh.'))
      list({...data,key})
    }).catch(e=>{if(!ctrl.signal.aborted)list({key,error:String(e.message||e),items:[]})})
    return ()=>ctrl.abort()
  },[c,id,revision,d.source,page,reload])
  React.useEffect(()=>{
    if(working||s.conflict||s.dirty||s.saving)return
    const ctrl=new AbortController()
    c.rpc({action:'bandSummary',id,revision,...(resultId&&{analysisId:resultId})},ctrl.signal).then(data=>{
      if(!ctrl.signal.aborted)report({key:statusKey,result:musicBandReport(data,p,resultId,t)})
    }).catch(e=>{if(!ctrl.signal.aborted)report({key:statusKey,error:String(e.message||e)})})
    return ()=>ctrl.abort()
  },[c,statusKey,resultId,reload,working,s.conflict,s.dirty,s.saving])
  function run(label,fn){return async()=>{
    if(blocked||operation.current)return
    const ctrl=operation.current=new AbortController()
    const verify=()=>{ctrl.signal.throwIfAborted();musicCoverGuard(c.snapshot(),id,revision,t)}
    setBusy(label);fail('');notice(null)
    try{await c.flush();verify();await fn(verify,ctrl.signal)}
    catch(e){if(!ctrl.signal.aborted)fail(String(e.message||e))}
    finally{if(operation.current===ctrl){operation.current=null;progress(null);setBusy('')}}
  }}
  const start=run(t('准备分析…','Preparing…'),async(verify,signal)=>{
    const data=musicBandInput(d,p,choices?.items||[],t)
    const args=await musicCoverUpload(data,a=>c.rpc(a,signal),verify,(name,value)=>progress({name,value}),t)
    verify();progress(null);c.stop()
    const task=await c.request(args)
    if(task?.status==='failed'||!task?.jobId)throw Error(task?.error||t('分析未启动。','Analysis could not start.'))
    if(typeof d.path==='object'&&args.path)update({path:args.path})
    refresh()
  })
  const apply=(r,selected,mute)=>run(t('正在导入…','Appending…'),async verify=>{
    verify();c.stop()
    const result=await c.request(musicBandApply(p,r,selected,mute,t))
    if(!result?.written||!Number.isInteger(result.revision))throw Error(t('未确认写入，请重新检查工程版本。','No write confirmed. Check the project revision.'))
    const state=c.snapshot();musicCoverGuard(state,id,result.revision,t)
    const added=state.project.tracks.find(x=>x.id===result.added?.[0]?.id)
    if(added)c.set({selection:{track:added.id,range:null,ids:[]}})
    notice({revision:result.revision,count:result.added?.length??selected.length})
  })()
  const small=(...v)=>h('span',{className:'mwsub'},...v)
  const row=(...v)=>h('div',{className:'mwrow'},...v)
  const error=v=>v&&h('div',{className:'mwerr',role:'alert'},v)
  const button=(label,fn,disabled=false,active=false)=>h('button',{className:'mwbt'+(active?' active':''),type:'button',onClick:fn,disabled},label)
  const field=(label,node)=>h('label',null,small(label),node)
  const select=(label,key,options)=>field(label,h('select',{className:'mwfield',value:d[key],onChange:e=>{
    const value=e.target.value
    update({[key]:value,...(key==='mode'&&value==='direct'&&d.device==='cuda'&&{device:'auto'})})
  }},options.map(([value,text,disabled])=>h('option',{value,key:value,disabled:!!disabled},text))))
  const changePage=n=>{update({assetId:''});setPage(n)}
  const file=typeof d.path==='object'&&d.path
  return h('div',{className:'mwBand mwcol'},h('style',null,musicBandCSS),
    small(t(`分析不会自动写谱。候选跟随工程速度 ${p.bpm} BPM，从音频零点对齐。`,`No automatic edits. Candidates use the project tempo (${p.bpm} BPM) and start at file time zero.`)),
    h('fieldset',{className:'mwcol',disabled:blocked},
      h('div',{className:'mwBandSection mwcol'},
        h('div',{className:'mwBandLine'},select(t('音频来源','Input'),'source',[
          ['backing',t('工程原伴奏','Project backing'),!hasBacking],['asset',t('已登记素材','Project asset')],['file',t('本机文件','Local file')]]),
          select(t('分析方式','Analysis'),'mode',[['direct',t('直接转谱 · 不分离','Direct · no separation')],['score',t('分离并转谱 · 六轨扩展','Separate & transcribe · six stems')],['stems',t('仅分离录音 · 六轨扩展','Separate only · six stems')]])),
        d.source==='backing'&&small(t('使用工程登记的原始整曲伴奏，不包含混音效果。','Uses the original full backing, without mixer effects.')),
        d.source==='asset'&&h(React.Fragment,null,error(choices?.error),!choices?h('progress',{'aria-label':t('读取素材','Loading assets')}):
          row(h('select',{className:'mwfield mwfill','aria-label':t('选择素材','Select asset'),value:d.assetId,onChange:e=>update({assetId:e.target.value})},
            h('option',{value:'',disabled:true},choices.items.length?t('请选择素材','Select an asset'):t('没有素材，请选择本机文件','No assets. Select a local file.')),
            ...choices.items.map((x,i)=>h('option',{value:x.id,key:x.id,disabled:x.exists===false},`${page+i+1}. ${x.name} · ${Number(x.duration).toFixed(1)} s`,x.exists===false?t(' · 缺失',' · Missing'):''))),
            page>0&&button(t('上一页','Previous'),()=>changePage(Math.max(0,page-16))),choices.next!=null&&button(t('下一页','Next'),()=>changePage(choices.next)),button(t('刷新','Refresh'),refresh))),
        d.source==='file'&&row(h('input',{className:'mwfield mwfill','aria-label':t('音频路径','Audio path'),value:file?file.name:d.path,readOnly:!!file,placeholder:t('工作区内绝对路径，或选择文件','Absolute workspace path or browse'),onChange:e=>update({path:e.target.value})}),
          file?button(t('移除','Remove'),()=>update({path:''})):h('div',null,h('input',{type:'file',hidden:true,accept:'.wav,.mp3,.flac,.m4a,.ogg',onChange:e=>{const x=e.target.files[0];if(x)update({path:x});e.target.value=''}}),
            button(t('选择文件','Browse'),e=>e.currentTarget.previousElementSibling.click())))),
      h('div',{className:'mwBandSection mwcol'},
        h('div',{className:'mwBandLine'},direct?
          select(t('输入内容 · CPU','Input part · CPU'),'stem',[['other',t('混合伴奏 / 其他 · 仅供参考','Mix / other · reference only')],...['guitar','piano','bass','drums','vocals'].map(k=>[k,k==='vocals'?t('人声导音','Vocal guide'):names[k]])]):
          select(t('推理设备','Inference device'),'device',[['auto',t('自动','Auto')],['cpu','CPU'],['cuda','CUDA']]),
          d.mode!=='stems'&&field(t('音符阈值（留空使用默认）','Note threshold (blank: default)'),h('input',{className:'mwfield',type:'number',min:0,max:1,step:.01,placeholder:'0 – 1',value:d.threshold,onChange:e=>update({threshold:e.target.value})}))),
        error(unavailable&&t('自检表明所需引擎不能全部使用 CUDA，请选自动或 CPU。','Not all requested engines support CUDA. Use Auto or CPU.')),
        d.mode==='stems'?small(t('输出鼓、贝斯、吉他、钢琴、其他及人声六条分轨。','Outputs six stems: drums, bass, guitar, piano, other and vocals.')):
          h(React.Fragment,null,direct?small(d.stem==='other'?t('混合参考只提取音符，不识别乐器归属。已有独立录音请选对应声部。','Mixed reference extracts notes without identifying instruments. For an isolated recording, choose its part.'):t('请使用所选声部的独立录音。不会从混音中分离该声部。','Use an isolated recording of the chosen part. This does not separate it from a mix.')):
              small(t('要转谱的声部 · 分离录音可能混入其他声部。','Parts to transcribe · separated recordings may contain bleed.')),
            !direct&&h('div',{className:'mwBandParts'},...musicBandParts.map(k=>h('label',{key:k},h('input',{type:'checkbox',checked:d.parts.includes(k),onChange:e=>update({parts:e.target.checked?[...d.parts,k]:d.parts.filter(v=>v!==k)})}),k==='vocals'?t('人声导音','Vocal guide'):names[k]))),
            (direct?d.stem==='guitar':d.parts.includes('guitar'))&&h('label',{className:'mwrow'},h('input',{type:'checkbox',checked:!!d.splitLead,onChange:e=>update({splitLead:e.target.checked})}),t('尝试将主音与节奏吉他分为两条候选轨','Estimate separate lead and rhythm guitar parts')),
            h('label',{className:'mwrow'},t('量化强度','Quantization'),h('input',{className:'mwfill',type:'range',min:0,max:1,step:.05,value:d.quantize,onChange:e=>update({quantize:+e.target.value})}),h('output',null,`${Math.round(d.quantize*100)}%`))))),
    h(MusicBandEnvironment,{c,t,disabled:blocked,update:resource}),
    upload&&row(upload.name,h('progress',{max:1,value:upload.value,'aria-label':t('复制音频','Copying audio')}),button(t('取消复制','Cancel copy'),()=>operation.current?.abort())),
    button(d.mode==='stems'?t('开始分离','Separate stems'):t('生成候选谱','Create candidate score'),start,blocked||badSource||!ready,true),
    !direct&&env&&!(env.sixStem??env).available&&small(t('当前未启用六轨扩展。请选择「直接转谱」或在资源管理中查看详情。','Six-stem extension unavailable. Choose Direct or review Resources.')),
    error(fault),error(job?.status==='failed'&&(job.error||t('乐器分析失败。','Analysis failed.'))),
    job?.status==='cancelled'&&small(t('已取消本次分析。','Analysis cancelled.')),
    ['failed','cancelled'].includes(job?.status)&&current?.result&&small(t('以下是上一次成功的结果，不是本次任务。','Showing the last successful result, not this attempt.')),
    saved?.revision===revision&&row(h('strong',{role:'status'},t(`已追加 ${saved.count} 条新轨 · v${revision}`,`Appended ${saved.count} tracks · v${revision}`)),button(t('回到编辑器','Back to editor'),close)),
    !working&&error(current?.error),current?.error&&button(t('重读候选','Refresh candidates'),refresh),
    !working&&current?.result&&h(MusicBandResults,{key:statusKey+':'+current.result.analysisId,r:current.result,p,c,names,t,blocked,apply}))
}
