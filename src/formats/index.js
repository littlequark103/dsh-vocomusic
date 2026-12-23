import path from 'node:path';
import {mkdir,mkdtemp,lstat,writeFile,copyFile,constants} from 'node:fs/promises';
import {check,midi,svip,lrc} from './codec.js';
import {validate,envelope,eventsOf} from './score.js';
import {musicxml} from './musicxml.js';
import {verifyExport} from './verify.js';
export {importScore} from './score.js';
export {research} from './research.js';
export {exportCapabilities} from './verify.js';

function safeName(text) {
  const base=Array.from(String(text).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1F]/g,'_')).slice(0,72).join('').trim().replace(/[ .]+$/,'');
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base)?'_'+base:base||'音乐工程';
}

async function checkBacking(file){
  check(typeof file==='string'&&/^[A-Za-z]:[\\/]/.test(file)&&!file.slice(2).includes(':')&&/\.(?:wav|mp3|flac|m4a|ogg)$/i.test(file),'伴奏需要本机音频绝对路径');
  const info=await lstat(file);
  check(info.isFile()&&info.size>0,'伴奏需要非空常规文件');
  return info;
}

// The host must supply a checked workspace backing, never an embedded path.
// SVIP3 uses absolute references: moving the folder still requires relinking.
export async function exportPortableSvip(p,{dir,name,backingPath}={}){
  check(path.isAbsolute(dir),'便携导出需要专用绝对目录');
  check(backingPath,'便携导出需要已核对的整曲伴奏，无伴奏请使用普通 SVIP3 导出');
  validate(p);
  const source=await checkBacking(backingPath);
  await mkdir(dir,{recursive:true});
  check((await lstat(dir)).isDirectory(),'输出位置不能是链接');
  const directory=await mkdtemp(path.join(dir,'SVIP3-'));
  const media='伴奏'+path.extname(backingPath).toLowerCase(),copy=path.join(directory,media);
  await copyFile(backingPath,copy,constants.COPYFILE_EXCL);
  const after=await checkBacking(backingPath),saved=await checkBacking(copy);
  check(source.size===saved.size&&source.size===after.size&&source.mtimeMs===after.mtimeMs&&source.ino===after.ino,'拷贝期间伴奏变动，未交付');
  const result=await writeScore(p,{dir:directory,name,format:'svip3',backingPath:copy,packaged:true});
  const instructions=path.join(directory,'重关联说明.txt');
  const note=`请整目录复制。SVIP3 使用绝对路径，不嵌入音频。移动或换机后，请在 X Studio 中核对伴奏来源，\r\n即使原文件仍可用，也应改为此目录的「${media}」。若需重新导入，从工程零点放置，避免重复播放。\r\n核对首拍、尾部和电平后另存新工程。仅附整曲伴奏，不含声库、原始素材或合成歌声。\r\n`;
  await writeFile(instructions,note,{flag:'wx'});
  result.files.push(copy,instructions);
  result.portable={directory,backingPath:copy,instructions,backingBytes:saved.size,relinkAfterMove:true};
  return result;
}

// The caller selects the directory. Neither embedded paths nor arbitrary file
// names can change it. Refuse overwriting even a previous export of our own.
export async function exportScore(p,{dir,format,name,backingPath='',versions,portable=false}={}) {
  check(path.isAbsolute(dir),'导出需要专用绝对目录');
  format=String(format).toLowerCase();
  if(format==='midi') format='mid';
  check(['mid','svip3','eamusic','json','txt','lrc','musicxml'].includes(format),'未知导出格式');
  check(typeof portable==='boolean'&&(!portable||format==='svip3'),'portable 仅适用于 SVIP3，须传布尔值');
  if(portable)return exportPortableSvip(p,{dir,name,backingPath});
  validate(p);
  return writeScore(p,{dir,format,name,backingPath,versions});
}

