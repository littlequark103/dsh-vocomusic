// The page can request an operation, never supply an executable, model path,
// download URL, fingerprint, arguments, or a new trust decision.
import fs from 'node:fs'
import {basename,dirname,isAbsolute,join,relative,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setImmediate as yieldToHost} from 'node:timers/promises'
import {packageRoot,sharedRoot} from '../local-install.js'
import {verifyBundle} from '../bundles.js'

const here=fileURLToPath(import.meta.url)
const guide=join(dirname(here),'环境.md')
const root=sharedRoot&&join(sharedRoot,'Band')
const home=process.env.LOCALAPPDATA
const owner=home&&isAbsolute(home)&&!/^[/\\]{2}/.test(home)?join(home,'VocoMusic','band-runtime-v1.json'):''
const sealFields=['launcher','config','base','dll','code']
const modelFiles={
  weights:{name:'5c90dfd2-34c22ccb.th',size:54996327,hash:'34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd'},
  onnx:{name:'nmp.onnx',size:230444,hash:'2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'}
}
const deps=['torch','torchaudio','demucs','basic_pitch','onnxruntime','numpy','scipy','soundfile','mido']
const present=f=>!!fs.lstatSync(f,{throwIfNoEntry:false})
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
const windows=()=>ensure(process.platform==='win32'&&process.arch==='x64'&&root&&owner,'扒谱运行环境目前仅适配 Windows x64，需本机用户资源目录')
function trusted(file,dir=false){
  const p=resolve(file)
  ensure(!/^[/\\]{2}/.test(p),'不允许网络路径')
  const s=fs.lstatSync(p,{throwIfNoEntry:false})
  ensure(s&&(dir?s.isDirectory():s.isFile())&&!s.isSymbolicLink()&&!relative(p,fs.realpathSync.native(p)),`缺少或不接受链接：${p}`)
  return s
}
function mkdirLocal(path){
  if(!present(path)){
    const parent=dirname(path);ensure(parent!==path,'共享磁盘不可用')
    mkdirLocal(parent);fs.mkdirSync(path)
  }
  trusted(path,true)
}
const hashes=new Map()
function digest(file,st,cache=false){
  const tag=cache?[st.dev,st.ino,st.ctimeNs,st.mtimeNs,st.size].join(':'):''
  if(cache&&hashes.get(file)?.tag===tag)return hashes.get(file).value
  const hash=createHash('sha256'),fd=fs.openSync(file,'r')
  try{
    const buf=Buffer.allocUnsafe(Math.min(1024*1024,Number(st.size)+1))
    for(let n;(n=fs.readSync(fd,buf,0,buf.length,null))>0;)hash.update(buf.subarray(0,n))
  }finally{fs.closeSync(fd)}
  const value=hash.digest('hex')
  if(cache)hashes.set(file,{tag,value})
  return value
}
function small(file){const s=trusted(file);ensure(s.size<=32768,'环境配置文件过大');return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')}
function verifyFile(file,expected,label){
  const s=trusted(file);ensure(s.size<=64*1024*1024,`${label} 文件异常`)
  const actual=digest(file,s);ensure(!expected||actual===expected,`${label} 文件指纹已变化，请重新核对环境`);return actual
}

// Pin every importable file (including .pth hooks and bytecode), not just
// the 46 KiB venv launcher. The uv base interpreter is a system installation.
function* inspectRuntime(venv,seal){
  trusted(venv,true)
  const python=join(venv,'Scripts','python.exe'),cfg=join(venv,'pyvenv.cfg')
  const config=verifyFile(cfg,seal?.config,'pyvenv.cfg'),body=small(cfg)
  const base=/^home\s*=\s*(.+)$/mi.exec(body)?.[1].trim()
  ensure(base&&/^[a-z]:[\\/]/i.test(base)&&/^include-system-site-packages\s*=\s*false\s*$/mi.test(body),'需要独立的 CPython 3.12 虚拟环境')
  const lib=fs.realpathSync.native(base)
  ensure(/^[a-z]:[\\/]/i.test(lib),'拒绝非本机基础解释器')
  const identity={launcher:verifyFile(python,seal?.launcher,'Python 启动器'),config,
    base:verifyFile(join(lib,'python.exe'),seal?.base,'Python 3.12'),dll:verifyFile(join(lib,'python312.dll'),seal?.dll,'Python 3.12 DLL')}
  const packages=join(venv,'Lib','site-packages');trusted(packages,true)
  const entries=fs.readdirSync(packages),versions={}
  for(const name of deps){
    const match=entries.find(v=>v.startsWith(name+'-')&&v.endsWith('.dist-info'))
    ensure(match,`缺少 ${name}，请按 band/环境.md 安装`)
    versions[name]=match.slice(name.length+1,-10)
  }
  ensure(versions.demucs==='4.0.1'&&versions.basic_pitch==='0.4.0'&&Number(versions.torch.split('.')[0])===2&&Number(versions.torch.split('.')[1])>=6,'需要 Demucs 4.0.1、Basic Pitch 0.4.0 与 PyTorch 2.6 或更高的 2.x 版本')
  const files=[],dirs=[venv],hash=createHash('sha256');let scanned=0
  while(dirs.length){
    const dir=dirs.pop()
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      ensure(++scanned<=100000&&!e.isSymbolicLink(),'环境存在目录链接或文件数量异常')
      const p=join(dir,e.name)
      if(e.isDirectory())dirs.push(p)
      else if(/\.(py|pyc|pyw|pyd|pyo|pth|dll|exe|zip|pyz|_pth|so)$/i.test(e.name))files.push(relative(venv,p).replaceAll('\\','/'))
    }
    if(dirs.length%20===0)yield
  }
  let count=0,total=0
  for(const file of files.sort()){
    const p=join(venv,file),st=fs.lstatSync(p,{bigint:true})
    total+=Number(st.size)
    ensure(st.isFile()&&total<16*1024**3,'环境内容异常或超出核验限制')
    hash.update(file+'\0'+digest(p,st,true)+'\n')
    if(++count%64===0||st.size>1048576n)yield
  }
  identity.code=hash.digest('hex')
  ensure(!seal||identity.code===seal.code,'依赖代码与已登记环境不符；请检查新增的包、启动钩子或字节码文件，不会执行此环境')
  return {python,identity,versions}
}

