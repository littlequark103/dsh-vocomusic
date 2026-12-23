import fs from 'node:fs'
import {join,resolve,dirname,basename,relative} from 'node:path'
import {spawn} from 'node:child_process'
import {freemem} from 'node:os'
import {createHash} from 'node:crypto'
import {sharedRoot,packageRoot,bundledSeparation} from '../local-install.js'
import {verifyBundle} from '../bundles.js'
import {assert} from '../score.js'
import {dataPath} from '../data-paths.js'
import {externalSinger} from '../prepare.js'
import {workspaceHealth} from '../resources.js'

const py=join(packageRoot,'a2/runtime/python.exe'),cwd=join(packageRoot,'perception')
const family='5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa'
const bundledName='model_bs_roformer_ep_317_sdr_12.9755.ckpt'
export const modelDirectories=(w)=>[dataPath(w.root,'分析模型'),...(sharedRoot?[join(sharedRoot,'分析模型','人声分离')]:[]),bundledSeparation]
const safePath=f=>fs.lstatSync(f).isFile()&&!relative(fs.realpathSync(f),f)
export async function digest(file,signal){
  const hash=createHash('sha256')
  for await(const bytes of fs.createReadStream(file,{signal}))hash.update(bytes)
  return hash.digest('hex')
}
export function modelFile(w,path){
  assert(typeof path==='string'&&path&&!/^[\\/]{2}/.test(path)&&!/[\x00-\x1f]/.test(path),'请指定本机模型')
  const f=resolve(w.root,path)
  if(!modelDirectories(w).some(parent=>!relative(parent,dirname(f))))w.local(path)
  if(!relative(bundledSeparation,dirname(f)))assert(!relative(f,join(bundledSeparation,bundledName)),'未登记的随包模型')
  assert(/\.(ckpt|onnx)$/i.test(f)&&safePath(f),'仅支持工作区、共享模型库或随包目录中的真实本地文件')
  return f
}
// Workspaces have separate queues. Serialize memory-intensive model runs
// across them, while keeping status and cancellation responsive.
let modelQueue=Promise.resolve()
export function worker(request,signal,onProgress=()=>{}){
  if(request.action!=='separate'&&!(request.action==='probeModel'&&request.deep))return spawnWorker(request,signal,onProgress)
  const start=()=>{signal?.throwIfAborted();return spawnWorker(request,signal,onProgress)}
  onProgress(0,'等待本地分离引擎')
  const result=modelQueue.then(start,start)
  modelQueue=result.catch(()=>{})
  if(!signal)return result
  return new Promise((accept,reject)=>{
    const cancelled=()=>reject(signal.reason)
    if(signal.aborted)return cancelled()
    signal.addEventListener('abort',cancelled,{once:true})
    result.then(accept,reject).finally(()=>signal.removeEventListener('abort',cancelled))
  })
}
function spawnWorker(request,signal,onProgress){
  return verifyBundle('a2/runtime').then(()=>new Promise((done,fail)=>{
    signal?.throwIfAborted()
    const cp=spawn(py,['-B','-I',join(cwd,'worker.py')],{cwd,windowsHide:true,shell:false,signal,
      timeout:2*3600*1000,env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}})
    let pending='',err='',output,failure
    cp.stdout.setEncoding('utf8');cp.stderr.setEncoding('utf8')
    cp.stderr.on('data',s=>{err=(err+s).slice(-950)})
    cp.stdout.on('data',s=>{
      pending+=s
      try{
        if(pending.length>1024*1024)throw Error('分析进程消息超长')
        const lines=pending.split('\n');pending=lines.pop()
        for(const line of lines){
          if(!line.trim())continue
          const q=JSON.parse(line)
          if(q.error)failure=Error(q.error)
          if(q.result)output=q.result
          if(Number.isFinite(q.progress))onProgress(Math.max(0,Math.min(1,q.progress)),q.label,q.metrics)
        }
      }catch(e){failure=e;cp.kill()}
    })
    cp.stdin.on('error',e=>{if(e.code!=='EPIPE')failure=e})
    cp.on('error',e=>{failure=e})
    cp.on('close',code=>{
      if(signal?.aborted)return fail(signal.reason)
      if(failure||code!==0||!output)return fail(failure||Error(`分析进程退出 ${code}：${err}`))
      done(output)
    })
    cp.stdin.end(JSON.stringify(request))
  }))
}
const cache=new Map()
export async function probeModel(w,a,signal){
  const device=a.device??'auto'
  assert(['auto','cpu','cuda'].includes(device),'请选择 auto、cpu 或 cuda')
  const model=modelFile(w,a.modelPath),st=fs.statSync(model),signature=[model,st.mtimeMs,st.size,st.ctimeMs,device].join('|')
  if(!a.refresh&&cache.has(signature)&&(!a.deep||cache.get(signature).deep))return cache.get(signature)
  let report
  try{
    report=st.size===639331213&&await digest(model,signal)===family?
      await worker({action:'probeModel',model,deep:!!a.deep,device},signal):
      {available:false,message:'未适配或文件不完整：需要已登记的 BS-RoFormer 权重；不加载未知模型。'}
  }catch(e){signal?.throwIfAborted();report={available:false,message:e.message.slice(0,240)}}
  const source=relative(bundledSeparation,dirname(model))?'external':'bundled'
  const info={name:basename(model),path:model,source,available:!!report.available,deep:!!a.deep,inferenceTested:!!report.inferenceTested,
    sha256:report.sha256,engine:report.engine,requestedDevice:device,device:report.device,deviceName:report.deviceName,
    acceleration:report.acceleration,fallbackReason:report.fallbackReason,message:report.message}
  if(cache.size>32)cache.clear()
  if(info.available)cache.set(signature,info)
  else cache.delete(signature)
  return info
}
export async function models(w,signal,{deep=false,refresh=false,device='auto'}={}){
  const rows=[]
  for(const dir of modelDirectories(w)){
    signal?.throwIfAborted()
    // There is just one pinned release weight. Never probe its duplicate
    // (including another deep forward pass) when a verified external copy won.
    if(dir===bundledSeparation&&rows.some(r=>r.available&&r.sha256===family))continue
    let names
    try{
      if(!fs.existsSync(dir)||relative(fs.realpathSync(dir),dir)||!fs.lstatSync(dir).isDirectory())continue
      names=dir===bundledSeparation?[bundledName]:fs.readdirSync(dir).filter(x=>/\.(ckpt|onnx)$/i.test(x)).slice(0,12)
    }catch{continue} // An offline optional volume cannot block the bundled model.
    for(const name of names){
      const file=join(dir,name)
      let info
      try{
        if(!safePath(file))continue
        info=await probeModel(w,{modelPath:file,deep,refresh,device},signal)
      }catch(e){
        signal?.throwIfAborted()
        if(['ENOENT','EACCES','EPERM','ENOTDIR'].includes(e.code))continue
        throw e
      }
      const index=info.sha256?rows.findIndex(r=>r.sha256===info.sha256):-1
      if(index<0)rows.push(info)
      else if(!rows[index].available&&info.available)rows[index]=info
    }
  }
  return rows
}
export async function chooseModel(w,a,signal){
  if(a.modelPath){const m=await probeModel(w,a,signal);assert(m.available,m.message);return m.path}
  const list=await models(w,signal,a),valid=list.filter(m=>m.available)
  const failure=list.find(m=>/CUDA/.test(m.message))
  if(!valid.length&&failure)throw Error(failure.message)
  assert(valid.length<=1,'存在多个候选模型，请传 modelPath')
  return valid[0]?.path
}
let runtime
export async function capabilities(w,a,signal){
  const workspace=workspaceHealth(w.root,false)
  let reason
  if(!runtime||a.refresh)try{runtime=await worker({action:'checkRuntime'},signal)}catch(e){signal?.throwIfAborted();runtime=undefined;reason=e.message.slice(0,350)}
  const cat=await w.library.catalog(a.refresh===true),list=await models(w,signal,a),available=list.some(m=>m.available),engine=!!runtime
  const singers=[externalSinger('洛天依'),...(cat.voices||[]).slice(0,16).map(v=>{
    const localRender=!!(v.available&&!v.disabled&&cat.a2)
    return {id:v.id,name:v.name,score:true,localRender,status:localRender?'configured_not_auditioned':v.disabled?'disabled':'unavailable'}
  })]
  const target=externalSinger(a.singer||'')||singers.find(x=>x.id===a.singer||x.name===a.singer)
  const audio=!!cat.ffmpeg,devices=runtime?.devices||[],requestedDevice=a.device??'auto'
  const device=list.find(m=>m.available)?.device||devices.findLast(d=>d.available&&(requestedDevice==='auto'||d.device===requestedDevice))?.device||null
  // Runtime and model probes can be cached, free physical memory cannot.
  const separationMemory=runtime?.minimumMiB?{availableMiB:Math.floor(freemem()/1048576),minimumMiB:runtime.minimumMiB,parallelMiB:runtime.parallelMiB}:undefined
  return {workspace:{ready:workspace.ready,missing:workspace.missing},singer:a.singer?target||{name:a.singer,status:'unknown'}:undefined,singers,
    analysis:{runtime:runtime?{available:true,numpy:runtime.numpy,scipy:runtime.scipy}:{available:false,reason},sourceSeparation:engine&&available&&audio,models:list,modelDirectories:modelDirectories(w),device,requestedDevice,devices,multiStem:false,
      separationMemory,pitchTracking:engine,beatTracking:engine,visualize:engine,lyricAlignment:engine?'音符与歌词启发式对齐，需复核':false,asr:false},
    render:{wav:audio,flac:audio,mp3:audio,svip3:true},guides:a.intent==='cover'?['cover','alignment','xstudio']:['workflow'],
    ...(a.singer&&!target&&{warning:'目标歌手未知；不自动替换'}),
    boundary:'洛天依交付至回读验证的 SVIP3。导音不是实唱；不控制外部软件。'}
}
