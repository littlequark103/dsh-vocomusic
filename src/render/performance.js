import {number} from './audio.js';
import {musicPlaybackTrack,musicSourcePolicy} from '../source-policy.js';

// These are velocity curves, not articulation switches, envelope controls or timing randomization.
const attackScale={soft:.85,normal:1,firm:1.15};
const dynamicScale={even:.65,natural:1,wide:1.25};

// Adapt a temporary performance only. Never bake the result into the score or its hand-edited curves.
export function performanceTrack(t,id,inst,notices) {
  const policy=musicSourcePolicy(t);
  if(policy&&policy.instrument===id){
    const original=t;
    t=musicPlaybackTrack(t);
    const details=[original.notes.length!==t.notes.length&&`跳过 ${original.notes.length-t.notes.length} 个越界音或控制事件`,policy.ignorePitch&&'忽略弯音和尾音',policy.ignoreTuning&&'忽略整轨微调'].filter(Boolean);
    if(details.length)notices.push({track:t.id,engine:inst?.engine??id,notice:details.join(' · ')});
  }
  const {transpose=0,tuningCents=0,performance={}}=t;
  number(transpose,-24,24,'移调半音');
  if(!Number.isInteger(transpose))throw Error('移调须为整数半音');
  number(tuningCents,-100,100,'整轨调音（音分）');
  if(!performance||typeof performance!=='object'||Array.isArray(performance)||Object.keys(performance).some(k=>k!=='attack'&&k!=='dynamics'))
    throw Error('performance 只支持 attack 和 dynamics');
  const {attack='normal',dynamics='natural'}=performance;
  if(typeof attack!=='string'||!Object.hasOwn(attackScale,attack))throw Error('attack 应为 soft / normal / firm');
  if(typeof dynamics!=='string'||!Object.hasOwn(dynamicScale,dynamics))throw Error('dynamics 应为 natural / even / wide');
  const velocityMap=attack!=='normal'||dynamics!=='natural';
  if(!transpose&&!tuningCents&&!velocityMap)return t;
  if(t.kind==='audio'||t.clips?.length&&!t.notes?.length)throw Error('音频片段不支持乐谱移调、调音或力度映射');
  const preset=t.preset??inst?.preset??inst?.presets?.[0];
  if((transpose||tuningCents)&&(t.kind==='drums'||id==='salamander'||preset?.bank===128))
    throw Error('鼓组键位代表打击乐器，不支持整轨移调或调音');
  if(tuningCents&&id!=='builtin'&&!['sfz','sfizz'].includes(inst?.engine))
    throw Error(`${id} 当前宿主不支持整轨调音 tuningCents，请设为 0 或选用内置 / SFZ 旋律音源`);
  const changes=[];
  if(transpose)changes.push(`移调 ${transpose} 半音`);
  if(tuningCents)changes.push(`整轨调音 ${tuningCents} 音分`);
  if(velocityMap)changes.push(`attack=${attack} / dynamics=${dynamics} 仅映射音符力度，不切换奏法或控制包络`);
  if(t.clips?.length)changes.push('音频片段保持原样');
  notices.push({track:t.id,engine:inst?.engine??id,notice:changes.join(' · ')});
  if(!t.notes?.length||!transpose&&!velocityMap)return t;
  const switches=new Set(inst?.switches);
  const notes=t.notes.map(n=>{
    number(n.key,0,127,'原谱 MIDI');number(n.velocity,1,127,'原谱力度');
    if(!Number.isInteger(n.velocity)||!Number.isInteger(n.key))throw Error('音符须使用整数');
    // Keep known keyswitches intact and don't let a melody silently become a switch.
    if(switches.has(n.key))return n;
    const key=n.key+transpose;
    if(switches.has(key))throw Error(`${id} 移调后 MIDI ${key} 为奏法切换键，请调整音域`);
    const level=(80+(n.velocity-80)*dynamicScale[dynamics])*attackScale[attack];
    return {...n,key,velocity:Math.max(1,Math.min(127,Math.round(level)))};
  });
  return {...t,notes};
}
