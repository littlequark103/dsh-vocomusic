// Process boundary. All command arguments except validated local media are generated here.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { isAbsolute, resolve, join, extname, delimiter, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import {verifyBundle} from '../bundles.js';
import {packageRoot} from '../local-install.js';

export const RATE = 48000;
export const db = v => 10 ** (v / 20);
export function number(x, lo, hi, name = '数值') {
  if (!Number.isFinite(x) || x < lo || x > hi) throw Error(`${name} 应为 ${lo} 到 ${hi}`);
  return x;
}
export const abort = signal => signal?.throwIfAborted();
export async function exists(f) { return (await fs.stat(f).catch(() => null))?.isFile() === true; }
export async function ffmpeg() {
  if(process.platform==='win32'&&process.arch==='x64'&&process.env.VOCOMUSIC_SYSTEM_FFMPEG!=='1'){
    await verifyBundle('render/ffmpeg-win64');return join(packageRoot,'render/ffmpeg-win64/ffmpeg.exe');
  }
  for (const entry of (process.env.PATH || '').split(delimiter)) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (!isAbsolute(dir) || dir.startsWith('\\\\') || resolve(dir) === process.cwd()) continue;
    const path = join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (await exists(path)) return path;
  }
  throw Error('需要 PATH 中已安装的 FFmpeg（含 ebur128 / astats）');
}

export function run(exe, args, signal, extraEnv = {},cwd) {
  abort(signal);
  return new Promise((ok, fail) => {
    const child = spawn(exe, args, {shell:false, windowsHide:true, cwd, stdio:['ignore','pipe','pipe'],
      env:{...process.env, ...extraEnv}, signal, timeout: 30*60*1000});
    let stdout = '', stderr = '', error;
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8');
    child.stdout.on('data', x => {stdout = (stdout+x).slice(-32000)});
    child.stderr.on('data', x => {stderr = (stderr+x).slice(-32000)});
    child.on('error', e => {error=e});
    child.on('close', code => {
      if (error) return fail(error);
      if (code !== 0) return fail(Error(`音频子进程退出 ${code}：${(stderr+'\n'+stdout).trim().slice(-1600)}`));
      ok({stdout,stderr});
    });
  });
}
export async function ff(args, signal, log='error') {
  return run(await ffmpeg(), ['-nostdin','-hide_banner','-nostats','-v',log,'-n','-xerror',...args],signal);
}

const demux = new Map([['.wav','wav'],['.flac','flac'],['.mp3','mp3'],['.m4a','mov'],['.ogg','ogg']]);
export async function media(path, root) {
  if (typeof path !== 'string' || !path || /^[\\/]{2}/.test(path) || /[:\x00]/.test(path.replace(/^[a-z]:[\\/]/i,''))) throw Error('仅支持本机音频路径');
  const full = await fs.realpath(resolve(root || '.',path));
  if (root) {
    const rel = relative(await fs.realpath(root),full);
    if (isAbsolute(rel) || /^\.\.(?:[\\/]|$)/.test(rel)) throw Error('请先将音频素材导入工作区');
  }
  if (!demux.has(extname(full).toLowerCase()) || !(await exists(full))) throw Error('请选择 WAV / MP3 / FLAC / OGG / M4A 本地文件');
  return full;
}
// Pin the demuxer: a renamed playlist is not an audio source.
export const input = path => ['-protocol_whitelist','file','-f',demux.get(extname(path).toLowerCase()),'-i',path];
export const raw = path => ['-f','f32le','-ar',String(RATE),'-ac','2','-i',path];
export async function fresh(dir, name) {
  if (typeof dir !== 'string' || !dir || /^[\\/]{2}/.test(dir)) throw Error('需要本机专用输出目录');
  const file = resolve(dir,name);
  await fs.mkdir(resolve(dir),{recursive:true});
  if (await fs.lstat(file).catch(()=>null)) throw Error(`不覆盖已有文件：${name}`);
  return file;
}
export async function encode(source, dest, gain, o) {
  const rate=o.sampleRate ?? RATE, bits=o.bitDepth ?? 24;
  if (![44100,48000,96000].includes(rate) || ![16,24,32].includes(bits)) throw Error('采样率或位深不支持');
  const format = extname(dest);
  if (format === '.flac' && bits===32) throw Error('FLAC 支持 16/24 位');
  const codec = format === '.mp3' ? ['-c:a','libmp3lame','-b:a','320k'] : format === '.flac'
    ? ['-c:a','flac','-sample_fmt', bits===16?'s16':'s32'] : ['-c:a',bits===32?'pcm_f32le':`pcm_s${bits}le`];
  if (format==='.mp3' && rate>48000) throw Error('MP3 最高 48 kHz');
  await ff([...raw(source),'-af',`volume=${gain}`,'-ar',String(rate),...codec,dest],o.signal);
}

