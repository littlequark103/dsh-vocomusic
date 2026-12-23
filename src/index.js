import {Workspace} from './workspace.js'
import {bandSetup} from './band/host.js'
import {openResources} from './resources.js'
import {closeSfizz} from './sound/sfizz.js'
import {assert} from './score.js'
import {defaultWorkspace,defaults,settingsSchema,settingsRecord} from './library.js'
import {compact} from './delivery.js'
import {registerGuidance} from './knowledge/guidance.js'
import {sdkRunner} from './sdk/submit.js'
import {assetFields} from './assets.js'
import {expressionFields} from './expression.js'
import {surface,unpackArgs,describeAction} from './tool-args.js'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
export const inject=['connection','webServer','tools','agents','sessionController','workingDirectory','storageDomain','systemPrompt','subprocess','sandbox']
const types={string:{type:'string'},integer:{type:'integer'},number:{type:'number'},flag:{type:'boolean'},strings:{type:'array',items:{type:'string'}},range:{type:'array',minItems:2,maxItems:2,items:{type:'integer'},description:'[起,止)绝对tick，480/四分音符'},objects:{type:'array',maxItems:256,items:{type:'object',additionalProperties:true}}}
const group=(keys,type)=>Object.fromEntries(keys.split(' ').map(k=>[k,types[type]]))
const rev={id:types.string,revision:types.integer},read={track:types.string,range:types.range,...group('limit offset','integer')}
const queryList={type:'array',minItems:1,maxItems:12,items:{type:'string',minLength:1,maxLength:100}}
const make={instruments:queryList,queries:queryList,...group('sdk audit deep refresh analysis render wait stems','flag'),
  ...group('mode vocalMode format','string'),tracks:types.strings,...group('sampleRate bitDepth','integer'),master:types.number,exactSeconds:types.number,
  outputs:{type:'array',maxItems:10,items:{type:'string',enum:['wav','mp3','flac','eamusic','mid','lrc','txt','svip3','musicxml','json']},description:'produce/remix 自选文件。省略或 [] 只存工程；render:true 默认 WAV；stems:true 另写第一音频格式的分轨。'},
  adjustments:{...types.objects,description:'remix 例 [{track:"节奏左",gainDelta:-2,pan:-0.6},{track:"主奏",fx:{reverb:0.1}}]；每轨一项，也可修改 gain、mute、solo、automation、rig。'}}
