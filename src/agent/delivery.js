import {stat} from 'node:fs/promises'
import {join} from 'node:path'
import {assert,resolveTrack,rangeOf} from './score.js'
import {end,sec} from './base.js'
import {exportScore,importScore} from './formats/index.js'
import {cleanFormats} from './library.js'
import {backingOf,verifyAsset} from './assets.js'

export async function exportBacking(w,p,path,signal){
  if(path==='')return ''
  if(path!=null)return w.input(path,/\.(wav|mp3|flac|m4a|ogg)$/i)
  const file=backingOf(p)
  if(file)return verifyAsset(w,p,p.tracks.find(t=>t.backing).assetId,signal)
  assert(!p.tracks.some(t=>t.backing&&!t.mute),'伴奏存在偏移、剪裁或淡化，不能直接关联原件。请先渲染对齐版再指定 backingPath，或传空字符串明确省略。')
}

// Deliberately local. Never scan other titles, render or require a synthesizer here.
export function scoreCheck(p,a={}){
  const range=rangeOf(p,a.range),tracks=a.track?[resolveTrack(p,a.track)]:p.tracks
  const counts={},examples=[],stats=[];let total=0
  for(const t of tracks){
    const last=new Map(),seen=new Set(),source=t.instrument,limits=source==='abpl'?[28,64]:source==='agml'?[40,76]:source?.startsWith('pianoteq')?[21,108]:null
    let low=128,high=-1,count=0
    function report(code,n){counts[code]=(counts[code]||0)+1;if(examples.length<Math.min(25,a.limit??8))examples.push({code,track:t.id,name:t.name,note:n.id,tick:n.start,bar:1+Math.floor(n.start/(p.beats*480)),key:n.key})}
    for(const n of t.notes){
      if(n.start>=range[1])break
      if(n.start+n.duration<=range[0])continue
      count++;total++;low=Math.min(low,n.key);high=Math.max(high,n.key)
      const pair=n.start*128+n.key,lane=t.kind==='vocal'?'v':n.key
      if(seen.has(pair))report('duplicateOnset',n)
      else if(n.start<(last.get(lane)||0)&&t.kind!=='drums')report(t.kind==='vocal'?'vocalOverlap':'samePitchOverlap',n)
      const sounding=n.key+(t.transpose||0)
      if(sounding<0||sounding>127||limits&&(sounding<limits[0]||sounding>limits[1]))report('instrumentRange',n)
      if(t.kind==='vocal'&&!n.lyric?.trim())report('missingLyric',n)
      seen.add(pair);last.set(lane,Math.max(last.get(lane)||0,n.start+n.duration))
    }
    stats.push({track:t.id,kind:t.kind,name:t.name,notes:count,range:count?[low,high]:null})
  }
  return {id:p.id,revision:p.revision,total,counts,examples,tracks:stats,scope:'仅检查当前谱面；不改写、不查重、不试听。'}
}
export async function finishFiles(w,p,m,a,settings,guard,targetDir){
  let verification
  const formats=cleanFormats(a.formats??settings.formats),report=scoreCheck(p),files=[],warnings=[],skipped=[],errors=[]
  assert(report.total||p.tracks.some(t=>t.clips.length),'工程为空，请先写入音符或导入现有乐谱。')
  const sung=p.tracks.some(t=>t.kind==='vocal'&&t.notes.some(n=>n.lyric?.trim()&&n.lyric!=='-'))
  const dir=targetDir??w.folder(join(m.dir,'交付',`v${p.revision}-${crypto.randomUUID().slice(0,10)}`))
  for(const format of formats){
    guard()
    if(!sung&&['lrc','txt'].includes(format)){skipped.push(`${format}: 无唱词`);continue}
    if(format==='svip3'&&!p.tracks.some(t=>t.kind==='vocal'&&t.notes.length)){skipped.push('svip3: 无演唱轨');continue}
    try{
      const backingPath=format==='svip3'?await exportBacking(w,p,a.backingPath):undefined
      const result=await exportScore(p,{dir,format,backingPath});assert((await stat(result.path)).size>0,'输出为空')
      if(format==='svip3'){
        verification=result.verification
        if(!verification?.ok)errors.push({format,error:'SVIP3 回读未通过，保留文件供复核'})
      }
      if(format==='eamusic'){
        const back=await importScore(result.path)
        assert(back.id===p.id&&back.tracks.length===p.tracks.length&&back.tracks.every((t,i)=>t.notes.length===p.tracks[i].notes.length),'工程重读校验失败')
      }
      files.push(result.path);warnings.push(...result.warnings)
    }catch(e){errors.push({format,error:e.message})}
  }
  guard()
  const incomplete=errors.length||skipped.length&&a.formats?.length
  return {id:p.id,revision:p.revision,title:p.title,action:'finish',format:'files',created:Date.now(),status:incomplete?(files.length?'partial':'failed'):files.length?'done':'skipped',files,path:files[0]||null,skipped,errors,checks:report.counts,warnings:[...new Set(warnings)].slice(0,10),duration:sec(p,end(p)),rendered:false,verification,vocalSynthesized:false}
}
// Preserve every query, even if a large bank would otherwise crowd out later
// results. Return one usable hit per term before giving any term a second hit.
function compactBatch(value,budget){
  const out={batch:true,truncated:true,hint:'每词单独续查，next 为该词的 offset。',items:value.items.map(({query,total,offset,next})=>({query,total,offset,next,items:[]}))}
  for(const [i,row] of out.items.entries())if(value.items[i].items.length)row.next=row.offset
  const size=()=>JSON.stringify(out).length
  if(size()>budget){
    out.hint='按输入顺序编号，next 是该词的 offset。'
    out.items.forEach((row,i)=>{delete row.query;row.index=i})
  }
  for(let n=0;n<Math.max(...value.items.map(q=>q.items.length));n++){
    for(const [i,row] of out.items.entries()){
      const q=value.items[i],hit=q.items[n]
      if(!hit||row.items.length!==n)continue
      const old=row.next
      row.next=n+1===q.items.length?q.next:q.offset+n+1
      row.items.push(hit)
      if(size()>budget){
        row.items[n]={id:hit.id,bank:hit.bank,program:hit.program,kinds:hit.kinds,available:hit.available}
        if(size()>budget){row.items.pop();row.next=old}
      }
    }
  }
  return JSON.stringify(out)
}
// Drop extra candidates before dropping any query. The default budget should
// still leave one playable ID and its bank/program per instrument.
function compactPrepare(value,budget){
  const {environment:e,items}=value
  const out={...value,truncated:true,items:items.map(row=>({...row,items:row.items.slice(0,1),next:row.items.length>1?1:row.next}))}
  const fit=()=>JSON.stringify(out).length<=budget
  if(!fit()){
    out.environment={ffmpeg:e.ffmpeg,a2:e.a2,sfzEngine:e.sfzEngine,partial:e.partial,sdkReady:e.sdkReady,sdkError:e.sdkError}
    out.hint='每词只列首选；更多用 sources。rawRmsDb 为原采样抽测，非成品；partial 为部分解析。可用不代表实录、获授权或已试听。'
    for(const row of out.items)row.items=row.items.map(({id,name,bank,program,kinds,mappedRange,testedRange,available,limitations,audit,rawRmsDb,keyAliases,capabilities,referenceStatus})=>({id,name,bank,program,kinds,mappedRange,testedRange,available,keyAliases,capabilities,referenceStatus,limitations:limitations?.slice(0,88),rawRmsDb:audit?.levels?.rmsDbFS??rawRmsDb}))
  }
  if(!fit())delete out.sdk
  if(!fit()){
    delete out.defaults;delete out.drumAliases
    out.items=items.map(({query,items:[v]})=>({query,items:v?[{id:v.id,bank:v.bank,program:v.program,kinds:v.kinds,available:v.available}]:[]}))
  }
  if(!fit())out.items.forEach((r,i)=>{r.index=i;delete r.query})
  if(!fit())out.items.forEach(r=>{if(r.items[0])delete r.items[0].kinds})
  if(!fit())out.items.forEach(r=>{if(r.items[0])r.items=[{id:r.items[0].id}]})
  return fit()?JSON.stringify(out):JSON.stringify({truncated:true,hint:'请拆分查询'})
}
// Ordinary tool replies are projections, never edits to cached job objects. UI
// callers and SDK code continue to receive the complete Workspace result.
function responsePage(rows,args,budget,meta,initial=12){
  const total=meta.total??rows.length,offset=Math.min(total,args.offset??0)
  const page={...meta,total,offset,items:[],next:null,truncated:false}
  for(const item of rows.slice(offset,offset+(args.limit??initial))){
    page.items.push(item)
    if(JSON.stringify(page).length>budget-24){page.items.pop();break}
  }
  const end=offset+page.items.length
  if(end<total){
    page.truncated=true
    if(end>offset)page.next=end
    else page.hint='单项超出返回预算；请提高预算后重查。'
  }
  return page
}
function versionReply(value,args,budget){
  // Workspace supplies newest first (up to 100). A previously budgeted
  // response may already have a total larger than the rows in memory.
  const rows=Array.isArray(value)?value:value.items
  if(!Array.isArray(rows))return value
  if(Array.isArray(value)&&args.offset==null&&args.limit==null&&
     (args.full||rows.length<=6)&&JSON.stringify(value).length<=budget)return value
  const items=args.full?rows:rows.map(({revision,label,manual,updated})=>({revision,label,manual,updated}))
  return responsePage(items,args,budget,{total:value.total??rows.length,
    ...(args.full?{}:{hint:'文件明细用 versions options:{full:true,offset,limit}。'})},args.full?100:6)
}
function projectReply(value,action){
  if(!Array.isArray(value.tracks))return value
  const out={...value}
  if(action==='snapshot'){
    // A snapshot does not itself change the score. Keep the handle, not a
    // fresh dump of every instrument, marker and channel setting.
    out.trackCount=value.tracks.length
    const singers=value.tracks.filter(t=>t.kind==='vocal')
    if(singers.length)out.vocals=singers
    delete out.tracks;delete out.markers;delete out.tempo
  }else{
    out.tracks=value.tracks.map(t=>{
      const row={...t}
      for(const key of ['locked','mute','solo'])if(row[key]===false)delete row[key]
      if(row.protected===0)delete row.protected
      if(row.clips===0&&row.kind!=='audio')delete row.clips
      if(row.notes===0&&row.kind==='audio')delete row.notes
      if(row.sourcePolicy?.silentKeys?.length){
        const {silentKeys,...policy}=row.sourcePolicy
        row.sourcePolicy={...policy,silentKeyCount:silentKeys.length}
      }
      return row
    })
    if(Array.isArray(out.outputs)&&out.outputs.length>1){
      out.outputsTotal=out.outputs.length;out.outputs=out.outputs.slice(0,1)
      out.hint='仅列最新输出；get options:{full:true} 查近期版本。'
    }
    if(!out.tempo?.length)delete out.tempo
    if(!out.markers?.length)delete out.markers
  }
  if(out.rebind&&Array.isArray(out.notices))out.notices=out.notices.filter(n=>n!==out.rebind)
  if(Array.isArray(out.warnings))out.warnings=[...new Set(out.warnings)]
  out.compact=true
  return out
}
function outputReply(value,budget){
  // Only fold identical fields. In particular a saved render's ready flag
  // can differ from current delivery eligibility after another revision.
  const out={...value,result:{...value.result}},r=out.result
  for(const k of ['id','revision','title','action','format'])if(r[k]===out[k])delete r[k]
  if(r.path&&r.files?.length===1&&r.files[0]===r.path)delete r.files
  if(out.delivery){
    const d=out.delivery={...out.delivery}
    for(const k of ['id','revision'])if(d[k]===out[k])delete d[k]
    if(r.path&&d.path===r.path)delete d.path
    for(const k of ['duration','scope','ready'])if(d[k]===r[k])delete r[k]
  }
  if(r.path&&out.analysis?.path===r.path){out.analysis={...out.analysis};delete out.analysis.path}
  out.compact=true
  const fits=()=>JSON.stringify(out).length<=budget
  if(fits())return out
  // Give oversized arrays a real read-only continuation, never a request to
  // rerender. Retain warnings, attributions, errors and vocal facts last.
  out.hint='明细用 job(jobId,options:{part,offset,limit})；完整测量见 report（如有）。'
  out.truncated=true
  for(const key of ['sections','levels','findings','files','notices','warnings','errors']){
    const parent=Array.isArray(out[key])?out:r
    if(!Array.isArray(parent[key])||!parent[key].length)continue
    const rows=parent[key]
    out[key+'Total']=rows.length
    parent[key]=[]
    if(key==='notices'){
      // A guide and a real recording must remain distinguishable even if
      // the first track's license alone consumes the budget.
      const voices=[...new Set(rows.map(n=>n?.engine).filter(e=>['guide','external-vocal','a2'].includes(e)))]
      if(voices.length)out.vocalEngines=voices
    }
    if(!fits())continue
    for(const row of rows){parent[key].push(row);if(!fits()){parent[key].pop();break}}
    return out
  }
  return out
}
function failedReply(value,budget){
  const out={...value,preflight:{...value.preflight},truncated:true,hint:'job(jobId,options:{part:"errors" 或 "warnings",offset,limit})'}
  for(const key of ['warnings','errors']){
    const rows=value.preflight[key]
    if(!Array.isArray(rows))continue
    out.preflight[key+'Total']=rows.length;out.preflight[key]=[]
    if(JSON.stringify(out).length>budget)continue
    for(const row of rows){out.preflight[key].push(row);if(JSON.stringify(out).length>budget){out.preflight[key].pop();break}}
    return out
  }
  return out
}
function toolReply(value,args,budget){
  if(!value||typeof value!=='object')return value
  if((value.action==='transcribeBand'&&value.result?.analysisId)||(args.action==='bandSummary'&&value.tracks&&value.analysisId)){
    const r=value.result||value
    const {analysisId,id,revision,duration,device,requestedDevice,tracks,cache,gridChanged,report,tempoCandidates,limitations}=r
    const compact={analysisId,id,revision,duration,device,requestedDevice,tracks,cache,gridChanged,report,tempoCandidates,limitations,
      mode:r.mode,stem:r.stem,parts:r.parts,
      stems:r.stems?.map(x=>x.stem),stemDir:r.stems?.[0]?.path?.replace(/[\\/][^\\/]+$/,''),written:false}
    if(JSON.stringify(compact).length>budget-450){delete compact.tempoCandidates;delete compact.limitations;delete compact.report;compact.truncated=true}
    return value.result?{...value,result:compact}:compact
  }
  // A run returns user-selected data. Never treat its keys as render fields.
  // Large values are already stored as {ref,size,path} by the runtime.
  if(args.action==='run'||value.action==='run'){
    if(JSON.stringify(value).length<=budget)return value
    const {id,revision,status,jobId,action,written,rebind,error,errorCode,result,files,report,timedOut,progress}=value
    const out={id,revision,status,jobId,action,written,rebind,error,errorCode,result,files,report,timedOut,progress,truncated:true}
    if(JSON.stringify(out).length>budget&&Array.isArray(files)){
      out.fileCount=files.length;out.files=[]
      for(const f of files){out.files.push(f);if(JSON.stringify(out).length>budget){out.files.pop();break}}
    }
    return out
  }
  if(args.action==='versions')return versionReply(value,args,budget)
  if(args.action==='job'&&args.part){
    const {id,revision,status,jobId,action,error,timedOut}=value,part=args.part
    const rows=value[part]??value.result?.[part]??value.preflight?.[part]
    return responsePage(Array.isArray(rows)?rows:[],args,budget,{id,revision,status,jobId,action,error,timedOut,part,
      ...(['levels','sections'].includes(part)&&{units:value.units,report:value.report})})
  }
  if(value.jobId&&value.preflight?.ok===false&&JSON.stringify(value).length>budget)return failedReply(value,budget)
  if(args.full===true&&JSON.stringify(value).length<=budget)return value
  if(!args.full&&['get','edit','snapshot','import'].includes(args.action))return projectReply(value,args.action)
  if(['render','job','export','exportSvip'].includes(args.action)&&value.jobId&&
     ['render','export'].includes(value.action)&&value.result?.path)return outputReply(value,budget)
  return value
}
// Never slice a serialized JSON document through the middle of a note, a path or a surrogate pair.
export function compact(value,budget=6000,args){
  if(args)value=toolReply(value,args,budget)
  if(typeof value==='string')return value.length<=budget?value:value.slice(0,budget-40)+'\n[文本超限，请按需读取对应章节]'
  const text=JSON.stringify(value);if(text.length<=budget)return text
  if(value.workspace&&value.analysis?.models&&value.singers){
    const {workspace,analysis,singer,singers,render,boundary,guides,next}=value
    const out={workspace:{ready:workspace.ready},singer,singers:singers.slice(0,3),render,boundary,guides,next,truncated:true,
      analysis:{...analysis,models:analysis.models.slice(0,1),modelCount:analysis.models.length,modelDirectories:undefined}}
    if(JSON.stringify(out).length>budget){delete out.singers;out.analysis.models=[]}
    if(JSON.stringify(out).length<=budget)return JSON.stringify(out)
  }
  if(value.environment&&Array.isArray(value.items))return compactPrepare(value,budget)
  if(value.status&&value.summary&&value.sampleCount!=null){
    const {id,status,summary,preset,range,rootKeys,sampleCount,velocityLayers,roundRobin,maxLayers,warnings,measurements}=value
    const info={id,status,summary,preset,range,rootKeys:rootKeys?.slice(0,20),sampleCount,velocityLayers,roundRobin,maxLayers,warnings:warnings?.slice(0,3),truncated:true,hint:'指定 keys 查询具体键的测量。'}
    if(measurements)info.measurements={method:measurements.method,keys:[]}
    for(const row of measurements?.keys||[]){info.measurements.keys.push(row);if(JSON.stringify(info).length>budget){info.measurements.keys.pop();break}}
    if(JSON.stringify(info).length<=budget)return JSON.stringify(info)
  }
  if(value.batch===true&&Array.isArray(value.items))return compactBatch(value,budget)
  const out=Array.isArray(value)?{items:[...value],total:value.length}:{...value}
  out.truncated=true;out.hint='结果已精简；使用 offset/limit、track、range 或单项 ID 查询。'
  // Preserve the actual local file handles and their provenance even at the
  // minimum response budget. An empty page with next=offset would never advance.
  if(out.scoreSource&&out.rangeSeconds&&(out.visual||out.audition)){
    const {id,revision,track,scoreSource,analysisId,sourceProjectId,sourceWarning,rangeSeconds,path,visual,audition,summary,items=[],total,offset=0}=out
    const small={id,revision,track,scoreSource,analysisId,sourceProjectId,sourceWarning,rangeSeconds,path,
      visual:visual&&{path:visual.path,error:visual.error},truncated:true,total,offset}
    if(audition){
      const {clips,missing,ab,relativeRmsDb}=audition
      small.audition={measured:audition.measured,listened:false,judged:false,uploaded:false,relativeRmsDb,ab,
        clips:clips.map(({key,kind,path,rmsDb,lufs})=>({key,kind,path,rmsDb,lufs})),missing}
    }
    const fits=()=>JSON.stringify(small).length<=budget
    if(!fits()&&small.audition){
      small.audition.missing=audition.missing.map(({key})=>key)
      small.audition.clipCount=audition.clips.length
      small.hint='按 tracks 缩小试听范围；仅测量，未验听。'
      while(!fits()&&small.audition.clips.length)small.audition.clips.pop()
    }
    if(fits()){
      if(summary){small.summary=summary;if(!fits())delete small.summary}
      if(items.length){
        small.items=[];small.columns=out.columns;small.next=offset+items.length<total?offset+items.length:null
        for(const item of items){small.items.push(item);if(!fits()){small.items.pop();break}}
        if(small.items.length<items.length)small.next=small.items.length?offset+small.items.length:null
        if(!small.items.length){delete small.columns;small.hint='明细未展开；可单独指定 detail 和范围，关闭试听和绘图。'}
      }
      if(!fits())delete small.summary
      if(fits())return JSON.stringify(small)
    }
  }
  if(out.jobId&&out.report)out.hint='完整测量见 report。levels=[轨名,RMS,峰值] dBFS，不含总推子；sections=[段名,起始秒,RMS]。'
  if(out.files?.length&&out.jobId){out.fileCount=out.files.length;out.files=out.files.filter(f=>!/[\\/]分轨[\\/]/.test(f))}
  if(out.result?.analysisId){out.analysisId=out.result.analysisId;out.summary=out.result.summary}
  const keys=['examples','markers','tempo','automation','clips','warnings','notices','outputs','matches','windows','tracks','items','notes','conflicts','sections','levels','findings','errors','issues']
  for(const key of keys){
    if(!Array.isArray(out[key]))continue
    const rows=out[key];let keep=rows.length
    while(keep>0&&JSON.stringify(out).length>budget-50){keep=keep>1?Math.ceil(keep/2):0;out[key]=rows.slice(0,keep)}
    if(keep!==rows.length){out[key+'Total']??=rows.length;if(key==='items'||key==='notes')out.next=(out.offset||0)+keep}
    if(JSON.stringify(out).length<=budget)return JSON.stringify(out)
  }
  const fields=['id','revision','title','status','jobId','file','script','written','events','duration','checks','path','files','delivery','current','total','offset','next','error','conflictsTotal','truncated','hint','report','directory','analysis','cacheHits','fileCount','ok','errorCount','warningCount','checked','rebind']
  const base=Object.fromEntries(fields.filter(k=>out[k]!=null).map(k=>[k,out[k]]))
  for(const k of ['analysisId','assetId','trackId','backingPath','vocalSynthesized','scoreVerified','backingLinked','summary','errorCode','stage','device','timedOut','progress','elapsedSeconds','estimatedRemainingSeconds','completedChunks','totalChunks','reusedChunks','fallbackReason','portable']){
    const v=out[k]??out.result?.[k];if(v!=null)base[k]=v
  }
  if(base.summary&&JSON.stringify(base).length>budget)delete base.summary
  if(out.result?.path)base.path=out.result.path
  const check=out.verification??out.result?.verification
  if(check)base.verification={ok:check.ok,velocityUnmapped:check.velocityUnmapped,voiceUnmapped:check.voiceUnmapped,pitchPoints:check.pitchPoints,errors:check.errors?.slice(0,2)}
  if(out.saved?.latestFullMix)base.saved={latestFullMix:out.saved.latestFullMix}
  if(out.noticesTotal)base.noticesTotal=out.noticesTotal
  if(JSON.stringify(base).length>budget)delete base.files
  if(JSON.stringify(base).length>budget&&base.delivery){const {ready,scope,path,revision,next,blockers}=base.delivery;delete base.path;base.delivery={ready,scope,path,revision,next,blockers:blockers?.slice(0,1)}}
  return JSON.stringify(base).length<=budget?JSON.stringify(base):JSON.stringify({truncated:true,hint:out.hint,...(out.rebind&&{rebind:out.rebind,id:out.id,revision:out.revision})})
}