export async function analyze(path, o={}) {
  path=await media(path,o.workspace);
  const filters = ['aformat=sample_fmts=fltp', 'ebur128=peak=true:framelog=verbose',
    'astats=measure_perchannel=none:measure_overall=RMS_level+Peak_level+Number_of_samples'];
  const {stderr:s}=await ff([...input(path),'-map','0:a:0','-af',filters.join(','),'-f','null','-'],o.signal,'info');
  const val=re => {const n=Number(re.exec(s)?.[1]);return Number.isFinite(n)?n:null};
  const source=/Audio: [^\n]*?(\d+) Hz, ([^,\r\n]+)/.exec(s);
  const sampleRate=Number(source?.[1]), layout=source?.[2]?.trim(), frames=val(/Number of samples: (\d+)/);
  if (!sampleRate || !frames) throw Error('未能量测有效音频时长');
  const peakDb=val(/Peak level dB:\s*(\S+)/), rmsDb=val(/RMS level dB:\s*(\S+)/);
  const lufs=val(/\bI:\s*(\S+) LUFS/), truePeakDb=val(/\bPeak:\s*(\S+) dBFS/);
  return {path,duration:frames/sampleRate,frames,sampleRate,channels:layout==='mono'?1:layout==='stereo'?2:parseInt(layout)||null,
    peakDb,rmsDb,truePeakDb,lufs:lufs!==null && lufs > -70 ? lufs:null,lra:val(/LRA:\s*(\S+) LU/),
    silent:rmsDb===null,clipping:(truePeakDb??peakDb??-Infinity)>0};
}

export async function compare(pathA,pathB,o={}) {
  const {dir,signal,onProgress=()=>{}}=o;
  const out=await fresh(dir,'AB.wav'), tmp=await fs.mkdtemp(join(resolve(dir),'.ab-'));
  try {
    const gap=number(o.gap??0.5,0,10,'间隔秒'), paths=[pathA,pathB], info=[];
    for (const [i,file] of paths.entries()) {
      onProgress(.25*i,`测量 ${i?'B':'A'} 响度`);
      const source=await media(file,o.workspace), target=join(tmp,randomUUID()+'.wav');
      const off=number(i?(o.offsetB??0):(o.offsetA??0),0,86400,'起点秒');
      const limit=number(o.duration??1800,.01,1800,'比较秒数');
      await ff([...input(source),'-map','0:a:0','-ss',String(off),'-t',String(limit),'-ar','48000','-ac','2','-c:a','pcm_f32le',target],signal);
      info.push(await analyze(target,{signal}));
    }
    if(info.some(x=>x.silent)) throw Error('静音无法做等响度比较');
    const metric=info.every(x=>x.lufs!==null)?'lufs':'rmsDb';
    const target=Math.min(number(o.targetLufs??-16,-50,-5),...info.map(x=>x[metric]-(x.truePeakDb??x.peakDb)-1.2));
    const gainsDb=info.map(x=>target-x[metric]);
    const parts=[];
    for(const [i,x] of info.entries()) {
      onProgress(.5+.15*i,`匹配 ${i?'B':'A'} 响度`);
      const file=await fresh(dir,i?'B.wav':'A.wav');
      await ff([...input(x.path),'-af',`volume=${gainsDb[i]}dB`,'-c:a','pcm_s24le',file],signal);
      parts.push(file);
    }
    await ff([...input(parts[0]),...input(parts[1]),'-filter_complex',`[0:a]apad=pad_len=${Math.round(gap*RATE)}[a];[a][1:a]concat=n=2:v=0:a=1[out]`,'-map','[out]','-c:a','pcm_s24le',out],signal);
    const bStart=info[0].duration+Math.round(gap*RATE)/RATE;
    const after=await Promise.all(parts.map(path=>analyze(path,{signal})));
    const warnings=metric==='lufs'?[]:['片段未达到积分响度门限，已按 RMS 匹配'];
    if(after.some(x=>x.clipping))warnings.push('真峰超出 0 dBTP');
    const result={path:out,files:[out,...parts],metric,target,gainsDb,bStart,warnings,
      before:info.map(({path,...x})=>x),after,analysis:await analyze(out,{signal}),
      notices:[{engine:'compare',notice:`A 从 0 秒开始，B 从 ${bStart.toFixed(3)} 秒开始，按 ${metric} 匹配`,
        bStart,metric,target,gainsDb,measured:after.map(x=>x[metric])}]};
    onProgress(1,'A/B 完成');return result;
  } finally {await fs.rm(tmp,{recursive:true,force:true})}
}
