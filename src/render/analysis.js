// Read-only mix tap: src is reused by the mixer, so consume it synchronously.
import {RATE} from './audio.js';
import {prepareScore, diagnose} from './analysis-rules.js';

const LOW = 1-Math.exp(-2*Math.PI*200/RATE), HIGH = 1-Math.exp(-2*Math.PI*3000/RATE);
const TAIL = Math.round(.05*RATE), EDGE = Math.round(.005*RATE);
const round = n => Math.round(n*1000)/1000;
const dB = x => x>0 ? round(20*Math.log10(x)) : null;
const rms = (power,n,gain) => n>0 ? dB(gain*Math.sqrt(Math.max(0,power)/n)) : null;

function splitSections(markers,{clock,from,to},tracks) {
  const cuts=new Map([[from, '']]);
  let first=-1;
  for(const {tick,name} of markers||[]){
    if(!Number.isFinite(tick))continue;
    const at=clock(tick);
    if(at>=to||at<first)continue;
    if(at<=from){
      if(at>first)cuts.set(from,'');
      first=at;
    }
    const key=Math.max(from,at),prev=cuts.get(key);
    cuts.set(key,((prev?prev+' / ':'')+String(name??'').slice(0,80)).slice(0,80));
  }
  const limit=Math.min(64,Math.floor(1024/Math.max(1,tracks)));
  const starts=[...cuts.keys()].sort((a,b)=>a-b), count=starts.length;
  const spans=starts.slice(0,limit).map((start,i)=>{
    const folded=i===limit-1 && count>limit;
    return {start,end:folded?to:starts[i+1]??to, name:folded?'其余段落合计':cuts.get(start)||(count===1?'全选区':'未标记'),
      ...(folded?{combined:count-i}:{})};
  });
  return {spans,count};
}

function accumulator(){
  return {l:0,r:0,lr:0,peak:0,low:0,mid:0,high:0,n:0};
}
function meter(spans,score,samples){
  return {score,parts:spans.map(()=>({...accumulator(),activity:new Float64Array(32)})),part:0,
    tap:0,window:0,left:new Float32Array(samples),right:new Float32Array(samples),
    lowL:0,lowR:0,highL:0,highR:0,tail:0,edge:0};
}

// One jittered frame per stratum prevents a fixed stride from landing on periodic zero crossings.
function samplePositions(from,to){
  const n=Math.min(2048,to-from),out=new Int32Array(n);
  let seed=271828;
  for(let i=0;i<n;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    out[i]=from+Math.floor((i+seed/4294967296)*(to-from)/n);
  }
  return out;
}

function push(m,buf,start,spans,to,taps){
  const stop=start+buf.length/2,windows=m.score?.windows;
  if(m.score)while(m.tap<taps.length && taps[m.tap]<stop){
    const k=m.tap++, j=(taps[k]-start)*2;
    m.left[k]=buf[j];m.right[k]=buf[j+1];
  }
  let a=m.lowL,b=m.lowR,c=m.highL,d=m.highR;
  for(let pos=start;pos<stop;){
    while(pos>=spans[m.part].end)m.part++;
    const s=spans[m.part],part=m.parts[m.part];
    const bin=Math.floor((pos-s.start)*32/(s.end-s.start));
    const binEnd=s.start+Math.ceil((bin+1)*(s.end-s.start)/32);
    let end=Math.min(stop,binEnd);
    if(pos<to-TAIL)end=Math.min(end,to-TAIL);
    else if(pos<to-EDGE)end=Math.min(end,to-EDGE);
    while(windows && m.window<windows.length && windows[m.window].end<=pos)m.window++;
    const w=windows?.[m.window];
    if(w)end=Math.min(end,pos<w.start?w.start:w.end);
    let ll=0,rr=0,lr=0,peak=0,low=0,mid=0,high=0;
    const limit=(end-start)*2;
    for(let j=(pos-start)*2;j<limit;j+=2){
      const l=buf[j],r=buf[j+1];
      ll+=l*l;rr+=r*r;lr+=l*r;peak=Math.max(peak,Math.abs(l),Math.abs(r));
      // Filter each side, not the mono sum: an inverted channel must not erase band energy.
      a+=LOW*(l-a);b+=LOW*(r-b);c+=HIGH*(l-c);d+=HIGH*(r-d);
      low+=a*a+b*b;mid+=(c-a)*(c-a)+(d-b)*(d-b);high+=(l-c)*(l-c)+(r-d)*(r-d);
    }
    const energy=(ll+rr)*.5;
    part.l+=ll;part.r+=rr;part.lr+=lr;part.peak=Math.max(part.peak,peak);
    part.low+=low;part.mid+=mid;part.high+=high;part.n+=end-pos;
    part.activity[bin]+=energy;
    if(pos>=to-TAIL)m.tail+=energy;
    if(pos>=to-EDGE)m.edge+=energy;
    if(w && pos>=w.start)w.power+=energy;
    pos=end;
  }
  m.lowL=a;m.lowR=b;m.highL=c;m.highR=d;
}

