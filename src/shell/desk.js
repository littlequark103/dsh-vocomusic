const musicDialogCSS=`
.mw .mwModal{width:min(610px,94vw);max-width:94vw;max-height:86vh;overflow:auto;padding:0;border:1px solid var(--b);border-radius:14px;color:var(--fg);background:var(--bg);box-shadow:0 14px 60px color-mix(in srgb,var(--fg) 18%,transparent);font-size:13px;overscroll-behavior:contain}
.mw .mwModal::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 25%,transparent);backdrop-filter:blur(3px)}
.mw .mwModal>header{display:flex;align-items:center;gap:10px;padding:12px 16px;position:sticky;top:0;z-index:4;background:var(--bg);border-bottom:1px solid var(--b)}
.mw .mwModal>header strong{font-size:15px;flex:1}.mw .mwModal .mwBody{padding:18px}.mw .mwModal .mwcol{gap:13px}
.mw .mwModal .mwshelf{max-height:44vh}.mw .mwModal .mwfield{min-height:32px}.mw .mwModal .mwbt{min-height:32px;padding:5px 10px}
.mw .mwModal summary{cursor:pointer;padding:5px}.mw .mwModal .mwformats{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px}
.mw .mwModal input[type=checkbox]{accent-color:var(--brand)}.mw .mwModal .mwformats label{padding:9px;border-radius:8px;border:1px solid var(--b);display:flex;gap:7px}
.mw .mwModal .mwformats label:has(:checked){background:color-mix(in srgb,var(--brand) 10%,var(--bg));border-color:var(--brand)}
.mw .mwModal[data-page=tracks]{width:min(1100px,94vw);resize:both;min-width:min(310px,90vw);min-height:260px}
.mw .mwModal[data-page=tracks] .mwBody{padding:10px}
.mw .mwMixerGrid{display:flex;flex-flow:row nowrap;align-items:flex-start;flex:none;min-width:0;width:100%;max-width:100%;gap:6px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:thin;scrollbar-color:var(--sub) transparent;padding:1px 1px 9px;scroll-padding-inline:4px}
.mw.page>.mwMixerGrid{padding:10px}
.mw .mwMixStrip{flex:none;width:124px;min-width:0;border:1px solid var(--b);border-top:4px solid var(--track);border-radius:9px;background:var(--dsw-alias-bg-base);padding:0 8px;font-size:12px;line-height:1.3;font-variant-numeric:tabular-nums}
.mw .mwMixStrip:has(>.mwMixDetails[open]){width:min(248px,100%);min-width:124px}
.mw .mwMixStrip[data-master]{margin-left:auto;background:var(--bg);box-shadow:-3px 0 0 var(--b)}
.mw .mwMixStrip[data-master] .mwMixName{justify-content:center;cursor:default}.mw .mwMixMasterLabel{height:28px;display:grid;place-items:center;color:var(--brand);background:color-mix(in srgb,var(--brand) 9%,transparent);border-radius:5px}
@container desk (min-width:620px){.mw.desk .mwModal .mwMixStrip[data-master]{position:sticky;right:0;z-index:1}}
.mw .mwMixStrip:focus-within{border-inline-color:var(--track);border-bottom-color:var(--track)}
.mw .mwMixStrip :is(button,input,select,summary):focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.mw .mwMixName{display:flex;align-items:center;gap:5px;width:100%;height:30px;color:var(--fg);font:inherit;font-weight:650;text-align:left;border:0;background:none;padding:0;cursor:context-menu}
.mw .mwMixIndex{flex:none;padding:2px 4px;border-radius:4px;background:color-mix(in srgb,var(--track) 30%,transparent);font:600 11px ui-monospace,Consolas,monospace}
.mw .mwMixState{height:19px;text-align:center;color:var(--sub);font-size:11px}
.mw .mwMixStrip[data-muted=true] .mwMixState{color:var(--dsw-alias-state-error-primary)}
.mw .mwMixSwitches{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
.mw .mwMixerGrid .mwMixSwitches .mwbt{display:grid;place-items:center;height:28px;min-height:28px;padding:0;font-size:12px;border-radius:5px}
.mw .mwMixPan{width:min(100%,136px);margin:8px auto 6px;color:var(--sub);font-size:11px}
.mw .mwMixPan>div{display:flex;justify-content:space-between}.mw .mwMixPan span{color:var(--fg)}
.mw .mwMixPan input[type=range]{display:block;cursor:ew-resize;width:100%;height:20px;margin:0}
.mw .mwMixFader{position:relative;width:96px;height:clamp(166px,26vh,266px);margin:0 auto;user-select:none}
.mw .mwMixMeters{position:absolute;inset:8px 0 8px auto;width:14px;display:flex;gap:2px;cursor:help;--green:var(--dsw-alias-state-success-primary);--amber:var(--dsw-alias-state-warn-primary);--red:var(--dsw-alias-state-error-primary)}
.mw .mwMixMeter{position:relative;flex:1;overflow:hidden;border-radius:2px;background:color-mix(in srgb,var(--fg) 10%,var(--bg));box-shadow:inset 0 0 0 1px var(--b)}
.mw .mwMixMeter:before{content:'';position:absolute;inset:0;background:linear-gradient(to top,var(--green) 0% 58.33%,var(--amber) 70%,var(--red) 80.56% 100%);clip-path:inset(var(--cut,100%) 0 0 0)}
.mw .mwMixMeter:after{content:'';position:absolute;left:0;right:0;bottom:var(--peak,-4px);height:2px;background:var(--mark,var(--fg))}
.mw .mwMixMeters[data-over=true]{box-shadow:0 -3px 0 var(--red)}
.mw .mwMixScale{position:absolute;inset:8px 0;pointer-events:none}
.mw .mwMixScale:before{content:'';position:absolute;inset:-2px auto -2px 56px;width:5px;border-radius:4px;background:color-mix(in srgb,var(--fg) 32%,var(--bg));box-shadow:inset 0 1px 3px #0004}
.mw .mwMixScale span{position:absolute;left:0;display:flex;align-items:center;justify-content:flex-end;gap:5px;width:37px;transform:translateY(50%);font:10px/1 ui-monospace,Consolas,monospace;color:var(--sub)}
.mw .mwMixScale span:after{content:'';width:7px;height:1px;background:currentColor;opacity:.62}
.mw .mwMixScale [data-db='0']{font-weight:800;color:var(--fg)}.mw .mwMixScale [data-db='0']:after{width:14px;height:2px;opacity:1}
.mw .mwMixKnob{position:absolute;left:43px;width:31px;height:16px;transform:translateY(50%);background:linear-gradient(#48505b,#242931 48%,#161a21 52%,#444d57);border:1px solid #141b23;border-radius:4px;box-shadow:0 1px 3px #0005,inset 0 1px #ffffff44}
.mw .mwMixKnob:after{content:'';position:absolute;inset:6px 1px;border-radius:2px;background:var(--track)}
.mw .mwMixFader input[type=range]{position:absolute;inset:0 auto 0 37px;writing-mode:vertical-lr;direction:rtl;appearance:none;opacity:0;cursor:ns-resize;margin:0;padding:0;border:none;width:42px;min-width:0;height:100%;touch-action:none}
.mw .mwMixFader input::-webkit-slider-thumb{appearance:none;width:31px;height:16px}
.mw .mwMixFader input::-moz-range-thumb{width:31px;height:16px;border:none}
.mw .mwMixFader:focus-within .mwMixKnob{outline:2px solid var(--brand);outline-offset:2px}
.mw .mwMixReadout{display:flex;justify-content:center;align-items:center;gap:5px;margin:8px auto;color:var(--sub);font-size:11px}
.mw .mwMixReadout input{width:64px;min-width:0;text-align:right;padding:4px 2px;color:var(--fg);font:600 12px ui-monospace,Consolas,monospace;border:1px solid var(--b);border-radius:5px;background:var(--bg)}
.mw .mwMixDetails{border-top:1px solid var(--b);padding-block:3px;font-size:12px}
.mw .mwMixDetails>summary{cursor:pointer;text-align:center;padding:5px 0;color:var(--sub)}
.mw .mwMixDetails[open]>summary{color:var(--fg);font-weight:600}
.mw .mwMixerGrid .mwMixDetails .mwcol{gap:7px;min-width:0}.mw .mwMixDetails>.mwcol{padding-block:6px}
.mw .mwMixerGrid .mwMixDetails .mwbt{padding:4px 7px;white-space:normal}
.mw .mwMixDetails :is(.mwfield,select,.mwbt){min-width:0;max-width:100%}
@media(max-height:620px){.mw .mwMixFader{height:134px}.mw .mwMixScale :is([data-db='6'],[data-db='-6']){display:none}.mw .mwMixReadout{margin:4px auto}.mw .mwMixPan{margin:4px auto}}
@media(max-width:560px){.mw .mwMixerGrid{gap:4px}.mw .mwMixStrip{width:114px;padding-inline:6px}.mw .mwModal[data-page=tracks] .mwBody{padding:6px}}
@media(forced-colors:active){.mw .mwMixFader input[type=range]{opacity:1;appearance:auto}.mw .mwMixKnob,.mw .mwMixScale:before{display:none}}
.mw [data-mix-switch]{font-weight:750;min-width:28px;font-family:ui-monospace,monospace}
.mw [data-mix-switch=mute]{--signal:var(--dsw-alias-state-error-primary)}.mw [data-mix-switch=solo]{--signal:var(--brand)}.mw [data-mix-switch=locked]{--signal:var(--fg)}
.mw .mwbt[data-mix-switch][aria-pressed=true],.mw.desk .mwbt[data-mix-switch][aria-pressed=true]{background:var(--signal);color:var(--dsw-alias-bg-base);border-color:var(--signal);text-decoration:underline;text-underline-offset:3px;box-shadow:0 0 0 2px color-mix(in srgb,var(--signal) 30%,transparent)}
.mw .mwstrip{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.mw .mwstrip .mwbt{line-height:1.3;min-height:30px}.mw .mwstrip input[type=range]{flex:1 1 90px;min-width:60px}
.mw .mwstrip .mwstop{font-weight:700;border-color:var(--sub)}.mw .mwstrip .mwstop[data-sounding=true]{color:var(--dsw-alias-state-error-primary);border-color:currentColor}
.mw .mwstrip .mwtransportTitle{min-width:0;max-width:200px}.mw .mwstrip .mwclock{font-variant-numeric:tabular-nums}
.mw .mwModal .mwstatus{border-top:1px solid var(--b);padding:9px 16px;position:sticky;bottom:0;background:var(--bg)}
`
function MusicWindow({page,title,close,busy,children,footer}){
  const ref=React.useRef(null)
  React.useLayoutEffect(()=>{
    const node=ref.current,origin=node.ownerDocument.activeElement
    node.showModal()
    if(page==='track-rename')node.querySelector('input')?.focus({preventScroll:true})
    return ()=>{node.close();if(origin?.isConnected)origin.focus?.({preventScroll:true})}
  },[])
  return h('dialog',{ref,className:'mwModal','data-page':page,'aria-label':title,
    onCancel:e=>{e.preventDefault();if(!busy)close()},onKeyDown:e=>e.stopPropagation(),
    onClick:e=>{if(!busy&&e.target===ref.current){const box=ref.current.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)close()}}},
    h('header',null,h('strong',null,title),busy&&h('span',{role:'status'},busy),h('button',{type:'button',className:'mwbt',disabled:!!busy,onClick:close,'aria-label':t('关闭窗口','Close dialog')},'×')),
    h('div',{className:'mwBody'},children),footer&&h('div',{className:'mwstatus'},footer))
}