async function writeScore(p,{dir,format,name,backingPath,versions,packaged=false}){
  const target=path.join(dir,safeName(name??p.title)+'.'+format);
  const warnings=Array.isArray(p.warnings)?p.warnings.filter(s=>typeof s==='string'):[];
  if(['mid','musicxml','svip3'].includes(format)&&p.tracks.some(t=>t.notes.some(n=>n.phonemes||n.vocalCurves)))warnings.push('此格式不能完整携带 A2 逐音素与歌声参数曲线；请同时保留 EAMUSIC，听感以对应渲染为准。');
  if(p.tracks.some(t=>t.rig?.cabinet?.path))warnings.push('工程不嵌入用户箱体 IR，迁移时须保留相对路径。');
  if(['mid','musicxml','svip3'].includes(format)&&p.tracks.some(t=>t.rig))warnings.push('乐谱未包含音箱、箱体或效果处理链。');
  if(['mid','musicxml','svip3'].includes(format)&&p.tracks.some(t=>t.transpose||t.tuningCents||t.performance?.attack&&t.performance.attack!=='normal'||t.performance?.dynamics&&t.performance.dynamics!=='natural'))
    warnings.push('导出使用原谱，未烘入整轨移调、微调与演奏力度映射。保留 EAMUSIC 工程或另附渲染音频。');
  let data;
  switch(format) {
    case 'mid':
      data=midi(p);
      warnings.push('SMF 1：保留音符、歌词、速度、标记与近似 GM 乐器；不含音频、踏板、混音或手绘演唱参数。'); break;
    case 'svip3':
      if(backingPath)await checkBacking(backingPath);
      data=svip(p,target,backingPath,warnings);
      warnings.push('按 SVIP3 3.0.3 重建演唱轨，未知字段和片段布局不能无损往返；原音符时间未变时保留对应手调参数。新轨默认目标歌手洛天依，需在 X Studio 验听。');
      if(packaged)warnings.push('已复制整曲伴奏并引用副本。移动后须在 X Studio 重关联并复核同步；伴奏混音及效果未烘入。');
      else warnings.push(backingPath?'仅关联明确指定的整曲伴奏，未复制音频。伴奏轨的增益、声像、自动化及效果未烘入，请在 X Studio 复核。':'未嵌入伴奏；其他乐器或已有音频引用不自动写入。');
      break;
    case 'eamusic':
      data=JSON.stringify(envelope(p,versions));
      if(p.tracks.some(t=>t.clips.length || t.take?.path || t.externalVocal)) warnings.push('母工程不嵌入音频。迁移目录后请重新关联外部素材。'); break;
    case 'json':
      data=JSON.stringify(eventsOf(p));
      warnings.push('v1 事件谱不含音频、版本快照。旧版读取器可能合并同类轨、忽略变速和标记。'); break;
    case 'lrc': case 'txt':
      data=lrc(p);
      if(format==='txt') data=data.replace(/^\[[^\]]+\]/gm,'').trim()+'\r\n';
      warnings.push('按半拍以上气口、标点和行长自动断句；延音不重复字。'); break;
    case 'musicxml':
      data=musicxml(p);
      warnings.push('MusicXML 4.0 实响谱，采用升号拼写与精确时值；连音、休止排版须复核，未包含音频或演唱曲线。'); break;
  }
  const bytes=Buffer.byteLength(data);
  check(bytes>0&&bytes<=48*1024*1024,'导出数据为空或过大');
  await mkdir(dir,{recursive:true});
  check((await lstat(dir)).isDirectory(),'输出位置不能是链接');
  await writeFile(target,data,{flag:'wx'});
  const result={path:target,files:[target],format,bytes};
  if(format==='svip3') {
    result.verification=await verifyExport(p,target,backingPath);
    if(!result.verification.ok) warnings.unshift('SVIP3 回读未通过，请保留原工程并核对 verification；不可标记为通过。');
    warnings.push(...result.verification.limitations);
  }
  return {...result,warnings:[...new Set(warnings)]};
}
