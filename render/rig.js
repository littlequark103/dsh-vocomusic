import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extname,isAbsolute,join} from 'node:path';
import {abort,db,ff,media,raw,RATE} from './audio.js';
import {validateRig} from './rig-config.js';

// Only the decoded samples from the checked snapshot reach the convolver.
// This also prevents an IR replacement between cache lookup and rendering.
function decodeIR(wav){
  const fail=why=>{throw Error(`箱体 IR WAV：${why}`)};
  if(wav.length<44||wav.toString('latin1',0,4)!=='RIFF'||wav.toString('latin1',8,12)!=='WAVE'||wav.readUInt32LE(4)+8!==wav.length)fail('无效或不完整的 RIFF 文件');
  let fmt,data,blocks=0;
  for(let i=12;i<wav.length;){
    if(i+8>wav.length||++blocks>256)fail('数据块异常');
    const kind=wav.toString('latin1',i,i+4),size=wav.readUInt32LE(i+4),begin=i+8;
    i=begin+size+(size&1);
    if(i>wav.length)fail('数据块被截断');
    if(kind==='fmt '){if(fmt||size<16)fail('格式块异常');fmt=wav.subarray(begin,begin+size)}
    if(kind==='data'){if(data||!size)fail('采样块异常');data=wav.subarray(begin,begin+size)}
  }
  if(!fmt||!data)fail('缺少格式或采样');
  let format=fmt.readUInt16LE(0);
  if(format===0xfffe){
    if(fmt.length<40||fmt.readUInt16LE(16)<22||fmt.toString('hex',26,40)!=='000000001000800000aa00389b71')fail('不支持的扩展格式');
    format=fmt.readUInt16LE(24);
  }
  const channels=fmt.readUInt16LE(2),rate=fmt.readUInt32LE(4),bytes=fmt.readUInt16LE(14)/8,stride=channels*bytes;
  if(!(format===1&&[2,3,4].includes(bytes)||format===3&&bytes===4)||![1,2].includes(channels)||rate<8000||rate>192000)fail('仅支持 8–192 kHz 单/双声道 PCM16/24/32 或 float32');
  if(fmt.readUInt16LE(12)!==stride||fmt.readUInt32LE(8)!==rate*stride||data.length%stride)fail('样本未对齐');
  const length=data.length/stride;
  if(length>2*rate)fail('脉冲响应最长 2 秒');
  // A little zero padding gives the resampler room even for a one-tap impulse.
  const samples=new Float32Array(2*Math.max(256,length));
  let peak=0;
  for(let i=0;i<length;i++)for(let ch=0;ch<2;ch++){
    const p=i*stride+ch%channels*bytes;
    const x=format===3?data.readFloatLE(p):data.readIntLE(p,bytes)/2**(8*bytes-1);
    if(!Number.isFinite(x)||Math.abs(x)>16)fail('样本数值异常');
    peak=Math.max(peak,Math.abs(x));samples[2*i+ch]=x;
  }
  if(!peak)fail('空白脉冲响应');
  // FIR coefficients represent *area*, not audio amplitude: conventional
  // resampling alone would double passband gain for a 24 kHz IR at 48 kHz.
  return {rate,samples,filters:rate===RATE?[]:[`volume=${rate/RATE}`]};
}

async function loadIR(path,workspace,signal){
  if(!workspace||!isAbsolute(workspace)||/^[\\/]{2}/.test(workspace))throw Error('箱体 IR 需本机受信任工作区');
  const full=await media(path,workspace);
  if(extname(full).toLowerCase()!=='.wav')throw Error('箱体 IR 仅支持 WAV');
  const handle=await fs.open(full,'r');
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>4*1024*1024)throw Error('箱体 IR WAV 最多 4 MiB');
    const bytes=Buffer.alloc(stat.size);
    for(let pos=0;pos<bytes.length;){
      abort(signal);
      const {bytesRead}=await handle.read(bytes,pos,bytes.length-pos,pos);
      if(!bytesRead)throw Error('箱体 IR WAV 读取不完整');
      pos+=bytesRead;
    }
    const ir=decodeIR(bytes);
    ir.hash=createHash('sha256').update(bytes).digest('hex');
    return ir;
  }finally{await handle.close()}
}