function modelPaths(){
  const dir=join(root,'Models')
  return {weights:join(dir,modelFiles.weights.name),onnx:join(dir,modelFiles.onnx.name)}
}
function verifyModel(path,model){
  const st=trusted(path)
  ensure(st.size===model.size&&digest(path,st)===model.hash,`${model.name} 文件长度或 SHA-256 不符；拒绝加载`)
}
function* resolveSteps(){
  windows()
  const venv=join(root,'.venv')
  ensure(present(owner)&&present(venv),'未登记可选六轨环境。已有音频可选择声部直接扒谱。')
  const seal=JSON.parse(small(owner))
  ensure(seal&&sealFields.every(k=>/^[a-f0-9]{64}$/.test(seal[k])),'共享环境登记不完整')
  const {python,versions}=yield* inspectRuntime(venv,seal)
  const models=modelPaths()
  ensure(present(join(root,'Models')),`请将已核验的两份模型放入 ${join(root,'Models')} 后重试`)
  for(const key of Object.keys(modelFiles)){verifyModel(models[key],modelFiles[key]);yield}
  return {available:true,python,...models,root,versions,adopted:true,canAdopt:false,managed:true,
    source:'shared',device:'unknown',devices:[],tested:false,installGuide:guide,
    message:'独立共享环境与模型已核验。尚未执行推理自检。'}
}
export function resolveBandEnvironment(){
  const steps=resolveSteps();let step
  do{step=steps.next()}while(!step.done)
  return step.value
}
async function checked(steps,signal){
  for(;;){signal?.throwIfAborted();const s=steps.next();if(s.done)return s.value;await yieldToHost()}
}

