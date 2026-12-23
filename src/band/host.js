import fs from 'node:fs'
import {join,relative,dirname,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {inventories} from '../bundles.js'
import {dataPath} from '../data-paths.js'
import {assert,validate} from '../score.js'
import {uid,track,fitLength} from '../base.js'
import {verifyAsset} from '../assets.js'
import {digest} from '../perception/host.js'
import {analyze,ff,input,media} from '../render/audio.js'
import {bandEnvironment,basicEnvironment,sixEnvironment,runPython} from './environment.js'

const all=['drums','bass','guitar','piano','other','vocals'],version='band-026.1'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const grid=p=>({bpm:p.bpm,beats:p.beats,tempo:p.tempo})
const key=x=>{assert(typeof x==='string'&&/^[\w-]{1,100}$/.test(x),'分析编号无效');return x}
const read=(file,cap=48*1024**2)=>{
  const s=fs.lstatSync(file);assert(s.isFile()&&s.size<=cap&&!relative(fs.realpathSync(file),file),'分析文件无效')
  return JSON.parse(fs.readFileSync(file,'utf8'))
}
const save=(file,value)=>{const tmp=file+'.'+uid()+'.part';fs.writeFileSync(tmp,JSON.stringify(value),{flag:'wx'});fs.renameSync(tmp,file)}
const base=(w,m)=>dataPath(w.root,relative(dataPath(w.root),w.local(m.dir)),'分析','乐器')
const cache=(w,...parts)=>dataPath(w.root,'记录','band-cache',...parts.map(key))
let tail=Promise.resolve()
function serial(fn){const task=tail.then(fn,fn);tail=task.catch(()=>{});return task}
export async function bandSetup(a,signal){
  const check=()=>bandEnvironment({op:a.op},{signal,device:a.device})
  return a.op==='probe'?serial(check):check()
}
async function source(w,p,a,signal){
  assert(!(a.path&&a.assetId),'path 与 assetId 二选一')
  const assetId=a.path?null:a.assetId||p.tracks.find(t=>t.backing)?.assetId||p.assets?.find(x=>x.role==='backing')?.id
  assert(assetId||a.path,'请选择已登记的音频素材或工作区音频路径')
  const file=assetId?await verifyAsset(w,p,assetId,signal):await media(a.path,w.root)
  const sha256=assetId?p.assets.find(x=>x.id===assetId).sha256:await digest(file,signal)
  return {file,assetId,sha256}
}
async function cached(w,type,identity,signal,build){
  const root=w.folder(cache(w,type,hash(identity))),pointer=join(root,'latest.json')
  if(fs.existsSync(pointer))try{
    const rec=read(pointer,65536),dir=cache(w,type,hash(identity),rec.id)
    assert(rec.identity===hash(identity)&&rec.files.length>0,'缓存标识不匹配')
    for(const [name,sha] of rec.files){assert(/^[\w.-]+\.(wav|json|npz)$/.test(name)&&basename(name)===name,'缓存文件名无效');const f=join(dir,name);assert(fs.lstatSync(f).isFile()&&await digest(f,signal)===sha,'缓存内容已变化')}
    return {dir,...rec,hit:true}
  }catch{signal?.throwIfAborted()}
  const id=uid(),dir=w.folder(join(root,id)),info=await build(dir)
  const names=type==='split'?all.map(s=>s+'.wav'):['notes.json',...fs.readdirSync(dir).filter(f=>/^[\w.-]+\.npz$/.test(f))]
  const files=[]
  for(const n of names){const f=join(dir,n);assert(fs.lstatSync(f).isFile()&&fs.statSync(f).size>0,'缺少缓存输出：'+n);files.push([n,await digest(f,signal)])}
  const rec={id,identity:hash(identity),info,files};save(pointer,rec)
  return {dir,...rec,hit:false}
}
function params(p,a){
  const {stem}=a,device=a.device??'auto'
  if(stem!==undefined){
    assert(all.includes(stem),'stem 须为 guitar/piano/bass/vocals/drums/other')
    assert(!a.separateOnly,'直接扒谱不执行分离，不能指定 separateOnly:true')
    assert(device!=='cuda','随包直接扒谱仅支持 auto / cpu，不使用外部 CUDA')
    assert(a.parts==null||Array.isArray(a.parts)&&a.parts.length===1&&a.parts[0]===stem,'直接扒谱请省略 parts 或只指定与 stem 一致的声部')
  }
  const parts=a.parts??(stem?[stem]:all.slice(0,5))
  assert(Array.isArray(parts)&&parts.length&&parts.length<=6&&parts.every(v=>all.includes(v))&&new Set(parts).size===parts.length,'请指定不重复的乐器声部')
  assert(['auto','cpu','cuda'].includes(device),'设备须为 auto / cpu / cuda')
  for(const k of ['quantize','threshold'])if(a[k]!=null)assert(Number.isFinite(a[k])&&a[k]>=0&&a[k]<=1,k+' 须在 0–1 之间')
  for(const k of ['splitLead','separateOnly','muteBacking'])if(a[k]!=null)assert(typeof a[k]==='boolean',k+' 需为布尔值')
  const {tuning=[40,45,50,55,59,64],frets=22,gridTicks=120}=a
  assert(Array.isArray(tuning)&&tuning.length>0&&tuning.length<=16&&tuning.every(x=>Number.isInteger(x)&&x>=0&&x<=127),'tuning 需为 1–16 个空弦 MIDI')
  assert(Number.isInteger(frets)&&frets>=0&&frets<=48&&Number.isInteger(gridTicks)&&gridTicks>=1&&gridTicks<=5760,'品数或量化网格超出范围')
  return {stem,parts,device,options:{...grid(p),device:stem?'cpu':device,quantize:a.quantize??0,gridTicks,tuning,frets,...(a.threshold!=null&&{threshold:a.threshold}),splitGuitar:a.splitLead===true}}
}
function summary(rec,data){
  const pending=data?.octaveReview?.length??0
  const tracks=(data?.tracks||[]).map(({name,kind,stem,role,notes},i)=>{
    let lo=Infinity,hi=-Infinity;for(const n of notes){lo=Math.min(lo,n.key);hi=Math.max(hi,n.key)}
    return {id:'part-'+i,name,kind,stem,role,count:notes.length,range:notes.length?[lo,hi]:null,
      ...(stem==='piano'&&pending>0&&{octaveReviewCount:pending})}
  })
  const limitations=pending?[`钢琴有 ${pending} 个短弱上八度可能是泛音，已另存待复核。bandSummary 查 octaveReview；显式阈值 0.35 可重测全部原候选。`,...data.limitations]:data?.limitations
  return {...rec,tracks,tempoCandidates:data?.tempoCandidates?.slice(0,5),keyCandidates:data?.keyCandidates?.slice(0,4),limitations,
    chords:data?.chords?.length,sections:data?.sections?.length,evidence:data?.evidence}
}
async function withDecoded(dir,src,signal,fn){
  const wav=join(dir,'input.wav')
  try{
    await ff([...input(src.file),'-map','0:a:0','-ac','2','-ar','44100','-c:a','pcm_f32le',wav],signal)
    assert(await digest(src.file,signal)===src.sha256,'录音在解码时发生变化')
    return await fn(wav)
  }finally{if(dirname(wav)===dir&&basename(wav)==='input.wav'&&fs.lstatSync(wav,{throwIfNoEntry:false})?.isFile())fs.unlinkSync(wav)}
}
export async function computeBand(w,m,p,a,{signal,check,step=()=>{}}){
  const {stem,parts,device,options}=params(p,a),src=await source(w,p,a,signal)
  const env=await (stem?basicEnvironment(signal):sixEnvironment(signal));assert(env.available,env.message)
  const model=stem?[env.sha256]:[await digest(env.weights,signal),await digest(env.onnx,signal)]
  const info=await analyze(src.file,{workspace:w.root,signal});assert(info.duration>=.2&&info.duration<=1800,'音频须为 0.2–1800 秒')
  const splitID=[version,src.sha256,device,model[0]],scale=stem ? .02 : a.separateOnly ? 1 : .62
  step(.01,'等待乐器分析引擎')
  return serial(async()=>{
    check()
    const split=stem?null:await cached(w,'split',splitID,signal,dir=>withDecoded(dir,src,signal,wav=>
      runPython(env,{action:'split',dir,wav,device},signal,(v,l)=>step(.02+v*(scale-.04),l))))
    check()
    const stems=split?all.map(stem=>({stem,path:join(split.dir,stem+'.wav')})):[]
    let report,data
    if(!a.separateOnly){
      step(scale,'分析乐器候选与节奏')
      const identity=stem?['direct-v1',src.sha256,inventories.get('a2/runtime'),model,options,parts]
        :[version,'midi-retrigger-v1',split.files,model[1],options,parts]
      if(parts.includes('piano')&&options.threshold==null)identity.push('piano-octave-review-v1')
      report=await cached(w,'notes',identity,signal,dir=>{
        const transcribe=selected=>runPython(env,{action:'analyze',dir,device:options.device,options,parts,direct:!!stem,stems:selected},signal,(v,l)=>step(scale+(.98-scale)*v,l))
        if(stem)return withDecoded(dir,src,signal,wav=>transcribe({[stem]:wav}))
        return transcribe(Object.fromEntries(stems.filter(x=>parts.includes(x.stem)).map(x=>[x.stem,x.path])))
      })
      data=read(join(report.dir,'notes.json'))
      assert(Array.isArray(data.tracks)&&data.tracks.length<=16,'转谱返回轨道异常')
    }
    check();assert((await source(w,p,src.assetId?{assetId:src.assetId}:{path:src.file},signal)).sha256===src.sha256,'源音频已变更')
    const dir=w.folder(base(w,m)),analysisId=uid()
    const rec={analysisId,id:p.id,revision:p.revision,duration:info.duration,source:src,grid:grid(p),parts,stems,analysisKey:report?.identity,
      mode:stem?'direct':'sixStem',...(stem&&{stem}),model,device:stem?report.info.device:split.info.separation?.device??split.info.device,requestedDevice:device,engines:report?.info||split.info,
      cache:{separation:split?.hit??null,analysis:report?.hit},report:report&&join(report.dir,'notes.json'),reportSha:report?.files[0][1]}
    const result=summary(rec,data);check();save(join(dir,analysisId+'.json'),result);save(join(dir,'latest.json'),{analysisId})
    return result
  })
}
export function bandRecord(w,m,analysisId){
  const dir=base(w,m)
  if(!analysisId&&!fs.existsSync(join(dir,'latest.json')))return null
  const id=key(analysisId||read(join(dir,'latest.json'),2048).analysisId),rec=read(join(dir,id+'.json'),1024**2)
  assert(rec.id===m.id&&rec.analysisId===id,'乐器分析记录不匹配');return rec
}
function protectedFile(w,file,name,type){
  const root=cache(w,type),f=w.local(file),parts=relative(root,f).split(/[\\/]/)
  assert(parts.length===3&&/^[a-f0-9]{64}$/.test(parts[0])&&key(parts[1])&&parts[2]===name,'分析路径异常')
  const dir=cache(w,type,parts[0],parts[1]);assert(fs.lstatSync(join(dir,name)).isFile(),'分析文件无效');return join(dir,name)
}
export async function bandData(w,p,rec,signal){
  assert(rec?.report&&rec.id===p.id,'没有可用转谱，先执行乐器扒谱')
  assert(hash(grid(p))===hash(rec.grid),'速度或拍号已改变，请重新转谱')
  const src=await source(w,p,rec.source.assetId?{assetId:rec.source.assetId}:{path:rec.source.file},signal)
  assert(src.sha256===rec.source.sha256,'源音频已更换，请重新转谱')
  const file=protectedFile(w,rec.report,'notes.json','notes')
  assert(await digest(file,signal)===rec.reportSha,'候选文件已变更，请重新分析')
  const data=read(file)
  data.octaveReview??=[] // Older saved analyses have no review lane.
  return data
}
function imported(p,rec,id){
  return p.tracks.some(t=>t.bandPart===id&&(t.bandAnalysisId===rec.analysisId||rec.analysisKey&&t.bandAnalysisKey===rec.analysisKey))
}
export function addBand(p,rec,data,ids,mute=false){
  assert(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length&&p.tracks.length+ids.length<=64,'请指定不重复的候选轨，工程上限 64 轨')
  const additions=ids.map(id=>{
    assert(!imported(p,rec,id),'同一份候选轨已导入，请勿重复写入')
    const i=rec.tracks.findIndex(x=>x.id===id),row=data.tracks[i]
    assert(row?.notes?.length&&['keys','bass','guitar','drums','pad','bell'].includes(row.kind),'候选轨不存在或无音符')
    const t=track(row.kind,row.name);t.instrument='builtin';t.bandAnalysisId=rec.analysisId;t.bandAnalysisKey=rec.analysisKey;t.bandPart=id
    t.notes=row.notes.map(({start,duration,key,velocity,confidence,index},i)=>({id:uid(),start,duration,key,velocity,bandIndex:i,sourceIndex:index,...(Number.isFinite(confidence)&&{confidence})}))
    return t
  })
  if(mute){const backing=p.tracks.find(t=>t.backing);assert(backing&&!backing.locked&&backing.assetId===rec.source.assetId,'没有同源未锁定伴奏，不自动静音其他音轨');backing.mute=true}
  p.tracks.push(...additions);fitLength(p);validate(p)
  return additions.map(t=>({id:t.id,name:t.name,count:t.notes.length}))
}
export async function bandAction(w,sid,a,{ui,guard,signal}){
  if(a.action==='bandEnvironment')return bandSetup(a,signal)
  const m=w.check(sid,a),p=w.load(m),verify=()=>{guard();signal?.throwIfAborted();w.check(sid,a)}
  if(a.action==='transcribeBand'){
    params(p,a);assert(!['queued','running','cancelling'].includes(w.jobs.get(sid)?.view.status),'当前会话已有任务')
    const controller=new AbortController(),stop=a.wait&&signal?AbortSignal.any([signal,controller.signal]):controller.signal
    const view={jobId:uid(),action:a.action,status:'queued',progress:0,title:p.title,id:p.id,revision:p.revision}
    w.cancelPreview(sid);w.jobs.set(sid,{controller,view});w.enqueue(sid,async()=>{
      const check=()=>{guard();stop.throwIfAborted();w.check(sid,a)}
      view.status='running';check()
      const result=await computeBand(w,m,p,a,{signal:stop,check,step:(progress,label)=>{stop.throwIfAborted();guard();Object.assign(view,{progress,label})}})
      return Object.assign(view,{result,progress:1,status:'done',label:a.separateOnly?'分离完成':'候选谱已生成，尚未写入'})
    });return a.wait?await w.queue:{...view}
  }
  const rec=bandRecord(w,m,a.analysisId)
  if(a.action==='bandChunk'){
    assert(ui&&rec&&all.includes(a.stem)&&rec.stems.some(x=>x.stem===a.stem),'请选择已有的分离声部，直接扒谱不生成分轨')
    return w.audioChunk(protectedFile(w,rec.stems.find(x=>x.stem===a.stem)?.path,a.stem+'.wav','split'),a.offset)
  }
  if(a.action==='bandSummary'&&!a.detail)return rec?{...rec,gridChanged:hash(grid(p))!==hash(rec.grid),tracks:rec.tracks.map(row=>({...row,imported:imported(p,rec,row.id)}))}:{id:p.id,revision:p.revision,analysisId:null,tracks:[],stems:[],available:false}
  const data=await bandData(w,p,rec,signal);verify()
  if(a.action==='bandSummary'){
    const {detail,offset=0,limit=32}=a
    assert(['notes','octaveReview','tempoCandidates','chords','beatCandidates','downbeatCandidates','sections','keyCandidates'].includes(detail),'请指定 notes、octaveReview、chords、sections 或拍点候选')
    const rows=detail==='notes'?data.tracks[rec.tracks.findIndex(t=>t.id===a.track)]?.notes:data[detail]
    assert(Array.isArray(rows)&&Number.isInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=256,'请核对候选轨 ID 和分页')
    return {analysisId:rec.analysisId,detail,total:rows.length,offset,items:rows.slice(offset,offset+limit)}
  }
  assert(a.action==='applyBand'&&a.analysisId,'应用前请指定 analysisId')
  const added=addBand(p,rec,data,a.tracks,a.muteBacking===true);verify()
  const result=w.commit(sid,p,'导入乐器候选谱',m,ui)
  return {id:p.id,revision:result.revision,added,written:true,file:result.file}
}
