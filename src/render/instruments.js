import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {voiceEnvironment,runA2} from '../a2/host.js';
import {join,extname,isAbsolute,relative,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {RATE, abort, exists, ffmpeg, run, number} from './audio.js';
import {validateSF2Pitch} from './rig-config.js';

// Trusted machine-local installation. NEVER resolve executable files from song or session directories.
import {localInstall} from '../local-install.js';
const ampleHost=()=>({ample:localInstall.tools&&join(localInstall.tools,'音源/现代音源试验/Ample验证'),amplePython:localInstall.python});
const piano='C:/Program Files/Modartt/Pianoteq 9/Pianoteq 9.exe';
const pianoPresets=new Map([['pianoteq','NY Steinway D Mix'],['pianoteq-b','Steinway B Close Mic'],['pianoteq-w2','W2 BritRock Dyna']]);
const ampleVst=id=>{
  const vst=id.toUpperCase()+'.vst3';
  return `C:/Program Files/Common Files/VST3/${vst}/Contents/x86_64-win/${vst}`;
};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function pinned(file, hash) {
  try {return (await fs.stat(file)).size<2e6 && sha(await fs.readFile(file))===hash} catch {return false}
}
function vocalTrack(t){
  const id=t.voice||'qixuan';
  const voice=id==='qixuan'?'qixuan-2.7.0':id==='beike'?'beike-0.6.0':id;
  return {id:'lead',kind:'vocal',voice,role:t.role||'natural',notes:t.notes};
}
export async function vocalInfo(track,signal){
  abort(signal);
  if(!Array.isArray(track?.notes)||track.notes.length>5000)throw Error('单次最多查询 5000 个音符');
  const root=resolve(tmpdir()),dir=await fs.mkdtemp(join(root,'eac-voice-info-'));
  try {
    const input=join(dir,'track.json'),output=join(dir,'info.json');
    const t=vocalTrack(track);
    t.notes=t.notes.map(({id,start,duration,lyric,pinyin,consonant})=>({id,start,duration,lyric,pinyin,consonant}));
    await fs.writeFile(input,JSON.stringify(t),{flag:'wx'});
    // Result can be much larger than the diagnostic tail kept by run().
    await runA2('info',input,output,signal);
    abort(signal);
    return JSON.parse(await fs.readFile(output,'utf8'));
  } finally {
    if(dirname(dir)===root&&dir.startsWith(join(root,'eac-voice-info-')))
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
async function hasAmple(id,{ample,amplePython}=ampleHost()){
  return process.platform==='win32' && !!ample && !!amplePython && await exists(ampleVst(id)) &&
    await pinned(amplePython,'3b5cc4150dc98800ee46b09034187bb2d8ba3c8ea3368d3a46e9bb42876b58db') &&
    await pinned(join(ample,'ample_host.py'),'63d6ab6ffb9890af24d2e217b7d326e1616ba784dc9bfc48e4a8066f35224604');
}
export async function discover(workspace) {
  const ff=Boolean(await ffmpeg().catch(()=>null)), {verified:a2ok,banks}=await voiceEnvironment();
  const voices=banks.map(({id,name,vocoderFound,absent})=>({id,name,available:a2ok&&vocoderFound&&!absent.length}));
  const instruments=[
    {id:'builtin',name:'内置合成 / 旋律导音',available:true,kinds:['keys','guitar','bass','bell','pad','drums','vocal']},
    {id:'pianoteq',name:'Pianoteq 9 · NY Steinway D Mix',available:await exists(piano),kinds:['keys'],range:[21,108]},
    {id:'agml',name:'Ample Guitar M Lite',available:await hasAmple('agml'),kinds:['guitar'],range:[40,76]},
    {id:'abpl',name:'Ample Bass P Lite',available:await hasAmple('abpl'),kinds:['bass'],range:[28,64]}
  ];
  return {ffmpeg:ff,a2:a2ok&&voices.some(x=>x.available),instruments,voices,
    notice:'按本机文件和宿主指纹探测；不代表授权或实际发声。全链路需 FFmpeg。'};
}

// The catalog comes from the Host. Track/preview data can select an id, never a file or executable.
function localPath(file) {
  if (typeof file!=='string'||!isAbsolute(file)||/^[\\/]{2}/.test(file)) throw Error('音源须使用本机绝对路径');
  return file;
}
async function stamp(file,root){
  const path=localPath(await fs.realpath(localPath(file)));
  if(root!=null){
    const rel=relative(await fs.realpath(localPath(root)),path);
    if(isAbsolute(rel)||/^\.\.(?:[\\/]|$)/.test(rel))throw Error('音源不在已配置目录内');
  }
  const s=await fs.stat(path,{bigint:true});
  if(!s.isFile())throw Error('音源不是常规文件');
  return {path,size:String(s.size),mtime:String(s.mtimeNs),ctime:String(s.ctimeNs)};
}
function bankProgram(v){
  if(!Number.isInteger(v?.bank)||v.bank<0||v.bank>16383||!Number.isInteger(v?.program)||v.program<0||v.program>127)
    throw Error('SF2 预设需整数 bank 0–16383、program 0–127');
  return {bank:v.bank,program:v.program};
}
export async function prepareSource(source,t,signal){
  abort(signal);
  const {id,engine}=source;
  if(pianoPresets.has(id)){
    const preset=pianoPresets.get(id);
    if((source.preset!=null&&source.preset!==preset)||(t.preset!=null&&t.preset!==preset))throw Error('钢琴预设与音源 ID 不一致');
    return {engine:'pianoteq',preset,stamp:await stamp(piano)};
  }
  if(t.preset!=null&&engine!=='sf2')throw Error('只有 SF2 音源支持 bank/program，请先清空旧预设');
  if(id==='agml'||id==='abpl'){
    if(!await hasAmple(id))throw Error(`${id} 本机宿主或音源不可用`);
    return {engine:'ample',stamp:await stamp(ampleVst(id))};
  }
  if(id==='builtin')return {engine:'builtin'};
  if(!['sf2','sfz','salamander','sfizz'].includes(engine))throw Error('未适配的音源，不能用其他音色代替：'+id);
  const file=await stamp(source.path,source.root);
  if(extname(file.path).toLowerCase()!==(engine==='sf2'?'.sf2':'.sfz'))throw Error('音源与文件格式不一致');
  if(engine==='sf2'){
    const choices=source.presets;
    const request=t.preset??source.preset??choices?.[0];
    const preset=request==null?undefined:bankProgram(request);
    if(choices?.length&&!choices.some(x=>x.bank===preset.bank&&x.program===preset.program))throw Error('SF2 音源没有指定预设');
    const bends=validateSF2Pitch(t,preset);
    return {engine,preset,stamp:file,...(bends?{pitch:'sf2-rpn12-v1'}:{})};
  }
  // The samples may have changed even when the mapping file has not.
  if(engine==='sfizz'){
    const {inspectSfizz,sfizzAvailable}=await import('../sound/sfizz.js');await sfizzAvailable();
    const info=await inspectSfizz(source,signal,t.transpose?t.notes:undefined);
    return {engine,stamp:file,fingerprint:info.fingerprint};
  }
  const {probeSFZ}=await import('../sound/sfz.js');
  const info=await probeSFZ(file.path,{root:source.root,signal});
  if(!info.available||!info.fingerprint)throw Error(info.notice||'SFZ 采样或索引不可用');
  return {engine,stamp:file,fingerprint:info.fingerprint};
}

export async function auditionKeys(source,preset,signal){
  abort(signal);
  if(source.engine!=='sf2')return source.keys;
  const {sf2Keys}=await import('../sound/sf2.js');
  const {stamp:file,preset:choice}=await prepareSource(source,{preset},signal);
  return sf2Keys(file.path,choice);
}

function vlq(n) {
  const bytes=[n&127];
  while(n>>=7)bytes.unshift((n&127)|128);
  return Buffer.from(bytes);
}
// 1000 PPQ at default 120 BPM. Flatten tempo to seconds; timing error <= 0.25 ms.
function pianoMidi(notes) {
  const events=[];
  for (const [s,k,v,d] of notes) {
    const at=Math.round(s*2000);
    events.push([at,144,k,v],[Math.max(at+1,Math.round((s+d)*2000)),128,k,0]);
  }
  events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let prev=0; const bytes=[];
  for(const [at,...msg] of events){bytes.push(vlq(at-prev),Buffer.from(msg));prev=at}
  bytes.push(vlq(2000),Buffer.from([255,47,0]));
  const header=Buffer.from('4d546864000000060000000103e84d54726b00000000','hex'), body=Buffer.concat(bytes);
  header.writeUInt32BE(body.length,18);
  return Buffer.concat([header,body]);
}
// Constant isolated adapter: project data travels only as numeric JSON, never as code.
const ampleAdapter=[
  'import json,sys,time',
  'sys.path.insert(0,sys.argv[1])',
  'from ample_host import load,render,sf,np',
  'notes=json.load(open(sys.argv[3],encoding="utf-8"))',
  'inst=load(sys.argv[2])',
  'duration=float(sys.argv[4])',
  'for i in range(3):',
  '    x=render(inst,notes,duration)',
  '    if np.abs(x).max()>1e-5: break',
  '    time.sleep(.75)',
  'else: raise ValueError("Ample did not sound")',
  'sf.write(sys.argv[5],x,48000,subtype="FLOAT")'
].join('\n');
export async function external(p,t,id,clock,ctx) {
  const {tmp,signal,cache,notices,source,profile}=ctx;
  const out=join(tmp,'instrument.wav'), score=join(tmp,'score.json');
  if (id==='a2') {
    const tr=vocalTrack(t);
    await fs.writeFile(score,JSON.stringify({version:1,bpm:p.bpm,beats:p.beats,bars:p.bars,tempo:p.tempo,tracks:[tr]}),{flag:'wx'});
    const result=await runA2('render',score,out,signal,ctx.o?.refresh?'':cache);
    notices.push({track:t.id,engine:id,...result});return out;
  }
  const pitchEnabled=profile?.engine==='sf2'||profile?.engine==='sfz'||(profile?.engine==='sfizz'&&id!=='salamander');
  if (!pitchEnabled&&t.notes.some(n=>n.bend?.length||n.tail_cents)) throw Error(`${id} 外部适配器不支持逐音弯音，请改用内置音源或移除弯音`);
  const notes=t.notes.map(n=>{
    const start=clock(n.start),duration=(clock(n.start+n.duration)-start)/RATE;
    const row=[start/RATE,n.key,n.velocity,duration];
    if(pitchEnabled){
      const points=n.bend?.length?clock.curve(n.bend,n.start).map(([frame,v])=>[(frame-start)/RATE,v]):[];
      if(!points.length&&n.tail_cents)points.push([duration*.75,0],[duration,number(n.tail_cents,-1200,1200)]);
      row.push(points);
    }
    return row;
  });
  if (pianoPresets.has(id)) {
    const midi=join(tmp,'part.mid');await fs.writeFile(midi,pianoMidi(notes),{flag:'wx'});
    await run(piano,['--headless','--preset',pianoPresets.get(id),'--midi',midi,'--rate','48000','--bit-depth','24','--wav',out],signal);
  } else if(['sf2','sfz','salamander','sfizz'].includes(profile?.engine)){
    const renderer=profile.engine==='sfizz'?(await import('../sound/sfizz.js')).renderSfizz:profile.engine==='sf2'?(await import('../sound/sf2.js')).renderSF2:(await import('../sound/sfz.js')).renderSFZ;
    const result=await renderer({source,notes,kind:t.kind,preset:profile.preset,out,signal,duration:ctx.total/RATE,fingerprint:profile.fingerprint,tuningCents:t.tuningCents});
    if(result.fingerprint&&profile.fingerprint&&result.fingerprint!==profile.fingerprint)throw Error('SFZ 样本在渲染期间发生变化，请重试');
    if(result.notice&&result.notice!==source.notice)notices.push({track:t.id,engine:result.engine,notice:result.notice});
  } else {
    if(!['agml','abpl'].includes(id)) throw Error('未知本机乐器');
    const cfg=ampleHost(),{ample,amplePython}=cfg;
    if(!await hasAmple(id,cfg))throw Error('Ample 宿主校验未通过');
    const duration=clock(p.bars*p.beats*480)/RATE+1;
    await fs.writeFile(score,JSON.stringify(notes),{flag:'wx'});
    await run(amplePython,['-I','-B','-X','utf8','-c',ampleAdapter,ample,id.toUpperCase(),score,String(duration),out],signal);
  }
  if(!await exists(out)) throw Error(`${id} 未输出 WAV`);
  return out;
}

// Piecewise-linear control values on the sample clock. The caller supplies monotonically increasing x.
export function ramp(points, fallback) {
  if(!points.length)return ()=>fallback;
  let i=0;
  return x=>{
    while(i+1<points.length && x>=points[i+1][0])i++;
    const [a,u]=points[i];if(x<=a||i===points.length-1)return u;
    const [b,v]=points[i+1];return u+(v-u)*(x-a)/(b-a);
  };
}

const tau=2*Math.PI, sin=Math.sin, exp=Math.exp;
function noteVoice(n,kind,clock,tuningCents=0) {
  const start=clock(n.start), end=clock(n.start+n.duration);
  const release=kind==='pad' ? .45 : kind==='bell' ? .6 : kind==='drums' ? .24 : .075;
  const attack=kind==='pad' ? .09 : kind==='vocal' ? .018 : .003;
  const hz=440*2**((n.key-69+tuningCents/100)/12), amp=0.21*(n.velocity/127)**1.25;
  const knots=(n.bend||[]).slice();
  if(kind==='vocal'&&knots.length){
    if(knots[0][0]>0)knots.unshift([0,0]);if(knots.at(-1)[0]<n.duration)knots.push([n.duration,0]);
  }
  const points=clock.curve(knots,n.start);
  const gain=kind==='vocal'&&n.vocalCurves?.gain?.length?ramp(clock.curve(n.vocalCurves.gain,n.start),0):null;
  if(n.tail_cents && !points.length)points.push([Math.round(.25*start+.75*end),0],[end,number(n.tail_cents,-1200,1200)]);
  const pitch=ramp(points,0);
  let phase=0, seed=1+start+n.key, last=0;
  return {start,stop:end+Math.round(release*RATE),play(buffer,from,to,base) {
    for(let x=from;x<to;x++) {
      const t=(x-start)/RATE, a=phase, note=sin(a);
      let s;
      switch(kind) {
        case 'drums': {
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          const noise=seed/2147483648-1, hp=noise-last;last=noise;
          if(n.key===36||n.key===35)s=2.35*sin(tau*(52*t+.83*(1-exp(-t*56))))*exp(-t*13)+noise*exp(-t*350);
          else if(n.key===38||n.key===40)s=(1.5*noise+.65*sin(tau*183*t))*exp(-t*19);
          else if([42,44,46,49,51].includes(n.key))s=hp*.55*exp(-t*(n.key===42?52:9));
          else s=(1.2*note+.6*noise)*exp(-t*12);
          break;
        }
        case 'bass': s=(1.3*note+.32*sin(2*a)+.17*sin(3*a))*exp(-t*.61);break;
        case 'pad': s=.47*note+.31*sin(a*1.004)+.24*sin(a*.998)+.13*sin(a*2);break;
        case 'guitar': s=(note+.44*sin(a*2.001)+.26*sin(a*3.003)+.17*sin(5*a)*exp(-t*15))*exp(-t*2.7);break;
        case 'bell': s=(note+.37*sin(2.76*a)*exp(-t*2)+.22*sin(5.41*a)*exp(-t*4))*exp(-t*1.7);break;
        case 'vocal': s=.82*note+.21*sin(a*2)+.13*sin(a*3);break;
        default:s=(note+.21*sin(a*2.003)+.15*sin(3*a)*exp(-5*t)+.09*sin(6.01*a)*exp(-15*t))*exp(-t*1.25);
      }
      phase+=tau*hz/RATE*(points.length?2**(pitch(x)/1200):1);
      const env=Math.min(1,t/attack)*Math.max(0,1-Math.max(0,x-end)/(release*RATE))**2;
      const j=(x-base)*2;buffer[j]+=s*amp*env*(gain?10**(gain(x)/20):1);buffer[j+1]=buffer[j];
    }
  }};
}
export async function synth(t, clock, frames, dest, signal) {
  const events=[...t.notes].sort((a,b)=>a.start-b.start),out=await fs.open(dest,'wx');
  let i=0,active=[];
  try {
    for(let base=0;base<frames;base+=16384){
      abort(signal);
      const end=Math.min(base+16384,frames), samples=new Float32Array((end-base)*2);
      while(i<events.length && clock(events[i].start)<end)active.push(noteVoice(events[i++],t.kind,clock,t.tuningCents));
      if(active.length>2048)throw Error('短时间内音符太密，请分轨');
      for(const voice of active)voice.play(samples,Math.max(base,voice.start),Math.min(end,voice.stop),base);
      active=active.filter(v=>v.stop>end);
      await out.writeFile(samples);
    }
  } finally {await out.close()}
}
