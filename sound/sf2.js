// Host only. Probe never loads the supplied bank into native code. Render is an
// explicit operation on a catalog-authorized file; all MIDI/config is generated here.
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {join, dirname, extname, isAbsolute, resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {RATE, run, ff, input} from '../render/audio.js';

const engine='fluidsynth';
import {localInstall,packageRoot} from '../local-install.js';
import {verifyBundle,inventories} from '../bundles.js';
const bundled=join(packageRoot,'sound/fluid-win64/bin');
export const fluidFolder=()=>localInstall.fluid||bundled;
const approved=folder=>[
  [join(folder,'fluidsynth.exe'),'557b9e98d860a6df6a927e58f6cc274d6451a046da780a1011810d9d00db133d'],
  [join(folder,'libfluidsynth-3.dll'),'d2819955444d4b44217be9c431f2b7e38fd4062ef71341de8725eed4e31c4957']
];
function requireValue(ok,message){if(!ok)throw Error(message)}
function bounded(n,a,b){return Number.isFinite(n)&&n>=a&&n<=b}
function integer(n,a,b){return Number.isInteger(n)&&bounded(n,a,b)}
function local(path,ext){
  requireValue(typeof path==='string'&&isAbsolute(path)&&!/^[/\\]{2}/.test(path)&&
    !/[:\x00]/.test(path.replace(/^[a-z]:[\\/]/i,''))&&extname(path).toLowerCase()===ext,
    `需要本机绝对 ${ext} 路径`);
  return resolve(path);
}
async function backend(folder=fluidFolder()){
  if(process.platform!=='win32'||!folder)return false;
  if(folder===bundled){
    if(!inventories.has('sound/fluid-win64'))return false;
    await verifyBundle('sound/fluid-win64');
  }
  for(const [file,hash] of approved(folder)){
    try{
      const stat=await fs.lstat(file);
      if(!stat.isFile()||stat.size>16*1024*1024||createHash('sha256').update(await fs.readFile(file)).digest('hex')!==hash)return false;
    }catch{return false}
  }
  return true;
}
export {backend as checkFluidSynth}

// Build a bounded 128-bit key mask per preset, not a Cartesian product of
// preset and instrument regions. This catches banks with non-GM drum maps.
// A mapped key is not a guarantee of sound for every velocity or controller.
async function mappedKeys(blocks,read,phdr){
  const load=id=>{const {start,length}=blocks.get(id);return read(start,length)};
  const [inst,pbag,pgen,ibag,igen]=await Promise.all(['inst','pbag','pgen','ibag','igen'].map(load));
  const all=(1n<<128n)-1n,sampleCount=blocks.get('shdr').length/46-1;
  function decode(head,stride,index,bags,gens,link,targets){
    const masks=[];let budget=131072;
    for(let off=0;off+stride<head.length;off+=stride){
      const first=head.readUInt16LE(off+index),end=head.readUInt16LE(off+index+stride);
      requireValue(first<=end&&4*end<bags.length,'SF2 zone 表越界');
      let output=0n,global=all;
      for(let i=first;i<end;i++){
        const a=bags.readUInt16LE(i*4)*4,b=bags.readUInt16LE(i*4+4)*4;
        requireValue(a<=b&&b<=gens.length&&(budget-=(b-a)/4)>=0,'SF2 generator 表越界');
        let mask=global,target;
        for(let j=a;j<b;j+=4){
          const gen=gens.readUInt16LE(j);
          if(gen===43){
            const lo=gens[j+2],hi=gens[j+3];
            requireValue(lo<=hi&&hi<=127,'SF2 键域超出范围');
            mask=(1n<<BigInt(hi+1))-(1n<<BigInt(lo));
          }else if(gen===link)target=gens.readUInt16LE(j+2);
        }
        if(target==null){if(i===first)global=mask;continue}
        requireValue(target<(targets?.length??sampleCount),'SF2 引用采样或乐器越界');
        output|=mask&(targets?.[target]??all);
      }
      masks.push(output);
    }
    return masks;
  }
  return decode(phdr,38,24,pbag,pgen,41,decode(inst,22,20,ibag,igen,53));
}
function keyRange(mask){
  if(!mask)return null;
  let lo=0,hi=127;
  while(!(mask&(1n<<BigInt(lo))))lo++;
  while(!(mask&(1n<<BigInt(hi))))hi--;
  return [lo,hi];
}

async function readPresets(path){
  const source=local(path,'.sf2');
  requireValue((await fs.lstat(source)).isFile(),'SF2 必须为普通文件');
  const real=local(await fs.realpath(source),'.sf2');
  const file=await fs.open(real,'r');
  try{
    const {size}=await file.stat();
    requireValue(integer(size,12,0x100000007),'SF2 文件大小异常');
    // Skip the large sdta payload. Bound all reads, including declared lengths.
    async function read(pos,n){
      requireValue(integer(n,0,38*65536)&&pos>=0&&pos+n<=size,'SF2 块越界');
      const b=Buffer.alloc(n);
      for(let off=0;off<n;){
        const {bytesRead}=await file.read(b,off,n-off,pos+off);
        requireValue(bytesRead>0,'SF2 文件被截断');off+=bytesRead;
      }
      return b;
    }
    let budget=256;
    async function chunks(begin,end){
      const parts=new Map();
      for(let cursor=begin;cursor<end;){
        requireValue(--budget>=0&&cursor+8<=end,'SF2 块数量或边界异常');
        const header=await read(cursor,8),start=cursor+8,length=header.readUInt32LE(4);
        let id=header.toString('latin1',0,4),skip=0;
        requireValue(start+length<=end,'SF2 块长度异常');
        if(id==='LIST'){
          requireValue(length>=4,'SF2 LIST 被截断');
          id='LIST:'+(await read(start,4)).toString('latin1');skip=4;
        }
        if(parts.has(id)&&id!=='JUNK'&&id!=='PAD ')throw Error('SF2 重复数据块');
        parts.set(id,{start:start+skip,length:length-skip,end:start+length});
        cursor=start+length+(length&1);
        requireValue(cursor<=end,'SF2 未对齐');
      }
      return parts;
    }
    const riff=await read(0,12),end=riff.readUInt32LE(4)+8;
    requireValue(riff.toString('latin1',0,4)==='RIFF'&&riff.toString('latin1',8,12)==='sfbk'&&end<=size,'不是有效的 RIFF SoundFont 2 文件');
    const top=await chunks(12,end),sdta=top.get('LIST:sdta'),pdta=top.get('LIST:pdta');
    requireValue(sdta&&pdta&&top.has('LIST:INFO'),'SF2 缺少 INFO、sdta 或 pdta');
    const samples=(await chunks(sdta.start,sdta.end)).get('smpl');
    requireValue(samples?.length>=4&&samples.length%2===0&&
      (await read(samples.start,4)).toString('latin1')!=='OggS','不支持压缩 SF3 或空采样');
    const blocks=await chunks(pdta.start,pdta.end);
    for(const [name,stride] of Object.entries({phdr:38,pbag:4,pmod:10,pgen:4,inst:22,ibag:4,imod:10,igen:4,shdr:46})){
      const n=blocks.get(name)?.length;
      requireValue(n>=stride&&n%stride===0,`SF2 ${name} 表无效`);
    }
    const {start,length}=blocks.get('phdr'),data=await read(start,length);
    requireValue(length>=76&&data.toString('latin1',length-38,length-35)==='EOP','SF2 预设表为空或缺少终止项');
    const presets=[],seen=new Set();let prev=-1;
    for(let off=0;off<length;off+=38){
      const bag=data.readUInt16LE(off+24);
      requireValue(bag>=prev&&bag<blocks.get('pbag').length/4,'SF2 预设区域索引越界');prev=bag;
      if(off+38===length)break; // EOP is a sentinel. Its program/bank bytes can be junk.
      const bank=data.readUInt16LE(off+22),program=data.readUInt16LE(off+20);
      requireValue(integer(bank,0,16383)&&integer(program,0,127),'SF2 音色编号超出 MIDI 范围');
      const id=bank*128+program;
      requireValue(!seen.has(id),`SF2 重复音色 ${bank}:${program}`);seen.add(id);
      const bytes=data.subarray(off,off+20),zero=bytes.indexOf(0),raw=bytes.subarray(0,zero<0?20:zero);
      const name=raw.toString(raw.toString('utf8').includes('\uFFFD')?'latin1':'utf8').replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim();
      presets.push({bank,program,name:name||`Bank ${bank} / ${program}`});
    }
    const keys=await mappedKeys(blocks,read,data);
    return {real,presets,keys};
  } finally {await file.close()}
}

export async function probeSF2(path){
  try{
    const {presets,keys}=await readPresets(path),available=await backend();
    return {engine,available,presets,keyRanges:keys.map(keyRange),notice:available?'SF2 表已解析；本机 FluidSynth 2.6.1 可用，实际键位与音质仍须试奏。':'未找到已核验的本机 FluidSynth 2.6.1；仅提供 SF2 预设表。'};
  }catch(e){return {engine,available:false,presets:[],notice:`SF2: ${e.message}`}}
}

function select({presets,keys},requested){
  const spec=requested??presets[0];
  const index=presets.findIndex(p=>p.bank===spec.bank&&p.program===spec.program);
  requireValue(index!==-1,'未找到指定 SF2 bank / program，拒绝替换音色');
  return {selected:presets[index],mask:keys[index]};
}

export async function sf2Keys(path,preset){
  const {mask}=select(await readPresets(path),preset),result=[];
  for(let k=0;k<128;k++)if(mask&(1n<<BigInt(k)))result.push(k);
  return result;
}

function score(notes,preset,duration,mask,kind){
  requireValue(Array.isArray(notes)&&notes.length>0&&notes.length<=100000,'SF2 需要 1–100000 个音符');
  const {bank,program}=preset,ch=bank===128?9:0;
  // 24,000 PPQ at 120 BPM => one tick per output frame before scheduler quantization.
  const events=[],end=Math.round(RATE*duration);
  let hasPitch=false;
  for(const row of notes){
    requireValue(Array.isArray(row)&&(row.length===4||row.length===5),'SF2 仅接受 [起点秒,实响键,力度,时长秒,可选弯音]');
    const [time,key,vel,len,points=[]]=row;
    requireValue(bounded(time,0,duration)&&integer(key,0,127)&&integer(vel,1,127)&&bounded(len,1/RATE,1800)&&time+len<=duration+1/RATE,'SF2 音符越界');
    if(!(mask&(1n<<BigInt(key))))throw Error(`${preset.name} 未映射键位 ${key}，预设映射范围 ${keyRange(mask)?.join('–')||'空'}（可能有空键）`);
    const start=Math.round(RATE*time),stop=Math.min(end,Math.round(RATE*(time+len)));
    requireValue(start<stop,'SF2 音符不足一帧');
    // clock.curve may add up to 3000 tempo-change knots to 4096 score points.
    requireValue(Array.isArray(points)&&points.length<=7096,'SF2 弯音数据异常');
    if(points.length){
      hasPitch=true;
      requireValue(bank!==128&&kind!=='drums','SF2 鼓组不支持弯音或尾音');
      let last=-1;
      for(const point of points){
        requireValue(Array.isArray(point)&&point.length===2&&bounded(point[0],0,len+1e-9)&&point[0]>last&&bounded(point[1],-1200,1200),'SF2 弯音点须逐个递增且在音内 ±1200 音分');
        last=point[0];
      }
    }
    events.push([start,0x90|ch,key,vel,points,stop],[stop,0x80|ch,key,0,points]);
  }
  events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const chunks=[Buffer.from([0,0xff,0x51,3,0x07,0xa1,0x20])];
  // Use the default drum bank on channel 10. Sending CC0/32=0 there can reset it.
  if(bank!==128)chunks.push(Buffer.from([0,0xb0|ch,0,bank>>7,0,0xb0|ch,32,bank&127]));
  chunks.push(Buffer.from([0,0xc0|ch,program]));
  // RPN 0 = pitch-bend range. Deselect it after setting ±12 semitones.
  if(hasPitch)for(const [cc,value] of [[101,0],[100,0],[6,12],[38,0],[101,127],[100,127]])chunks.push(Buffer.from([0,0xb0|ch,cc,value]));
  // Stream into bounded pages rather than allocating two Buffers per pitch event.
  let page=Buffer.allocUnsafe(65536),offset=0,prev=0,budget=1000000;
  function write(at,status,a,b){
    requireValue(at>=prev,'SF2 弯音为通道级，不可与其他音符重叠，请分轨');
    requireValue(--budget>=0,'SF2 弯音事件过密，请简化曲线');
    if(offset+7>page.length){chunks.push(page.subarray(0,offset));page=Buffer.allocUnsafe(65536);offset=0}
    const dt=at-prev;prev=at;
    for(let shift=21;shift>0;shift-=7)if(dt>>>shift)page[offset++]=0x80|((dt>>>shift)&127);
    page[offset++]=dt&127;page[offset++]=status;page[offset++]=a;page[offset++]=b;
  }
  let wheel=8192,latestStop=0,bentStop=0;
  function bend(frame,cents){
    const value=Math.min(16383,8192+Math.round(cents*8192/1200));
    if(wheel!==value){write(frame,0xe0|ch,value&127,value>>7);wheel=value}
  }
  for(const [at,status,k,v,points,stop] of events){
    // Note-off sorts first. Reset before the next note-on, including at a shared tick.
    if(!v){write(at,status,k,v);if(points.length)bend(at,0);continue}
    requireValue(at>=(points.length?latestStop:bentStop),'SF2 弯音为通道级，弯音或尾音不可与其他音符重叠，请分轨');
    latestStop=Math.max(latestStop,stop);
    if(points.length){bentStop=stop;bend(at,points[0][1])}
    write(at,status,k,v);
    // Linear interpolation in frame time, with original control points retained.
    for(let i=1;i<points.length;i++){
      const [x,a]=points[i-1],[y,b]=points[i];
      const from=at+Math.round(x*RATE),to=Math.min(stop-1,at+Math.round(y*RATE));
      if(a===b)continue;
      for(let frame=from+192;frame<to;frame+=192)bend(frame,a+(b-a)*(frame-from)/(to-from));
      bend(to,b);
    }
  }
  write(end,0xff,0x2f,0);
  chunks.push(page.subarray(0,offset));
  const header=Buffer.from('4d54686400000006000000015dc04d54726b00000000','hex');
  const data=Buffer.concat(chunks);header.writeUInt32BE(data.length,18);
  return Buffer.concat([header,data]);
}

export async function renderSF2({source,notes,preset,out,signal,duration,kind}){
  signal?.throwIfAborted();
  requireValue(bounded(duration,1/RATE,1800),'SF2 总时长必须在一帧到 1800 秒之间');
  out=local(out,'.wav');
  requireValue(!(await fs.lstat(out).catch(e=>{if(e.code!=='ENOENT')throw e;return null})),'拒绝覆盖已有 SF2 输出');
  const info=await readPresets(source?.path),{real}=info;
  const {selected,mask}=select(info,preset??source.preset);
  const midi=score(notes,selected,duration,mask,kind);
  const folder=fluidFolder(),binary=join(folder,'fluidsynth.exe');
  requireValue(await backend(folder),'FluidSynth 2.6.1 不可用或已更改，未回退到替代音色');
  const parent=dirname(out),dir=await fs.mkdtemp(join(parent,'.sf2-'));
  const cfg=join(dir,'empty.cfg'),mid=join(dir,'part.mid'),raw=join(dir,'raw.wav'),target=join(dir,'track.wav');
  try{
    await fs.writeFile(cfg,'\n',{flag:'wx'});await fs.writeFile(mid,midi,{flag:'wx'});
    const {stderr}=await run(binary,['-n','-i','-f','empty.cfg','-R','0','-C','0','-r',String(RATE),'-O','float','-T','wav','-o','synth.midi-bank-select=mma','-F',raw,real,mid],signal,{},dir);
    const bad=stderr.split(/\r?\n/).find(s=>/error:|failed to load/i.test(s)||new RegExp(`(?:preset|substitut).*?channel\\s+${selected.bank===128?9:0}\\b`,'i').test(s)&&s.includes(`bank=${selected.bank}`)&&s.includes(`prog=${selected.program}`));
    requireValue(!bad,`FluidSynth 未能加载选定的音色：${bad}`);
    const frames=Math.round(duration*RATE);
    await ff([...input(raw),'-af',`apad=whole_len=${frames},atrim=end_sample=${frames}`,'-ar',String(RATE),'-ac','2','-c:a','pcm_f32le',target],signal);
    signal?.throwIfAborted();
    await fs.copyFile(target,out,constants.COPYFILE_EXCL);
    const pitch=notes.some(row=>row[4]?.length)?'单声部 MIDI 弯音 ±12 半音；':'';
    return {engine,path:out,preset:selected,notice:`FluidSynth 2.6.1 · ${selected.bank}:${selected.program} ${selected.name}。${pitch}按 SF2 普通 MIDI 键位、力度演奏，未启用合唱与混响。`};
  }finally{if(dirname(dir)===parent&&dir.startsWith(join(parent,'.sf2-')))await fs.rm(dir,{force:true,recursive:true})}
}
