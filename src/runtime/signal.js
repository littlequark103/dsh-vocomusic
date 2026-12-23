// Bounded mono windows for agent-authored DSP. No plugins or file paths
// accepted by FFT, peak finding or statistics; audio decoding stays in FFmpeg.
import {readFile,unlink} from 'node:fs/promises'
import {join,dirname,basename} from 'node:path'
import {ff,input,media} from '../render/audio.js'
import {assert} from '../score.js'
import {musicObject} from './language.js'

export async function samples(w,dir,{path,start=0,duration=1,rate=16000},signal){
  assert(Number.isFinite(start)&&start>=0&&start<=1800&&Number.isFinite(duration)&&duration>0&&[8000,16000,22050,44100,48000].includes(rate)&&Math.ceil(duration*rate)<=100000,'单次最多 100000 采样点，请缩小窗口')
  const file=join(dir,'mono.f32'),src=await media(path,w.root)
  try{
    await ff([...input(src),'-map','0:a:0','-ss',String(start),'-t',String(duration),'-ar',String(rate),'-ac','1','-f','f32le',file],signal)
    const buf=await readFile(file);assert(buf.length>0&&buf.length<=400000&&buf.length%4===0,'窗口为空或超出采样预算')
    return Array.from({length:buf.length/4},(_,i)=>buf.readFloatLE(i*4))
  }finally{if(dirname(file)===dir&&basename(file)==='mono.f32')await unlink(file).catch(()=>{})}
}
function magnitude(x,start,n){
  const re=new Float64Array(n),im=new Float64Array(n)
  for(let i=0,j=0;i<n;i++){
    re[j]=x[start+i]*(.5-.5*Math.cos(2*Math.PI*i/n))
    let bit=n>>1;while(bit&&(j&bit)){j^=bit;bit>>=1}j|=bit
  }
  for(let width=2;width<=n;width*=2)for(let j=0;j<width/2;j++){
    const c=Math.cos(-2*Math.PI*j/width),s=Math.sin(-2*Math.PI*j/width)
    for(let i=j;i<n;i+=width){
      const k=i+width/2,r=c*re[k]-s*im[k],v=c*im[k]+s*re[k]
      re[k]=re[i]-r;im[k]=im[i]-v;re[i]+=r;im[i]+=v
    }
  }
  return Array.from({length:n/2+1},(_,k)=>Math.hypot(re[k],im[k])*(k&&k<n/2?4:2)/n)
}
export function signalTools(method,charge){
  function check(x){assert(Array.isArray(x)&&x.length&&x.every(Number.isFinite),'需要非空实数数组');charge(x.length)}
  return musicObject({
    rms:method('x',({x})=>{check(x);return Math.sqrt(x.reduce((v,s)=>v+s*s,0)/x.length)}),
    peaks:method('x floor distance',({x,floor=0,distance=1})=>{
      check(x);assert(Number.isFinite(floor)&&Number.isInteger(distance)&&distance>0,'峰值参数无效')
      const out=[];for(let i=1;i+1<x.length;i++)if(x[i]>=floor&&x[i]>x[i-1]&&x[i]>=x[i+1]){
        if(!out.length||i-out.at(-1)>=distance)out.push(i);else if(x[i]>x[out.at(-1)])out[out.length-1]=i
      }return out
    }),
    stft:method('x size hop',({x,size=1024,hop=256})=>{
      check(x);assert(Number.isInteger(size)&&size>=32&&size<=8192&&!(size&(size-1))&&Number.isInteger(hop)&&hop>0&&x.length>=size,'STFT 需完整窗、32–8192 的二次幂窗长、正整数步长')
      const rows=1+Math.floor((x.length-size)/hop);assert(rows*(size/2+1)<=200000,'频谱矩阵过大，请增加步长');charge(rows*size)
      return Array.from({length:rows},(_,i)=>magnitude(x,i*hop,size))
    })})
}
