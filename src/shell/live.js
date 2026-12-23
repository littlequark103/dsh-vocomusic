import {musicPlaybackTrack,musicSourcePolicy} from '../source-policy.js'

// Follow-edit playback uses the export renderer. Oscillators are for pitch
// reference (bare keys / notes not yet present in the saved score).
function liveUpper(rows, key, x) {
  let lo=0,hi=rows.length
  while(lo<hi){const i=(lo+hi)>>>1;if(rows[i][key]<=x)lo=i+1;else hi=i}
  return lo
}

export function liveClock(p) {
  const end=p ? p.bars*p.beats*480 : 0
  const map=[{tick:0,sec:0,rate:(p?.bpm||120)*8}]
  for(const {tick,bpm} of p?.tempo||[]){
    const prev=map.at(-1)
    if(tick>prev.tick && tick<end)map.push({tick,sec:prev.sec+(tick-prev.tick)/prev.rate,rate:bpm*8})
  }
  function seconds(tick){
    tick=Math.max(0,Math.min(end,+tick||0))
    const m=map[liveUpper(map,'tick',tick)-1]
    return m.sec+(tick-m.tick)/m.rate
  }
  const duration=seconds(end)
  function tickAt(sec){
    sec=Math.max(0,+sec||0)
    if(sec>=duration)return end
    const m=map[liveUpper(map,'sec',sec)-1]
    return m.tick+(sec-m.sec)*m.rate
  }
  return {map,end,seconds,tickAt,duration}
}

function liveValue(points,x){
  const i=liveUpper(points,0,x)
  if(!i)return points[0]?.[1]??0
  const [a,u]=points[i-1]
  if(i===points.length)return u
  const [b,v]=points[i]
  return u+(v-u)*(x-a)/(b-a)
}

// Clip to the audible interval. Ramps are linear in tick space, including when
// entering midway through a held note or crossing a tempo boundary.
export function liveCurve(clock,points,origin,from,to){
  const out=[[from,liveValue(points,from-origin)]]
  let i=liveUpper(points,0,from-origin),j=liveUpper(clock.map,'tick',from)
  while(from<to){
    const x=origin+(points[i]?.[0]??Infinity), y=clock.map[j]?.tick??Infinity
    from=Math.min(x,y,to)
    out.push([from,liveValue(points,from-origin)])
    if(x===from)while(i<points.length && origin+points[i][0]===from)i++
    if(y===from)j++
  }
  return out
}

function liveAudible(p,track,vocalMode){
  return !track.mute && !(track.kind==='vocal'&&vocalMode==='off') &&
    (track.solo || !p.tracks.some(t=>!t.mute&&t.solo))
}
function liveRecorded(track,mode){
  return (mode==='sing'||mode==='tones')&&!!(track.notes?.length||track.clips?.length)
}
// Mirror the offline patch decisions, but never play an articulation switch
// as a low guide tone. Transpose is still applied once by liveExpression.
function liveGuideTrack(track){
  const playback=musicPlaybackTrack(track),switches=musicSourcePolicy(track)?.switches
  return switches?.length?{...playback,notes:playback.notes.filter(n=>!switches.includes(n.key))}:playback
}
export function hasLivePart(p,vocalMode){
  return !!p?.tracks?.some(track=>liveAudible(p,track,vocalMode)&&(liveRecorded(track,vocalMode)||
    track.kind!=='audio'&&track.notes?.length&&liveGuideTrack(track).notes.length))
}

// Sorted starts + subtree maxima of note ends. Window lookup visits only
// overlapping branches, even on a seek past thousands of earlier short notes.
export function liveIndex(p,vocalMode){
  const notes=[]
  for(const raw of p?.tracks||[])if(raw.kind!=='audio'&&!liveRecorded(raw,vocalMode)&&liveAudible(p,raw,vocalMode)){
    const track=liveGuideTrack(raw)
    for(const note of track.notes)notes.push({track,note,start:note.start,end:note.start+note.duration})
  }
  notes.sort((a,b)=>a.start-b.start)
  let size=1
  while(size<notes.length)size*=2
  const max=new Float64Array(size*2)
  for(let i=0;i<notes.length;i++)max[size+i]=notes[i].end
  for(let i=size-1;i;i--)max[i]=Math.max(max[i*2],max[i*2+1])
  return function windowNotes(from,to,limit=128){
    const out=[]
    function visit(node,l,r){
      if(max[node]<=from || l>=notes.length || notes[l].start>=to || out.length>=limit)return
      if(r-l===1){out.push(notes[l]);return}
      const mid=(l+r)>>>1
      visit(node*2,l,mid);visit(node*2+1,mid,r)
    }
    if(to>from)visit(1,0,size)
    return out
  }
}

