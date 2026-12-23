// Only a profile owner may authorize external folders. Neither a score nor a
// knowledge document nor the music tools can change this registration.
import {lstatSync,realpathSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,parse,relative,resolve,sep} from 'node:path'
import {dataPath} from './data-paths.js'
import {activatePaths,initialPaths,legacy,packageRoot,shared,seedRoot,locationsAt,migrateOverrides,effectivePaths} from './local-install.js'
import {inspectBank} from './a2/banks.js'
import {voiceResources} from './a2/host.js'

function check(v,msg){if(!v)throw Error(msg)}
function absolute(p){
  check(typeof p==='string'&&p.length<=2048&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
    !/[:\x00-\x1f*?"<>|]/.test(p.replace(/^[a-z]:[/\\]/i,''))&&
    (process.platform!=='win32'||/^[a-z]:[/\\]/i.test(p)),'请使用真实本机绝对路径')
  const dest=resolve(p);check(dest!==parse(dest).root,'不能登记磁盘根目录');return dest
}
export function trustedPath(p,file=false){
  const path=absolute(p),root=parse(path).root
  let cur=root
  for(const name of relative(root,path).split(sep)){
    cur=join(cur,name);const s=lstatSync(cur,{throwIfNoEntry:false})
    check(s&&!s.isSymbolicLink()&&(cur===path&&file?s.isFile():s.isDirectory()),'路径不存在、类型错误或含链接：'+cur)
  }
  check(!relative(realpathSync(path),path),'不登记重定向路径');return path
}
function normalize(input,verify=false){
  check(input&&typeof input==='object'&&!Array.isArray(input),'资源设置格式错误')
  const paths={}
  for(const k of Object.keys(initialPaths)){
    const value=input[k]??(Array.isArray(initialPaths[k])?[]:'')
    const path=p=>verify?trustedPath(p,k==='python'):absolute(p)
    if(Array.isArray(initialPaths[k])){
      check(Array.isArray(value)&&value.length<=16,`${k} 最多可登记 16 个目录`)
      paths[k]=[...new Set(value.map(path))]
    }else paths[k]=value===''?'':path(value)
  }
  if(verify){
    if(paths.pack)trustedPath(join(paths.pack,'采样'))
    if(paths.a2)trustedPath(join(paths.a2,'runtime/Scripts/python.exe'),true)
    if(paths.fluid)trustedPath(join(paths.fluid,'fluidsynth.exe'),true)
  }
  return paths
}
function parseResource(raw){
  check(Number.isSafeInteger(raw?.revision)&&raw.revision>0&&Array.isArray(raw.banks)&&raw.banks.length<=64&&Array.isArray(raw.wishes)&&raw.wishes.length<=64,'无效的资源记录')
  for(const b of raw.banks){
    check(b&&typeof b.name==='string'&&typeof b.detail==='string'&&(b.status==='supported'?['qixuan-2.7.0','beike-0.6.0'].includes(b.id):b.status==='pending'&&/^pending-[a-f0-9]{16}$/.test(b.id)),'无效的声库记录')
    absolute(b.path)
  }
  for(const w of raw.wishes)check(typeof w?.name==='string'&&w.name.length<=240&&typeof w.detail==='string','无效声库愿望')
  return {revision:raw.revision,paths:normalize(raw.paths),banks:raw.banks,wishes:raw.wishes,externalDefaults:raw.externalDefaults===true}
}
const schema={parse:parseResource,safeParse(v){try{return {success:true,data:parseResource(v)}}catch(error){return {success:false,error}}}}

// Seed only declared, public guides. No workspaces, registry data, user
// extensions, sample archives or models are copied on a new installation.
export function ensureShared(root=shared.root,repair=false){
  const issues=[],created=[],paths=locationsAt(root)
  if(!root)return {issues,created}
  try{
    const make=p=>{
      if(!lstatSync(p,{throwIfNoEntry:false})){
        try{mkdirSync(p);created.push(p)}catch(e){if(e.code!=='EEXIST')throw e}
      }
      return trustedPath(p)
    }
    make(root)
    try{make(join(root,'分析模型'));make(join(root,'分析模型','人声分离'))}catch(e){issues.push(e.message)}
    const first=!lstatSync(paths.common,{throwIfNoEntry:false})
    for(const dir of [...paths.extensions,...paths.samples,paths.models,paths.common]){
      try{make(dir)}catch(e){issues.push(e.message)}
    }
    trustedPath(paths.common)
    if(!first&&!repair)return {issues,created}
    const files=JSON.parse(readFileSync(join(packageRoot,'package.json'),'utf8')).files
    for(const name of files.filter(s=>/^knowledge\/[\w-]+\.md$/.test(s))){
      const dest=join(paths.common,name.slice('knowledge/'.length))
      try{
        const existing=lstatSync(dest,{throwIfNoEntry:false})
        if(existing){check(existing.isFile()&&existing.nlink===1,'知识文档不是普通文件：'+dest);continue}
        const src=join(seedRoot,name.slice('knowledge/'.length))
        check(lstatSync(src).isFile(),'初始知识文档异常：'+name)
        writeFileSync(dest,readFileSync(src),{flag:'wx'});created.push(dest)
      }catch(e){if(e.code!=='EEXIST')issues.push(e.message)}
    }
  }catch(e){issues.push(`共享目录不可用：${root}。可在资源管理指定其他本机路径。${e.message}`)}
  return {issues,created}
}

// A repair is additive, never a reset. Check each ancestor before mkdir and
// recheck existing nodes: replacing a missing folder with a link is not repair.
export function workspaceHealth(workspace,write=false){
  const root=join(workspace,'VocoMusic'),created=[],issues=[],missing=[]
  for(const rel of ['','作品','记录','记录/projects','记录/sessions','知识库']){
    try{
      const dest=dataPath(workspace,rel),st=lstatSync(dest,{throwIfNoEntry:false})
      if(!st&&!write){missing.push(dest);continue}
      if(!st){try{mkdirSync(dest);created.push(dest)}catch(e){if(e.code!=='EEXIST')throw e}}
      check(lstatSync(dest).isDirectory()&&!relative(realpathSync(dest),dest),'不是本机真实目录：'+dest)
    }catch(e){if(!issues.includes(e.message))issues.push(e.message)}
  }
  return {root,ready:!missing.length&&!issues.length,created,missing,issues}
}
function wish(query){
  check(typeof query==='string'&&query.trim()&&query.length<=240&&!/[\x00-\x1f]/.test(query),'请用 1–240 字描述想添加的歌手')
  const name=query.trim(),q=/绮萱|qixuan/i.test(name),b=/贝壳|beike/i.test(name)
  const detail=q||b?`已支持${q?'绮萱 2.7.0':'贝壳 0.6.0'}。可在资源管理中登记完整原版声库（含 dsconfig.yaml 的目录），匹配的声码器可使用随包版本。${q?'https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0':'https://singularityds.top/'}`:'仅在本机记录。可在资源管理登记已解压的 ONNX 声库做静态检查；其他模型需适配，未下载或上传。'
  return {name,status:q||b?'supported':'pending',detail}
}
// Resolve a request only inside roots the owner already chose. Never turn
// text from the user or a tool into a path, a network request or a download.
function matchWish(w,paths,banks,voices){
  const id=/绮萱|qixuan/i.test(w.name)?'qixuan-2.7.0':/贝壳|beike/i.test(w.name)?'beike-0.6.0':null
  if(!id)return w
  const voice=voices.find(v=>v.id===id)
  if(voice?.source==='bundled'&&!voice.absent.length)return {...w,status:'supported',detail:`随包提供 ${id}。使用前请阅读原版条款，并在环境与依赖中核验声码器。`}
  if(banks.some(b=>b.id===id&&b.status==='supported'))return {...w,status:'registered',detail:'已单独登记。请在环境与依赖中核验声码器，并用短句试唱。'}
  if(paths.models)try{
    const candidate=trustedPath(join(paths.models,id));trustedPath(join(candidate,'dsconfig.yaml'),true)
    return {...w,candidate,detail:`已在模型根目录找到 ${id} 候选声库，可一键核验并单独登记。`}
  }catch{}
  return w
}
export async function openResources(ctx,invalidate){
  const domain=await ctx.storageDomain.open({name:'vocomusicresources',version:1,tables:{registry:{valueSchema:schema}}})
  const table=domain.table('registry'),saved=table.get('profile')
  let setup=ensureShared()
  let state=saved?{...saved,paths:saved.externalDefaults?saved.paths:migrateOverrides(saved.paths)}:{revision:0,paths:structuredClone(initialPaths),banks:[],wishes:[]},busy=false,live=true
  activatePaths(saved?state:undefined)
  const defaults={...shared,a2:join(packageRoot,'a2')}
  async function report(workspace,work=workspaceHealth(workspace)){
    const banks=state.banks.map(b=>{try{trustedPath(b.path);return b}catch{return {...b,status:'missing',detail:'目录丢失或已重定向，请重新登记。'}}})
    const effective=effectivePaths(state.paths)
    let packReady=false
    if(effective.pack)try{trustedPath(join(effective.pack,'采样'));packReady=true}catch{}
    // Automatic resources are read-only, never persisted as removable registrations.
    const result=structuredClone({...state,banks,work,defaults,sharedIssues:setup.issues,packReady,legacy:!state.revision&&legacy.status==='ok'})
    result.voiceResources=await voiceResources()
    result.wishes=result.wishes.map(w=>matchWish(w,effective,banks,result.voiceResources))
    return result
  }
  async function handle(workspace,a,signal,guard=()=>{}){
    signal?.throwIfAborted();guard();check(live,'资源管理已关闭')
    const {action}=a
    if(action==='resources'){invalidate();return report(workspace)}
    if(action==='repairShared'){setup=ensureShared(shared.root,true);invalidate();return report(workspace)}
    if(action==='initialize'||action==='repair')return report(workspace,workspaceHealth(workspace,true))
    if(action==='resourcesOpen'){
      const {common,extensions,models,pack}=effectivePaths(state.paths)
      const path=trustedPath(new Map([['shared',shared.root],['samples',shared.samples[0]],['common',common],['extension',extensions[0]],['workspaceKnowledge',dataPath(workspace,'知识库')],['models',models],['pack',pack]]).get(a.target))
      const desktop=ctx.get?.('desktopFiles');check(desktop?.canOpen(),'请在资源管理器中手动打开目录')
      const opened=await desktop.open({path},AbortSignal.any([signal,AbortSignal.timeout(8000)]));check(opened?.opened,'系统未接受打开目录请求');return {opened:true,path}
    }
    check(!busy&&(action==='voiceWish'||a.revision===state.revision),'资源设置已更新，请刷新资源后再试')
    busy=true
    try{
      const next=structuredClone(state)
      if(action==='saveResources'){
        const proposed=normalize(a.paths)
        // A disconnected optional drive must not prevent changes to unrelated fields.
        const changed=Object.fromEntries(Object.entries(proposed).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(state.paths[k])))
        normalize(changed,true);next.paths=proposed
      }
      else if(action==='addBank'){
        const bank=await inspectBank(trustedPath(a.path))
        next.banks=[bank,...next.banks.filter(b=>b.id!==bank.id&&b.path!==bank.path)]
      }else if(action==='removeBank'){
        check(next.banks.some(b=>b.id===a.id),'未登记该声库');next.banks=next.banks.filter(b=>b.id!==a.id)
      }else if(action==='voiceWish'){
        const item=wish(a.query);next.wishes=[item,...next.wishes.filter(w=>w.name!==item.name)].slice(0,64)
      }else throw Error('未知资源操作')
      next.externalDefaults=true;next.revision++;signal?.throwIfAborted();guard();check(live,'资源管理已关闭')
      const validated=parseResource(next);await table.put('profile',validated)
      if(live){state=validated;activatePaths(state);invalidate()}
      return report(workspace)
    }finally{busy=false}
  }
  return {handle,close(){live=false;activatePaths();return domain.close()}}
}
