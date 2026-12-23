// Host-only compatibility checks. Never render, write cache files or run a plug-in here.
import {kinds} from './base.js'
import {abort,media,number,RATE} from './render/audio.js'
import {checkedPoints,clockFor,effects,selectTracks} from './render/index.js'
import {discover,prepareSource} from './render/instruments.js'
import {performanceTrack} from './render/performance.js'
import {prepareRig} from './render/rig.js'
import {validateSF2Pitch} from './render/rig-config.js'
import {auditSource} from './sound/audit.js'
import {sf2Keys} from './sound/sf2.js'
import {reference} from './prepare.js'
import {checkMusicVoice} from './editor/voice-data.js'
import {externalStatus,validateExternal,verifiedExternal} from './external.js'

const bent=n=>n.bend?.length||n.tail_cents
const text=(s,n)=>String(s?.message??s).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n)

// Count every occurrence, but don't let repeated notes on one track bury other tracks.
function diagnostics(limit){
  const rows=[]
  let count=0
  const forTrack=t=>{
    const groups=new Map()
    return (code,detail,key)=>{
      count++
      const prior=groups.get(code)
      if(prior){
        prior.hits++
        if(prior.keys?.size<9)prior.keys.add(key)
        return
      }
      const item={code,message:text(detail,220)}
      if(t?.id!=null)item.track=text(t.id,100)
      if(t?.name!=null)item.name=text(t.name,150)
      const row={item,hits:1,order:groups.size,keys:key==null?null:new Set([key])}
      groups.set(code,row);rows.push(row)
    }
  }
  const list=()=>{
    if(rows.length>limit)rows.sort((a,b)=>a.order-b.order)
    return rows.slice(0,limit).map(({item,hits,keys})=>{
      if(hits===1)return item
      const other=keys?.size>1?`，另含 MIDI ${[...keys].slice(1,8).join('/')}${keys.size>8?'…':''}`:''
      return {...item,message:`${item.message}（共 ${hits} 处${other}）`}
    })
  }
  return {forTrack,list,get count(){return count}}
}

// Cache successes and failures for this request only. Re-check changed files on the next call.
function memo(){
  const map=new Map()
  return (key,load)=>{
    if(!map.has(key))map.set(key,Promise.resolve().then(load))
    return map.get(key)
  }
}

// Mirror the pinned A2 worker's score checks; this does not load its dictionary or models.
function checkA2(t,catalog,clock,error){
  const voice=t.voice==='beike'?'beike-0.6.0':!t.voice||t.voice==='qixuan'?'qixuan-2.7.0':t.voice
  if(!catalog.a2)error('a2','A2 本机试唱不可用')
  if(!['qixuan-2.7.0','beike-0.6.0'].includes(voice)||!catalog.voices?.some(v=>v.id===voice&&v.available&&!v.disabled))
    error('voice',`${voice} 声库未启用或不受本机 A2 支持`)
  if(!['natural','bright','warm'].includes(t.role||'natural'))error('role','A2 角色须为 natural、bright 或 warm')
  if(t.notes.length>50000)error('a2-size','A2 单轨最多 50000 个音符')
  let end=-1,line=0,tooLong=false
  for(const n of [...t.notes].sort((a,b)=>a.start-b.start)){
    const {start,duration,lyric,pinyin,consonant,bend=[]}=n
    try{checkMusicVoice(n,'vocal')}catch(e){error('phonemes',`${start} tick：${e.message}`)}
    if(voice==='beike-0.6.0'&&(n.vocalCurves?.breathiness||n.vocalCurves?.voicing))error('variance',`${start} tick：贝壳不支持气声和发声曲线，请保留工程并切换兼容声库或手动移除对应曲线`)
    if(start<end)error('overlap',`${start} tick：A2 人声重叠，请分轨`)
    if(start!==end){
      if(lyric==='-')error('slur',`${start} tick：连音符 - 需要紧接前一个字`)
      line=start;tooLong=false
    }
    end=start+duration
    if(typeof lyric!=='string'||!/^[一-鿿-]$/u.test(lyric))error('lyric',`${start} tick：A2 请填写单个汉字或连音符 -`)
    if(lyric!=='-'&&pinyin&&(typeof pinyin!=='string'||!/^[a-zü]{1,8}$/i.test(pinyin.trim())))error('pinyin',`${start} tick：A2 请用无声调拼音`)
    if(consonant!=null&&(!Number.isInteger(consonant)||consonant<0||consonant>=duration))error('consonant',`${start} tick：声母 tick 须小于音符时长`)
    if(n.tail_cents===null||Math.abs(n.tail_cents)>300)error('a2-tail',`${start} tick：A2 尾音限 ±300 音分`)
    if(!Array.isArray(bend)||bend.length>4096||bend.some((q,i)=>!Array.isArray(q)||q.length!==2||!Number.isInteger(q[0])||i&&q[0]<=bend[i-1]?.[0]))
      error('a2-curve',`${start} tick：A2 弯音位置须为严格递增的整数，每音最多 4096 点`)
    if(clock){
      const length=clock.seconds(end)-clock.seconds(start)
      if(length<.079999||length>12.000001)error('a2-length',`${start} tick：A2 单音时长须在 80 ms～12 s`)
      if(!tooLong&&clock.seconds(end)-clock.seconds(line)>30.000001){tooLong=true;error('a2-line',`${line} tick：连续演唱超过 30 秒，请在句间留出休止`)}
    }
  }
}

