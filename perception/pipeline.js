import fs from 'node:fs'
import {join,relative,dirname,basename} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {dataPath} from '../data-paths.js'
import {at,fitLength,uid} from '../base.js'
import {assert,applyOps,checkAddedSources} from '../score.js'
import {assets,verifyAsset,workDir,attachDerived} from '../assets.js'
import {ff,input,analyze} from '../render/audio.js'
import {chooseModel,worker,digest} from './host.js'
import {externalSinger} from '../prepare.js'

const audio=/\.(wav|mp3|flac|m4a|ogg)$/i
const write=(file,object)=>fs.writeFileSync(file,JSON.stringify(object),{flag:'wx',flush:true})
function load(file){
  const st=fs.lstatSync(file)
  assert(st.isFile()&&st.size<=96*1024*1024,'分析文件异常或超过 96 MiB')
  return JSON.parse(fs.readFileSync(file,'utf8'))
}
function fileIn(w,root,...names){
  const file=join(root,...names)
  return dataPath(w.root,relative(dataPath(w.root),file))
}
function regular(w,file,pattern){
  const path=w.input(file,pattern)
  assert(fs.lstatSync(path).isFile()&&!relative(fs.realpathSync(path),path),'不读取链接素材')
  return path
}
function lyricsFor(w,a){
  assert(!a.lyrics||!a.lyricsPath,'歌词文本和路径二选一')
  let text=a.lyrics||''
  if(a.lyricsPath){
    const path=regular(w,a.lyricsPath,/\.(lrc|srt|txt|krc|yrc)$/i)
    assert(fs.statSync(path).size<=512*1024,'歌词超过 512 KiB')
    text=fs.readFileSync(path,'utf8').replace(/^\uFEFF/,'')
  }
  assert(typeof text==='string'&&text.length<=65536&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFD]/.test(text)&&!/^krc1/.test(text),'请提供最多 65536 字符的 UTF-8 明文歌词，不支持加密 KRC')
  return text.trim()
}
async function normalize(w,path,output,signal){
  const src=regular(w,path,audio)
  await ff([...input(src),'-map','0:a:0','-map_metadata','-1','-ac','2','-ar','44100','-t','1800.1','-c:a','pcm_f32le',output],signal)
  const size=fs.statSync(output).size
  assert(size>1000&&size<=44100*8*1800+8192,'音频为空或超过 30 分钟')
}
function latest(w,m,id,p){
  const root=fileIn(w,workDir(w,m),'分析',m.id)
  if(!id){
    if(!fs.existsSync(root))return null
    const list=fs.readdirSync(root).filter(s=>/^[a-f0-9-]{36}$/.test(s)).map(s=>[s,fs.lstatSync(fileIn(w,root,s,'complete.json'),{throwIfNoEntry:false})?.mtimeMs]).filter(([,t])=>t)
    for(const [key] of list.sort((a,b)=>b[1]-a[1])){
      const row=latest(w,m,key,p)
      if(row?.sourceCurrent)return row
    }
    return null
  }
  assert(/^[a-f0-9-]{36}$/.test(id),'分析编号无效')
  const dir=fileIn(w,root,id),r=load(fileIn(w,dir,'complete.json'))
  assert(r.id===m.id&&r.analysisId===id,'分析不属于当前工程')
  const sourceCurrent=p.assets?.some(x=>x.id===r.sourceAssetId&&x.sha256===r.sourceSha256&&p.tracks.some(t=>t.assetId===x.id))||false
  return {...r,dir,sourceCurrent}
}
function artifact(w,r,key){
  if(!r?.files?.[key])return
  const info=r.files[key]
  assert(typeof info.name==='string'&&/^[a-z-]+\.(wav|json)$/.test(info.name),'无效分析产物')
  const root=key==='vocal'||key==='backing'?join(dirname(dirname(dirname(r.dir))),'分轨',r.analysisId):r.dir
  return regular(w,fileIn(w,root,info.name),/\.(json|wav)$/)
}
async function confirmFile(w,r,key,signal){
  const path=artifact(w,r,key)
  if(path)assert(await digest(path,signal)===r.files[key].sha256,`分析文件 ${key} 已变化，请重测`)
  return path
}
// A branch may observe a single inherited analysis, never apply it. Validate
// the immutable fork, not just a parent ID or coincidentally identical audio.
function inheritedEvidence(w,m,p,id){
  if(!m.parentId||m.parentId===m.id||m.id!==p.id||!Number.isSafeInteger(m.parentRevision)||m.parentRevision<1)return null
  const parent=load(w.meta(m.parentId))
  if(parent.id!==m.parentId||!Number.isSafeInteger(parent.revision)||parent.revision<m.parentRevision)return null
  if(relative(w.local(join(parent.dir,'试验',m.id)),w.local(m.dir)))return null
  const original=w.load(parent,m.parentRevision),first=w.load(m,1)
  if(!isDeepStrictEqual({...first,id:original.id,title:original.title,revision:original.revision},original))return null
  const matches=p.tracks.filter(t=>t.kind==='vocal'&&t.analysisId===id)
  if(!matches.some(t=>original.tracks.some(x=>x.id===t.id&&x.kind===t.kind&&x.analysisId===id)))return null
  const r=latest(w,parent,id,original)
  if(!r.sourceCurrent||!Number.isSafeInteger(r.revision)||r.revision<1||r.revision>m.parentRevision)return null
  const src=reference(p,r.sourceAssetId)
  if(src.sha256!==r.sourceSha256||reference(original,src.id).sha256!==src.sha256)return null
  return r
}
export async function readEvidence(w,m,p,analysisId,signal,needsAudio=true){
  signal?.throwIfAborted()
  let r
  try{r=latest(w,m,analysisId,p)}catch(err){
    if(err.code!=='ENOENT'||!analysisId)throw err
    try{return await evidenceFiles(w,p,inheritedEvidence(w,m,p,analysisId),signal,needsAudio)}
    catch{signal?.throwIfAborted();return null}
  }
  return evidenceFiles(w,p,r,signal,needsAudio)
}
async function evidenceFiles(w,p,r,signal,needsAudio){
  if(!r)return null
  assert(r.sourceCurrent,'原始音频已替换，不能使用旧分析结果')
  reference(p,r.sourceAssetId)
  const reportPath=await confirmFile(w,r,'report',signal)
  const result={analysisId:r.analysisId,sourceProjectId:r.id,sourceAssetId:r.sourceAssetId,sourceRevision:r.revision,
    mixedEstimate:!!r.summary.mixedEstimate,reportPath,report:reportPath?load(reportPath):null}
  if(needsAudio){
    await verifyAsset(w,p,r.sourceAssetId,signal)
    for(const key of ['source','vocal','backing'])result[key]=await confirmFile(w,r,key,signal)
  }
  return result
}
function reference(p,id){
  const matches=(p.assets||[]).filter(x=>id?x.id===id:x.role==='reference')
  assert(matches.length===1,'请用 listAssets 指定原始录音 assetId')
  const source=matches[0],tracks=p.tracks.filter(t=>t.assetId===source.id),c=tracks[0]?.clips?.[0]
  assert(tracks.length===1&&tracks[0].clips.length===1&&c.path===source.path&&c.start===0&&c.offset===0&&Math.abs(c.length-source.duration)<.00001,
    '分析需唯一、从零起且未裁切的整曲素材。请先导出对齐版或重新导入原件，未改动工程。')
  return source
}
function summary(w,m,r,a){
  const resp={id:m.id,revision:m.revision,analysisId:r?.analysisId||null,summary:r?.summary||null}
  if(!r)return resp
  Object.assign(resp,{sourceAssetId:r.sourceAssetId,sourceRevision:r.revision,sourceCurrent:r.sourceCurrent!==false,singer:r.singer,
    vocal:artifact(w,r,'vocal'),backing:artifact(w,r,'backing'),report:artifact(w,r,'report'),separation:r.separation,
    revisionCurrent:m.revision===r.revision})
  if(['notes','phrases','chords','breaths','beatTimes','frames','corrections','pitchCandidates','performance','syllables','repeats'].includes(a.detail)&&resp.report){
    const rows=load(resp.report)[a.detail]||[],offset=Math.max(0,a.offset|0),limit=Math.max(1,Math.min(a.limit||8,64))
    Object.assign(resp,{total:rows.length,offset,items:rows.slice(offset,offset+limit),next:offset+limit<rows.length?offset+limit:null})
  }
  return resp
}
async function apply(w,sid,m,p,a,r,{guard,signal}){
  assert(r&&a.analysisId,'请明确指定已完成的 analysisId')
  assert(r.revision===p.revision,'分析后工程已变化，请按当前版本重新分析；未覆盖旧稿')
  const src=reference(p,r.sourceAssetId)
  assert(src.sha256===r.sourceSha256,'原曲指纹已变化，请重测')
  await verifyAsset(w,p,src.id,signal)
  const report=await confirmFile(w,r,'report',signal),data=report?load(report):null
  const target=a.singer||r.singer||'洛天依',singer=externalSinger(target)?.name||target
  if(data){
    assert(data.notes.length>0&&data.notes.length<=50000,'没有可用的音符或歌谱过大，请复核分轨')
    const voice=new Map([['绮萱','qixuan-2.7.0'],['贝壳','beike-0.6.0'],['deepseek贝壳','beike-0.6.0']]).get(singer)||singer
    const op={op:'addTrack',kind:'vocal',name:a.name||singer,...(singer==='洛天依'?{singer}:{voice})}
    if(op.voice)checkAddedSources([op],await w.library.catalog())
    // Existing musical time is authoritative; only adopt the measured grid on an untouched reference project.
    if(p.revision===1&&p.coverSource===src.id&&!p.tempo.length&&!p.markers.length&&p.tracks.length===1&&p.tracks.every(t=>!t.locked&&t.kind==='audio'&&!t.automation?.length)){
      p.bpm=data.bpm;p.key=data.key;p.bars=1;fitLength(p)
    }
    applyOps(p,[op])
    const t=p.tracks.at(-1),tick=x=>Math.round(at(p,x/(data.bpm*8)))
    let end=0,phrase=0
    const lines=(data.phrases||[]).filter(x=>!x.unaligned&&x.text)
    t.notes=data.notes.map((n,index)=>{
      const start=tick(n.start),duration=tick(n.start+n.duration)-start
      assert(start>=end&&duration>0&&(n.lyric!=='-'||start===end&&start>0),'检测音符重叠、过短或延音脱离主字')
      end=start+duration
      const out={id:uid(),start,duration,key:n.key,velocity:n.velocity,lyric:n.lyric}
      while(phrase+1<lines.length&&lines[phrase+1].start<=n.start/(data.bpm*8)+.001)phrase++
      out.estimate={noteIndex:index,confidence:n.confidence,reviewRequired:n.reviewRequired,...(lines.length&&{phrase:phrase+1})}
      if(n.pinyin)out.pinyin=n.pinyin
      if(n.bend?.length)out.bend=[...new Map(n.bend.map(([dt,c])=>[tick(n.start+dt)-start,c]))]
      return out
    })
    t.analysisId=r.analysisId;fitLength(p)
  }
  let keptBacking=false
  for(const key of ['vocal','backing']){
    const path=await confirmFile(w,r,key,signal)
    const existing=path&&p.tracks.find(t=>p.assets?.some(x=>x.id===t.assetId&&x.sha256===r.files[key].sha256&&(key==='backing'?t.backing:x.role==='vocalReference')))
    if(existing){await verifyAsset(w,p,existing.assetId,signal);continue}
    if(path&&key==='backing'&&p.tracks.some(t=>t.backing)){
      keptBacking=true
      continue
    }
    if(path)attachDerived(p,{path,role:key==='backing'?'backing':'vocalReference',duration:r.files[key].duration,
      name:key==='backing'?'分离伴奏':'人声参考',sourceAssetId:src.id,sha256:r.files[key].sha256,sampleRate:44100,channels:2})
  }
  guard();signal?.throwIfAborted();w.check(sid,a)
  return {...w.commit(sid,p,data?'从分析追加歌谱与分轨':'添加分离音轨',m,false,{agentScore:true}),analysisId:r.analysisId,
    vocalSynthesized:false,reviewRequired:r.summary.reviewRequired,lyricsProvided:r.summary.lyricsProvided,keptBacking,
    ...(keptBacking&&{warning:'已有伴奏保留，未自动替换。'})}
}