// Transport selection is independent of the most recent export. A new render
// should never seize the playhead from a playing or explicitly selected take.
export function musicBackingCandidate(x){
  return !x.autoPreview&&x.ready!==false&&x.action!=='compare'&&!x.trackNames?.length&&['backing','full'].includes(x.scope)
}
export function musicRenderSelection(p,sel){
  const selected=p?.tracks.find(t=>t.id===sel.track)
  if(!selected)return {}
  if(sel.range||!sel.ids?.length)return {selected,range:sel.range}
  const ids=new Set(sel.ids);let start=Infinity,end=0
  for(const n of selected.notes)if(ids.has(n.id)){start=Math.min(start,n.start);end=Math.max(end,n.start+n.duration)}
  return {selected,range:end>start?[start,end]:null}
}
export function musicPlaybackState(s,live,files,revision,full){
  const owned=files.find(x=>x.path===s.source),choice=files.find(x=>x.path===s.cueFile)
  const preview=((s.playing||s.buffering)&&owned)||choice||studioPreview(files,s.source,revision,false)
  const file=!!(preview&&!live.playing&&(s.playing||s.buffering||s.transportMode==='file'||(!full&&!live.enabled&&s.transportMode!=='live')))
  const loaded=file&&preview.path===s.source
  const duration=file?((loaded&&s.duration)||preview.duration||0):live.duration
  const position=file?(loaded?s.time||0:s.cueSeconds||0):live.position
  return {file,loaded,preview,duration,position:Math.max(0,Math.min(duration,position)),playing:!!(live.playing||s.playing),pending:!!(s.buffering||s.pendingPlay||live.waiting)}
}