export function liveExpression(track,note){
  const {attack,dynamics}=track.performance||{}
  const strength=({soft:.85,firm:1.15})[attack]??1,spread=({even:.65,wide:1.25})[dynamics]??1
  const velocity=Math.min(127,Math.max(1,Math.round((80+((note.velocity??90)-80)*spread)*strength)))
  const key=note.key+(track.kind==='drums'?0:(track.transpose||0)+(track.tuningCents||0)/100)
  return {hz:440*2**((key-69)/12),level:.14*(velocity/127)**1.25}
}

const liveDb=db=>10**(db/20)
// A separate gain stage leaves the envelope and track automation independent.
// Exponential amplitude interpolation corresponds to a linear dB ramp.
export function liveVocalGain(param,clock,note,from,offset){
  const points=note.vocalCurves?.gain
  if(!points?.length)return
  for(const [tick,db] of liveCurve(clock,points,note.start,from,note.start+note.duration)){
    const when=offset+clock.seconds(tick),gain=liveDb(Math.max(-36,Math.min(12,db)))
    if(tick===from)param.setValueAtTime(gain,when)
    else param.exponentialRampToValueAtTime(gain,when)
  }
}
const liveHarmonics={keys:[1,.21,.15,0,0,.07],bass:[1,.28,.16],guitar:[1,.5,.28,0,.18],vocal:[1,.18,.1],pad:[1,.13]}

export function liveBalance(pan=0){
  return [Math.cos(Math.max(0,pan)*Math.PI/2),Math.cos(Math.max(0,-pan)*Math.PI/2)]
}
function liveBus(audio,master,stereo=false){
  const input=audio.createGain(),fader=audio.createGain()
  input.connect(fader)
  // StereoPanner folds the opposite channel into the near one. The export
  // mixer balances L/R independently; keep even hard-panned stems identical.
  const output=stereo?audio.createChannelMerger(2):audio.createStereoPanner(),sides=[]
  if(stereo){
    const split=audio.createChannelSplitter(2);fader.connect(split)
    for(let i=0;i<2;i++){
      const side=audio.createGain();split.connect(side,i);side.connect(output,0,i);sides.push(side.gain)
    }
  }else fader.connect(output)
  output.connect(master)
  let through=0,prior
  function apply(track,clock,from,to,offset){
    const now=audio.currentTime
    if(track!==prior){
      const set=(param,value)=>{if(!prior)param.value=value;else param.setTargetAtTime(value,now,.005)}
      set(fader.gain,liveDb(track.gain??0))
      if(stereo)liveBalance(track.pan).forEach((v,i)=>set(sides[i],v))
      else set(output.pan,track.pan??0)
      input.gain.cancelScheduledValues(now)
      input.gain.setValueAtTime(liveDb(liveValue(track.automation||[],from)),now)
      through=from;prior=track
    }
    from=Math.max(through,from)
    const points=track.automation||[]
    if(to<=from||!points.length)return
    for(const [tick,db] of liveCurve(clock,points,0,from,to)){
      const when=Math.max(now,offset+clock.seconds(tick))
      if(tick===from)input.gain.setValueAtTime(liveDb(db),when)
      else input.gain.exponentialRampToValueAtTime(liveDb(db),when)
    }
    through=to
  }
  return {input,output,apply,disconnect:()=>output.disconnect()}
}

