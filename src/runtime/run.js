import fs from 'node:fs'
import {join,relative} from 'node:path'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {executeMusic,musicData,musicField as field,musicFn as fn,musicObject as object} from './language.js'
import {uid,end,at,sec,track} from '../base.js'
import {dataPath} from '../data-paths.js'
import {assert,resolveTrack,rangeOf,validate,applyOps,summary} from '../score.js'
import {manualFields} from '../manual.js'
import {assignSource} from '../source-assignment.js'
import {preflight,inspectSource} from '../preflight.js'
import {measureScore} from '../measure.js'
import {expression} from '../expression.js'
import {changes} from '../changes.js'
import {render} from '../render/index.js'
import {analyze,compare,media} from '../render/audio.js'
import {exportScore} from '../formats/index.js'
import {exportBacking} from '../delivery.js'
import {listing} from '../library.js'
import {assess,remember} from '../release.js'
import {bandRecord,computeBand,addBand,bandData} from '../band/host.js'
import {samples,signalTools} from './signal.js'

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const plain=v=>JSON.parse(JSON.stringify(musicData(v)))
const pick=(v,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,v[k]??null]))
function method(signature,handler){
  const keys=signature?signature.split(' '):[]
  return fn((args,kw,context)=>{
    assert(args.length<=keys.length&&Object.keys(kw).every(k=>keys.includes(k)&&keys.indexOf(k)>=args.length),'请核对参数：'+signature)
    return handler({...kw,...Object.fromEntries(args.map((v,i)=>[keys[i],v]))},context)
  })
}
function readFile(w,path,pattern,max){
  const file=w.input(path,pattern),s=fs.lstatSync(file)
  assert(s.isFile()&&!relative(fs.realpathSync(file),file)&&s.size<=max,'文件过大或不是普通本地文件')
  return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
}
function refKey(name){assert(typeof name==='string'&&/^[\w\u4e00-\u9fff-]{1,80}$/.test(name),'引用名仅支持字母、汉字、数字、横线和下划线');return name}
function text(v,n=150){assert(typeof v==='string'&&v.trim()&&v.length<=n,'名称或文字不合法');return v}
const numeric=n=>{assert(Number.isFinite(n),'需要有限数值');return n}
const int=n=>{assert(Number.isSafeInteger(n),'需要整数');return n}
function windowOf(p,{bars,seconds,range}){
  assert([bars,seconds,range].filter(x=>x!=null).length<=1,'bars、seconds、range 只选一个')
  if(bars){assert(Array.isArray(bars)&&bars.length===2,'bars=[首小节,末小节]');range=[(int(bars[0])-1)*p.beats*480,int(bars[1])*p.beats*480]}
  if(seconds){assert(Array.isArray(seconds)&&seconds.length===2,'seconds=[起秒,止秒]');range=seconds.map(x=>Math.round(at(p,numeric(x))))}
  return rangeOf(p,range)
}
const summaryNote='id start duration key velocity lyric pinyin bend tail_cents locked hand confidence bandIndex sourceIndex'
function overlaps(t,keyOnly){
  const ends=new Map(),pairs=[]
  for(const n of [...t.notes].sort((a,b)=>a.start-b.start)){
    const key=keyOnly?n.key:0,prev=ends.get(key)
    if(prev&&prev.start+prev.duration>n.start)pairs.push([prev.id,n.id])
    if(!prev||prev.start+prev.duration<n.start+n.duration)ends.set(key,n)
  }
  return pairs
}