const musicDeskCSS=`
.mw.desk{container:desk / inline-size;background:var(--dsw-alias-bg-base);font-size:12px;scrollbar-width:thin}
.mw.desk .mwbt,.mw.desk .mwfield{padding:3px 7px;border-radius:6px;min-height:27px;font-size:12px}
.mw.desk .mwbt{white-space:nowrap;background:var(--bg);font-weight:500}
.mw.desk .mwbt.active,.mw.desk .mwbt:hover{background:color-mix(in srgb,var(--brand) 12%,var(--bg));color:var(--brand)}
.mw.desk .mwbt:focus-visible,.mw.desk summary:focus-visible,.mwGrip:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.mw.desk .mwfield[type=number]{width:56px;flex:none;padding-right:1px}
.mw.desk .mwrow{gap:5px}.mw.desk .mwsub{font-size:11px}
.mw.desk .mwbar{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--b);padding:5px 9px;background:var(--bg)}
.mw.desk .mwbar strong{font-size:14px;flex:1 1 90px}.mw.desk .mwbar .mwrow{flex-wrap:nowrap;min-width:0}
.mw.desk .mwbar .mwrow:empty{display:none}.mw.desk .mwbar .mwfield{flex:0 1 auto;width:auto}
.mw.desk .mwbar .mwfield[type=number]{width:54px}.mw.desk .mwbar select{max-width:180px}
.mw.desk .mwsep{height:20px;border-left:1px solid var(--b);margin:0 3px}
.mw.desk .mwclock{display:inline-flex;gap:12px;align-items:center;background:var(--dsw-alias-bg-base);border:1px solid var(--b);padding:5px 11px;font:600 14px/1.25 ui-monospace,Consolas,monospace;color:var(--brand);border-radius:6px;white-space:nowrap}
.mw.desk .mwbar input[type=range]{flex:1 1 130px;min-width:64px;margin:0}.mw.desk .mwbar input[type=checkbox]{accent-color:var(--brand)}
.mw.desk .mwbar>.mwstrip{flex:1 1 440px;min-width:0}.mw.desk .mwbar>.mwrow{flex-wrap:wrap}.mw.desk .mwbar .mwstrip .mwtransportTitle{width:158px}
.mw.desk .mwstage{flex:1 0 410px;min-height:410px;display:flex;position:relative;min-width:0;overflow:hidden}
.mw.desk .mwstage .mwcanvas{flex:1;min-width:0;min-height:0;overflow:hidden}
.mw.desk details>summary{cursor:pointer}
.mw.desk .mwstate{flex:none;max-height:22vh;overflow:auto;background:var(--bg);border-top:1px solid var(--b);padding:4px 9px}.mw.desk .mwstate:empty{display:none}
.mw.desk .mwstate>.mwrow:empty{display:none}.mw.desk .mwstate .mwerr{padding:3px}.mw.desk .mwstate .mwrow{align-items:center}
.mw.desk .mwstate .mwrow .mwrow{flex:1 1 240px}.mw.desk .mwstate .mwrow .mwrow .mwrow{flex:initial}
.mw.desk .mwstate details{padding:4px}.mw.desk .mwstate summary{color:var(--sub);font-size:12px}
@container desk (max-width:760px){.mw.desk .mwbar{padding:4px 6px}.mw.desk .mwclock{font-size:12px;gap:6px}.mw.desk .mwbar strong{max-width:48%}}
`

