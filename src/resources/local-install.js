// Optional, owner-managed paths. Never take an executable from a score, sample
// directory, working directory or project settings. Native adapters still pin versions.
import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {join,resolve,relative,isAbsolute,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const local=p=>typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&!/[\x00-\x1f]/.test(p)
export const installFile=process.platform==='win32'&&local(process.env.LOCALAPPDATA)?join(process.env.LOCALAPPDATA,'VocoMusic','installation.json'):null
export function readInstallation(file=installFile){
  if(!file)return {status:'manual',paths:{}}
  try{
    const st=lstatSync(file)
    if(!st.isFile()||st.size>32768||relative(realpathSync(file),file)!=='')return {status:'invalid',paths:{}}
    const input=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
    if(!input||typeof input!=='object'||Array.isArray(input))return {status:'invalid',paths:{}}
    const paths={},invalid=[]
    for(const key of ['workspace','tools','python','a2','fluid','studio','instruments','soundfonts','aria']){
      if(local(input[key]))paths[key]=resolve(input[key]);else if(input[key]!=null)invalid.push(key)
    }
    return {status:invalid.length?'invalid':Object.keys(paths).length?'ok':'unset',paths,invalid}
  }catch(e){return {status:e.code==='ENOENT'?'unset':'invalid',paths:{}}}
}
// Only overrides live in DSH. Resource paths are independent of cwd, the
// package location and any machine-specific settings used by the build host.
export const packageRoot=fileURLToPath(new URL('.',import.meta.url))
export const legacy=readInstallation()
const old=legacy.paths
export const seedRoot=join(packageRoot,'knowledge')
export const bundledVoices=join(packageRoot,'models','voices')
export const bundledSeparation=join(packageRoot,'models','separation')
// A missing D: never creates a substitute personal library inside the plugin.
export const sharedRoot=process.platform==='win32'&&existsSync('D:/')?join('D:/','vocomusic'):''
export function locationsAt(root){
  return {root,common:root?join(root,'通用知识库'):seedRoot,extensions:root?[join(root,'全局扩展知识库')]:[],
    pack:root?join(root,'VocoMusic-Sounds'):'',samples:root?[join(root,'采样')]:[],models:root?join(root,'声库'):bundledVoices}
}
export const shared=locationsAt(sharedRoot)
export const initialPaths={common:'',extensions:[],samples:[],pack:'',models:'',
  a2:old.a2||'',fluid:old.fluid||'',python:old.python||'',tools:old.tools||'',workspace:old.workspace||''}
// The previous release persisted its implicit workspace/LocalAppData roots
// when any unrelated setting changed. Recognize those exact old defaults only.
export function migrateOverrides(paths){
  const next=structuredClone(paths)
  const same=(a,b)=>a&&b&&!relative(a,b)
  if(same(next.common,seedRoot))next.common=''
  if(old.workspace&&same(next.pack,join(old.workspace,'VocoMusic')))next.pack=''
  if(installFile&&same(next.models,join(dirname(installFile),'A2/models')))next.models=''
  return next
}
export function effectivePaths(p,defaults=shared){
  return {...p,common:p.common||defaults.common,extensions:p.extensions?.length?p.extensions:defaults.extensions,
    pack:p.pack||defaults.pack,models:p.models||defaults.models,samples:[...new Set([...defaults.samples,...(p.samples||[])])]}
}
export let localInstall,registeredBanks,profileRegistered
export function activatePaths(record){
  profileRegistered=!!record
  localInstall=Object.freeze({...(!record?old:{}),...effectivePaths(record?.paths||initialPaths)})
  registeredBanks=Object.freeze(Object.fromEntries((record?.banks||[]).filter(b=>b.status==='supported').map(b=>[b.id,b.path])))
}
activatePaths()