// Stage both models together, then publish a new directory. Existing files
// and partial owner installations are never overwritten or used as fallbacks.
export function stageBandModels(env,target,signal){
  signal?.throwIfAborted()
  const parent=dirname(target);trusted(parent,true)
  ensure(!present(target),'共享模型目录已存在，不覆盖')
  const tmp=fs.mkdtempSync(join(parent,'.band-'))
  try{
    for(const [key,model] of Object.entries(modelFiles)){
      signal?.throwIfAborted();verifyModel(env[key],model)
      const dest=join(tmp,model.name)
      fs.copyFileSync(env[key],dest,fs.constants.COPYFILE_EXCL);verifyModel(dest,model)
    }
    signal?.throwIfAborted();ensure(!present(target),'共享模型目录已变化，不覆盖')
    fs.renameSync(tmp,target)
  }finally{
    if(present(tmp)&&dirname(tmp)===parent&&/^\.band-[a-zA-Z0-9]+$/.test(basename(tmp))){
      trusted(tmp,true)
      for(const {name} of Object.values(modelFiles)){
        const file=join(tmp,name);if(present(file)){trusted(file);fs.unlinkSync(file)}
      }
      fs.rmdirSync(tmp)
    }
  }
}
// A direct transcription never checks the shared environment, not even its
// owner record. The portable interpreter is pinned independently of singers.
export async function basicEnvironment(signal,refresh=false){
  signal?.throwIfAborted()
  const python=join(packageRoot,'a2','runtime','python.exe'),onnx=join(packageRoot,'models','band',modelFiles.onnx.name)
  const env={python,onnx,source:'bundled',tested:false,device:'cpu',devices:['cpu']}
  try{
    ensure(process.platform==='win32'&&process.arch==='x64','随包扒谱引擎需要 Windows x64')
    await verifyBundle('a2/runtime',refresh);signal?.throwIfAborted()
    verifyFile(python,'4d6f5f81a4bca11191c4c7c6b43632694d0a4ce74e068619d8fdc161d469859a','随包 Python')
    verifyModel(onnx,modelFiles.onnx)
    return {...env,available:true,sha256:modelFiles.onnx.hash,message:'随包运行时与 Basic Pitch 已核验，可直接转录单条录音；尚未执行推理自检。'}
  }catch(e){
    signal?.throwIfAborted()
    return {...env,available:false,devices:[],message:`基础扒谱资源异常：${e.message}`}
  }
}
export async function sixEnvironment(signal){
  try{return await checked(resolveSteps(),signal)}catch(e){
    signal?.throwIfAborted()
    return {root,python:'',weights:'',onnx:'',source:'missing',adopted:false,canAdopt:false,versions:{},device:'unknown',devices:[],installGuide:guide,
      available:false,tested:false,message:String(e.message||e).trim().slice(-400)}
  }
}
const bandDir=dirname(here)
export function runPython({python,weights,onnx},q,signal,progress){
  return new Promise((ok,fail)=>{
    signal?.throwIfAborted()
    const child=spawn(python,['-I','-B','-X','utf8',join(bandDir,'worker.py')],{cwd:bandDir,windowsHide:true,shell:false,signal,timeout:q.action==='probe'?120000:7200000,
      env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'4',MKL_NUM_THREADS:'4'}})
    let pending='',err='',error,result
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
    child.stderr.on('data',x=>{err=(err+x).slice(-800)})
    child.stdin.on('error',e=>{if(e.code!=='EPIPE')error=e})
    child.on('error',e=>{error=e})
    child.stdout.on('data',x=>{
      try{
        pending+=x;ensure(pending.length<1048576,'模型消息过大')
        const lines=pending.split('\n');pending=lines.pop()
        for(const line of lines){
          if(!line.trim())continue
          const row=JSON.parse(line)
          if(row.error)error=Error(row.error)
          if(row.result)result=row.result
          if(Number.isFinite(row.progress))progress?.(Math.max(0,Math.min(1,row.progress)),row.label)
        }
      }catch(e){error=e;child.kill()}
    })
    child.on('close',code=>{if(signal?.aborted)return fail(signal.reason);if(error||code!==0||!result)return fail(error||Error('乐器推理退出 '+code+'：'+err));ok(result)})
    child.stdin.end(JSON.stringify({...q,weights,onnx}))
  })
}
async function probe(env,device,signal){
  if(!env.available)return env
  try{
    const direct=env.source==='bundled'
    const result=await runPython(env,{action:'probe',direct,device:direct?'cpu':device,dir:bandDir},signal)
    const components=[result.separation,result.poly].filter(Boolean)
    const devices=[...new Set(components.filter(x=>x.available).map(x=>x.device))]
    const message=result.available?(direct?'随包 Basic Pitch CPU 前向通过':'六轨分离与转录模型试算通过'):components.find(x=>x.error)?.error||'模型试算未通过'
    return {...env,...result,tested:result.inferenceTested,devices,onnxDevice:result.poly?.device,message}
  }catch(e){
    signal?.throwIfAborted()
    return {...env,available:false,devices:[],tested:false,message:'自检失败：'+e.message}
  }
}
export async function bandEnvironment(a={}, {signal,device='auto'}={}){
  const op=a.op??'status'
  ensure(['status','probe'].includes(op),'不支持此环境操作')
  ensure(Object.keys(a).every(k=>['op','action'].includes(k)),'环境操作不接受自定义路径或参数')
  ensure(['auto','cpu','cuda'].includes(device),'请选择 auto/cpu/cuda')
  let basic=await basicEnvironment(signal,op==='probe'),sixStem=await sixEnvironment(signal)
  if(op==='probe'){
    basic=await probe(basic,device,signal)
    sixStem=await probe(sixStem,device,signal)
  }
  // Legacy consumers use top-level `available` as the six-stem gate.
  return {...sixStem,basic,sixStem}
}

// Only an owner running this exact file from a terminal can register a new
// trusted installation. Neither the agent tool nor the GUI exposes this path.
async function registerShared(){
  windows();ensure(!present(owner),`已登记，不覆盖：${owner}`)
  const {identity}=await checked(inspectRuntime(join(root,'.venv')))
  for(const [key,model] of Object.entries(modelFiles))verifyModel(modelPaths()[key],model)
  mkdirLocal(dirname(owner))
  fs.writeFileSync(owner,JSON.stringify(identity),{flag:'wx'})
  console.log(`登记完成：${owner}。请在音乐工作室运行自检。`)
}
if(process.argv[1]&&resolve(process.argv[1])===here&&process.argv[2]==='--register-shared'){
  registerShared().catch(e=>{console.error(e.message);process.exitCode=1})
}
