// Owner-only diagnostics. Never accept programs, arguments or files from the page.
import {dirname,join} from 'node:path'
import {localInstall,profileRegistered,legacy,packageRoot} from './local-install.js'
import {modelDirectories,models,worker} from './perception/host.js'
import {dataPath} from './data-paths.js'
import {exists,ffmpeg,run} from './render/audio.js'
import {a2Root,voiceEnvironment} from './a2/host.js'
import {checkFluidSynth,fluidFolder} from './sound/sf2.js'
import {checkSamplerPython} from './sound/sfz.js'
import {sdkPython} from './sdk/submit.js'
import {sfizzAvailable,sfizzPaths} from './sound/sfizz.js'

export async function openInstallDirectory(desktop,signal){
  signal.throwIfAborted()
  throw Error('路径由 DSH 保存，请使用资源管理页')
}

const errorText=e=>String(e?.message||e).slice(0,300)
const row=(id,status,paths=[],more={})=>({id,status,paths:paths.filter(Boolean),...more})
async function pinned(id,paths,verify){
  if(!paths.every(Boolean))return row(id,'unset',paths)
  const found=await Promise.all(paths.map(exists))
  if(found.includes(false))return row(id,'missing',paths,{absent:paths.filter((_,i)=>!found[i])})
  try{return row(id,await verify()?'verified':'mismatch',paths)}
  catch(e){return row(id,'mismatch',paths,{error:errorText(e)})}
}

async function audioInfo(deep,signal){
  let file
  try{file=await ffmpeg()}catch{return row('ffmpeg','missing')}
  if(!deep)return row('ffmpeg','found',[file])
  const stop=AbortSignal.any([signal,AbortSignal.timeout(8000)])
  try{
    const {stdout}=await run(file,['-nostdin','-version'],stop)
    const version=/^ffmpeg version ([^\s]+)/.exec(stdout)?.[1]?.slice(0,80)
    // A short, generated input tests the filters used by the actual renderer.
    await run(file,['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=0.2','-af','astats,ebur128','-f','null','-'],stop)
    return row('ffmpeg',version?'verified':'mismatch',[file],{version})
  }catch(e){return row('ffmpeg','failed',[file],{error:errorText(e)})}
}
async function sdkInfo(w,ctx,sid,deep,signal){
  let file
  if(!ctx.subprocess?.resolveExecutable||!ctx.sandbox||!w.parseScore)return row('sdk','blocked')
  try{file=await sdkPython(ctx.subprocess,signal)}catch(e){return row('sdk','missing',[],{error:errorText(e)})}
  if(!deep||!sid)return row('sdk','found',[file])
  try{
    const r=await w.parseScore("s=Project('check',bars=1)\ns.instrument('keys').note(0,1,60)",{sid,workspace:w.root,signal})
    return row('sdk',r.project?.tracks?.[0]?.notes?.length===1?'verified':'failed',[file],{tested:true})
  }catch(e){return row('sdk','failed',[file],{error:errorText(e),tested:true})}
}

async function voiceRows(disabled,deep,signal){
  const info=await voiceEnvironment({deep,signal}).catch(e=>({verified:false,paths:[],banks:[],status:'failed',error:errorText(e)}))
  const items=[row('a2',info.status,[a2Root(),...info.paths],{error:info.error,version:info.version})]
  const id='qixuan-2.7.0',b=info.banks.find(x=>x.id===id)
  items.push(row('vocoder',!info.verified?'blocked':b?.vocoderFound?'found':'missing',[b?.vocoder],{source:b?.vocoderSource,error:b?.vocoderError}))
  items.push(row(id,disabled.includes(id)?'disabled':!info.verified?'blocked':!b||b.absent.length?'missing':!b.vocoderFound?'blocked':'found',[b?.bank],{absent:b?.absent,source:b?.source,error:b?.error}))
  return items
}

