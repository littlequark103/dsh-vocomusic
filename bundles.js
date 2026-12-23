// Immutable release inventories. Never traverse a user folder to stage native dependencies.
import {readFile,lstat,realpath} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,relative} from 'node:path'
import {packageRoot} from './local-install.js'
export const inventories=new Map([
  ['models','a57b70467260694c79924c917177a9e8945c9681ce44faee69a09623fa8e119f'],
  ['sound/fluid-win64','0f59eb47dd6b294a3c4e2a2d6d5aef9da7db94bf92379421c92c20b1066dba33'],
  ['render/ffmpeg-win64','5834fdb0529046594e1d7d8da5c4d867fb31944da07284acca4d5846d008b7ef'],
  ['a2/runtime','eff9496d7f740c7a5168d037926a03e5a8d43670624c6ed6745fc7b67cb431a4']
])
const hash=data=>createHash('sha256').update(data).digest('hex')
async function fileHash(path,size){
  if(size<8388608)return hash(await readFile(path))
  const h=createHash('sha256')
  for await(const chunk of createReadStream(path,{highWaterMark:1024*1024}))h.update(chunk)
  return h.digest('hex')
}
async function checkInventory(key){
  const root=join(packageRoot,key),raw=await readFile(join(root,'manifest.json'))
  if(hash(raw)!==inventories.get(key))throw Error('随包运行清单不匹配：'+key)
  const {files}=JSON.parse(raw),list=['manifest.json']
  for(let i=0;i<files.length;i+=10){
    await Promise.all(files.slice(i,i+10).map(async({path,size,sha256})=>{
      if(!path||path.split('/').some(k=>!k||/^\.{1,2}$|[\\:]/.test(k)))throw Error('非法运行库路径')
      const file=join(root,path),stat=await lstat(file)
      if(!stat.isFile()||stat.size!==size||relative(file,await realpath(file))||await fileHash(file,size)!==sha256)
        throw Error('随包文件缺失或已变化：'+path)
    }))
  }
  return list.concat(files.map(x=>x.path)).map(x=>key+'/'+x)
}
const checks=new Map()
export function verifyBundle(key,refresh=false){
  if(!inventories.has(key))throw Error('未登记的引擎组件')
  if(refresh||!checks.has(key))checks.set(key,checkInventory(key).catch(e=>{checks.delete(key);throw e}))
  return checks.get(key)
}