function liveVoice(device,bus,clock,track,note,from,offset,audition=false){
  const {audio,waves}=device,{kind}=track,{hz,level}=liveExpression(track,note)
  const start=clock.seconds(note.start),at=clock.seconds(from),age=at-start
  const time=offset+at, end=note.start+note.duration
  const length=audition?Math.min(.32,Math.max(.09,clock.seconds(end)-at)):clock.seconds(end)-at
  const gate=audio.createGain(),env=audio.createGain(),nodes=[]
  if(kind==='vocal'&&note.vocalCurves?.gain?.length){
    const volume=audio.createGain()
    liveVocalGain(volume.gain,clock,note,from,offset)
    env.connect(volume).connect(gate)
  }else env.connect(gate)
  gate.connect(bus.input)
  function run(node,volume){
    const gain=audio.createGain();gain.gain.value=volume
    node.connect(gain).connect(env);nodes.push(node)
  }
  let attack=.004,decay=0,release=.045,hold=Math.max(.001,length)
  if(kind==='drums'){
    const key=note.key,kick=key===35||key===36,snare=key===38||key===40
    const hat=[42,44,46,49,51,52,53,55,57,59].includes(key)
    const short=key===42||key===44
    attack=.001;decay=kick?15:snare?22:short?55:hat?10:13
    hold=Math.min(.65,length+.105);release=.012
    if(!hat){
      const osc=audio.createOscillator(),target=kick?52:snare?183:hz
      osc.frequency.setValueAtTime(target*(1+(kick?2:.3)*Math.exp(-age*52)),time)
      osc.frequency.exponentialRampToValueAtTime(target,time+.055)
      run(osc,kick?1.8:.75)
    }
    if(!kick){
      if(!device.noise){
        device.noise=audio.createBuffer(1,audio.sampleRate,audio.sampleRate)
        const data=device.noise.getChannelData(0)
        for(let i=0;i<data.length;i++)data[i]=2*Math.random()-1
      }
      const src=audio.createBufferSource(),filter=audio.createBiquadFilter()
      src.buffer=device.noise;filter.type='highpass';filter.frequency.value=hat?6500:1200
      src.connect(filter);const gain=audio.createGain();gain.gain.value=hat ? .65 : snare ? 1.25 : .4
      filter.connect(gain).connect(env);nodes.push(src)
    }
  }else{
    if(kind==='vocal')attack=note.lyric==='-' ? .003 : .016
    if(kind==='pad'){attack=.07;release=.1}
    decay=({guitar:2.7,bell:1.7,bass:.61,keys:1.25})[kind]||0
    let knots=note.bend
    if(kind==='vocal'&&knots?.length){
      knots=knots.slice();if(knots[0][0]>0)knots.unshift([0,0]);if(knots.at(-1)[0]<note.duration)knots.push([note.duration,0])
    }
    const bend=knots?.length?liveCurve(clock,knots,note.start,from,end):null
    function oscillator(ratio,volume){
      const osc=audio.createOscillator(),harmonics=liveHarmonics[kind]
      if(harmonics){
        if(!waves.has(kind))waves.set(kind,audio.createPeriodicWave(new Float32Array(harmonics.length+1),new Float32Array([0,...harmonics])))
        osc.setPeriodicWave(waves.get(kind))
      }
      osc.frequency.value=hz*ratio
      if(bend)for(const [tick,cents] of bend){
        if(tick===from)osc.detune.setValueAtTime(cents,time)
        else osc.detune.linearRampToValueAtTime(cents,offset+clock.seconds(tick))
      }
      else if(note.tail_cents){
        const duration=clock.seconds(end)-start,span=Math.max(.0001,duration/4)
        osc.detune.setValueAtTime(note.tail_cents*Math.max(0,1-length/span),time+Math.max(0,length-span))
        osc.detune.linearRampToValueAtTime(note.tail_cents,time+length)
      }
      run(osc,volume)
    }
    oscillator(1,kind==='pad' ? .62 : 1)
    if(kind==='pad')oscillator(1.004,.46)
    if(kind==='bell')oscillator(2.76,.34)
  }
  const peak=Math.max(.000001,level*Math.exp(-age*decay)),stop=time+hold+release
  attack=Math.min(hold*.5,age>.01 ? .003 : attack)
  env.gain.setValueAtTime(0,time)
  env.gain.linearRampToValueAtTime(peak,time+attack)
  env.gain.exponentialRampToValueAtTime(Math.max(.000001,peak*Math.exp(-hold*decay)),time+hold)
  env.gain.linearRampToValueAtTime(0,stop)
  nodes[0].onended=()=>{gate.disconnect();if(audition)bus.disconnect()}
  for(const node of nodes){node.start(time);node.stop(stop)}
  return ()=>{
    const now=audio.currentTime
    gate.gain.setTargetAtTime(0,now,.0015)
    for(const node of nodes)node.stop(now+.008)
  }
}