export function checkPitch(t,inst,preset){
  if(!t.notes.some(bent)||inst.id==='builtin')return
  if(inst.engine==='sf2')return validateSF2Pitch(t,preset)
  if(inst.id==='salamander'||!['sfz','sfizz'].includes(inst.engine))throw Error(`${inst.id} 不支持逐音弯音或尾音，请清空曲线或换音源`)
  if(inst.engine==='sfz')return // The legacy SFZ engine pitches each note independently.
  let end=0,bendEnd=0
  for(const n of [...t.notes].sort((a,b)=>a.start-b.start)){
    if(n.start<(bent(n)?end:bendEnd))throw Error(`${n.start} tick：sfizz 弯音为通道级，不能与其他音符重叠，请分轨`)
    end=Math.max(end,n.start+n.duration)
    if(bent(n))bendEnd=end
  }
}

export async function inspectSource(inst,preset,signal){
  // Pass no notes to prepareSource: the result is shared across tracks. Check each
  // performance separately below; sfizz audition keys can be mere endpoints.
  const profile=await prepareSource(inst,{preset},signal)
  if(!['sf2','sfz','salamander','sfizz'].includes(profile.engine))return {}
  const sf2=profile.engine==='sf2'
  let keys=sf2?await sf2Keys(profile.stamp.path,profile.preset):inst.keys
  if(profile.engine==='sfizz'&&inst.id!=='salamander')keys=undefined
  let audit
  try{
    abort(signal)
    audit=await auditSource(inst,{preset:profile.preset,signal})
  }catch(e){abort(signal);return {keys,audit:{warnings:[`采样审计未完成：${e.message}`]}}}
  if(!sf2&&(audit.mappingComplete===true||audit.status==='ok')&&Array.isArray(audit.mappedRanges)){
    keys=Array.from({length:128},(_,i)=>i).filter(k=>audit.mappedRanges.some(([lo,hi])=>lo<=k&&k<=hi))
  }
  return {keys,audit}
}

function risks(audit,t,inst,preset,mapped){
  const hints=[],kit=t.kind==='drums'||preset?.bank===128||inst.id==='salamander'
  if(!kit&&audit.rootKeys?.length){
    let distance=12,extreme
    for(const k of new Set(t.notes.map(n=>n.key))){
      if(inst.switches?.includes(k)||mapped&&!mapped.has(k))continue
      const nearest=Math.min(...audit.rootKeys.map(root=>Math.abs(root-k)))
      if(nearest>distance){distance=nearest;extreme=k}
    }
    if(extreme!=null)hints.push(`实响 MIDI ${extreme} 距最近已知根键 ${distance} 半音，建议试听移调音质`)
  }
  if(audit.velocityLayers===1)hints.push('单力度层，留意强弱音色变化')
  if(audit.maxLayers>1)hints.push(`同键同力度最多 ${audit.maxLayers} 个重叠起音区，可能含左右声道`)
  // Maximum transposition across the entire bank can be irrelevant to the actual part.
  hints.push(...audit.warnings.filter(w=>!/^最大移调|^同键同力度/.test(w)).slice(0,2).map(w=>w.replace(/。$/,'')))
  return hints.join('；')
}

