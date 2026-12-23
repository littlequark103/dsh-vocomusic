// Local release staging only. Never traverse the workspace looking for assets.
import {readFileSync,realpathSync,lstatSync,existsSync,mkdirSync,writeFileSync,copyFileSync,constants} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {dirname,resolve,relative,isAbsolute,sep} from 'node:path'
import assert from 'node:assert/strict'
import {sfizzAvailable} from './sound/sfizz.js'
import {inventories,verifyBundle} from './bundles.js'
const source=realpathSync(fileURLToPath(new URL('.',import.meta.url)))
assert(process.argv.length===3,'请指定一个尚不存在的分发目录')
const dir=resolve(process.argv[2]),parent=dirname(dir)
assert(!existsSync(dir)&&realpathSync(parent)===parent,'上级目录必须真实存在，输出目录不可已存在')
assert(!dir.startsWith(source+sep),'分发目录不能位于源码内')
const pkg=JSON.parse(readFileSync(resolve(source,'package.json'),'utf8'))
const native=['sfizz.dll','voco-sfizz.exe','host.c','host.rc','host.manifest','NOTICES.txt'].map(f=>'sound/sfizz-win64/'+f)
for(const file of ['sound/sfizz.js',...native])assert(pkg.files.includes(file),'缺失随包组件：'+file)
await sfizzAvailable(true) // both native hashes must match before staging
const components=new Set()
for(const dir of inventories.keys()){
  assert(pkg.files.includes(dir),'运行组件未列入分发：'+dir)
  for(const name of await verifyBundle(dir,true))components.add(name)
}
const staged=['package.json',...pkg.files.filter(k=>!inventories.has(k)),...components].map(name=>{
  const path=resolve(source,name),rel=relative(source,path)
  assert(!isAbsolute(rel)&&!rel.startsWith('..')&&rel.split(sep).join('/')===name&&realpathSync(path)===path&&lstatSync(path).isFile(),name)
  if(components.has(name))return {name,sourceFile:path}
  assert(/\.(?:md|js|mjs|py|yml|svg)$/.test(name)||/^(?:formats\/)?package\.json$|^locale\/(en|zh)\.json$/.test(name)||['a2/requirements.txt','band/requirements-cpu.txt'].includes(name)||native.includes(name),name)
  const content=readFileSync(path)
  if(native.includes(name)&&/\.(dll|exe)$/.test(name))return {name,content}
  // Permit only the documented product root, not developer paths or user files.
  const raw=content.toString('utf8')
  const text=(name==='band/环境.md'?raw.replaceAll('D:\\VocoWheelhouse','wheelhouse'):raw)
    .replaceAll("join('D:/','vocomusic')",'sharedRoot').replaceAll("existsSync('D:/')",'hasDrive').replace(/D:[\\/]+vocomusic(?=[\\/`'"\s]|$)/gi,'sharedRoot')
  assert(!/(?:^|[\s'"`(=<>])(?:[a-z]:[\\/](?!Program Files[\\/])|\/Users\/|\/home\/[^/\s]+\/)|-----BEGIN [A-Z ]*PRIVATE KEY-----/im.test(text),`需人工核查路径：${name}`)
  return {name,content}
})
mkdirSync(dir)
for(const {name,content,sourceFile} of staged){
  const path=resolve(dir,name);mkdirSync(dirname(path),{recursive:true})
  if(sourceFile)copyFileSync(sourceFile,path,constants.COPYFILE_EXCL)
  else writeFileSync(path,content,{flag:'wx'})
}
const inventory=await import(pathToFileURL(resolve(dir,'bundles.js')))
for(const key of inventories.keys())await inventory.verifyBundle(key,true)
console.log({version:pkg.version,count:staged.length,dir})