async function compute(w,m,p,a,jobId,signal,step){
  const base=workDir(w,m),dir=w.folder(join(base,'分析',m.id,jobId)),stems=w.folder(join(base,'分轨',jobId))
  const src=reference(p,a.assetId),source=join(dir,'source.wav'),files={}
  const lyrics=lyricsFor(w,a)
  if(a.action==='alignLyrics')assert(lyrics,'对齐需要提供歌词或歌词路径')
  step(.01,'核对原曲指纹并标准化',{stage:'normalize'})
  const raw=await verifyAsset(w,p,src.id,signal)
  await normalize(w,raw,source,signal)
  await verifyAsset(w,p,src.id,signal)
  files.source={name:basename(source),sha256:await digest(source,signal)}
  let vocal=a.vocalPath,backing=a.backingPath,separation
  const expected={}
  if(a.analysisId){
    const old=latest(w,m,a.analysisId,p)
    assert(old.sourceSha256===src.sha256&&old.files.source?.sha256===files.source.sha256,'分离记录与当前音频不匹配')
    if(!vocal&&old.files.vocal){vocal=await confirmFile(w,old,'vocal',signal);expected.vocal=old.files.vocal.sha256}
    if(!backing&&old.files.backing){backing=await confirmFile(w,old,'backing',signal);expected.backing=old.files.backing.sha256}
  }
  if(!vocal&&['separate','prepareCover'].includes(a.action)&&(!a.allowMixed||a.modelPath)){
    step(.04,'检查分离设备与权重',{stage:'separation',requestedDevice:a.device??'auto'})
    const model=await chooseModel(w,a,signal)
    assert(model,'没有适配的分离权重。请指定模型、现成人声 vocalPath，或明确允许混合信号粗测 allowMixed:true。')
    // Only the separator writes this workspace-local content cache. User stems,
    // analysis IDs and post-processed WAVs are never considered cache entries.
    const cache=w.folder(dataPath(w.root,'分析缓存','分离'))
    const options={device:a.device,workers:a.workers??6,reuseCache:a.reuseCache,sourceSha256:files.source.sha256}
    const result=await worker({action:'separate',source,model,cache,options},signal,(f,s,metrics)=>step(.05+.66*f,s,metrics))
    assert(result.sourceSha256===files.source.sha256&&/^[0-9a-f]{64}$/.test(result.cacheKey),'分离返回的来源不符')
    for(const name of ['vocal','backing']){
      assert(!relative(fileIn(w,cache,result.cacheKey,name+'.wav'),result[name]),'分离结果不在当前缓存中')
      if(name==='backing'&&backing)continue
      const hash=result[name+'Sha256']
      assert(/^[0-9a-f]{64}$/.test(hash)&&hash===await digest(regular(w,result[name],audio),signal),'分离缓存已变化，请重试')
      expected[name]=hash
    }
    vocal=result.vocal;backing||=result.backing
    const {vocal:_,backing:__,...metadata}=result
    separation={...metadata,usedBacking:backing===result.backing,cacheHit:result.reusedChunks===result.chunks}
  }
  if(a.action==='separate')assert(vocal&&backing,'未产生完整分离结果')
  if(!vocal&&!a.allowMixed&&src.role!=='vocalReference')throw Error('未提供干声；请传 vocalPath、已有分离 analysisId，或显式 allowMixed:true')
  step(.72,'核对分轨电平、长度和文件',{stage:'stems',estimatedRemainingSeconds:null})
  const timingAdjustments=[]
  for(const [name,file] of Object.entries({vocal,backing})){
    if(!file)continue
    const path=join(stems,name+'.wav')
    await normalize(w,file,path,signal)
    if(expected[name])assert(await digest(regular(w,file,audio),signal)===expected[name],'分轨读取期间文件已变化，请重试')
    const stats=await analyze(path,{workspace:w.root,signal})
    assert(!stats.silent,`${name==='backing'?'伴奏':'人声'}全轨静音，未发布分析结果`)
    const diff=stats.duration-src.duration
    assert(Math.abs(diff)<.25,`${name} 与原曲相差 ${Math.round(diff*1000)} ms，要求零点对齐、时差小于 250 ms`)
    if(Math.abs(diff)>1/44100)timingAdjustments.push({stem:name,differenceMs:Math.round(diff*1000),action:diff<0?'补尾静音':'裁尾'})
    const length=Math.round(src.duration*44100),pad=`apad=whole_len=${length},atrim=end_sample=${length}`
    if(name==='vocal'&&Math.abs(diff)>1/44100){
      const aligned=join(stems,'vocal-aligned.wav')
      await ff([...input(path),'-af',pad,'-c:a','pcm_f32le',aligned],signal)
      files.vocal={name:basename(aligned),duration:length/44100,sha256:await digest(aligned,signal)}
    }
    // A real-valued separation residual may exceed full scale. Retain the
    // float result, but link a compatible 24-bit WAV with a measured margin.
    if(name==='backing'){
      const exportPath=join(stems,'backing-safe.wav'),gain=Math.min(0,-1.2-(stats.truePeakDb??stats.peakDb??0))
      await ff([...input(path),'-af',`${pad},volume=${gain}dB`,'-c:a','pcm_s24le',exportPath],signal)
      const checked=await analyze(exportPath,{workspace:w.root,signal})
      assert(!checked.clipping&&!checked.silent,'伴奏静音或过载，请检查原始分轨')
      files.backing={name:basename(exportPath),duration:checked.duration,sha256:await digest(exportPath,signal),gainDb:gain}
    }
    files[name]??={name:basename(path),duration:stats.duration,sha256:await digest(path,signal)}
  }
  let info={duration:src.duration}
  if(a.action!=='separate'){
    const file=join(dir,'analysis.json')
    const options={pitchPolicy:a.pitchPolicy,autoCorrect:a.autoCorrect,reviewHints:a.reviewHints,...(a.bpm&&{bpm:a.bpm})}
    step(.76,'分析旋律与歌词',{stage:'transcription'})
    info=await worker({action:'transcribe',source,vocal:vocal?join(stems,files.vocal.name):source,lyrics,dir,file,options},signal,(f,s)=>step(.76+.22*f,s))
    files.report={name:basename(file),sha256:await digest(file,signal)}
  }
  const r={id:m.id,revision:m.revision,sourceAssetId:src.id,sourceSha256:src.sha256,singer:a.singer,analysisId:jobId,files,separation,
    summary:{...info,timingAdjustments,hasBacking:!!backing,backingGainDb:files.backing?.gainDb,lyricsProvided:!!lyrics,mixedEstimate:!vocal&&src.role!=='vocalReference',alignment:'启发式；不含语音识别'}}
  step(.99,'保存完整分析记录',{stage:'save'})
  assert(await digest(source,signal)===files.source.sha256,'分析过程中标准化音频发生变化，请重试')
  await verifyAsset(w,p,src.id,signal)
  write(join(dir,'manifest.pending'),r)
  fs.renameSync(join(dir,'manifest.pending'),join(dir,'complete.json'))
  return summary(w,m,{...r,dir},a)
}

