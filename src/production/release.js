import {end} from './base.js'

// Technical eligibility is scoped to this export, never a claim of user approval.
export function assess(p,record,result,{current=true,parentId,exactSeconds,purpose='preview'}={}){
  const {analysis:a,tracks=[]}=result,blockers=[],suggestions=[]
  const [from,to]=record.range,whole=from===0&&to===end(p)
  const active=p.tracks.filter(t=>!t.mute&&(t.notes.length||t.clips.length))
  const missing=active.filter(t=>!tracks.some(x=>x.id===t.id))
  const restricted=record.trackNames?.length||record.mode&&record.mode!=='mix'||missing.some(t=>t.kind==='vocal'&&record.vocalMode==='off')||active.some(t=>t.solo)&&missing.length
  const backing=record.mode==='instrumental'||record.mode==='accompaniment'||record.vocalMode==='off'&&missing.some(t=>t.kind==='vocal'||t.role==='vocal')
  const scope=parentId?'experiment':record.action==='compare'?'compare':!whole?'selection':record.trackNames?.length?'stem':backing&&!active.some(t=>t.solo)?'backing':restricted?'stem':'full'
  if(!current)blockers.push('工程已切换或更新，请核对修订')
  if(!a||!Number.isFinite(a.duration)||a.duration<=0)blockers.push('无法确认有效时长')
  if(a?.silent)blockers.push('静音')
  if(a?.clipping)blockers.push('峰值超过 0 dB，请降低增益')
  if(exactSeconds!=null&&a&&Math.abs(a.duration-exactSeconds)>.5/a.sampleRate)blockers.push(`不符合严格时长 ${exactSeconds} 秒`)
  if(scope==='full'&&missing.length)blockers.push('缺少音轨：'+missing.slice(0,4).map(t=>t.name).join('、'))
  if(scope==='full')for(const t of active){
    const row=tracks.find(x=>x.id===t.id)
    if(row?.peakDb===null)blockers.push(`音轨无声：${t.name}`)
  }
  const guide=record.notices?.some(n=>n.engine==='guide')
  if(guide)suggestions.push('导唱音仅示范旋律，不是歌声')
  const ready=!blockers.length
  return {ready,scope:guide&&scope==='full'?'guidePreview':scope,...(guide&&{guideOnly:true,vocalSynthesized:false}),current,id:p.id,revision:p.revision,path:record.path,duration:a?.duration,blockers:blockers.slice(0,6),suggestions,
    next:!ready?'review':guide?'preview-only':purpose!=='preview'||parentId?'evaluate':scope==='full'?'deliver':'check-requested-scope'}
}

// A rolling history must not evict the last usable full mix during experiments.
export function remember(state,m,record,delivery,purpose){
  const key=m.parentId||m.id,shelves=[...(state.shelves||[])],shelf={...shelves.find(x=>x.id===key),id:key}
  const scope=delivery?.scope
  if(delivery){
    if(delivery.guideOnly){record.guideOnly=true;record.vocalSynthesized=false}
    record.scope=scope;record.ready=delivery.ready;record.duration=delivery.duration
    if(delivery.ready){
      if(scope==='full')shelf.latestFullMix=record
      else if(scope==='stem'||scope==='backing')shelf.latestStem=record
      else if(scope==='experiment')shelf.latestExperiment=record
      else shelf.latestPreview=record
    }
    delete shelf.repeat;delete shelf.focus
  }else if(record.action==='finish'&&record.status==='done'&&!m.parentId)shelf.latestDelivered=record
  return {shelves:[shelf,...shelves.filter(x=>x.id!==key)].slice(0,8),outputs:[record,...state.outputs||[]].slice(0,18)}
}
const pins=['latestFullMix','latestStem','latestPreview','latestExperiment','latestDelivered']
export function pinned(s,m){
  const shelf=s.shelves?.find(x=>x.id===(m?.parentId||m?.id))
  return Object.fromEntries(pins.filter(k=>shelf?.[k]).map(k=>[k,shelf[k]]))
}
export function history(s,m){
  const recent=s.outputs||[]
  return [...recent,...Object.values(pinned(s,m)).filter(r=>!recent.some(x=>x.path===r.path))]
}