// The sound-library player is outside the session channels, but must still
// silence all live graphs before it takes over the output.
function stopLiveForFile(){for(const c of channels.values())c.disableLive()}

// Compute the event key only on edits, not on every transport pulse. Gain,
// automation and pan belong to the bus and needn't retrigger held voices.
export function liveVoiceKey({track,note}){
  return JSON.stringify([track.id,track.kind,track.transpose,track.tuningCents,track.performance,
    note.key,note.start,note.duration,note.velocity,note.bend,note.tail_cents,note.lyric,
    track.kind==='vocal'?note.vocalCurves?.gain:null])
}

// Stable ids survive structuredClone and server round trips. Let ordinary
// note-offs ring out, but cancel obsolete scheduled and currently held notes.
export function livePlan(previous,events,from){
  const next=new Map(),cancel=[],start=[]
  for(const event of events){
    const id=event.note.id,old=previous.get(id)
    if(old?.event===event){next.set(id,old);continue}
    const key=liveVoiceKey(event)
    if(old?.key===key)next.set(id,{...old,event})
    else{
      if(old)cancel.push(old)
      const voice={event,key,from:Math.max(from,event.start)}
      next.set(id,voice);start.push(voice)
    }
  }
  for(const [id,v] of previous)if(!next.has(id)&&v.event.end>from)cancel.push(v)
  return {next,cancel,start}
}

export function liveRecordingKey(p,track,config){
  const {gain,pan,mute,solo,automation,locked,name,color,...sound}=track
  return JSON.stringify([p.id,p.bars,p.beats,p.bpm,p.tempo,config,sound])
}
const liveBlock=96000 // two-second 48 kHz stereo PCM windows, independent of song length
async function liveDownload(channel,p,track,signal,mode){
  const {token,frames}=await channel.rpc({id:p.id,revision:p.revision,track:track.id,
    action:'monitor',pcm:true,guide:track.kind==='vocal'&&mode==='tones'},signal)
  if(!token||frames!==Math.round(liveClock(p).duration*48000))throw Error('请重启 DSH 加载新版监听，或重新检查工程时长')
  return {token,frames,windows:new Map()}
}
async function liveWindow(channel,audio,id,record,frame,signal){
  const from=Math.floor(frame/liveBlock)*liveBlock
  if(record.windows.has(from))return record.windows.get(from)
  const {chunk}=await channel.rpc({action:'monitorChunk',token:record.token,id,frame:from},signal)
  signal.throwIfAborted()
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(chunk):Uint8Array.from(atob(chunk),c=>c.charCodeAt(0))
  const n=Math.min(liveBlock,record.frames-from)
  if(n<=0||bytes.byteLength!==n*8)throw Error('监听数据不完整')
  const src=new Float32Array(bytes.buffer,bytes.byteOffset,n*2),buffer=audio.createBuffer(2,n,48000)
  const l=buffer.getChannelData(0),r=buffer.getChannelData(1)
  for(let i=0;i<n;i++){l[i]=src[2*i];r[i]=src[2*i+1]}
  record.windows.set(from,buffer)
  while(record.windows.size>4)record.windows.delete(record.windows.keys().next().value)
  return buffer
}