async function instrument(t,id,inst,ctx,error,warn){
  const {catalog,signal,clock,sources}=ctx
  if(t.kind==='vocal'&&id==='a2')return checkA2(t,catalog,clock,error)
  if(!inst?.available||inst.disabled)error('source',`${id} ${inst?.disabled?'已禁用':inst?'不可用':'不在当前音源库'}${inst?.notice?'：'+inst.notice:''}`)
  if(!inst)return
  if(!inst.kinds?.includes(t.kind))error('kind',`${id} 不适用于 ${t.kind} 轨，请核对轨道类型`)
  const preset=t.preset??inst.preset??inst.presets?.[0]
  try{checkPitch(t,inst,preset)}catch(e){error('bend',e)}
  let audit,keys=inst.engine==='sfizz'&&id!=='salamander'?undefined:inst.keys
  const invalid=inst.engine==='sf2'&&preset!=null&&(!Number.isInteger(preset.bank)||!Number.isInteger(preset.program)||
    preset.bank<0||preset.bank>16383||preset.program<0||preset.program>127||
    inst.presets?.length&&!inst.presets.some(p=>p.bank===preset.bank&&p.program===preset.program))
  if(invalid)error('preset',`${id} 无指定 SF2 预设 bank ${preset.bank} / program ${preset.program}`)
  else if(inst.available&&!inst.disabled){
    try{
      const key=JSON.stringify([id,inst.engine==='sf2'?[preset?.bank,preset?.program]:t.preset])
      const info=await sources(key,()=>inspectSource(inst,t.preset,signal))
      keys=info.keys??keys
      audit=info.audit
    }catch(e){abort(signal);error(/预设|bank|program/i.test(e.message)?'preset':'source',e)}
  }
  const [lo,hi]=inst.range??[0,127],mapped=keys&&new Set([...keys,...(inst.switches??[])])
  const warning=audit&&risks(audit,t,inst,preset,mapped)
  if(warning)warn('audit',warning)
  // A single-root GM patch slows the entire pick transient at low keys.
  // Report an estimate only for this verified bank, not for unknown keytracking.
  const ref=inst.singleSampleGuitars?.includes(preset?.program)&&preset.bank===0&&t.kind==='guitar'&&reference(inst,preset.bank,preset.program)
  if(ref?.rootKeys?.length===1&&ref.attackMs?.[0]>0&&clock){
    let short=0,example
    for(const n of t.notes){
      if(bent(n))continue
      const ms=(clock.seconds(n.start+n.duration)-clock.seconds(n.start))*1000
      const estimated=ref.attackMs[0]*2**((ref.rootKeys[0]-n.key)/12)
      if(ms<estimated){short++;example??=`MIDI ${n.key} 音长 ${Math.round(ms)} ms，降速采样起音估计 ${Math.round(estimated)} ms`}
    }
    if(short)warn('slow-attack',`${short} 个音可能未充分起响（${example}）；请对照断奏采样或调整止音。`)
  }
  for(const n of t.notes){
    const at=`${n.start} tick：${id} ${t.transpose?'移调后':''}实响 MIDI ${n.key}`
    if(n.key<lo||n.key>hi)error('range',`${at} 超出 ${lo}–${hi}`,n.key)
    else if(mapped&&!mapped.has(n.key))error('unmapped',`${at} 无映射（空键）`,n.key)
  }
}