export function monitorRevision(previous,id,revision,enabled){
  if(!enabled||!id)return null
  if(!previous||previous.id!==id||revision<previous.revision)return {id,revision,pending:false}
  return revision>previous.revision?{id,revision,pending:true}:previous
}
export function studioPreview(audios,picked,rev,playing){
  const selected=audios.find(x=>x.path===picked),fresh=audios.find(x=>x.revision===rev&&x.ready&&x.scope==='full')
  if(selected&&(playing||selected.revision===rev||!fresh))return selected
  return fresh||audios.find(x=>x.scope==='full'&&x.ready)||audios[0]
}
function useMonitorRender(c,p,s,on,blocked,vocalMode){
  const wanted=React.useRef(null)
  React.useEffect(()=>{
    const target=wanted.current=monitorRevision(wanted.current,p?.id,p?.revision,on)
    if(!target?.pending||blocked||s?.dirty||s?.saving||s?.conflict)return
    let cancelled=false,timer
    async function render(){
      if(cancelled||wanted.current!==target)return
      try{
        const r=await c.request({action:'render',autoPreview:true,id:target.id,revision:target.revision,format:'wav',mode:'mix',vocalMode,stems:false,analysis:true})
        if(r.status==='skipped'&&!cancelled){timer=setTimeout(render,2500);return}
        target.pending=false
      }catch(e){target.pending=false;if(!cancelled)c.error(e)}
    }
    if(s.job?.id===p.id&&s.job.revision===p.revision&&s.job.autoPreview){target.pending=false;return}
    timer=setTimeout(render,1800);return ()=>{cancelled=true;clearTimeout(timer)}
  },[c,p?.id,p?.revision,on,blocked,s?.dirty,s?.saving,s?.conflict,s?.job?.jobId,vocalMode])
}