export function liveTransport(channel,t,Context=globalThis.AudioContext||globalThis.webkitAudioContext,download=liveDownload){
  let project,clock,vocalMode,index,device,timer,idle,point,anchor,offset,lastPaint
  let voices=new Map()
  let parts=[],pending,preload,load,stream,streamPoint=false,levelTask,levelTimer,levelKey='',trim=1
  const cache=new Map(),sources=new Set()
  const listeners=new Set(),buses=new Map()
  let state={enabled:false,playing:false,tick:0,error:''}
  function publish(patch){
    if(Object.keys(patch).every(k=>patch[k]===state[k]))return
    state={...state,...patch}
    for(const fn of listeners)fn()
  }
  function cursor(){
    return state.playing ? Math.max(anchor,clock.tickAt(device.audio.currentTime-offset)) : state.tick
  }
  function silence(){
    clearInterval(timer);timer=null
    stream?.abort();stream=null;streamPoint=false;levelTask?.abort();levelTask=null;clearTimeout(levelTimer)
    for(const node of sources.values())node.stop()
    sources.clear()
    for(const v of voices.values())v.stop()
    voices.clear();point?.();point=null
    for(const bus of buses.values())bus.disconnect()
    buses.clear()
  }
  function close(){
    clearTimeout(idle)
    const audio=device?.audio
    // Disconnect immediately, including release tails no longer in voices,
    // pending point auditions and any sources awaiting AudioContext.resume().
    device?.output?.disconnect();device?.master?.disconnect()
    device=null;point=null
    if(audio&&audio.state!=='closed')audio.close().catch(()=>{})
  }
  function rest(){
    clearTimeout(idle)
    if(!state.playing&&device)idle=setTimeout(close,2500)
  }
  function disable(error='',tick=cursor()){
    pending=null;clearTimeout(preload);load?.abort();load=null
    silence();close();index=null
    publish({enabled:false,playing:false,tick,error,waiting:false,preparing:''})
  }
  function attempt(action){
    if(!project)return
    try{action()}catch(e){disable(String(e.message||e))}
  }
  function prepare(){
    channel.claimLive()
    clearTimeout(idle)
    if(!device){
      if(!Context)throw Error(t('此浏览器不支持 Web Audio，请渲染试听。','Web Audio unavailable. Render a preview instead.'))
      const audio=new Context({latencyHint:'interactive',sampleRate:48000})
      device={audio,waves:new Map()}
      const master=audio.createGain(),output=audio.createGain()
      device.master=master;master.gain.value=liveDb(project.master??0)
      // Do not compress the live mix a second time. Use the export peak trim.
      output.gain.value=trim;master.connect(output).connect(audio.destination);device.output=output
    }
    const {audio}=device
    if(audio.state!=='running')audio.resume().catch(e=>{if(device?.audio===audio)disable(String(e.message||e))})
    publish({enabled:true,error:''})
  }
  function recordedSource(part,tick,until){
    const {audio,master}=device,{track,key}=part,record=cache.get(track.id)
    if(!record||record.key!==key)return
    const at=clock.seconds(tick),when=until==null?offset+at:audio.currentTime+.006
    if(at>=record.buffer.duration)return
    if(!buses.has(track.id))buses.set(track.id,liveBus(audio,master))
    const bus=buses.get(track.id),node=audio.createBufferSource(),comp=audio.createGain()
    bus.apply(track,clock,tick,until??tick,when-at)
    comp.gain.value=record.level;node.buffer=record.buffer;node.connect(comp).connect(bus.input)
    if(until!=null){node.start(when,at,Math.min(1.8,clock.seconds(until)-at));return ()=>node.stop()}
    node.start(when,at);sources.add(node)
  }
  // A note click should not wait for unrelated stems (e.g. a pending singer).
  const missing=()=>parts.filter(q=>(!pending?.note||q.track.id===pending.track)&&cache.get(q.track.id)?.key!==q.key)
  const streaming=()=>parts.some(q=>cache.get(q.track.id)?.token)
  function levelIdentity(){
    return JSON.stringify([project.master,parts.map(({track:q})=>[cache.get(q.id)?.token,q.gain,q.pan,q.automation])])
  }
  async function level(signal){
    const key=levelIdentity()
    if(key===levelKey||!parts.length||!streaming())return
    // Never cache an old disk mix under the key of an unsaved fader change.
    if(channel.snapshot()?.dirty||channel.snapshot()?.saving)return
    const revision=project.revision
    const result=await channel.rpc({action:'monitorLevel',id:project.id,revision:project.revision,
      tokens:parts.map(q=>cache.get(q.track.id).token)},signal)
    signal.throwIfAborted()
    if(!device||revision!==project.revision||key!==levelIdentity())return
    if(!(result.gain>0&&result.gain<=1))throw Error('监听增益无效')
    levelKey=key;trim=result.gain
    const gain=device.output.gain
    gain.cancelScheduledValues(device.audio.currentTime)
    if(state.playing)gain.setTargetAtTime(trim,device.audio.currentTime,.005)
    else gain.setValueAtTime(trim,device.audio.currentTime)
  }
  function relevel(){
    clearTimeout(levelTimer);levelTask?.abort()
    if(!streaming()||levelIdentity()===levelKey)return
    // Faders respond now; the exact global peak is measured after autosave.
    if(channel.snapshot()?.dirty||channel.snapshot()?.saving)return
    const ctrl=levelTask=new AbortController()
    levelTimer=setTimeout(()=>level(ctrl.signal).catch(e=>{if(!ctrl.signal.aborted)publish({error:String(e.message||e)})}),120)
  }
  function beginStream(intent){
    silence();clearTimeout(idle)
    const ctrl=stream=new AbortController(),{signal}=ctrl,{audio,master}=device
    streamPoint=!!intent.note
    const selected=intent.note?parts.filter(q=>q.track.id===intent.track):parts
    const tick=intent.note?.start??intent.tick,first=Math.round(clock.seconds(tick)*48000)
    const last=intent.note?Math.min(first+86400,Math.round(clock.seconds(tick+intent.note.duration)*48000)):Math.round(clock.duration*48000)
    if(first>=last||!selected.length){pause(tick);return}
    publish({waiting:true,playing:false,...(!intent.note&&{tick}),preparing:t('缓冲分轨','Buffering tracks')})
    let frame=first,fetching=false,started=false,epoch
    const windowAt=from=>Promise.all(selected.map(({track})=>liveWindow(channel,audio,project.id,cache.get(track.id),from,signal)))
    async function feed(){
      if(fetching||signal.aborted||frame>=last||started&&epoch+(frame-first)/48000-audio.currentTime>3)return
      fetching=true
      try{
        const end=Math.min(last,(Math.floor(frame/liveBlock)+1)*liveBlock)
        const [blocks]=await Promise.all([windowAt(frame),!started&&!intent.note?level(signal):null,
          !started&&end<last&&end-frame<24000?windowAt(end):null])
        signal.throwIfAborted()
        if(!started){
          epoch=audio.currentTime+.035;started=true
          if(!intent.note){anchor=tick;offset=epoch-first/48000;lastPaint=audio.currentTime;index=liveIndex(project,vocalMode)}
          publish({waiting:false,playing:!intent.note,preparing:''})
          if(!intent.note&&levelKey!==levelIdentity())relevel()
        }
        const at=epoch+(frame-first)/48000
        if(at<audio.currentTime&&!intent.note){
          // Resume at the first unheard frame instead of skipping or desynchronising stems.
          beginStream({tick:clock.tickAt(frame/48000)});return
        }
        for(const [i,part] of selected.entries()){
          const track=parts.find(q=>q.track.id===part.track.id).track
          if(!buses.has(track.id))buses.set(track.id,liveBus(audio,master,true))
          const bus=buses.get(track.id),src=audio.createBufferSource()
          bus.apply(track,clock,clock.tickAt(frame/48000),clock.tickAt(end/48000),epoch-first/48000)
          src.buffer=blocks[i];src.connect(bus.input);sources.add(src)
          src.onended=()=>sources.delete(src)
          src.start(at,(frame%liveBlock)/48000,(end-frame)/48000)
        }
        frame=end
        if(!timer||intent.note){
          if(intent.note){if(frame===last)rest()}
          else timer=setInterval(()=>attempt(()=>{pulse();if(state.playing)feed()}),24)
        }
      }catch(e){if(!signal.aborted){cache.clear();disable(String(e.message||e),tick)}}
      finally{fetching=false}
      if(!signal.aborted&&frame<last)feed()
    }
    feed()
  }
  function ready(){
    publish({waiting:false,preparing:''})
    const intent=pending;pending=null
    if(!intent||!device)return
    if(streaming())return beginStream(intent)
    if(intent.note){
      const part=parts.find(q=>q.track.id===intent.track&&q.key===intent.key)
      if(part)point=recordedSource(part,intent.note.start,intent.note.start+intent.note.duration)
      rest()
    }else start(intent.tick)
  }
  async function warm(){
    clearTimeout(preload)
    if(load||!project)return
    if(!missing().length){attempt(ready);return}
    const task=load=new AbortController(),{signal}=task
    try{
      if(channel.snapshot()?.dirty||channel.snapshot()?.saving){
        await channel.flush();signal.throwIfAborted()
        // The committed project gets a new revision via React's layout effect.
        if(channel.snapshot()?.project?.revision!==project.revision){load=null;return}
      }
      for(const part of missing()){
        publish({preparing:part.track.name})
        const data=await download(channel,project,part.track,signal,vocalMode)
        signal.throwIfAborted();cache.set(part.track.id,{...data,key:part.key})
      }
      if(load===task){load=null;attempt(ready)}
    }catch(e){
      if(load!==task)return
      const track=state.preparing
      load=null;pending=null;publish({waiting:false,preparing:'',error:(track?track+' · ':'')+String(e.message||e)+t('（检查音源后点播放重试）',' (Check the source and press Play to retry.)')});rest()
    }
  }
  function cue(intent){
    if(pending?.note&&pending.track!==intent.track){load?.abort();load=null}
    pending=intent;clearTimeout(idle)
    if(!missing().length)return ready()
    publish({waiting:true,error:''});warm()
  }
  function pulse(){
    if(!state.playing)return
    const {audio,master}=device,now=audio.currentTime,from=cursor(),to=clock.tickAt(now-offset+.105)
    if(from>=clock.end){pause(clock.end);return}
    const events=index(from,to,129),tracks=new Set()
    for(const {track} of parts)buses.get(track.id)?.apply(track,clock,from,to,offset)
    if(events.length>128)throw Error(t('实时窗口超过 128 个音符，请独奏部分轨道或渲染。','Over 128 notes in the preview window. Solo fewer tracks or render.'))
    for(const {track} of events){
      if(tracks.has(track.id))continue
      if(!buses.has(track.id))buses.set(track.id,liveBus(audio,master))
      buses.get(track.id).apply(track,clock,from,to,offset)
      tracks.add(track.id)
    }
    const plan=livePlan(voices,events,from)
    for(const v of plan.cancel)v.stop()
    for(const v of plan.start){
      const {track,note}=v.event
      v.stop=liveVoice(device,buses.get(track.id),clock,track,note,v.from,offset)
    }
    voices=plan.next
    if(now-lastPaint>=.045){lastPaint=now;publish({tick:from})}
  }
  function start(tick){
    if(streaming())return beginStream({tick})
    silence();clearTimeout(idle)
    index??=liveIndex(project,vocalMode)
    anchor=tick;lastPaint=device.audio.currentTime
    offset=lastPaint+.008-clock.seconds(tick)
    for(const part of parts)recordedSource(part,tick)
    publish({playing:true,tick})
    timer=setInterval(()=>attempt(pulse),24)
    pulse()
  }
  function pause(tick=cursor()){
    pending=null;silence();publish({playing:false,tick,waiting:false,preparing:''});rest()
  }
  function update(p,next,mode,full=true,revision=0){
    if(!full&&fullPanels)return
    if(project?.id!==p?.id){disable('',0);cache.clear();levelKey='';trim=1}
    const tick=Math.min(cursor(),next.end)
    const retime=state.playing&&(clock.end!==next.end||JSON.stringify(clock.map)!==JSON.stringify(next.map))
    const nextParts=(p?.tracks||[]).filter(q=>liveRecorded(q,mode)&&liveAudible(p,q,mode)).map(track=>({track,key:liveRecordingKey(p,track,track.kind==='vocal'?[revision,mode]:revision)}))
    const changed=nextParts.length!==parts.length||nextParts.some((q,i)=>q.key!==parts[i].key)
    const changedRevision=project?.revision!==p?.revision
    parts=nextParts
    if(changed||changedRevision){
      clearTimeout(preload);load?.abort();load=null
      for(const id of cache.keys())if(!p?.tracks.some(q=>q.id===id)||parts.some(q=>q.track.id===id&&cache.get(id).key!==q.key))cache.delete(id)
      publish({preparing:'',error:''})
    }
    project=p;clock=next;vocalMode=mode;index=null
    if(!p){disable('',0);return}
    attempt(()=>{
      if(device)device.master.gain.setTargetAtTime(liveDb(p.master??0),device.audio.currentTime,.005)
      if(changed||changedRevision&&stream&&!streamPoint&&state.waiting){
        const resume=state.playing||pending&&!pending.note||stream&&!streamPoint&&state.waiting
        silence();pending=resume?{tick}:null;publish({playing:false,tick,waiting:!!resume})
        if(!hasLivePart(p,mode)){pause(tick);return}
        if(pending&&!missing().length)return ready()
      }
      if(pending&&(changed||changedRevision||!load)&&missing().length){
        clearTimeout(preload);preload=setTimeout(warm,140)
      }
      if(!state.playing){publish({tick});return}
      relevel()
      if(retime){start(tick);return}
      index=liveIndex(p,mode);pulse()
    })
  }
  let panels=0,fullPanels=0
  const api={
    update,disable,snapshot:()=>state,
    // Parallel taps only: never route the audible signal through an analyser.
    // null identifies the final stereo bus after export peak compensation.
    meterSource:id=>state.playing?(id===null?device?.output:buses.get(id)?.output):null,
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    mount(full){
      panels++;if(full)fullPanels++
      return ()=>{
        panels--;if(full)fullPanels--
        if(!panels){channel.unload();project=null}
      }
    },
    dispose(){disable('',0);project=null;parts=[];cache.clear()},
    toggle(){if(state.enabled)disable();else attempt(()=>{prepare();rest()})},
    play(){attempt(()=>{
      if(state.playing)return
      if(!hasLivePart(project,vocalMode))throw Error(t('没有可监听的音符或录音。请检查独奏、静音和人声开关。','No audible notes or clips. Check solo, mute and vocals.'))
      prepare();channel.set({transportMode:'live'});cue({tick:state.tick>=clock.end?0:state.tick})
    })},
    pause:()=>pause(),stop:()=>disable('',0),
    seek(value){attempt(()=>{
      const tick=Math.max(0,Math.min(clock.end,+value||0))
      if(state.playing&&tick<clock.end)start(tick);else pause(tick)
    })},
    auditionNote(track,note){attempt(()=>{
      if(!state.enabled||!track||!note||!liveAudible(project,track,vocalMode))return
      const slice=!!note.id&&liveRecorded(track,vocalMode)&&parts.some(q=>q.track.id===track.id&&q.track.notes.some(n=>n.id===note.id))
      if(state.playing&&slice||pending&&!pending.note||stream&&!streamPoint&&state.waiting)return
      if(stream&&!state.playing)silence()
      point?.();point=null
      if(!slice){
        // Includes clicks on the keyboard and notes just added to the draft.
        if(pending?.note){load?.abort();load=null;clearTimeout(preload)}
        track=liveGuideTrack({...track,notes:[note]});note=track.notes[0]
        pending=null;publish({waiting:false,preparing:''})
        if(!note){rest();return}
      }
      prepare()
      if(slice){
        const part=parts.find(q=>q.track.id===track.id)
        if(part?.track.notes.some(n=>n.id===note.id&&n.start===note.start&&n.key===note.key&&n.duration===note.duration&&n.lyric===note.lyric))cue({track:track.id,key:part.key,note})
        else rest()
        return
      }
      const bus=liveBus(device.audio,device.master),offset=device.audio.currentTime+.006-clock.seconds(note.start)
      bus.apply(track,clock,note.start,note.start,offset)
      point=liveVoice(device,bus,clock,track,note,note.start,offset,true)
      rest()
    })}
  }
  return api
}

export function useLivePreview(sid,p,s,c,opt){
  const enabled=!!(sid&&p&&s?.enabled),full=opt?.full!==false
  const clock=React.useMemo(()=>liveClock(p),[p?.tempo,p?.bpm,p?.beats,p?.bars])
  const engine=c.livePreview(liveTransport)
  const state=React.useSyncExternalStore(engine.subscribe,engine.snapshot,engine.snapshot)
  React.useLayoutEffect(()=>engine.mount(full),[engine,full])
  React.useLayoutEffect(()=>engine.update(enabled?p:null,clock,opt?.vocalMode,full,s?.configRevision),[engine,enabled,p,clock,opt?.vocalMode,full,s?.configRevision])
  const {play,pause,stop,seek,auditionNote,toggle,meterSource}=engine
  return {...state,play,pause,stop,seek,auditionNote,toggle,meterSource,tickAt:clock.tickAt,
    position:clock.seconds(state.tick),duration:clock.duration}
}
