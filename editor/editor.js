import {musicSilentKey} from '../source-policy.js'

// Persist the preferred ratio, not a temporary clamp when another panel opens.
const mwSplitKey='eac-music.editor.arrange-ratio.v1',mwDefaultSplit=.36;
export function musicEditorSplit(height,ratio){
  const min=92,detail=228,handle=12,room=Math.max(min+detail,Math.round(height)-handle);
  const max=room-detail,top=Math.max(min,Math.min(max,Math.round(room*ratio)));
  return {min,max,top,room,handle,bottom:room-top};
}
function MusicEditorPanes({map,children,t}){
  const root=React.useRef(null),moving=React.useRef(null);
  const [height,measure]=React.useState(0),[ratio,setRatio]=React.useState(()=>{
    try{const v=Number(localStorage.getItem(mwSplitKey));if(v>0&&v<1)return v;}catch{}
    return mwDefaultSplit;
  });
  React.useLayoutEffect(()=>{
    const el=root.current,read=()=>measure(el.clientHeight);read();
    const observer=new ResizeObserver(read);observer.observe(el);return ()=>observer.disconnect();
  },[]);
  const {min,max,top,room,handle,bottom}=musicEditorSplit(height,ratio);
  const clampTop=v=>Math.max(min,Math.min(max,Math.round(v)));
  function remember(value){
    setRatio(value);
    try{localStorage.setItem(mwSplitKey,String(value));}catch{} // private browsing
  }
  const reset=()=>remember(mwDefaultSplit);
  function start(e){
    if(e.button!==0||moving.current)return;
    e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
    moving.current={id:e.pointerId,y:e.clientY,top,ratio};
  }
  function move(e,end=false,cancel=false){
    const d=moving.current;if(!d||e.pointerId!==d.id)return;
    const px=clampTop(d.top+e.clientY-d.y),value=cancel||px===d.top?d.ratio:px/room;
    if(end)moving.current=null;
    if(end&&!cancel&&value!==d.ratio)remember(value);else setRatio(value);
  }
  function keyDown(e){
    const step=e.shiftKey?48:12;
    const value={ArrowUp:top-step,ArrowDown:top+step,Home:min,End:max}[e.key];
    if(value==null&&!['Enter',' '].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(value==null)reset();else if(min!==max)remember(clampTop(value)/room);
  }
  const label=t('调整编排与编辑区高度','Resize arrangement and editor');
  return h('div',{ref:root,className:'mwEdPanes',style:{gridTemplateRows:`${top}px ${handle}px ${bottom}px`}},map,
    h('div',{className:'mwEdSplit',role:'separator',tabIndex:0,'aria-orientation':'horizontal','aria-label':label,
      'aria-valuemin':min,'aria-valuemax':max,'aria-valuenow':top,'aria-valuetext':`${top} px / ${bottom} px`,
      title:label+t(' · 拖动或 ↑ ↓ 调整，双击或回车复位',' · Drag or ↑ ↓ to resize, double-click or Enter to reset'),
      onPointerDown:start,onPointerMove:e=>move(e),onPointerUp:e=>move(e,true),onPointerCancel:e=>move(e,true,true),
      onLostPointerCapture:e=>move(e,true,true),onKeyDown:keyDown,onDoubleClick:reset}),
    h('div',{className:'mwEdDetail'},children));
}

// A window is measured in score ticks, independent of the DOM width or tempo.
// Panning never shortens the last page or changes the edit grid's origin.
export function musicRollWindow(origin,length,total){
  const span=Math.min(total,length),max=total-span,left=Math.max(0,Math.min(max,Math.round(origin)));
  return {left,right:left+span,span,max};
}
// The selection can span many pages. Reveal its first requested note without
// treating the jump as page navigation (which would clear off-screen notes).
export function musicRollLocation(trackId,selected,request,span,total){
  if(!request?.token||request.track!==trackId||!Array.isArray(request.ids))return null;
  const wanted=new Set(request.ids);
  const first=selected.find(n=>wanted.has(n.id)); // selected is ordered by score time
  if(!first)return null;
  const {left}=musicRollWindow(first.start-span/4,span,total);
  return {left,key:first.key};
}
export function musicRollNoteStyle(track,n,selected){
  const silent=musicSilentKey(track,n);
  return {'data-silent':silent?'':undefined,fill:silent?'var(--sub)':selected?'var(--brand)':track.color,
    fillOpacity:silent?.35:selected?.42:.22+n.velocity/315,stroke:selected?'var(--brand)':silent?'var(--sub)':'var(--ink)',
    strokeWidth:selected?2.5:1,strokeDasharray:silent&&!selected?'3 2':undefined};
}
export function musicRollWheel(event,width,span){
  if(event.ctrlKey||event.metaKey||width<=0)return 0;
  const {deltaX:dx,deltaY:dy,deltaMode}=event;
  const delta=event.shiftKey?(Math.abs(dy)>Math.abs(dx)?dy:dx):Math.abs(dx)>Math.abs(dy)?dx:0;
  const pixels=delta*(deltaMode===1?20:deltaMode===2?width:1);
  return pixels?Math.sign(pixels)*Math.max(1,Math.round(Math.abs(pixels)*span/width)):0;
}
export function musicHeadTick(from,to,ratio){
  return Math.max(from,Math.min(to,Math.round(from+(to-from)*ratio)));
}
export function musicLuoMonitor(track,guideOnly,isLuoTrack){
  return track.kind==='vocal'&&!guideOnly&&!!isLuoTrack?.(track);
}
// The thumb shows the current window relative to the complete score. Keep a
// minimum target even for a one-bar view of a very long arrangement.
export function musicRollThumb(left,span,total){
  const width=Math.max(.04,span/total);
  return {width,start:total>span?(1-width)*left/(total-span):0};
}
function MusicRollNavigator({left,span,total,pan,where,t}){
  const dragging=React.useRef(null),max=total-span,{start,width}=musicRollThumb(left,span,total);
  const pct=v=>v*100+'%',label=t('水平平移钢琴窗','Pan piano roll');
  const tip=t('拖动滑块、按住鼠标中键平移，或按 Shift 滚轮。左右键移一拍，翻页键移一屏。','Drag the thumb, middle-drag or Shift+wheel. Arrows move one beat; Page Up/Down move one window.');
  function move(e){
    const d=dragging.current;if(!d||d.id!==e.pointerId)return;
    pan(musicHeadTick(0,max,(e.clientX-d.x)/d.travel));
  }
  function down(e){
    if(!max||e.button!==0||dragging.current)return;
    e.preventDefault();e.stopPropagation();const el=e.currentTarget,r=el.getBoundingClientRect();
    if(!r.width)return;
    const u=(e.clientX-r.left)/r.width,grab=u>=start&&u<=start+width?u-start:width/2;
    el.focus({preventScroll:true});el.setPointerCapture(e.pointerId);
    dragging.current={id:e.pointerId,x:r.left+grab*r.width,travel:(1-width)*r.width};move(e);
  }
  function end(e){if(dragging.current?.id===e.pointerId)dragging.current=null;}
  function key(e){
    const step=e.shiftKey?120:480;
    const to={ArrowLeft:left-step,ArrowRight:left+step,PageUp:left-span,PageDown:left+span,Home:0,End:max}[e.key];
    if(to!=null){e.preventDefault();e.stopPropagation();pan(to);}
  }
  return h('div',{className:'mwEdPan',title:tip},
    h('button',{type:'button','aria-label':t('左移一拍','Pan left one beat'),disabled:!left,onClick:()=>pan(left-480)},'◂'),
    h('div',{role:'slider',className:'mwEdPanTrack',tabIndex:max?0:-1,'aria-label':label,'aria-valuemin':0,'aria-valuemax':max,
      'aria-valuenow':left,'aria-valuetext':where(left),'aria-disabled':!max,'aria-orientation':'horizontal',onPointerDown:down,
      onPointerMove:move,onPointerUp:end,onLostPointerCapture:end,onPointerCancel:end,onKeyDown:key},
      h('span',{style:{left:pct(start),width:pct(width)}})),
    h('button',{type:'button','aria-label':t('右移一拍','Pan right one beat'),disabled:left===max,onClick:()=>pan(left+480)},'▸'),
    h('span',{className:'mwEdDim'},max?t('平移 · Shift + 滚轮','Pan · Shift + wheel'):t('已显示全曲','Full score')));
}

// Use half-open tick intervals, including notes sustained into the new page.
export function musicSelectionWindow(notes,picked,left,right){
  let first=Infinity,last=-Infinity,visible=0;
  for(const n of notes){
    const end=n.start+n.duration;
    if(n.start<right&&end>left)visible++;
    first=Math.min(first,n.start);last=Math.max(last,end);
  }
  const clear=notes.length?visible===0:!!picked&&(picked[1]<=left||picked[0]>=right);
  return {clear,hidden:notes.length-visible,first,last};
}

// Exact, possibly non-contiguous note selections take priority over a phrase.
// A sixteenth rest is a useful navigation boundary, not a change to the score.
export function musicLyricScope(notes,selected,left,right){
  const ordered=[...notes].sort((a,b)=>a.start-b.start||a.key-b.key);
  const phrases=[];
  for(const n of ordered){
    const prev=phrases.at(-1)?.at(-1);
    if(!prev||n.start-prev.start-prev.duration>=120)phrases.push([]);
    phrases.at(-1).push(n);
  }
  const ids=new Set(selected.map(n=>n.id)),exact=ordered.filter(n=>ids.has(n.id));
  const index=phrases.findIndex(ns=>exact.length?ns.includes(exact[0]):ns.at(-1).start+ns.at(-1).duration>left);
  const current=phrases[index],phrase=current&&(exact.length||current[0].start<right)?current:[];
  return {targets:exact.length?exact:phrase,phrase,prev:phrases[index<0?phrases.length-1:index-1],next:phrases[phrase.length?index+1:index]};
}

export function musicLyricChars(text){
  return Array.from(text.replace(/[\s，。！？；：、…“”‘’「」,.!?;:]/gu,'').replace(/[－—]/gu,'-'));
}
// Validate the complete operation against the *current* track before touching
// any note. In particular, never replace a note with a stale UI snapshot.
export function musicLyricPlan(track,targets,text){
  const chars=musicLyricChars(text);
  const result={count:chars.length,changes:[],review:0,pronunciation:0};
  const fail=(error,index)=>({...result,error,index,changes:[]});
  if(track.kind!=='vocal'||track.locked)return fail('locked');
  if(!targets.length||chars.length!==targets.length)return fail('length');
  const byId=new Map(targets.map((n,i)=>[n.id,i]));
  let previous,attached=false,seen=0;
  for(const n of [...track.notes].sort((a,b)=>a.start-b.start||a.key-b.key)){
    const i=byId.get(n.id),c=i==null?n.lyric:chars[i];
    const linked=attached&&previous.start+previous.duration===n.start;
    if(i!=null){
      const old=targets[i];
        if(i!==seen++||n.start!==old.start||n.lyric!==old.lyric||
          (old.duration!=null&&n.duration!==old.duration)||(old.key!=null&&n.key!==old.key))return fail('stale');
      if(c!==n.lyric){
        if(n.locked)return fail('locked',i);
        if(!/^[-\p{Script=Han}]$/u.test(c))return fail('character',i);
        if(c==='-'&&n.phonemes?.length)return fail('phonemes',i);
        if(c==='-'&&!linked)return fail('tie',i);
        if(n.hand||n.legacyFields?.length||n.xs||n.manualFields?.length||n.bend?.length||n.tail_cents!=null||Object.keys(n.vocalCurves||{}).length)result.review++;
        if(n.pinyin||n.consonant!=null||n.phonemes?.length)result.pronunciation++;
        result.changes.push({id:n.id,lyric:c});
      }
    }
    attached=c==='-'?linked:!!c?.trim();previous=n;
  }
  return seen===targets.length?result:fail('stale');
}
export function musicApplyLyrics(track,targets,text){
  const plan=musicLyricPlan(track,targets,text);
  if(plan.error)return plan;
  const changed=new Map(plan.changes.map(n=>[n.id,n.lyric]));
  for(const n of track.notes)if(changed.has(n.id))n.lyric=changed.get(n.id);
  return plan;
}

// Same implicit endpoints and tail shape as the score exporter, not a voice prediction.
export function musicPitchLine(n,bend=n.bend){
  const pts=bend?.slice()||[],d=n.duration;
  if(!pts.length&&n.tail_cents)return [[0,0],...Array.from({length:13},(_,i)=>[d*(.69+.31*i/12),n.tail_cents*(i/12)**2])];
  if(!pts.length||pts[0][0]>0)pts.unshift([0,0]);
  if(pts.at(-1)[0]<d)pts.push([d,0]);
  return pts;
}
function mwPitchAfter(pts,x){
  let l=0,r=pts.length;
  while(l<r){const i=(l+r)>>1;if(pts[i][0]<=x)l=i+1;else r=i;}
  return l;
}
function mwPitchAt(pts,x){
  const i=mwPitchAfter(pts,x),[a,y]=pts[i-1];
  if(x===a)return y;
  const [b,z]=pts[i];
  return y+(z-y)*(x-a)/(b-a);
}
// Overwrite only traversed ticks, including when the pen reverses direction.
// Guard samples preserve interpolation up to the tick either side of the cut.
function mwPitchSplice(pts,insert){
  const l=insert[0][0],r=insert.at(-1)[0];
  const before=pts.filter(([x])=>x<l),after=pts.filter(([x])=>x>r);
  if(before.length&&before.at(-1)[0]<l-1&&mwPitchAt(pts,l)!==insert[0][1])before.push([l-1,mwPitchAt(pts,l-1)]);
  if(after.length&&after[0][0]>r+1&&mwPitchAt(pts,r)!==insert.at(-1)[1])after.unshift([r+1,mwPitchAt(pts,r+1)]);
  return before.concat(insert,after);
}
// Pointer samples are absolute tick / MIDI cents. The trace stays sorted, so
// a single fast segment can be clipped at many note boundaries and rests.
export function musicPitchTrace(trace,point){
  const a=trace?.last;
  if(!a)return {points:[point],last:point};
  if(a[0]===point[0]&&a[1]===point[1])return trace;
  const insert=a[0]===point[0]?[point]:a[0]<point[0]?[a,point]:[point,a];
  return {points:mwPitchSplice(trace.points,insert),last:point};
}
function mwPitchSame(a,b){
  return a===b||((a?.length??0)===(b?.length??0)&&(!a?.length||a.every(([x,y],i)=>b[i][0]===x&&b[i][1]===y)));
}
// Match the render adapters. SF2 and sfizz bend the entire MIDI channel;
// the internal synthesizer and the legacy SFZ sampler pitch voices separately.
export function musicPitchMode(track,sfzEngine){
  if(track.kind==='vocal')return 'vocal';
  if(track.kind==='drums'||track.preset?.bank===128||track.instrument==='salamander')return 'drums';
  if(!['keys','bass','guitar','pad','bell'].includes(track.kind))return 'off';
  const src=track.instrument||'builtin';
  if(src==='builtin'||(src.startsWith('sfz-')&&sfzEngine==='legacy'))return 'poly';
  return /^sf[2z]-/.test(src)?'channel':'off';
}
// Both sides of every overlap, including notes held in from the previous page.
// The latest end suffices: every other active note was already marked on entry.
export function musicPitchOverlaps(notes){
  const ids=new Set();let end=-1,owner;
  for(const n of [...notes].sort((a,b)=>a.start-b.start)){
    if(n.start<end){ids.add(owner);ids.add(n.id);}
    if(n.start+n.duration>end){end=n.start+n.duration;owner=n.id;}
  }
  return ids;
}
export function musicPitchStroke(track,trace,erase=false,{sfzEngine,target,overlaps}={}){
  const mode=musicPitchMode(track,sfzEngine);
  const plan={track:track.id,mode,changes:new Map(),erase,locked:0,tail:0,outside:0,chord:0};
  if(mode==='off'||mode==='drums'||track.locked||!trace?.points.length)return {...plan,error:'locked'};
  if(mode!=='vocal')overlaps??=musicPitchOverlaps(track.notes);
  const pts=trace.points,first=pts[0][0],last=pts.at(-1)[0];
  for(const n of track.notes){
    const {id,key,start,duration}=n,end=start+duration;
    if(first>=end||last<start||(first<last&&last===start))continue;
    if(n.locked){plan.locked++;continue;}
    if(n.tail_cents){plan.tail++;continue;}
    if(erase&&!n.bend?.length)continue;
    if(overlaps?.has(id)&&(mode==='channel'||target!==id)){plan.chord++;continue;}
    const l=Math.max(first,start),r=Math.min(last,end);
    const path=[[l,mwPitchAt(pts,l)]];
    if(l<r){
      if(!erase)for(let i=mwPitchAfter(pts,l);i<pts.length&&pts[i][0]<r;i++)path.push(pts[i]);
      path.push([r,mwPitchAt(pts,r)]);
    }
    if(path.some(([,y])=>Math.abs(y-key*100)>1200)){plan.outside++;continue;}
    const insert=path.map(([x,y])=>[x-start,erase?0:y-key*100]);
    const line=musicPitchLine(n);
    if(erase&&mwPitchAt(line,l-start)===0&&mwPitchAt(line,r-start)===0&&!line.some(([x,y])=>x+start>=l&&x+start<=r&&y!==0))continue;
    let after=mwPitchSplice(line,insert);
    if(after.every(([,y])=>y===0)&&!n.bend?.some(([x])=>x+start<l||x+start>r))after=[];
    if(mwPitchSame(after,n.bend))continue;
    if(after.length>4096)return {...plan,changes:new Map(),error:'limit'};
    plan.changes.set(id,{id,key,start,duration,before:n.bend,after,review:!!(n.bend?.length||n.xs?.pitch?.length||n.manualFields?.includes('bend')||n.legacyFields?.includes('bend'))});
  }
  return plan;
}
// Check *all* targets before writing. Persistence may change revision or add
// provenance between two gestures: undo only bend, never replace whole notes.
export function musicPitchApply(track,plan,undo=false,sfzEngine){
  const mode=musicPitchMode(track,sfzEngine);
  if(plan.error||track.id!==plan.track||mode!==plan.mode||mode==='off'||mode==='drums'||track.locked||!plan.changes.size)return false;
  const overlaps=mode==='channel'?musicPitchOverlaps(track.notes):null;
  const notes=new Map(track.notes.map(n=>[n.id,n]));
  for(const c of plan.changes.values()){
    const n=notes.get(c.id);
    if(!n||n.locked||n.tail_cents||overlaps?.has(n.id)||n.key!==c.key||n.start!==c.start||n.duration!==c.duration||!mwPitchSame(n.bend,undo?c.after:c.before))return false;
  }
  for(const c of plan.changes.values()){
    const n=notes.get(c.id),bend=undo?c.before:c.after;
    if(bend?.length||(undo&&bend!==undefined))n.bend=structuredClone(bend);else delete n.bend;
  }
  return true;
}

// Transport updates are frequent. Only the playhead glyphs consume the clock;
// do not regenerate the score, grid and inspectors on every frame.
function MusicEditor({sid,p,selection,locateNotes,t,playheadTick,guideOnly=false,isLuoTrack,sfzEngine,...actions}){
  const current=React.useRef(actions);
  React.useLayoutEffect(()=>{current.current=actions;});
  const [clock]=React.useState(()=>React.createContext(null));
  const [scrub,setScrub]=React.useState(null);
  const lang=t('zh','en'),seek=!!actions.onSeekTick,audition=!!actions.auditionNote,menu=!!actions.onTrackMenu;
  const content=React.useMemo(()=>{
    const proxy=k=>(...args)=>current.current[k]?.(...args);
    return h(MusicEditorScore,{sid,p,selection,locateNotes,onLocated:proxy('onLocated'),t,clock,setScrub,guideOnly,isLuoTrack,sfzEngine,onTrackMenu:menu?proxy('onTrackMenu'):null,edit:proxy('edit'),send:proxy('send'),transportToggle:proxy('transportToggle'),
      loadVocalInfo:proxy('loadVocalInfo'),setSelection:proxy('setSelection'),onSeekTick:seek?proxy('onSeekTick'):null,auditionNote:audition?proxy('auditionNote'):null});
  },[clock,sid,p,selection,locateNotes,t,lang,seek,audition,guideOnly,isLuoTrack,menu,sfzEngine]);
  return h(clock.Provider,{value:scrub??playheadTick},content);
}
function MusicEditorHead({clock,from,to,flag,handle,label}){
  const tick=React.useContext(clock);
  if(!Number.isFinite(tick)||tick<from||tick>to)return null;
  const x=`${100*(tick-from)/(to-from)}%`;
  if(handle)return h('line',{x1:x,x2:x,y2:'100%',stroke:'transparent',strokeWidth:flag?16:10,pointerEvents:'stroke',
    'data-playhead':'',style:{cursor:'ew-resize'},onDoubleClick:e=>e.stopPropagation()},h('title',null,label));
  return h('g',{pointerEvents:'none','aria-hidden':true,fill:'var(--dsw-alias-state-error-primary)'},
    h('line',{x1:x,x2:x,y2:'100%',stroke:'var(--dsw-alias-state-error-primary)',strokeWidth:1.8}),
    flag&&h('svg',{x,width:12,height:10,overflow:'visible'},h('path',{d:'M-5 0H5V4L0 9L-5 4Z'})));
}
function MusicEditorScore({sid,p,edit,selection,setSelection,locateNotes,onLocated,send,transportToggle,t,clock,setScrub,onSeekTick,auditionNote,loadVocalInfo,guideOnly,isLuoTrack,onTrackMenu,sfzEngine}) {
  const {useState,useRef,useMemo,useLayoutEffect}=React;
  const [tab,setTab]=useState('roll'), [snap,setSnap]=useState(120), [draw,setDraw]=useState(false);
  const [origin,setOrigin]=useState(0), [zoom,setZoom]=useState(4), [clipId,setClip]=useState('');
  const [rollWidth,setRollWidth]=useState(800),panDrag=useRef(null);
  const [preview,show]=useState(null), [notice,tell]=useState(''), [scale,setScale]=useState(200);
  const drag=useRef(null),roll=useRef(null),lastHit=useRef(null);
  const located=useRef(null),rollGrid=useRef(null);
  const scrollRef=useRef(null),painted=useRef(new Map());
  const [pitchMode,setPitchMode]=useState('select'),[pending,setPending]=useState(null),[lastStroke,rememberStroke]=useState(null);
  const [lyricPopup,setLyricPopup]=useState(null);
  const clamp=(v,a,b)=>Math.max(a,Math.min(v,b)), uid=()=>crypto.randomUUID();
  const track=p.tracks.find(a=>a.id===selection?.track)||p.tracks[0];
  const vocal=track.kind==='vocal', audio=track.kind==='audio';
  const monitor=a=>musicLuoMonitor(a,guideOnly,isLuoTrack),listenOnly=monitor(track);
  const bendMode=musicPitchMode(track,sfzEngine),pitchable=bendMode!=='off'&&bendMode!=='drums';
  const painting=pitchable&&!listenOnly&&pitchMode!=='select';
  const overlaps=useMemo(()=>pitchable&&!vocal?musicPitchOverlaps(track.notes):null,[track.notes,p.revision,pitchable,vocal]);
  const pitchReason=bendMode==='drums'?t('鼓组按键触发鼓件，不支持音高画笔。','Drum notes trigger kit pieces. Pitch painting is unavailable.'):t('此音源不支持逐音弯音，可换用内置、SF2 或 SFZ。','This source cannot bend notes. Choose built-in, SF2 or SFZ.');
  const channelReason=t('通道弯音不能与其他音符重叠，请缩短或分轨。','Channel bends require isolated notes. Shorten or split the part.');
  const soloed=p.tracks.some(a=>a.solo&&!a.mute);
  const locked=!!track.locked||listenOnly, hue=track.color, bar=480*p.beats, total=p.bars*bar;
  const finePitch=pitchable||track.notes.some(n=>n.bend?.length||n.tail_cents);
  const view=audio && ['roll','pitch'].includes(tab)?'clips':!audio && (tab==='clips'||tab==='pitch'&&!finePitch)?'roll':tab;
  const {left,right,span,max}=musicRollWindow(origin,zoom*bar,total),startBar=Math.floor(left/bar);
  const quant=x=>Math.round(x/snap)*snap, percent=x=>`${x*100}%`, where=x=>`${Math.floor(x/bar)+1}.${1+Math.floor(x%bar/480)}.${x%480}`;
  const noteName=k=>['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][k%12]+(Math.floor(k/12)-1);
  const byTime=(a,b)=>a.start-b.start||a.key-b.key;
  const ids=useMemo(()=>new Set(selection?.track===track.id?selection.ids:[]),[track.id,selection]);
  const notes=useMemo(()=>track.notes.filter(n=>ids.has(n.id)).sort(byTime),[ids,track.notes,p.revision]);
  const silentCount=useMemo(()=>notes.filter(n=>musicSilentKey(track,n)).length,[notes,track]);
  const note=notes[0], frozen=locked||notes.some(n=>n.locked), clip=track.clips.find(c=>c.id===clipId)||track.clips[0];
  const picked=selection?.track===track.id?selection.range:null;
  const bounds=ns=>ns.reduce(([a,b],n)=>[Math.min(a,n.start),Math.max(b,n.start+n.duration)],[total,0]);
  const range=picked||(note?bounds(notes):[left,right]);
  const visibility=useMemo(()=>musicSelectionWindow(notes,picked,left,right),[notes,picked,left,right]);
  const head=(from,to,flag=false)=>h(MusicEditorHead,{clock,from,to,flag});
  const handle=(from,to,flag=false)=>onSeekTick&&h(MusicEditorHead,{clock,from,to,flag,handle:true,label:t('拖动红线定位','Drag playhead to seek')});
  const pageNotes=useMemo(()=>track.notes.filter(n=>n.start<right&&n.start+n.duration>left),[track.notes,p.revision,left,right]);
  const hasEdit=!!note&&!frozen;
  const msgMonitor=t('洛天依 · 歌声试听只读。请在 X Studio 修改并回录，或在首页设置开启导音后编辑。','Luo Tianyi · Listen only. Edit in X Studio and rebind, or enable guide tones in Settings to edit.');
  const msgLock=listenOnly?msgMonitor:t('请先解除轨道或音符锁定。','Unlock the track or notes first.');
  // Background persistence only changes revision; don't remount an active text field.
  const key=p.id+':'+track.id;
  const time=useMemo(()=>{
    const map=[{tick:0,bpm:p.bpm,s:0}];
    for(const c of p.tempo||[]){const a=map.at(-1);map.push({...c,s:a.s+(c.tick-a.tick)/(8*a.bpm)});}
    const find=(x,k)=>{let i=0,j=map.length;while(j-i>1){const m=(i+j)>>1;if(map[m][k]<=x)i=m;else j=m;}return map[i];};
    return {sec:x=>{const a=find(x,'tick');return a.s+(x-a.tick)/(8*a.bpm);},tick:s=>{const a=find(s,'s');return a.tick+(s-a.s)*a.bpm*8;}};
  },[p.tempo,p.bpm,p.revision]);
  const clipEnd=c=>Math.min(total,Math.round(time.tick(time.sec(c.start)+c.length)));
  const choose=(a,ns=[],r=null)=>{
    if(a.kind==='vocal'&&a.id!==track.id)setTab('roll');
    setSelection({track:a.id,ids:ns.map(n=>n.id),range:r});tell('');
  };
  const focus=x=>setOrigin(clamp(Math.floor(x/bar)*bar,0,max));
  function pan(tick){if(!drag.current&&!pending)setOrigin(clamp(Math.round(tick),0,max));}
  function navigate(tick,nextZoom=zoom){
    const {left:from,right:to}=musicRollWindow(tick,nextZoom*bar,total);
    if(musicSelectionWindow(notes,picked,from,to).clear||ids.size!==notes.length)choose(track);
    setOrigin(from);setZoom(nextZoom);
  }
  const chooseRange=(a,r)=>choose(a,a.notes.filter(n=>n.start<r[1]&&n.start+n.duration>r[0]),r);
  const selectClip=c=>{setClip(c.id);choose(track,[],[c.start,clipEnd(c)]);focus(c.start);};
  useLayoutEffect(()=>{
    const el=roll.current;if(!el||view!=='roll')return;
    const k=note?.key??pageNotes[0]?.key??(track.kind==='bass'?40:track.kind==='drums'?42:64);
    let height=el.clientHeight;
    el.scrollTop=Math.max(0,(127-k)*19-height/2+22);
    const observer=new ResizeObserver(()=>{const next=el.clientHeight;el.scrollTop+=(height-next)/2;height=next;setRollWidth(Math.max(1,el.clientWidth-51));});
    observer.observe(el);return ()=>observer.disconnect();
  },[view,track.id,p.id]);
  useLayoutEffect(()=>{
    if(!locateNotes?.token||located.current===locateNotes.token)return;
    const target=musicRollLocation(track.id,notes,locateNotes,span,total);
    if(target&&!audio){
      setTab('roll');setPitchMode('select');setDraw(false);setPending(null);setLyricPopup(null);
      setOrigin(target.left);
      // Changing tabs mounts the grid; the next layout pass can then scroll it.
      if(view!=='roll'||left!==target.left)return;
      const el=roll.current;
      if(!el)return;
      el.scrollTop=Math.max(0,(127-target.key)*19-el.clientHeight/2+22);
      el.scrollIntoView({block:'nearest',inline:'nearest'});
      rollGrid.current?.focus({preventScroll:true});
    }
    located.current=locateNotes.token;
    onLocated?.(locateNotes.token);
  },[locateNotes,track.id,notes,span,total,audio,view,left,onLocated]);
  useLayoutEffect(()=>{
    const el=roll.current;if(!el||view!=='roll')return;
    // React delegates wheel passively. Prevent duplicate native scrolling only
    // for horizontal gestures; ordinary wheel remains vertical pitch scroll.
    const wheel=e=>{
      const delta=musicRollWheel(e,el.clientWidth-51,span);
      if(!delta)return;
      e.preventDefault();e.stopPropagation();
      if(!drag.current&&!panDrag.current&&!pending)setOrigin(v=>clamp(clamp(v,0,max)+delta,0,max));
    };
    el.addEventListener('wheel',wheel,{passive:false});return ()=>el.removeEventListener('wheel',wheel);
  },[view,span,max,pending]);
  useLayoutEffect(()=>{setLyricPopup(null);lastHit.current=null;panDrag.current=null;},[key,sid,view,listenOnly]);
  useLayoutEffect(()=>{drag.current=null;show(null);tell('');setPending(null);setScrub(null);},[key,view,left,right,pitchMode,listenOnly]);
  useLayoutEffect(()=>{painted.current.clear();rememberStroke(null);setPitchMode('select');setDraw(false);setPending(null);},[key,sid,listenOnly,bendMode]);
  function change(label,mutate,allow=false){
    if(locked&&!allow){tell(msgLock);return false;}
    tell('');
    try{return edit(label,q=>{const a=q.tracks.find(a=>a.id===track.id);if(!a||q.id!==p.id||q.revision!==p.revision)throw Error(t('工程已更新，请重新选择。','Project changed. Select again.'));mutate(a,q);});}
    catch(e){tell(e.message);return false;}
  }
  function trackSet(a,k,v){
    if(monitor(a)&&!['mute','solo'].includes(k))return tell(msgMonitor);
    if(a.locked&&!['locked','mute','solo'].includes(k))return tell(msgLock);
    change(t('调整轨道','Track settings')+' · '+a.name,(_,q)=>{q.tracks.find(x=>x.id===a.id)[k]=v;},true);
  }
  function resize(n,d){
    if(n.bend?.length){const pts=new Map();for(const [x,y] of n.bend)pts.set(Math.round(x*d/n.duration),y);n.bend=Array.from(pts);}
    if(vocal)resizeMusicVoice(n,n.duration,d);
    if(n.consonant!=null)n.consonant=Math.min(n.consonant,d-1);
    n.duration=d;
  }
  // Check changed intervals only: older overlapping imports can still be repaired one note at a time.
  function collision(candidates,replaced){
    if(!candidates.length)return false;
    const changed=new Set(candidates.map(n=>n.id)),end=new Map(),touched=new Map();
    const merged=track.notes.filter(n=>!replaced?.has(n.id)).concat(candidates).sort(byTime);
    if(bendMode==='channel'){
      // Do not let moving/adding another note turn an existing bend into an invalid chord.
      let lastEnd=0,bentEnd=0,newEnd=0,newBentEnd=0;
      for(const n of merged){
        const bent=!!(n.bend?.length||n.tail_cents),to=n.start+n.duration,isNew=changed.has(n.id);
        if(n.start<(isNew?(bent?lastEnd:bentEnd):(bent?newEnd:newBentEnd))){tell(channelReason);return true;}
        lastEnd=Math.max(lastEnd,to);if(bent)bentEnd=Math.max(bentEnd,to);
        if(isNew){newEnd=Math.max(newEnd,to);if(bent)newBentEnd=Math.max(newBentEnd,to);}
      }
    }
    for(const n of merged){
      const lane=vocal?'voice':n.key,isNew=changed.has(n.id),to=n.start+n.duration;
      if(n.start<((isNew?end:touched).get(lane)||0)){
        tell(vocal?t('人声有重叠，请缩短音长或分轨。','Overlapping vocals. Shorten notes or use another track.'):t('同音高音符重叠。','Notes of the same pitch overlap.'));return true;
      }
      end.set(lane,Math.max(end.get(lane)||0,to));if(isNew)touched.set(lane,to);
    }
    return false;
  }
  function writeNotes(label,fn,ns=notes,allowLock=false){
    if(!ns.length)return;
    if(locked||(!allowLock&&ns.some(n=>n.locked)))return tell(msgLock);
    const lookup=new Map(),moved=[];
    ns.forEach((n,i)=>{
      const next={...n};fn(next,i);
      lookup.set(n.id,next);
      if(next.key!==n.key||next.start!==n.start||next.duration!==n.duration)moved.push(next);
    });
    if(collision(moved,new Set(moved.map(n=>n.id))))return false;
    change(label,a=>{a.notes=a.notes.map(n=>lookup.has(n.id)?structuredClone(lookup.get(n.id)):n).sort(byTime);});
  }
  function moveNotes(dt,dk,ns=notes){
    if(!ns.length||(!dt&&!dk))return;
    if(ns.some(n=>n.start+dt<0||n.start+dt+n.duration>total||n.key+dk<0||n.key+dk>127))return tell(t('移动超出工程或音域。','Move outside project or MIDI range.'));
    writeNotes(t('移动音符','Move notes'),n=>{n.start+=dt;n.key+=dk;},ns);
  }
  // Instrument context clicks pass only the hit; menus and Delete pass the exact selection.
  function removeTargets(targets){
    if(!targets.length)return false;
    if(locked||targets.some(n=>n.locked)){tell(msgLock);return false;}
    const remove=new Set(targets.map(n=>n.id));
    if(change(t('删除音符','Delete notes'),a=>{
      if(a.locked||monitor(a)||a.notes.some(n=>remove.has(n.id)&&n.locked))throw Error(msgLock);
      const kept=a.notes.filter(n=>!remove.has(n.id));
      if(a.notes.length-kept.length!==remove.size)throw Error(t('音符已变化，请重新选择。','Notes changed. Select again.'));
      a.notes=kept;
    })===false)return false;
    const remaining=notes.filter(n=>!remove.has(n.id));
    if(remaining.length!==notes.length)choose(track,remaining,remaining.length?picked:null);
    return true;
  }
  function removeNotes(){return removeTargets(notes);}
  function duplicate(){
    if(!hasEdit)return;const [a,b]=bounds(notes),d=Math.ceil((b-a)/snap)*snap;
    if(b+d>total)return tell(t('工程末尾空间不足。','Not enough space at end.'));
    const copies=notes.map(n=>({...structuredClone(n),id:uid(),start:n.start+d}));
    if(collision(copies))return;
    change(t('重复选段','Duplicate'),tr=>{tr.notes=tr.notes.concat(copies).sort(byTime);});
    choose(track,copies);if(a+d>=right)focus(a+d);
  }
  function toChat(){
    const text=t('乐谱选区','Score selection')+` · ${p.title} / ${track.name} · ${where(range[0])} – ${where(range[1])} · tick [${range.join(', ')}) · ${notes.length} `+t('音符','notes');
    const sample=notes.slice(0,16).map(n=>`${n.lyric||''}${noteName(n.key)}@${n.start}+${n.duration}`).join(' ');
    send(text+` · project=${p.id} track=${track.id}`+(sample?'\n'+sample+(notes.length>16?' …':''):'')+'\n');
  }
  // Only this component owns the gesture. No document listeners or writes on pointer moves.
  function gesture(e,read,update,finish,scrubbing=false){
    if(e.button!==0||drag.current||panDrag.current)return;
    e.preventDefault();e.stopPropagation();const el=e.currentTarget, rect=el.getBoundingClientRect();
    const sample=ev=>read(clamp((ev.clientX-rect.left)/rect.width,0,1),clamp((ev.clientY-rect.top)/rect.height,0,1));
    el.setPointerCapture(e.pointerId);
    const a=sample(e);drag.current={id:e.pointerId,a,sample,update,finish,x:e.clientX,y:e.clientY,moved:false,scrubbing};
    if(update)show(update(a,a,false));
  }
  function scrubHead(e,from,to){
    if(!onSeekTick||e.target.dataset?.playhead==null)return false;
    // Preview the red line in both views, seek the audio graph once on release.
    gesture(e,x=>musicHeadTick(from,to,x),(_,tick,moved)=>{if(moved)setScrub(tick);return null;},(_,tick,moved)=>{
      if(!moved)return;
      if(tick<left||tick>right)pan(tick-span/2);
      onSeekTick(tick);
    },true);
    return true;
  }
  function startPan(e){
    if(e.button!==1||pending||drag.current||panDrag.current||!max)return;
    e.preventDefault();e.stopPropagation();const el=e.currentTarget;el.setPointerCapture(e.pointerId);
    panDrag.current={id:e.pointerId,x:e.clientX,left,rate:span/Math.max(1,el.clientWidth-51)};
  }
  function movePan(e){
    const d=panDrag.current;if(d?.id===e.pointerId)pan(d.left+(d.x-e.clientX)*d.rate);
  }
  function endPan(e){if(panDrag.current?.id===e.pointerId)panDrag.current=null;}
  function endDrag(e,commit){
    const d=drag.current;if(!d||e.pointerId!==d.id)return;
    drag.current=null;show(null);if(d.scrubbing)setScrub(null);
    if(commit)d.finish(d.a,d.sample(e),d.moved);
  }
  const events={onPointerMove:e=>{const d=drag.current;if(d&&d.id===e.pointerId){if(Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)>3)d.moved=true;if(d.update)show(d.update(d.a,d.sample(e),d.moved));}},onPointerUp:e=>endDrag(e,true),onPointerCancel:e=>endDrag(e,false),onLostPointerCapture:e=>endDrag(e,false)};
  const button=(text,action,title,disabled=false,on=false,extra={})=>h('button',{type:'button',onClick:action,title:title||undefined,'aria-label':title||undefined,disabled,className:on?'mwEdOn':undefined,...extra},text);
  const row=(...children)=>h('div',{className:'mwEdRow'},...children);
  const hint=text=>h('span',{className:'mwEdDim'},text);
  const select=(v,values,fn,title,disabled=false)=>h('select',{value:v,onChange:e=>fn(e.target.value),title,'aria-label':title,disabled},...values.map(([k,s])=>h('option',{key:k,value:k},s)));
  function field(label,value,set,{min,max,step=1,width=77,disabled=false,text=false,limit,optional=false}={}){
    const initial=String(value??'');
    return h('label',{className:'mwEdField'},h('span',null,label),h('input',{
      key:key+':'+(note?.id||'')+':'+(clip?.id||'')+':'+initial,type:text?'text':'number',defaultValue:initial,disabled,min,max,step,maxLength:limit,style:{width},
      onKeyDown:e=>{if(e.nativeEvent.isComposing||e.keyCode===229)return;if(e.key==='Escape')e.currentTarget.value=initial;if(e.key==='Enter'||e.key==='Escape'){e.stopPropagation();e.currentTarget.blur();}},
      onBlur:e=>{const el=e.target,v=el.value.trim();if(v===initial)return;
        if(!text&&((!v&&!optional)||!el.validity.valid)){el.value=initial;tell(t('请输入范围内的数值。','Enter a value in range.'));return;}
        const result=set(text?v:v?Number(v):undefined);if(result===false)el.value=initial;}
    }));
  }
  const style=`
    .mwEd{--b:var(--dsw-alias-border-l1);--line:var(--dsw-alias-border-l2);--fg:var(--dsw-alias-label-primary);--sub:var(--dsw-alias-label-secondary);--base:var(--dsw-alias-bg-base);--bg:var(--dsw-alias-bg-layer-1);--bg2:var(--dsw-alias-bg-layer-2);--brand:var(--dsw-alias-brand-primary);--wash:color-mix(in srgb,var(--brand) 10%,var(--base));--hot:color-mix(in srgb,var(--brand) 62%,var(--fg));--ink:color-mix(in srgb,var(--hue) 52%,var(--fg));height:100%;min-height:0;min-width:0;overflow:auto;color:var(--fg);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;container:mwEdPane / inline-size;scrollbar-width:thin}
    .mwEd *{box-sizing:border-box;scrollbar-width:thin}.mwEd svg{display:block}.mwEd svg[data-grid]{touch-action:none;user-select:none;cursor:crosshair}
    .mwEd button,.mwEd input,.mwEd select{font:inherit;color:var(--fg);height:27px;line-height:1.25;border-radius:6px;background:var(--base);border:1px solid var(--b);padding:0 7px;max-width:100%;min-width:0;box-shadow:none}
    .mwEd button,.mwEd select{cursor:pointer;white-space:nowrap}.mwEd button:not(:disabled):hover,.mwEd select:hover{background:var(--bg2);border-color:var(--line)}.mwEd :disabled{opacity:.46;cursor:default}.mwEd input:focus,.mwEd button:focus-visible,.mwEd select:focus,.mwEd [tabindex]:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
    .mwEd button.mwEdOn{background:var(--wash);border-color:color-mix(in srgb,var(--brand) 38%,var(--b));color:var(--hot);font-weight:600}.mwEd button.mwEdName{background:transparent;text-align:left;border-color:transparent;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;flex:1;padding:0 3px;font-weight:550}
    .mwEdRow,.mwEd .mwEdTabs,.mwEd .mwEdRail{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.mwEdRow{padding:7px 10px}.mwEdRow+.mwEdRow{border-top:1px solid var(--b)}.mwEd .mwEdDim,.mwEdField span{font-size:11px;color:var(--sub)}.mwEd .mwEdSpacer{flex:1}.mwEd .mwEdField{display:inline-flex;align-items:center;gap:5px;margin-right:4px}.mwEdField input{font-variant-numeric:tabular-nums}.mwEdField input[type=number]{padding:0 3px 0 6px}
    .mwEdPanes{height:100%;display:grid;grid-template-columns:minmax(0,1fr)}
    .mwEd .mwEdMap,.mwEd .mwEdDetail{min-height:0;min-width:0;overflow:auto;background:var(--base)}
    .mwEdDetail{display:flex;flex-direction:column}.mwEdDetail>*{flex:none}
    .mwEdSplit{display:grid;place-items:center;cursor:row-resize;touch-action:none;user-select:none;background:var(--bg2);border-block:1px solid var(--line)}
    .mwEdSplit:before{content:'';width:60px;height:4px;border-block:1px solid var(--sub)}
    .mwEdSplit:is(:hover,:active,:focus-visible){background:var(--wash);border-color:var(--brand)}.mwEdSplit:is(:hover,:active,:focus-visible):before{border-color:var(--brand)}
    .mwEd .mwEdLane{display:grid;grid-template-columns:clamp(180px,23%,258px) minmax(145px,1fr);align-items:stretch;min-width:325px;border-bottom:1px solid var(--b)}
    .mwEd .mwEdRail{position:sticky;left:0;z-index:1;background:var(--bg);flex-wrap:nowrap;padding:3px 8px;gap:3px;border-right:1px solid var(--line)}
    .mwEdRail button:not(.mwEdName){height:23px;padding:0 5px;min-width:23px;font-size:11px}.mwEdLane[data-active],.mwEdLane[data-active] .mwEdRail{background:var(--wash)}.mwEdLane[data-active] .mwEdName{color:var(--hot)}
    .mwEd .mwEdRail button[data-mix-switch],.mwEd .mwEdTools button{font-weight:700;border-color:var(--line)}
    .mwEd .mwEdRail button[data-mix-switch=mute]{--switch:var(--dsw-alias-state-error-primary)}
    .mwEd .mwEdRail button[data-mix-switch][aria-pressed=true],.mwEd .mwEdTools button[aria-pressed=true]{background:var(--switch,var(--brand));color:var(--base);border-color:var(--switch,var(--brand));text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:2px}
    .mwEd .mwEdGrid{display:flex;flex-wrap:wrap;align-items:center}.mwEd .mwEdGrid>.mwEdRow{min-width:0;flex:1 1 340px}
    .mwEd .mwEdTools{display:flex;flex-wrap:wrap;gap:3px;align-items:center;padding:4px 0 4px 6px}.mwEd .mwEdTools button{display:flex;align-items:center;gap:4px;flex-shrink:0}
    .mwEd .mwEdTabs strong[aria-haspopup]{cursor:context-menu}
    .mwEd .mwEdTools+span{white-space:normal}.mwEd .mwEdReview{background:var(--wash);color:var(--fg)}
    .mwEd .mwEdListen{background:var(--wash);border-left:3px solid var(--brand);padding:4px 9px;font-weight:550}
    .mwEd .mwEdPan{display:flex;align-items:center;gap:6px;padding:1px 6px;background:var(--bg);user-select:none}
    .mwEd .mwEdPan button{height:20px;min-width:22px;padding:0 4px;line-height:1}
    .mwEd .mwEdPanTrack{height:20px;position:relative;flex:1;touch-action:none;cursor:pointer}
    .mwEd .mwEdPanTrack:before,.mwEd .mwEdPanTrack span{content:'';position:absolute;inset:5px 0;background:var(--bg2);border:1px solid var(--line);border-radius:5px}
    .mwEd .mwEdPanTrack span{inset-block:3px;background:color-mix(in srgb,var(--brand) 34%,var(--base));border-color:var(--brand);cursor:grab}
    .mwEd .mwEdPanTrack:active,.mwEd .mwEdPanTrack:active span{cursor:grabbing}.mwEd .mwEdPanTrack[aria-disabled=true]{opacity:.5;pointer-events:none}
    .mwEd [data-paint] [data-note]{cursor:crosshair!important}
    .mwEd .mwEdMapHead{position:sticky;top:0;background:var(--bg);z-index:2;color:var(--sub);font-size:11px;font-weight:550}.mwEd .mwEdSwatch{width:4px;height:24px;border-radius:2px;flex:none}
    .mwEd .mwEdTabs{padding:6px 9px;gap:3px;background:var(--bg);border-bottom:1px solid var(--b)}.mwEdTabs button{background:transparent;border-color:transparent}.mwEdTabs button.mwEdOn{border-color:var(--line);background:var(--base)}.mwEd .mwEdHint{padding:6px 10px;color:var(--sub);font-size:11px}.mwEd .mwEdWarn{padding:5px 10px;color:var(--dsw-alias-state-error-primary);font-size:12px;overflow-wrap:anywhere}
    .mwEd .mwEdRoll{overflow:auto;flex:1 0 112px;min-height:112px;background:var(--base);position:relative;border-block:1px solid var(--line)}.mwEd .mwEdKeys{position:sticky;left:0;z-index:1;background:var(--bg);border-right:1px solid var(--line);flex:none}.mwEd .mwEdRuler{position:sticky;top:0;z-index:2;display:flex;background:var(--bg);border-bottom:1px solid var(--line);height:23px}.mwEd .mwEdRuler>span{position:sticky;left:0;z-index:1;background:var(--bg);width:51px;flex:none;text-align:center;color:var(--sub);padding-top:3px;font-size:11px}
    .mwEd .mwEdTabs,.mwEd .mwEdRow{padding:4px 8px;gap:4px}.mwEd .mwEdTabs,.mwEd .mwEdGrid>.mwEdRow{flex-wrap:nowrap;overflow-x:auto}.mwEd .mwEdTabs>*,.mwEdGrid>.mwEdRow>*{flex-shrink:0;white-space:nowrap}
    .mwEd .mwEdTabs strong{min-width:0;max-width:20%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--ink);padding-inline:6px;border-left:3px solid var(--hue)}
    .mwEd button,.mwEd select,.mwEd input{border-radius:4px;height:25px}.mwEd .mwEdFoot{background:var(--bg);max-height:30%;overflow:auto}.mwEdFoot>.mwEdDim{padding-inline:8px}
    .mwEd .mwEdMix{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;padding:14px}.mwEd .mwEdMix label{display:grid;grid-template-columns:65px 1fr 66px;align-items:center;gap:4px}.mwEd .mwEdMix output{text-align:right;font-size:11px}.mwEd .mwEdMix input{width:100%;height:18px;accent-color:var(--brand);padding:0;cursor:pointer}.mwEd .mwEdCurve{margin:4px 10px 0;overflow:hidden;border-radius:8px;border:1px solid var(--b);background:var(--base);position:relative}.mwEd .mwEdClip{border-left:3px solid var(--hue);border-radius:5px;background:var(--bg);padding:6px 10px;display:flex;align-items:center;gap:8px}.mwEd .mwEdClip strong{flex:1;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}.mwEd .mwEdClipList{display:grid;gap:5px;max-height:150px;overflow:auto;padding:8px}.mwEd .mwEdClip[data-active]{background:var(--wash)}
    .mwEd .mwEdMix{display:flex;align-items:stretch;gap:6px;overflow:auto;padding:10px;flex:1 0 155px}
    .mwEd .mwEdMix label{display:flex;flex:1 0 69px;flex-direction:column;justify-content:space-between;align-items:center;gap:6px;padding:7px 3px;background:var(--bg);border:1px solid var(--b);border-radius:7px;font-size:12px}
    .mwEd .mwEdMix label[data-control=master]{border-top:3px solid var(--brand)}.mwEd .mwEdMix input[aria-orientation=vertical]{writing-mode:vertical-lr;direction:rtl;flex:1;min-height:80px;width:28px;cursor:ns-resize;touch-action:none}
    .mwEd .mwEdMix label[data-control=pan] input{max-width:100px}.mwEd .mwEdMix output{font-variant-numeric:tabular-nums;white-space:nowrap}
    @container mwEdPane (max-width:620px){.mwEd .mwEdRow,.mwEd .mwEdTabs{padding:4px;gap:3px}.mwEd .mwEdRail{padding:3px}.mwEd .mwEdField{gap:3px}.mwEd .mwEdWide{display:none}.mwEd .mwEdLane{grid-template-columns:156px minmax(138px,1fr);min-width:294px}.mwEd button,.mwEd select{padding-inline:5px}}
  `;
  const overview=useMemo(()=>{
    const stride=Math.max(1,2**Math.ceil(Math.log2(p.bars/12)));
    const grid=Array.from({length:Math.ceil(p.bars/stride)},(_,i)=>h('line',{key:i,x1:percent(i*stride/p.bars),x2:percent(i*stride/p.bars),y1:0,y2:'100%',stroke:'var(--b)'}));
    const lanes=p.tracks.map(a=>{
      let lo=127,hi=0;for(const n of a.notes){lo=Math.min(lo,n.key);hi=Math.max(hi,n.key);}
      let path='',silent='';for(const n of a.notes){
        const y=hi===lo?18:30-24*(n.key-lo)/(hi-lo),segment=`M${(n.start*1200/total).toFixed(1)} ${y.toFixed(1)}h${Math.max(1,n.duration*1200/total).toFixed(1)}`;
        if(musicSilentKey(a,n))silent+=segment;else path+=segment;
      }
      return h('g',{key:a.id,style:{opacity:(a.mute||soloed&&!a.solo) ? .35 : 1}},grid,
        h('svg',{width:'100%',height:36,viewBox:'0 0 1200 36',preserveAspectRatio:'none',fill:'none',strokeWidth:3,strokeLinecap:'round'},h('path',{d:path,stroke:a.color}),silent&&h('path',{d:silent,stroke:'var(--sub)'})),
        ...a.clips.map(c=>h('rect',{key:c.id,x:percent(c.start/total),width:percent((clipEnd(c)-c.start)/total),y:5,height:26,rx:3,fill:a.color,fillOpacity:.36,stroke:a.color},h('title',null,c.name))));
    });
    return {stride,grid,lanes};
  },[p,p.revision,time]);
  function overviewDrag(e,a,ruler=false){
    if(e.button!==0)return;
    if(scrubHead(e,0,total))return;
    const get=(u,v)=>{const x=Math.min(u,v),y=Math.max(u,v);return [Math.min(x,total-snap),Math.min(total,Math.max(x+snap,y))];};
    gesture(e,x=>clamp(quant(x*total),0,total),(u,v,m)=>m?{type:'map',id:a.id,r:get(u,v)}:null,(u,v,m)=>{
      const at=Math.min(u,total-1);
      if(!m&&ruler&&onSeekTick){if(at<left||at>=right)focus(at);onSeekTick(at);return;}
      focus(m?Math.min(u,v):at);
      if(m)chooseRange(a,get(u,v));
      else {const c=a.clips.find(c=>c.start<=at&&clipEnd(c)>at);setClip(c?.id||'');choose(a,[],c?[c.start,clipEnd(c)]:null);}
    });
  }
  // Only the owner of the menu chooses the target track. Never seek, change
  // the selection, or toggle a mixer button as a side effect of opening it.
  function trackMenuProps(a){
    if(!onTrackMenu)return {};
    const open=(e,x,y)=>{
      e.preventDefault();e.stopPropagation();
      if(drag.current||panDrag.current||e.repeat)return;
      setLyricPopup(null);onTrackMenu(a.id,x,y);
    };
    return {onContextMenu:e=>open(e,e.clientX,e.clientY),onKeyDown:e=>{
      if(e.key!=='ContextMenu'&&!(e.shiftKey&&e.key==='F10'))return;
      const box=e.target.getBoundingClientRect();open(e,box.left+box.width/2,box.bottom);
    }};
  }
  const menuHint=onTrackMenu?t(' · 右键查看轨道菜单',' · Right-click for track menu'):'';
  function map(){
    const r=preview?.type==='map'?preview.r:picked||(note?bounds(notes):null);
    const windowRect=h('rect',{x:percent(left/total),width:percent(span/total),height:'100%',fill:'var(--brand)',fillOpacity:.055,stroke:'var(--brand)',strokeOpacity:.4});
    return h('div',{className:'mwEdMap'},
      h('div',{className:'mwEdLane mwEdMapHead'},h('div',{className:'mwEdRail'},t('编排','Arrange'),h('span',{className:'mwEdSpacer'}),`${p.tracks.length} × ${p.bars} `+t('小节','bars')),
        h('svg',{width:'100%',height:p.markers?.length?38:23,'data-grid':'',onPointerDown:e=>overviewDrag(e,track,true)},overview.grid,windowRect,
          ...overview.grid.map((_,i)=>h('text',{key:i,x:percent(i*overview.stride/p.bars),dx:4,y:15,fontSize:10,fill:'var(--sub)'},1+i*overview.stride)),
          ...(p.markers||[]).filter((m,i,ms)=>!i||m.tick-ms[i-1].tick>total/16).map((m,i)=>h('text',{key:'m'+i,x:percent(m.tick/total),dx:3,y:31,fontSize:10,fill:'var(--hot)'},m.name.slice(0,6))),handle(0,total,true),head(0,total,true))),
      ...p.tracks.map((a,i)=>{
        const active=track.id===a.id;
        const status=a.mute?t('已静音','Muted'):a.solo?t('独奏中','Solo'):soloed?t('其他轨独奏，本轨静音','Silent while other tracks solo'):'';
        const toggle=(k,txt,title)=>button(txt,()=>trackSet(a,k,!a[k]),a.name+' · '+title+' · '+(a[k]?t('已开启','On'):t('已关闭','Off'))+(status?' / '+status:''),false,!!a[k],{'aria-pressed':!!a[k],'data-mix-switch':k==='locked'?undefined:k});
        return h('div',{key:a.id,className:'mwEdLane','data-active':active?'':undefined,...trackMenuProps(a)},
          h('div',{className:'mwEdRail'},h('i',{className:'mwEdSwatch',style:{background:a.color}}),
            button(String(i+1).padStart(2,'0')+'  '+a.name,()=>{choose(a);setClip('');if(a.kind==='vocal'){setTab('roll');if(!a.notes.some(n=>n.start<right&&n.start+n.duration>left)&&a.notes.length)focus(a.notes.reduce((x,n)=>Math.min(x,n.start),total));}},a.name+' · '+a.kind+menuHint,false,false,{className:'mwEdName','aria-pressed':active,'aria-haspopup':onTrackMenu?'menu':undefined}),
            toggle('mute','M',t('静音','Mute')),toggle('solo','S',t('独奏','Solo')),monitor(a)?h('span',{className:'mwEdDim',title:msgMonitor},t('只读','View')):toggle('locked',h('svg',{width:12,height:12,viewBox:'0 0 16 16',stroke:'currentColor',strokeWidth:1.5,fill:'none'},h('path',{d:'M3 7h10v7H3z '+(a.locked?'M5 7V5a3 3 0 016 0v2':'M5 7V5a3 3 0 016 0')})),t('锁定轨道','Lock track'))),
          h('svg',{width:'100%',height:36,'data-grid':'',onPointerDown:e=>overviewDrag(e,a)},overview.lanes[i],windowRect,
            r&&(preview?.type==='map'?a.id===preview.id:active)&&h('rect',{x:percent(r[0]/total),width:percent((r[1]-r[0])/total),height:36,fill:'var(--brand)',fillOpacity:.22,stroke:'var(--brand)'}),
            status&&h('text',{x:6,y:22,fill:'var(--fg)',stroke:'var(--base)',strokeWidth:3,paintOrder:'stroke',fontSize:11,fontWeight:700,pointerEvents:'none'},status),handle(0,total),head(0,total)));
      }));
  }
  function commitPitch(plan,undo=false){
    const label=undo?t('撤销上笔音高','Undo pitch stroke'):plan.erase?t('局部擦除音高','Erase pitch'):t('绘制音高','Draw pitch');
    if(change(label,a=>{
      if(!musicPitchApply(a,plan,undo,sfzEngine))throw Error(t('音符、音源或锁定状态已改变，未覆盖当前音高。','Notes, source or locks changed. Pitch was not overwritten.'));
    })===false)return;
    for(const c of plan.changes.values()){
      if(undo)painted.current.delete(c.id);else painted.current.set(c.id,c.after);
    }
    rememberStroke(undo?null:plan);setPending(null);
    const skipped=[];
    if(plan.locked)skipped.push(t(`锁定 ${plan.locked} 音`,`${plan.locked} locked`));
    if(plan.tail)skipped.push(t(`尾音 ${plan.tail} 音（先清零）`,`${plan.tail} with tail (reset first)`));
    if(plan.outside)skipped.push(t(`超出 ±12 半音 ${plan.outside} 音`,`${plan.outside} outside ±12 semitones`));
    if(plan.chord&&bendMode==='channel')skipped.push(t(`重叠 ${plan.chord} 音，请分轨`,`${plan.chord} overlapping notes; split tracks`));
    if(skipped.length&&!undo)tell(t('已跳过：','Skipped: ')+skipped.join(' · '));
  }
  function paintPitch(e){
    if(locked)return tell(msgLock);
    if(pending)return tell(t('先确认或取消上一笔。','Confirm or cancel the pending stroke first.'));
    let trace;
    const source={...track,notes:pageNotes};
    const target=e.target.dataset?.note||(notes.length===1?note.id:null);
    const stroke=(_,b)=>{
      trace=musicPitchTrace(trace,b);
      return {type:'pitch',last:b,plan:musicPitchStroke(source,trace,pitchMode==='erase',{sfzEngine,target,overlaps})};
    };
    gesture(e,(x,y)=>[Math.round(left+x*span),Math.round((127.5-y*128)*100)],stroke,(a,b)=>{
      const {plan}=stroke(a,b);
      tell('');
      if(plan.error)return tell(t('单音最多 4096 个点，本笔未写入。','4096 points per note. Stroke not applied.'));
      if(!plan.changes.size&&plan.chord)return tell(bendMode==='channel'?channelReason:t('和弦请从目标音符上起笔，或先单选该音符。','Start on the desired chord note or select it first.'));
      if(!plan.changes.size)return tell(plan.locked?msgLock:plan.tail?t('请先在音符属性中把尾音设为 0。','Set tail cents to zero in note properties first.'):plan.outside?t('请在原音高上下 12 个半音内绘制。','Draw within 12 semitones of the note.'):t('本笔未改变音高。','No pitch changes.'));
      const review=[...plan.changes.values()].filter(c=>c.review&&(!painted.current.has(c.id)||!mwPitchSame(c.before,painted.current.get(c.id)))).length;
      if(review)setPending({...plan,review});else commitPitch(plan);
    });
  }
  function pitchTools(){
    const tool=(id,label,path,title)=>{
      const selected=id==='note'?draw:!draw&&pitchMode===id;
      const unavailable=!pitchable&&(id==='paint'||id==='erase');
      return button(h(React.Fragment,null,h('svg',{width:14,height:14,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinejoin:'round','aria-hidden':true},h('path',{d:path})),label),
        ()=>{setDraw(id==='note');setPitchMode(id==='note'?'select':id);},unavailable?pitchReason:title,unavailable||locked&&id!=='select',selected,{'aria-pressed':selected,'aria-label':label});
    };
    return h('div',{className:'mwEdTools',role:'group','aria-label':t('钢琴卷帘工具','Piano roll tools')},
      tool('select',t('选择','Select'),'M3 2l10 6-5 1-2 5Z',vocal?t('双击或 F2 改字 · 右键填词或删除选中音符 · Ctrl+L 批量填词','Double-click or F2 to edit · Right-click for lyrics or to delete selected notes · Ctrl+L for batch lyrics'):t('拖动框选，右键只删点中的音符','Drag to select. Right-click deletes only the clicked note.')),
      tool('note',t('音符画笔','Note pencil'),'M2 14l1-4 9-9 3 3-9 9Z M10 3l3 3',t('点击空白处写音符，拖动指定时长，Esc 退出','Click empty space to add a note or drag to set length. Esc exits.')),
      bendMode!=='drums'&&tool('paint',t('音高画笔','Pitch pen'),'M1 10C4 10 4 2 7 6S11 15 15 5',t('跨音符连续画音高，松开写入，Esc 取消','Draw pitch across notes. Release to apply; Esc cancels.')),
      bendMode!=='drums'&&tool('erase',t('擦除音高','Erase pitch'),'M6 14l-5-5 8-8 6 6-7 7H6Zm-1-9 6 6M8 14h7',t('只把划过的音高还原到谱面，不删除音符','Reset only the swept pitch to the score, without deleting notes.')),
      lastStroke&&button(t('撤销上笔','Undo stroke'),()=>commitPitch(lastStroke,true),t('仅撤销最后一笔音高，不影响其他编辑','Undo the last pitch stroke only'),locked||!!pending));
  }
  function gridBar(){
    return row(button('‹',()=>navigate(left-span),t('上一页','Previous page'),!left),
      field(t('起始小节','Bar'),startBar+1,n=>navigate((n-1)*bar),{min:1,max:max/bar+1,width:63}),
      button('›',()=>navigate(left+span),t('下一页','Next page'),right===total),
      select(zoom,[1,2,4,8,16].map(n=>[n,n+t(' 小节',' bars')]),x=>navigate(left,+x),t('可见范围','Visible span')),
      select(snap,[[480,'1/4'],[240,'1/8'],[160,'1/8 T'],[120,'1/16'],[80,'1/16 T'],[60,'1/32'],[40,'1/32 T'],[30,'1/64'],[1,t('自由','Free')]],x=>setSnap(+x),t('吸附网格','Snap grid')),
      view==='roll'&&button(t('选本页','Select page'),()=>chooseRange(track,[left,right])),
      hint(vocal&&view==='roll'?t('白线：谱面音高，非 AI 预测','White: score pitch, not AI prediction'):view==='roll'&&!pitchable?pitchReason:`${where(left)} – ${where(right)}`));
  }
  function openLyric(hit,kind='quick',event){
    if(!vocal||!hit||view!=='roll')return;
    if(locked||hit.locked&&kind==='quick')return tell(msgLock);
    const keep=kind!=='quick'&&ids.has(hit.id)&&notes.length>1;
    setDraw(false);setPitchMode('select');
    if(!keep)choose(track,[hit]);
    if(hit.start<left||hit.start>=right)focus(hit.start);
    setLyricPopup({key,kind,id:hit.id,selectedIds:keep?notes.map(n=>n.id):[hit.id],
      point:event&&kind==='menu'?{x:event.clientX,y:event.clientY}:null});
  }
  function lyricOverlay(){
    if(listenOnly||!vocal||view!=='roll'||!lyricPopup||lyricPopup.key!==key)return null;
    const apply=(targets,text)=>change(t('修改歌词','Edit lyrics'),a=>{
      const result=musicApplyLyrics(a,targets,text);
      if(result.error)throw Error(result.error==='locked'?msgLock:t('歌词目标已变化，请重新选择。','Lyrics changed. Select again.'));
    });
    const draftKey=JSON.stringify([sid,p.id,track.id,lyricPopup.id]);
    return h(MusicEditorLyrics,{key:draftKey,draftKey,track,popup:lyricPopup,roll,openLyric,apply,removeTargets,t,close:()=>setLyricPopup(null)});
  }
  function noteInspector(){
    if(listenOnly)return h('div',{className:'mwEdHint'},note?[note.lyric,note.pinyin,noteName(note.key),where(note.start),note.duration+' tick',notes.length>1?t(`选中 ${notes.length} 音`,`Selected ${notes.length}`):null].filter(Boolean).join(' · '):t('选择音符查看歌词与音高。可框选、点音、平移、拖动红线定位。','Select notes for lyrics and pitch. Drag the playhead to seek.'));
    if(painting&&view==='roll')return h('div',{className:'mwEdHint'},vocal?t('白线是谱面音高，不是 AI 预测。拖动可跨音，跳过休止、锁定和非零尾音。Esc 取消。','White line: score pitch, not AI. Drag across notes; rests, locks and nonzero tails are skipped. Esc cancels.'):
      t('白线为谱面音高。拖动绘制或擦除，Esc 取消。','White line: score pitch. Drag to draw or erase; Esc cancels. '),!vocal&&(bendMode==='channel'?channelReason:t('和弦请从目标音符上起笔，或先单选该音符。','For chords, start on the target note or select it first.')));
    if(draw&&view==='roll'&&!locked)return h('div',{className:'mwEdHint'},t('音符画笔：点空白处写入，左右拖动指定音长，Esc 退出。','Note pencil: click empty space to add, drag horizontally to set length. Esc to exit.'));
    const rightTip=vocal?t('右键填词或删除选中音符','Right-click for lyrics or to delete selected notes'):t('右键只删点中的音符','Right-click to delete only the clicked note');
    if(!note)return h('div',{className:'mwEdHint'},t('双击添加音符，拖动框选，Shift 加选。拖音符右缘改变时长，方向键微调。','Double-click to add. Drag to select, Shift to extend. Drag the right edge to resize. Arrow keys nudge. '),!locked&&rightTip);
    function attr(label,k,min,max,optional=false,disabled=false){return field(label,note[k],v=>writeNotes(label,n=>{if(k==='duration')resize(n,v);else if(v==null)delete n[k];else n[k]=v;}),{min,max,optional,disabled:!hasEdit||disabled,width:k==='start'?91:68});}
    const single=notes.length===1;
    const marked=notes.filter(n=>n.hand),legacy=notes.filter(n=>n.legacyFields?.length||n.xs)
    const names={key:'音高',start:'起点',duration:'时长',velocity:'力度',lyric:'歌词',pinyin:'拼音',consonant:'声母',tail_cents:'尾音',bend:'音高线',phonemes:'音素',vocalCurves:'人声曲线'}
    const manualKeys=[...new Set(marked.flatMap(n=>n.manualFields||[]))].map(k=>t(names[k]||k,k))
    const lockLabel=notes.some(n=>n.locked)?t('解锁音符','Unlock notes'):t('锁定音符','Lock notes');
    return h(React.Fragment,null,
      row(h('strong',null,single?noteName(note.key):`${notes.length} `+t('音符','notes')),
        silentCount>0&&hint(t(`灰色 · ${silentCount} 音在此音源下静音`,`Gray · ${silentCount} silent on this source`)),
        single&&attr(t('起点','Start'),'start',0,total-note.duration),single&&attr(t('长度','Length'),'duration',note.phonemes?.length||1,total-note.start),single&&attr('MIDI','key',0,127),attr(t('力度','Velocity'),'velocity',1,127),
        !vocal&&single&&!!note.tail_cents&&button(t('清零尾音','Reset tail'),()=>writeNotes(t('清零尾音','Reset tail'),n=>{delete n.tail_cents;}),null,!hasEdit),
        button('−1',()=>moveNotes(0,-1),t('降半音','Down a semitone'),!hasEdit),button('+1',()=>moveNotes(0,1),t('升半音','Up a semitone'),!hasEdit),
        button(t('量化','Quantize'),()=>writeNotes(t('量化','Quantize'),n=>{n.start=clamp(quant(n.start),0,total-n.duration);}),t('按当前网格量化起音','Quantize starts to grid'),!hasEdit||snap===1),
        button(t('重复','Repeat'),duplicate,t('紧接选段复制','Duplicate after selection'),!hasEdit),
        button(lockLabel,()=>writeNotes(lockLabel,n=>{n.locked=!frozen;},notes,true),null,locked,frozen),
        marked.length>0&&button(t('清除手调标记','Clear manual flag'),()=>writeNotes(t('清除手调标记','Clear manual flag'),n=>{n.clearManual=true},marked),t('仅清除慎改提示，不撤销手调或解锁。','Clear the hint only, without undoing edits or unlocking.'),!hasEdit),
        button(t('删除','Delete'),removeNotes,null,!hasEdit),!locked&&(!vocal||!single)&&hint(rightTip)),
      marked.length>0&&hint([t(`◆ 手调 ${marked.length} 音 · 提醒助手慎改，不等于锁定`,`◆ ${marked.length} manual · caution, not a lock`),...manualKeys].join(' · ')),
      legacy.length>0&&hint(t(`◇ 外部稿 ${legacy.length} 音 · 慎改`,`◇ ${legacy.length} imported · edit with care`)),
      vocal&&single&&row(
        field(t('拼音','Pinyin'),note.pinyin,v=>{if(!/^[a-zü]{0,8}$/i.test(v)){tell(t('拼音请用无声调字母。','Use pinyin without tones.'));return false;}writeNotes(t('发音','Pinyin'),n=>{if(v)n.pinyin=v;else delete n.pinyin;});},{text:true,limit:8,disabled:!hasEdit||note.lyric==='-'}),
        single&&attr(t('声母 tick','Onset tick'),'consonant',0,note.duration-1,true,note.lyric==='-'),single&&attr(t('尾音 ¢','Tail ¢'),'tail_cents',-300,300,true,!!note.bend?.length),
        !locked&&hint(t('双击改字 · ','Double-click to edit · ')+rightTip+t(' · - 延音',' · - to tie'))));
  }
  function pencilNote(a,b){
    const unit=snap===1?120:snap, start=clamp(Math.floor(Math.min(a.x,b.x)/snap)*snap,0,total-1);
    const duration=clamp(quant(Math.max(a.x,b.x))-start,snap===1&&a.x!==b.x?1:unit,total-start);
    return {start,duration:Math.min(total-start,duration),key:a.k,velocity:90};
  }
  function addNote(a,b){
    if(locked)return tell(msgLock);
    const n={id:uid(),...pencilNote(a,b)};
    if(vocal)n.lyric='啊';
    if(collision([n]))return;
    if(change(t('添加音符','Add note'),tr=>{tr.notes.push(n);tr.notes.sort(byTime);})!==false){choose(track,[n]);auditionNote?.(track,n);}
  }
  function rollPoint(x,y){return {x:Math.min(right-1,Math.floor(left+x*span)),k:clamp(127-Math.floor(y*128),0,127)};}
  function noteAt(e){const rect=e.currentTarget.getBoundingClientRect();return rollPoint((e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);}
  function pianoDown(e){
    if(e.button!==0)return;
    e.currentTarget.focus({preventScroll:true});
    if(scrubHead(e,left,right)){lastHit.current={playhead:true};return;}
    if(painting){lastHit.current=null;paintPitch(e);return;}
    const target=e.target.dataset?.note, n=target&&pageNotes.find(n=>n.id===target), multi=e.shiftKey||e.ctrlKey||e.metaKey;
    lastHit.current=n;
    if(n){
      const grip=e.target.dataset.grip==='1';
      if(!grip&&!multi)auditionNote?.(track,n);
      if(multi){choose(track,ids.has(n.id)?notes.filter(a=>a.id!==n.id):notes.concat([n]));return;}
      const group=ids.has(n.id)&&!grip?notes:[n];choose(track,group);
      if(locked||group.some(a=>a.locked))return;
      const delta=(a,b)=>grip?{duration:clamp(n.duration+quant(b.x-a.x),n.phonemes?.length||1,total-n.start)}:{dt:quant(b.x-a.x),dk:b.k-a.k};
      gesture(e,rollPoint,(a,b,m)=>m?{type:'notes',ns:group,...delta(a,b)}:null,(a,b,m)=>{
        if(!m)return;
        const d=delta(a,b);
        if(grip)writeNotes(t('调整音长','Resize'),v=>resize(v,d.duration),group);
        else moveNotes(d.dt,d.dk,group);
      });return;
    }
    if(draw&&!multi&&!listenOnly){
      if(locked)return tell(msgLock);
      gesture(e,rollPoint,(a,b)=>({type:'pencil',a,b}),addNote);return;
    }
    gesture(e,rollPoint,(a,b,m)=>m?{type:'box',a,b}:null,(a,b,m)=>{
      if(!m){if(!multi)choose(track);return;}
      const l=Math.min(a.x,b.x),r=Math.max(a.x,b.x)+1;
      const hit=pageNotes.filter(n=>n.start<r&&n.start+n.duration>l&&n.key>=Math.min(a.k,b.k)&&n.key<=Math.max(a.k,b.k));
      choose(track,multi?notes.concat(hit.filter(n=>!ids.has(n.id))):hit,multi?null:[l,r]);
    });
  }
  function keys(e){
    if(vocal&&note&&!e.nativeEvent.isComposing&&!e.altKey){
      const kind=(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='l'?(e.shiftKey?'all':'batch'):
        e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'?'menu':e.key==='F2'?'quick':null;
      if(kind){e.preventDefault();e.stopPropagation();if(!e.repeat)openLyric(note,kind);return;}
    }
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    if(e.key===' '){e.stopPropagation();e.preventDefault();if(!e.repeat)transportToggle();return;}
    if(e.key==='Escape'&&(drag.current||pending||painting||draw)){
      e.stopPropagation();e.preventDefault();tell('');
      if(drag.current){drag.current=null;show(null);setScrub(null);}else if(pending)setPending(null);else {setDraw(false);setPitchMode('select');}
      return;
    }
    // Let Escape reach the shared transport after drawing/confirmation is dismissed.
    const action={Delete:removeNotes,Backspace:removeNotes,ArrowUp:()=>moveNotes(0,e.shiftKey?12:1),ArrowDown:()=>moveNotes(0,e.shiftKey?-12:-1),ArrowLeft:()=>moveNotes(-snap,0),ArrowRight:()=>moveNotes(snap,0)}[e.key];
    if(action){e.stopPropagation();e.preventDefault();if(listenOnly)tell(msgMonitor);else action();}
  }
  function piano(){
    const width=rollWidth,height=128*19,step=snap===1?120:snap;
    const xp=x=>percent((x-left)/span),yp=k=>(127-k)*19;
    const keyboard=[],bg=[],lines=[],labels=[],captions=[];
    const pitch=preview?.type==='pitch'?preview.plan:pending;
    const showPitch=vocal||painting||!!pitch||pageNotes.some(n=>n.bend?.length||n.tail_cents);
    function pitchLayer(){
      let line='',edited='';
      for(const n of pageNotes){
        const c=pitch?.changes.get(n.id);
        if(!vocal&&!painting&&!c&&!n.bend?.length&&!n.tail_cents)continue;
        const d=musicPitchLine(n,c?.after).map(([x,y],i)=>`${i?'L':'M'}${n.start-left+x} ${(yp(n.key)+9.5-y*.19).toFixed(2)}`).join('');
        if(c)edited+=d;else line+=d;
      }
      const path=(d,stroke,strokeWidth)=>d&&h('path',{d,stroke,strokeWidth,vectorEffect:'non-scaling-stroke'});
      return h('svg',{viewBox:`0 0 ${span} ${height}`,width:'100%',height,preserveAspectRatio:'none',pointerEvents:'none',fill:'none',strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
        path(line,'var(--ink)',3.8),path(line,'white',1.65),path(edited,'var(--brand)',6),path(edited,'white',2.5));
    }
    for(let k=127;k>=0;k--){
      const y=yp(k),black=[1,3,6,8,10].includes(k%12);
      keyboard.push(h('rect',{key:k,y,width:51,height:19,fill:black?'var(--bg2)':'var(--base)',stroke:'var(--b)'}),
        h('text',{key:'k'+k,x:42,y:y+13,textAnchor:'end',fontSize:10,fill:k%12?'var(--sub)':'var(--hot)'},noteName(k)));
      if(black)bg.push(h('rect',{key:k,y,width:'100%',height:19,fill:'var(--bg2)',opacity:.42}));
      bg.push(h('line',{key:'r'+k,x2:'100%',y1:y+19,y2:y+19,stroke:k%12?'var(--b)':'var(--line)'}));
    }
    for(let x=Math.ceil(left/step)*step;x<right;x+=step){
      if(!(x%bar))labels.push(h('text',{key:x,x:xp(x),dx:5,y:15,fill:'var(--sub)',fontSize:11},x/bar+1));
      lines.push(h('line',{key:x,x1:xp(x),x2:xp(x),y2:'100%',stroke:x%480?'var(--b)':'var(--line)',strokeWidth:x%bar?1:1.8,opacity:x%480?.48:1}));
    }
    function renderNote(n,ghost=false){
      const x=xp(n.start),y=yp(n.key),w=percent(n.duration/span),selected=ids.has(n.id)||ghost;
      const style=musicRollNoteStyle(track,n,selected),silent=style['data-silent']!=null;
      const minPx=n.duration/span*width;
      const text=minPx>=10&&h('text',{x:minPx<26?2:n.hand||n.legacyFields?.length||n.xs?9:3,y:13,fontSize:vocal?Math.min(13,minPx-2):11,fontWeight:vocal?600:500,fill:'var(--fg)',pointerEvents:'none',stroke:showPitch?'var(--base)':'none',strokeWidth:2.5,paintOrder:'stroke'},(n.lyric||(vocal?'□':noteName(n.key)))+(n.locked?' ·':''));
      if(showPitch&&!ghost&&text)captions.push(h('svg',{key:n.id,x,y:y+1,width:w,height:17,overflow:'hidden',pointerEvents:'none',opacity:painting?.58:1},text));
      return h('svg',{key:(ghost?'g':'n')+n.id,x,y:y+1,width:w,height:17,overflow:'hidden',style:ghost?{pointerEvents:'none',opacity:.7}:undefined},
        h('rect',{'data-note':n.id,width:'100%',height:17,rx:3,...style,style:{cursor:locked||n.locked?'pointer':'grab'}},h('title',null,`${n.lyric||''} ${noteName(n.key)} · ${where(n.start)} +${n.duration} · ${n.velocity}`+(silent?t(' · 此音源下静音',' · Silent on this source'):'')+(n.hand?t(' · 手调慎改',' · Manual edit'):'')+(n.locked?t(' · 已锁定',' · Locked'):''))),
        (n.hand||n.legacyFields?.length||n.xs)&&h('path',{d:'M4 1 L7 4 L4 7 L1 4 Z',transform:minPx<26?'scale(.5)':'',fill:n.hand?'var(--fg)':'none',stroke:'var(--fg)',pointerEvents:'none'}),
        (!showPitch||ghost)&&text,
        !locked&&!n.locked&&h('rect',{'data-note':n.id,'data-grip':'1',x:'100%',transform:`translate(-${Math.min(6,minPx*.28)},0)`,width:6,height:17,fill:'var(--fg)',opacity:.12,style:{cursor:'ew-resize'}}));
    }
    let ghost=null;
    if(preview?.type==='notes')ghost=preview.ns.map(n=>renderNote({...n,start:n.start+(preview.dt||0),key:n.key+(preview.dk||0),duration:preview.duration||n.duration},true));
    if(preview?.type==='pencil')ghost=renderNote({id:'pencil',...pencilNote(preview.a,preview.b)},true);
    if(preview?.type==='box'){
      const {a,b}=preview;
      ghost=h('rect',{x:xp(Math.min(a.x,b.x)),y:yp(Math.max(a.k,b.k)),width:percent(Math.max(Math.abs(a.x-b.x),1)/span),height:(Math.abs(a.k-b.k)+1)*19,fill:'var(--brand)',fillOpacity:.15,stroke:'var(--brand)',pointerEvents:'none'});
    }
    return h(React.Fragment,null,
      pending&&h('div',{className:'mwEdRow mwEdReview',role:'status'},
        t(`将改写 ${pending.review} 音的原有音高，尚未写入。`,`Replaces existing pitch on ${pending.review} notes. Not yet applied.`),
        button(t('确认此笔','Apply stroke'),()=>commitPitch(pending),null,locked,true),button(t('取消','Cancel'),()=>{setPending(null);tell('');})),
      h('div',{className:'mwEdRoll',ref:roll,style:{overflowX:'hidden'},onPointerDownCapture:startPan,onPointerMove:movePan,onPointerUp:endPan,onPointerCancel:endPan,onLostPointerCapture:endPan},h('div',null,
        h('div',{className:'mwEdRuler'},h('span',{title:vocal?t('白线显示音符和手绘音高，不是 AI 预测或实唱音高。','White line: score and hand edits, not AI or sung pitch.'):undefined},vocal?t('谱面线','Score'):'480 TPQ'),h('svg',{'data-grid':'',style:{flex:1,minWidth:0},height:23,onPointerDown:e=>{
          if(scrubHead(e,left,right))return;
          const r=(a,b)=>[Math.min(a,b),Math.min(right,Math.max(a,b)+snap)];
          gesture(e,x=>clamp(Math.floor((left+x*span)/snap)*snap,left,right-1),(a,b)=>({type:'ruler',r:r(a,b)}),(a,b,m)=>!m&&onSeekTick?onSeekTick(a):chooseRange(track,r(a,b)));
        }},labels,handle(left,right,true),head(left,right,true))),
        h('div',{style:{display:'flex',height}},h('svg',{className:'mwEdKeys',width:51,height,style:{cursor:auditionNote?'pointer':'default'},onPointerDown:e=>{
          if(auditionNote&&e.button===0){e.preventDefault();auditionNote(track,{key:noteAt(e).k,start:left,duration:180,velocity:90});}
        }},keyboard),
          h('svg',{ref:rollGrid,'data-grid':'','data-paint':painting?'':undefined,tabIndex:0,'aria-label':t('钢琴卷帘','Piano roll'),style:{flex:1,minWidth:0},height,onKeyDown:keys,onPointerDown:pianoDown,
            onContextMenu:e=>{
              const hit=pageNotes.find(n=>n.id===e.target.dataset?.note);
              if(!hit)return;
              e.preventDefault();e.stopPropagation();
              if(drag.current||panDrag.current)return;
              e.currentTarget.focus({preventScroll:true});
              if(vocal)openLyric(hit,'menu',e);
              else removeTargets([hit]);
            },
            onDoubleClick:e=>{
              if(painting||lastHit.current?.playhead||e.target.dataset?.playhead!=null)return;
              const hit=pageNotes.find(n=>n.id===(e.target.dataset?.note||lastHit.current?.id));
              if(hit&&vocal){e.preventDefault();e.stopPropagation();openLyric(hit);}
              else if(!draw&&!hit&&!e.target.dataset.note){const n=noteAt(e);addNote(n,n);}
            }},bg,lines,
            (preview?.type==='ruler'||picked)&&(()=>{const r=preview?.type==='ruler'?preview.r:picked;return h('rect',{x:xp(r[0]),width:percent((r[1]-r[0])/span),height,fill:'var(--brand)',fillOpacity:.08,pointerEvents:'none'});})(),
            !painting&&!draw&&handle(left,right),pageNotes.map(n=>renderNote(n)),showPitch&&pitchLayer(),captions,ghost,
            preview?.type==='pitch'&&h('circle',{cx:xp(preview.last[0]),cy:yp(preview.last[1]/100)+9.5,r:pitchMode==='erase'?6:3.5,stroke:'var(--brand)',strokeWidth:2,fill:'var(--base)',pointerEvents:'none'}),
            head(left,right))))),
      h(MusicRollNavigator,{left,span,total,pan,where,t}),
      !listenOnly&&(vocal&&(track.externalVocal||track.pendingSinger)?h('div',{className:'mwEdFoot'},hint((track.externalVocal?.singer||track.pendingSinger)+t(' · 外部歌声，改谱后请在 X Studio 重新合成并绑定干声。',' · External singer. Re-synthesize and bind a new take after score edits.'))):vocal&&h(MusicVocalLanes,{key,track,notes,pageNotes,left,right,choose,change,t,head,loadVocalInfo,roll,width:0,time,scrollRef})),
      h('div',{className:'mwEdFoot'},noteInspector()));
  }
  function curve(gain){
    if(!gain&&!note)return h('div',{className:'mwEdHint'},t('先在钢琴卷帘中选择一个音符，再绘制音高。','Select a note in the piano roll before drawing pitch.'));
    const low=gain?-60:-scale,high=gain?12:scale,from=gain?left:0,to=gain?right:note.duration;
    const source=gain?(track.automation||[]):(note.bend||[]);
    const pts=preview?.type==='curve'?preview.pts:source;
    const disabled=locked||(!gain&&(note.locked||!!note.tail_cents));
    const unavailable=!gain&&(!pitchable?pitchReason:bendMode==='channel'&&overlaps.has(note.id)?channelReason:null);
    const unit=gain?' dB':' ¢',label=gain?t('增益自动化','Gain automation'):t('手绘音高','Pitch curve');
    const valueY=v=>(high-v)/(high-low)*200;
    const shown=pts.slice();
    if(!gain){if(!shown.length||shown[0][0]!==0)shown.unshift([0,0]);if(shown.at(-1)[0]!==to)shown.push([to,0]);}
    else if(shown.length){shown.unshift([0,shown[0][1]]);shown.push([total,shown.at(-1)[1]]);}
    const poly=shown.map(([x,v])=>`${(x-from)/(to-from)*1000},${valueY(v)}`).join(' ');
    function commit(arr){
      if(!gain&&arr.length){
        arr=arr.slice();if(arr[0][0]>0)arr.unshift([0,0]);if(arr.at(-1)[0]<to)arr.push([to,0]);
      }
      if(arr.length>4096)return tell(t('超过 4096 个点，请清除部分后重绘。','More than 4096 points. Clear a section first.'));
      if(gain)change(label,a=>{a.automation=arr;});
      else writeNotes(label,n=>{if(arr.length)n.bend=arr;else delete n.bend;},[note]);
    }
    function drawCurve(e){
      if(e.button!==0)return;
      if(unavailable)return tell(unavailable);
      if(disabled)return tell(locked||note?.locked?msgLock:t('请先把尾音设为 0。','Set tail cents to zero first.'));
      const map=new Map();
      const stroke=(a,b)=>{
        map.set(b[0],b[1]);const added=Array.from(map).sort((a,b)=>a[0]-b[0]);
        const pts=source.filter(([x])=>x<added[0][0]||x>added.at(-1)[0]).concat(added).sort((a,b)=>a[0]-b[0]);
        return {type:'curve',pts,last:b};
      };
      gesture(e,(x,y)=>[clamp(gain?quant(from+x*(to-from)):Math.round(x*to),from,to),Math.round((high-y*(high-low))*(gain?10:1))/(gain?10:1)],stroke,(a,b)=>commit(stroke(a,b).pts));
    }
    const last=preview?.type==='curve'?preview.last:null;
    const ticks=gain?[12,0,-12,-24,-36,-48,-60]:[scale,scale/2,0,-scale/2,-scale];
    return h(React.Fragment,null,
      row(h('strong',null,label),!gain&&hint(`${note.lyric||''} ${noteName(note.key)} · ${where(note.start)} +${note.duration}`),
        !gain&&select(scale,[100,200,400,1200].map(x=>[x,'±'+x+' ¢']),v=>setScale(+v),t('音分范围','Pitch range')),
        hint(last?last[0]+' tick · '+last[1]+unit:`${source.length} `+t('点','points')),
        button(gain?t('清空本页','Clear page'):t('清除弯音','Clear pitch'),()=>commit(source.filter(([x])=>x<from||x>to)),null,disabled||!source.length)),
      h('div',{className:'mwEdCurve'},h('svg',{width:'100%',height:220},
        h('svg',{x:0,y:10,width:'100%',height:200,'data-grid':'',onPointerDown:drawCurve},
          ...ticks.map(v=>h('line',{key:v,x2:'100%',y1:valueY(v),y2:valueY(v),stroke:v?'var(--b)':'var(--line)'})),
          ...Array.from({length:gain?span/480:8},(_,i)=>{
            const beat=Math.ceil(left/480)+i,x=percent(gain?(beat*480-left)/span:i/8);
            return h('line',{key:'x'+i,x1:x,x2:x,y2:200,stroke:gain&&beat%p.beats?'var(--b)':'var(--line)'});
          }),
          h('svg',{width:'100%',height:200,viewBox:'0 0 1000 200',preserveAspectRatio:'none'},h('polyline',{points:poly,fill:'none',stroke:'var(--ink)',strokeWidth:2,vectorEffect:'non-scaling-stroke'})),
          ...pts.filter(([x])=>x>=from&&x<=to).map(([x,v])=>h('circle',{key:'p'+x,cx:percent((x-from)/(to-from)),cy:valueY(v),r:2.5,fill:'var(--hot)'}))),
        ...ticks.map(v=>h('text',{key:v,x:5,y:valueY(v)+14,fontSize:10,fill:'var(--sub)',pointerEvents:'none'},v+unit)))),
      !listenOnly&&h('div',{className:'mwEdHint'},unavailable|| (gain?t('在本页绘制轨道增益。横向吸附当前网格，0 dB 为基线。','Draw track gain over the current page. Snaps horizontally; 0 dB is neutral.'):t('绘制首个选中音符的音高偏移，松开写入。手绘前请清空尾音。','Draw pitch offset on the first selected note. Release to commit. Clear tail cents before drawing.'))),
      !gain&&noteInspector());
  }
  function clips(){
    if(!clip)return h('div',{className:'mwEdHint'},t('本轨没有音频片段。','No audio clips on this track.'));
    const adjust=(label,fn)=>change(label,a=>{const c=a.clips.find(v=>v.id===clip.id);fn(c,a);a.clips.sort((a,b)=>a.start-b.start);});
    const cf=(k,label,min,max,step=.001)=>field(label,clip[k],v=>adjust(label,c=>{c[k]=v;if(k==='length'){c.fadeIn=Math.min(v,c.fadeIn);c.fadeOut=Math.min(v,c.fadeOut);}}),{min,max,step,disabled:locked,width:91});
    const cut=picked?.[0], pos=cut==null?0:time.sec(cut)-time.sec(clip.start);
    const split=()=>adjust(t('分割音频','Split clip'),(c,a)=>{
      const tail={...c,id:uid(),start:cut,length:c.length-pos,offset:c.offset+pos,fadeIn:0};
      c.length=pos;c.fadeOut=0;a.clips.push(tail);
    });
    const trim=()=>adjust(t('裁至选区','Trim to selection'),c=>{
      const s=time.sec(picked[0]),end=time.sec(picked[1]);c.offset+=s-time.sec(c.start);
      c.start=picked[0];c.length=end-s;c.fadeIn=Math.min(c.length,c.fadeIn);c.fadeOut=Math.min(c.length,c.fadeOut);
    });
    return h(React.Fragment,null,
      h('div',{className:'mwEdClipList'},...track.clips.map(c=>h('div',{className:'mwEdClip',key:c.id,'data-active':c===clip?'':undefined},h('strong',null,c.name),hint(`${where(c.start)} · ${c.length.toFixed(3)} s`),button(t('选中','Select'),()=>selectClip(c),null,false,c===clip)))),
      row(cf('start',t('起点 tick','Start tick'),0,total-1,1),cf('offset',t('源偏移 s','Offset s'),0,86400,'any'),cf('length',t('时长 s','Length s'),.001,time.sec(total)-time.sec(clip.start),'any'),cf('gain',t('增益 dB','Gain dB'),-60,12,'any'),cf('fadeIn',t('淡入 s','Fade in s'),0,clip.length,'any'),cf('fadeOut',t('淡出 s','Fade out s'),0,clip.length,'any')),
      row(button(t('从选区起点分割','Split at start'),split,null,locked||pos<Math.max(.001,clip.fadeIn)||clip.length-pos<Math.max(.001,clip.fadeOut)),
        button(t('裁至选区','Trim to range'),trim,null,locked||!picked||cut<clip.start||picked[1]>clipEnd(clip)||time.sec(picked[1])-time.sec(cut)<.001),
        button(t('移除片段','Remove clip'),()=>adjust(t('移除片段','Remove clip'),(c,a)=>{a.clips=a.clips.filter(v=>v.id!==c.id);}),null,locked),hint(t('在编排区拖选，源文件不变。','Drag in Arrange. Source files stay intact.'))));
  }
  function mixer(){
    const controls=[['gain',t('增益','Gain'),-60,12,.1],['pan',t('声像','Pan'),-1,1,.01],['low',t('低频','Low'),-12,12,.1],['mid',t('中频','Mid'),-12,12,.1],['high',t('高频','High'),-12,12,.1],['compress',t('压缩','Compress'),0,1,.01],['reverb',t('混响','Reverb'),0,1,.01],['delay',t('延迟','Delay'),0,1,.01],['master',t('总线','Master'),-60,12,.1]];
    return h(React.Fragment,null,
      row(field(t('轨名','Name'),track.name,v=>{if(!v)return false;trackSet(track,'name',v);},{text:true,width:148,disabled:locked,limit:100}),hint(track.kind),
        vocal&&!track.pendingSinger&&!track.externalVocal&&!isLuoTrack?.(track)&&select(track.role||'natural',[['natural',t('自然','Natural')],['bright',t('明亮','Bright')],['warm',t('温暖','Warm')]],v=>trackSet(track,'role',v),t('声线','Tone'),locked)),
      h('div',{className:'mwEdMix'},...controls.map(([k,label,min,max,step])=>{
        const master=k==='master', fx=!master&&k!=='gain'&&k!=='pan';
        const val=master?p.master:fx?track.fx[k]:track[k];
        const fmt=v=>step===.1?v.toFixed(1)+' dB':`${Math.round(v*100)}%`;
        const commit=v=>{if(v!==val)change(label,(a,q)=>{(master?q:fx?a.fx:a)[k]=v;},true);};
        return h('label',{key:key+k,'data-control':k},label,h('input',{type:'range',value:val,min,max,step,disabled:track.locked&&fx,
          'aria-orientation':k==='pan'?'horizontal':'vertical','aria-label':label,'aria-valuetext':fmt(val),
          onChange:e=>commit(+e.currentTarget.value),onDoubleClick:()=>commit(0)}),h('output',null,fmt(val)));
      })),h('div',{className:'mwEdHint'},t('向上增大，双击归零。声像左右调节，总线作用于整首作品。','Raise to increase, double-click to reset. Pan left or right. Master affects the whole song.')));
  }
  const tabs=audio?[['clips',t('音频片段','Clips')]]:[['roll',t('钢琴卷帘','Piano roll')]];
  if(!audio&&finePitch)tabs.push(['pitch',t('音高精调','Fine pitch')]);
  tabs.push(['gain',t('自动化','Automation')],['mix',t('混音','Mix')]);
  return h('div',{className:'mwEd',style:{'--hue':hue},...events},h('style',null,style),h(MusicEditorPanes,{map:map(),t},
    h('div',{className:'mwEdTabs'},h('strong',{title:track.name+menuHint,tabIndex:onTrackMenu?0:undefined,'aria-haspopup':onTrackMenu?'menu':undefined,...trackMenuProps(track)},track.name),...tabs.map(([id,label])=>button(label,()=>setTab(id),null,false,id===view,{key:id,'aria-pressed':id===view})),
      h('span',{className:'mwEdSpacer'}),h('span',{className:'mwEdWide'},hint(`${where(range[0])} – ${where(range[1])}`)),
      button(t('发到对话 ↗','To chat ↗'),toChat,t('将选区信息添加到草稿','Add selection details to draft'))),
    listenOnly&&h('div',{className:'mwEdListen',role:'status'},msgMonitor),
    notice&&notice!==msgMonitor&&h('div',{className:'mwEdWarn',role:'alert'},notice),
    (view==='roll'||view==='gain')&&h('div',{className:'mwEdGrid'},view==='roll'&&!listenOnly&&pitchTools(),gridBar()),
    visibility.hidden>0&&h('div',{role:'status',className:'mwEdHint',style:{color:'var(--dsw-alias-state-warn-primary)',fontWeight:600}},
      t(`选中 ${notes.length} 音 · ${visibility.hidden} 音在页外`,`Selected ${notes.length} · ${visibility.hidden} off page`)+`  /  ${where(visibility.first)} – ${where(visibility.last)}`),
    lyricOverlay(),
    view==='roll'?piano():view==='mix'?mixer():view==='clips'?clips():curve(view==='gain')));
}
