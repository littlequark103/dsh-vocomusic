const mwCSS=`.mw{--b:var(--dsw-alias-border-l1);--sub:var(--dsw-alias-label-secondary);--fg:var(--dsw-alias-label-primary);--bg:var(--dsw-alias-bg-layer-1);--brand:var(--dsw-alias-brand-primary);color:var(--fg);font-size:13px;line-height:1.5;min-width:0;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.mw *{box-sizing:border-box}.mw.page{display:flex;flex-direction:column;height:100%;min-height:0;overflow:auto}.mw.card{border:1px solid var(--b);padding:10px 14px;margin-top:12px;border-radius:15px}.mw .mwrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.mw .mwbox{border-bottom:1px solid var(--b);padding:13px 15px}.mw .mwcol{display:flex;flex-direction:column;gap:9px}.mw .mwfill{flex:1 1 90px;min-width:0}.mw .mwbt,.mw .mwfield{font:inherit;line-height:1.45;border:1px solid var(--b);color:inherit;background:transparent;padding:5px 9px;border-radius:8px;max-width:100%}.mw .mwfield{min-width:0;background:var(--dsw-alias-bg-base)}.mw .mwbt{cursor:pointer}.mw .mwbt:hover,.mw .mwbt.active{background:color-mix(in srgb,var(--brand) 11%,transparent);border-color:color-mix(in srgb,var(--brand) 43%,transparent)}.mw .mwbt:disabled{opacity:.47;cursor:default}.mw .mwsub{font-size:12px;color:var(--sub)}.mw .mwerr{color:var(--dsw-alias-state-error-primary);padding:6px}.mw input[type=range],.mw progress{accent-color:var(--brand);height:14px;max-width:100%;min-width:52px}.mw .mwtitle{letter-spacing:-.015em;font-size:16px;font-weight:600}.mw .mwgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:10px}.mw .mwflex{min-height:260px;flex:1;min-width:0}.mw .mwtab{background:var(--bg);max-height:60vh;overflow:auto}.mw .mwshelf{font-size:12px;overflow:auto;max-height:164px;padding:6px 0}.mw .mwmeter{height:27px;display:block;width:100%;border-radius:4px;background:color-mix(in srgb,currentColor 4%,transparent)}.mw .mwline{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`
function TrackSources({tk,c,assign,version}){
  const [query,setQuery]=React.useState(''),[rows,fill]=React.useState(null),[loading,setLoading]=React.useState(false)
  React.useEffect(()=>{fill(null);setQuery('')},[version,tk.id])
  const id=tk.instrument||'builtin',source=rows?.find(x=>x.id===id)
  const choices=React.useMemo(()=>rows?.filter(x=>x.available&&!x.disabled&&x.kinds.includes(tk.kind))||[],[rows,tk.kind])
  function change(instrument,preset){return assign(tk,{kind:tk.kind,instrument,...(preset&&{preset:{bank:preset.bank,program:preset.program}})})}
  async function load(){setLoading(true);try{fill((await c.rpc({action:'sources'})).instruments)}catch(e){c.error(e)}finally{setLoading(false)}}
  if(!rows)return h('button',{className:'mwbt',type:'button',onClick:load,disabled:loading},loading?'…':t('选择音源','Choose source')+' · '+id+(tk.preset?` ${tk.preset.bank}:${tk.preset.program}`:''))
  const {active,other,hits}=musicTrackPresets(source,tk.preset,query),code=p=>`${p.bank}:${p.program}`
  return h('div',{className:'mwcol'},h('input',{type:'search',className:'mwfield',value:query,placeholder:t('筛选音源、预设或 bank:program','Find source, preset or bank:program'),'aria-label':t('筛选音源与预设','Filter sources and presets'),onChange:e=>setQuery(e.target.value)}),
    h(MusicSourcePicker,{rows:choices,source,value:id,query,label:t('音源','Source'),className:'mwfield',onChange:next=>change(next.id,musicSourceMatch(next,query).preset||next.presets?.[0])}),
    source?.presets?.length>0&&h('select',{className:'mwfield','aria-label':t('音色库与预设','Bank and program'),value:code(active),disabled:!hits.length,onChange:e=>{const next=hits.find(x=>code(x)===e.target.value);if(next)change(id,next)}},
      other&&h('option',{value:code(other),disabled:true},`${t('当前 · 未匹配','Current · outside filter')} · ${code(other)} ${other.name||''}`),
      ...hits.map(x=>h('option',{key:code(x),value:code(x)},`${code(x)} · ${x.name}`))),
    source?.presets?.length>0&&h('small',{className:'mwsub'},`${source.name} · `,t(`当前音色库匹配 ${hits.length} 个预设，选择后生效。`,`${hits.length} matches in this bank. Select to apply.`)),
    source&&h('small',{className:'mwsub'},[source.engine,source.range?.join('–'),source.notice].filter(Boolean).join(' · ')),
    tk.sourcePolicy&&h('button',{type:'button',className:'mwbt',onClick:()=>change(id,tk.preset)},t('重新核对音域与奏法','Recheck playback policy')))
}
function MusicChannelVoiceWarnings({tk,t}){
  const warnings=React.useMemo(()=>musicSingerWarnings(tk,tk.voice,t),[tk,t])
  return warnings.length?h('div',{className:'mwerr',role:'status'},...warnings.map(text=>h('div',{key:text},text))):null
}
// reviewHints is opt-in. Never infer suggestions from the diagnostic report.
export function musicMeasurementData(job){
  const rows=value=>Array.isArray(value)?value.filter(r=>Array.isArray(r)&&r.length>=3&&typeof r[0]==='string'):[]
  const findings=Array.isArray(job?.findings)?job.findings.filter(x=>typeof x==='string'&&x.trim()):[]
  return {levels:rows(job?.levels),sections:rows(job?.sections),findings,
    findingCount:Number.isSafeInteger(job?.findingCount)&&job.findingCount>=findings.length?job.findingCount:findings.length,
    report:typeof job?.report==='string'?job.report:''}
}
export function musicRecoveryAudio(s,measuredPath){
  const id=s?.project?.id
  if(!id||!Array.isArray(s.outputs))return
  const audio=s.outputs.filter(x=>x?.id===id&&typeof x.path==='string'&&/\.(mp3|flac|wav)$/i.test(x.path))
  if(measuredPath)return audio.find(x=>x.path===measuredPath)
  const path=s.job?.id===id&&(s.job.result?.path??s.job.path)
  const current=audio.filter(x=>x.revision===s.project.revision)
  return current.find(x=>x.path===path)||current[0]||audio[0]
}
function MusicStudioRecovery({sid,measuredPath,home,back,retry}){
  const s=useMusic(sid),c=channel(sid),file=musicRecoveryAudio(s,measuredPath)
  const [busy,setBusy]=React.useState(false)
  async function refresh(){
    setBusy(true)
    try{await c.sync(true)}catch(e){c.error(e);return}finally{setBusy(false)}
    retry()
  }
  const button=(label,onClick,disabled=false)=>h('button',{type:'button',className:'mwbt',onClick,disabled},label)
  const version=Number.isSafeInteger(file?.revision)?` · v${file.revision}`:''
  return h('div',{className:measuredPath?'mwcol':'mw card mwcol'},
    !measuredPath&&h('style',null,mwCSS),
    h('div',{className:'mwerr',role:'alert'},measuredPath?t('测量面板显示失败，其他编辑功能仍可使用。','Measurements unavailable. Editing is still available.'):t('音乐工作室显示失败，请重新加载当前工程。','Studio could not display the project. Retry loading it.')),
    h('div',{className:'mwrow'},
      button(busy?t('读取中…','Loading…'):measuredPath?t('重试测量面板','Retry measurements'):t('恢复工作室','Retry studio'),refresh,busy),
      file&&button(t('播放已渲染音频','Play render')+version,()=>c.listen(file.path,0).catch(c.error),s.buffering),
      (s?.playing||s?.buffering||s?.pendingPlay)&&button(t('停止','Stop'),()=>c.pause()),
      home&&button(t('工作室首页','Studio home'),home),back&&button(t('返回对话','Chat'),back)),
    typeof s?.error==='string'&&s.error&&h('div',{className:'mwerr',role:'status'},s.error))
}
// Keep the boundary type stable across transport updates. React is supplied by the client factory.
let MusicStudioBoundary
function musicStudioBoundary(){
  return MusicStudioBoundary??=class extends React.Component{
    state={failed:false}
    static getDerivedStateFromError(){return {failed:true}}
    render(){
      const {children,...props}=this.props
      return this.state.failed?h(MusicStudioRecovery,{...props,retry:()=>this.setState({failed:false})}):children
    }
  }
}
function MusicMeasurements({job,measured,preview,describe,chooseSource}){
  if(measured.path!==preview?.path)return h('div',{className:'mwrow'},
    h('span',{className:'mwsub'},t('最近测量对应另一份音频','Last measurements refer to a different mix')),
    h('button',{type:'button',className:'mwbt',onClick:()=>chooseSource(measured.path)},t('选用测量版本','Select measured version')))
  const {levels,sections,findings,findingCount,report}=musicMeasurementData(job)
  const value=x=>Number.isFinite(x)?x:'—'
  const title=findings.length?` · ${findings.length}/${findingCount} `+t('项提示','notes'):''
  const reading=(name,info,i)=>h('div',{className:'mwrow',key:i},name,h('span',{className:'mwsub'},info))
  return h('details',null,h('summary',null,t('测量','Measurements')+` · ${describe(measured)}`+title),
    h('div',{className:'mwshelf'},findings.map((x,i)=>h('div',{key:i,className:'mwsub'},x)),
      levels.length>0&&h('div',{className:'mwsub'},t('分轨 RMS / 峰值 dBFS，不含总推子','RMS / peak dBFS before master fader')),
      levels.map(([name,rms,peak],i)=>reading(name,`${value(rms)} / ${value(peak)}`,i)),
      sections.length>0&&h('div',{className:'mwsub'},t('段落 · 起始秒 / 总线 RMS','Sections · start / master RMS')),
      sections.map(([name,start,rms],i)=>reading(name,`${value(start)}s · ${value(rms)} dBFS`,i)),
      report&&h('div',{className:'mwsub'},report)))
}
function Studio({sid,mode,back,send,openFull,openRight,home,sessionPicker,initialTab}){
  return h(musicStudioBoundary(),{key:sid,sid,home,back:mode==='full'?back:undefined},
    h(MusicStudioView,{sid,mode,back,send,openFull,openRight,home,sessionPicker,initialTab}))
}
function MusicStudioView({sid,mode,back,send,openFull,openRight,home,sessionPicker,initialTab}){
  const s=useMusic(sid),c=channel(sid),p=s?.project,full=mode==='full',chat=mode==='chat'
  const [tab,setTab]=React.useState(initialTab||''),[busy,setBusy]=React.useState(''),[tmp,patch]=React.useReducer((v,b)=>({...v,...b}),{title:'',kind:'keys',append:false}),[list,setList]=React.useState([])
  const [coverDraft,updateCover]=React.useReducer((v,b)=>({...v,...b}),{mode:'model',singer:'绮萱'})
  const afterProject=React.useRef('')
  const [aPath,pickA]=React.useState(''),[confirm,ask]=React.useState(0)
  const [trackMenu,showTrackMenu]=React.useState(null),menuSequence=React.useRef(0)
  const flow=useMusicAssignment(c)
  function locate(tk,r){
    const ids=musicOutlierIds(tk,r),track=tk.id
    flow.clear();showTrackMenu(null);close()
    c.set({selection:{track,ids,range:null},locateNotes:{track,ids,token:crypto.randomUUID()}})
    if(!full)openFull()
  }
  React.useEffect(()=>{showTrackMenu(null);return ()=>{menuSequence.current++}},[sid,p?.id])
  const file=React.useRef(null),upload=React.useRef(null)
  React.useEffect(()=>()=>{upload.current=null},[sid,p?.id])
  const [auto,setAuto]=React.useState(false),[batch,setBatch]=React.useState([]),[preferredScope,setScope]=React.useState('mix')
  const opt={...s?.preset,...tmp},vocalMode=opt.vocalMode||'a2'
  const live=useLivePreview(sid,p,s,c,{full,vocalMode:s?.guideOnly?'tones':'sing'})
  const clock=React.useMemo(()=>liveClock(p),[p?.tempo,p?.bpm,p?.beats,p?.bars])
  const loadVocalInfo=React.useCallback((track,signal)=>{
    const project=c.snapshot()?.project
    if(!project||project.id!==p?.id||!project.tracks.some(v=>v.id===track.id))return Promise.reject(Error(t('请重新选择歌声轨','Reselect a vocal track')))
    const notes=track.notes.map(({id,lyric,pinyin,consonant,start,duration})=>({id,lyric,pinyin,consonant,start,duration}))
    return musicCommand(sid,{action:'phonemes',id:project.id,revision:project.revision,track:track.id,draft:{voice:track.voice,role:track.role,notes}},signal)
  },[sid,p?.id,c])
  const sel=React.useMemo(()=>s?.selection||{track:p?.tracks[0]?.id,range:null,ids:[]},[s?.selection,p?.id,p?.tracks[0]?.id])
  const editSelection=React.useMemo(()=>musicRenderSelection(p,sel),[p,sel])
  const scope=editSelection.range?preferredScope:({range:'mix',soloRange:'track'})[preferredScope]||preferredScope
  const working=['queued','running','cancelling'].includes(s?.job?.status)
  useMonitorRender(c,p,s,full&&auto&&s?.enabled,working||!!busy,vocalMode)
  React.useEffect(()=>()=>{if(!chat)c.flush().catch(c.error)},[sid,mode]);React.useEffect(()=>{pickA('');ask(0);setTab(v=>v==='cover'||v==='band'?v:'');setScope('mix');patch({backingPath:'',useRange:false,saved:false,trackName:''})},[p?.id])
  if(!s?.enabled)return null
  const outputs=(s.outputs||[]).filter(x=>x.id===p?.id),audios=outputs.filter(x=>/\.(mp3|flac|wav)$/i.test(x.path)),mix=audios.find(x=>x.scope==='full'&&x.ready),job=s.job?.id===p?.id?s.job:null
  const retakes=musicLuoRetakes(p,s.bindings)
  if(chat&&(!p||(!outputs.length&&!job&&!s.error&&!s.dirty&&!retakes.length)))return null
  const edit=c.edit
  const div=(cls,...children)=>h('div',{className:cls},...children),row=(...v)=>div('mwrow',...v),sub=(...v)=>h('span',{className:'mwsub'},...v)
  const act=fn=>async()=>{try{await fn()}catch(e){c.error(e)}}
  const btn=(label,fn,active=false,disabled=false,title)=>h('button',{type:'button',className:'mwbt'+(active?' active':''),onClick:act(fn),disabled,title:title||label},label)
  const field=(label,props)=>h('label',{className:'mwrow'},sub(label),h('input',{className:'mwfield mwfill',...props,'aria-label':label}))
  const select=(label,val,items,onChange)=>h('label',{className:'mwrow'},sub(label),h('select',{className:'mwfield mwfill',value:val,onChange:e=>onChange(e.target.value)},...items.map(v=>h('option',{key:Array.isArray(v)?v[0]:v,value:Array.isArray(v)?v[0]:v},Array.isArray(v)?v[1]:v))))
  const ck=(name,key)=>h('label',{className:'mwrow'},h('input',{type:'checkbox',checked:!!opt[key],onChange:e=>patch({[key]:e.target.checked})}),name)
  const request=(action,more={},play=false)=>c.request({action,...more},play)
  async function onTrackMenu(track,x,y){
    if(!p||busy)return
    const token=++menuSequence.current
    try{
      await c.flush()
      const state=c.snapshot(),project=state.project
      if(menuSequence.current!==token||project?.id!==p.id||!project.tracks.some(v=>v.id===track))return
      if(state.conflict||state.dirty)throw Error(t('请先处理未保存的草稿。','Resolve the unsaved draft first.'))
      showTrackMenu({id:p.id,revision:project.revision,track,x,y,token})
    }catch(e){c.error(e)}
  }
  const close=()=>{setTab('');ask(0)}
  const actTab=(key,label)=>btn(label,async()=>{
    if(key==='import')patch({bindId:'',audioId:'',scorePath:'',singer:'',shift:'0'})
    if(key==='finish')setBatch([...(s.formats||[])])
    if(key==='project'){afterProject.current=tab==='band'?'band':'';setList([])}
    setTab(key);if(key==='project')setList(await c.rpc({action:'list'}))
  },key===tab,!!busy)
  const vocals=p?.tracks.filter(q=>q.kind==='vocal'&&(q.notes.length||q.pendingSinger||q.externalVocal))||[]
  const emptyAudio=p?.tracks.filter(q=>q.kind==='audio'&&!q.locked&&!q.clips.length)||[]
  const lane=vocals.find(q=>q.id===tmp.bindId)
  const destination=emptyAudio.find(q=>q.id===tmp.audioId)
  const numbered=tk=>`${String(p.tracks.indexOf(tk)+1).padStart(2,'0')} · ${tk.name}`
  const linkOptions=(tk,audioId='')=>patch({bindId:tk?.id||'',audioId,scorePath:'',singer:isLuoTrack(tk)?'洛天依':tk?.externalVocal?.singer||tk?.pendingSinger||t('外部歌声','External vocal'),shift:String(tk?.externalVocal?.offsetSeconds??0)})
  const bindingLabel=tk=>[tk.externalVocal?.singer||tk.pendingSinger,s.dirty?t('待校验','Checking'):({stale:t('谱已改 · 待回录','Score changed · rebind'),pending:t('待回录','Awaiting WAV'),current:t('已绑定','Bound')})[s.bindings?.[tk.id]]].filter(Boolean).join(' · ')
  const linkData=()=>({track:lane.id,singer:tmp.singer.trim(),offsetSeconds:Number(tmp.shift),scorePath:tmp.scorePath||undefined})
  const linkInvalid=!!lane&&(lane.locked||!tmp.singer?.trim()||!String(tmp.shift).trim()||!Number.isFinite(+tmp.shift)||Math.abs(+tmp.shift)>1800)
  const needScore=lane&&!lane.notes.length&&!tmp.scorePath
  const fixedTiming=!s.guideOnly&&vocals.some(v=>isLuoTrack(v)&&v.notes.length)
  const readFile=async (f,scoreOnly=false)=>{
    if(!f||upload.current)return
    const token=upload.current={},append=!!(p&&tmp.append)
    try{
      if(destination&&!/\.(wav|mp3|flac|ogg|m4a)$/i.test(f.name))throw Error(t('请选择录音文件。','Choose an audio file.'))
      if(lane&&(linkInvalid||!(scoreOnly?/\.svip3$/i:/\.wav$/i).test(f.name)))throw Error(t('请选择对应的单声部 SVIP3 或 WAV 干声。','Choose a single-part SVIP3 or WAV stem.'))
      if(!f.size||f.size>536870912)throw Error(t('文件为空或超过 512 MB','Empty file or over 512 MB'))
      await c.flush();const initial=c.snapshot()?.project
      const verify=()=>{
        const state=c.snapshot()
        if(token!==upload.current||!state?.enabled||state.dirty||state.saving||state.conflict||initial?.id!==p?.id||state.project?.id!==initial?.id||state.project?.revision!==initial?.revision)
          throw Error(t('上传时编辑目标已变更，未导入。请核对目标后重试。','Project changed during upload. Verify the destination and retry.'))
      }
      let result
      for(let pos=0;pos<f.size;pos+=524288){
        verify();setBusy(`${Math.floor(100*pos/f.size)}%`)
        const b=new Uint8Array(await f.slice(pos,pos+524288).arrayBuffer());let bin=''
        for(let i=0;i<b.length;i+=16384)bin+=String.fromCharCode(...b.subarray(i,i+16384))
        verify();result=await c.rpc({action:'upload',offset:pos,chunk:btoa(bin),name:f.name,last:pos+b.length===f.size})
      }
      verify();if(scoreOnly){patch({scorePath:result.path,scoreName:f.name});return}
      await request(lane?'bindVocal':'import',{path:result.path,...(lane?linkData():destination?{append:true,track:destination.id}:{append}),id:initial?.id,revision:initial?.revision});setTab('')
    }catch(e){if(upload.current===token)c.error(e)}finally{if(upload.current===token)upload.current=null;setBusy('')}
  }
  const formatter=x=>`${Math.floor((x||0)/60)}:${String(Math.floor((x||0)%60)).padStart(2,'0')}`
  const voice=select(t('人声','Vocal'),vocalMode,[['guide',t('导唱音','Guide tone')],['a2',t('绑定干声 / 本地 A2','Bound vocal / local A2')],['off',t('无','Off')]],v=>patch({vocalMode:v}))
  const {preview,playing,pending,file:fileMode,loaded,duration,position}=musicPlaybackState(s,live,audios,p?.revision,full)
  const scopeName=x=>({full:t('完整混音','Full mix'),backing:t('全长伴奏','Backing'),selection:t('选区','Selection'),stem:t('分轨 / 部分','Partial mix'),experiment:t('试验','Experiment'),compare:'A/B'}[x.scope]||x.mode||x.action)
  const describe=x=>[`v${x.revision}`,scopeName(x),({a2:x.notices?.some(v=>v.engine==='external-vocal')?t('外部歌声','Recorded vocals'):'A2',guide:t('导音','Guide'),off:t('无人声','No vocal')})[x.vocalMode],x.trackNames?.join(' / '),x.scope==='selection'&&x.range?.join('–')+' tick',x.duration&&formatter(x.duration),x.revision!==p?.revision&&t('旧版','Older'),x.ready===false&&t('需复核','Check output'),new Date(x.created).toLocaleTimeString()].filter(Boolean).join(' · ')
  const outputInfo=preview&&sub(describe(preview))
  function chooseSource(path){
    c.stop();c.set({transportMode:path?'file':'live',cueFile:path,cueSeconds:0})
    if(!path)live.toggle()
  }
  function seek(seconds){
    if(!fileMode)return live.seek(live.tickAt(seconds))
    if(loaded)c.seekFile(seconds);else c.set({transportMode:'file',cueFile:preview.path,cueSeconds:seconds})
  }
  function go(){
    if(pending)return c.stop()
    if(s.playing)return c.pause()
    if(live.playing)return live.pause()
    if(fileMode)return c.listen(preview.path,loaded?undefined:position).catch(c.error)
    live.play()
  }
  function seekTick(tick){
    if(!fileMode)return live.seek(tick)
    if(preview.revision!==p.revision||preview.action==='compare'){c.stop();c.set({transportMode:'live'});live.seek(tick);return}
    seek(Math.max(0,Math.min(duration,clock.seconds(tick)-clock.seconds(preview.range?.[0]||0))))
  }
  const timeInScore=fileMode?clock.seconds(preview.range?.[0]||0)+position:position
  const head=fileMode?(preview.revision===p?.revision&&preview.action!=='compare'?live.tickAt(timeInScore):null):live.tick
  const tick=Math.floor(head||0),beat=Math.floor(tick/480),stamp=formatter(position)+'.'+String(Math.floor(position*100)%100).padStart(2,'0')
  const controls=p&&h('div',{className:'mwstrip'},
    h('select',{className:'mwfield mwtransportTitle','aria-label':t('播放来源','Playback source'),value:fileMode?preview.path:'',onChange:e=>chooseSource(e.target.value)},
      h('option',{value:''},s.guideOnly?t('跟随编辑 · 真音源＋导音','Live · instruments + guide'):t('跟随编辑 · 真音源＋歌声','Live · instruments + singing')),...audios.map(a=>h('option',{key:a.path,value:a.path},(a.autoPreview?t('后台','Auto'):a.format.toUpperCase())+' · '+describe(a)))),
    btn('⏮',()=>seek(0),false,pending,t('回到开头','Rewind')),
    btn(pending?t('读取中','Loading'):playing?'Ⅱ':'▶',go,true,pending,playing?t('暂停','Pause'):t('播放','Play')),
    h('button',{type:'button',className:'mwbt mwstop','data-sounding':playing||pending,onClick:()=>c.stop(),title:t('停止全部声音并回零 · Esc','Stop all and rewind · Esc'),'aria-label':t('全部停止','Stop all')},'■ ',t('停止','Stop')),
    h('output',{className:'mwclock'},stamp,full&&head!=null&&h('span',null,`${1+Math.floor(beat/p.beats)}.${beat%p.beats+1}.${String(tick%480).padStart(3,'0')}`)),
    h('input',{'aria-label':t('播放位置','Position'),type:'range',min:0,max:duration,value:position,step:.005,disabled:pending||!duration,onChange:e=>seek(+e.target.value)}),sub('/ '+formatter(duration)),
    fileMode?btn('↻',()=>c.setLoop(!s.loop),!!s.loop,false,t('循环文件','Loop file')):full&&h('label',{className:'mwrow',title:t('已保存音符试听该轨片段；裸键和未落谱的新音只提示音高。','Saved notes play a track excerpt. Keys and new notes give a pitch reference.')},h('input',{type:'checkbox',checked:live.enabled,onChange:live.toggle,disabled:live.playing||pending}),t('点音','Audition')),
    chat&&btn(t('音轨','Tracks'),openRight))
  const trialJob=s.job?.parentId&&s.job.parentId===p?.id?s.job:null,visibleJob=trialJob||job
  const progress=row(!job&&(working||trialJob)&&sub(`${trialJob?t('试验','Experiment'):t('其他工程','Other project')} · ${s.job.title} · v${s.job.revision}`),
    working?row(h('progress',{className:'mwfill',max:1,value:s.job.progress||undefined,'aria-label':s.job.label||s.job.status}),sub(s.job.label||s.job.status,s.job.progress>0?' · '+Math.round(100*s.job.progress)+'%':''),btn(t('取消','Cancel'),()=>c.rpc({action:'cancel',jobId:s.job.jobId}),false,s.job.status==='cancelling')):visibleJob?.error?div('mwerr',visibleJob.error):visibleJob?.delivery?.blockers?.length?div('mwerr',visibleJob.delivery.blockers.join(' · ')):null,
    !working&&trialJob&&btn(t('打开试验','Open experiment'),()=>request('open',{id:trialJob.id})))
  const conflict=(s.conflict||s.dirty&&s.error)&&row(btn(t('草稿另存副本','Keep draft as copy'),()=>c.reset(true)),btn(confirm===-1?t('确认放弃','Confirm discard'):t('放弃草稿并重读','Discard draft and reload'),()=>confirm===-1?c.reset(false):ask(-1)))
  const settings={format:opt.format||'eamusic',mode:opt.mode||'mix',vocalMode,sampleRate:Number(opt.sampleRate||48000),bitDepth:Number(opt.bitDepth||24),stems:!!opt.stems}
  async function finish(){setBusy(t('写入中…','Writing…'));try{const result=await request('finish',{formats:batch});setTab('listen');if(result.errors.length||result.skipped.length||result.revealWarning)c.set({error:[...result.errors.map(e=>`${e.format}: ${e.error}`),...result.skipped,result.revealWarning].filter(Boolean).join(' · ')})}finally{setBusy('')}}
  const projectButton=x=>btn(`${x.title} · v${x.revision}`,async()=>{await request('open',{id:x.id});setTab(afterProject.current)},p?.id===x.id)
  const library=div('mwcol',field(t('作品名','Title'),{value:tmp.title,onChange:e=>patch({title:e.target.value}),placeholder:t('新作品','New composition')}),row(btn(t('创建工程','New project'),async()=>{await request('create',{title:tmp.title||t('新作品','New composition')});setTab(afterProject.current)},true),btn(t('刷新列表','Refresh'),async()=>setList(await c.rpc({action:'list'})))),...musicProjects(list,'').map(({parent:x,children:trials})=>{
    return h('div',{key:x?.id||'orphaned'},x&&projectButton(x),trials.length>0&&h('details',null,h('summary',null,t('分支 / 试验','Branches / experiments')+` (${trials.length})`),...trials.map(y=>h('div',{key:y.id},projectButton(y)))))
  }))
  const importer=h('fieldset',{className:'mwcol',disabled:!!busy,style:{border:0,minWidth:0}},
    (vocals.length>0||emptyAudio.length>0)&&select(t('导入方式','Import mode'),lane?.id||destination?.id||'',[['',t('导入工程或独立音轨','Project or separate track')],...vocals.map(v=>[v.id,t('歌声谱 / 绑定干声 → ','Score / vocal → ')+numbered(v)]),...emptyAudio.map(q=>[q.id,t('录音 → ','Audio → ')+numbered(q)])],id=>linkOptions(vocals.find(v=>v.id===id),emptyAudio.find(v=>v.id===id)?.id)),
    lane?div('mwcol',sub(t('选择与当前谱一致的独唱 WAV（无伴奏、从零秒导出、保留前奏静音）。绑定后替代本地试唱，不会叠唱。','Use an isolated WAV matching this score, including leading silence. It replaces local singing.')),
      lane.locked&&div('mwerr',t('请先解锁此轨','Unlock this track first')),
      field(t('歌手','Singer'),{value:tmp.singer,readOnly:isLuoTrack(lane),maxLength:100,onChange:e=>patch({singer:e.target.value})}),field(t('偏移秒数（正值延后）','Offset seconds (+ delays)'),{type:'number',min:-1800,max:1800,step:.001,value:tmp.shift,onChange:e=>patch({shift:e.target.value})}),
      (lane.externalVocal||lane.pendingSinger)&&row(sub(bindingLabel(lane),lane.externalVocal&&' · '+lane.externalVocal.path),(lane.externalVocal||!isLuoTrack(lane))&&btn(isLuoTrack(lane)?t('解除干声 · 保留洛天依轨','Unlink WAV, keep Luo track'):t('解除并恢复本地试唱','Unlink and restore local voice'),async()=>{await request('unbindVocal',{track:lane.id});close()},false,lane.locked)),
      h('details',{open:!lane.notes.length||undefined},h('summary',null,needScore?t('先选择洛天依的单声部 SVIP3','Choose the Luo vocal SVIP3 first'):t('导入或更新 X Studio 乐谱','Import or replace X Studio score')),
        sub(t('选谱后再绑定 WAV，会整轨替换音符与调声，旧稿保留在历史。仅支持相同速度图、单声部。','Binding with a score replaces all notes and tuning. Previous version retained. Single voice and identical tempo map required.')),
        h('input',{type:'file',disabled:linkInvalid,accept:'.svip3',onChange:e=>{readFile(e.target.files[0],true);e.target.value=''}})),
      tmp.scorePath&&row(sub(t('将替换歌声谱：','Replace score: '),tmp.scoreName),btn(t('仅导入谱面，待回录','Import score without WAV'),async()=>{setBusy('…');try{await request('importVocalScore',{track:lane.id,scorePath:tmp.scorePath});close()}finally{setBusy('')}},false,lane.locked),btn(t('移除选谱','Remove score'),()=>patch({scorePath:''})))):
    destination?sub(t('音频将放到选中的空轨，不会新建工程。','Import into the selected empty track without starting a new project.')):
    div('mwcol',sub('MIDI · SVIP3 · EAMUSIC · JSON · WAV · FLAC · MP3 · OGG · M4A'),sub(t('X Studio：先导入 SVIP3，再从本窗口选择「绑定干声」。','X Studio: import the SVIP3 first, then choose Bind vocal here.')),p&&ck(t('追加到当前工程（沿用当前速度）','Append using current tempo'),'append')),
    h('input',{type:'file',ref:file,hidden:true,accept:lane?'.wav':destination?'.wav,.flac,.mp3,.ogg,.m4a':'.mid,.midi,.svip3,.eamusic,.json,.wav,.flac,.mp3,.ogg,.m4a',onChange:e=>{readFile(e.target.files[0]);e.target.value=''}}),
    h('div',{onDragOver:e=>e.preventDefault(),onDrop:e=>{e.preventDefault();if(!busy&&!linkInvalid)readFile(e.dataTransfer.files[0],!!needScore)}},btn(busy||(lane?t('选择并绑定 WAV 干声','Choose and bind WAV'):t('选择文件，或拖到这里','Choose or drop a file here')),()=>file.current.click(),true,!!busy||linkInvalid||!!needScore)),sub(t('源文件不会被覆盖。SVIP3 请在 X Studio 核对。','Sources stay intact. Check SVIP3 in X Studio.')))
  const backing=audios.filter(musicBackingCandidate).sort((a,b)=>Number(b.scope==='backing'&&b.revision===p.revision)-Number(a.scope==='backing'&&a.revision===p.revision))
  const isAudio=['wav','mp3','flac'].includes(settings.format)
  const exporter=p&&div('mwcol',div('mwgrid',select(t('格式','Format'),settings.format,['wav','mp3','flac','eamusic','mid','svip3','musicxml','txt','lrc','json'],format=>patch({format})),isAudio&&h(React.Fragment,null,voice,select(t('混音','Mix'),settings.mode,[['mix',t('全部','All')],['instrumental',t('伴奏','Backing')],['vocal',t('仅人声','Vocals only')]],mode=>patch({mode})),select('Hz',settings.sampleRate,[44100,48000],sampleRate=>patch({sampleRate})),settings.format!=='mp3'&&select('bit',settings.bitDepth,[16,24],bitDepth=>patch({bitDepth})),ck(t('另存分轨','Also export stems'),'stems'),editSelection.range&&ck(t('仅选区','Selection only'),'useRange')),settings.format==='svip3'&&select(t('伴奏','Backing'),tmp.backingPath||'',[['',t('自动关联工程伴奏','Auto-link project backing')],['none',t('不关联','None')],...backing.map(x=>[x.path,describe(x)])],backingPath=>patch({backingPath}))),
    row(btn(t('开始导出','Export'),async()=>{
      const backingPath=settings.format==='svip3'?(tmp.backingPath==='none'?'':tmp.backingPath||undefined):undefined
      if(backingPath&&!backing.some(x=>x.path===backingPath))throw Error(t('伴奏版本已过期，请重新选择','Backing expired. Select again.'))
      await request('export',{...settings,range:isAudio&&tmp.useRange?editSelection.range:undefined,backingPath});close()
    },true,working),btn(t('记为预设','Save preset'),async()=>{await request('preset',settings);patch({saved:true})}),tmp.saved&&sub(t('预设已保存','Preset saved'))),
    sub(t('每次输出到作品下的独立版本目录。','Each export gets a separate directory.')))
  const versions=p&&div('mwcol',btn(t('创建快照','Snapshot'),()=>request('snapshot')), ...s.versions.map(x=>row(sub(`v${x.revision} · ${x.label}`),x.revision!==p.revision&&btn(confirm===x.revision?t('确认恢复为新版本','Confirm new revision'):t('恢复','Restore'),async()=>{if(confirm!==x.revision)return ask(x.revision);await request('restore',{from:x.revision});ask(0)}))))
  function outputsList(){return div('mwshelf',...[mix,...outputs.filter(x=>x!==mix)].filter(Boolean).map(x=>h('details',{key:x.path},h('summary',null,`${x.format} · ${describe(x)}`),...x.files.map(f=>h('div',{key:f,style:{userSelect:'text'}},f)),...(x.warnings||[]).map(v=>div('mwsub',String(v?.notice||v?.engine||v))),...(x.notices||[]).map(v=>div('mwsub',String(v?.notice||v?.engine||v))))))}
  const ab=audios.length>1&&div('mwcol',select(t('版本','Version'),preview.path,audios.map(x=>[x.path,describe(x)]),chooseSource),row(btn(t('设为 A','Set A'),()=>pickA(preview.path),!!aPath),btn(t('生成等响 A/B','Create matched A/B'),async()=>{await request('compare',{path:aPath,pathB:preview.path});close()},false,!aPath||aPath===preview.path||working)))
  function rigPanel(tk){
    const rig=tk.rig||{},off=['',t('关闭','Off')],custom=typeof rig.cabinet==='object'&&rig.cabinet;
    function set(k,v){edit(t('音箱处理链','Amp rig'),q=>{
      const x=q.tracks.find(a=>a.id===tk.id);if(x.locked)return;
      const r={...x.rig};if(v==null||v==='')delete r[k];else r[k]=v;
      if(Object.keys(r).length)x.rig=r;else delete x.rig;
    })}
    const number=(label,k,min,max,step)=>field(label,{key:tk.id+k+rig[k],type:'number',min,max,step,defaultValue:rig[k]??0,onBlur:e=>{const x=e.target;if(!x.checkValidity()||x.value===''){x.value=rig[k]??0;return}if(+x.value!==(rig[k]??0))set(k,+x.value)}});
    const active=[rig.gate&&t('门限','Gate'),rig.pre&&t('前均衡','Pre EQ'),rig.amp,custom?'WAV IR':rig.cabinet,rig.post&&t('后均衡','Post EQ')].filter(Boolean)
    return h('details',null,h('summary',null,[t('吉他处理链','Guitar rig'),...active].join(' · ')),div('mwcol',
      select(t('音箱模拟','Amp'),rig.amp??'',[off,'clean','crunch','high-gain'],v=>set('amp',v)),
      custom?row(sub(t('自用箱体 IR · ','Custom IR · '),custom.path),btn(t('关闭箱体','Remove cabinet'),()=>set('cabinet',null))):select(t('箱体模拟','Cabinet'),rig.cabinet??'',[off,'1x12','4x12'],v=>set('cabinet',v)),
      number(t('过载 0–1','Drive 0–1'),'drive',0,1,.01),number(t('输出 dB','Output dB'),'outputDb',-60,12,.1),
      sub(t('门限、前后均衡及自用 WAV 脉冲响应可在对话中指定。','Set gate, pre/post EQ and custom WAV IR in chat.'))))
  }
  const meterSource=live.playing&&!fileMode?live.meterSource:null
  function mixer(tk){const update=(key,value)=>edit(tk.name+' · '+key,q=>{q.tracks.find(i=>i.id===tk.id)[key]=value});const locked=tk.locked
    const details=h(React.Fragment,null,
    tk.kind==='vocal'&&(tk.pendingSinger||tk.externalVocal)?btn(bindingLabel(tk),()=>{linkOptions(tk);setTab('import')},false,locked):!locked&&tk.kind==='vocal'?select(t('本地声库','Local voice'),tk.voice,[['qixuan-2.7.0','绮萱'],['beike-0.6.0','贝壳']],v=>update('voice',v)):!locked&&tk.kind!=='audio'?h(TrackSources,{tk,c,assign:flow.run,version:s.configRevision}):sub(`${tk.notes.length} ${t('音符','notes')} · ${tk.clips.length} ${t('片段','clips')}`),
    tk.kind==='vocal'&&!tk.pendingSinger&&!tk.externalVocal&&!isLuoTrack(tk)&&h(MusicChannelVoiceWarnings,{tk,t}),
    !locked&&tk.kind==='audio'&&!tk.clips.length&&btn(t('导入录音到此轨','Import audio here'),()=>{linkOptions(null,tk.id);setTab('import')}),
    !locked&&tk.kind==='vocal'&&!tk.pendingSinger&&!tk.externalVocal&&select(t('角色声线','Character'),tk.role||'natural',[['natural',t('自然','Natural')],['bright',t('明亮','Bright')],['warm',t('温暖','Warm')]],v=>update('role',v)),
    !locked&&(tk.kind==='guitar'||tk.rig)&&rigPanel(tk),
    !locked&&tk.kind!=='audio'&&(s.guideOnly||!isLuoTrack(tk))&&h('details',null,h('summary',null,t('移调与演奏','Transpose & expression')),div('mwcol',
      ...(['drums'].includes(tk.kind)?[]:[['transpose',t('移调（半音）','Semitones'),24],['tuningCents',t('微调（音分）','Cents'),100]]).map(([key,label,max])=>field(label,{key:tk.id+key+tk[key],type:'number',min:-max,max,step:key==='transpose'?1:0.1,defaultValue:tk[key]||0,onBlur:e=>{if(!e.target.checkValidity()){e.target.value=tk[key]||0;return}if(+e.target.value!==(tk[key]||0))update(key,+e.target.value)}})),
      select(t('触键','Attack'),tk.performance?.attack||'normal',[['normal',t('正常','Normal')],['soft',t('轻柔','Soft')],['firm',t('坚实','Firm')]],attack=>update('performance',{...tk.performance,attack})),
      select(t('力度变化','Dynamics'),tk.performance?.dynamics||'natural',[['natural',t('自然','Natural')],['even',t('均匀','Even')],['wide',t('宽广','Wide')]],dynamics=>update('performance',{...tk.performance,dynamics})),
      sub(t('只影响渲染，不改原谱。触键与动态映射到力度；微调需音源支持。','Render only. Expression maps to velocity; tuning requires a compatible source.')))))
    return h(MusicMixerStrip,{key:tk.id,tk,numbered:numbered(tk),update,details,t,onTrackMenu,meterSource})
  }
  const mixerBank=()=>h(React.Fragment,null,
    sub(fileMode?t('固定录音不显示分轨电平。切回「跟随编辑」可监听推子、静音和独奏。','Fixed recordings have no track meters. Choose Live to hear fader, mute and solo changes.'):t('L / R · 柱条为平均电平（RMS），横线为峰值，红灯表示达到 0 dBFS。','L / R · RMS bars, peak hold lines. Red indicator at 0 dBFS.')),
    h('div',{className:'mwMixerGrid',tabIndex:0,role:'region','aria-label':t('混音通道 · 可横向滚动','Mixer channels · scroll horizontally')},...p.tracks.map(mixer),
    h(MusicMixerStrip,{key:'master:'+p.id,tk:{kind:'master',gain:p.master,pan:0,color:'var(--brand)'},numbered:t('总线','Master'),t,meterSource,
      update:(_,value)=>edit(t('调整总线增益','Master gain'),q=>{q.master=value})})))
  const measured=job?.levels&&audios.find(x=>x.path===(job.result?.path??job.path))
  const partial=!working&&job&&['partial','failed','conflict'].includes(job.status)&&div('mwerr',
    [job.label||job.status,job.files?.length?t(`已写 ${job.files.length} 个文件`,`Saved ${job.files.length} files`):'',
      ...(job.errors||[]).slice(0,6).map(e=>[e.name||e.format,e.message||e.error].filter(Boolean).join(': ')),...job.skipped||[]].filter(Boolean).join(' · '))
  const measurement=measured&&h(musicStudioBoundary(),{key:measured.path,sid,measuredPath:measured.path},
    h(MusicMeasurements,{job,measured,preview,describe,chooseSource}))
  const notices=preview?.notices?.map(v=>v.notice).filter(Boolean)||[]
  const sources=[...new Set(notices.flatMap(v=>v.match(/双簧管代，非唢呐实录|竖笛代，非箫实录|旋律导音，不是歌声合成/g)||[]))]
  const add=tab==='add'&&p&&h(MusicAddTrack,{c,t,disabled:!!s.conflict||!!busy,create:async spec=>{
    setBusy('…')
    try{
      const result=await request('edit',{ops:[{op:'addTrack',...spec}],id:p.id,label:t('添加轨道 · ','Add track · ')+spec.name})
      const id=result.tracks?.at(-1)?.id
      if(id&&c.snapshot()?.project?.id===p.id)c.set({selection:{track:id,ids:[],range:null}})
      close()
    }finally{setBusy('')}
  }})
  const writeFiles=div('mwcol',sub(t('选择本次写出的工程、乐谱或歌词。音频请用导出。','Choose project, scores or lyrics. For audio use Export.')),
    div('mwformats',...['eamusic','mid','svip3','musicxml','json','lrc','txt'].map(f=>h('label',{key:f},h('input',{type:'checkbox',checked:batch.includes(f),onChange:e=>setBatch(e.target.checked?[...batch,f]:batch.filter(x=>x!==f))}),f.toUpperCase()))),
    btn(t('确认写出','Write selected')+` (${batch.length})`,finish,true,!batch.length||!!busy||s.conflict))
  const {selected,range:region}=editSelection
  const renderPanel=div('mwcol',voice,select(t('渲染范围','Render scope'),scope,[['mix',t('工程混音（遵循 M/S）','Mix (respect M/S)')],['track',t('当前轨','Current track')],...(region?[['range',t('选区混音','Selection mix')],['soloRange',t('当前轨选区','Track selection')]]:[])],setScope),
    selected&&sub(t('当前轨：','Current track: '),selected.name,region?' · '+region.join('–')+' tick':''),
    full&&h('label',{className:'mwrow'},h('input',{type:'checkbox',checked:auto,onChange:e=>setAuto(e.target.checked)}),t('编辑保存后自动渲染混音','Render automatically after edits')),
    sub(t('文件渲染不改变编辑试听。洛天依需绑定与当前谱面一致的干声，否则请用导音。','File rendering is separate from editor playback. Luo requires a matching take or guide tones.')),
    btn(t('开始渲染','Render'),async()=>{
      const range=['range','soloRange'].includes(scope)?region:undefined,tracks=['track','soloRange'].includes(scope)?[selected.id]:undefined
      await request('render',{format:'wav',mode:'mix',vocalMode,stems:false,analysis:true,range,tracks});close()
    },true,working||!!s.conflict||(['track','soloRange'].includes(scope)&&!selected)))
  const titles={project:t('工程','Projects'),import:t('导入','Import'),cover:t('翻唱与音乐感知','Cover & analysis'),band:t('乐器扒谱','Transcribe instruments'),versions:t('历史版本','Versions'),listen:t('试听与文件','Audio & files'),add:t('添加轨道','Add track'),tracks:t('混音台','Mixer'),export:t('导出','Export'),finish:t('写出文件','Write files'),render:t('渲染','Render')}
  const cover=tab==='cover'&&h(MusicCover,{c,s,p,t,busy,setBusy,working,draft:coverDraft,update:updateCover,close})
  const band=tab==='band'&&(p?h(MusicBand,{key:p.id,c,s,p,t,busy,setBusy,working,close}):div('mwcol',sub(t('先打开或创建工程，再选择伴奏或音频。转谱只生成候选，导入时追加新轨。','Open or create a project first. Transcription produces candidates, not automatic edits.')),actTab('project',t('打开或新建工程','Open or create a project'))))
  const tabBody={project:library,import:importer,cover,band,export:exporter,versions,finish:writeFiles,add,render:renderPanel,listen:tab==='listen'&&div('mwcol',ab,outputsList(),measurement),tracks:tab==='tracks'&&p&&div('mwcol',mixerBank())}[tab]
  const modal=tabBody&&h(MusicWindow,{key:tab,page:tab,title:titles[tab],close,busy,footer:(s.error||live.error||playing||pending||working||tab==='tracks'||tab==='listen')&&div('mwcol',s.error&&div('mwerr',s.error),live.error&&div('mwerr',live.error),live.preparing&&sub(t('准备试听 · ','Preparing · '),live.preparing),working&&progress,(playing||pending||tab==='tracks'||tab==='listen')&&controls)},tabBody)
  const actions=row(...(p?['project','import','cover','band','add','tracks','versions','listen','export','finish']:['project','import','cover','band']).map(k=>React.cloneElement(actTab(k,k==='cover'?t('翻唱','Cover'):titles[k]),{key:k})))
  const projectNumber=(key,label,min,max)=>field(label,{key:p.id+key+p[key],type:'number',min,max,readOnly:fixedTiming&&key!=='bars',title:fixedTiming&&key!=='bars'?t('洛天依时间轴只读，请在 X Studio 修改或开启导音。','Luo timeline is read-only. Use X Studio or enable guide tones.'):label,defaultValue:p[key],onKeyDown:e=>{if(e.key==='Enter')e.target.blur()},onBlur:e=>{const n=Number(e.target.value);if(!Number.isInteger(n)||n<min||n>max){e.target.value=p[key];return}if(n!==p[key])edit(label,q=>{q[key]=n})}})
  const saved=s.saving?t('保存中…','Saving…'):s.dirty?t('保存 *','Save *'):t('已保存','Saved')
  const keydown=e=>{
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing||e.repeat||e.target.closest?.('dialog,input,textarea,select,[contenteditable=true]'))return
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();c.stop()}
    if(e.code==='Space'&&!e.target.closest?.('button,summary,[role=separator]')&&p){e.preventDefault();e.stopPropagation();go()}
  }
  const bar=(...v)=>div(full?'mwbar':'mwrow',...v)
  const top=h(React.Fragment,null,
    bar(full&&home&&btn(t('‹ 工作室','‹ Studio'),home),sessionPicker,h('strong',{className:'mwtitle mwfill mwline',title:p?.title},p?.title||t('音乐工作室','Music studio')),
      p&&sub('v'+p.revision),p&&!chat&&btn(saved,()=>c.flush(),s.dirty,!!s.conflict),full&&btn(t('返回对话','Chat'),back),!chat&&!full&&btn(t('展开','Studio'),openFull)),
    !chat&&bar(actions,s.parentId&&btn(t('回主工程','Main project'),()=>request('open',{id:s.parentId})),p&&full&&h(React.Fragment,null,div('mwfill'),projectNumber('bpm','BPM',30,300),projectNumber('beats',t('拍','Beats'),1,12),projectNumber('bars',t('小节','Bars'),1,2048))),
    p&&bar(controls,!chat&&actTab('render',auto?t('渲染 · 自动','Render · Auto'):titles.render)),
    retakes.length>0&&h('div',{className:'mwstate mwrow',role:'status'},
      h('span',{className:'mwfill'},t('洛天依仅交付 SVIP3 工程。若要混音，请从 X Studio 用最新歌谱从零点导出各轨 WAV 干声，再逐轨关联。','Luo Tianyi delivery is an SVIP3 score. To mix vocals, export dry WAVs from zero with the latest score in X Studio and bind each part.')),
      retakes.length===1?btn(`${t('关联','Bind')} · ${numbered(retakes[0])}`,()=>{linkOptions(retakes[0]);setTab('import')},false,!!busy):
      h('select',{className:'mwfield',value:'','aria-label':t('选择要关联的洛天依轨','Select Luo part to bind'),disabled:!!busy,onChange:e=>{const v=retakes.find(x=>x.id===e.target.value);if(v){linkOptions(v);setTab('import')}}},
        h('option',{value:'',disabled:true},t(`选择关联轨道（${retakes.length}）`,`Bind part (${retakes.length})`)),
        ...retakes.map(v=>h('option',{key:v.id,value:v.id},numbered(v)+' · '+bindingLabel(v))))),
    (live.error||s.error||conflict||partial||working||visibleJob?.error||trialJob||visibleJob?.delivery?.blockers?.length)&&div('mwstate',
      live.error&&div('mwerr',live.error),s.error&&div('mwerr',s.error),conflict,progress,partial),
    (job?.result?.revealWarning||job?.revealWarning)&&div('mwerr',job.result?.revealWarning||job.revealWarning,h('div',{style:{userSelect:'text'}},job.result?.path||job.path)))
  const status=p&&div('mwstate',row(fileMode?outputInfo:sub(live.preparing?t('准备试听 · ','Preparing · ')+live.preparing:s.guideOnly?t('乐器使用导出音源 · 人声为导音','Export instruments · vocal guide'):t('乐器使用导出音源 · 首次播放需准备分轨','Export instruments · preparing stems on first play')),
      !fileMode&&vocals.filter(v=>v.externalVocal||v.pendingSinger).map(v=>h('button',{key:v.id,type:'button',className:'mwbt',onClick:()=>{linkOptions(v);setTab('import')}},numbered(v)+' · '+bindingLabel(v))),
      fileMode&&sub(sources.join(' · ')),!fileMode&&preview&&sub(t('可选录音：','Available: '),describe(preview)),
      job?.status==='done'&&job.action==='transcribeBand'&&job.revision===p.revision&&job.result?.analysisId&&btn(musicBandCompletion(job.result,t),()=>setTab('band')),
      job?.status==='done'&&job.result?.action==='render'&&audios.some(a=>a.path===job.result.path)&&(!fileMode||preview.path!==job.result.path)&&btn(t('选用本次渲染','Select last render'),()=>chooseSource(job.result.path)),
      outputs[0]?.action==='finish'&&sub(t('已写出','Files')+' '+outputs[0].files.length),job?.status==='done'&&job.result?.action==='export'&&sub(t('已导出','Exported')+' '+job.result.format)),
    measurement,notices.length>0&&h('details',null,h('summary',null,t('音源与署名','Sources & credits')),div('mwshelf',...notices.map(v=>div('mwsub',v)))))
  return h('div',{className:'mw '+(full?'page desk':chat?'card':'page'),onKeyDown:keydown,tabIndex:full?0:undefined},
    h('style',null,mwCSS+musicDialogCSS+musicTrackMenuCSS+(full?musicDeskCSS:'')),
    full?top:div(chat?'mwcol':'mwbox mwcol',top,status),
    !p&&div('mwbox mwcol',sub(t('选择「工程」新建或打开作品，或使用「导入」。','Choose Projects to create or open a score, or use Import.'))),
    full&&p&&div('mwstage',div('mwcanvas',h(MusicEditor,{key:p.id,sid,p,edit,guideOnly:s.guideOnly===true,isLuoTrack,sfzEngine:s.sfzEngine,onTrackMenu,selection:sel,setSelection:selection=>c.set({selection}),send,t,
      locateNotes:s.locateNotes,onLocated:token=>{if(c.snapshot()?.locateNotes?.token===token)c.set({locateNotes:null})},
      transportToggle:go,loadVocalInfo,playheadTick:head,onSeekTick:seekTick,auditionNote:fileMode?undefined:live.auditionNote}))),
    full&&status,p&&!chat&&!full&&mixerBank(),modal,
    trackMenu&&p&&h(MusicTrackMenu,{key:trackMenu.token,point:trackMenu,p,guideOnly:s.guideOnly,c,t,assign:flow.run,close:()=>showTrackMenu(null)}),
    flow.state&&h(MusicAssignment,{key:flow.state.busy?'busy':flow.state.error?'error':flow.state.r?.requires,flow,p,c,send,locate}))
}