async function program(w,sid,m,original,code,a,view,signal,guard){
  const mode=a.mode??'read',cfg=w.settings().revision,review=new Set(a.reviewIds||[])
  const check=()=>{signal.throwIfAborted();guard();w.check(sid,m);assert(w.settings().revision===cfg,'音源设置已变化，请重新运行')}
  const step=(progress,label)=>{signal.throwIfAborted();guard();Object.assign(view,{progress,label})}
  const records=[],files=[],refs=new Map(),handles=new WeakMap(),active=new Map()
  let claim,catalog,cost=0,renders=0,branches=0,writes=0,bytes=0,random=(a.seed??1)>>>0
  const charge=(n=1)=>{cost+=n;assert(cost<=5_000_000,'音乐对象计算超出预算，请缩小选区');signal.throwIfAborted()}
  const io=()=>{check();assert(mode!=='read','read 只读；生成试听或文件请用 draft');assert(++renders<=20,'单次程序最多 20 项媒体/文件操作')}
  const sounds=()=>catalog??=w.library.catalog()
  const directory=(...parts)=>w.folder(join(m.dir,'运行时',view.jobId,...parts))
  const refPath=name=>dataPath(w.root,relative(dataPath(w.root),w.local(m.dir)),'运行时','引用',refKey(name)+'.json')
  function store(name,value){
    assert(mode!=='read','read 模式不写引用');refKey(name)
    const data=plain(value),size=Buffer.byteLength(JSON.stringify(data));bytes+=size
    assert(bytes<32*1024**2&&refs.size<64,'引用预算已满');refs.set(name,data);return {ref:name,size}
  }
  function load(name){
    if(refs.has(name))return refs.get(name)
    const r=JSON.parse(readFile(w,refPath(name),/\.json$/,10*1024**2))
    assert(r.id===m.id&&r.revision===m.revision&&r.hash===hash(r.data),'引用已过期或内容改变，请用当前版本重算')
    return r.data
  }
  function verifyProject(p){
    validate(p)
    for(const t of p.tracks)if(t.kind==='vocal'){
      let last=0;for(const n of t.notes){assert(n.start>=last,'人声重叠，请分轨');last=n.start+n.duration}
    }
  }
  const access=(state,t,n)=>{
    signal.throwIfAborted();assert(mode!=='read'&&!state.frozen,'只读工程或历史版本不能修改')
    assert(!claim,'commit() 后不可继续修改，请在程序末尾提交')
    if(t){assert(!t.locked,'轨道已锁定');assert(state.p.tracks.includes(t),'轨道已过期')}
    if(n){assert(!n.locked,'音符已锁定');assert(!t.expressionLayers?.items?.length,'请先处理已有演唱图层');assert(review.has(n.id)||!n.xs&&!n.legacyFields?.length&&!manualFields(n).length,'手调音符先核对，再用 options.reviewIds 指定 ID')}
    assert(++writes<=300000,'写入次数超过上限')
  }
  const timed=(state,t,names,source,n)=>Object.fromEntries(names.split(' ').map(k=>[k,field(()=>source[k]??null,v=>{
    access(state,t,n)
    if(['name','title','lyric','pinyin','keyName'].includes(k))assert(typeof v==='string'&&v.length<=150,'需要文字')
    else if(['mute','solo'].includes(k))assert(typeof v==='boolean','需要布尔值')
    else if(['bend','automation','fx','vocalCurves','performance'].includes(k)){
      const copy=plain(v);bytes+=JSON.stringify(copy).length;assert(bytes<=32*1024**2,'曲线数据过大');v=copy
    }else numeric(v)
    source[k]=v
  })]))
  function noteObject(state,t,n){
    const key=active.get(n);if(key)return key
    const obj=object({id:n.id,locked:!!n.locked,hand:!!n.hand,confidence:n.confidence??null,sourceIndex:n.sourceIndex??null,
      ...timed(state,t,'start duration velocity key lyric pinyin bend tail_cents consonant vocalCurves',n,n),
      start_seconds:field(()=>sec(state.p,n.start)),end_seconds:field(()=>sec(state.p,n.start+n.duration)),
      summary:method('',()=>pick(n,summaryNote)),
      scale_bend:method('factor',({factor})=>{access(state,t,n);numeric(factor);charge(n.bend?.length||1);n.bend=(n.bend||[]).map(([x,y])=>[x,y*factor]);return n.bend.length})})
    active.set(n,obj);handles.set(obj,n);return obj
  }
  function trackObject(state,t){
    const {p}=state
    const notes=()=>{charge(t.notes.length);return t.notes.map(n=>noteObject(state,t,n))}
    function subset(r){charge(t.notes.length);return t.notes.filter(n=>n.start<r[1]&&n.start+n.duration>r[0]).map(n=>noteObject(state,t,n))}
    const meta=()=>{charge(t.notes.length);return {...pick(t,'id kind name instrument preset gain mute solo pan locked transpose sourcePolicy'),count:t.notes.length,clips:t.clips.length}}
    const obj=object({id:t.id,kind:t.kind,locked:t.locked,instrument:field(()=>t.instrument||'builtin'),preset:field(()=>t.preset??null),
      ...timed(state,t,'name gain pan solo mute transpose tuningCents automation fx performance',t),
      notes:field(notes),summary:method('',meta),
      measure:method('range bands',opts=>{charge(t.notes.length+1000);return measureScore(p,{track:t.id,...plain(opts)})}),
      overlaps:method('same_key',({same_key=true})=>{charge(t.notes.length+1);return overlaps(t,same_key)}),
      bars:method('first last',({first,last=first})=>subset(windowOf(p,{bars:[first,last]}))),
      select:method('range seconds bars',opts=>subset(windowOf(p,opts))),
      find_lyrics:method('text',({text:query})=>{
        text(query);charge(t.notes.length);const chars=[],owners=[]
        for(const n of t.notes)if(n.lyric&&n.lyric!=='-'){chars.push(n.lyric);for(let i=0;i<n.lyric.length;i++)owners.push(n)}
        const s=chars.join(''),hits=[];for(let i=s.indexOf(query);i>=0;i=s.indexOf(query,i+query.length))hits.push([...new Set(owners.slice(i,i+query.length))].map(n=>noteObject(state,t,n)))
        return hits
      }),
      note:method('start duration key velocity lyric',({start,duration,key,velocity=90,lyric})=>{
        access(state,t);assert(t.kind!=='audio'&&!t.expressionLayers?.items?.length&&t.notes.length<100000,'该轨不允许添加音符')
        const n={id:uid(),start:int(start),duration:int(duration),key:int(key),velocity:int(velocity)}
        if(lyric!=null)n.lyric=text(lyric,100);t.notes.push(n);return noteObject(state,t,n)
      }),
      clear_notes:method('range',({range})=>{access(state,t);const [lo,hi]=rangeOf(p,range);charge(t.notes.length)
        t.notes=t.notes.filter(n=>{if(n.start>=hi||n.start+n.duration<=lo)return true;access(state,t,n);assert(n.start>=lo&&n.start+n.duration<=hi,'区间切穿音符');return false});return t.notes.length}),
      duplicate:method('name',({name})=>{
        access(state,t);assert(t.kind!=='audio'&&!t.externalVocal&&!t.take&&!t.expressionLayers?.items?.length&&p.tracks.length<64,'请用工程分支保留录音或图层')
        charge(t.notes.length+1000);const copy=structuredClone(t);copy.id=uid();copy.name=text(name);for(const n of copy.notes)n.id=uid()
        for(const clip of copy.clips)clip.id=uid();p.tracks.push(copy);return trackObject(state,copy)
      }),
      layers:method('',()=>{charge(t.notes.length+1000);return expression(p,{track:t.id,action:'layers'}).result}),
      perform:method('style layerName strength range',opts=>{
        access(state,t);charge(50000);const {result,ops}=expression(p,{track:t.id,action:'perform',...plain(opts)})
        if(ops?.length)applyOps(p,ops);return result
      }),
      assign:method('instrument preset method ignoreTechniques replacements backup',opts=>assign(state,t,opts,false)),
      compatibility:method('instrument preset',opts=>assign(state,t,opts,true))})
    handles.set(obj,t);return obj
  }
  async function assign(state,t,opts,preview){
    const {p}=state;charge(40000);if(!preview)access(state,t)
    const chosen=handles.get(opts.instrument),instrument=chosen?.id??opts.instrument
    if(chosen?.selectedPreset&&opts.preset==null)opts.preset=chosen.selectedPreset
    const {preset,method,ignoreTechniques,replacements,backup}=plain({...opts,instrument})
    const operation={track:t.id,source:{kind:t.kind,instrument,preset},method,ignoreTechniques,replacements,backup,reviewIds:a.reviewIds}
    const staged=structuredClone(p),report=await assignSource(staged,operation,await sounds(),{signal,preview});check()
    const ok=!report.requires
    if(!preview&&ok){
      const next=resolveTrack(staged,t.id),known=new Map(t.notes.map(n=>[n.id,n]))
      next.notes=next.notes.map(n=>Object.assign(known.get(n.id)||{},n));delete t.preset;delete t.sourcePolicy;Object.assign(t,next)
      p.tracks.push(...staged.tracks.slice(p.tracks.length))
    }
    return {ok,assigned:ok&&!preview,...pick(report,'requires count rows issues supported actual blocked canOctave')}
  }
  const outputDir=()=>directory('output-'+uid())
  async function play(state,opts){
    io();const {p}=state;verifyProject(p);const {tracks,format='wav',vocalMode='guide',mode='mix',stems=false}=plain(opts)
    assert(['wav','flac','mp3'].includes(format)&&['guide','a2','off'].includes(vocalMode)&&typeof stems==='boolean','请核对渲染参数')
    assert(!tracks||Array.isArray(tracks)&&tracks.length>0&&tracks.length<=64,'tracks 需为非空列表')
    const params={workspace:w.root,catalog:await sounds(),tracks:tracks?.map(k=>resolveTrack(p,k).id),range:windowOf(p,opts),vocalMode,mode,format,stems,signal,analysis:true,selectedOnly:true}
    const before=await preflight(p,params);check();assert(before.ok,before.errors.map(e=>e.message).slice(0,5).join('；'))
    const data=await render(p,{...params,dir:outputDir(),cacheDir:w.folder(join(m.dir,'.cache')),onProgress:(v,l)=>step(v,`试奏 ${renders} · ${l}`)})
    check();files.push(...data.files)
    const record={id:m.id,revision:m.revision,title:p.title,action:'render',format,mode,vocalMode,range:params.range,files:data.files,path:data.path,created:Date.now(),warnings:data.warnings,notices:data.notices,trackNames:params.tracks?.map(id=>resolveTrack(p,id).name)}
    const delivery=assess(p,record,data,{parentId:m.parentId})
    records.push({record,delivery,stamp:hash(p)})
    return {...data.analysis,files:data.files,tracks:data.tracks.map(t=>pick(t,'name engine peakDb cacheHit')),warnings:data.warnings,guideOnly:!!delivery.guideOnly,scope:delivery.scope,notices:data.notices}
  }
  async function saveScore(state,{format,backingPath}){
    io();const {p}=state;verifyProject(p);text(format,12)
    const backing=format==='svip3'?await exportBacking(w,p,backingPath,signal):undefined
    const result=await exportScore(p,{dir:outputDir(),format,backingPath:backing});check()
    assert(result.verification?.ok!==false,'乐谱回读不符，未提交');files.push(...result.files)
    return {...pick(result,'path files format warnings verification'),vocalSynthesized:false}
  }
  function projectObject(p,frozen=false){
    const state={p,frozen},lane=k=>trackObject(state,resolveTrack(p,k))
    const read=()=>{charge(15000);return summary(p)}
    const playFn=method('range tracks format vocalMode mode stems seconds bars',opts=>play(state,opts))
    const obj=object({id:p.id,revision:p.revision,...timed(state,null,'title bpm beats bars master',p),key:field(()=>p.key??null,v=>{access(state);p.key=text(v,16)}),
      tempo:field(()=>p.tempo),markers:field(()=>p.markers),duration:field(()=>sec(p,end(p))),tracks:field(()=>p.tracks.map(t=>trackObject(state,t))),
      summary:method('',read),track:method('name',({name})=>lane(text(name))),
      tick:method('seconds',({seconds})=>Math.round(at(p,numeric(seconds)))),seconds:method('tick',({tick})=>sec(p,numeric(tick))),
      add_track:method('kind name',({kind,name})=>{access(state);assert(['guitar','bass','vocal','drums','keys','bell','pad'].includes(kind)&&p.tracks.length<64,'轨道类型或数量无效');const t=track(kind,name?text(name):undefined);p.tracks.push(t);return trackObject(state,t)}),
      fork:method('',()=>{assert(++branches<=8,'至多 8 个临时分支');charge(50000);return projectObject(structuredClone(p),frozen)}),
      version:method('revision',({revision})=>{assert(++branches<=8,'至多 8 个版本');return projectObject(w.load(m,int(revision)),true)}),
      diff:method('other',({other})=>{charge(40000);const rhs=handles.get(other);assert(rhs?.p,'需要工程对象');return changes(p,rhs.p,{summaryOnly:true})}),
      edit:method('ops',({ops})=>{access(state);charge(50000);const list=plain(ops);assert(Array.isArray(list)&&list.length&&list.every(o=>['patch','write','transform','copy','replace','clean'].includes(o.op)),'edit 仅用于谱面操作')
        for(const o of list)assert(!resolveTrack(p,o.track).expressionLayers?.items?.length&&(!o.dest||!resolveTrack(p,o.dest).expressionLayers?.items?.length),'请先处理已有演唱图层')
        const notices=[];applyOps(p,list,notices);return notices}),
      preflight:method('vocalMode tracks',async({vocalMode='guide',tracks})=>{charge(50000);verifyProject(p);return preflight(p,{catalog:await sounds(),workspace:w.root,signal,vocalMode,tracks:tracks?.map(x=>resolveTrack(p,x).id),selectedOnly:true})}),
      render:playFn,export:method('format backingPath',opts=>saveScore(state,opts)),
      produce:method('outputs vocalMode',async({outputs,vocalMode='guide'})=>{assert(Array.isArray(outputs)&&outputs.length&&outputs.length<=10,'请选择输出格式');const list=[];for(const format of outputs)list.push(['wav','flac','mp3'].includes(format)?await play(state,{format,vocalMode}):await saveScore(state,{format}));return list}),
      transcribe:method('parts device assetId path quantize threshold splitLead separateOnly gridTicks tuning frets stem',async opts=>{
        io();const r=await computeBand(w,m,p,plain(opts),{signal,check,step})
        return pick(r,'analysisId device cache tracks stems duration limitations'+(r.mode==='direct'?' mode stem parts':''))
      }),
      band:method('analysisId',async({analysisId})=>{charge(50000);const rec=bandRecord(w,m,analysisId);return bandData(w,p,rec,signal)}),
      add_band:method('analysisId tracks muteBacking',async({analysisId,tracks,muteBacking=false})=>{access(state);charge(50000);const rec=bandRecord(w,m,text(analysisId));const data=await bandData(w,p,rec,signal);return addBand(p,rec,data,tracks,muteBacking===true)}),
      commit:method('label',({label='音乐程序'})=>{access(state);assert(mode==='commit','需 mode=commit 和指定版本');claim={p,label:text(label)};return true})})
    handles.set(obj,state);return obj
  }
  const p=projectObject(structuredClone(original))
  const globals={p,studio:object({current:method('',()=>p)}),
    sounds:object({list:method('query kind limit',async opts=>{charge(10000);return listing(await sounds(),plain(opts))}),get:method('id preset',async({id,preset})=>{
      charge(40000);const inst=(await sounds()).instruments.find(x=>x.id===id);assert(inst?.available&&!inst.disabled,'音源不可用')
      const {keys}=await inspectSource(inst,preset,signal),allowed=new Set(keys),[lo,hi]=inst.range||[0,127]
      const playable=k=>k>=lo&&k<=hi&&(!keys||allowed.has(k))&&!inst.switches?.includes(k)
      const obj=object({...pick(inst,'id name engine range kinds switches license'),playable:method('key',({key})=>playable(int(key))),octaves:method('key',({key})=>Array.from({length:128},(_,i)=>i).filter(k=>playable(k)&&(k-int(key))%12===0).sort((x,y)=>Math.abs(x-key)-Math.abs(y-key)))})
      handles.set(obj,{id:inst.id,selectedPreset:preset});return obj
    })}),
    dsp:signalTools(method,charge),
    audio:object({samples:method('path start duration rate',opts=>{io();return samples(w,outputDir(),opts,signal)}),
      measure:method('path',async({path})=>{charge(50000);return analyze(await media(path,w.root),{signal})}),
      compare:method('a b duration offsetA offsetB',async({a,b,...opts})=>{
        io();const r=await compare(await media(a,w.root),await media(b,w.root),{...plain(opts),dir:outputDir(),signal});files.push(r.path)
        records.push({record:{action:'compare',id:m.id,revision:m.revision,title:original.title,format:'wav',range:[0,end(original)],created:Date.now(),...r},delivery:{scope:'compare',ready:false,duration:r.analysis.duration},stamp:hash(original)})
        return r
      })}),
    store:method('name data',({name,data})=>store(name,data)),load:method('name',({name})=>load(name)),
    random:method('',()=>{random=(Math.imul(1664525,random)+1013904223)>>>0;return random/4294967296})}
  check();const result=await executeMusic(code,globals,{signal,timeoutMs:3600000});check()
  if(mode==='commit')assert(claim,'未调用 p.commit()，未写入工程')
  if(claim){
    verifyProject(claim.p)
    for(const t of original.tracks){
      const next=claim.p.tracks.find(x=>x.id===t.id);assert(next,'不可移除原轨')
      if(t.locked)assert(same(t,next),'轨道已锁定，未写入')
      const byId=new Map(next.notes.map(n=>[n.id,n]))
      for(const n of t.notes)if(!same(n,byId.get(n.id))){assert(!n.locked,'锁定音符不能修改');assert(review.has(n.id)||!n.xs&&!n.legacyFields?.length&&!manualFields(n).length,'涉及手调，请核对并指定 reviewIds')}
    }
  }
  const returned=JSON.stringify(result??null).length>Math.max(500,w.settings().budget-1400)?storeResult():result
  function storeResult(){const ref='result-'+view.jobId;refs.set(ref,result);return {ref,path:refPath(ref),size:JSON.stringify(result).length}}
  const stamp=hash(claim?.p??original),staged=[]
  // Prepare potentially large artifacts before we publish any edit. The cache
  // is auxiliary; a failure to publish a reference cannot uncommit a revision.
  for(const [name,data] of refs){
    const file=refPath(name),temp=file+'.'+uid()+'.part';w.folder(join(file,'..'))
    fs.writeFileSync(temp,JSON.stringify({id:m.id,revision:m.revision+(claim?1:0),hash:hash(data),data}),{flag:'wx'});staged.push({name,file,temp})
  }
  check();if(claim){
    const saved=w.commit(sid,claim.p,claim.label,m,false,{agentScore:true,code})
    Object.assign(view,{written:true,revision:saved.revision,file:saved.file,rebind:saved.rebind})
  }
  const warnings=[]
  for(const {name,file,temp} of staged){
    try{fs.renameSync(temp,file)}catch(e){refs.delete(name);warnings.push(`引用 ${name} 未发布：${e.message}`)}
  }
  for(const item of records){
    const {record,delivery}=item
    if(item.stamp===stamp){record.revision=view.revision;delivery.revision=view.revision}
    else {record.trackNames=['程序试奏 · 非提交谱'];delivery.ready=false;delivery.scope='experiment'}
    try{w.update(sid,remember(w.state(sid),m,record,delivery))}catch(e){warnings.push('录音已输出，未登记历史：'+e.message)}
  }
  return Object.assign(view,{status:warnings.length?'partial':'done',warnings,label:claim?'已提交一次修订':'完成 · 未改谱',progress:1,result:returned??null,files,refs:[...refs.keys()]})
}

