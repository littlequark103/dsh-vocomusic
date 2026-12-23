// Shared score/preflight/render checks. No file access or rendering at edit time.
function fields(obj,allowed,label){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||![null,Object.prototype].includes(Object.getPrototypeOf(obj)))throw Error(`${label} 需要对象`);
  for(const key of Object.keys(obj))if(!allowed.includes(key)||obj[key]===undefined)throw Error(`${label} 不支持或缺少参数值：${key}`);
}
function range(v,min,max,label){
  if(!Number.isFinite(v)||v<min||v>max)throw Error(`${label} 应为 ${min} 到 ${max}`);
}
function eq(obj,label){
  fields(obj,['highpass','lowpass','bands'],label);
  for(const k of ['highpass','lowpass'])if(k in obj)range(obj[k],20,20000,`${label}.${k}`);
  if(obj.highpass>=obj.lowpass)throw Error(`${label} 的 highpass 必须小于 lowpass`);
  if(!('bands' in obj))return;
  if(!Array.isArray(obj.bands)||obj.bands.length>8)throw Error(`${label}.bands 最多 8 段均衡`);
  for(const band of obj.bands){
    fields(band,['hz','q','gainDb'],`${label}.bands`);
    range(band.hz,20,20000,`${label}.bands.hz`);
    range(band.q,.1,20,`${label}.bands.q`);
    range(band.gainDb,-24,24,`${label}.bands.gainDb`);
  }
}
export function validateRig(rig){
  if(rig==null)return false;
  fields(rig,['gate','pre','drive','amp','cabinet','post','outputDb'],'rig');
  if('gate' in rig){
    fields(rig.gate,['thresholdDb','attackMs','releaseMs'],'rig.gate');
    for(const [key,lo,hi] of [['thresholdDb',-96,0],['attackMs',.1,500],['releaseMs',1,5000]]){
      if(key in rig.gate)range(rig.gate[key],lo,hi,`rig.gate.${key}`);
    }
  }
  for(const key of ['pre','post'])if(key in rig)eq(rig[key],`rig.${key}`);
  if('drive' in rig)range(rig.drive,0,1,'rig.drive');
  if('amp' in rig&&!['clean','crunch','high-gain'].includes(rig.amp))throw Error('rig.amp 应为 clean / crunch / high-gain');
  if('cabinet' in rig&&!['1x12','4x12'].includes(rig.cabinet)){
    fields(rig.cabinet,['path'],'rig.cabinet（1x12 / 4x12 / {path}）');
    const {path}=rig.cabinet;
    if(typeof path!=='string'||path.length>1024||!/^.+\.wav$/i.test(path)||/[:\x00-\x1f]/.test(path)||
      path.split(/[\\/]/).some(p=>!p||p==='.'||p==='..'||/[. ]$/.test(p)))throw Error('rig.cabinet.path 须为工作区相对 WAV 路径');
  }
  if('outputDb' in rig)range(rig.outputDb,-60,12,'rig.outputDb');
  return Object.keys(rig).length>0;
}

// Overlap is forbidden only where a channel-wide bend could affect another key.
// Work on a sorted copy: raw renderer callers need not have used the editor.
export function validateSF2Pitch(track,preset=track.preset){
  const notes=track.notes??[];
  let active=false;
  for(const n of notes){
    if(n.tail_cents!=null)range(n.tail_cents,-1200,1200,'SF2 尾音');
    if(n.bend!=null){
      if(!Array.isArray(n.bend)||n.bend.length>4096)throw Error('SF2 弯音最多 4096 个控制点');
      let prev=-1;
      for(const p of n.bend){
        if(!Array.isArray(p)||p.length!==2||!Number.isInteger(p[0])||p[0]<=prev||p[0]>n.duration)throw Error('SF2 弯音须为音内递增的 [tick,音分]');
        range(p[1],-1200,1200,'SF2 弯音');prev=p[0];
      }
    }
    if(n.bend?.length&&n.tail_cents)throw Error(`${n.start} tick：SF2 弯音和非零尾音不可同时指定`);
    if(n.bend?.length||n.tail_cents)active=true;
  }
  if(!active)return false;
  if(track.kind==='drums'||preset?.bank===128)throw Error('SF2 鼓组不支持弯音或尾音');
  let end=0,bendEnd=0;
  for(const n of [...notes].sort((a,b)=>a.start-b.start)){
    const bent=n.bend?.length||n.tail_cents;
    if(n.start<(bent?end:bendEnd))throw Error(`${n.start} tick：SF2 弯音为通道级，弯音或尾音须为单声部，不可与其他音符重叠，请分轨`);
    if(bent)bendEnd=n.start+n.duration;
    end=Math.max(end,n.start+n.duration);
  }
  return true;
}