// Synthetic (not measured) cabinet IRs: short paths between cones/baffle and
// microphone, coloured by a cabinet resonance and steep HF rolloff before FIR.
function cabinetIR(model){
  const stack=model==='4x12',samples=new Float32Array(4096*2);
  const paths=stack?[[0,.87],[9,.22],[19,-.18],[36,.14],[81,-.09],[160,.04]]:[[0,.94],[15,-.12],[33,.08],[61,-.04]];
  for(const [frame,gain] of paths)samples[2*frame]=samples[2*frame+1]=gain;
  const filters=stack
    ? ['highpass=f=72','equalizer=f=115:t=q:w=1.3:g=4','equalizer=f=520:t=q:w=.9:g=-3','equalizer=f=2650:t=q:w=1:g=3','lowpass=f=4900','lowpass=f=5900']
    : ['highpass=f=100','equalizer=f=145:t=q:w=1.1:g=3','equalizer=f=1650:t=q:w=1:g=2','lowpass=f=5600','lowpass=f=6900'];
  return {rate:RATE,samples,filters};
}

function equalizers(eq={}){
  const filters=[];
  if(eq.highpass)filters.push(`highpass=f=${eq.highpass}`);
  if(eq.lowpass)filters.push(`lowpass=f=${eq.lowpass}`);
  for(const {hz,q,gainDb} of eq.bands??[])filters.push(`equalizer=f=${hz}:t=q:w=${q}:g=${gainDb}`);
  return filters;
}

// Fixed numeric filter graph; neither user paths nor arbitrary expressions are
// interpolated. Oversample the nonlinear stages to reduce folded harmonics.
function frontEnd({gate,pre,drive,amp}){
  const filters=[];
  if(gate){
    const {thresholdDb=-48,attackMs=2,releaseMs=60}=gate;
    filters.push(`agate=threshold=${db(thresholdDb)}:ratio=8:attack=${attackMs}:release=${releaseMs}:range=0.0001:detection=peak:link=maximum`);
  }
  filters.push(...equalizers(pre));
  if(drive||amp){
    filters.push(`aresample=${RATE*2}`);
    if(drive)filters.push(`volume=${db(34*drive)}`,'asoftclip=type=tanh',`volume=${db(-14*drive)}`);
    if(amp==='clean')filters.push('highpass=f=52','equalizer=f=310:t=q:w=.8:g=-2','equalizer=f=3200:t=q:w=.8:g=2','volume=2','asoftclip=type=tanh:output=.5');
    if(amp==='crunch')filters.push('highpass=f=74','equalizer=f=920:t=q:w=.85:g=3','volume=12','asoftclip=type=atan:output=.24','lowpass=f=10500');
    if(amp==='high-gain')filters.push('highpass=f=100','volume=20','asoftclip=type=tanh','highpass=f=70','equalizer=f=680:t=q:w=.9:g=-3','volume=3','asoftclip=type=tanh:output=.19','lowpass=f=8700');
    filters.push(`aresample=${RATE}`);
  }
  return filters;
}

export async function prepareRig(rig,workspace,signal){
  abort(signal);
  if(!validateRig(rig))return null;
  const before=frontEnd(rig),after=equalizers(rig.post);
  if(rig.outputDb)after.push(`volume=${db(rig.outputDb)}`);
  const cab=rig.cabinet;
  const ir=!cab?null:typeof cab==='string'?cabinetIR(cab):await loadIR(cab.path,workspace,signal);
  abort(signal);
  return {identity:['rig-v1',rig,ir?.hash],before,after,ir};
}

export async function applyRig(body,rig,{tmp,signal,total}){
  if(!rig)return body;
  abort(signal);
  const {before,after,ir}=rig,dest=join(tmp,'rig.raw'),args=raw(body);
  const finish=[...after,`apad=whole_len=${total}`,`atrim=end_sample=${total}`];
  if(ir){
    const path=join(tmp,'cabinet.f32');
    await fs.writeFile(path,ir.samples,{flag:'wx',signal});
    const graph=[`[0:a]${before.join(',')||'anull'}[pre]`,
      `[1:a]${[`aresample=${RATE}`,...ir.filters].join(',')}[ir]`,
      `[pre][ir]afir=irnorm=-1:irfmt=input:minp=128:maxp=4096:maxir=2.1,${finish.join(',')}[out]`];
    args.push('-f','f32le','-ar',String(ir.rate),'-ac','2','-i',path,'-filter_complex',graph.join(';'),'-map','[out]');
  }else args.push('-af',[...before,...finish].join(','));
  await ff([...args,'-ar',String(RATE),'-ac','2','-f','f32le',dest],signal);
  return dest;
}
