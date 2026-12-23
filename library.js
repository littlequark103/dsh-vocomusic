import {existsSync,realpathSync,statSync} from 'node:fs'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,extname,isAbsolute,join,parse,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
function assert(v,m){if(!v)throw Error(m)}
import {research} from './formats/index.js'
import {listener} from './bridge.js'
import {musicSeries,musicSourceMatch} from './sound/families.js'
import {dataPath} from './data-paths.js'
import {localInstall} from './local-install.js'

export const sdkDir=join(realpathSync(fileURLToPath(new URL('.',import.meta.url))),'sdk')
export const allowedFormats=['eamusic','mid','txt','lrc','svip3','json','musicxml']
export const instrumentKinds=['keys','guitar','bass','drums','pad','bell']
export const sourceId=x=>typeof x==='string'&&/^(builtin|pianoteq(?:-b|-w2)?|agml|abpl|salamander|sf[2z]-[a-f0-9]{16})$/.test(x)
export function validPreset(v){return v&&Number.isInteger(v.bank)&&v.bank>=0&&v.bank<=16383&&Number.isInteger(v.program)&&v.program>=0&&v.program<=127}
export function defaults(){return {revision:0,guideOnly:false,context:'',budget:6000,formats:['eamusic','mid','lrc','txt'],sfzEngine:'sfizz',includeDefaults:true,roots:[],disabled:[],favorites:[],defaults:{},presets:{}}}
export function cleanFormats(values){assert(Array.isArray(values)&&values.length>0&&values.length<=allowedFormats.length&&values.every(f=>allowedFormats.includes(f)),'请选择非音频文件格式');return [...new Set(values)]}
export function settingsRecord(raw,verifyDirectories=false){
  const a={...defaults(),...raw},out=defaults()
  assert(typeof a.guideOnly==='boolean','无效的监听偏好');out.guideOnly=a.guideOnly
  if(a.sfzEngine==='sforzando')a.sfzEngine='sfizz' // pre-0.16 preferences only
  assert(['sfizz','legacy'].includes(a.sfzEngine),'未知 SFZ 渲染器');out.sfzEngine=a.sfzEngine
  assert(Number.isSafeInteger(a.revision)&&a.revision>=0&&typeof a.context==='string'&&a.context.length<=4000,'初始上下文最多 4000 字符')
  assert(Number.isInteger(a.budget)&&a.budget>=2000&&a.budget<=20000,'工具返回预算须为 2000–20000 个字符')
  Object.assign(out,{context:a.context.trim(),budget:a.budget,revision:a.revision,formats:cleanFormats(a.formats),includeDefaults:a.includeDefaults!==false})
  assert(Array.isArray(a.roots)&&a.roots.length<=16,'最多添加 16 个音源库目录')
  for(const dir of a.roots){
    assert(typeof dir==='string'&&dir.length<=1024&&isAbsolute(dir)&&!/^[/\\]{2}/.test(dir)&&parse(dir).root!==resolve(dir),'请指定本机音源子目录而非磁盘根目录')
    if(verifyDirectories)assert(existsSync(dir)&&statSync(dir).isDirectory(),'目录不存在：'+dir)
    const local=verifyDirectories?realpathSync(dir):dir
    assert(!/^[/\\]{2}/.test(local)&&parse(local).root!==resolve(local),'音源目录必须在本机')
    if(verifyDirectories)assert(process.platform==='win32'?local.toLowerCase()===resolve(dir).toLowerCase():local===resolve(dir),'不扫描链接目录，请选真实音源路径')
    if(!out.roots.includes(local))out.roots.push(local)
  }
  for(const key of ['disabled','favorites']){assert(Array.isArray(a[key])&&a[key].length<=5000&&a[key].every(x=>typeof x==='string'&&/^[a-zA-Z0-9_.:-]{1,120}$/.test(x)),'无效的音源列表');out[key]=[...new Set(a[key])]}
  for(const kind of instrumentKinds){const id=a.defaults?.[kind];if(!id)continue
    assert(sourceId(id),'请选择可接入的音源：'+kind);out.defaults[kind]=id
    if(id.startsWith('sf2-')&&a.presets?.[kind]){const v=a.presets[kind];assert(validPreset(v),'无效的音色库或音色编号');out.presets[kind]={bank:v.bank,program:v.program}}
  }
  return out
}
// UI-owned preferences, stored independently of author-provided projects and model-editable input.
export const settingsSchema={parse:v=>settingsRecord(v),safeParse(v){try{return {success:true,data:settingsRecord(v)}}catch(error){return {success:false,error}}}}
export function defaultWorkspace(ctx){return localInstall.workspace&&existsSync(localInstall.workspace)?localInstall.workspace:ctx.workingDirectory.defaultDirectory}
export function slicePage(items,a={},max=30){const offset=Math.max(0,a.offset|0),limit=Math.min(max,Math.max(1,(a.limit??12)|0));return {total:items.length,offset,items:items.slice(offset,offset+limit),next:offset+limit<items.length?offset+limit:null}}
const sourceKinds=new Map(Object.entries({
  instrument:'instrument instruments all 乐器 全部乐器 全部',
  drums:'drums drum percussion drumkit 鼓 鼓组 打击乐 打击乐器',
  keys:'keys key piano keyboard keyboards 钢琴 键盘 电钢琴',
  bass:'bass 贝斯 贝司 低音',guitar:'guitar guitars 吉他',
  vocal:'vocal vocals voice voices 人声 歌声 声库',
  bell:'bell bells glockenspiel 钟琴 铃铛',pad:'pad pads 铺底 合成铺底'
}).flatMap(([kind,names])=>names.split(' ').map(name=>[name,kind])))
function resolveKind(value){
  if(value==null||value==='')return null
  const kind=sourceKinds.get(String(value).trim().toLowerCase())
  assert(kind,'未知音源类型 kind，请使用 instrument / keys / guitar / bass / drums / pad / bell / vocal。用 query 查名称或预设。')
  return kind
}
function resolveSource(cat,id){
  const exact=cat.instruments.find(x=>x.id===id)||cat.voices?.find(x=>x.id===id)
  if(exact)return exact
  if(/^(?:roland[\s_-]*)?sc[\s_-]?88$/i.test(String(id).trim())){
    const banks=cat.instruments.filter(x=>musicSeries(x)==='Roland SC-88'&&(x.format==='sf2'||x.engine==='sf2'))
    assert(banks.length<=1,'存在多个 SC-88 音色库，请在 source 指定唯一 SF2 ID：'+banks.slice(0,5).map(x=>x.id).join('、'))
    assert(banks.length,'未找到 SC-88 的 SF2 音色库；请用 query 查询可用条目和实际 ID')
    return banks[0]
  }
  throw Error('未找到音源，请用 query 查询实际 ID 或刷新音源库')
}
// Tie-break similar maps without changing IDs, assigned sources or favorites.
function mapRank(x,query){
  if(x.variant==='空映射')return -6
  if(x.variant==='原始叠层')return -3
  if(x.variant?.includes('独奏'))return (x.variant.startsWith('均衡')?3:0)+(/长音|拨弦/.test(x.variant)?2:x.variant.includes('颤音')?1:0)
  if(x.category==='弦乐'&&/all-strings-SEC-sustain(-panned)?$/i.test(x.name))return /-panned$/i.test(x.name)?2:3
  if(musicSeries(x)==='Karoryfer · Black & Green'&&x.testedRange){
    const term=query.includes('节奏')?/_staccato$/i:/_twang$/i
    return term.test(x.name)?3:2
  }
  return 0
}
export function checkQueries(queries){
  assert(Array.isArray(queries)&&queries.length>=1&&queries.length<=12&&queries.every(q=>typeof q==='string'&&q.trim()&&q.length<=100),'queries 须为 1–12 个非空搜索词，每词最多 100 字符')
}
function batchLookup(rows,a,oneSource){
  assert(!a.query,'query 和 queries 只选一项')
  checkQueries(a.queries)
  const items=a.queries.map(query=>{
    const found=[]
    for(const x of rows){
      const match=musicSourceMatch(x,query,'',oneSource);if(!match.matched)continue
      const available=!!x.available&&!x.disabled,rank=(available?100:0)+(x.favorite?12:0)+mapRank(x,query)
      const add=(preset,i)=>{
        const item={id:x.id,name:preset?.name??x.name,kinds:x.kinds??[],bank:preset?.bank,program:preset?.program,range:x.keyRanges?.[i]??x.range,available,disabled:x.disabled||undefined}
        found.push({rank:rank+(preset?20:0)+(match.exact?30:0),item})
      }
      if(match.preset)x.presets.forEach((preset,i)=>{if(match.accepts(preset))add(preset,i)})
      else add()
    }
    found.sort((a,b)=>b.rank-a.rank)
    const page=slicePage(found,{...a,limit:a.limit??3},10)
    return {query,...page,items:page.items.map(row=>row.item)}
  })
  return {batch:true,items,...(a.kind?{kind:a.kind}:{})}
}
export function listing(cat,a={}){
  const query=String(a.query||'').trim(),kind=resolveKind(a.kind),source=a.source?resolveSource(cat,a.source):null
  const pool=kind==='vocal'?cat.voices||[]:cat.instruments
  const matchesKind=x=>!kind||pool.includes(x)&&(kind==='instrument'||x.kinds?.includes(kind))
  if(source)assert(matchesKind(source),'指定音源不适用于该 kind，请核对声部类型或省略 kind')
  const all=source?[source]:!kind||kind==='instrument'?pool:pool.filter(x=>x.kinds?.includes(kind))
  if(a.queries!==undefined)return batchLookup(all,{...a,kind},!!source)
  if(source){
    const x=source
    const {presets=[],keyRanges,root,fingerprint,updated,size,...rest}=x
    const match=musicSourceMatch(x,query,'',true)
    const options=match.matched?presets.map((p,i)=>({...p,range:keyRanges?.[i]})).filter(match.accepts||(()=>true)):[]
    // Page the ranges together with the presets. A large bank must not bring
    // hundreds of hidden keyRanges back into the context on every query.
    return {...rest,presets:slicePage(options,{...a,limit:a.limit??5},10)}
  }
  const found=[]
  for(const x of all){
    const match=musicSourceMatch(x,query);if(!match.matched)continue
    const rank=(x.available&&!x.disabled?64:0)+(x.favorite?16:0)+(query===x.id?32:0)+(match.preset?24:0)+(query?mapRank(x,query):0)+
      (['builtin','pianoteq','agml','abpl','salamander'].includes(x.id)?4:x.format==='sf2'?3:0)
    found.push({x,rank,preset:match.preset})
  }
  // Surface different instrument families before near-duplicate articulations;
  // keep every original ID reachable by paging and preserve explicit favorites.
  found.sort((a,b)=>b.rank-a.rank)
  const seen=new Set()
  for(const item of found){
    const series=musicSeries(item.x)
    if(series&&seen.has(series))item.rank-=8
    if(series)seen.add(series)
  }
  found.sort((a,b)=>b.rank-a.rank)
  const page=slicePage(found,{...a,limit:a.limit??5})
  page.items=page.items.map(({x,preset})=>({id:x.id,name:x.name,available:x.available,engine:x.engine,format:x.format,
    kinds:x.kinds,range:x.range,presets:x.presets?.length||undefined,preset,favorite:x.favorite||undefined,disabled:x.disabled||undefined,traits:x.traits?.summary}))
  const general=!a.kind&&!query&&!page.offset
  return {...page,...(kind?{kind}:{}),...(general?{ffmpeg:cat.ffmpeg,a2:cat.a2,voices:cat.voices,audioReview:listener()}:{}),
    partial:cat.partial||undefined,issues:cat.issues?.length?cat.issues.slice(0,2):undefined,hint:'source=ID 查详情/预设；next 用作 offset。可用不代表已试奏。'}
}
export class Library {
  constructor(workspace,settings=defaults){this.workspace=workspace;this.settings=settings}
  async catalog(refresh=false){
    const settings=this.settings(),now=Date.now()
    if(!refresh&&this.cache&&this.cache.revision===settings.revision&&now-this.cache.time<300000)return this.cache.value
    const entry=this.cache={revision:settings.revision,time:now}
    entry.value=import('./sound/catalog.js').then(m=>m.catalog(this.workspace,settings)).catch(e=>{if(this.cache===entry)this.cache=null;throw e})
    return entry.value
  }
  async legacy(a){
    if(!existsSync(dataPath(this.workspace,'作品')))return {items:[],total:0,offset:0,next:null,partial:false}
    const query=String(a.query||'').trim().slice(0,120),stamp=Date.now()
    if(!this.history||this.history.query!==query||stamp-this.history.time>45000||a.refresh){
      const result=await research(null,{action:'history',workspace:dataPath(this.workspace),query,maxFiles:500,ignoreRevisions:true})
      const items=result.works.map(({path,title,bpm,bars,modified,tracks})=>({path,title,bpm,bars,modified,tracks:tracks.length,format:extname(path).slice(1).toLowerCase()})).sort((a,b)=>b.modified.localeCompare(a.modified))
      this.history={time:stamp,query,items,partial:result.partial,skipped:result.skipped}
    }
    return {...slicePage(this.history.items,a,60),partial:this.history.partial,skipped:this.history.skipped}
  }
  async sample(a,signal){
    assert(!this.sampling,'请等待当前试奏结束');this.sampling=true
    let dir
    try{
      const catalog=await this.catalog(),source=catalog.instruments.find(x=>x.id===a.id)
      assert(source?.available&&!source.disabled,'此条目未接入可用的渲染器，或已禁用')
      if(a.preset)assert(validPreset(a.preset),'无效预设')
      const {audition}=await import('./render/index.js');dir=await mkdtemp(join(tmpdir(),'eac-probe-'))
      const result=await audition(source,{workspace:this.workspace,dir,cacheDir:join(dir,'cache'),catalog,preset:a.preset,signal})
      const f=realpathSync(result.path);assert(f.startsWith(dir+sep)&&statSync(f).size<=4*1024*1024,'试奏结果超限')
      return {chunk:(await readFile(f)).toString('base64'),notices:result.notices||[],analysis:result.analysis}
    }finally{
      this.sampling=false
      if(dir&&dirname(dir)===resolve(tmpdir())&&dir.startsWith(join(tmpdir(),'eac-probe-')))await rm(dir,{recursive:true,force:true})
    }
  }
}
