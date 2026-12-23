// Host-only index. Scanning means reading directories and declarative maps, never loading a VST.
import {lstat,opendir,readFile,realpath} from 'node:fs/promises'
import {basename,dirname,extname,isAbsolute,join,parse,relative,resolve,sep} from 'node:path'
import {createHash} from 'node:crypto'
import {discover} from '../render/instruments.js'
import {inspectSfizz,sfizzAvailable,salamanderAliases} from './sfizz.js'
import {musicSeries} from './families.js'
import {dataPath} from '../data-paths.js'
import {localInstall,shared} from '../local-install.js'

const windows=process.platform==='win32'
const piano='C:/Program Files/Modartt/Pianoteq 9/Pianoteq 9.exe'
const vst='C:/Program Files/Common Files/VST3'
const fixed=windows?[vst]:[]
const scSingleGuitars=[25,27,28,29,30] // local bank 0; 24/26/31 use two zones, not one
const melodic=['keys','guitar','bass','bell','pad']
const formats=new Set(['sf2','sfz','sf3','vst3','clap','nki','nkm','nksn','nicnt','nksf','nkr','nkx','dls','gig','exs','vstpreset'])
const canonical=p=>windows?resolve(p).toLowerCase():resolve(p)
const same=(a,b)=>canonical(a)===canonical(b)
const under=(root,p)=>{const r=relative(root,p);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep)}
const known=(root,p)=>windows&&under(resolve(root),p)
const idOf=(fmt,p)=>fmt+'-'+createHash('sha256').update(canonical(p)).digest('hex').slice(0,16)
function locations(samples,file){
  const dir=(name,old)=>old&&under(old,file)?old:join(samples,name)
  const studio=dir('音源',localInstall.studio),drum=join(dir('instruments',localInstall.instruments),'drum')
  return {studio,drum,soundfonts:dir('soundfonts',localInstall.soundfonts),aria:dir('ARIAConverted',localInstall.aria),
    nowKnown:(p,name)=>known(join(studio,'现代音源试验',name),p)}
}
const limit=(value,max)=>Number.isSafeInteger(value)&&value>0?Math.min(value,max):max
const plain=s=>s.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,190)
function nativeRoot(p){
  return typeof p==='string'&&p.length<2048&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
    !/(^|[\\/])\.\.([\\/]|$)|[\x00-\x1f]/.test(p)&&(!windows||(/^[a-z]:[\\/]/i.test(p)&&!p.slice(2).includes(':')))
}
// Reject links at the chosen root, including links hidden in any of its ancestors.
async function directory(p){
  if(!nativeRoot(p))throw Error('须为本机绝对目录')
  const dir=resolve(p),vol=parse(dir).root
  if(same(dir,vol))throw Error('不能扫描整个磁盘')
  let cur=vol
  for(const name of dir.slice(vol.length).split(sep)){
    cur=join(cur,name);const stat=await lstat(cur)
    if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('不能使用链接或非目录')
  }
  if(!same(await realpath(dir),dir))throw Error('已重定向的目录')
  return dir
}
function instrumentsOf(base){
  const presets=[['pianoteq','NY Steinway D Mix'],['pianoteq-b','Steinway B Close Mic'],['pianoteq-w2','W2 BritRock Dyna']]
  const list=[]
  for(const row of base.instruments){
    if(row.id==='pianoteq'){
      for(const [id,preset] of presets)list.push({...row,id,preset,engine:'pianoteq',format:'exe',name:`Pianoteq 9 · ${preset}`,path:windows?resolve(piano):undefined,
        category:id==='pianoteq-w2'?'电钢琴':'钢琴',articulations:['力度触键','和弦','琶音'],license:'Modartt · 本机授权',testedRange:id==='pianoteq'?row.range:undefined,
        notice:id==='pianoteq'?'D Mix 已试 88 键；当前仅探测安装。':'此预设有本机试奏记录，未逐键验证；导出前复核授权与音域。'})
    }else if(['agml','abpl'].includes(row.id)){
      const bass=row.id==='abpl',bundle=row.id.toUpperCase()+'.vst3'
      list.push({...row,format:'vst3',engine:'ample',category:bass?'电贝斯':'钢弦木吉他',testedRange:row.range,path:windows?resolve(vst,bundle,'Contents/x86_64-win',bundle):undefined,
        articulations:bass?['单音','八度跳进','连续低音']:['普通拨弦','分解和弦','错位模拟扫弦'],license:'Ample Sound · 本机授权',
        notice:bass?'ABPL 传实响 MIDI 28–64；本机宿主已加 12，不重复移调。特殊奏法另测。':'传实响 MIDI 40–76；只验证普通按键，自动扫弦与滑音未核实。'})
    }else list.push({...row,format:'builtin',engine:'builtin',category:'合成',notice:'内置试奏合成器；歌声轨默认示范旋律，不唱字。'})
  }
  return list
}
const labels=[[/1st-violin/i,'第一小提琴'],[/2nd-violin/i,'第二小提琴'],[/viola/i,'中提琴'],[/cello/i,'大提琴'],[/contrabass|double-bass/i,'低音提琴'],[/string/i,'弦乐'],[/trombone/i,'长号'],[/trumpet/i,'小号'],[/horn/i,'圆号'],[/tuba/i,'大号'],[/piccolo/i,'短笛'],[/flute/i,'长笛'],[/clarinet/i,'单簧管'],[/oboe/i,'双簧管'],[/bassoon/i,'大管'],[/harp/i,'竖琴'],[/choir/i,'合唱']]
const arts=[[/staccato/i,'断奏'],[/hammer-on/i,'击弦'],[/twang/i,'拨弦'],[/pizzicato|pluck/i,'拨奏'],[/sustain/i,'长音'],[/tremolo/i,'颤音'],[/accent/i,'重音'],[/vibrato/i,'揉音']]
// Only the known 民乐三件 maps have these substitutions and group layouts.
export function folkMapping(stem){
  const match=/^(suona-oboe|xiao|guzheng)(?:_(sustain|vibrato|staccato|pluck)(_balanced)?_solo|_one(?:_solo)?)?$/.exec(stem.toLowerCase())
  if(!match)return
  const [,base,art,balanced]=match
  const zither=base==='guzheng',label=zither?'古筝':base==='xiao'?'箫':'唢呐'
  const proxy=zither?'':base==='xiao'?'竖笛代':'双簧管代'
  const articulation=({sustain:'长音',vibrato:'颤音',staccato:'断奏',pluck:'拨弦'})[art]
  const empty=/_one/i.test(stem),variant=empty?'空映射':art?(balanced?'均衡独奏':'独奏')+articulation:'原始叠层'
  const notice=(proxy?`${proxy}，非${label}实录。`:'')+(empty?'此版无采样分区。':art?
    `${variant}，独立单奏映射；与原始叠层版不同。`:
    (zither?'原始映射部分键多 RR 同时叠响，非轮替。':'原始映射长音、颤音、断奏分组叠响，非自动切换。')+'另有独立 *_solo 版。')
  return {name:[label+'音色',proxy,variant,stem].filter(Boolean).join(' · '),category:'民乐',kinds:zither?['keys','guitar']:['keys','pad'],
    articulations:art?[articulation]:[],notice,variant}
}
function describe(file,format,root,{studio,drum,nowKnown,aria,soundfonts},alias){
  const stem=plain(basename(file,extname(file))),path=file
  const item={id:alias||idOf(format,file),name:stem,format,engine:format,path,root,available:false,kinds:[],license:'未核实，请查音源原始条款'}
  if(!['sfz','sf2'].includes(format))return {...item,engine:'discovery',notice:format.startsWith('n')?'仅识别文件；未接入授权 Kontakt 播放器，无法直接试奏。':'仅发现文件，未加载或执行，不代表可用于渲染。'}
  let kinds=melodic,category='采样',license=item.license,prefix='',notice='',tested,articulations=arts.filter(([re])=>re.test(stem)).map(([,name])=>name)
  if(windows&&same(file,join(drum,'ALL.sfz'))){
    item.id='salamander';item.engine='salamander';kinds=['drums'];category='鼓组';item.name='Salamander Drumkit · Alexander Holm'
    item.searchTerms=['摇滚鼓组','架子鼓']
    license='Alexander Holm · The Salamander Drumkit · CC BY-SA 3.0 https://creativecommons.org/licenses/by-sa/3.0/'
    item.keyAliases=salamanderAliases();notice='按宿主支持的 GM 鼓键编写；keyAliases 同组共用同一通鼓。';articulations=['底鼓','军鼓','踩镲','通鼓','镲片']
  }else if(format==='sfz'&&known(join(studio,'合成器'),file)&&/^gfunk-(bass|lead)(_|$)/i.test(stem)){
    const bass=/^gfunk-bass/i.test(stem),solo=/_solo$/i.test(stem)
    category=bass?'合成贝斯':'合成主音';kinds=bass?['bass']:['keys']
    prefix='G-Funk · '+category;item.searchTerms=[bass?'Synth Bass':'Synth Lead']
    item.variant=solo?'独奏'+(/_sustain_solo|_lead_solo/i.test(stem)?'长音':/_vibrato_solo/i.test(stem)?'颤音':''):'原始叠层'
    notice=solo?'独立奏法，避免多种奏法同时叠响。':'多组原始奏法叠响，建议优先选择 _solo 映射。'
    license='像素小宝 · sparklecatta-lang / XSXB-Band-Samples · CC0 1.0'
  }else if(format==='sfz'&&/^meta-(piano|steel-guitar)$/i.test(stem)&&known(join(root,'instruments/meta-src/systems/instruments'),file)){
    const piano=stem.toLowerCase()==='meta-piano'
    category=piano?'钢琴':'钢弦木吉他';prefix='Meta · '+category;kinds=piano?['keys']:['guitar'];license='Meta Creative Audio · CC0 1.0'
  }else if(nowKnown(file,'三件新采样/Karoryfer')){
    prefix='Karoryfer · 电吉他';kinds=['guitar'];category='电吉他';license='Karoryfer Black And Green Guitars 1.000 · CC0'
    if(/^(0[4-8])-/.test(stem))tested=[40,86]
    if(/^0[4578]-/.test(stem))item.searchTerms=['节奏吉他','节奏电吉他','清音电吉他','干声',...(/_twang$/i.test(stem)?['主音吉他','主奏吉他','普通拨弦']:[])]
    notice='Green / Black 电吉他干声，不含音箱与过载；控制器标签不代表宿主支持。'
  }else if(nowKnown(file,'三件新采样/Button')){
    prefix='FreePats · 按钮手风琴';category='手风琴';kinds=['keys'];tested=[47,79];license='Button Accordion HN · Jeff Stauffer / michael02022 · CC0'
  }else if(nowKnown(file,'三件新采样')&&stem==='Hohner_实响校准'){
    prefix='Hohner Melodica · 口风琴';category='口风琴';kinds=['keys'];tested=[60,84]
    license='Hohner Melodica by fese https://freesound.org/people/fese/packs/1425/ · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ · 裁切起音、校音、映射与加包络，发布需署名'
    notice='使用校准映射；原 b3/b4 样本为降 B。'
  }else if(nowKnown(file,'Virtual-Playing-Orchestra3')){
    const folder=basename(dirname(file));category=({Strings:'弦乐',Woodwinds:'木管',Brass:'铜管',Percussion:'打击乐',Choir:'合唱'})[folder]||'管弦乐'
    if(/^all-strings-SEC-/i.test(stem))item.searchTerms=['弦乐组']
    prefix='VPO · '+(labels.find(([re])=>re.test(stem))?.[1]||category)
    license='Virtual Playing Orchestra · 创作与再分发条款分开，详见 Documentation/license.htm'
    kinds=folder==='Percussion'?['drums','bell','keys']:['pad','keys'];notice='分奏法映射；不默认支持键位切换和动态交叉淡化。'
  }else if(known(join(studio,'戏曲音源整理/JingPerc'),file)){
    prefix='京剧锣鼓';category='戏曲打击乐';kinds=['drums'];notice='JingPerc 合奏 36–47：板鼓、小锣、铙钹、大锣；分件采用各自键位。'
    const part=({daluo:'大锣',xiaoluo:'小锣',bangu:'板鼓',naobo:'铙钹'})[stem.toLowerCase()]
    if(typeof part==='string'){prefix+=' · '+part;item.searchTerms=['JingPerc'];notice=`JingPerc ${part}分件，按键选择不同采样，不是合奏版或 GM 键位。`}
    if(stem==='JingPerc')item.keys=Array.from({length:12},(_,i)=>36+i)
    license='QMUL-BeijingOperaPercussion · ajaysm，演奏 Ying Wan，录音 Mi Tian https://freesound.org/people/ajaysm/packs/14056/ · CC BY 3.0 https://creativecommons.org/licenses/by/3.0/ · 裁切、滤波、淡化、增益、转换及映射，发布需署名'
  }else if(known(join(studio,'戏曲音源整理/Sheng'),file)){
    prefix='笙';category='民乐';kinds=['keys','pad'];tested=[57,90];notice='C0244 本地试制版；使用前核实授权。'
  }else if(format==='sfz'&&windows&&same(dirname(file),join(studio,'民乐三件'))){
    const folk=folkMapping(stem);if(folk)return {...item,...folk}
    category='民乐'
  }else if(known(drum,file)&&format==='sf2'&&/MuldjordKit/i.test(stem)){
    category='鼓组';kinds=['drums'];license='Lars Muldjord · MuldjordKit / FreePats stereo version · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/'
    item.keys=Array.from({length:19},(_,i)=>48+i);item.range=[48,66]
    notice='非 GM：48/49 底鼓、50/51 军鼓、52/53 闭开镲、54–57 叮叮镲、58/59 碎音镲、60 中国镲、61–64 通鼓、65/66 余音。'
  }else if(musicSeries(item)==='Roland SC-88'){
    category='复古';prefix=format==='sf2'?'SoundFont':'SC-88';notice='复古音色；音源来源和授权待核。'
    const program=Number(/^([0-9]{3})_/.exec(stem)?.[1])
    kinds=format==='sf2'?[...melodic,'drums']:/^128$/.test(basename(dirname(file)))?['drums']:
      program>=24&&program<=31?['guitar']:program>=32&&program<=39?['bass']:program>=8&&program<=15?['bell','keys']:['keys','pad']
    if(windows&&same(file,join(soundfonts,'Roland_SC-88.sf2')))item.singleSampleGuitars=scSingleGuitars
    if(format==='sfz'&&known(join(aria,'sf2/Roland_SC-88_sf2/000'),file)&&scSingleGuitars.includes(program))
      notice+=' 此吉他为单采样跨键移调，极端音区音色会变。'
  }else if(/drum|jingperc|percussion/i.test(stem)) {category='鼓组';kinds=['drums']}
  else if(/guitar|mdmag/i.test(stem)){category='吉他';kinds=['guitar']}
  else if(/musicbox|music.box|glockenspiel/i.test(stem)){category='八音盒 / 钟琴';kinds=['bell','keys']}
  else if(format==='sf2')kinds=[...melodic,'drums']
  return {...item,name:prefix?prefix+' · '+stem:item.name,category,kinds,license,articulations,notice,...(tested?{testedRange:tested}:{})}
}
// Restrict the interpretation to the known local single-group VPO mapping.
// A declaration is not evidence that a particular engine implements it.
export function vpoGlockTraits(text){
  const clean=text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,'')
  if(clean.includes('#')||!/^\s*<group>/i.test(clean)||(clean.match(/<group>/ig)||[]).length!==1)return
  const group=clean.split(/<region>/i)[0]
  const number=key=>{
    const values=[...clean.matchAll(new RegExp(`\\b${key}\\s*=\\s*([^\\s]+)`,'ig'))]
    if(values.length!==1||values[0].index>=group.length)return
    const n=Number(values[0][1]);if(Number.isFinite(n)&&n>=0)return n
  }
  const pitchRandomCents=number('pitch_random'),releaseSeconds=number('ampeg_release')
  if(pitchRandomCents==null&&releaseSeconds==null)return
  const controls=[pitchRandomCents!=null&&`pitch_random=${pitchRandomCents} ct`,releaseSeconds!=null&&`ampeg_release=${releaseSeconds} s`].filter(Boolean).join('，')
  return {source:'VPO 3/Percussion/glockenspiel.sfz · <group>',pitchRandomCents,releaseSeconds,
    summary:`SFZ 声明 ${controls}（非实测）。钟琴可能含非谐和分音和余响，单次频谱峰不足以判定整轨失准。`}
}
function hiddenComponent(file,{nowKnown,drum}){
  return nowKnown(file,'三件新采样/Karoryfer/Programs/modules')||
    (windows&&same(dirname(file),drum)&&/^(crashesFX|hihat|hitom|kick|lotom|ride|snare)\.sfz$/i.test(basename(file)))||
    (windows&&['AGML.vst3','ABPL.vst3'].some(v=>same(file,join(vst,v))))
}
async function probe(item,readers){
  if(item.engine==='discovery')return
  let result
  try{
    if(item.format==='sfz'&&readers.sfizz){
      item.engine='sfizz'
      if(readers.error)throw Error(readers.error)
      result=await inspectSfizz(item)
      item.switches=result.switches;item.sampleCount=result.sampleCount
      if(item.switches.length)item.articulations=[...item.articulations||[],`KS ${item.switches.join('/')}`]
      if(item.id==='salamander')item.range=[35,59]
    }else if(item.format==='sfz'){
      const {probeSFZ}=await (readers.sfz??=import('./sfz.js'))
      result=await probeSFZ(item.path,item.root)
    }else{
      const {probeSF2}=await (readers.sf2??=import('./sf2.js'))
      result=await probeSF2(item.path)
    }
    item.available=result.available===true
    if(result.mappedRange||result.range)item.mappedRange=result.mappedRange??result.range
    if(result.range)item.range=result.range
    if(result.keys)item.keys=result.keys
    if(result.fingerprint)item.fingerprint=result.fingerprint
    if(item.format==='sf2'&&Array.isArray(result.presets)){
      item.presets=result.presets;item.keyRanges=result.keyRanges
      if(item.presets.length===1&&item.keyRanges?.[0])item.mappedRange=item.range=item.keyRanges[0]
    }
    item.notice=[result.notice,item.notice].filter(Boolean).join(' ')
    if(item.testedRange&&item.available){
      const [lo,hi]=item.range||[0,127];item.range=[Math.max(lo,item.testedRange[0]),Math.min(hi,item.testedRange[1])]
      if(item.range[1]<item.range[0]){item.available=false;item.notice='映射音域与实测音域不符，请重验。'}
    }
  }catch(e){item.available=false;item.notice=['无法探测：'+plain(String(e.message||e)),item.notice].filter(Boolean).join(' ')}
}

