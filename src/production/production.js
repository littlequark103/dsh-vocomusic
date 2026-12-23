import {join,dirname} from 'node:path'
import {statSync,writeFileSync} from 'node:fs'
import {end,uid,sec} from './base.js'
import {assert,resolveTrack,applyOps,rangeOf,validate} from './score.js'
import {allowedFormats} from './library.js'
import {importScore} from './formats/index.js'
import {stripManual} from './manual.js'
import {preflight} from './preflight.js'
import {scoreCheck,finishFiles} from './delivery.js'
import {render,selectTracks} from './render/index.js'
import {encode,analyze,fresh} from './render/audio.js'
import {assess,remember} from './release.js'

const audio=['wav','flac','mp3']
const all=[...audio,...allowedFormats]
const short=e=>String(e?.message||e).slice(0,1200)
export function diagnosticSummary(d,reviewHints=false){
  const names=new Map(d.tracks.map(t=>[t.id,t.name]))
  return {levels:d.tracks.map(t=>[t.name,t.rmsDb,t.peakDb]),sections:d.sections.map(s=>[s.name,s.start,s.rmsDb]),
    units:'levels=分轨RMS/峰值dBFS（不含总推子）；sections=段名/起始秒/总线RMS dBFS',
    ...(reviewHints&&{findings:d.warnings.slice(0,12).map(x=>[x.section,...x.tracks.map(k=>names.get(k)),x.message].filter(Boolean).join(' · ')),findingCount:d.warningCount??d.warnings.length})}
}
function requests(a){
  const list=a.outputs??(a.render===true?[a.format??'wav']:[])
  assert(Array.isArray(list)&&list.length<=all.length&&list.every(x=>all.includes(x)),'outputs 需为格式数组：'+all.join('/'))
  const formats=[...new Set(list)],mixes=formats.filter(x=>audio.includes(x)),scores=formats.filter(x=>!audio.includes(x))
  assert(a.render!==false||!mixes.length,'render:false 与音频输出冲突')
  assert(!a.stems||mixes.length,'导出分轨请指定音频格式')
  assert(!a.render||mixes.length,'render:true 需要一种音频格式')
  if(a.exactSeconds!=null)assert(Number.isFinite(a.exactSeconds)&&a.exactSeconds>0&&a.exactSeconds<=1800,'严格秒数无效')
  if(a.sampleRate!=null)assert([44100,48000,96000].includes(a.sampleRate),'采样率无效')
  if(a.bitDepth!=null)assert([16,24,32].includes(a.bitDepth),'位深无效')
  assert(!(mixes.includes('flac')&&a.bitDepth===32),'FLAC 只支持 16/24 位')
  assert(!(mixes.includes('mp3')&&a.sampleRate===96000),'MP3 最高支持 48 kHz')
  return {mixes,scores}
}
function adjust(p,a){
  const edits=a.adjustments??[]
  assert(Array.isArray(edits)&&(edits.length||a.master!=null),'remix 需要 adjustments 或 master')
  const used=new Set(),ops=edits.map(row=>{
    const {track,gainDelta,...set}=row,t=resolveTrack(p,track)
    assert(!used.has(t.id),'同一轨道请合并为一条调整');used.add(t.id)
    assert(Object.keys(set).every(k=>['gain','pan','mute','solo','fx','automation','rig'].includes(k)),'仅可调整混音参数')
    if(gainDelta!=null){assert(Number.isFinite(gainDelta)&&set.gain==null,'gainDelta 与 gain 二选一');set.gain=t.gain+gainDelta}
    assert(Object.keys(set).length,'缺少调整内容')
    return {op:'track',track:t.id,set}
  })
  if(a.master!=null)ops.push({op:'project',set:{master:a.master}})
  applyOps(p,ops)
}

// Prepare the actual merged draft before checking sources or publishing any revision.
async function draft(w,sid,a,guard,signal){
  const meta=a.id!=null?w.check(sid,a):null
  if(a.action==='remix'){
    assert(meta&&a.path==null&&a.code==null,'remix 仅调整当前 id + revision')
    const project=w.load(meta);adjust(project,a);return {project,meta,save:true}
  }
  if(a.code==null&&a.path==null){
    assert(meta,'制作需要 code、path 或已有工程 id + revision')
    return {project:w.load(meta),meta,save:false}
  }
  assert(a.path==null||a.code==null,'code 与 path 二选一')
  let source,code,stats
  if(a.path&&/\.eamusic$/i.test(a.path)){
    source=await importScore(w.input(a.path,/\.eamusic$/i));stripManual(source,{external:true});validate(source)
  }else ({source,code,stats}=await w.parseFragment(sid,a,guard,signal))
  guard()
  if(meta){
    assert(meta.baseline,'工程无 SDK 基线，不能覆盖，请用 edit')
    const merged=w.mergeDraft(meta,w.load(meta),source)
    if(merged.status==='conflict')return merged
    return {...merged,meta,save:true,source,code,stats}
  }
  return {project:{...structuredClone(source),id:uid()},save:true,source,code,stats}
}

