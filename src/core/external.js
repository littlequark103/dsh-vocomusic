// A frozen vocal is a workspace WAV associated with one score lane. Matching
// a revision means matching its musical data, not proving what the singer sang.
import {createHash} from 'node:crypto'
import {lstatSync,realpathSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {isAbsolute,relative,resolve,sep} from 'node:path'
import {sec,end} from './base.js'
import {analyze,abort,RATE} from './render/audio.js'

const check=(ok,message)=>{if(!ok)throw Error(message)}
const sha=v=>typeof v==='string'&&/^[a-f\d]{64}$/.test(v)
const validName=s=>typeof s==='string'&&s.trim()&&s.length<=100&&!/[\x00-\x1f]/.test(s)
const offset=v=>Number.isFinite(v)&&Math.abs(v)<=1800
function safePath(path,acceptAbsolute=false){
  check(typeof path==='string'&&path.length<=2048&&/\.wav$/i.test(path)&&!/^[/\\]{2}/.test(path),'外部干声只支持工作区本机 WAV')
  const absolute=isAbsolute(path)
  check(acceptAbsolute||!absolute,'外部干声须保存为工作区相对路径')
  const tail=absolute?path.replace(/^(?:[a-z]:)?[\\/]/i,''):path
  check(tail.split(/[\\/]/).every(s=>s&&!/[\x00-\x1f:<>"|?*]|[. ]$/.test(s)&&!/^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(s)),'外部干声路径无效，请将 WAV 放在工作区内')
}

// Save/restore may reference a temporarily missing WAV. Reject parent traversal
// and link redirects even then, but let the user open the score to repair it.
export function checkExternalPath(root,path){
  check(typeof root==='string'&&isAbsolute(root)&&!/^[/\\]{2}/.test(root),'外部干声需要受信任的本地工作区')
  safePath(path,true)
  const base=realpathSync(root),file=resolve(base,path),rel=relative(base,file)
  check(rel&&!isAbsolute(rel)&&!/^\.\.(?:[\\/]|$)/.test(rel),'外部干声必须在工作区内')
  let cursor=base
  for(const part of rel.split(sep)){
    cursor=resolve(cursor,part)
    const stat=lstatSync(cursor,{throwIfNoEntry:false})
    if(!stat)break
    check(!stat.isSymbolicLink()&&(cursor===file?stat.isFile():stat.isDirectory()),'外部干声不支持链接路径或特殊文件')
  }
  return file
}

export function validateExternal(track){
  const x=track.externalVocal
  if(track.pendingSinger!==undefined){
    check(track.kind==='vocal'&&validName(track.pendingSinger),'待回录标记只能用于有效的歌声轨和歌手名')
    check(x===undefined,'待回录标记与已绑定外部干声不能共存')
  }
  if(x===undefined)return
  check(track.kind==='vocal'&&x&&typeof x==='object'&&!Array.isArray(x)&&x.version===1,'仅歌声轨可绑定有效的外部干声')
  safePath(x.path)
  check(validName(x.singer)&&offset(x.offsetSeconds)&&sha(x.fingerprint)&&sha(x.sha256),'外部干声标识、校验值或偏移无效')
  check(Number.isFinite(x.duration)&&x.duration>0&&x.duration<=1800&&Number.isInteger(x.sampleRate)&&x.sampleRate>=8000&&x.sampleRate<=192000&&[1,2].includes(x.channels),'外部干声需为 8–192 kHz、单/双声道，时长不超过 30 分钟')
}

// Paths, labels, project identity, note ids, edit marks and mixer controls are
// deliberately omitted. Stable track id prevents borrowing another lane's take.
function fingerprint(project,t){
  const data=['external-v1',t.id,project.bpm,project.beats,(project.tempo??[]).map(q=>[q.tick,q.bpm]),
    t.voice,t.singer,t.role,t.transpose??0,t.tuningCents??0,t.performance?.attack??'normal',t.performance?.dynamics??'natural',
    t.xs?.lines, t.notes.map(n=>[n.start,n.duration,n.key,n.velocity,n.lyric,n.pinyin||'',n.consonant,n.tail_cents??0,
      n.bend??[],n.phonemes,n.vocalCurves,n.xs])]
  const canonical=JSON.stringify(data,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
  return createHash('sha256').update(canonical).digest('hex')
}

export function externalStatus(project,track){
  if(track.externalVocal===undefined)return 'none'
  return track.kind==='vocal'&&track.notes?.length&&track.externalVocal?.fingerprint===fingerprint(project,track)?'current':'stale'
}

// Use the same definition of a musical change for pending and frozen voices.
// In particular a gain edit on an already stale track isn't another score edit.
export function vocalScoreChanged(before,old,after,track){
  return !old||fingerprint(before,old)!==fingerprint(after,track)
}

async function digest(file,signal){
  abort(signal)
  const h=await open(file,'r').catch(e=>{throw Error(`外部干声不可读（${e.code}），请重新绑定 WAV`)})
  try{
    const before=await h.stat({bigint:true})
    check(before.isFile()&&before.size>=44n&&before.size<=536870912n,'外部干声 WAV 无效或超过 512 MiB')
    const hash=createHash('sha256'),buf=Buffer.allocUnsafe(512*1024)
    for(let pos=0;pos<Number(before.size);){
      abort(signal)
      const {bytesRead}=await h.read(buf,0,Math.min(buf.length,Number(before.size)-pos),pos)
      check(bytesRead>0,'读取外部干声时文件发生变化，请重试')
      if(!pos)check(bytesRead>=12&&['RIFF','RF64'].includes(buf.toString('ascii',0,4))&&buf.toString('ascii',8,12)==='WAVE','请选择真实的 WAV 干声')
      hash.update(buf.subarray(0,bytesRead));pos+=bytesRead
    }
    const after=await h.stat({bigint:true})
    check(after.size===before.size&&after.mtimeNs===before.mtimeNs&&after.ctimeNs===before.ctimeNs,'外部干声已变更，请重新绑定')
    abort(signal);return hash.digest('hex')
  }finally{await h.close()}
}

function overlap(project,binding){
  const shift=Math.round(binding.offsetSeconds*RATE),total=Math.round(sec(project,end(project))*RATE)
  check(shift<total&&shift+Math.round(binding.duration*RATE)>0,'外部干声与工程无重叠，请调整偏移秒数')
}

export async function bindExternal(root,project,track,path,offsetSeconds=0,singer='洛天依',signal){
  abort(signal)
  check(track?.kind==='vocal'&&track.notes?.length&&project.tracks.some(t=>t.id===track.id),'请选择含乐谱的歌声轨道')
  check(!track.locked,'请先解锁轨道，再绑定外部干声')
  check(offset(offsetSeconds)&&validName(singer),'请填写歌手与有效偏移秒数（±1800 秒内）')
  const file=checkExternalPath(root,path),sha256=await digest(file,signal)
  const {duration,sampleRate,channels,silent}=await analyze(file,{workspace:root,signal})
  check(!silent,'外部干声为静音，请核对导出的 WAV')
  const binding={version:1,path:relative(realpathSync(root),file),singer:singer.trim(),offsetSeconds,duration,sampleRate,channels,sha256,fingerprint:fingerprint(project,track)}
  validateExternal({...track,pendingSinger:undefined,externalVocal:binding});overlap(project,binding)
  check(sha256===await digest(checkExternalPath(root,file),signal),'分析期间外部干声已变更，请重新绑定')
  return binding
}

// Never trust an old render cache instead of a missing, stale or replaced take.
export async function verifiedExternal(root,project,track,signal){
  abort(signal);validateExternal(track)
  check(externalStatus(project,track)==='current',`「${track.name}」外部干声与当前乐谱不同步，请重新合成并绑定，或改用导音`)
  const x=track.externalVocal
  overlap(project,x)
  const file=checkExternalPath(root,x.path)
  check(x.sha256===await digest(file,signal),'外部干声文件内容已变更，请核对后重新绑定 WAV')
  return file
}