export async function musicRun(w,sid,a,{signal,guard}){
  const mode=a.mode??'read';assert(['read','draft','commit'].includes(mode),'mode 必须为 read / draft / commit')
  assert((a.path!=null)!==(a.code!=null),'code 与 path 只提供一个')
  const code=a.path!=null?readFile(w,a.path,/\.(?:py|music|voco)$/i,131072):text(a.code,131072)
  assert(Buffer.byteLength(code)<=131072,'程序超过 128 KiB')
  assert(a.reviewIds==null||Array.isArray(a.reviewIds)&&a.reviewIds.length<=100000&&a.reviewIds.every(x=>typeof x==='string'),'reviewIds 请传音符 ID 数组')
  if(a.timeoutMs!=null)assert(Number.isInteger(a.timeoutMs)&&a.timeoutMs>=0&&a.timeoutMs<=600000&&a.wait!==false,'等待上限 600000 毫秒')
  assert(!['queued','running','cancelling'].includes(w.jobs.get(sid)?.view.status),'当前会话已有任务')
  const m=mode==='commit'||a.id!=null||a.revision!=null?w.check(sid,a):w.check(sid,w.status(sid,{}).project??{})
  const original=w.load(m),controller=new AbortController(),stop=AbortSignal.any([controller.signal,AbortSignal.timeout(3600000),...(signal&&a.wait!==false&&a.timeoutMs==null?[signal]:[])])
  const view={action:'run',mode,id:m.id,revision:m.revision,title:m.title,written:false,jobId:uid(),status:'queued',progress:0}
  w.cancelPreview(sid);w.jobs.set(sid,{controller,view})
  w.enqueue(sid,async()=>{view.status='running';view.label='执行音乐程序';return program(w,sid,m,original,code,a,view,stop,guard)})
  if(a.wait===false)return {...view}
  return a.timeoutMs!=null?w.jobStatus(sid,{jobId:view.jobId,timeoutMs:a.timeoutMs,wait:true},guard,signal):w.queue
}
