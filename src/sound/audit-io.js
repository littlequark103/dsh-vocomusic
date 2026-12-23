// Read-only, host-side access to one catalog root. No temporary output or plugin loads.
import {lstat,open,realpath} from 'node:fs/promises'
import {dirname,isAbsolute,parse,relative,resolve} from 'node:path'

export function check(test,message,status='invalid') {
  if (!test) throw Object.assign(Error(message),{status})
}
const local=p=>typeof p==='string'&&p.length<=2048&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
  !/[:\x00-\x1f]/.test(p.replace(/^[a-z]:[\\/]/i,''))
const stamp=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')

export function access(inst,signal) {
  check(local(inst.path)&&(!inst.root||local(inst.root)),'只允许音源库内的本机绝对路径')
  const file=resolve(inst.path),root=resolve(inst.root||dirname(file)),dirs=new Map(),deps=new Map()
  check(root!==parse(root).root,'不接受整个磁盘为音源库')
  function inside(p) {
    const r=relative(root,p)
    check(p.length<=2048&&!isAbsolute(r)&&!/^\.\.(?:[\\/]|$)/.test(r),'音源引用越过授权目录')
    return p
  }
  inside(file)
  function child(base,name) {
    name=name.replace(/^"(.*)"$/,'$1').replaceAll('\\','/')
    check(name&&name.length<=1024&&!/^\/|[:\x00-\x1f<>"?*|$]/.test(name),'只允许本机相对采样路径')
    return inside(resolve(base,name))
  }
  async function directory(p) {
    if (dirs.has(p)) return dirs.get(p)
    check(dirs.size<4096,'目录过多')
    const step=(async()=>{
      if (p!==parse(p).root) await directory(dirname(p))
      const s=await lstat(p)
      check(s.isDirectory()&&!s.isSymbolicLink(),'不允许链接或重定向目录')
      if (p===root) check(relative(await realpath(p),root)==='','音源目录发生重定向')
    })()
    dirs.set(p,step);return step
  }
  async function stat(p) {
    signal?.throwIfAborted();inside(p);await directory(dirname(p))
    const s=await lstat(p,{bigint:true})
    check(s.isFile()&&s.size>0n&&s.size<=0x100000007n,'资源为空、链接、过大或不是普通文件')
    const sig=stamp(s)
    check(!deps.has(p)||deps.get(p)===sig,'音源文件已变化，请重试')
    deps.set(p,sig);return Number(s.size)
  }
  async function readFile(p,fn) {
    const size=await stat(p),fd=await open(p,'r')
    try {
      const verify=async()=>check(stamp(await fd.stat({bigint:true}))===deps.get(p),'音源文件已变化，请重试')
      await verify()
      const value=await fn(async(pos,n)=>{
        signal?.throwIfAborted()
        check(Number.isSafeInteger(pos)&&pos>=0&&Number.isSafeInteger(n)&&n>=0&&n<=8*1024**2&&pos+n<=size,'读取位置或长度越界')
        const b=Buffer.alloc(n)
        for(let i=0;i<n;){
          const {bytesRead}=await fd.read(b,i,n-i,pos+i)
          check(bytesRead>0,'音源文件被截断');i+=bytesRead
        }
        return b
      },size)
      await verify();return value
    } finally {await fd.close()}
  }
  async function validate(files,previous) {
    for(let i=0;i<files.length;i+=16) {
      const part=files.slice(i,i+16)
      await Promise.all(part.map(stat))
      if(previous&&part.some(p=>previous.get(p)!==deps.get(p)))return false
    }
    return true
  }
  return {file,root,child,deps,readFile,validate,signal}
}

// The RIFF walker skips the sample payload. A declared size never controls allocation.
export async function riff(read,size,type) {
  const h=await read(0,12),end=h.readUInt32LE(4)+8
  check(h.toString('latin1',0,4)==='RIFF'&&h.toString('latin1',8)===type&&end>=12&&end<=size,'无效 RIFF '+type)
  const blocks=new Map();let budget=256
  async function scan(pos,limit,parent='') {
    while(pos<limit){
      check(--budget>=0&&pos+8<=limit,'RIFF 子块过多或被截断')
      const head=await read(pos,8),id=head.toString('latin1',0,4),length=head.readUInt32LE(4),start=pos+8
      pos=start+length+(length&1);check(pos<=limit,'RIFF 子块越界')
      if(type==='sfbk'&&!parent&&id==='LIST') {
        check(length>=4,'SF2 LIST 被截断')
        const name=(await read(start,4)).toString('latin1')
        if(name==='pdta'||name==='sdta')await scan(start+4,start+length,name+'/')
      } else if(!['JUNK','PAD ','LIST'].includes(id)) {
        check(!blocks.has(parent+id),'重复 RIFF 子块');blocks.set(parent+id,{start,length})
      }
    }
  }
  await scan(12,end);return blocks
}
