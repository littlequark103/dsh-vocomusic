// Per-session draft and transport. No DOM mutation or command-log payloads.
export function createMusicChannel(sid,musicCommand,t,channels=new Map(),makeAudio=()=>new Audio()){
  if(channels.has(sid))return channels.get(sid)
  const listeners=new Set();let audio,live,playingAllowed=false
  const stopped={playing:false,buffering:false,pendingPlay:false,source:'',time:0,duration:0,loop:false,cueSeconds:0}
  let state=null,timer,saveTimer,saving,loadSeq=0,saveSeq=0,mediaSeq=0,href,disposed=false,queuedPlay
  const set=patch=>{if(disposed)return;state={...(state??stopped),...patch};for(const fn of listeners)fn()}
  function updateTransport(player){
    // A play event may arrive after pause(), load() or a new file's play().
    if(player!==audio||!playingAllowed){if(!player.paused)player.pause();return}
    if(player.ended)playingAllowed=false
    set({playing:!player.paused&&!player.ended,time:player.currentTime,duration:Number.isFinite(player.duration)?player.duration:0,loop:player.loop})
  }
  function device(){
    if(!audio){
      const player=audio=makeAudio();player.preload='metadata';player.loop=!!state?.loop
      for(const e of ['timeupdate','play','pause','loadedmetadata','ended'])player.addEventListener(e,()=>updateTransport(player))
    }
    return audio
  }
  function release(){
    const player=audio;audio=null
    if(player){
      player.muted=true;player.loop=false;player.pause()
      if(href)player.currentTime=0
      player.removeAttribute('src');player.load()
    }
    if(href)URL.revokeObjectURL(href)
    href=null
  }
  // File-only pause is also the live engine's interlock. It must not stop live.
  function pause(){
    mediaSeq++;queuedPlay=null;playingAllowed=false
    if(audio){audio.muted=true;audio.pause()}
    if(state&&(state.playing||state.buffering||state.pendingPlay||href))set({playing:false,buffering:false,pendingPlay:false,
      source:href?state.source:'',time:href?audio.currentTime:0})
  }
  function unload(){
    pause();release();live?.stop()
    if(state)set(stopped)
  }
  function stop(){
    for(const c of channels.values())c.unload()
    if(typeof stopMusicSample==='function')stopMusicSample()
  }
  function claim(liveEngine){
    for(const c of channels.values()){
      c.pause()
      if(c!==api||!liveEngine)c.disableLive()
    }
    if(typeof stopMusicSample==='function')stopMusicSample()
  }
  function seekFile(seconds){
    if(!href||!Number.isFinite(seconds))return
    const time=Math.max(0,Math.min(seconds,Number.isFinite(audio.duration)?audio.duration:Infinity))
    audio.currentTime=time;set({time})
  }
  function setLoop(loop){if(audio)audio.loop=!!loop;set({loop:!!loop})}
  const rpc=(data,signal)=>musicCommand(sid,data,signal)
  function error(e){set({error:String(e.message||e)})}
  const current=seq=>seq===mediaSeq&&!disposed&&listeners.size>0&&state?.enabled
  async function listen(file,fromSeconds){
    if(!file||!current(mediaSeq))return
    claim(false)
    const seq=mediaSeq,reuse=href&&file===state.source
    if(!reuse)release()
    set({error:'',transportMode:'file',cueFile:file,cueSeconds:0,source:file,buffering:true,...(!reuse&&{time:0,duration:0})})
    let player
    try{
      if(!reuse){
        const blocks=[];let offset=0
        while(current(seq)){
          const {chunk,size}=await rpc({action:'chunk',path:file,offset})
          if(!current(seq))return
          const data=Uint8Array.from(atob(chunk),c=>c.charCodeAt(0))
          if(!data.length)throw Error(t('音频读取中断','Incomplete audio data'))
          blocks.push(data);offset+=data.length;if(offset>=size)break
        }
        if(!current(seq))return
        player=device()
        href=URL.createObjectURL(new Blob(blocks,{type:file.endsWith('.mp3')?'audio/mpeg':file.endsWith('.flac')?'audio/flac':'audio/wav'}))
        player.src=href
      }
      if(!current(seq))return
      player=audio;seekFile(fromSeconds)
      if(!current(seq))return
      playingAllowed=true;player.muted=false
      await player.play()
      if(current(seq))updateTransport(player)
    }catch(e){
      if(current(seq)){pause();throw e}
    }finally{
      if(current(seq))set({buffering:false})
      else if(player&&(player!==audio||!playingAllowed))player.pause()
    }
  }
  function schedule(){clearTimeout(timer);if(listeners.size&&state?.enabled&&!disposed)timer=setTimeout(()=>sync().catch(error),['queued','running','cancelling'].includes(state.job?.status)?750:4800)}
  async function sync(force=false){
    const n=++loadSeq
    try{const result=await rpc({action:'status',id:force?null:state?.project?.id,revision:state?.project?.revision});if(n!==loadSeq||disposed)return
      const changed=!result.unchanged&&state?.project?.id!==(result.id??result.project?.id)
      if(!result.enabled||changed){
        unload();live?.dispose()
        if(state)set({cueFile:'',transportMode:undefined,selection:null,locateNotes:null})
      }
      if(!result.enabled){
        if(state?.dirty||saving||state?.conflict){set({enabled:false,conflict:true,error:t('会话已关闭，未提交的草稿仍保留。请重新启用后另存。','Music disabled. Re-enable and rescue the unsaved draft.'),buffering:false});return}
        set({enabled:false,project:null,outputs:[],job:null,error:'',buffering:false});return
      }
      if(state?.enabled===false&&state.conflict&&state.project){set({enabled:true,outputs:result.outputs,job:result.job});return}
      if(state?.dirty||saving){if(state?.project&&result.id&&(result.id!==state.project.id||(!saving&&result.revision!==state.project.revision)))set({conflict:true,error:t('发现新版本，草稿仍保留。请另存副本或重新读取。','Revision changed. Keep a separate copy or reload.')});return}
      // The usable render history can rotate while we buffer or play a take.
      // Never let the transport silently point to a different file or a new mix.
      const lost=state?.source&&Array.isArray(result.outputs)&&!result.outputs.some(x=>x.path===state.source)
      const expired=state?.cueFile&&Array.isArray(result.outputs)&&!result.outputs.some(x=>x.path===state.cueFile)
      if(lost||expired){
        if(lost)unload()
        set({cueFile:'',cueSeconds:0,transportMode:'live'})
      }
      set({...result,error:lost||expired?t('试听版本已过期，请重新选择播放来源。','Preview expired. Choose a playback source.'):state?.enabled?state.error:'',dirty:false,conflict:false})
      if(queuedPlay){
        const {seq,jobId,id,revision}=queuedPlay,job=result.job
        const matches=job?.jobId===jobId&&state.project?.id===id&&state.project?.revision===revision&&!job.autoPreview
        if(!matches||['done','failed','cancelled'].includes(job.status)){
          queuedPlay=null;set({pendingPlay:false})
          if(matches&&job.status==='done'&&job.result?.path&&current(seq))listen(job.result.path).catch(error)
        }
      }
    }catch(e){if(n===loadSeq){error(e);if(!state?.enabled&&listeners.size&&!disposed){clearTimeout(timer);timer=setTimeout(()=>sync().catch(error),5000)}}throw e}finally{if(state?.enabled&&n===loadSeq)schedule()}
  }
  async function flush(){
    clearTimeout(saveTimer)
    if(disposed)return
    if(saving){await saving;return flush()}
    if(!state?.dirty)return
    if(state.conflict)throw Error(state.error||'版本冲突')
    const draft=state.project,seq=saveSeq;loadSeq++;set({saving:true})
    saving=rpc({action:'save',id:draft.id,revision:draft.revision,project:draft,label:state.label}).then(v=>{
      const project=seq===saveSeq&&v.project?v.project:{...state.project,revision:v.revision}
      set({dirty:seq!==saveSeq,saving:false,error:'',revision:v.revision,project,bindings:v.bindings,versions:[{revision:v.revision,label:state.label},...state.versions||[]].slice(0,100)})
    }).catch(e=>{set({saving:false,error:e.message,conflict:/冲突|切换/.test(e.message)});throw e}).finally(()=>{saving=null;schedule()})
    await saving;if(state.dirty)return flush()
  }
  function edit(label,fn){try{
    if(state.conflict)throw Error(state.error)
    const before=state.project,draft=structuredClone(before);fn(draft)
    const unlock=before.tracks.some((t,i)=>t.locked&&!draft.tracks[i]?.locked||t.notes.some((n,j)=>n.locked&&!draft.tracks[i]?.notes[j]?.locked))
    saveSeq++;set({project:draft,label,dirty:true,error:''});clearTimeout(saveTimer)
    if(unlock)flush().catch(error);else saveTimer=setTimeout(()=>flush().catch(error),650)
    return true
  }catch(e){error(e);return false}}
  async function request(data,play=false){
    if(data.autoPreview&&(state?.dirty||saving||state?.conflict))return {status:'skipped'}
    // Reserve the intent before the very first await. No save, RPC or status
    // response may re-arm it after Stop. The render/export job is independent.
    const wantsPlay=play===true&&!data.autoPreview&&current(mediaSeq)
    if(wantsPlay)claim(false)
    const seq=mediaSeq
    if(wantsPlay)set({pendingPlay:true})
    try{
      await flush()
      const a={id:state?.project?.id,revision:state?.project?.revision,...data}
      if(data.autoPreview&&(disposed||!state?.enabled||a.id!==state.project?.id||a.revision!==state.project?.revision||state.dirty||saving))return {status:'skipped'}
      if(!data.autoPreview)set({error:''})
      const result=await rpc(a)
      if(wantsPlay&&current(seq)&&result.jobId)queuedPlay={seq,jobId:result.jobId,id:a.id,revision:a.revision}
      if(!disposed)await sync(!data.autoPreview)
      return result
    }catch(e){if(wantsPlay&&seq===mediaSeq)queuedPlay=null;throw e}
    finally{if(wantsPlay&&seq===mediaSeq&&!queuedPlay)set({pendingPlay:false})}
  }
  const api={snapshot:()=>state,get audio(){return device()},pause,stop,unload,seekFile,setLoop,error,edit,flush,request,listen,rpc,set,sync,
    livePreview(factory){return live??=factory(api,t)},disableLive(){live?.disable()},claimLive:()=>claim(true),
    subscribe(fn){listeners.add(fn);if(listeners.size===1)sync().catch(error);return ()=>{listeners.delete(fn);if(!listeners.size){clearTimeout(timer);flush().catch(error);unload();live?.dispose()}}},
    async reset(copy){if(saving)await saving;if(copy)await rpc({action:'rescue',project:state.project});set({conflict:false,dirty:false,error:''});await sync(true)},
    async toggle(enabled){if(!enabled){unload();await flush()}await rpc({action:'toggle',enabled});await sync(true)},
    dispose(){if(disposed)return;if(state?.dirty&&!state.conflict)flush().catch(error);listeners.clear();unload();live?.dispose();disposed=true;clearTimeout(timer);clearTimeout(saveTimer);channels.delete(sid)}
  };channels.set(sid,api);return api
}
