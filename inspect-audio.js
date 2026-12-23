// Read local, already existing recordings only. Never render a substitute singer,
// publish a mix, change the export shelf or send an excerpt to a model here.
import {join} from 'node:path'
import {assert,resolveTrack} from './score.js'
import {verifyAsset} from './assets.js'
import {verifiedExternal} from './external.js'
import {history} from './release.js'
import {analyze,compare,ff,input,media,RATE} from './render/audio.js'

const samples=s=>Math.round(s*RATE)
const fileType=/\.(wav|flac|mp3|ogg|m4a)$/i
const role=(p,t)=>p.assets?.find(x=>x.id===t.assetId)?.role

function currentMix(w,sid,m,p,clock){
  return history(w.state(sid),m).find(r=>r.id===p.id&&r.revision===p.revision&&
    ['render','export'].includes(r.action)&&r.ready!==false&&['full','guidePreview'].includes(r.scope)&&
    r.range?.[0]===0&&r.range[1]===clock.end&&fileType.test(r.path))
}

async function recording(ctx,key){
  const {p,evidence:e,w,signal,clock,mix}=ctx
  if(key==='render'){
    assert(mix,'当前修订没有可用的整曲渲染')
    const guide=mix.guideOnly||mix.scope==='guidePreview'||mix.notices?.some(x=>x.engine==='guide')
    return {kind:guide?'guide-mix':'rendered-mix',parts:[{file:await media(mix.path,w.root),start:0,length:clock.duration}]}
  }
  if(['source','vocal','backing'].includes(key)&&e?.[key]){
    const kind={source:'analysis-source',vocal:'reference-vocal',backing:'analysis-backing'}[key]
    return {kind,parts:[{file:e[key],start:0,length:e.report?.duration||clock.duration}]}
  }
  let t
  if(['source','vocal','backing'].includes(key)){
    const candidates=p.tracks.filter(t=>t.kind==='audio'&&(key==='backing'?t.backing:role(p,t)===(key==='source'?'reference':'vocalReference')))
    assert(candidates.length===1,'无唯一对应素材；可用音频轨 ID 指定')
    t=candidates[0]
  }else t=resolveTrack(p,key)
  if(t.kind==='vocal'){
    assert(t.externalVocal,'尚未绑定实际歌声；不会用导音充当实唱')
    const file=await verifiedExternal(w.root,p,t,signal),x=t.externalVocal
    return {kind:'bound-vocal',singerLabel:x.singer,track:t.id,parts:[{file,start:x.offsetSeconds,length:x.duration}]}
  }
  assert(t.kind==='audio','该轨没有可截取的真实录音；先渲染再指定 render')
  const verified=t.assetId&&await verifyAsset(w,p,t.assetId,signal),parts=[]
  for(const c of t.clips){
    const start=clock.seconds(c.start)
    if(start+c.length<=ctx.lo||start>=ctx.hi)continue
    const file=await media(c.path,w.root)
    assert(!verified||verified===file,'轨道片段与登记的源音频不一致')
    parts.push({...c,file,start})
    assert(parts.length<=16,'区间内片段过多，请缩小试听范围')
  }
  const kind=t.backing?'project-backing':role(p,t)==='vocalReference'?'reference-vocal':role(p,t)==='reference'?'project-reference':'project-audio'
  return {kind,track:t.id,mutedInMix:!!t.mute,parts}
}