export async function production(w,sid,a,{guard,signal}){
  const {mixes,scores}=requests(a),state=w.state(sid)
  if(a.action==='produce')assert(a.adjustments==null&&a.master==null,'调整推子请用 remix；作曲总电平可在 Project 中指定')
  assert((a.id!=null)===(a.revision!=null),'需要成对指定 id 和 revision')
  if(a.id!=null)w.check(sid,a)
  const prior=w.jobs.get(sid)?.view
  assert(!['running','queued','cancelling'].includes(prior?.status),'当前会话已有任务')
  const controller=new AbortController(),stop=a.wait===false||!signal?controller.signal:AbortSignal.any([controller.signal,signal])
  const view={action:a.action,jobId:uid(),id:a.id,revision:a.revision,status:'queued',progress:0,written:false,files:[],errors:[],warnings:[]}
  w.jobs.set(sid,{controller,view})
  const check=()=>{stop.throwIfAborted();guard()}
  const step=(progress,label)=>{check();Object.assign(view,{progress,label})}
  const run=async()=>{
    try{
      step(.01,'校验乐谱与修订');view.status='running'
      assert(w.state(sid).id===state.id,'排队期间工程已切换')
      const d=await draft(w,sid,a,check,stop)
      if(d.status==='conflict')return Object.assign(view,d,{label:'同步冲突，未写入'})
      const p=d.project,range=rangeOf(p,a.range),tracks=a.tracks?.map(k=>resolveTrack(p,k).id)
      const report=scoreCheck(p)
      Object.assign(view,{title:p.title,events:report.total,checks:report.counts,duration:sec(p,end(p)),changes:d.changes})
      if(d.meta)Object.assign(view,{id:d.meta.id,revision:d.meta.revision})
      if(d.stats?.warnings)view.warnings.push(...d.stats.warnings.slice(0,10))
      const opts={workspace:w.root,signal:stop,mode:a.mode??'mix',vocalMode:a.vocalMode??state.preset?.vocalMode??'guide',tracks,range,
        sampleRate:a.sampleRate,bitDepth:a.bitDepth,stems:a.stems===true,analysis:a.analysis!==false}
      if(mixes.length||a.validateOnly){
        step(.05,'按轨检查实际音源、键位与奏法')
        opts.catalog=await w.library.catalog(a.refresh===true)
        const result=await preflight(p,{...opts,selectedOnly:mixes.length>0&&!a.validateOnly})
        check();view.checked=result.checked;view.warnings.push(...result.warnings.map(e=>`${e.name??''} ${e.message}`))
        if(!result.ok){view.errors=result.errors;view.errorCount=result.errorCount;throw Error(`音源预检未通过：${result.errors.slice(0,3).map(x=>x.message).join('；')}`)}
      }
      check();assert(w.state(sid).id===state.id,'准备期间工程已切换，未写入')
      if(d.meta)w.check(sid,a)
      if(a.validateOnly)return Object.assign(view,{status:'validated',progress:1,label:'已预检，未写入'})
      if(d.save){
        const result=w.commit(sid,p,a.label||(a.action==='remix'?'混音调整':'制作乐谱'),d.meta,false,{baseline:d.source,code:d.code,agentScore:a.action==='produce'})
        if(result.rebind)view.rebind=result.rebind
        Object.assign(view,{id:p.id,revision:p.revision,file:result.file,script:result.script,written:true})
      }
      const m=w.check(sid,p),current=()=>{try{return !!w.check(sid,p)}catch{return false}}
      if(!mixes.length&&!scores.length)return Object.assign(view,{status:'done',progress:1,label:'工程已校验，未请求文件'})
      const tag=`v${p.revision}-${view.jobId.slice(0,10)}`
      const dir=w.folder(join(m.parentId?m.dir:dirname(dirname(m.dir)),'成品',tag))
      view.directory=dir
      const details={id:p.id,title:p.title,revision:p.revision,jobId:view.jobId,requested:[...mixes,...scores],range,tracks,mode:opts.mode,vocalMode:opts.vocalMode}
      const saveRecord=(r,delivery)=>{check();w.update(sid,remember(w.state(sid),m,r,delivery,a.purpose));w.library.history=null}
      if(scores.length){
        step(.1,'导出并回读乐谱')
        const r=await finishFiles(w,p,m,{formats:scores,backingPath:a.backingPath},w.settings(),check,dir)
        if(r.verification)view.verification=details.verification=r.verification
        if(!mixes.length){delete details.mode;delete details.vocalMode;view.vocalSynthesized=false}
        view.files.push(...r.files);view.errors.push(...r.errors);view.warnings.push(...r.warnings);view.skipped=r.skipped
        if(r.files.length)saveRecord(r)
      }
      if(mixes.length){
        const format=mixes[0],extra=[]
        const mixName=p.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,70).trim().replace(/[ .]+$/,'').replace(/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i,'_$1$2')||'混音'
        const params={...opts,format,dir,mixName,stemDir:opts.stems?w.folder(join(dir,'分轨')):undefined,cacheDir:w.folder(join(m.dir,'.cache')),
          onEncoded:path=>{view.files.push(path)},
          onProgress:(v,label)=>step(.15+v*.81,label),
          async onBus(bus){
            for(const f of mixes.slice(1)){
              step(.95,'共享混音编码 '+f)
              try{
                const path=await fresh(dir,`${mixName}.${f}`)
                await encode(bus.path,path,bus.gain,opts)
                view.files.push(path)
                const analysis=await analyze(path,opts)
                extra.push({path,format:f,analysis})
              }catch(e){check();view.errors.push({format:f,error:short(e)})}
            }
          }}
        for(const t of selectTracks(p,params))for(const c of t.clips)c.path=w.input(c.path,/\.(wav|mp3|flac|ogg|m4a)$/i)
        const result=await render(p,params)
        check();view.analysis=result.analysis;view.cacheHits=result.cacheHits;view.trimDb=result.trimDb
        const files=[result.path,...extra.map(x=>x.path),...result.files.slice(1)]
        assert(files.every(f=>statSync(w.local(f)).size>0),'音频未写入')
        view.files=[...new Set([...files,...view.files])];view.warnings.push(...result.warnings)
        const r={id:p.id,revision:p.revision,title:p.title,action:a.action,format,path:result.path,files,created:Date.now(),range,mode:opts.mode,
          trackNames:tracks?.map(id=>resolveTrack(p,id).name),vocalMode:opts.vocalMode,notices:result.notices,warnings:result.warnings}
        const evaluate=(file,analysis)=>assess(p,{...r,path:file},{analysis,tracks:result.tracks},{current:current(),parentId:m.parentId,exactSeconds:a.exactSeconds,purpose:a.purpose})
        const delivery=evaluate(result.path,result.analysis)
        for(const x of extra){
          x.delivery=evaluate(x.path,x.analysis)
          if(!x.delivery.ready)view.errors.push({format:x.format,error:x.delivery.blockers.join('；')})
        }
        saveRecord(r,delivery)
        view.delivery={...delivery};view.path=result.path
        if(result.diagnostics)Object.assign(view,diagnosticSummary(result.diagnostics,a.reviewHints))
        Object.assign(details,{analysis:result.analysis,diagnostics:result.diagnostics,extra,notices:result.notices,trimDb:result.trimDb})
      }
      const valid=current(),partial=view.errors.length>0||!!view.skipped?.length
      view.delivery??={scope:'files',current:valid,ready:valid&&!!view.files.length}
      if(partial){view.delivery.ready=false;view.delivery.next='review'}
      const status=!view.files.length?'failed':partial?'partial':'done'
      const file=join(w.folder(join(m.dir,'制作资料')),tag+'.json')
      writeFileSync(file,JSON.stringify({...details,status,delivery:view.delivery,files:view.files,warnings:view.warnings,errors:view.errors,skipped:view.skipped}),{flag:'wx'})
      if(view.files.length)await w.revealExport(view,stop)
      return Object.assign(view,{report:file,status,progress:1,label:status==='done'?'制作完成':'请检查未交付的格式',path:view.files[0]})
    }catch(e){
      view.status=stop.aborted?'cancelled':view.files.length?'partial':'failed';view.error=short(e)
      if(view.delivery)view.delivery.ready=false
      else if(view.files.length)view.delivery={ready:false,scope:'partial',next:'review'}
      return view
    }
  }
  w.enqueue(sid,run)
  return a.wait===false?structuredClone(view):await w.queue
}
