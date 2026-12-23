// Non-destructive media: assets identify immutable source bytes, clips edit the
// audible interval, and only an explicitly designated track is a backing.
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {basename,dirname,extname,isAbsolute,join,relative,sep} from 'node:path'
import {uid,at,fitLength,track,blank} from './base.js'
import {assert,resolveTrack,validate} from './score.js'
import {analyze} from './render/audio.js'
import {dataPath} from './data-paths.js'

const audio=/\.(wav|mp3|flac|ogg|m4a)$/i
const roles=['reference','audio','backing']
const text={type:'string'},number={type:'number'},integer={type:'integer'}
export const assetFields={
  path:{...text,description:'工作区内普通 WAV / MP3 / FLAC / M4A / OGG。导入复制原件；重联须匹配指纹。'},
  title:text,assetId:text,track:text,clipId:text,name:text,role:{...text,enum:roles,description:'importAudio 默认 reference 静音；backing 为明确指定的伴奏，audio 为普通音频。'},
  start:{...integer,description:'片段起点，绝对 tick；与 offsetSeconds 二选一。'},
  offsetSeconds:{...number,description:'绝对时间偏移（秒），正值延后、负值裁掉开头。'},
  sourceIn:{...number,minimum:0,description:'源入点（秒）。'},length:{...number,minimum:.001,description:'使用时长（秒）。'},
  gain:{...number,minimum:-60,maximum:12,description:'音频轨增益 dB。'},mute:{type:'boolean'},
  fadeIn:{...number,minimum:0},fadeOut:{...number,minimum:0},offset:integer,limit:integer
}
const safe=v=>String(v).replace(/[\x00-\x1f<>:"/\\|?*]/g,'_').slice(0,70).replace(/[ .]+$/,'').replace(/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i,'_$1$2')||'作品'

// The original directory remains authoritative after renames and experiments.
export function workDir(w,m){
  const works=dataPath(w.root,'作品')
  let name=safe(m.title)
  if(m.dir){
    const rel=relative(works,w.local(m.dir))
    assert(rel&&!isAbsolute(rel)&&rel.split(sep)[0]!=='..','工程不在作品目录中')
    name=rel.split(sep)[0]
  }
  return w.folder(join(works,name))
}
function getAsset(p,id){
  const row=p.assets?.find(x=>x.id===id)
  assert(row,'请用 listAssets 查询当前工程的素材 ID')
  return row
}
export function assetPath(p,assetId){return getAsset(p,assetId).path}
export function backingOf(p){
  const matches=p.tracks.filter(t=>t.kind==='audio'&&t.backing===true)
  if(matches.length!==1)return
  const [t]=matches,c=t.clips[0],asset=p.assets?.find(x=>x.id===t.assetId)
  if(!asset||t.mute||t.clips.length!==1||c.path!==asset.path||c.start||c.offset||c.fadeIn||c.fadeOut||Math.abs(c.length-asset.duration)>1e-6)return
  return asset.path
}
function localFile(w,path){
  assert(typeof path==='string'&&path.length&&audio.test(path),'请选择工作区内 WAV / MP3 / FLAC / M4A / OGG 文件')
  const file=w.input(path,audio)
  const stat=fs.lstatSync(file)
  assert(stat.isFile()&&relative(file,fs.realpathSync(file))===''&&stat.size>0&&stat.size<=2**31,'请使用非链接、非空、最大 2 GiB 的本地音频')
  return file
}
function unchanged(before,file){
  const after=fs.lstatSync(file)
  assert(after.isFile()&&['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k]),'读取时素材已变化，请重试')
}
async function digest(file,signal){
  const hash=createHash('sha256'),st=fs.lstatSync(file)
  for await(const chunk of fs.createReadStream(file,{signal,highWaterMark:1024*1024}))hash.update(chunk)
  unchanged(st,file)
  return hash.digest('hex')
}
export async function verifyAsset(w,p,assetId,signal){
  const asset=getAsset(p,assetId),file=localFile(w,asset.path)
  assert(await digest(file,signal)===asset.sha256,'素材已变化，请核对原件后重联或替换')
  return file
}
async function probe(w,path,signal){
  const file=localFile(w,path),st=fs.lstatSync(file)
  const info=await analyze(file,{workspace:w.root,signal})
  const sha256=await digest(file,signal)
  unchanged(st,file)
  return {...info,path:file,format:extname(file).slice(1).toLowerCase(),bytes:st.size,sha256}
}
// Share only already committed, managed copies in this work. A branch inherits
// its parent's asset references; external/derived paths are never cache entries.
// Re-probe the chosen bytes rather than trusting imported metadata or filenames.
async function reusableCopy(w,project,dir,source,st,signal){
  const candidates=(project.assets||[]).filter(row=>row.bytes===st.size&&dirname(row.path)===dir&&
    extname(row.path).toLowerCase()===extname(source).toLowerCase())
  if(!candidates.length)return
  const fingerprint=await digest(source,signal)
  // A newer replacement may supersede an older damaged copy of the same bytes.
  const candidate=candidates.findLast(row=>row.sha256===fingerprint)
  if(!candidate)return
  try{
    const info=await probe(w,candidate.path,signal)
    if(info.sha256===fingerprint)return info
  }catch{
    // A missing or damaged old copy must not prevent a fresh import/relink.
    signal?.throwIfAborted()
  }
}
function bind(p,t){
  assert(!t.locked&&t.kind==='audio'&&t.assetId&&t.clips.length,'需要已有素材的未锁定音频轨')
  for(const old of p.tracks)if(old!==t&&old.backing){
    assert(!old.locked,'原伴奏轨已锁定，未替换')
    old.mute=true;delete old.backing
  }
  t.backing=true;t.mute=false
}
function adjust(p,t,asset,a){
  assert(!t.locked&&t.kind==='audio','音频轨已锁定或轨道类型不符')
  if(a.gain!==undefined)t.gain=a.gain
  if(a.mute!==undefined)t.mute=a.mute
  if(!['start','offsetSeconds','sourceIn','length','fadeIn','fadeOut'].some(k=>a[k]!==undefined))return
  const c=a.clipId?t.clips.find(x=>x.id===a.clipId):t.clips.length===1?t.clips[0]:null
  assert(c,'请指定唯一音频片段 clipId')
  assert(a.start===undefined||a.offsetSeconds===undefined,'start 与 offsetSeconds 二选一')
  const oldEnd=c.offset+c.length
  if(a.sourceIn!==undefined){
    assert(Number.isFinite(a.sourceIn)&&a.sourceIn>=0,'源入点须为非负秒数')
    c.offset=a.sourceIn;delete c.skipSeconds
  }
  if(a.start!==undefined||a.offsetSeconds!==undefined){
    const seconds=a.offsetSeconds??0
    assert(Number.isFinite(seconds)&&Math.abs(seconds)<=1800&&(a.start===undefined||Number.isInteger(a.start)&&a.start>=0),'偏移秒数或起始 tick 无效')
    c.start=a.start??Math.round(at(p,Math.max(0,seconds)))
    // Signed offset is absolute, not cumulative, and independent of a trim.
    c.offset=Math.max(0,c.offset-(c.skipSeconds||0))+Math.max(0,-seconds)
    c.skipSeconds=Math.max(0,-seconds)
  }
  if(a.length!==undefined)c.length=a.length
  else if(a.sourceIn!==undefined||a.start!==undefined||a.offsetSeconds!==undefined)c.length=oldEnd-c.offset
  assert(c.length>=.001&&c.offset+c.length<=asset.duration+.000001,'片段超出源音频范围')
  for(const k of ['fadeIn','fadeOut'])if(a[k]!==undefined)c[k]=a[k]
  t.clips.sort((x,y)=>x.start-y.start)
}
function attach(p,asset,a={}){
  const kind=a.role??asset.role
  const t=a.track?resolveTrack(p,a.track):track('audio',a.name||asset.name)
  assert(t.kind==='audio'&&!t.locked&&!t.clips.length,'请选择未锁定的空录音轨')
  if(!a.track)p.tracks.push(t)
  t.assetId=asset.id;delete t.backing
  t.clips=[{id:uid(),path:asset.path,name:asset.name,start:0,offset:0,length:asset.duration,gain:0,fadeIn:0,fadeOut:0}]
  if(kind==='backing')bind(p,t)
  else if(kind==='reference'||kind==='vocalReference')t.mute=true
  adjust(p,t,asset,a)
  fitLength(p)
  return t
}

// Only called by the host with its own completed, closed output. No decoded
// samples are retained in memory or embedded in a project revision.
export function attachDerived(p,{path,role,duration,sampleRate,channels,name,sourceAssetId,sha256}){
  assert(['backing','vocalReference'].includes(role)&&isAbsolute(path)&&/\.wav$/i.test(path),'派生素材应为本机伴奏或人声参考 WAV')
  if(sourceAssetId)getAsset(p,sourceAssetId)
  const st=fs.lstatSync(path)
  assert(st.isFile()&&st.size>0&&st.size<=2**31&&Number.isFinite(duration)&&duration>=.001&&duration<=1800,'派生音频无效')
  const hash=createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024),fd=fs.openSync(path,'r')
  try{let n;while((n=fs.readSync(fd,buf))>0)hash.update(buf.subarray(0,n))}finally{fs.closeSync(fd)}
  unchanged(st,path)
  const fingerprint=hash.digest('hex')
  assert(!sha256||sha256===fingerprint,'派生素材指纹不一致')
  const existing=p.assets?.find(x=>x.path===path&&x.role===role)
  if(existing){
    assert(existing.sha256===fingerprint,'不允许覆盖原有派生素材')
    const old=p.tracks.find(t=>t.assetId===existing.id)
    if(old)return {assetId:existing.id,trackId:old.id,asset:existing,track:old}
  }
  assert(role!=='backing'||!p.tracks.some(t=>t.backing),'已有关联伴奏，未自动替换，请先核对当前轨道')
  const asset=existing||{id:uid(),name:(name||basename(path)).slice(0,150),path,role,duration,bytes:st.size,format:'wav',sha256:fingerprint,
    ...(sampleRate!=null&&{sampleRate}),...(channels!=null&&{channels}),...(sourceAssetId&&{sourceAssetId})}
  if(!existing)(p.assets??=[]).push(asset)
  const t=attach(p,asset)
  return {assetId:asset.id,trackId:t.id,asset,track:t}
}

function replace(p,a,old,asset){
  const relink=a.action==='relinkAssets'
  const tracks=a.track?[resolveTrack(p,a.track)]:p.tracks.filter(t=>t.assetId===old.id)
  assert(!relink||!a.track,'重联按素材 ID 更新全部引用，不指定单轨')
  assert(relink||tracks.length,'未找到该素材的引用轨道')
  if(relink){
    assert(old.sha256===asset.sha256,'素材指纹不一致；替换不同录音请明确调用 replaceAudio')
    asset.id=old.id
    p.assets[p.assets.indexOf(old)]={...old,...asset,originalPath:old.originalPath??asset.originalPath}
  }else{
    asset.replaces=old.id;p.assets.push(asset)
  }
  for(const t of tracks){
    assert(t.assetId===old.id&&!t.locked,'目标轨道与素材不符或已锁定')
    t.assetId=asset.id
    for(const c of t.clips){
      if(!relink&&c.offset===0&&Math.abs(c.length-old.duration)<1e-6)c.length=asset.duration
      assert(c.offset+c.length<=asset.duration+.000001,'替换音频不足以覆盖原片段，已保留原工程')
      c.path=asset.path
      if(c.name===old.name)c.name=asset.name
    }
  }
  return tracks[0]
}
const labels={importAudio:'导入音频',replaceAudio:'替换音频',relinkAssets:'重联音频',bindBacking:'关联伴奏',addAudioTrack:'添加音频轨',editAudio:'编辑音频'}
export async function assets(w,sid,a,{guard=()=>{},signal,cover=false}={}){
  const {action}=a,active=w.state(sid).id
  if(a.id==null&&a.revision==null&&active&&(action==='listAssets'||action==='inspectAudio'&&a.assetId)){
    a={...a,id:active,revision:w.status(sid,{}).revision}
  }
  const verify=()=>{signal?.throwIfAborted();guard();assert(active===w.state(sid).id,'操作时已切换工程，请重新读取');if(a.id)w.check(sid,a)}
  assert((a.id==null)===(a.revision==null),'请同时提供 id 和 revision')
  verify()
  const m=a.id!=null?w.check(sid,a):null,p=m?w.load(m):null
  if(action==='inspectAudio'){
    assert(!!a.assetId!==!!a.path&&(!a.assetId||p),'请提供工作区音频 path 或当前工程 id、revision、assetId')
    const asset=a.assetId?getAsset(p,a.assetId):null
    const result=await probe(w,asset?.path||a.path,signal);verify()
    return asset?{...result,assetId:asset.id,integrity:asset.sha256===result.sha256?'verified':'changed'}:result
  }
  assert(m||action==='importAudio','请指定当前工程 id 和 revision')
  if(action==='listAssets'){
    const rows=p.assets||[],offset=Math.max(0,a.offset|0),limit=Math.max(1,Math.min(16,a.limit||6))
    const items=rows.slice(offset,offset+limit).map(({id,name,path,role,duration,sampleRate,channels,sourceAssetId,replaces,sha256})=>{
      let exists=false
      try{localFile(w,path);exists=true}catch{/* Relink missing media without opening it. */}
      return {id,assetId:id,name,path,role,duration,sampleRate,channels,sourceAssetId,replaces,sha256,exists,tracks:p.tracks.filter(t=>t.assetId===id).map(t=>t.id)}
    })
    return {id:p.id,revision:p.revision,total:rows.length,offset,items,next:offset+items.length<rows.length?offset+items.length:null}
  }
  assert(Object.hasOwn(labels,action),'未知素材操作')
  assert(a.role===undefined||roles.includes(a.role),'无效音频用途')
  if(action==='importAudio'&&(a.role??'reference')==='reference'||action==='addAudioTrack'&&a.role==='reference')assert(a.mute!==false,'原唱参考默认静音；请核对后另行用 editAudio 解除静音')
  const project=p||Object.assign(blank(),{title:a.title||basename(a.path||'',extname(a.path||'')).slice(0,150),tracks:[],bars:1})
  if(!p){for(const key of ['bpm','beats','bars','key'])if(a[key]!==undefined)project[key]=a[key]}
  let asset,t,reused
  if(['importAudio','replaceAudio','relinkAssets'].includes(action)){
    const old=action==='importAudio'?null:getAsset(project,a.assetId||(a.track&&resolveTrack(project,a.track).assetId))
    const source=localFile(w,a.path),st=fs.lstatSync(source),id=uid()
    const dir=w.folder(join(workDir(w,m||project),'原始素材'))
    reused=await reusableCopy(w,project,dir,source,st,signal)
    const target=reused?.path||join(dir,safe(basename(source,extname(source)))+'-'+id+extname(source).toLowerCase())
    if(!reused)await fs.promises.copyFile(source,target,fs.constants.COPYFILE_EXCL)
    const staged=reused?null:fs.lstatSync(target)
    let discard=!!staged
    try{
      unchanged(st,source);verify()
      const info=reused||await probe(w,target,signal);verify()
      asset={...info,id,name:basename(source).slice(0,150),role:old?.role||a.role||'reference',originalPath:source}
      if(old){t=replace(project,a,old,asset);asset=getAsset(project,asset.id)}
      else{(project.assets??=[]).push(asset);t=attach(project,asset,a)}
      if(cover&&!p)project.coverSource=asset.id
      fitLength(project);validate(project);verify()
      // From this point a commit may already have persisted a revision even
      // when a later write fails. Never remove media on a partial commit.
      discard=false
    }finally{
      if(discard){
        // A replacement, junction or missing file is no longer ours to delete.
        try{
          const now=fs.lstatSync(target)
          if(now.isFile()&&now.ino===staged.ino&&now.dev===staged.dev&&w.local(target)===target&&fs.realpathSync(target)===target)fs.unlinkSync(target)
        }catch{/* Never mask an import or revision error with cleanup failure. */}
      }
    }
  }else{
    if(a.track)t=resolveTrack(p,a.track)
    assert(!t||!a.assetId||!t.assetId||t.assetId===a.assetId,'音频轨与素材 ID 不一致')
    asset=getAsset(p,a.assetId||t?.assetId)
    if(action==='editAudio'){
      assert(t&&t.assetId===asset.id,'请指定带素材的音频轨道')
      adjust(p,t,asset,a)
    }else{
      await verifyAsset(w,p,asset.id,signal)
      verify()
      if(action==='bindBacking'){
        const matches=p.tracks.filter(t=>t.assetId===asset.id&&t.clips.length)
        assert(t||matches.length<=1,'同一素材存在多个音轨，请指定 track')
        t=t||matches[0]||attach(p,asset,{role:'audio'})
        bind(p,t)
      }else t=attach(p,asset,{...a,role:a.role||'audio'})
    }
    fitLength(p);verify()
  }
  const result=w.commit(sid,project,labels[action],m)
  return {...result,assetId:asset.id,trackId:t?.id,asset,backingPath:backingOf(project),
    ...(reused&&{reused:true,bytesSaved:reused.bytes})}
}