function levels(p,gain){
  return {rmsDb:rms(p.l+p.r,2*p.n,gain),peakDb:dB(p.peak*gain),silent:p.peak*gain<=.0001};
}
function summarize(m,gain){
  const sum=accumulator();
  for(const p of m.parts){
    for(const key of ['l','r','lr','n','low','mid','high'])sum[key]+=p[key];
    sum.peak=Math.max(sum.peak,p.peak);
  }
  const {l,r,lr,n,peak}=sum;
  m.wave=l>=r?m.left:m.right;
  const stereo={leftDb:rms(l,n,gain),rightDb:rms(r,n,gain),sideDb:rms(l+r-2*lr,4*n,gain),
    // A hard pan leaves a cos(pi/2) rounding residue; that's not a second signal.
    correlation:Math.min(l,r)>Math.max(l,r)*1e-10?round(lr/Math.sqrt(l*r)):null};
  const bandsDb={low:rms(sum.low,2*n,gain),mid:rms(sum.mid,2*n,gain),high:rms(sum.high,2*n,gain)};
  return {...levels(sum,gain),preTrimPeakDb:dB(peak),stereo,bandsDb,
    tailDb:rms(m.tail,Math.min(n,TAIL),gain),edgeDb:rms(m.edge,Math.min(n,EDGE),gain)};
}

/** Feed contiguous interleaved stereo blocks from mix(), once per selected track and master. */
export function createAnalysis(p,rows,ctx){
  const {from,to}=ctx, {spans,count}=splitSections(p.markers,ctx,rows.length);
  const sources=new Map(p.tracks.map(t=>[t.id,t])), taps=samplePositions(from,to);
  const channels=rows.map(row=>meter(spans,prepareScore(sources.get(row.track),ctx),taps.length));
  const byId=new Map(channels.map(m=>[m.score.track.id,m])),bus=meter(spans,null,0);
  return {
    track(id,buf,start){push(byId.get(id),buf,start,spans,to,taps)},
    master(buf,start){push(bus,buf,start,spans,to,taps)},
    finish(gain=1){
      const master=summarize(bus,gain);
      const tracks=channels.map(m=>{
        const {id,name,kind}=m.score.track;
        return {id,name:String(name??kind??id).slice(0,80),...summarize(m,gain)};
      });
      const sections=spans.map(({name,start,end,combined},i)=>({name,start:(start-from)/RATE,end:(end-from)/RATE,
        ...(combined?{combined}:{}),...levels(bus.parts[i],gain),
        tracks:channels.map(m=>({id:m.score.track.id,...levels(m.parts[i],gain)}))}));
      const report={offset:from/RATE,duration:(to-from)/RATE,trimDb:dB(gain),trackIncludesMaster:false,
        master,tracks,sections,sectionCount:count};
      return {...report,...diagnose(report,channels,ctx,gain)};
    }
  };
}
