// Preflight never loads native code. Only the bundled host receives verified SFZ data.
import {lstat,realpath,readFile} from 'node:fs/promises'
import {relative,resolve,dirname,join,isAbsolute,parse} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {drumMap as gm,effectiveDrumMap} from './audit-sfz.js'
const dir=fileURLToPath(new URL('sfizz-win64/',import.meta.url))
const host=join(dir,'voco-sfizz.exe'),dll=join(dir,'sfizz.dll')
export const sfizzPaths=Object.freeze({host,dll})
const files=[[dll,'aa4bfa4ad9a57cfbb3c832a50be14bfe5aeaf7a36ffcdf0178547abe8719e653'],
             [host,'404c264d09eaf085589ad5e77918de632382ecc71b4fb04f0c6451158d60bb8f']]
export function salamanderAliases(){
  const groups={}
  for(const [key,target] of Object.entries(gm))(groups[target]??=[]).push(Number(key))
  return Object.values(groups).filter(keys=>keys.length>1)
}
function check(test,msg){if(!test)throw Error(msg)}
const sha=data=>createHash('sha256').update(data).digest('hex')
const device=async()=>{
  check(process.platform==='win32'&&process.arch==='x64','随包 sfizz 需要 Windows x64')
  for(const [file,digest] of files){const s=await lstat(file);check(s.isFile()&&s.size<64000000&&sha(await readFile(file))===digest,'随包 sfizz 或离线宿主校验不符，请恢复原版文件：'+file)}
  return true
}
let installed
export async function sfizzAvailable(refresh=false){if(refresh)installed=null;return installed??=device().catch(e=>{installed=null;throw e})}
const keyOf=v=>{const m=/^([A-G])([b#]?)(-?\d+)$/i.exec(v);return m?12*(1+Number(m[3]))+'c d ef g a b'.indexOf(m[1].toLowerCase())+({'':0,'#':1,b:-1})[m[2]]:Number(v)}
const local=p=>typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&!/[\x00-\x1f:]/.test(p.replace(/^[a-z]:[/\\]/i,''))
// A catalog's audition keys are only examples (often just region endpoints).
// Reject unmapped transpositions only when *every* region declares its own bounds.
function directKeys(raw){
  if(/#include|\b(?:octave_offset|note_offset)\s*=/i.test(raw))return
  const mapped=new Uint8Array(128)
  for(const [,body] of raw.replace(/\/\/[^\n]*/g,'').matchAll(/<region>([^<]*)/gi)){
    let lo,hi
    for(const [,op,value] of body.matchAll(/(?:^|\s)(key|lokey|hikey)\s*=\s*(\S+)/gi)){
      const k=keyOf(value)
      if(!Number.isInteger(k)||k<0||k>127)return
      if(op.toLowerCase()!=='hikey')lo=k
      if(op.toLowerCase()!=='lokey')hi=k
    }
    if(lo==null||hi==null||lo>hi)return
    mapped.fill(1,lo,hi+1)
  }
  return mapped
}
export async function inspectSfizz(source,signal,transposedNotes,lines){
  check(local(source.path)&&local(source.root)&&/\.sfz$/i.test(source.path),'仅允许本地音源库中的 SFZ')
  const root=resolve(source.root),file=resolve(source.path),base=dirname(file),kit=source.id==='salamander'
  check(root!==parse(root).root&&relative(root,await realpath(root))==='','不能使用整盘或链接目录')
  const hash=createHash('sha256').update('sfizz-1.2.3-v2').update(JSON.stringify(files)),checked=new Map(),samples=new Set(),seen=new Set(),keys=new Set(),switches=new Set()
  let bytes=0,baseSamples=base,regions=0,visits=0,mapped,corrected=false
  function child(dir,f){const name=f.trim().replace(/^"(.*)"$/,'$1');check(name&&!/^[\\/]|[\x00-\x1f:*?<>|"$]/.test(name),'仅允许本机相对路径，无法验证：'+name.slice(0,80));const p=resolve(dir,name),r=relative(root,p);check(!isAbsolute(r)&&!/^\.\.(?:[\\/]|$)/.test(r),'映射引用越过音源库范围');return p}
  async function validate(p){
    if(checked.has(p))return checked.get(p)
    const rel=relative(root,p);check(!isAbsolute(rel)&&!/^\.\.(?:[\\/]|$)/.test(rel),'音源不在指定根目录')
    const step=(async()=>{if(p!==root)check((await validate(dirname(p))).isDirectory(),'无效目录');const st=await lstat(p);check(!st.isSymbolicLink(),'不加载链接文件');return st})()
    checked.set(p,step);return step
  }
  async function walk(p,depth){
    signal?.throwIfAborted();check(depth<12&&++visits<=300&&/\.(?:sfz|inc|txt)$/i.test(p),'嵌套映射过多或格式不支持')
    check(!seen.has(p),'映射循环引用');seen.add(p)
    const stat=await validate(p);check(stat.isFile()&&(bytes+=stat.size)<=16000000,'映射不是常规文件或总量过大')
    const original=await readFile(p,'utf8'),text=effectiveDrumMap(original)
    hash.update(p).update(original)
    if(text!==original){corrected=true;hash.update(text)} // invalidate only affected renders
    const raw=text.replace(/^\uFEFF/,'').replace(/\/\*[\s\S]*?\*\//g,' ')
    if(!depth)mapped=directKeys(raw)
    check(!/\uFFFD|\0|\$|\b(?:script|image|image_controls|image_background|script_path|load|ir_sample|use_gui|file|lua_script)\s*=|<\s*(?:script|effect|midi|plugin)\b|\b(?:sample|default_path)\s*=\s*["']?[/\\]{2}/i.test(raw),'不载入脚本、外部资源或无法静态核对的引用')
    for(const line of raw.split(/\r?\n/)){
      const data=line.split('//')[0].trim();if(!data)continue
      if(data.includes('#include')){
        const include=/^#include\s*=?\s*"([^"]+)"\s*$/.exec(data);check(include,'不支持的 include 形式')
        await walk(child(base,include[1]),depth+1);continue
      }
      check(!/#\s*[a-z]/i.test(data.replace(/\b[A-G]#-?\d+/gi,'')),'不执行宏或自定义指令')
      const matches=[...data.matchAll(/(?:^|\s|>)([\w]+)\s*=\s*/g)]
      check(matches.filter(m=>/^(sample|default_path)$/i.test(m[1])).length===(data.match(/\b(?:sample|default_path)\s*=/gi)||[]).length,'采样路径格式不受支持')
      lines?.push(data)
      if(/<region>/i.test(data))regions++
      for(const [i,m] of matches.entries()){
        const op=m[1].toLowerCase(),value=data.slice(m.index+m[0].length,matches[i+1]?.index).split('<')[0].trim()
        if(op==='default_path')baseSamples=child(base,value)
        if(op==='sample'){
          if(/^\*(?:sine|silence|noise|saw|square|triangle)$/i.test(value))continue
          check(/\.(?:wav|flac|ogg|aif|aiff)"?$/i.test(value),'未识别采样类型');samples.add(child(baseSamples,value));check(samples.size<=12000,'采样引用过多')
        }
        if(['lokey','hikey','key','pitch_keycenter','sw_last','sw_default'].includes(op)){
          const k=keyOf(value);if(Number.isInteger(k)&&k>=0&&k<=127)(op.startsWith('sw_')?switches:keys).add(k)
        }
      }
    }
    seen.delete(p)
  }
  await walk(file,0);check(regions&&samples.size,'无有效采样分区')
  if(mapped&&transposedNotes)for(const {key} of transposedNotes)check(mapped[key]||switches.has(key),`sfizz 移调后实响 MIDI ${key} 无映射分区`)
  const all=[...samples]
  for(let i=0;i<all.length;i+=24){signal?.throwIfAborted();const rows=await Promise.all(all.slice(i,i+24).map(async f=>{const st=await validate(f);check(st.isFile()&&st.size>0,'缺失采样');return [f,st.size,st.mtimeMs]}));hash.update(JSON.stringify(rows))}
  const hits=kit?Object.keys(gm).map(Number):[...keys].sort((a,b)=>a-b)
  // Do not infer bounds from `hits`: it includes sample roots outside the played keys.
  const mappedRange=kit?[hits[0],hits.at(-1)]:mapped?.includes(1)?[mapped.indexOf(1),mapped.lastIndexOf(1)]:undefined
  const correction=corrected?'已在内存中修正 Salamander 原键 46、64 的随机区间。':''
  return {available:true,fingerprint:hash.digest('hex'),engine:'sfizz',sampleCount:all.length,mappedRange,keys:hits.length?hits:undefined,switches:[...switches].sort((a,b)=>a-b),notice:`sfizz · ${all.length} 个采样引用；${correction}仅静态检查，需实际试奏。`}
}

// Frame-accurate events. On the same frame release first, set wheel, then attack.
function packet(notes,frames,tuningCents,file,lines){
  let end=0,bendEnd=0,hasWheel=false
  const events=[]
  function add(at,type,key,value){
    check(events.length<1500000,'MIDI 事件过多')
    events.push([Math.round(at*48000),type,key,value])
  }
  for(const [s,k,v,d,b=[]] of [...notes].sort((a,b)=>a[0]-b[0])){
    check(Number.isFinite(s)&&s>=0&&Number.isFinite(d)&&d>0&&s+d<=1801&&Number.isInteger(k)&&k>=0&&k<128&&Number.isInteger(v)&&v>0&&v<128,'无效 MIDI 事件')
    check(s+1e-7>=(b.length?end:bendEnd),'sfizz 弯音为通道级，请把同时发声的独立弯音拆到不同轨道')
    end=Math.max(end,s+d)
    if(b.length){
      bendEnd=s+d;hasWheel=true
      let x=0,y=0
      for(const [sec,cents] of b){
        check(Number.isFinite(sec)&&sec>=x&&sec<=d+1e-5&&Number.isFinite(cents)&&Math.abs(cents)<=1200,'弯音越界')
        const steps=Math.max(1,Math.min(512,Math.round((sec-x)*120)))
        for(let j=1;j<=steps;j++)add(s+x+(sec-x)*j/steps,1,0,Math.min(8191,Math.round((y+(cents-y)*j/steps)*8192/1200)))
        x=sec;y=cents
      }
      add(s+d,1,0,0)
    }
    add(s,2,k,v);add(s+d,0,k,0)
  }
  check(events.length,'空轨')
  events.sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  // Set a uniform ±12 semitone range only for tracks drawing a wheel curve.
  let map=lines.join('\n')+'\n'
  // Some libraries also publish each KS articulation as a standalone file.
  // If its only global requires one switch, activate just that switch on load.
  // Never guess for a multi-articulation bank or override an explicit default.
  const globals=map.match(/<global>/gi),sw=[...map.matchAll(/\bsw_last\s*=\s*([^\s<]+)/gi)]
  if(globals?.length===1&&sw.length===1&&!/\b(?:sw_default|octave_offset|note_offset)\s*=/i.test(map)){
    const body=/<global>([^<]*)/i.exec(map)[1],k=keyOf(sw[0][1])
    if(/\bsw_last\s*=/i.test(body)&&/\bsw_lokey\s*=/i.test(body)&&/\bsw_hikey\s*=/i.test(body)&&Number.isInteger(k)&&k>=0&&k<128)
      map=map.replace(/<global>/i,`<global> sw_default=${k} `)
  }
  if(hasWheel)map=map.replace(/\bbend_(?:up|down)\s*=\s*[-+.\d]+/gi,' ').replace(/<region>/gi,'<region> bend_up=1200 bend_down=-1200 ')
  const text=Buffer.from(map),path=Buffer.from(file.replaceAll('\\','/'))
  check(text.length<=32000000,'展开后的 SFZ 过大')
  const data=Buffer.alloc(20+path.length+text.length+8*events.length)
  data.writeUInt32LE(frames);data.writeFloatLE(tuningCents,4);data.writeUInt32LE(path.length,8)
  data.writeUInt32LE(text.length,12);data.writeUInt32LE(events.length,16)
  path.copy(data,20);text.copy(data,20+path.length)
  let offset=20+path.length+text.length
  for(const [frame,type,key,value] of events){
    data.writeUInt32LE(frame,offset);data[offset+4]=type;data[offset+5]=key;data.writeInt16LE(value,offset+6);offset+=8
  }
  return data
}
let active,queue=Promise.resolve(),generation=0
export function closeSfizz(){generation++;active?.(Error('sfizz 已关闭'))}
function run(data,out,frames,signal){
  return new Promise((ok,fail)=>{
    const child=spawn(host,[out],{windowsHide:true,cwd:dir,stdio:'pipe'})
    let error,stdout='',stderr=''
    const stop=active=reason=>{error??=reason;child.kill()}
    const cancel=()=>stop(signal.reason||Error('已取消'))
    const limit=setTimeout(()=>stop(Error('sfizz 加载或渲染超时')),Math.max(75000,frames/24))
    signal?.addEventListener('abort',cancel,{once:true})
    child.stdout.on('data',b=>stdout=(stdout+b).slice(-512))
    child.stderr.on('data',b=>stderr=(stderr+b).slice(-1024))
    child.once('error',e=>{error??=e});child.stdin.once('error',e=>{error??=e})
    child.once('close',code=>{
      active=null;clearTimeout(limit);signal?.removeEventListener('abort',cancel)
      if(error)return fail(error)
      const result=/OK (\d+) (\d+)\s*$/.exec(stdout)
      if(code!==0||Number(result?.[1])!==frames)return fail(Error(stderr.includes('sfizz: silent')?'sfizz 试奏无声，请核对音域、奏法、力度和采样':`sfizz 渲染失败 (${code})：${stderr}`))
      const diagnostics=stderr.split(/\r?\n/).filter(s=>s&&!/^(Enabling freewheeling|Changing default sample path to )/.test(s)).join(' · ')
      ok(`sfizz 1.2.3 · ${result[2]} 个分区，${frames} 帧`+(diagnostics?' · '+diagnostics.slice(-320):''))
    })
    child.stdin.end(data)
  })
}
export function renderSfizz({source,notes,out,signal,duration,fingerprint,tuningCents=0}){
  const ticket=generation
  const task=async()=>{
    const frames=Math.round(duration*48000),lines=[]
    check(local(out)&&/\.wav$/i.test(out)&&frames>0&&duration<=1800,'输出路径或时长错误')
    check(Number.isFinite(tuningCents)&&Math.abs(tuningCents)<=100,'sfizz 整轨调音须在 -100 到 100 音分之间')
    signal?.throwIfAborted();const info=await inspectSfizz(source,signal,undefined,lines);check(info.fingerprint===fingerprint,'音源在开始渲染前已发生变化，请刷新')
    const kit=source.id==='salamander'
    check(!kit||!tuningCents,'鼓组不支持整轨调音')
    if(kit)notes=notes.map(([s,k,v,d,b])=>{check(gm[k]&&!b?.length,'Salamander 不支持该 GM 键或弯音：'+k);return [s,gm[k],v,d]})
    const data=packet(notes,frames,tuningCents,source.path,lines)
    await sfizzAvailable(true);signal?.throwIfAborted();check(ticket===generation,'sfizz 已关闭')
    const notice=await run(data,out,frames,signal)
    check((await lstat(out)).size===56+frames*8,'输出长度不匹配')
    return {engine:'sfizz',fingerprint:info.fingerprint,notice}
  }
  const result=queue.then(task,task);queue=result.then(()=>{},()=>{});return result
}