async function checkTrack(track,ctx,error,warn){
  const {signal,workspace,end,clock,catalog,vocalMode,selectedOnly,clips,rigs}=ctx
  if(!Object.hasOwn(kinds,track.kind))error('type','未知轨道类型')
  const id=track.kind==='vocal'?(vocalMode==='a2'?'a2':'builtin'):track.kind==='audio'?'builtin':String(track.instrument||'builtin').toLowerCase()
  const inst=catalog.instruments.find(x=>x.id===id)
  const check=(code,fn)=>{try{return fn()}catch(e){error(code,e)}}
  check('mix',()=>{number(track.gain??0,-60,12,'增益');number(track.pan??0,-1,1,'声像');checkedPoints(track.automation??[],end,-120,24);effects(track.fx)})
  if(track.rig!=null)try{
    await rigs(JSON.stringify(track.rig),async()=>{await prepareRig(track.rig,workspace,signal)})
  }catch(e){abort(signal);error('rig',e)}
  for(const [i,c] of (track.clips??[]).entries()){
    abort(signal)
    try{
      if(!workspace)throw Error('工程音频片段须提供受信任工作区')
      await clips(c.path,()=>media(c.path,workspace))
      number(c.start,0,end-1,'片段起点');number(c.length,.001,1800,'素材时长');number(c.offset??0,0,86400,'偏移')
      number(c.gain??0,-60,12,'片段增益');number(c.fadeIn??0,0,c.length,'淡入');number(c.fadeOut??0,0,c.length,'淡出')
      if(clock&&clock.seconds(c.start)+c.length>clock.seconds(end)+.001)throw Error('片段超出工程长度')
    }catch(e){abort(signal);error('clip',`音频片段 ${i+1}：${e.message}`)}
  }
  const frozen=track.externalVocal!==undefined&&id==='a2'
  if(track.pendingSinger!==undefined){
    check('pending-singer',()=>validateExternal(track))
    if(id==='a2'&&track.notes?.length){
      error('pending-singer',`「${track.name}」${track.pendingSinger} 待回录，请先绑定外部干声 WAV，或改用导音`)
      return
    }
  }
  if(track.externalVocal!==undefined){
    if(frozen){
      try{
        await verifiedExternal(workspace,ctx.project,track,signal)
        const {duration,offsetSeconds}=track.externalVocal
        if(offsetSeconds<0||clock&&duration+offsetSeconds>clock.seconds(end)+1/RATE)warn('external-trim','干声超出时间轴的部分会裁去，源文件不变')
      }catch(e){abort(signal);error('external-vocal',e)}
    }else{
      check('external-vocal',()=>validateExternal(track))
      if(externalStatus(ctx.project,track)==='stale')warn('external-stale','外部干声已过期，本次未使用旧录音')
    }
  }
  const t=frozen?track:check('performance',()=>performanceTrack(track,id,inst,[]))??{...track,transpose:0}
  if(!t.notes?.length){
    if(!t.clips?.length)warn('empty','空轨：没有音符或音频片段')
    if(selectedOnly||!t.instrument||['vocal','audio'].includes(t.kind))return
  }
  let frames=0
  const notes=[]
  for(const [i,n] of (t.notes??[]).entries()){
    if(!n||![n.start,n.duration,n.key,n.velocity].every(Number.isInteger)||n.start<0||n.duration<1||n.start+n.duration>end||n.velocity<1||n.velocity>127){
      error('note',`音符 ${i+1} 的位置、音长、音高或力度无效`);continue
    }
    if((!inst||id==='a2')&&(n.key<0||n.key>127))error('range',`${n.start} tick：实响 MIDI ${n.key} 超出 0–127`,n.key)
    check('curve',()=>{
      checkedPoints(n.bend??[],n.duration,-1200,1200);number(n.tail_cents??0,-1200,1200,'尾音')
      if(inst?.engine==='sfz'&&n.bend?.length&&(n.bend.some(([x],i)=>i&&x<=n.bend[i-1][0])||clock&&clock.curve(n.bend,n.start).length>4096))
        throw Error(`${n.start} tick：兼容 SFZ 弯音点须递增，含变速插值最多 4096 点`)
    })
    if(clock)frames+=clock(n.start+n.duration)-clock(n.start)
    notes.push(n)
  }
  if(clock&&frames>Math.max(300*RATE,clock(end)*(['sfz','salamander'].includes(inst?.engine)?96:100)))error('density','声部发声总时长异常，请分轨')
  if(!frozen)await instrument({...t,notes},id,inst,ctx,error,warn)
}

export async function preflight(p,{catalog,workspace,signal,vocalMode='guide',tracks,mode='mix',selectedOnly=false}={}){
  abort(signal)
  const errors=diagnostics(128),warnings=diagnostics(64),error=errors.forTrack()
  let rows=[],end=Infinity,clock
  if(!['guide','a2','off'].includes(vocalMode))error('vocalMode','vocalMode 须为 a2、guide 或 off')
  try{
    if(!Array.isArray(p?.tracks)||!p.tracks.length||p.tracks.length>64)throw Error('工程需 1 至 64 轨')
    rows=selectedOnly?selectTracks(p,{mode,tracks,vocalMode}):p.tracks
  }catch(e){error('selection',e)}
  try{
    end=number(p.beats,1,12,'每小节拍数')*number(p.bars,1,2048,'小节数')*480
    clock=clockFor(p,end)
    number(p.master??0,-60,12,'总增益')
    if(clock(end)>1800*RATE||clock(end)*8*rows.length>16*1024**3)error('size','工程超过 30 分钟或所检轨道缓存超过 16 GiB，请减少轨道')
  }catch(e){error('project',e)}
  catalog??=await discover(workspace)
  if(!catalog.ffmpeg)error('ffmpeg','本机未找到 FFmpeg')
  const ctx={project:p,catalog,workspace,signal,vocalMode,selectedOnly,end,clock,sources:memo(),clips:memo(),rigs:memo()}
  for(const t of rows){
    abort(signal)
    const fail=errors.forTrack(t)
    try{await checkTrack(t,ctx,fail,warnings.forTrack(t))}catch(e){abort(signal);fail('track',e)}
  }
  abort(signal)
  return {ok:!errors.count,errors:errors.list(),warnings:warnings.list(),checked:rows.length,errorCount:errors.count,warningCount:warnings.count}
}
