import fs from 'node:fs'
import path from 'node:path'
import {dataPath} from './data-paths.js'
import {workspaceHealth} from './resources.js'
import {localInstall} from './local-install.js'
import {isDeepStrictEqual as equal} from 'node:util'
import {uid,fitLength,end} from './base.js'
import {listen,handoff} from './bridge.js'
import {defaults,Library,listing,sdkDir,slicePage} from './library.js'
import {scoreCheck,finishFiles,exportBacking} from './delivery.js'
import {assess,remember,pinned,history} from './release.js'
import {markManual,stripManual} from './manual.js'
import {mergeScore} from './sync.js'
import {maxScoreBytes} from './sdk/submit.js'
import {prepare} from './prepare.js'
import {preflight} from './preflight.js'
import {assignSource} from './source-assignment.js'
import {bandAction} from './band/host.js'
import {auditSource} from './sound/audit.js'
import {production,diagnosticSummary} from './production.js'
import {assert,validate,create,resolveTrack,applyOps,manualCheck,rangeOf,summary,page,protectLuo,luoRebindHint,checkAddedSources,manageTrack,initializeFragmentGains} from './score.js'
import {isLuoTrack} from './shell/track-policy.js'
import {render,analyze,compare,selectTracks,monitorGain} from './render/index.js'
import {importScore,exportScore,research} from './formats/index.js'
import {bindExternal,checkExternalPath,externalStatus} from './external.js'
import {assets} from './assets.js'
import {expression} from './expression.js'
import {changes,renderChanges} from './changes.js'
import {verifyExport,exportCapabilities} from './formats/verify.js'
import {branches} from './branches.js'
import {inspectMusic} from './inspect.js'
import {measureScore} from './measure.js'
import {pipeline} from './perception/pipeline.js'
import {capabilities,probeModel} from './perception/host.js'
const knowledge=()=>import('./knowledge/index.js')
const quick=`Python 标准库；在作品制作目录运行，音符为 (起拍,时值,MIDI,力度)，每四分音符一拍，0 起。示例仅演示接口：
\x60\x60\x60python
import sys
sys.path.insert(0, ${JSON.stringify(sdkDir)})
from eac_music import Project
s=Project('小样',bpm=96,beats=3,bars=16,sync_id='demo-unique-key')
s.instrument('keys',gain=-5).notes([(0,1,62,82),(1,.5,69,71)])
print(s.save('小样.eamusic'))
\x60\x60\x60
替换旋律和本曲唯一 sync_id，重跑保持该键不变。首次 import(path)，重跑另存后 sync(id,revision,path)。试听用 render(id,revision,wait:true)，检查 delivery；文件用 finish。复杂奏法见 guide sdk。`
const api=`VocoMusic · 一次制作见 guide produce。新作可直接 submit(code) 交 SDK 片段（guide submit），或 create 后按段 edit，或 import 导入现有工程。重跑用 submit(id,revision,code) 或 sync(id,revision,path)，三方合并，有冲突整批不写。experiment(id,revision,title,ops? 或 path?) 创建试验副本不切主稿；可用返回的试验 id+revision 直接 render。get 查最近可用完整混音及修订。
music_project get 查当前工程，list/open(id) 切换，create(title,bpm,beats,bars,key,kinds,markers,tempo,ops?) 新建独立作品。480 TPQ，三连音 160 tick，绝对 tick，无固定网格；markers=[{tick,name}]，tempo=[{tick,bpm}] 从非零 tick 递增；beats 为四分音符数。read(track,range?,offset?,limit?) 返回真实音符和保护标志。工作区文件 import(path,append?) 不覆盖原件；追加提供 id、revision，沿用当前速度表。snapshot 留版本，diff(from,to?) 比较，restore(from) 新副本。
edit(id,revision,label,ops) 基于当前版原子提交，返回新 revision，每批后重新核对。每项为下列之一，track 用唯一轨名、ID 或本批别名：
{"op":"project","set":{"master":-3,"bpm":108,"bars":48,"beats":4,"key":"G","markers":[{"tick":0,"name":"引子"}]}}
create 只建指定轨传 kinds:[]，ops 从 addTrack 开始；edit 可追加轨。乐器用 sources 返回的 instrument ID 和兼容 kind，SF2 可加 preset:{bank,program}。未指定音源按轨型应用默认，显式 builtin 不套默认。空音频轨用 kind:audio，随后 import(append:true,track,path)。每个角色独立命名，同名用 id。
{"op":"addTrack","kind":"vocal","name":"洛天依 · 主唱","singer":"洛天依","alias":"luo"}
洛天依只限制手动编辑，AI 无需开导音即可按用户要求写谱、改词和调音，显式锁不改。收到 rebind 务必告知用户新版谱要在 X Studio 重新导出各轨干声并绑定，不用旧音频或本地歌手代唱。
{"op":"addTrack","kind":"vocal","name":"旁白","voice":"beike-0.6.0","role":"warm","alias":"v"}
{"op":"track","track":"v","set":{"voice":"qixuan-2.7.0","role":"natural","gain":-3,"pan":0,"automation":[[0,0],[960,-6]],"fx":{"low":0,"mid":0,"high":0,"delay":0,"reverb":0.2,"compress":0.1}}}
{"op":"write","track":"v","notes":[[120,360,67,98,"你",{"pinyin":"ni","consonant":36,"bend":[[0,-20],[100,0]]}],[480,240,64,76,"看"]]}
notes=[起点,时长,MIDI,力度,可选歌词,可选细节]，细节可有 tail_cents、locked:true，bend=[相对tick,音分]序列。器乐可叠音。起止不可越界。write 可再设 repeat 和 step(tick)。replace 加 range:[起,止)、expected:原音数，须先读全范围，不切穿边界。
{"op":"patch","track":"主唱","notes":[["已读音符ID",{"duration":240,"key":65}]]}
{"op":"clean","track":"keys","range":[0,1920],"expected":8,"trim":true} 仅器乐，合并同起点同键重复（保留较强、较长），trim 可选：截短同键重叠，不改受保护音符。先 read 检查，禁止擅动旧稿。
{"op":"transform","track":"贝斯","range":[0,1920],"semitones":2,"velocityDelta":-4,"shift":20}
{"op":"copy","track":"主唱","range":[0,1920],"dest":"v","at":1920,"semitones":-4}
手调只标记慎改，优先按 ID patch，破坏性批量操作核对后附 reviewIds；锁不解。track.set 可用 transpose(±24 半音)、tuningCents(±100 音分，音源须支持)、performance:{attack:'soft'|'normal'|'firm',dynamics:'natural'|'even'|'wide'} 仅映射力度。sources 用 kind/query 查目录、source 查单项，queries 批查；track.set.instrument 可用 builtin、pianoteq、agml、abpl 或目录 ID。SF2 同时传 set.preset={bank:0,program:0}。finish 导出乐谱，render 生成音频；A2 voice 为 qixuan-2.7.0 或 beike-0.6.0；洛天依需在 X Studio 实听。`
const {join,extname,basename,resolve,relative,dirname}=path
const audio=/\.(wav|mp3|flac|ogg|m4a)$/i, score=/\.(mid|midi|json|eamusic|svip3|musicxml|xml)$/i
const safe=v=>String(v).replace(/[\x00-\x1f<>:"/\\|?*]/g,'_').slice(0,70).replace(/[ .]+$/,'').replace(/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i,'_$1$2')||'作品'
const fmt=['wav','flac','mp3','mid','svip3','eamusic','musicxml','json','txt','lrc']
const fields=(a,names)=>Object.fromEntries(names.split(' ').filter(k=>a[k]!=null).map(k=>[k,a[k]]))
const options=a=>fields(a,'format sampleRate bitDepth vocalMode mode stems tracks range offsetA offsetB duration analysis')
const read=file=>{assert(fs.statSync(file).size<=52*1024*1024,'文件过大');return JSON.parse(fs.readFileSync(file,'utf8'))}
function store(file,obj){const tmp=file+'.'+uid()+'.part';fs.writeFileSync(tmp,JSON.stringify(obj),{flag:'wx',flush:true});fs.renameSync(tmp,file)}
function checkId(id){assert(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(id),'编号无效');return id}
function within(root,file){const rel=relative(root,file);assert(!path.isAbsolute(rel)&&!/^\.\.(?:[\\/]|$)/.test(rel)&&!rel.includes(':'),'仅可使用当前本地工作区的文件');return file}
export class Workspace {
  // Post-FX, pre-fader previews never enter the export list. Only the current session can
  // retrieve a generated file, by opaque token, not by a client-supplied path.
  monitorFiles=new Map()
  async monitor(sid,a,guard,signal){
    const m=this.check(sid,a),p=this.load(m),t=resolveTrack(p,a.track)
    const pcm=a.pcm===true
    assert(pcm||t.kind==='vocal'||t.kind==='audio','请刷新工作室后再试听')
    const run=async()=>{
      const verify=()=>{signal?.throwIfAborted();guard();this.check(sid,a)}
      verify()
      const catalog=await this.library.catalog();verify()
      const cache=this.folder(join(m.dir,'.cache')),dir=this.folder(join(cache,'monitor-'+checkId(sid)))
      const token=uid(),name='listen-'+token,file=join(dir,name+(pcm?'.f32':'.wav'))
      p.master=0;Object.assign(t,{gain:0,pan:0,automation:[]})
      try{
        const result=await render(p,{dir,workspace:this.root,catalog,signal,cacheDir:pcm?cache:dir,readCache:pcm?undefined:cache,tracks:[t.id],vocalMode:a.guide===true?'guide':'a2',mixName:name,bitDepth:16,format:'wav',
          monitorTrack:pcm?async(row,frames)=>{
            // Cached instrument files are shared with export, never owned or deleted by the player.
            if(row.id==='a2')await fs.promises.copyFile(row.file,file,fs.constants.COPYFILE_EXCL)
            return {source:row.id==='a2'?file:row.file,engine:row.id,frames}
          }:undefined})
        verify()
        const entries=this.monitorFiles.get(sid)||new Map()
        for(const [key,old] of entries)if(old.id!==p.id||old.track===t.id||!p.tracks.some(q=>q.id===old.track)){
          entries.delete(key);this.dropMonitor(old.file,sid)
        }
        entries.set(token,{file:result.source||file,id:p.id,track:t.id,revision:p.revision,frames:result.frames});this.monitorFiles.set(sid,entries)
        if(pcm)return {token,frames:result.frames,engine:result.engine}
        return {token,trimDb:result.trimDb,engine:result.tracks[0].engine}
      }catch(e){this.dropMonitor(file,sid);throw e}
    }
    const task=this.queue.then(run,run);this.queue=task.catch(()=>{});return task
  }
  monitorSource(sid,id,token){
    const info=this.monitorFiles.get(sid)?.get(token)
    assert(info?.id===id&&info.frames&&this.state(sid).id===id,'监听工程已切换')
    const file=this.local(info.file),stat=fs.lstatSync(file)
    assert(stat.isFile()&&fs.realpathSync(file)===file&&stat.size===info.frames*8,'监听分轨已失效')
    return info
  }
  async monitorLevel(sid,a,guard,signal){
    const p=this.load(this.check(sid,a))
    assert(Array.isArray(a.tokens)&&a.tokens.length>0&&a.tokens.length<=p.tracks.length,'监听轨道无效')
    const seen=new Set(),rows=a.tokens.map(token=>{
      const {file,track:id}=this.monitorSource(sid,p.id,token),track=p.tracks.find(t=>t.id===id)
      assert(track&&!seen.has(id),'监听轨道已变化');seen.add(id);return {track,file}
    })
    const gain=await monitorGain(p,rows,signal)
    signal?.throwIfAborted();guard();this.check(sid,a)
    return {gain}
  }
  monitorChunk(sid,a){
    const info=this.monitorFiles.get(sid)?.get(a.token)
    if(info?.frames){
      // The token identifies a specific immutable stem, not the mix revision:
      // moving a fader must not tear down a stream already in flight.
      const {file,frames}=this.monitorSource(sid,a.id,a.token)
      const from=a.frame
      assert(Number.isSafeInteger(from)&&from>=0&&from<frames,'监听位置无效')
      const bytes=Buffer.alloc(Math.min(96000,frames-from)*8),fd=fs.openSync(file,'r')
      try{assert(fs.readSync(fd,bytes,0,bytes.length,from*8)===bytes.length,'监听分轨读取不完整')}
      finally{fs.closeSync(fd)}
      return {chunk:bytes.toString('base64')}
    }
    assert(info&&info.id===a.id&&info.revision===a.revision,'试听已过期');this.check(sid,a)
    return this.audioChunk(info.file,a.offset)
  }
  previews=new Map()
  previewJobs=new Map()
  monitorTracks=new Map()
  keepTracks(dir,files){
    const owned=new Set(files.filter(f=>dirname(f)===dir&&/^[0-9a-f]{64}\.f32$/.test(basename(f))))
    for(const file of this.monitorTracks.get(dir)||[]){
      if(owned.has(file)||dirname(file)!==dir)continue
      try{
        const stat=fs.lstatSync(this.local(file))
        if(stat.isFile()&&fs.realpathSync(file)===file)fs.unlinkSync(file)
      }catch{/* Best effort only; never scan/remove external files. */}
    }
    this.monitorTracks.set(dir,owned)
  }
  // Auto renders are disposable monitor audio, never export history or handoff inputs.
  uiJob(sid){
    const manual=this.jobs.get(sid)?.view,auto=this.previewJobs.get(sid)?.view
    return auto&&auto.after===manual?.jobId?auto:manual||null
  }
  uiHistory(sid,s,m){
    const files=history(s,m),auto=this.previews.get(sid)?.[0]
    return auto?.id===m?.id&&auto&&auto.revision===m.revision?[auto,...files]:files
  }
  cancelPreview(sid){
    const job=this.previewJobs.get(sid)
    if(['queued','running'].includes(job?.view.status)){job.view.status='cancelling';job.controller.abort()}
    return job?.view
  }
  async autoRender(sid,a,guard,trial){
    const m=this.check(sid,a),p=trial?.project??this.load(m)
    const busy=job=>['queued','running','cancelling'].includes(job.view.status)
    if([...this.jobs.values(),...this.previewJobs.values()].some(busy))return {status:'skipped'}
    const controller=new AbortController(),signal=controller.signal
    const view={id:p.id,title:p.title,revision:p.revision,jobId:uid(),autoPreview:true,after:this.jobs.get(sid)?.view.jobId,status:'queued',progress:0}
    this.previewJobs.set(sid,{view,controller})
    const work=async()=>{
      let file
      try{
        signal.throwIfAborted();guard();this.check(sid,p);view.status='running';view.label='预检试听音源'
        const catalog=await this.library.catalog()
        const opts={workspace:this.root,catalog,signal,mode:'mix',vocalMode:a.vocalMode||'guide',selectedOnly:true}
        if(trial)opts.tracks=[trial.track]
        const check=await preflight(p,opts)
        if(!check.ok)throw Error(check.errors.map(e=>`${e.name||''} ${e.message}`).join('；').slice(0,1200))
        signal.throwIfAborted();guard();this.check(sid,p)
        const cacheDir=this.folder(join(m.dir,'.cache')),dir=this.folder(join(cacheDir,'monitor-'+checkId(sid)))
        const name='listen-'+view.jobId
        file=join(dir,name+'.wav')
        const result=await render(p,{...opts,dir,cacheDir:dir,readCache:cacheDir,onMonitorFiles:files=>this.keepTracks(dir,files),mixName:name,format:'wav',bitDepth:16,analysis:true,
          onProgress:(progress,label)=>{view.progress=progress;view.label=label}})
        guard();signal.throwIfAborted();this.check(sid,p)
        const record={id:p.id,title:p.title,revision:p.revision,action:'render',autoPreview:true,format:'wav',files:[file],path:file,created:Date.now(),range:[0,end(p)],mode:'mix',vocalMode:opts.vocalMode,notices:result.notices,warnings:result.warnings}
        const delivery=assess(p,record,result,{parentId:m.parentId});Object.assign(record,{scope:delivery.scope,ready:delivery.ready,duration:delivery.duration})
        if(trial){
          Object.assign(record,{scope:'stem',trackNames:[`试奏 · ${trial.name} · 跳过 ${trial.count} 个音符（未分配）`],trial:true,ready:false})
          Object.assign(delivery,{ready:false,scope:'stem'})
        }
        const history=[record,...this.previews.get(sid)||[]];this.previews.set(sid,history.slice(0,2))
        file=null
        for(const old of history.slice(2))this.dropMonitor(old.path,sid)
        Object.assign(view,{status:'done',progress:1,result:record,delivery,analysis:result.analysis,cacheHits:result.cacheHits,...diagnosticSummary(result.diagnostics)})
      }catch(e){
        let obsolete=signal.aborted
        try{this.check(sid,p)}catch{obsolete=true}
        view.status=obsolete?'cancelled':'failed';if(!obsolete)view.error=String(e.message||e)
      }finally{if(file)this.dropMonitor(file,sid)}
      return view
    }
    this.queue=this.queue.then(work,work);return {...view}
  }
  dropMonitor(file,sid){
    // Only delete a regular, verified, in-memory-owned monitor WAV. Never a user file/dir.
    try{
      const dir=dirname(file)
      if(basename(dir)!=='monitor-'+checkId(sid)||basename(dirname(dir))!=='.cache'||!/^listen-[0-9a-f-]{36}\.(?:wav|f32)$/.test(basename(file)))return
      if(this.local(file)===file&&fs.realpathSync(file)===file&&fs.lstatSync(file).isFile())fs.unlinkSync(file)
    }catch{/* Replaced, in use or already absent. */}
  }
  constructor(dir,settings=defaults,parseScore,desktop){this.root=fs.realpathSync(dir);this.settings=settings;this.library=new Library(this.root,settings);this.jobs=new Map();this.uploads=new Map();this.queue=Promise.resolve();this.parseScore=parseScore;this.desktop=desktop}
  // Desktop navigation only. Resolve a fixed destination on the host, not an
  // arbitrary path from a page, a score or an assistant tool call.
  async openDirectory(target,signal){
    signal?.throwIfAborted()
    assert(['workspace','works','samples'].includes(target),'未知的工作室目录')
    const desktop=this.desktop?.()
    assert(desktop?.canOpen(),'当前主机不支持打开文件资源管理器，请手动打开页面显示的目录。')
    const path=target==='workspace'?this.root:this.folder(dataPath(this.root,target==='works'?'作品':'采样'))
    assert(fs.lstatSync(path).isDirectory()&&fs.realpathSync(path)===path,'目标不是本地真实目录，请检查工作区')
    const timeout=AbortSignal.timeout(8000)
    const result=await desktop.open({path},signal?AbortSignal.any([signal,timeout]):timeout)
    assert(result?.opened,'系统未接受打开目录请求')
    return {opened:true,path}
  }
  // Only call at finalization, once per explicit output batch. Never from status
  // polling, monitor caches, preview-only renders or a caller-supplied path.
  async revealExport(record,signal){
    if(!this.desktop||!record.files?.length||signal?.aborted)return
    try{
      const desktop=this.desktop()
      assert(desktop?.canOpen(),'当前主机不支持文件定位')
      const file=this.local(record.files[0]),stat=fs.lstatSync(file)
      assert(stat.isFile()&&stat.size>0&&fs.realpathSync(file)===file,'请检查导出路径')
      const timeout=AbortSignal.timeout(8000)
      const response=await desktop.open({path:file,action:'reveal'},signal?AbortSignal.any([signal,timeout]):timeout)
      assert(response?.opened,'系统未接受定位请求')
      record.revealed=true
    }catch(e){
      record.revealWarning=`已导出，但未能在文件管理器中定位：${String(e.message||e).slice(0,180)}`
      record.warnings=[...record.warnings||[],record.revealWarning]
    }
  }
  // Defaults only apply to newly created tracks. Never retarget old work on open/import.
  initialize(p,previous){
    const cfg=this.settings()
    for(const t of p.tracks){if(previous?.has(t.id)||t.instrument||!cfg.defaults[t.kind])continue
      const id=cfg.defaults[t.kind];t.instrument=id
      if(cfg.presets[t.kind])t.preset={...cfg.presets[t.kind]}
    }
    return p
  }
  local(file){assert(typeof file==='string'&&file&& !/^[\\/]{2}/.test(file),'请提供本地工作区路径');const f=within(this.root,resolve(this.root,file));let ancestor=f;while(!fs.existsSync(ancestor))ancestor=dirname(ancestor);within(this.root,fs.realpathSync(ancestor));return f}
  folder(file){
    const dir=this.local(file),base=dataPath(this.root)
    within(base,dir);dataPath(this.root,relative(base,dir))
    fs.mkdirSync(dir,{recursive:true});return this.local(dir)
  }
  input(file,pattern){const p=this.local(file);assert(pattern.test(p)&&fs.statSync(p).isFile(),'文件格式不支持');return p}
  index(){return dataPath(this.root,'记录')}
  meta(id){return dataPath(this.root,'记录','projects',checkId(id)+'.json')}
  list(){const dir=join(this.index(),'projects');if(!fs.existsSync(dir))return [];return fs.readdirSync(this.local(dir)).filter(x=>/^[\w-]+\.json$/.test(x)).map(x=>fields(read(this.local(join(dir,x))),'id title revision updated parentId parentRevision')).sort((a,b)=>b.updated-a.updated)}
  state(sid){const f=dataPath(this.root,'记录','sessions',checkId(sid)+'.json');return fs.existsSync(f)?read(f):{}}
  update(sid,patch){const f=this.local(join(this.index(),'sessions',checkId(sid)+'.json'));this.folder(dirname(f));store(f,{...this.state(sid),...patch})}
  load(meta,rev=meta.revision){
    const rec=meta.versions.find(v=>v.revision===rev);assert(rec,'版本不存在')
    const dir=within(dataPath(this.root,'作品'),this.local(meta.dir)),file=within(dir,this.local(rec.file))
    const p=read(dataPath(this.root,relative(dataPath(this.root),file)))
    assert(p.id===meta.id&&p.revision===rev,'工程版本标识不符');return validate(p)
  }
  check(sid,a){
    const state=this.state(sid)
    assert(a.id,'MISSING_PROJECT_ID: 用 music_project get 读取 id 和 revision')
    assert(state.id&&a.id===state.id,'PROJECT_CHANGED: 当前工程已切换，请重新读取')
    const m=read(this.meta(state.id))
    assert(a.revision!=null,`MISSING_REVISION: 缺少 revision，当前 v${m.revision}。请核对后传入版本号。`)
    assert(m.revision===a.revision,'REVISION_CONFLICT: 版本冲突：磁盘现为 v'+m.revision+'。已保留草稿，请另存或重新读取。');return m
  }
  commit(sid,p,label,meta,manual=false,{parent,baseline,code,importTrack,agentScore=false}={}){
    validate(p);for(const asset of p.assets||[])this.local(asset.path)
    for(const t of p.tracks){for(const c of t.clips)this.local(c.path);if(t.externalVocal)checkExternalPath(this.root,t.externalVocal.path)}
    const f=this.meta(p.id);this.folder(dirname(f));if(meta){this.check(sid,meta);assert(p.id===meta.id,'工程不匹配')}else assert(!fs.existsSync(f),'请创建新工程编号')
    // Only trusted tool entry points opt in. Never infer origin from project data,
    // an op, or the version label. Explicit locks remain enforced by edit/merge.
    const before=meta?this.load(meta):agentScore&&parent?this.load(parent):null
    if(meta&&!agentScore)protectLuo(before,p,this.settings().guideOnly,importTrack)
    const rebind=agentScore&&luoRebindHint(before,p)
    const dir=this.folder(meta?.dir||(parent?join(parent.dir,'试验',p.id):dataPath(this.root,'作品',safe(p.title),'工程',p.id)));p.revision=(meta?.revision||0)+1
    const file=join(dir,`v${String(p.revision).padStart(4,'0')}-${uid().slice(0,8)}.json`),updated=Date.now();const rec={revision:p.revision,label:String(label||'编辑').slice(0,160),manual,updated,file:relative(this.root,file)}
    const m={...meta,id:p.id,title:p.title,revision:p.revision,updated,dir:relative(this.root,dir),versions:[...meta?.versions||[],rec]}
    if(parent){m.parentId=parent.id;m.parentRevision=parent.revision}
    if(code){
      const scripts=this.folder(join(dir,'制作'))
      const script=join(scripts,`v${p.revision}-${uid()}.py`)
      fs.writeFileSync(script,code,{flag:'wx',encoding:'utf8'})
      rec.script=relative(this.root,script)
    }
    if(baseline){const source=join(dir,`source-${uid()}.json`);store(source,baseline);m.baseline=relative(this.root,source)}
    rec.baseline=m.baseline
    store(file,p);store(f,m);if(!meta&&!parent)this.update(sid,{id:p.id});return {...summary(p),file,script:rec.script&&this.local(rec.script),parentId:m.parentId,...(rebind&&{rebind})}
  }
  mergeDraft(m,p,incoming){
    const {project,conflicts,summary:changes}=mergeScore(read(this.local(m.baseline)),p,incoming)
    if(conflicts.length)return {status:'conflict',id:p.id,revision:p.revision,changes,conflicts:conflicts.slice(0,16),conflictsTotal:changes.conflicts,hint:'未写入。核对双方修改，保留手调，调整源稿再同步。'}
    return {project,changes}
  }
  mergeSource(sid,a,m,p,incoming,code,ui=false){
    const draft=this.mergeDraft(m,p,incoming)
    if(draft.status==='conflict')return draft
    return {...this.commit(sid,draft.project,a.label||'同步 SDK 稿',m,ui,{baseline:incoming,code,agentScore:!ui}),status:'synced',changes:draft.changes}
  }
  async parseFragment(sid,a,guard,signal){
    assert(this.parseScore,'未接入 DSH SDK 运行环境')
    assert((a.code!=null)!==(a.path!=null),'请提供 code 或工作区内的 .py 片段路径，二选一')
    assert((a.id!=null)===(a.revision!=null),'同步时须同时提供 id 和 revision；新建时全部省略')
    const active=this.state(sid).id,m=a.id!=null?this.check(sid,a):null
    if(m)assert(m.baseline,'当前工程无 SDK 基线，不能覆盖；请用 edit 修改或另建工程')
    let code=a.code
    if(a.path!=null){
      const file=this.input(a.path,/\.py$/i)
      assert(fs.lstatSync(file).isFile()&&fs.statSync(file).size<=maxScoreBytes,'SDK 片段需为 ≤128 KiB 的普通文件')
      code=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
    }
    assert(typeof code==='string'&&code.trim()&&Buffer.byteLength(code)<=maxScoreBytes,'SDK 谱曲片段不能为空或超过 128 KiB')
    const {project:source,report}=await this.parseScore(code,{sid,workspace:this.root,signal})
    guard();signal?.throwIfAborted()
    assert(active===this.state(sid).id,'解析时已切换工程，未写入')
    if(m)this.check(sid,a)
    validate(source)
    assert(/^sdkp_[a-f0-9]{32}$/.test(source.id)&&source.tracks.every(t=>t.kind!=='audio'&&!t.clips.length&&!t.take),'SDK 返回了非乐谱数据')
    if(report.implicitGains?.length)initializeFragmentGains(source,report.implicitGains,m&&read(this.local(m.baseline)))
    stripManual(source)
    const checks=scoreCheck(source)
    const stats={events:checks.total,checks:checks.counts,warnings:report.warnings,warningCount:report.warning_count}
    return {source,code,report,stats,m,active}
  }
  async submit(sid,a,guard,signal){
    const {source,code,report,stats,m,active}=await this.parseFragment(sid,a,guard,signal)
    guard();signal?.throwIfAborted()
    assert(this.state(sid).id===active,'解析时已切换工程，未写入')
    if(a.validateOnly===true)return {status:'validated',written:false,...stats,title:source.title,duration:report.duration,tracks:report.tracks}
    const result=m?this.mergeSource(sid,a,m,this.load(m),source,code):
      {...this.commit(sid,{...structuredClone(source),id:uid()},a.label||'提交 SDK 乐谱',null,false,{baseline:source,code,agentScore:true}),status:'created'}
    if(result.status==='conflict')return result
    if(m){const actual=scoreCheck(this.load(read(this.meta(m.id))));stats.events=actual.total;stats.checks=actual.counts}
    return {...result,...stats,written:true}
  }
  status(sid,a){const s=this.state(sid),m=s.id?read(this.meta(s.id)):null,j=this.uiJob(sid)
    const cfg=this.settings()
    const info={enabled:true,workspace:this.root,id:s.id,parentId:m?.parentId,revision:m?.revision,job:j,outputs:this.uiHistory(sid,s,m),preset:s.preset||{format:'eamusic',vocalMode:'a2'},guideOnly:cfg.guideOnly===true,sfzEngine:cfg.sfzEngine,formats:cfg.formats,configRevision:cfg.revision}
    if(a.id&&a.id===s.id&&a.revision===m?.revision)return {...info,unchanged:true}
    const project=m?this.load(m):null
    return {...info,project,bindings:this.bindingStates(project),versions:m?.versions.slice(-100).reverse()||[]}
  }
  bindingStates(p){return Object.fromEntries((p?.tracks||[]).filter(t=>t.externalVocal||t.pendingSinger).map(t=>[t.id,t.pendingSinger?'pending':externalStatus(p,t)]))}
  upload(sid,a){let u=this.uploads.get(sid);if(a.offset===0){assert(/\.(wav|mp3|ogg|flac|m4a|mid|midi|eamusic|json|svip3|musicxml|xml)$/i.test(a.name),'不支持该格式');const dir=this.folder(join(this.index(),'imports',uid()));u={offset:0,file:join(dir,safe(path.parse(a.name).name)+extname(a.name).toLowerCase())};this.uploads.set(sid,u)}
    assert(u&&a.offset===u.offset&&typeof a.chunk==='string'&&a.chunk.length<=1500000&&u.offset<536870912,'分块顺序或大小错误');const b=Buffer.from(a.chunk,'base64');fs.appendFileSync(this.local(u.file),b);u.offset+=b.length;if(a.last)this.uploads.delete(sid);return {path:u.file,offset:u.offset}}
  chunk(sid,a){const s=this.state(sid);assert(this.uiHistory(sid,s,s.id?read(this.meta(s.id)):null).some(x=>x.files.includes(a.path)),'不在此会话的试听记录中');return this.audioChunk(a.path,a.offset)}
  audioChunk(file,offset){const f=this.input(file,audio),size=fs.statSync(f).size;assert(Number.isInteger(offset)&&offset>=0&&offset<size&&size<=536870912,'音频过大或读取位置无效');const b=Buffer.alloc(Math.min(768*1024,size-offset)),fd=fs.openSync(f,'r');try{const n=fs.readSync(fd,b,0,b.length,offset);assert(n,'读取失败');return {chunk:b.subarray(0,n).toString('base64'),size}}finally{fs.closeSync(fd)}}
  cancel(sid){const j=this.jobs.get(sid);if(j&&['queued','running'].includes(j.view.status)){j.controller.abort();j.view.status='cancelling'}return j?.view||{status:'idle'}}
  // Wait on this session's exact job, never on later work in the shared queue.
  enqueue(sid,work){
    const entry=this.jobs.get(sid)
    entry.waiters=new Set();entry.queued=Date.now()
    const run=async()=>{
      entry.started=Date.now()
      try{return await work()}
      catch(e){return Object.assign(entry.view,{status:entry.controller.signal.aborted?'cancelled':'failed',error:String(e.message||e).slice(0,1000)})}
      finally{
        entry.view.elapsedSeconds=(Date.now()-entry.started)/1000
        for(const done of entry.waiters)done()
        entry.waiters.clear()
      }
    }
    this.queue=entry.done=this.queue.then(run,run)
  }
  async jobStatus(sid,a,guard,signal){
    const entry=this.jobs.get(sid)
    if(!entry){assert(!a.jobId,'JOB_NOT_FOUND: 当前会话无此任务');return {status:'idle'}}
    const job=entry.view,active=()=>['running','queued','cancelling'].includes(job.status)
    assert(!a.jobId||job.jobId===a.jobId,'JOB_CHANGED: 任务已切换，请重新读取当前状态')
    assert(!a.until||a.until==='completed','until 仅支持 completed（含失败和取消）')
    const ms=a.timeoutMs??600000
    assert(Number.isSafeInteger(ms)&&ms>=0&&ms<=600000,'timeoutMs 范围 0–600000')
    assert(a.wait!==false||a.until==null&&a.timeoutMs==null,'wait:false 不与 until 或 timeoutMs 同用')
    if((a.wait||a.until||a.timeoutMs!=null)&&active()&&ms){
      signal?.throwIfAborted()
      await new Promise((resolve,reject)=>{
        const abort=()=>{cleanup();reject(signal.reason)}
        const finish=()=>{cleanup();resolve()}
        const cleanup=()=>{clearTimeout(timer);entry.waiters.delete(finish);signal?.removeEventListener('abort',abort)}
        const timer=setTimeout(finish,ms)
        entry.waiters.add(finish);signal?.addEventListener('abort',abort,{once:true})
      })
    }
    guard();signal?.throwIfAborted()
    const result=structuredClone(job)
    if(active()){
      result.elapsedSeconds=entry.started?(Date.now()-entry.started)/1000:0
      if(a.wait||a.until||a.timeoutMs!=null)result.timedOut=true
    }
    const s=this.state(sid)
    if(job.delivery?.current&&((job.id!==s.id&&job.parentId!==s.id)||read(this.meta(job.id)).revision!==job.revision)){
      result.delivery={...job.delivery,current:false,ready:false,next:'review',blockers:['工程已切换或更新，请核对修订']}
    }
    return result
  }
  async audit(a,signal){
    const cat=await this.library.catalog(a.refresh===true),inst=cat.instruments.find(t=>t.id===a.source)
    assert(inst,'请先用 sources 查询实际音源 ID')
    assert((a.bank==null)===(a.program==null),'bank 与 program 必须成对指定')
    const preset=a.bank!=null?{bank:a.bank,program:a.program}:inst.preset??inst.presets?.[0]
    return auditSource(inst,{signal,deep:a.deep===true,preset,keys:a.keys})
  }
  async run(sid,a,{ui=false,guard=()=>{},signal}={}){
    guard();const {action}=a
    if(ui&&action==='status')return this.status(sid,a)
    if(ui&&action==='upload')return this.upload(sid,a)
    if(ui&&action==='chunk')return this.chunk(sid,a)
    if(ui&&action==='monitor')return this.monitor(sid,a,guard,signal)
    if(ui&&action==='monitorLevel')return this.monitorLevel(sid,a,guard,signal)
    if(ui&&action==='monitorChunk')return this.monitorChunk(sid,a)
    if(ui&&action==='render'&&a.autoPreview===true)return this.autoRender(sid,a,guard)
    if(ui&&action==='cancel'&&a.jobId&&a.jobId===this.previewJobs.get(sid)?.view.jobId)return this.cancelPreview(sid)
    const workspace=this.root
    if(['bandEnvironment','transcribeBand','bandSummary','bandChunk','applyBand'].includes(action))return bandAction(this,sid,a,{ui,guard,signal})
    if(action==='run')return (await import('./runtime/run.js')).musicRun(this,sid,a,{guard,signal})
    if(action==='capabilities')return capabilities(this,a,signal)
    if(action==='probeModel')return probeModel(this,a,signal)
    if(['branch','compareBranches','mergeBranch'].includes(action)){
      assert(!ui,'分支操作通过会话工具提交');return branches(this,sid,a,{guard,signal})
    }
    if(action==='exportCapabilities'){
      const m=a.id!=null||a.revision!=null?this.check(sid,a):null
      return exportCapabilities(m?this.load(m):null,a)
    }
    if(['inspectAudio','listAssets','importAudio','replaceAudio','relinkAssets','addAudioTrack','bindBacking','editAudio'].includes(action))return assets(this,sid,a,{guard,signal})
    if(['prepareCover','separate','transcribeMelody','alignLyrics','analysisSummary','applyAnalysis','visualize','analysisImage'].includes(action))return pipeline(this,sid,a,{guard,signal,ui})
    if(['workspaceCheck','initialize','repair'].includes(action)){
      signal?.throwIfAborted();return workspaceHealth(workspace,action!=='workspaceCheck')
    }
    const {common,extensions}=localInstall
    if(action==='knowledgeSearch'||action==='knowledgeRead'){
      const {query,id,offset,limit}=a
      return (await knowledge())[action]({workspace,common,extensions,query,id,offset,limit,budget:this.settings().budget})
    }
    const s=this.state(sid)
    if(action==='start'){
      const m=s.id?read(this.meta(s.id)):null,cfg=this.settings()
      return {version:'0.27.2',mode:'auto',formats:cfg.formats,current:m?{id:m.id,title:m.title,revision:m.revision}:null,defaults:cfg.defaults,presets:cfg.presets,sdkDir,workspace,tpq:480}
    }
    if(action==='prepare'){
      const result=await prepare(this.library,a,signal)
      if(a.sdk!==false){
        try{
          assert(this.parseScore,'未连接 SDK 解析服务')
          if(a.refresh||!(this.sdkChecked>Date.now()-300000)){
            const probe=await this.parseScore("s=Project('SDK',bars=1)\ns.instrument('keys').play(Phrase([(0,1,60,90)]))",{sid,workspace,signal})
            assert(probe.project?.tracks?.[0]?.notes?.length===1,'SDK 解析异常')
            this.sdkChecked=Date.now()
          }
          result.environment.sdkReady=true
        }catch(e){signal?.throwIfAborted();result.environment.sdkReady=false;result.environment.sdkError=String(e.message).slice(0,200)}
      }
      guard();const id=this.state(sid).id
      return {...result,current:id?fields(read(this.meta(id)),'id revision title'):null,defaults:this.settings().defaults,presets:this.settings().presets}
    }
    if(action==='audit')return this.audit(a,signal)
    if(action==='produce'||action==='remix'){
      assert(!ui,'请通过会话音乐工具制作')
      this.cancelPreview(sid);return production(this,sid,a,{guard,signal})
    }
    if(action==='submit'){assert(!ui,'提交 SDK 片段请使用音乐工具');return this.submit(sid,a,guard,signal)}
    if(action==='guide'&&a.topic==='submit')return fs.readFileSync(join(sdkDir,'submit.md'),'utf8')
    if(action==='guide'&&a.topic==='studio')return fs.readFileSync(new URL('./studio.md',import.meta.url),'utf8')
    if(action==='guide'&&['runtime','band'].includes(a.topic))return fs.readFileSync(new URL(`./${a.topic}/guide.md`,import.meta.url),'utf8')
    if(action==='guide')return a.topic==='quickstart'?quick:a.topic==='api'?api:a.topic==='sdk'?`Python SDK 路径：${sdkDir}\n`+fs.readFileSync(join(sdkDir,'quick.md'),'utf8').replace('"<SDK_DIR>"',()=>JSON.stringify(sdkDir)):(await knowledge()).guide(a.topic||'index',workspace,{common,extensions})
    if(action==='sources'){const cat=await this.library.catalog(a.refresh===true);return ui?cat:listing(cat,a)}
    if(action==='listen')return listen(this.input(a.path,audio),a,workspace)
    if(action==='history')return this.library.legacy(a)
    if(action==='analyze')return analyze(this.input(a.path,audio))
    if(action==='list')return ui?this.list():slicePage(this.list(),a)
    if(action==='job')return this.jobStatus(sid,a,guard,signal)
    if(action==='cancel'){if(a.jobId)assert(this.jobs.get(sid)?.view.jobId===a.jobId,'任务已切换，请重读状态');return this.cancel(sid)}
    if(action==='preset'){const preset=options(a);assert(fmt.includes(preset.format),'无效格式');delete preset.range;delete preset.tracks;this.update(sid,{preset});return preset}
    if(['create','edit','experiment'].includes(action)&&Array.isArray(a.ops)&&a.ops.some(o=>o?.op==='addTrack'&&(o.instrument!=null||o.voice!=null))){
      checkAddedSources(a.ops,await this.library.catalog());guard();signal?.throwIfAborted()
    }
    if(action==='create')return this.commit(sid,this.initialize(create(a)),'新建',null,ui,{agentScore:!ui})
    if(action==='open'){const m=read(this.meta(a.id)),p=this.load(m);this.update(sid,{id:m.id});return summary(p)}
    if(action==='import'){
      const isAudio=audio.test(a.path),file=this.input(a.path,isAudio?audio:score),m=a.append?this.check(sid,a):null
      let p
      if(isAudio){
        return assets(this,sid,{action:'importAudio',role:'audio',title:path.parse(file).name,path:file,start:a.start,...(m&&{id:m.id,revision:m.revision,track:a.track})},{guard,signal})
      }
      p=await importScore(file,fields(a,'singer'));stripManual(p,{external:true})
      if(m){
        const prev=this.load(m)
        for(const item of p.assets||[]){
          const existing=prev.assets?.find(x=>x.id===item.id)
          assert(!existing||equal(existing,item),'追加的音频素材 ID 冲突，未写入')
          if(!existing)(prev.assets??=[]).push(item)
        }
        for(const t of p.tracks){
          t.id=uid()
          const moved=new Map(),move=id=>{if(!moved.has(id))moved.set(id,uid());return moved.get(id)}
          for(const n of t.notes)n.id=move(n.id)
          for(const c of t.clips)c.id=uid()
          if(t.expressionLayers){
            for(const base of t.expressionLayers.bases)base.id=move(base.id)
            for(const layer of t.expressionLayers.items)for(const edit of layer.edits)edit.noteId=move(edit.noteId)
          }
        }
        prev.tracks.push(...p.tracks);prev.warnings=[...prev.warnings||[],'追加轨道按当前工程的速度、拍号解释'];fitLength(prev);p=prev
      }
      if(/\.svip3$/i.test(file))for(const t of p.tracks.slice(m?this.load(m).tracks.length:0)){
        if(t.kind==='vocal'&&t.notes.length)t.pendingSinger=t.xs?.singer==='75805007-db40-4125-a22e-87742c6d3e65'?'洛天依':'X Studio'
      }
      const baseline=!m&&/\.eamusic$/i.test(file)?structuredClone(p):undefined
      if(!m)p.id=uid();guard();return this.commit(sid,p,`导入 ${basename(file)}`,m,false,{baseline})
    }
    if(ui&&action==='rescue'){const p=a.project;p.id=uid();p.title=p.title.slice(0,120)+' · 草稿副本';return this.commit(sid,p,'保留冲突草稿',null,true)}
    if(!s.id&&action==='get')return {project:null,hint:'请新建、打开或导入工程'}
    assert(s.id,'尚无当前工程')
    const child=action==='render'&&a.id&&a.id!==s.id
    const m=read(this.meta(child?a.id:s.id))
    if(child)assert(m.parentId===s.id&&m.revision===a.revision,'试验工程版本或主工程不匹配')
    const p=this.load(m)
    if(action==='get'){
      const saved=Object.fromEntries(Object.entries(pinned(s,m)).map(([k,x])=>[k,{...fields(x,'id path scope revision duration'),current:x.id===p.id&&x.revision===p.revision,exists:fs.existsSync(this.local(x.path))}]))
      return {...summary(p),parentId:m.parentId,canSync:!!m.baseline,saved,formats:this.settings().formats,preset:s.preset,outputs:s.outputs?.filter(x=>x.id===p.id).slice(0,4).map(x=>fields(x,'path action format revision scope ready')),job:this.jobs.get(sid)?.view?.status,latest:fields(m.versions.at(-1),'revision label manual updated file script')}
    }
    if(action==='check')return scoreCheck(p,a)
    if(['inspectPhrase','audition','compareMelody','measureScore'].includes(action)){
      if(a.id!=null||a.revision!=null)this.check(sid,a)
      if(action==='measureScore')return measureScore(p,a)
      return inspectMusic(this,sid,p,a,{guard,ui,signal})
    }
    if(action==='phonemes'){
      const track=resolveTrack(p,a.track)
      assert(track.kind==='vocal','请选择歌声音轨')
      if(ui)this.check(sid,a)
      const source=ui?a.draft:track
      assert(source&&Array.isArray(source.notes)&&source.notes.length<=50000,'无效歌声轨')
      const voice=source.voice||'qixuan-2.7.0',role=source.role||'natural'
      const approved=({qixuan:'qixuan-2.7.0',beike:'beike-0.6.0'})[voice]||voice
      assert(typeof approved==='string'&&['qixuan-2.7.0','beike-0.6.0'].includes(approved)&&['natural','warm','bright'].includes(role),'无效声库或角色')
      assert(!this.settings().disabled?.includes(approved),'所选声库已禁用')
      const offset=ui?0:Math.max(0,a.offset|0),limit=ui?5000:Math.min(64,Math.max(1,a.limit||12))
      const list=source.notes.slice(offset,offset+limit)
      assert(!ui||list.length===source.notes.length,'一次最多分析 5000 个音符')
      // A page must not turn the second character of a word into an isolated
      // pronunciation or misinterpret the first visible tied note as orphaned.
      let first=offset,last=offset+list.length
      if(!ui&&list.length){
        while(first>0&&last-first<5000&&source.notes[first-1].start+source.notes[first-1].duration===source.notes[first].start)first--
        while(last<source.notes.length&&last-first<5000&&source.notes[last-1].start+source.notes[last-1].duration===source.notes[last].start)last++
      }
      const notes=source.notes.slice(first,last).map(n=>{
        checkId(n.id)
        assert(Number.isInteger(n.start)&&n.start>=0&&Number.isInteger(n.duration)&&n.duration>0&&n.start+n.duration<=100000000,'音素分析的音符时间无效')
        assert(typeof (n.lyric??'')==='string'&&(n.lyric??'').length<=100&&typeof (n.pinyin??'')==='string'&&(n.pinyin??'').length<=60,'歌词拼音格式错误')
        assert(n.consonant==null||Number.isInteger(n.consonant)&&n.consonant>=0&&n.consonant<n.duration,'声母时长须为非负整数且小于音长')
        return fields(n,'id lyric start duration pinyin consonant')
      })
      const {vocalInfo}=await import('./render/instruments.js')
      const info=await vocalInfo({id:track.id,voice:approved,role,kind:'vocal',notes},signal)
      guard();this.check(sid,p)
      if(ui)return info
      return {id:p.id,revision:p.revision,track:track.id,voice:approved,offset,total:source.notes.length,next:offset+limit<source.notes.length?offset+limit:null,
        ...info,notes:info.notes.slice(offset-first,offset-first+list.length).map((n,i)=>({...n,manual:list[i].phonemes,curves:Object.keys(list[i].vocalCurves||{})}))}
    }
    if(action==='preflight'){
      this.check(sid,a)
      const catalog=await this.library.catalog(a.refresh===true)
      const result=await preflight(p,{catalog,workspace,signal,vocalMode:a.vocalMode})
      guard();this.check(sid,a);return {...result,id:p.id,revision:p.revision}
    }
    if(['locate','diagnose','pronunciationReview','express','ornament','adaptSinger','perform','layers','setLayer','compareLayer'].includes(action)||action==='read'&&a.detail){
      if(a.id!=null||a.revision!=null)this.check(sid,a)
      const {result,ops}=expression(p,a)
      if(!ops?.length||a.previewOnly)return {...result,id:p.id,revision:p.revision,written:false}
      assert(!ui,'调教写入请通过会话工具提交');this.check(sid,a)
      const notices=[];applyOps(p,ops,notices);guard();signal?.throwIfAborted()
      const saved=this.commit(sid,p,a.label||'局部调教 · '+action,m,false,{agentScore:true})
      return {...result,...fields(saved,'id revision file rebind'),written:true,notices}
    }
    if(action==='read')return page(p,a)
    if(action==='versions')return m.versions.slice(-100).reverse()
    if(action==='diff'){const old=this.load(m,a.from),next=a.to?this.load(m,a.to):p;return a.summaryOnly?changes(old,next,a):diff(old,next)}
    if(action==='review')return (await knowledge()).review(p,{trackId:a.track?resolveTrack(p,a.track).id:undefined,range:rangeOf(p,a.range),limit:a.limit})
    if(['motif','harmony'].includes(action)){const o=fields(a,'action track range notes limit stepTicks maxFiles');if(a.comparePath)o.comparePath=this.input(a.comparePath,score);else if(a.history){dataPath(workspace,'作品');o.workspace=dataPath(workspace)}return research(p,o)}
    if(!child)this.check(sid,a)
    if(action==='verifyExport'){
      const result=await verifyExport(p,this.input(a.path,/\.svip3$/i),await exportBacking(this,p,a.backingPath,signal))
      guard();this.check(sid,a);return result
    }
    if(action==='edit'&&a.ops?.length===1&&a.ops[0]?.op==='assignSource'){
      const op=a.ops[0],rev=this.settings().revision,preview=op.preview===true
      assert(op.configRevision==null||op.configRevision===rev,'音源库已更新，请重新选择')
      const catalog=await this.library.catalog()
      const result=await assignSource(p,op,catalog,{ui,signal,preview})
      guard();signal?.throwIfAborted();this.check(sid,a)
      assert(rev===this.settings().revision,'音源库已更新，请重新选择')
      if(preview||result.requires)return {...result,id:p.id,revision:p.revision,configRevision:rev}
      if(op.audition){
        assert(ui&&op.method==='mute','临时试奏仅供编辑器使用')
        const view=await this.autoRender(sid,{...a,vocalMode:'off'},guard,{project:p,track:op.track,name:result.name,count:result.count})
        assert(view.jobId,'正在渲染其他任务，请稍后再试')
        return {written:false,trial:true,jobId:view.jobId}
      }
      const label=({octave:'越界音移八度',manual:'替换越界音',split:'拆分备用轨',mute:'越界音静音'})[op.method]||'分配音源'
      const saved=this.commit(sid,p,`${label} · ${result.name||result.source}`,m,ui,{agentScore:!ui})
      return {...fields(saved,'id revision file'),written:true,track:op.track,source:result.source,count:result.count}
    }
    if(ui&&action==='manageTrack'){
      const cfg=this.settings(),catalog=a.op==='source'?await this.library.catalog():undefined
      guard();signal?.throwIfAborted();this.check(sid,a)
      assert(cfg.revision===this.settings().revision,'音源或设置已更改，请重新打开轨道菜单')
      const label=manageTrack(p,a,cfg.guideOnly,catalog)
      // Only host-selected fields can change here. Switching singer may unlink
      // the target's take, but cannot replace its notes or touch another lane.
      return this.commit(sid,p,label,m,true,{importTrack:a.track})
    }
    if(['importVocalScore','bindVocal','unbindVocal'].includes(action)){
      const t=resolveTrack(p,a.track)
      assert(t.kind==='vocal'&&!t.locked,'请先选中未锁定的歌声轨道')
      const luo=isLuoTrack(t)
      if(action!=='unbindVocal'){
        if(action==='importVocalScore')assert(a.scorePath,'请选择 X Studio 单声部乐谱')
        if(a.scorePath){
          assert(!t.notes.some(n=>n.locked),'含锁定音符，不能整轨换谱')
          const score=await importScore(this.input(a.scorePath,/\.svip3$/i)),voices=score.tracks.filter(x=>x.kind==='vocal'&&x.notes.length)
          assert(voices.length===1,'回录换谱只支持单声部 SVIP3，请单独导出此声部')
          const tempo=q=>q.tempo.map(({tick,bpm})=>[tick,bpm])
          assert(score.bpm===p.bpm&&score.beats===p.beats&&equal(tempo(score),tempo(p)),'速度或拍号不一致，请另开工程对齐')
          if(luo)assert(isLuoTrack(voices[0]),'该声部不是洛天依，请在 X Studio 核对歌手')
          t.notes=voices[0].notes;t.xs=voices[0].xs
          fitLength(p)
          markManual(this.load(m),p)
        }
        if(action==='importVocalScore'){
          delete t.externalVocal;t.pendingSinger=isLuoTrack(t)?'洛天依':'X Studio'
        }else{
          const singer=luo||isLuoTrack(t)?'洛天依':a.singer||t.pendingSinger||'外部歌声'
          if(luo&&a.singer)assert(isLuoTrack({kind:'vocal',singer:a.singer}),'请仅绑定本轨洛天依干声')
          t.externalVocal=await bindExternal(this.root,p,t,a.path,a.offsetSeconds,singer,signal)
          delete t.pendingSinger
        }
      }else{
        assert(t.externalVocal||t.pendingSinger,'此轨没有外部歌声');delete t.externalVocal
        if(luo)t.pendingSinger='洛天依';else delete t.pendingSinger
      }
      guard();signal?.throwIfAborted()
      const label=action==='importVocalScore'?'导入 X Studio 歌声谱':t.externalVocal?(a.scorePath?'换谱并绑定':'绑定')+' · '+t.externalVocal.singer:'解除外部歌声'
      return this.commit(sid,p,`${label} · ${t.name}`,m,ui,{importTrack:t.id})
    }
    if(action==='edit'){
      const old=new Set(p.tracks.map(t=>t.id)),notices=[],before=new Map(p.tracks.map(t=>[t.id,t.notes.length]))
      applyOps(p,a.ops,notices)
      const result=this.commit(sid,this.initialize(p,old),a.label,m,ui,{agentScore:!ui})
      if(ui)return result
      const names=new Set(a.ops.flatMap(o=>[o.track,o.dest]).filter(Boolean))
      const tracks=result.tracks.filter(t=>!old.has(t.id)||[t.id,t.kind,t.name,t.kind==='vocal'?'主唱':null].some(k=>names.has(k))||before.get(t.id)!==t.notes)
      if(result.rebind)notices.unshift(result.rebind)
      return {...fields(result,'id revision title duration file parentId rebind'),tracks,notices,operations:a.ops.length}
    }
    if(action==='sync'){
      assert(m.baseline,'没有 SDK 基线；请先导入 EAMUSIC 原稿，不自动覆盖旧工程')
      const incoming=await importScore(this.input(a.path,/\.eamusic$/i));stripManual(incoming);validate(incoming)
      guard();this.check(sid,a)
      return this.mergeSource(sid,a,m,p,incoming,undefined,ui)
    }
    if(action==='experiment'){
      assert(!m.parentId,'请从主工程建立试验')
      const trial=a.path?await importScore(this.input(a.path,score)):structuredClone(p)
      if(a.path)stripManual(trial,{external:true})
      trial.id=uid();trial.title=a.title||`${p.title.slice(0,108)} · 试验`
      const notices=[]
      if(a.ops){const old=new Set(trial.tracks.map(t=>t.id));applyOps(trial,a.ops,notices);this.initialize(trial,old)}
      guard();this.check(sid,a)
      return {...this.commit(sid,trial,'试验副本',null,ui,{parent:m,agentScore:!ui}),notices,activeId:m.id}
    }
    if(action==='finish'){
      const result=await finishFiles(this,p,m,a,this.settings(),guard)
      await this.revealExport(result,signal)
      const current=this.state(sid).id===p.id&&read(this.meta(p.id)).revision===p.revision
      if(result.files.length){this.update(sid,remember(this.state(sid),m,result));this.library.history=null}
      return {...result,current,delivery:{ready:current&&result.status==='done',scope:'files',current,next:current&&result.status==='done'?'deliver':'review'}}
    }
    if(action==='snapshot')return this.commit(sid,p,a.label||'快照',m)
    if(action==='restore'){const old=this.load(m,a.from);if(!ui){old.id=uid();old.title=old.title.slice(0,120)+' · v'+a.from;return this.commit(sid,old,'恢复为新工程')}m.baseline=m.versions.find(x=>x.revision===a.from).baseline;return this.commit(sid,old,'恢复 v'+a.from,m,true)}
    if(ui&&action==='save'){markManual(p,a.project);manualCheck(p,a.project);return {...this.commit(sid,a.project,a.label,m,true),project:a.project,bindings:this.bindingStates(a.project)}}
    assert(['render','export','compare','handoff','renderChanges'].includes(action),'未知音乐操作')
    if(a.exactSeconds!=null)assert(Number.isFinite(a.exactSeconds)&&a.exactSeconds>0&&a.exactSeconds<=1800,'请指定有效严格秒数')
    const prev=this.jobs.get(sid);assert(!prev||!['running','queued','cancelling'].includes(prev.view.status),'当前会话已有任务')
    this.cancelPreview(sid)
    const controller=new AbortController(),view={jobId:uid(),action,format:a.format,status:'queued',revision:p.revision,id:p.id,title:p.title,parentId:m.parentId,progress:0};this.jobs.set(sid,{controller,view})
    const work=async()=>{try{
      const signal=controller.signal;signal.throwIfAborted();guard();view.status='running';const opts={...s.preset,...options(a)};if(action==='render'&&!a.format)opts.format='wav'
      const format=['compare','renderChanges'].includes(action)?'wav':opts.format||'wav';assert(fmt.includes(format),'无效输出格式')
      const dir=this.folder(join(m.dir,'导出',`v${p.revision}-${view.jobId.slice(0,8)}`)),cacheDir=this.folder(join(m.dir,'.cache'))
      const params={...opts,workspace,dir,cacheDir,signal,format,range:rangeOf(p,a.range),tracks:a.tracks?.map(id=>resolveTrack(p,id).id),onProgress:(v,label)=>{view.progress=v;view.label=label}}
      if(action!=='compare'&&action!=='handoff'&&['wav','flac','mp3'].includes(format)){
        params.catalog=await this.library.catalog();signal.throwIfAborted();guard()
        const check=await preflight(p,{...params,selectedOnly:true})
        if(!check.ok){view.preflight=check;throw Error(check.errors.map(e=>`${e.name||''} ${e.message}`).join('；').slice(0,1200))}
        for(const t of selectTracks(p,params))for(const c of t.clips)c.path=this.input(c.path,audio)
      }
      const latest=action==='handoff'&&history(s,m).find(x=>{
        const guide=x.guideOnly||x.notices?.some(n=>n.engine==='guide')
        if(guide&&!(a.allowGuide===true&&a.path===x.path))return false
        return x.id===p.id&&x.revision===p.revision&&x.action!=='compare'&&x.ready!==false&&(!x.scope||x.scope==='full'||x.scope==='guidePreview')&&audio.test(x.path)&&!x.trackNames?.length&&x.range?.[0]===0&&x.range[1]===end(p)&&(!a.path||x.path===a.path)
      })
      if(action==='renderChanges'){
        assert(Number.isInteger(a.from)&&a.from<p.revision,'请指定当前工程的较早版本 from')
        const old=this.load(m,a.from),check=await preflight(old,{...params,selectedOnly:true})
        assert(check.ok,check.errors.map(e=>e.message).join('；'))
        for(const t of selectTracks(old,params))for(const c of t.clips)c.path=this.input(c.path,audio)
        const r=await renderChanges(old,p,{...params,contextBars:a.contextBars})
        guard();signal.throwIfAborted();this.check(sid,a)
        const record={...r,id:p.id,revision:p.revision,title:p.title,action,format,created:Date.now(),scope:'comparison',ready:false}
        for(const f of r.files)assert(fs.statSync(within(dir,this.local(f))).size>0,'对比文件为空')
        this.update(sid,remember(this.state(sid),m,record))
        return Object.assign(view,{status:'done',progress:1,result:record})
      }
      if(latest)this.input(latest.path,audio)
      const backing=format==='svip3'?await exportBacking(this,p,a.backingPath,signal):undefined
      const result=action==='handoff'?await handoff(p,latest,dir):action==='compare'?await compare(this.input(a.path,audio),this.input(a.pathB,audio),params):['wav','flac','mp3'].includes(format)?await render(p,params):await exportScore(p,{dir,format,backingPath:backing,portable:a.portable})
      guard();signal.throwIfAborted();const files=[...new Set([result.path,...result.files||[]].filter(Boolean))];assert(files.length,'未产生文件');for(const f of files){within(dir,this.local(f));assert(fs.statSync(f).size>0,'输出为空')}
      const record={id:p.id,revision:p.revision,title:p.title,action,format,files,path:files[0],created:Date.now(),range:params.range,trackNames:params.tracks?.map(id=>resolveTrack(p,id).name),mode:params.mode,vocalMode:params.vocalMode||'guide',warnings:result.warnings,notices:result.notices}
      if(action==='handoff')record.format='handoff'
      if(action==='export'&&!['wav','flac','mp3'].includes(format)){
        delete record.mode;delete record.vocalMode;delete record.trackNames;record.range=[0,end(p)]
        Object.assign(record,{scoreExported:true,vocalSynthesized:false,verification:result.verification})
        if(result.portable)record.portable=result.portable
        if(format==='svip3')Object.assign(record,{scoreVerified:result.verification?.ok===true,backingLinked:!!result.verification?.backingLinked,requiresExternalSynthesis:true})
      }
      if(action==='export'||action==='handoff')await this.revealExport(record,signal)
      const state=this.state(sid),current=state.id===s.id&&read(this.meta(p.id)).revision===p.revision
      const purpose=a.purpose||'preview'
      const delivery=result.analysis?assess(p,record,result,{current,parentId:m.parentId,exactSeconds:a.exactSeconds,purpose}):undefined
      if(result.diagnostics){view.report=join(dir,'diagnostics.json');store(view.report,result.diagnostics);Object.assign(view,diagnosticSummary(result.diagnostics,a.reviewHints))}
      if(record.scoreExported){
        const ready=current&&record.scoreVerified!==false
        view.delivery={ready,current,scope:'files',next:ready?'deliver':'review',vocalSynthesized:false}
      }
      this.update(sid,remember(this.state(sid),m,record,delivery,purpose))
      const bad=record.scoreVerified===false
      Object.assign(view,{status:bad?'failed':'done',progress:1,result:record,delivery:delivery||view.delivery,analysis:result.analysis,cacheHits:result.cacheHits,...(bad&&{error:'SVIP3 回读不匹配，已保留文件，请复核 verification'})});return view
    }catch(e){view.status=controller.signal.aborted?'cancelled':'failed';view.error=String(e.message||e);return view}}
    this.enqueue(sid,work);return a.wait?await this.queue:{...view}
  }
}
function diff(a,b){const changed=[];for(const id of new Set([...a.tracks,...b.tracks].map(t=>t.id))){const x=a.tracks.find(t=>t.id===id),y=b.tracks.find(t=>t.id===id);if(equal(x,y))continue;const old=new Map(x?.notes.map(n=>[n.id,n])),now=new Map(y?.notes.map(n=>[n.id,n]));const different=[...new Set([...old.keys(),...now.keys()])].filter(i=>!equal(old.get(i),now.get(i)));changed.push({id,name:(y||x).name,fields:Object.keys({...x,...y}).filter(k=>!equal(x?.[k],y?.[k])),notes:different.length,examples:different.slice(0,5)})}return {from:a.revision,to:b.revision,fields:Object.keys({...a,...b}).filter(k=>!['tracks','revision'].includes(k)&&!equal(a[k],b[k])),changed}}