// An existing vocal stem does not need the optional separation weights. Do
// not let a missing model mark transcription and visualization as broken.
export function separationRow(list,dirs,deep){
  const valid=list.find(m=>m.available&&(!deep||m.inferenceTested))
  if(valid)return row('separation',deep?'verified':'found',[valid.path],{version:valid.engine,source:valid.source})
  if(!list.length)return row('separation','missing',dirs)
  return row('separation',deep?'failed':'mismatch',list.map(m=>m.path),{error:list[0].message})
}
async function coverRows(w,deep,signal,audio){
  const root=join(packageRoot,'perception'),python=join(packageRoot,'a2/runtime/python.exe')
  const sections=[['melody','melody.py'],['visual','visual.py']]
  const common=[python,join(root,'worker.py')]
  const ready=['found','verified'].includes(audio.status)&& (await Promise.all(common.map(exists))).every(Boolean)
  let runtime,error
  if(ready&&deep)try{runtime=await worker({action:'checkCoverModules'},signal)}catch(e){signal.throwIfAborted();error=errorText(e)}
  const rows=await Promise.all(sections.map(async ([id,name])=>{
    const file=join(root,name)
    return row(id,!await exists(file)?'missing':!ready?'blocked':!deep?'found':runtime?.[id]?.available?'verified':'failed',[file,...common],
      {error:error||runtime?.[id]?.error})
  }))
  let separation
  try{
    const dirs=modelDirectories(w)
    if(!ready)separation=row('separation','blocked',dirs)
    else if(!await exists(join(root,'separation.py')))separation=row('separation','missing',[join(root,'separation.py')])
    else separation=separationRow(await models(w,signal,{deep,refresh:deep}),dirs,deep)
  }catch(e){signal.throwIfAborted();separation=row('separation','failed',[],{error:errorText(e)})}
  return [separation,...rows]
}

export async function environmentReport(w,ctx,{sid,deep=false,signal}){
  signal.throwIfAborted()
  const cfg=w.settings(),changed=false
  const fluid=fluidFolder()
  const [audio,sdk,fluidCheck,sampler,sfizz,voices,inventory]=await Promise.all([
    audioInfo(deep,signal),sdkInfo(w,ctx,sid,deep,signal),
    pinned('fluid',['fluidsynth.exe','libfluidsynth-3.dll','sndfile.dll'].map(f=>join(fluid,f)),checkFluidSynth),
    cfg.sfzEngine==='legacy'?pinned('sampler',[localInstall.python],async()=>{await checkSamplerPython();return true}):null,
    pinned('sfizz',[sfizzPaths.dll,sfizzPaths.host],()=>sfizzAvailable(true)),
    voiceRows(cfg.disabled,deep,signal),w.library.catalog(true).then(cat=>({cat}),e=>({error:errorText(e)}))
  ])
  signal.throwIfAborted()
  const cat=inventory.cat,items=cat?.instruments||[]
  const enabled=items.filter(x=>x.available&&!x.disabled)
  const cover=await coverRows(w,deep,signal,audio)
  const count=(format,list=enabled)=>list.filter(x=>x.format===format).length
  const sfz=count('sfz'),sf2=count('sf2'),sfzTotal=count('sfz',items),sf2Total=count('sf2',items)
  const libraryStatus=!cat?'failed':cat.partial?'partial':!sfzTotal&&!sf2Total?'empty':!sfz&&!sf2?'unavailable':cat.issues?.length?'partial':'ok'
  const rows=[row('runtime','ok',[],{version:process.version+' · '+process.platform+' '+process.arch}),
    sdk,audio,row('desktop',ctx.get?.('desktopFiles')?.canOpen()?'ok':'manual'),
    row('installation',profileRegistered||legacy.status!=='invalid'?'ok':'invalid',[],{invalid:profileRegistered?[]:legacy.invalid}),
    row('library',libraryStatus,cat?.roots||[],
      {error:inventory.error||cat?.issues?.slice(0,3).join(' · '),sfz,sf2,sfzTotal,sf2Total,available:sfz+sf2,total:sfzTotal+sf2Total}),
    fluidCheck,sfizz,...(sampler?[sampler]:[]),...voices,row('xstudio','manual'),...cover]
  signal.throwIfAborted()
  const vocoder=voices.find(r=>r.id==='vocoder')?.paths[0]
  return {time:Date.now(),deep,sdkTest:!!sdk.tested,rows,changed,revision:cfg.revision,engine:cfg.sfzEngine,
    samplePath:dataPath(w.root,'采样'),paths:{a2:a2Root(),models:vocoder?dirname(dirname(vocoder)):localInstall.models,...Object.fromEntries(['workspace','tools','python','fluid','pack'].map(k=>[k,localInstall[k]||'']))}}
}