async function draw(w,m,p,a,jobId,signal){
  const track=p.tracks.find(t=>t.id===a.track||t.name===a.track)
  const r=latest(w,m,a.analysisId||track?.analysisId,p),dir=w.folder(join(workDir(w,m),'分析','可视化',jobId))
  assert(!r||r.sourceCurrent,'分析引用的原始音频已替换，不能与当前谱面叠加，请重测')
  if(r)reference(p,r.sourceAssetId)
  const project=join(dir,'score.json'),file=join(dir,'view.png')
  if(a.candidateOnly)assert(r?.files?.report&&!a.track&&!['arrangement','compare'].includes(a.view),'候选图需要转录报告，不可同时指定工程轨道、编曲总览或版本对比')
  write(project,a.candidateOnly?{...p,tracks:[]}:p)
  let previous
  if(a.from!=null){previous=join(dir,'before.json');write(previous,w.load(m,a.from))}
  const source=await confirmFile(w,r,'vocal',signal)||await confirmFile(w,r,'source',signal)||''
  const analysis=await confirmFile(w,r,'report',signal)
  const info=await worker({action:'visualize',source,analysis,project,previous,file,options:{view:a.view||'vocal-pitch',track:a.track,rangeSeconds:a.rangeSeconds,overlays:a.overlays}},signal)
  assert(fs.statSync(file).size>50,'未输出分析图')
  return {analysisId:r?.analysisId,candidateOnly:!!a.candidateOnly,info,path:file}
}
export async function pipeline(w,sid,a,{guard,signal,ui}){
  const {action}=a
  if(action==='analysisImage'){
    const j=w.jobs.get(sid)?.view
    assert(ui&&j?.action==='visualize'&&j.status==='done'&&j.jobId===a.jobId&&j.id===a.id&&j.revision===a.revision,'分析图已过期')
    w.check(sid,a);const file=regular(w,j.result.path,/\.png$/)
    assert(fs.statSync(file).size<=3*1024*1024,'图片过大，请从磁盘打开')
    return {dataUrl:'data:image/png;base64,'+fs.readFileSync(file).toString('base64')}
  }
  if(action==='analysisSummary'||action==='applyAnalysis'){
    const m=w.check(sid,a),p=w.load(m),r=latest(w,m,a.analysisId,p)
    if(action==='analysisSummary'&&a.detail)await confirmFile(w,r,'report',signal)
    return action==='analysisSummary'?summary(w,m,r,a):apply(w,sid,m,p,a,r,{guard,signal})
  }
  const busy=()=>['running','queued','cancelling'].includes(w.jobs.get(sid)?.view.status)
  assert(!busy(),'当前会话已有任务')
  if(a.path){
    assert(!a.id&&!a.revision&&!a.assetId&&!a.analysisId&&action!=='visualize','原曲 path 用于新建工程；已有工程用 id + revision + assetId')
    for(const path of [a.vocalPath,a.backingPath])if(path)regular(w,path,audio)
    lyricsFor(w,a)
    const first=await assets(w,sid,{action:'importAudio',title:a.title,path:a.path,role:'reference'},{guard:()=>{guard();assert(!busy(),'当前会话已有任务')},signal,cover:true})
    a={...a,id:first.id,revision:first.revision,assetId:first.assetId}
  }
  const m=w.check(sid,a),p=w.load(m),controller=new AbortController()
  const stop=a.wait&&signal?AbortSignal.any([controller.signal,signal]):controller.signal
  const view={jobId:uid(),action,id:m.id,revision:m.revision,title:m.title,assetId:a.assetId,status:'queued',progress:0}
  w.cancelPreview(sid);w.jobs.set(sid,{controller,view})
  const started=Date.now()
  const step=(progress,label,metrics)=>{stop.throwIfAborted();guard();Object.assign(view,metrics,{progress,label,elapsedSeconds:Math.round((Date.now()-started)/1000)})}
  const run=async()=>{
    try{
      step(0,'开始分析',{stage:action==='visualize'?'visualize':'analysis'});view.status='running'
      const result=action==='visualize'?await draw(w,m,p,a,view.jobId,stop):await compute(w,m,p,a,view.jobId,stop,step)
      step(1,'完成',{stage:'done'});Object.assign(view,{status:'done',result})
    }catch(e){
      view.status=stop.aborted?'cancelled':'failed';view.error=String(e.message||e).slice(0,1000)
      view.label=stop.aborted?'已取消，保留完整分块':'分析未完成，原工程保留'
      const memory=/MemoryError|物理内存不足|allocate/i.test(view.error)
      const device=/CUDA/.test(view.error)
      view.errorCode=stop.aborted?'CANCELLED':device?'DEVICE_UNAVAILABLE':memory?'LOW_MEMORY':/模型|权重/.test(view.error)?'MODEL_UNAVAILABLE':'ANALYSIS_FAILED'
      view.next=device?'检查 NVIDIA 驱动，或使用 device=cpu 和原工程重试。':memory?
        (view.memoryMode==='blocked'?`请先释放系统内存，至少达到 ${view.minimumMiB} MiB 可用并留出余量；低内存会自动单路运行。`:'请释放系统内存并降低并发。')+'用原 id、revision、assetId 重试，不再传 path。':action==='visualize'?'复核分析编号、轨道与时间范围':'核对输入，再用当前 id、revision、assetId 重试，不再传 path。'
    }
    return view
  }
  w.enqueue(sid,run)
  return a.wait?await w.queue:{...view}
}