/** Bounded breadth-first inventory. Roots are additive, never inferred from a score. */
export async function catalog(workspace,settings={}){
  const base=await discover(workspace),instruments=instrumentsOf(base),roots=[],issues=[],queue=[],seen=new Set(),readers={}
  const arrays=k=>Array.isArray(settings[k])?settings[k]:[]
  const disabled=new Set(arrays('disabled')),favorites=new Set(arrays('favorites'))
  const maxDepth=limit(settings.maxDepth,12),maxEntries=limit(settings.maxEntries,48000),maxSources=limit(settings.maxSources,1200)
  let scanned=0,partial=false,linksSkipped=0,dirs=0
  const issue=message=>{if(issues.length<50)issues.push(message)}
  const configured=arrays('roots'),useDefault=settings.includeDefaults!==false
  if(configured.length>24){issue('最多扫描 24 个自选目录');partial=true}
  const requested=configured.slice(0,24)
  // A pack exposes only its samples and relative ID aliases. Never scan its parent.
  const libraries=new Map()
  if(useDefault)for(const base of [localInstall.pack,shared.root,workspace&&dataPath(workspace)].filter(nativeRoot)){
    const samples=join(base,'采样')
    if(libraries.has(samples))continue
    libraries.set(samples,{})
    try{
    await directory(join(base,'记录'))
    const file=join(base,'记录','采样标识.json'),st=await lstat(file)
    if(st.isFile()&&st.size<=1024*1024)libraries.set(samples,JSON.parse(await readFile(file,'utf8'))||{})
  }catch(e){if(e.code!=='ENOENT')issue('采样标识表不可读，请检查迁移记录')}
  }
  const paths=useDefault?[...libraries.keys(),...localInstall.samples,...fixed,...requested]:requested
  const visited=new Set()
  for(const candidate of paths){
    try{
      const root=await directory(candidate)
      if(roots.some(x=>same(x,root)))continue
      roots.push(root);queue.push({root,dir:root,depth:0})
    }catch(e){if(requested.includes(candidate)||localInstall.samples.includes(candidate)&&!shared.samples.includes(candidate)||localInstall.pack!==shared.pack&&candidate===join(localInstall.pack,'采样')||e.code!=='ENOENT')issue(`${plain(String(candidate))}：${e.code||e.message}`)}
  }
  const sources=[]
  readers.sfizz=settings.sfzEngine!=='legacy'
  if(readers.sfizz)try{await sfizzAvailable(true)}catch(e){readers.error='sfizz 未就绪，请核对安装或手动切换兼容引擎：'+e.message;issue(readers.error)}
  outer:for(let i=0;i<queue.length;i++){
    const {dir,root,depth}=queue[i],key=canonical(dir)
    if(visited.has(key))continue
    visited.add(key)
    if(++dirs>3000){partial=true;issue('已达到目录上限');break}
    try{
      const st=await lstat(dir)
      if(st.isSymbolicLink()||!st.isDirectory()||!same(await realpath(dir),dir)){linksSkipped++;continue}
      for await(const entry of await opendir(dir)){
        if(scanned>=maxEntries||sources.length>=maxSources){partial=true;issue('已达到文件或音源数量上限，请缩小目录');break outer}
        scanned++
        if(entry.isSymbolicLink()){linksSkipped++;continue}
        if(entry.name.startsWith('.')||/^(?:node_modules|__pycache__|\$RECYCLE.BIN|System Volume Information)$/i.test(entry.name))continue
        const file=join(dir,entry.name),format=extname(file).slice(1).toLowerCase()
        if(entry.isDirectory()&&format!=='vst3'){
          if(depth>=maxDepth){partial=true;issue('目录过深，已跳过：'+file)}
          else if(queue.length<3000)queue.push({dir:file,root,depth:depth+1})
          else{partial=true;issue('已达到目录上限')}
          continue
        }
        if(!formats.has(format)||(!entry.isFile()&&!entry.isDirectory())||seen.has(canonical(file)))continue
        const loc=locations(root,file)
        if(hiddenComponent(file,loc))continue
        const alias=libraries.get(root)?.[relative(root,file).split(sep).join('/')]
        const item=describe(file,format,root,loc,typeof alias==='string'&&alias.startsWith(format+'-')&&/^sf[2z]-[a-f0-9]{16}$/.test(alias)?alias:null)
        const ix=sources.findIndex(x=>x.id===item.id)
        if(ix>=0){
          // Breadth-first scanning can visit a shallow workspace file before
          // a nested shared map. Resolve by root order, not traversal depth.
          const prev=sources[ix],preferred=roots.indexOf(root)<roots.indexOf(prev.root)
          if(relative(prev.root,prev.path)!==relative(root,file))issue('重复音源标识，已跳过：'+(preferred?prev.path:file))
          if(preferred)sources[ix]=item
          seen.add(canonical(file));continue
        }
        seen.add(canonical(file));sources.push(item)
      }
    }catch(e){issue(`${dir}：${e.code||e.message}`);partial=true}
  }
  let cursor=0
  async function worker(){
    while(cursor<sources.length){const item=sources[cursor++]
      try{
        const st=await lstat(item.path)
        if(st.isSymbolicLink()||!same(await realpath(item.path),item.path)||!under(item.root,item.path)){linksSkipped++;item.skip=true;continue}
        item.size=st.size;item.updated=st.mtimeMs;item.fingerprint=`${st.size}:${st.mtimeMs}`
        if(item.format==='sfz'&&st.size>8*1024*1024){item.notice='映射文件超过 8 MiB，仅发现';continue}
        if(!disabled.has(item.id)){
          await probe(item,readers)
          if(item.size<=65536&&windows&&same(item.path,join(locations(item.root,item.path).studio,'现代音源试验/Virtual-Playing-Orchestra3/Percussion/glockenspiel.sfz'))){
            const text=await readFile(item.path,'utf8').catch(()=>null)
            if(text)item.traits=vpoGlockTraits(text)
          }
        }
      }catch(e){item.notice=plain(String(e.message||e));item.available=false}
    }
  }
  await Promise.all(Array.from({length:4},worker))
  const decorate=item=>({...item,series:musicSeries(item),disabled:disabled.has(item.id),favorite:favorites.has(item.id),available:item.available===true&&!disabled.has(item.id)})
  const rank=x=>x.id==='salamander'?0:x.format==='sf2'?1:x.available?2:3
  instruments.push(...sources.filter(x=>!x.skip).sort((a,b)=>rank(a)-rank(b)||a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id)))
  const voices=base.voices.map(v=>decorate({...v,format:'diffsinger',engine:'a2',kinds:['vocal']}))
  return {...base,voices,a2:base.a2&&voices.some(v=>v.available),sfzEngine:readers.sfizz?'sfizz':'legacy',sfzError:readers.error,instruments:instruments.map(decorate),roots,issues,scanned,partial,linksSkipped,
    notice:'仅检查已接入宿主和声明式映射。可用不代表已试听、所有奏法可用或已获授权。未知 VST3 与 Kontakt 文件只登记，不执行。离线交付另需 FFmpeg。'}
}