const definitions=[
 ['music_project','workspaceCheck initialize repair prepare produce remix preflight start get list open create submit import importVocalScore bindVocal unbindVocal sync experiment read edit check finish snapshot versions diff restore',
  'prepare(instruments) 查音色与SDK；produce(code或path或已有工程,outputs) 制作，remix 只改混音。修改或导出已有工程须 id+revision。',
   {...rev,...read,...make,...group('title key label path singer','string'),scorePath:{type:'string',description:'仅用户明确要用同版单声部 SVIP3 替换整条人声谱时随 bindVocal 传入。'},offsetSeconds:{type:'number',description:'bindVocal(id,revision,track,path,singer,offsetSeconds) 将同谱 WAV 干声绑定到人声轨，正值延后、负值裁去开头；unbindVocal 解除。'},
   code:{type:'string',maxLength:131072,description:'submit/produce 用受限写谱 SDK，预置 Project、Phrase、Pattern、tick、midi，支持 def；无需导入或 save。例 s=Project("曲",bars=1)\ns.instrument("keys").note(0,1,60)。详见 guide submit。'},
   validateOnly:types.flag,...group('beats bars from to start','integer'),bpm:types.number,kinds:{...types.strings,description:'create 起始轨型。仅按 ops 建轨时传 []，第一项用 addTrack。'},append:types.flag,
   formats:{...types.strings,description:'finish 省略时用首页设置，支持 eamusic/mid/txt/lrc/svip3/musicxml/json'},
   ops:{...types.objects,description:'op=project/addTrack/track/write/replace/patch/transform/copy。addTrack 传 name,alias；乐器按 sources 选 kind,instrument 和 SF2 preset:{bank,program}；kind:vocal 选 voice:qixuan-2.7.0/beike-0.6.0 和 role:natural/bright/warm，或单独 singer:洛天依；kind:audio 建空音频轨。洛天依限制手改，AI 可按请求改谱，显式锁不改；返回 rebind 时提醒用户从 X Studio 重新导出并关联干声。importVocalScore(track,scorePath) 导入单声部谱。'},markers:types.objects,tempo:types.objects}],
 ['music_study','knowledgeSearch knowledgeRead voiceWish guide review history motif harmony sources audit phonemes analyze listen',
  '音源、按需审谱与音频。analyze 量测；listen 将指定片段送至已配置的本机音频模型（≤60秒）。history 查询本地旧作。',
  {...read,...group('id topic query source path comparePath focus','string'),kind:{type:'string',description:'适用轨道 keys/guitar/bass/drums/pad/bell/vocal，instrument 全部乐器。'},
   queries:{...queryList,description:'与 query 二选一，如 ["Synth Bass","Saw Wave","Square"]；每词单独分页。'},...group('maxFiles stepTicks notes bank program','integer'),...group('offsetA duration','number'),history:types.flag,refresh:types.flag,
   deep:types.flag,keys:{type:'array',minItems:1,maxItems:128,items:{type:'integer',minimum:0,maximum:127}}}],
 ['music_output','render export preset compare handoff job cancel',
     '音频和工程导出。exportCapabilities 查格式映射；exportSvip 导出并独立回读，非真实歌声。job(jobId,wait:true,timeoutMs) 等待终态，超时不取消。',
  {...rev,...group('format mode vocalMode path pathB backingPath jobId','string'),...group('sampleRate bitDepth','integer'),...group('duration offsetA offsetB','number'),range:types.range,tracks:types.strings,...group('stems wait','flag'),
   analysis:{...types.flag,description:'render 时一并分析分轨、分段、频带及重叠风险，无需落盘分轨。'},
   exactSeconds:{...types.number,description:'仅在要求严格秒数时设置；不裁音，超差报告。'},purpose:{type:'string',enum:['preview','refine','research'],description:'默认试听；明确要求精修或研究才选后两者。'}}]
]
// Keep the three historical names callable. Separate high-frequency workflows
// instead of relying on provider-specific root oneOf/strict transformations.
const [project,,output]=definitions
const select=(props,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,props[k]]))
const location=select(expressionFields,'track range rangeSeconds section phrase lyric occurrence noteId detail offset limit')
const timing={from:types.integer,contextBars:{type:'integer',minimum:0,maximum:16}}
project[1]+=' inspectAudio importAudio listAssets bindBacking addAudioTrack editAudio replaceAudio relinkAssets'
project[2]+=' importAudio(path,role) 复制工作区录音，默认静音参考；bindBacking 管理伴奏。'
project[3]={...assetFields,...project[3],...timing,summaryOnly:types.flag,backingPath:types.string}
output[1]+=' exportSvip verifyExport renderChanges exportCapabilities'
const reviewHints={type:'boolean',description:'按需返回启发式建议，默认关闭'}
const device={type:'string',enum:['auto','cpu','cuda']}
Object.assign(project[3],{branchId:types.string,branchRevision:types.integer,previewOnly:types.flag,reviewHints})
project[1]+=' branch compareBranches mergeBranch'
project[3].ops.description+=' 换乐器可单独用 op=assignSource，track 传 ID，source:{kind,instrument,preset?}，preview:true 只查兼容性；见 guide studio。'
Object.assign(output[3],{reviewHints,singer:types.string,portable:{type:'boolean',description:'SVIP3 附伴奏副本和重关联说明'},timeoutMs:{type:'integer',minimum:0,maximum:600000},until:{type:'string',enum:['completed']},notify:{type:'boolean',description:'job 查询时订阅一次终态，写入下一步上下文，不主动唤醒'}})
Object.assign(output[3],timing,{allowGuide:{type:'boolean',description:'handoff 默认排除导音。仅明确要求导音交接时同时传 true 和对应 path。'}})
definitions.push(
  ['music_knowledge','capabilities guide knowledgeSearch knowledgeRead parameters',
    'parameters(query=操作名) 查参数；guide(topic) 如 studio、cover、sdk；capabilities 查环境。knowledgeSearch 用 query，knowledgeRead 用 id。',
    {...group('intent singer topic id query','string'),...group('limit offset','integer'),refresh:types.flag,device}],
  ['music_compose','locate read create edit submit sync',
    '歌词定位 locate(track,lyric,occurrence)，分层 read(detail:summary/phrases/notes/curves)，句/出现次数从1起。修改带id、revision。create/edit 用ops，submit用SDK代码，sync用path。',
    {...location,...select(project[3],'id revision title bpm beats bars key kinds tempo markers ops label code path validateOnly')}],
  ['music_analyze','prepareCover probeModel separate transcribeMelody alignLyrics analysisSummary applyAnalysis visualize bandEnvironment transcribeBand bandSummary applyBand',
    'prepareCover 翻唱；transcribeBand(id,revision) 传 options.stem 直接转谱，省略走可选六轨分离。bandSummary 查看，applyBand 追加。异步用 music_output job，guide band。',
    {...rev,...group('op path title singer lyricsPath vocalPath backingPath modelPath assetId analysisId name','string'),lyrics:{type:'string',maxLength:65536},
      stem:{type:'string',enum:['guitar','piano','bass','vocals','drums','other'],description:'guitar/piano/bass/vocals/drums/other。单音频直接转谱，不分离；other 仅混合参考。用 path 或 assetId，省略用原伴奏；设备 auto/cpu，不传 parts、separateOnly。'},
      parts:types.strings,tracks:types.strings,quantize:types.number,threshold:types.number,...group('splitLead separateOnly muteBacking','flag'),
      gridTicks:types.integer,frets:types.integer,tuning:{type:'array',maxItems:16,items:{type:'integer',minimum:0,maximum:127}},
      allowMixed:{type:'boolean',description:'明确选择混合信号粗测，无人声分离。'},wait:types.flag,deep:types.flag,refresh:types.flag,workers:{type:'integer',minimum:1,maximum:6},device,bpm:types.number,
      pitchPolicy:{type:'string',enum:['measured','legacy','none']},autoCorrect:{type:'boolean',description:'可选旧版旋律纠偏，默认关闭'},reviewHints,reuseCache:types.flag,candidateOnly:types.flag,
      detail:{type:'string',enum:['notes','phrases','chords','beatTimes','breaths','frames','corrections','pitchCandidates','performance','syllables','repeats','sections','tempoCandidates','beatCandidates','downbeatCandidates','keyCandidates','octaveReview']},...group('offset limit from','integer'),track:types.string,rangeSeconds:location.rangeSeconds,
      view:{type:'string',enum:['vocal-pitch','spectrogram','lyrics-beats','notes','arrangement','compare','phrase-review','word-review']},overlays:types.strings}],
  ['music_vocal','diagnose pronunciationReview ornament express adaptSinger phonemes bindVocal unbindVocal importVocalScore perform layers setLayer compareLayer',
    '读音与演唱。perform 叠加可逆表现层，setLayer 改层；ornament/express 直接改谱。previewOnly:true 预览，写入须 id+revision。',
    {...rev,...expressionFields,...select(project[3],'path scorePath singer offsetSeconds label')}],
  ['music_run','run',
    'run(code 或 path)：在已有工程一次执行受限 Python 风格程序，p.track、测量、改谱、多次试奏和转谱。mode=read/draft/commit，commit 必传 id+revision 并调用 p.commit()。guide runtime。',
    {...rev,mode:{type:'string',enum:['read','draft','commit']},code:{type:'string',maxLength:131072},path:types.string,wait:types.flag,timeoutMs:types.integer,reviewIds:types.strings,seed:types.integer}],
  ['music_inspect','inspectPhrase audition compareMelody measureScore',
    '按歌词、音符或区间观察。inspectPhrase 合看谱面与分析；audition 提取本地片段和实测；compareMelody 比较乐句；measureScore 统计音高曲线、力度、时值。',
    {...rev,...location,contextBars:{type:'integer',minimum:0,maximum:8},analysisId:types.string,tracks:types.strings,visualize:types.flag,audition:types.flag,
      rangeB:types.range,occurrenceB:types.integer,phraseB:types.integer,bands:{type:'array',maxItems:24,items:{type:'number'}},detail:{type:'string',enum:['summary','notes','curves','frames']}}]
)
// Legacy calls still resolve in execute(), but only one owner advertises an action.
const owners=new Map(definitions.flatMap(([name,actions])=>actions.split(' ').map(action=>[action,name])))
const visibleDefs=definitions.map(([name,actions,...rest])=>[name,actions.split(' ').filter(a=>owners.get(a)===name).join(' '),...rest])
function codeOf(error){
  const message=String(error.message||error)
  const explicit=/^([A-Z_]+):/.exec(message)?.[1]
  if(error.code==='ENOENT'||/素材不存在|未找到素材/.test(message))return 'ASSET_NOT_FOUND'
  if(error.code==='UNSUPPORTED_FORMAT'||/格式不支持|不支持该格式|无效输出格式/.test(message))return 'UNSUPPORTED_FORMAT'
  if(/未设置本机音频模型|模型不可用/.test(message))return 'MODEL_UNAVAILABLE'
  if(/版本冲突/.test(message))return 'REVISION_CONFLICT'
  return explicit||error.code||'INVALID_ARGUMENT'
}
export function toolsFor(run,settings=defaults){
  return visibleDefs.map(([name,actions,description,properties],i)=>({
    name,description,parameters:{type:'object',properties:{action:{type:'string',enum:actions.split(' ')},...surface(name,properties).properties},required:['action'],additionalProperties:surface(name,properties).additionalProperties},
    output:{schema:{type:'string'},render:(_,v)=>[{type:'text',text:v}]},
    async execute(a,e){
      try{
        e.signal?.throwIfAborted();assert(definitions[i][1].split(' ').includes(a.action),'未知操作')
        const args=unpackArgs(structuredClone(a),properties)
        const result=a.action==='parameters'?describeAction(visibleDefs,args.query):await run(e.agent,args,false,e.signal)
        return compact(result,settings(e.agent).budget,args)
      }catch(error){
        if(e.signal?.aborted)throw error
        const code=codeOf(error)
        if(String(error.message).startsWith(code+':'))throw error
        throw Object.assign(new Error(`${code}: ${error.message||error}`,{cause:error}),{code})
      }
    }
  }))
}
const activeSchema={parse(v){assert(v===true,'无效启用状态');return v},safeParse(v){return v===true?{success:true,data:true}:{success:false,error:Error('无效启用状态')}}}
export async function apply(ctx){
  const db=await ctx.storageDomain.open({name:'eacmusic',version:1,tables:{active:{valueSchema:activeSchema}}}),active=db.table('active')
  const prefs=await ctx.storageDomain.open({name:'eacmusiclibrary',version:1,tables:{preferences:{valueSchema:settingsSchema}}})
  const instances=new Map(),epochs=new Map();let live=true,updating=false
  const resources=await openResources(ctx,()=>{for(const w of instances.values())w.library.cache=undefined}).catch(async e=>{await Promise.all([db.close(),prefs.close()]);throw e})
  const saved=prefs.table('preferences'),homeRoot=defaultWorkspace(ctx)
  const workspaceRoot=agent=>agent?ctx.workingDirectory.get(agent.session):homeRoot
  const keyFor=agent=>{const root=resolve(workspaceRoot(agent));return createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex')}
  const settings=agent=>saved.get(keyFor(agent))||defaults()
  const archived=sid=>ctx.get?.('workspaceRegistry')?.archivedSessionIds?.includes(sid)===true
  const ordinary=agent=>agent?.session?.header?.origin!=='subagent'
  function enabled(agent){return !!(live&&agent&&ordinary(agent)&&ctx.agents.get(agent.id)===agent&&active.get(agent.id)===true&&!ctx.workingDirectory.host(agent.session)&&!archived(agent.id))}
  // Picking an already enabled project is an explicit owner operation. Enumerating
  // the choices must never open the other conversations or load their histories.
  async function bind(sid,signal){
    const epoch=epochs.get(sid)
    function verify(){
      signal.throwIfAborted()
      assert(live&&active.get(sid)===true&&epochs.get(sid)===epoch&&!archived(sid),'音乐会话已关闭或归档，请重新选择')
    }
    verify()
    let agent=ctx.agents.get(sid)
    if(!agent){
      const snapshot=await ctx.sessionController.projections({sessionId:sid},signal)
      verify()
      assert(snapshot?.kind==='sequenced'&&snapshot.values?.workingDirectoryHost===null&&typeof snapshot.values.workingDirectory==='string','无法确认本地工作区，请先在对话中打开该会话')
      const found=await ctx.sessionController.resolveAgent(sid)
      verify();if(found.error)throw found.error
      agent=found.agent
    }
    assert(agent?.id===sid&&enabled(agent),'目标对话未启用或不可用')
    return {id:sid,enabled:true,workspace:space(agent).root}
  }
  function space(agent){
    if(agent)assert(!ctx.workingDirectory.host(agent.session),'音乐仅支持本地工作区')
    const root=workspaceRoot(agent),key=keyFor(agent)
    assert(typeof root==='string'&&root.trim(),'请先关联工作区')
    if(!instances.has(key))instances.set(key,new Workspace(root,()=>saved.get(key)||defaults(),sdkRunner(ctx),()=>ctx.get?.('desktopFiles')))
    return instances.get(key)
  }
  async function run(agent,a,ui,signal){
    const sid=agent?.id;assert(sid&&enabled(agent),'本对话未启用音乐制作')
    const epoch=epochs.get(sid),w=space(agent)
    const guard=()=>{if(a.action==='submit')signal?.throwIfAborted();assert(enabled(agent)&&epochs.get(sid)===epoch&&space(agent)===w,'当前音乐会话已关闭或工作区已变更')}
    if(a.action==='voiceWish'){
      const r=await resources.handle(w.root,{action:'voiceWish',query:a.query},signal,guard)
      const {name,status,detail}=r.wishes[0];return {name,status,detail,saved:true,localOnly:true}
    }
    const result=await w.run(sid,a,{guard,ui,signal})
    if(!ui&&a.action==='job'&&a.notify!==undefined){
      const entry=w.jobs.get(sid)
      if(entry?.done&&entry.view.jobId===result.jobId&&['queued','running','cancelling'].includes(result.status)){
        if(a.notify&&!entry.subscribed){
          entry.subscribed=true
          entry.done.then(()=>{
            guard()
            if(entry.notify&&w.jobs.get(sid)===entry)agent.inject({source:{kind:'dsh-vocomusic'},content:[{type:'text',text:`VocoMusic job ${entry.view.jobId}: ${entry.view.status}`}]})
          }).catch(()=>{/* A closed session cannot receive completion events. */})
        }
        result.notify=entry.notify=a.notify
      }
    }
    return result
  }
  // Home never edits a score. Directory navigation is an explicit owner action.
  // Even a selected session must explicitly opt in before any project mutation.
  async function home(agent,a,signal){
    const w=space(agent),key=keyFor(agent),info=()=>{
      const base={workspace:w.root,settings:w.settings(),enabled:enabled(agent)}
      try{return {...base,projects:w.list()}}
      catch(e){return {...base,projects:[],indexError:'工程索引无法读取，未修改记录。请打开资源管理检查。'+String(e.message||e).slice(0,200)}}
    }
    switch(a?.action){
      case 'get':return info()
      case 'bandEnvironment':{
        assert(a.workspace===w.root&&space(agent)===w,'工作区已切换，请刷新')
        return bandSetup(a,signal)
      }
      case 'resources':case 'initialize':case 'repair':case 'repairShared':case 'saveResources':case 'addBank':case 'removeBank':case 'voiceWish':case 'resourcesOpen':{
        const guard=()=>assert(live&&a.workspace===w.root&&space(agent)===w,'工作区已切换，请刷新后再试')
        return resources.handle(w.root,a,signal,guard)
      }
      case 'environment':case 'openInstallDirectory':{
        assert(a.workspace===w.root,'工作区已切换，请刷新后重新检测')
        const env=await import('./environment.js')
        signal.throwIfAborted();assert(space(agent)===w,'工作区已切换，请刷新')
        if(a.action==='openInstallDirectory')return env.openInstallDirectory(ctx.get?.('desktopFiles'),signal)
        const report=await env.environmentReport(w,ctx,{sid:enabled(agent)?agent.id:undefined,deep:a.deep===true,signal})
        assert(space(agent)===w&&w.settings().revision===report.revision,'工作区或设置已变化，请刷新后重新检测')
        return report
      }
      case 'openDirectory':
        assert(a.workspace===w.root,'工作区已切换，请刷新首页再打开目录')
        return w.openDirectory(a.target,signal)
      case 'legacy':return w.library.legacy(a)
      case 'sources':return w.library.catalog(a.refresh===true)
      case 'audit':return w.audit(a,signal)
      case 'audition':return w.library.sample(a,signal)
      case 'settings':{
        assert(a.workspace===w.root,'当前工作区已变更，请重新读取首页后再保存')
        assert(!updating&&a.settings?.revision===w.settings().revision,'设置已更新，请重新加载首页')
        const next=settingsRecord(a.settings,true);next.revision++
        updating=true
        try{await saved.put(key,next);return info()}finally{updating=false}
      }
      default: throw Error('首页仅提供设置、音源库和插件谱库浏览')
    }
  }
  const defs=toolsFor(run,settings),visible=scope=>scope===undefined||enabled(scope)
  ctx.tools.include({get:(name,scope)=>visible(scope)?defs.find(d=>d.name===name):undefined,getAll:scope=>visible(scope)?defs:[]})
  registerGuidance(ctx,enabled,settings)
  ctx.connection.rpc.handle('/eac-music',async(endpoint,p,signal,peer)=>{
    try{
      assert(live&&['run','home'].includes(endpoint)&&peer.principal.kind==='owner','没有访问权限');signal.throwIfAborted();peer.signal.throwIfAborted()
      const sid=p?.sessionId,a=p?.data
      assert((endpoint==='home'&&sid==null)||typeof sid==='string'&&sid,'请选择会话')
      if(endpoint==='home'&&a?.action==='targets'){
        const ids=Array.from(active.keys()).filter(id=>active.get(id)===true&&!archived(id))
        return {ok:true,value:{ids}}
      }
      if(endpoint==='run'&&a?.action==='bind')return {ok:true,value:await bind(sid,AbortSignal.any([signal,peer.signal]))}
      const agent=sid?ctx.agents.get(sid):null
      if(!agent&&endpoint==='run'&&a?.action==='status'&&active.get(sid)!==true)return {ok:true,value:{enabled:false}}
      if(sid!=null)assert(agent&&agent.id===sid,'当前会话尚未打开，请重新读取')
      if(endpoint==='home')return {ok:true,value:await home(agent,a,AbortSignal.any([signal,peer.signal]))}
      if(a.action==='toggle'){
        assert(typeof a.enabled==='boolean','状态无效')
        if(a.enabled){assert(!archived(sid)&&ordinary(agent),'会话已归档或属于子代理');space(agent);await active.put(sid,true)}else{
          await active.delete(sid);epochs.set(sid,(epochs.get(sid)||0)+1);for(const w of instances.values()){w.cancel(sid);w.cancelPreview(sid)}
        }
        return {ok:true,value:{enabled:enabled(agent)}}
      }
      if(a.action==='status'&&!enabled(agent))return {ok:true,value:{enabled:false}}
      return {ok:true,value:await run(agent,a,true,AbortSignal.any([signal,peer.signal]))}
    }catch(e){return {ok:false,error:{code:codeOf(e),message:String(e.message||e),details:{}}}}
  })
  ctx.effect(()=>async()=>{live=false;for(const w of instances.values()){for(const id of w.jobs.keys())w.cancel(id);for(const id of w.previewJobs.keys())w.cancelPreview(id)}closeSfizz();await Promise.all([db.close(),prefs.close(),resources.close()])})
}
