// Offline SFZ subset. Only trusted catalog entries may supply root/path. Never load
// a bank in the DSH process, pass SFZ to a plugin, or execute bank-supplied code.
import fs from 'node:fs/promises'
import {resolve, dirname, basename, relative, isAbsolute, join} from 'node:path'
import {createHash} from 'node:crypto'
import {run} from '../render/audio.js'

import {localInstall} from '../local-install.js'
const PY_HASH='3b5cc4150dc98800ee46b09034187bb2d8ba3c8ea3368d3a46e9bb42876b58db'
const isKit=file=>/[\\/]采样[\\/]instruments[\\/]drum[\\/]ALL\.sfz$/i.test(file)||!!localInstall.instruments&&relative(join(localInstall.instruments,'drum','ALL.sfz'),file)===''
// Real GM inputs. The physical kit has only two toms. No fabricated hand claps.
const gm={35:35,36:36,37:41,38:38,40:40,41:43,42:42,43:43,44:44,45:43,46:46,47:45,48:45,49:55,50:45,51:52,52:59,53:53,55:63,56:47,57:57,59:48}
const guitars={'04-green_twang.sfz':'green/ord','05-green_staccato.sfz':'green/stac','06-green_hammer-on.sfz':'green/hammer','07-black_twang.sfz':'black/ord','08-black_staccato.sfz':'black/stac'}
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
function number(value,min,max,what,integer=false){const n=Number(value);check(Number.isFinite(n)&&n>=min&&n<=max&&(!integer||Number.isInteger(n)),`${what} 超出 ${min}..${max}`);return n}
function key(v){const m=/^([a-g])([#b]?)(-?\d+)$/i.exec(String(v));return number(m?12*(1+Number(m[3]))+'c d ef g a b'.indexOf(m[1].toLowerCase())+({'':0,'#':1,b:-1})[m[2]]:v,0,127,'MIDI 音高',true)}
const local=p=>typeof p==='string'&&isAbsolute(p)&&!/^[\\/]{2}/.test(p)&&!/[\x00-\x1f:]/.test(p.replace(/^[A-Za-z]:[\\/]/,''))
const inside=(root,path)=>{const r=relative(root,path);return !isAbsolute(r)&&!/^\.\.(?:[\\/]|$)/.test(r)}
function child(root,base,name){
  const rel=name.trim().replace(/^"(.*)"$/,'$1').replace(/\\/g,'/')
  check(rel&&rel.length<=1024&&!/^\//.test(rel)&&!/[<>:*?"|$\x00-\x1f]/.test(rel),'SFZ 只允许相对本地采样')
  const file=resolve(base,rel);check(inside(root,file),'SFZ 引用越过已授权根目录');return file
}
// Reject links, including intermediate directory junctions, *before* opening a
// sample. Metadata is deliberately not cached across render requests.
function inspectFiles(root,hash){
  const stats=new Map()
  function bounded(file){
    if(stats.has(file))return stats.get(file)
    const work=(async()=>{
      check(inside(root,file),'SFZ 引用越过根目录')
      if(file!==root)check((await bounded(dirname(file))).isDirectory(),'SFZ 目录无效')
      const st=await fs.lstat(file);check(!st.isSymbolicLink(),'SFZ 不允许重解析链接')
      return st
    })()
    stats.set(file,work);return work
  }
  return async(file,map=false)=>{
    const st=await bounded(file)
    check(st.isFile()&&st.size>0&&st.size<=(map?4:256)*1024*1024,'SFZ 资源为空、过大或非普通文件')
    if(map){const text=await fs.readFile(file,'utf8');hash.update(file).update(text);return text}
    return [file,st.size,st.mtimeMs]
  }
}
function compile(text,root,dir,kit,button){
  const defs=[],paths=new Map(),cc={};let global={},master={},group={},base=dir
  const body=text.replace(/^\uFEFF/,'').replace(/\/\*[\s\S]*?\*\//g,' ').replace(/\/\/[^\n]*/g,'')
  check(!/^\s*#|\$|\b(?:script|on_locc\d+|on_hicc\d+|sw_down|sw_up|sw_previous|sw_last|xfin_locc\d+|xfout_locc\d+)\s*=/im.test(body),'未支持宏、切换键、脚本或交叉淡化')
  for(const header of body.matchAll(/<(\w+)>([^<]*)/g)){
    const [,kind,content]=header, ops=Object.create(null)
    const pairs=[...content.matchAll(/(?:^|\s)(\w+)\s*=\s*/g)]
    for(const [i,a] of pairs.entries())ops[a[1]]=content.slice(a.index+a[0].length,pairs[i+1]?.index).trim()
    if(kind==='control'){
      if(ops.default_path)base=child(root,dir,ops.default_path)
      for(const [op,v] of Object.entries(ops))if(/^set_cc\d+$/.test(op))cc[op.slice(6)]=number(v,0,127,op)
      continue
    }
    if(kind==='global'){global=ops;master={};group={};continue}
    if(kind==='master'){master=ops;group={};continue}
    if(kind==='group'){group=ops;continue}
    if(kind==='curve')continue
    check(kind==='region','不支持 SFZ 段 '+kind)
    const a={...global,...master,...group,...ops}
    check(a.sample&&/\.(?:wav|flac)"?$/i.test(a.sample),'SFZ 仅支持 WAV / FLAC 采样')
    const file=child(root,base,a.sample)
    if(!paths.has(file))paths.set(file,paths.size)
    const param=(k,d,lo,hi,int=false)=>number(a[k]??d,lo,hi,k,int)
    check(!a.trigger||['attack','release','release_key'].includes(a.trigger),'SFZ 触发方式尚不支持')
    if(Object.entries(a).some(([op,v])=>{const m=/^(lo|hi)cc(\d+)$/.exec(op);return m&&(m[1]==='lo'?Number(v)>(cc[m[2]]??0):Number(v)<(cc[m[2]]??0))}))continue
    const lo=Math.max(key(a.lokey??a.key??0),button?47:0),hi=Math.min(key(a.hikey??a.key??127),button?79:127)
    const one=a.loop_mode==='one_shot',mode=a.loop_mode||'auto'
    check(['auto','no_loop','one_shot','loop_continuous','loop_sustain'].includes(mode),'不支持当前循环模式')
    const r={sample:paths.get(file),lo,hi,root:key(a.pitch_keycenter??a.key??60),min:param('lovel',0,0,127,true),max:param('hivel',127,0,127,true),
      one,mode,release:(a.trigger||'').startsWith('release'),seq:param('seq_position',1,1,512,true),rr:!!(a.seq_length||a.seq_position||a.lorand||a.hirand||kit),
      offset:param('offset',0,0,1e8,true),end:param('end',-1,-1,1e8,true),loop:[param('loop_start',-1,-1,1e8,true),param('loop_end',-1,-1,1e8,true)],
      tune:param('tune',0,-2400,2400)+100*param('transpose',0,-96,96),track:param('pitch_keytrack',100,-1200,1200),
      gain:param('volume',0,-144,36),pan:param('pan',0,-100,100)/100,vel:param('amp_veltrack',100,0,200)/100,
      att:param('ampeg_attack',.001,0,60),av:param('ampeg_vel2attack',0,-60,60),rel:param('ampeg_release',.09,0,60),rv:param('ampeg_vel2release',0,-60,60),
      sus:param('ampeg_sustain',100,0,100)/100,dec:param('ampeg_decay',0,0,100),dv:param('ampeg_vel2decay',0,-60,60),
      group:kit&&lo===42?1:param('group',0,0,1e7,true),off:param('off_by',0,0,1e7,true)}
    check(r.lo<=r.hi&&r.min<=r.max,'SFZ 分区边界不合法');defs.push(r)
    check(defs.length<=8192&&paths.size<=4096,'SFZ 分区或采样数量过多')
  }
  check(defs.some(r=>!r.release),'没有可用的 SFZ 起音分区')
  return {defs,files:[...paths.keys()]}
}
async function interpreter(){
  const PY=localInstall.python
  check(process.platform==='win32'&&PY,'此机未配置 SFZ 离线采样宿主')
  const s=await fs.lstat(PY);check(s.isFile()&&s.size<2e6&&createHash('sha256').update(await fs.readFile(PY)).digest('hex')===PY_HASH,'SFZ 宿主环境已变化，请重新核验')
  return PY
}
export {interpreter as checkSamplerPython}
async function bank(path,options,signal){
  signal?.throwIfAborted()
  check(local(path)&&/\.sfz$/i.test(path),'仅接受本机 SFZ 绝对路径')
  const file=resolve(path),dir=dirname(file),name=basename(file).toLowerCase()
  const choice=(typeof options==='string'?options:options?.root)??dir
  check(local(choice),'请指定可信根目录');const root=resolve(choice)
  check(root!==dirname(root)&&inside(root,file),'音源不在指定根目录或指定了整盘')
  check(!/(?:[-_]ks[-_.]|keyswitch|dxf|combo|mod-wheel)/i.test(name)&&!/[\\/]modules[\\/]/i.test(file),'暂不支持组合预设、独立模块、KS、调制轮或 DXF')
  const kit=isKit(file),button=name==='preset button accordion hn tuned.sfz',guitar=guitars[name]
  const hash=createHash('sha256').update('sfz-v1').update(PY_HASH),inspect=inspectFiles(root,hash)
  let text=await inspect(file,true)
  if(guitar){
    // Known independent programs: only follow the single central dry articulation.
    // The keyswitch/unison/feedback/tailpiece control modules are never evaluated.
    const module=`modules/maps_${guitar}.sfz`
    check(text.includes(`#include "${module}"`),'Karoryfer 主音映射不匹配')
    for(const [,ref] of text.matchAll(/#include\s+"([^"]+)"/g))child(root,dir,ref)
    text=await inspect(child(root,dir,module),true)
  }
  const {defs,files}=compile(text,root,dir,kit,button)
  for(let i=0;i<files.length;i+=12){
    signal?.throwIfAborted();const sig=await Promise.all(files.slice(i,i+12).map(f=>inspect(f)))
    hash.update(JSON.stringify(sig))
  }
  const keys=Array.from({length:128},(_,k)=>k).filter(k=>defs.some(r=>!r.release&&r.lo<=(kit?gm[k]:k)&&r.hi>=(kit?gm[k]:k)))
  check(keys.length,'没有可演奏的 SFZ 键位')
  const range=[keys[0],keys.at(-1)],engine=kit?'salamander':'sfz'
  const notice=kit?'Salamander Drumkit / Alexander Holm · CC BY-SA 3.0 https://creativecommons.org/licenses/by-sa/3.0/ · GM 映射、分层轮换与镲制音；两个通鼓，闭镲按 CC64=0。':
    guitar?'Karoryfer Black and Green · CC0 · 实响干声，力度和轮替；不含反馈、音箱、尾弦控制。':
    name.includes('hohner')?'Hohner Melodica / fese · CC BY 4.0 https://freesound.org/people/fese/packs/1425/ · 实响校音、裁切、重采样、包络。':
    '离线 SFZ 子集：键位、力度、轮替、包络、显式/采样循环；不模拟自定义脚本、滤波器、控制器调制及内建效果。'
  return {info:{available:true,engine,range,...(kit||keys.length!==range[1]-range[0]+1?{keys}:{}),fingerprint:hash.digest('hex'),notice},defs,files,kit,guitar,button,root}
}
let installed
export async function probeSFZ(path,options){
  try{
    if(!installed||await installed!==localInstall.python)installed=interpreter().catch(e=>{installed=undefined;throw e});await installed
    return (await bank(path,options,options?.signal)).info
  }catch(e){if(e.name==='AbortError')throw e;return {available:false,engine:local(path)&&isKit(path)?'salamander':'sfz',notice:e.message}}
}

function plan(bank,notes,duration){
  const {defs,kit,info}=bank,round=new Map(),active=new Map(),events=[]
  check(Array.isArray(notes)&&notes.length>0&&notes.length<=100000,'SFZ 轨需 1–100000 个音符')
  const hits=new Map();let length=0
  for(const row of notes){
    check(Array.isArray(row),'无效音符');const [start,midi,velocity,seconds,bends=[]]=row
    check([start,midi,velocity,seconds].every(Number.isFinite)&&start>=0&&start<duration&&seconds>0&&seconds<=1800,'SFZ 音符时间越界')
    number(midi,...info.range,'SFZ 实响键',true);number(velocity,1,127,'SFZ 力度',true)
    const k=kit?gm[midi]:midi
    check(k!=null,`Salamander 无 GM ${midi} 映射`)
    check(Array.isArray(bends)&&bends.length<=4096&&(!kit||!bends.length),'鼓组不支持弯音，或弯音曲线过长')
    let prev=-1;for(const [s,c] of bends){check(Number.isFinite(s)&&Number.isFinite(c)&&s>=0&&s>prev&&s<=seconds+.0001&&Math.abs(c)<=1200,'SFZ 弯音曲线越界');prev=s}
    const idx=kit?`${Math.round(start*48000)}:${k}`:hits.size
    if(!kit||!hits.has(idx)||velocity>hits.get(idx)[2])hits.set(idx,[start,k,velocity,seconds,bends])
    length+=seconds;check(length<=Math.max(duration*96,300),'SFZ 发声总量过大')
  }
  for(const [start,k,v,seconds,bends] of [...hits.values()].sort((a,b)=>a[0]-b[0])){
    const candidates=defs.filter(r=>r.lo<=k&&r.hi>=k&&r.min<=v&&r.max>=v)
    check(candidates.some(r=>!r.release),`SFZ 无对应采样：键 ${k} 力度 ${v}`)
    for(const release of [false,true]){
      let list=candidates.filter(r=>r.release===release)
      if(!list.length||release&&start+seconds>=duration)continue
      if(list.length>1&&list.every(r=>r.rr)){
        const slot=`${k}/${list[0].min}/${release}`,i=round.get(slot)||0
        list=[list.sort((a,b)=>a.seq-b.seq)[i%list.length]];round.set(slot,i+1)
      }
      check(list.length<=16,'SFZ 单音重叠分区过多')
      for(const r of list){
        const time=release?start+seconds:start,hold=release?.14:seconds
        if(r.group){for(const prior of active.get(r.group)||[])if(prior.time<time)prior.stop=time;active.set(r.group,[])}
        const event={time,hold,k,v,r,bends:release?[]:bends}
        if(r.off){if(!active.has(r.off))active.set(r.off,[]);active.get(r.off).push(event)}
        events.push(event);check(events.length<=150000,'SFZ 同时触发过多采样')
      }
    }
  }
  return events
}

// Constant isolated worker. Receives normalized numeric events and vetted files
// over JSON, not a path to any user-authored Python code or executable plugin.
const worker=`
import sys, os, json, struct, math
import soundfile as sf, numpy as np
from collections import OrderedDict
from pathlib import Path
with open(sys.argv[1],encoding='utf8') as f: job=json.load(f)
R=48000
N=round(job['duration']*R)
cache=OrderedDict(); mem=0; shortened=0; work=0
mix=np.zeros((N,2),dtype='float32')
def wave_loop(f):
    f.seek(0); h=f.read(12)
    if h[:4]!=b'RIFF' or h[8:12]!=b'WAVE':return None
    for _ in range(256):
        chunk=f.read(8)
        if len(chunk)!=8:break
        size=struct.unpack_from('<I',chunk,4)[0]
        if chunk[:4]==b'smpl' and size>=60:
            loop=f.read(60)
            if len(loop)==60 and struct.unpack_from('<I',loop,28)[0] and struct.unpack_from('<I',loop,40)[0]==0:
                return struct.unpack_from('<II',loop,44)
            break
        f.seek(size+(size&1),1)
    return None
def source(i):
    global mem
    if i in cache:
        cache.move_to_end(i);return cache[i]
    p=Path(job['files'][i]).resolve(strict=True)
    if not p.is_relative_to(Path(job['root']).resolve(strict=True)) or p.suffix.lower() not in ['.wav','.flac']:raise ValueError('sample outside trusted root')
    with open(p,'rb') as f:
        loop=wave_loop(f);f.seek(0)
        with sf.SoundFile(f) as s:
            if s.format not in ['WAV','WAVEX','FLAC'] or s.channels not in [1,2] or not 8000<=s.samplerate<=192000 or s.frames*s.channels>32000000:raise ValueError('unsupported sample format/size')
            x=s.read(dtype='float32',always_2d=True);rate=s.samplerate
    if not len(x) or not np.isfinite(x).all():raise ValueError('invalid sample')
    while cache and mem+x.nbytes>180*1024**2:mem-=cache.popitem(last=False)[1][0].nbytes
    cache[i]=(x,rate,loop);mem+=x.nbytes;return cache[i]
for e in job['events']:
    r=e['r'];a=round(e['time']*R);length=round(e['hold']*R);v=e['v']/127
    if a>=N:continue
    data,sr,embedded=source(r['sample']);off=r['offset'];end=len(data) if r['end']<0 else min(len(data),r['end']+1)
    if off>=end:raise ValueError('offset beyond sample')
    if job['guitar'] or job['button']:
        head=np.max(np.abs(data[:6000]),axis=1)
        off=max(off,int(np.argmax(head>head.max()*.036))-(83 if job['guitar'] else 330))
    lo,hi=r['loop']
    if lo<0 and hi<0 and embedded:lo,hi=embedded
    looping=r['mode'] not in ['no_loop','one_shot'] and off<=lo<hi<end
    speed=sr/R*2**(((e['k']-r['root'])*r['track']+r['tune']+job['tuningCents'])/1200)
    if not .001<=speed<=128:raise ValueError('invalid resampling ratio')
    release=max(.003,r['rel']+v*r['rv']);att=max(0,r['att']+v*r['av']);dec=max(0,r['dec']+v*r['dv'])
    n=min(N-a,math.ceil((end-off)/speed) if r['one'] else length+round(release*R))
    stop=round((e['stop']-e['time'])*R) if 'stop' in e else None
    if stop is not None:n=min(n,stop+480)
    if not looping:n=min(n,math.ceil((end-off)/speed)*(2 if e['bends'] else 1))
    if n<=0:continue
    work+=n
    if work>max(600*R,96*N):raise ValueError('excessive SFZ polyphony')
    gain=10**(r['gain']/20)*(.55+.45*v if job['kit'] else v**r['vel'])
    if r['release']:gain*=.3
    pan=np.sqrt([1-r['pan'],1+r['pan']]);position=float(off)
    for first in range(0,n,65536):
        indexes=np.arange(first,min(n,first+65536));u=indexes/R
        if e['bends']:
            ts,cs=zip(*e['bends']);step=speed*2**(np.interp(u,ts,cs)/1200)
            pos=position+np.cumsum(step)-step;position=pos[-1]+step[-1]
        else:pos=off+indexes*speed
        if looping:
            if r['mode']=='loop_sustain' and not e['bends']:
                count=np.maximum(0,np.floor((off+np.minimum(indexes,length)*speed-lo)/(hi+1-lo)));pos-=count*(hi+1-lo)
            else:pos=np.where(pos>=hi+1,lo+(pos-lo)%(hi+1-lo),pos)
        keep=np.searchsorted(pos,end) if not looping else len(pos)
        if keep<len(pos):pos=pos[:keep];u=u[:keep];indexes=indexes[:keep]
        if not len(pos):break
        idx=np.floor(pos).astype(int);frac=(pos-idx)[:,None];idx2=np.minimum(idx+1,end-1)
        if looping:idx2=np.where((idx==hi)&((indexes<length)|(r['mode']!='loop_sustain')),lo,idx2)
        y=data[idx]*(1-frac)+data[idx2]*frac
        env=np.minimum(1,u/att) if att else np.ones(len(u))
        if r['sus']!=1 and dec:env*=1-(1-r['sus'])*np.clip((u-att)/dec,0,1)
        if not r['one']:env*=np.cos(np.clip((indexes-length)/(R*release),0,1)*np.pi/2)**2
        if stop is not None:env*=np.minimum(1,(480+stop-indexes)/480)
        if not looping:env*=np.minimum(1,(end-pos)/(sr*.004))
        mix[a+first:a+first+len(pos)] += y*pan*(gain*env[:,None])
        if keep<65536:break
    if not r['one'] and not r['release'] and not looping and len(indexes) and indexes[-1]+240<min(length,N-a):shortened+=1
peak=max(float(np.abs(mix[i:i+65536]).max()) for i in range(0,N,65536))
if not math.isfinite(peak) or peak<1e-8:raise ValueError('SFZ render silent or invalid')
with open(sys.argv[2],'xb') as dest:
    with sf.SoundFile(dest,mode='w',samplerate=R,channels=2,format='WAV',subtype='FLOAT') as s:s.write(mix)
print(json.dumps(dict(peak=peak,shortened=shortened,frames=N)))
`

export async function renderSFZ({source,notes,out,signal,duration,tuningCents=0}){
  check(local(out)&&/\.wav$/i.test(out),'需提供全新本机绝对 WAV 输出路径')
  check(Number.isFinite(duration)&&duration>=.001&&duration<=1800,'SFZ 时长无效')
  check(Number.isFinite(tuningCents)&&Math.abs(tuningCents)<=100,'SFZ 整轨调音须在 -100 到 100 音分之间')
  signal?.throwIfAborted();const PY=await interpreter()
  const b=await bank(source.path,source.root,signal)
  check(!b.kit||!tuningCents,'鼓组不支持整轨调音')
  const events=plan(b,notes,duration)
  const tmp=await fs.mkdtemp(join(dirname(out),'.sfz-'))
  try{
    const job=join(tmp,'notes.json')
    await fs.writeFile(job,JSON.stringify({root:b.root,files:b.files,events,duration,tuningCents,kit:b.kit,guitar:!!b.guitar,button:b.button}),{flag:'wx'})
    const {stdout}=await run(PY,['-I','-B','-X','utf8','-c',worker,job,out],signal)
    const measured=JSON.parse(stdout.trim());check(measured.frames===Math.round(duration*48000),'SFZ 时长不符')
    const notice=b.info.notice+(measured.shortened?` ${measured.shortened} 音采样先于音符结束。`:'')
    return {...b.info,...measured,path:out,notice}
  } finally {await fs.rm(tmp,{recursive:true,force:true})}
}