// Pre-fader solo: preserve source trim, signed placement, clip gain and fades.
// Pad missing head/tail so all excerpts share exactly the same project zero.
async function excerpt(ctx,entry,index){
  const {dir,lo,hi,signal,w}=ctx,frames=samples(hi)-samples(lo)
  const args=[],graph=[],labels=[]
  for(const c of entry.parts){
    const skip=Math.max(0,samples(lo)-samples(c.start)),delay=Math.max(0,samples(c.start)-samples(lo))
    const take=Math.min(frames-delay,samples(c.length)-skip)
    if(take<=0)continue
    const i=labels.length
    // Seek close to late windows of long wave recordings. A whole-second
    // preroll keeps resampling phase and sample-accurate trim consistent.
    const seek=/\.wav$/i.test(c.file)&&!c.fadeIn&&!c.fadeOut?Math.max(0,Math.floor(skip/RATE)-1):0
    if(seek)args.push('-ss',String(seek))
    args.push(...input(c.file))
    const trim=skip-seek*RATE
    const filters=[`aresample=${RATE}`,'aformat=sample_fmts=fltp:channel_layouts=stereo',
      `atrim=start_sample=${samples(c.offset||0)}:end_sample=${samples(c.offset||0)+trim+take}`,'asetpts=PTS-STARTPTS']
    if(c.gain)filters.push(`volume=${c.gain}dB`)
    if(c.fadeIn)filters.push(`afade=t=in:ns=${Math.max(1,samples(c.fadeIn))}`)
    if(c.fadeOut)filters.push(`afade=t=out:ss=${samples(c.length-c.fadeOut)}:ns=${Math.max(1,samples(c.fadeOut))}`)
    if(trim)filters.push(`atrim=start_sample=${trim}`,'asetpts=PTS-STARTPTS')
    if(delay)filters.push(`adelay=${delay}S:all=1`)
    labels.push(`[c${i}]`);graph.push(`[${i}:a:0]${filters.join(',')}[c${i}]`)
  }
  assert(labels.length,'录音与所选区域无交集')
  const sum=labels.length>1?`amix=inputs=${labels.length}:normalize=0,`:''
  graph.push(`${labels.join('')}${sum}apad=whole_len=${frames},atrim=end_sample=${frames}[out]`)
  const path=join(dir,`clip-${index+1}.wav`)
  await ff([...args,'-filter_complex',graph.join(';'),'-map','[out]','-map_metadata','-1','-c:a','pcm_f32le',path],signal)
  const {duration,rmsDb,peakDb,lufs,truePeakDb,silent,clipping,frames:actual}=await analyze(path,{workspace:w.root,signal})
  assert(actual===frames,'试听片段未能对齐指定区间')
  const {parts,...source}=entry
  return {...source,path,duration,rmsDb,peakDb,lufs,truePeakDb,silent,clipping}
}

export async function auditionLocal(ctx){
  const {a,p,w,m,sid,clock,evidence:e,t,signal,verify}=ctx
  const mix=currentMix(w,sid,m,p,clock)
  const auto=[]
  for(const [key,assetRole] of [['source','reference'],['vocal','vocalReference'],['backing','backing']]){
    if(e?.[key]||p.tracks.some(q=>q.kind==='audio'&&(key==='backing'?q.backing:role(p,q)===assetRole)))auto.push(key)
  }
  if(t?.externalVocal)auto.push(t.id)
  if(mix)auto.push('render')
  if(t?.kind==='audio'&&a.track)auto.splice(0,auto.length,t.id)
  else if(!auto.length&&t?.kind==='audio')auto.push(t.id)
  const keys=a.tracks??auto
  assert(Array.isArray(keys)&&(!a.tracks||keys.length)&&keys.length<=6&&keys.every(k=>typeof k==='string'&&k.trim())&&new Set(keys).size===keys.length,'tracks 需 1–6 个不同轨名、ID 或 source/vocal/backing/render')
  const clips=[],missing=[]
  for(const [index,key] of keys.entries()){
    verify()
    try{
      const entry=await recording({...ctx,mix},key)
      verify()
      clips.push({key,...await excerpt(ctx,entry,index)})
    }catch(err){verify();missing.push({key,reason:err.message.slice(0,300)})}
  }
  if(!keys.length)missing.push({reason:'无可用录音；可指定项目音频轨，或先绑定干声/生成当前修订的整曲试听'})
  const vocal=clips.find(c=>c.kind==='bound-vocal')||clips.find(c=>c.kind==='reference-vocal')
  const backing=clips.find(c=>c.kind.endsWith('-backing'))
  const out={clips,missing,measured:clips.length>0,listened:false,judged:false,uploaded:false,
    boundVocalIncluded:clips.some(c=>c.kind==='bound-vocal'),
    scope:'本地原录音/片段推子前独听（含静音参考轨）或已有整曲渲染；响度非最终混音平衡。'}
  if(vocal?.rmsDb!=null&&backing?.rmsDb!=null)out.relativeRmsDb={vocal:vocal.key,backing:backing.key,difference:+(vocal.rmsDb-backing.rmsDb).toFixed(3)}
  const ref=clips.find(c=>c.kind==='reference-vocal'),bound=clips.find(c=>c.kind==='bound-vocal')
  const pair=ref&&bound?[ref,bound]:clips.length===2?clips:null
  if(pair&&pair.every(c=>!c.silent)){
    verify()
    try{
      const [first,second]=pair,{path,bStart,metric,warnings}=await compare(first.path,second.path,{dir:ctx.dir,workspace:w.root,signal})
      out.ab={path,order:[first.key,second.key],bStart,metric,warnings}
    }catch(err){verify();out.ab={error:err.message.slice(0,260)}}
  }
  return out
}
