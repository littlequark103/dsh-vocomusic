// A2 ships its interpreter. Only plugin-owned workers are executable;
// the private models directory is data only. No project-supplied executable paths.
import {lstat,readFile,realpath} from 'node:fs/promises'
import {dirname,join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {localInstall,registeredBanks,packageRoot,bundledVoices} from '../local-install.js'
import {verifyBundle} from '../bundles.js'
import {verifyVocoder,verifyVoiceBank} from './banks.js'
import {run} from '../render/audio.js'

export function a2Root(){return localInstall.a2||join(packageRoot,'a2')}
const entry=fileURLToPath(new URL('../render/voice_editor.py',import.meta.url))
const scripts=new Map([
  [entry,'4a79c55d7ecab8e2f9b410a161c52e599d215ad30bfa75ca2b50c9bbb088ed19'],
  ...Object.entries({
    'core.py':'29fed7f0d833e11d6ee074be4e84ff52ae79c7d74a46b18a98259151bc0abee9',
    'resources.py':'d6260988e39053d49cdf562a540f080cde45365ac3186c18e9cebbd62b404e7c',
    'inference.py':'cd7b01a9454d0c950b2b0d88e5355678b8fe1cce47b935afd78e60f25f5fdb87',
    'qixuan.py':'d9a1c27d4f02b0b9ab0e10fadc644abae5389e2efcc7a176c0a795960ee21d15'
  }).map(([name,hash])=>[fileURLToPath(new URL(name,import.meta.url)),hash])
])
const runtimeHash='72a3cfe72e41dbd1f5f25322b6c0a9b1c3fd1c91c3413af09690a5db5d6705cd'
const voices=[['qixuan-2.7.0','绮萱'],['beike-0.6.0','deepseek贝壳']]
const vocoderFile='vocoder/pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx'
function runtime(){
  const root=a2Root(),bundled=!localInstall.a2
  return {bundled,models:localInstall.models||(!bundled?join(root,'models'):''),banks:registeredBanks,
    python:join(root,bundled?'runtime/python.exe':'runtime/Scripts/python.exe')}
}
const args=['-I','-B','-u','-X','utf8',entry]

// Resolve the singer and vocoder separately: a registered bank can use the
// bundled vocoder (and vice versa). A registration pins that exact directory.
async function select(candidates,verify){
  let failure
  for(const [source,path] of candidates){
    try{await verify(path);return {source,path}}
    catch(e){
      if(!failure||failure.missing)failure={source,path,error:e.message,missing:e.code==='ENOENT'}
    }
  }
  return failure
}
export async function voiceResources({refresh=false,cfg=runtime()}={}){
  const roots=cfg.models&&relative(cfg.models,bundledVoices)?[['external',cfg.models]]:[]
  const defaults=[...roots,['bundled',bundledVoices]]
  const voc=await select(defaults.map(([source,root])=>[source,join(root,vocoderFile)]),p=>verifyVocoder(p,refresh))
  const banks=[]
  for(const [id,name] of voices){
    const pinned=cfg.banks[id],optional=id==='beike-0.6.0'
    const candidates=pinned?[['registered',pinned]]:(optional?roots:defaults).map(([source,root])=>[source,join(root,id)])
    const found=await select(candidates,p=>verifyVoiceBank(p,id,refresh))
    if(!found||optional&&!pinned&&found.missing)continue
    banks.push({id,name,bank:found.path,source:found.source,absent:found.error?[found.path]:[],error:found.error,
      vocoder:voc.path,vocoderSource:voc.source,vocoderFound:!voc.error,vocoderError:voc.error})
  }
  return banks
}

async function verify({python,bundled},deep=false){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('随包 A2 需要 Windows x64')
  if(bundled)await verifyBundle('a2/runtime',deep)
  const pin=bundled?'4d6f5f81a4bca11191c4c7c6b43632694d0a4ce74e068619d8fdc161d469859a':runtimeHash
  for(const [file,expected] of [[python,pin],...scripts]){
    const st=await lstat(file)
    if(!st.isFile()||st.size>2e6||relative(await realpath(file),file)!=='')throw Error('A2 文件不是普通本地文件：'+file)
    const data=await readFile(file)
    const actual=createHash('sha256').update(file===python?data:data.toString('utf8').replaceAll('\r\n','\n')).digest('hex')
    if(actual!==expected)throw Error('A2 版本校验不符：'+file)
  }
}

export async function voiceEnvironment({deep=false,signal}={}){
  signal?.throwIfAborted()
  const cfg=runtime(),{python}=cfg,banks=await voiceResources({cfg,refresh:deep})
  const paths=[python,entry,dirname(dirname(banks[0].vocoder))]
  signal?.throwIfAborted()
  try{await verify(cfg,deep)}catch(e){return {paths,banks,verified:false,status:e.code==='ENOENT'?'missing':'mismatch',error:e.message}}
  const result={paths,banks,verified:true,status:'verified'}
  if(deep){
    const stop=AbortSignal.timeout(20000)
    const {stdout}=await run(python,[...args,'check'],signal?AbortSignal.any([signal,stop]):stop)
    const {python:version,versions}=JSON.parse(stdout.trim().split('\n').at(-1))
    result.version=`Python ${version} · ONNX Runtime ${versions.onnxruntime} · NumPy ${versions.numpy} · SciPy ${versions.scipy}`
  }
  return result
}

export async function runA2(mode,input,output,signal,cache){
  if(!['info','render'].includes(mode))throw Error('未知歌声操作')
  const cfg=runtime(),{python}=cfg
  signal?.throwIfAborted();await verify(cfg)
  const data=JSON.parse(await readFile(input,'utf8')),id=mode==='info'?data.voice:data.tracks?.find(t=>t.id==='lead')?.voice
  const bank=(await voiceResources({cfg})).find(b=>b.id===id)
  if(!bank||bank.absent.length)throw Error(bank?.error||'未找到指定声库：'+id)
  if(mode==='render'&&!bank.vocoderFound)throw Error(bank.vocoderError||'缺少匹配的 OpenVPI 声码器')
  const models=dirname(dirname(bank.vocoder))
  const {stdout}=await run(python,[...args,mode,models,input,output],signal,{VOCOMUSIC_A2_CACHE:cache||'',VOCOMUSIC_BANKS:JSON.stringify({[id]:bank.bank})})
  const result=JSON.parse(stdout.trim().split('\n').at(-1))
  if(!result.ok)throw Error(result.error||'A2 操作失败')
  return result
}
