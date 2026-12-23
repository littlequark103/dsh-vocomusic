import {spawn} from 'node:child_process'
import {ffmpeg,input} from '../render/audio.js'
import {check,riff} from './audit-io.js'

const round=x=>Math.round(x*10)/10
const seconds=8

// Decode a bounded window only. Use the host's pinned demuxer for compressed
// files; no shell, temporary files, automatic format detection or URL support.
async function compressed(io,r) {
  check(/\.(flac|ogg)$/i.test(r.file),'仅支持 WAV / FLAC / OGG 实测')
  const exe=await ffmpeg(),rate=24000,limit=rate*seconds*4
  const trim=`atrim=start_sample=${r.offset}`+(r.end>=0?`:end_sample=${r.end+1}`:'')+',asetpts=PTS-STARTPTS'
  const args=['-nostdin','-v','error','-xerror','-max_alloc','33554432','-threads','1',...input(r.file),'-map','0:a:0','-af',trim,'-t',String(seconds),'-ar',String(rate),'-ac','2','-f','s16le','pipe:1']
  const data=await new Promise((ok,fail)=>{
    const proc=spawn(exe,args,{windowsHide:true,signal:io.signal,timeout:6000,stdio:['ignore','pipe','ignore']})
    const parts=[];let size=0
    proc.stdout.on('data',b=>{if((size+=b.length)>limit)proc.kill();else parts.push(b)})
    proc.on('error',fail)
    proc.on('close',code=>code===0&&size>0&&size<=limit?ok(Buffer.concat(parts)):fail(Error('采样解码失败或超时')))
  })
  return analyze(data,rate,2,2,false,data.length>=limit)
}

async function pcm(io,r) {
  if(r.file&&!/\.wav$/i.test(r.file))return compressed(io,r)
  return io.readFile(r.file??io.file,async(read,size)=>{
    let {rate,position,frames}=r,channels=1,width=2,float=false
    if(r.file){
      const chunks=await riff(read,size,'WAVE'),fmt=chunks.get('fmt '),data=chunks.get('data')
      check(fmt?.length>=16&&data?.length,'缺少 WAV 格式或数据')
      const f=await read(fmt.start,Math.min(fmt.length,40))
      let codec=f.readUInt16LE(0)
      if(codec===65534&&f.length===40)codec=f.readUInt16LE(24)
      channels=f.readUInt16LE(2);rate=f.readUInt32LE(4);width=f.readUInt16LE(14)/8;float=codec===3
      check((channels===1||channels===2)&&rate>=4000&&rate<=192000&&f.readUInt16LE(12)===width*channels&&
        (float?width===4:codec===1&&[1,2,3,4].includes(width)),'仅支持单/双声道 PCM 或浮点 WAV')
      frames=Math.min(data.length/(channels*width),r.end>=0?r.end+1:Infinity)-r.offset
      position=data.start+r.offset*channels*width
    }
    check(Number.isInteger(frames)&&frames>0,'采样裁切范围无效')
    const count=Math.min(frames,seconds*rate,Math.floor(4*1024**2/(channels*width)))
    return analyze(await read(position,count*channels*width),rate,channels,width,float,count<frames)
  })
}

// 5 ms energy blocks; onset at -35 dB, attack to -3 dB, end at -45 dB,
// relative to the strongest block. Do not call a clipped/looped window a decay.
function analyze(data,rate,channels,width,float,truncated) {
  const frames=data.length/(channels*width),step=Math.round(rate*.005),ms=n=>round(n*1000/rate)
  const energy=[];let peak=0,top=0
  for(let i=0;i<frames;i+=step){
    const stop=Math.min(i+step,frames)
    let sum=0
    for(let j=i*channels*width;j<stop*channels*width;j+=width){
      const x=float?data.readFloatLE(j):width===1?(data[j]-128)/128:data.readIntLE(j,width)/2**(8*width-1)
      sum+=x*x;peak=Math.max(peak,Math.abs(x))
    }
    const e=sum/((stop-i)*channels);top=Math.max(top,e);energy.push(e)
  }
  check(Number.isFinite(peak)&&peak>1e-7&&top>0,'样本静音或含非有限值')
  const start=energy.findIndex(v=>v>=top*10**-3.5),attack=energy.findIndex(v=>v>=top*.5)
  const stop=energy.findLastIndex(v=>v>=top*10**-4.5)+1,end=Math.min(stop*step,frames)
  const avg=energy.slice(start,stop).reduce((sum,e,i)=>sum+e*Math.min(step,end-(start+i)*step),0)/(end-start*step)
  return {onsetMs:ms(start*step),attackMs:ms((attack-start)*step),activeMs:ms(end-start*step),
    tailMs:truncated||stop===energy.length&&energy.at(-1)>top*.001?null:ms(end-step*energy.indexOf(top)),
    rmsDb:round(10*Math.log10(avg)),peakDb:round(20*Math.log10(peak)),truncated}
}

export async function measure(io,byKey,focus,bank) {
  const velocity=96,results=[],anomalies=[],seen=new Map(),warnings=bank.warnings
  const all=focus||[...byKey.keys()],limit=focus?32:12
  const keys=all.length<=limit?all:Array.from({length:limit},(_,i)=>all[Math.round(i*(all.length-1)/(limit-1))])
  if(focus&&keys.length<all.length){bank.partial=true;warnings.add('一次最多测 32 个键，已均匀抽取。')}
  const deadline=Date.now()+30000
  let previous
  for(const key of keys){
    io.signal?.throwIfAborted()
    if(Date.now()>deadline){bank.partial=true;bank.noCache=true;warnings.add('达到测量时限，已保留完成的键。');break}
    const candidates=byKey.get(key)?.filter(r=>r.min<=velocity&&velocity<=r.max)
    if(!candidates?.length){bank.partial=true;warnings.add(`键 ${key} 在力度 ${velocity} 无起音区，未测。`);continue}
    const r=candidates.find(z=>z.pos===1&&z.left===0)||candidates[0]
    const sample=[r.sample,r.offset,r.end,r.rate,r.position,r.frames].join('/')
    try {
      if(!seen.has(sample))seen.set(sample,await pcm(io,r))
      const row={key,root:r.root,candidates:candidates.length,...seen.get(sample),declaredReleaseMs:r.releaseMs==null?null:round(r.releaseMs),loop:r.loop}
      if(r.loop)row.tailMs=null
      if(previous&&previous.sample!==sample){
        const rmsDeltaDb=round(row.rmsDb-previous.row.rmsDb),onsetDeltaMs=round(row.onsetMs-previous.row.onsetMs)
        if(Math.abs(rmsDeltaDb)>=6||Math.abs(onsetDeltaMs)>=40)anomalies.push({from:previous.row.key,to:key,rmsDeltaDb,onsetDeltaMs})
      }
      previous={row,sample};results.push(row)
    } catch(e){
      io.signal?.throwIfAborted();bank.partial=true;bank.noCache=true
      warnings.add(`键 ${key} 未测：${e.code||e.message}`)
    }
  }
  if(anomalies.length)warnings.add(`${anomalies.length} 处相邻抽测键的原始样本 RMS 差 ≥6 dB 或起音差 ≥40 ms，请听辨；未自动补偿。`)
  const method='力度 96 选一个代表起音样本，测原始 PCM 前 ≤8 秒，5 ms 窗；onsetMs 为前导延迟，attackMs 为起音至 -3 dB，tailMs 为峰至 -45 dB（循环或尾部不明为空），RMS 为有效段 dBFS。声明释放非实测；不含插件、移调、叠层、增益或包络。'
  return {method,velocity,keys:results,anomalies}
}
