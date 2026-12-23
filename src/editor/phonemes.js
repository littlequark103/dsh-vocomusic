// The editor works in score ticks, not acoustic frames. Only a completed
// gesture reaches change(); the dictionary and the previews are read-only.
const mwVoiceKeys=['phonemes','gain','velocity','gender','breathiness','voicing'];
const mwVoiceClamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const mwVoicePercent=v=>`${100*v}%`;
function mwValidPhones(parts,duration){
  return Array.isArray(parts)&&parts.length>0&&parts.length<=12&&
    parts.every(p=>typeof p?.symbol==='string'&&p.symbol.length&&Number.isSafeInteger(p.ticks)&&p.ticks>0)&&
    parts.reduce((sum,p)=>sum+p.ticks,0)===duration;
}
// A boundary only borrows time from its two neighbours. Numeric edits may
// borrow further away, nearest first, so even a 1-tick neighbour is safe.
export function musicVocalPhones(parts,duration,{op,i,ticks,symbol}){
  if(!Number.isSafeInteger(duration)||duration<1)return null;
  if(op==='init')return !parts.length&&mwValidPhones([{symbol,ticks:duration}],duration)?[{symbol,ticks:duration}]:null;
  if(!mwValidPhones(parts,duration)||!Number.isInteger(i)||!parts[i])return null;
  const next=parts.map(p=>({...p})),part=next[i];
  if(op==='symbol')part.symbol=symbol;
  else if(op==='split'){
    if(part.ticks<2||next.length>=12)return null;
    const count=Math.floor(part.ticks/2);part.ticks-=count;
    next.splice(i+1,0,{symbol:symbol??part.symbol,ticks:count});
  }else if(op==='remove'){
    if(next.length<2)return null;
    (next[i+1]||next[i-1]).ticks+=part.ticks;next.splice(i,1);
  }else if(op==='boundary'){
    if(!next[i+1]||!Number.isInteger(ticks))return null;
    const span=part.ticks+next[i+1].ticks;
    part.ticks=mwVoiceClamp(ticks,1,span-1);next[i+1].ticks=span-part.ticks;
  }else if(op==='duration'){
    if(!Number.isInteger(ticks)||ticks<1||ticks>duration-next.length+1)return null;
    let delta=ticks-part.ticks;part.ticks=ticks;
    for(let d=1;delta&&d<next.length;d++)for(const other of [next[i+d],next[i-d]]){
      if(!other)continue;
      const take=Math.min(delta,other.ticks-1);other.ticks-=take;delta-=take;
    }
  }else return null;
  return mwValidPhones(next,duration)?next:null;
}

export function musicVocalSpec(lane,role){
  const tone=role==='bright'?.4:role==='warm'?-.46:0;
  switch(lane){
    case 'gain':return {min:-36,max:12,base:0,unit:' dB',scale:100};
    case 'velocity':return {min:.5,max:2,base:1,unit:'×',scale:1000};
    case 'gender':return {min:-1,max:1,base:tone,unit:'',scale:1000};
    case 'breathiness':case 'voicing':return {min:-24,max:24,base:0,unit:' dB',scale:100,variance:true};
    default:return null;
  }
}
function mwValidCurve(points,duration,spec){
  return Array.isArray(points)&&points.length<=4096&&points.every((p,i)=>Array.isArray(p)&&p.length===2&&
    Number.isSafeInteger(p[0])&&p[0]>=0&&p[0]<=duration&&(!i||p[0]>points[i-1][0])&&
    Number.isFinite(p[1])&&p[1]>=spec.min&&p[1]<=spec.max);
}
// The synthesizer holds the first and last value, including on ties.
export function musicVocalValue(points,x,base){
  if(!points.length)return base;
  if(x<=points[0][0])return points[0][1];
  if(x>=points.at(-1)[0])return points.at(-1)[1];
  let a=0,b=points.length-1;
  while(b-a>1){const m=(a+b)>>1;if(points[m][0]<=x)a=m;else b=m;}
  const [l,v]=points[a],[r,w]=points[b];return v+(w-v)*((x-l)/(r-l));
}
// A pencil stroke is a sorted absolute-time polyline. Interpolate at *both*
// note edges even when fast motion skipped every sample inside a short note.
// Retain guard points outside the cut so local edits do not flatten the rest.
export function musicVocalStroke(note,lane,spec,path,erase=false){
  const source=note.vocalCurves?.[lane]||[],end=note.start+note.duration;
  if(!path.length||path[0][0]>end||path.at(-1)[0]<note.start||erase&&!source.length)return source;
  const left=Math.max(note.start,path[0][0]),right=Math.min(end,path.at(-1)[0]);
  const a=left-note.start,b=right-note.start,points=new Map(source.filter(([x])=>x<a||x>b));
  const at=x=>mwVoiceClamp(musicVocalValue(source,x,spec.base),spec.min,spec.max);
  const value=x=>erase?spec.base:mwVoiceClamp(musicVocalValue(path,x,spec.base),spec.min,spec.max);
  if(a>0)points.set(a-1,at(a-1));
  if(b<note.duration)points.set(b+1,at(b+1));
  points.set(a,value(left));points.set(b,value(right));
  if(!erase)for(const [x,y] of path)if(x>left&&x<right)points.set(x-note.start,y);
  const result=Array.from(points).sort((p,q)=>p[0]-q[0]);
  return erase&&result.every(p=>p[1]===spec.base)?[]:result;
}
// Exactly one point per tick. Never overwrite another point when moving one.
export function musicVocalAnchor(source,duration,spec,x,y,from=null){
  if(from!=null&&!source.some(p=>p[0]===from))return null;
  if(from!=null&&from!==x&&source.some(p=>p[0]===x))return null;
  const points=new Map(source);if(from!=null)points.delete(from);
  if(y!=null)points.set(x,y);else points.delete(x);
  const result=Array.from(points).sort((p,q)=>p[0]-q[0]);
  return mwValidCurve(result,duration,spec)?result:null;
}

// Check the complete transaction against the current project before the first
// write. An older pointer event may arrive after a save, a lock or an undo.
export function musicApplyVocalLanes(track,lane,edits,info){
  if(track.kind!=='vocal'||track.locked)return 'locked';
  const spec=musicVocalSpec(lane,track.role),phones=lane==='phonemes';
  if(!phones&&!spec||spec?.variance&&!info?.supportsVariance)return 'unsupported';
  const byId=new Map(track.notes.map(n=>[n.id,n])),seen=new Set(),pending=[];
  for(const {note,next} of edits){
    const n=byId.get(note.id);
    if(!n||seen.has(n.id)||['start','duration','lyric','pinyin','consonant'].some(k=>note[k]!==n[k])||
      JSON.stringify(phones?n.phonemes:n.vocalCurves?.[lane])!==JSON.stringify(phones?note.phonemes:note.vocalCurves?.[lane]))return 'stale';
    if(n.locked)return 'locked';
    seen.add(n.id);
    if(phones){
      if(!/^[一-鿿]$/u.test(n.lyric||''))return 'tie';
      if(next!==null&&(!mwValidPhones(next,n.duration)||!next.every(p=>info?.symbols?.includes(p.symbol))))return 'invalid';
    }else if(!mwValidCurve(next,n.duration,spec))return next?.length>4096?'limit':'invalid';
    pending.push([n,next]);
  }
  for(const [n,next] of pending){
    if(phones){if(next)n.phonemes=next.map(p=>({...p}));else delete n.phonemes;}
    else if(next.length)n.vocalCurves={...n.vocalCurves,[lane]:next.map(p=>[...p])};
    else if(n.vocalCurves){
      delete n.vocalCurves[lane];if(!Object.keys(n.vocalCurves).length)delete n.vocalCurves;
    }
  }
  return null;
}

function mwVoiceButton(text,onClick,disabled=false,title=text,extra={}){
  return h('button',{type:'button',onClick,disabled,title,...extra},text);
}
function MusicVoiceConfirm({label,disabled,apply,t}){
  const [armed,arm]=React.useState(false);
  return mwVoiceButton(armed?t('确认','Confirm')+' · '+label:label,e=>{
    if(e.detail>1)return;
    if(armed)apply();arm(!armed);
  },disabled,label,{onBlur:()=>arm(false),onKeyDown:e=>{if(e.key==='Escape')arm(false);if(e.repeat&&['Enter',' '].includes(e.key))e.preventDefault();},className:armed?'mwEdOn':undefined});
}
function mwVoiceIME(e){return e.nativeEvent?.isComposing||e.keyCode===229;}
function mwVoiceRow(...children){return h('div',{className:'mwEdRow mwVoiceRow'},...children);}
function mwVoiceHint(text){return h('span',{className:'mwEdDim'},text);}
function mwVoiceMarkers(n,advice,t){
  if(n.lyric==='-')return t('延音','Tie');
  return [n.lyric,n.pinyin||advice?.pinyin,n.phonemes?t('◆ 手调','◆ Manual'):advice?.error?'!':t('原始','Auto')].filter(Boolean).join(' ');
}

// Reused in the aligned timeline and the magnified single-note inspector.
function MusicVoiceStrip({note,parts,selected,select,commit,disabled,t,large=false,active}){
  const [preview,show]=React.useState(null),drag=React.useRef(null),ref=React.useRef(null);
  const display=preview||parts,boxes=[],handles=[];
  function cancel(){drag.current=null;show(null);}
  React.useLayoutEffect(cancel,[JSON.stringify(parts),selected,disabled]);
  function start(e,i){
    if(e.button!==0||drag.current||disabled)return;
    const width=ref.current.getBoundingClientRect().width;if(width<=0)return;
    e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,i,width,x:e.clientX};
  }
  function move(e,end=false){
    const d=drag.current;if(!d||d.id!==e.pointerId)return;
    const ticks=parts[d.i].ticks+Math.round((e.clientX-d.x)*note.duration/d.width);
    const next=musicVocalPhones(parts,note.duration,{op:'boundary',i:d.i,ticks});
    if(!end){show(next);return;}
    cancel();if(!disabled&&next&&next[d.i].ticks!==parts[d.i].ticks)commit(next);
  }
  let startTick=0;
  for(const [i,part] of display.entries()){
    const label=`${part.symbol} · ${part.ticks} tick`,left=mwVoicePercent(startTick/note.duration);
    startTick+=part.ticks;
    boxes.push(mwVoiceButton(large?label:part.symbol.replace(/^zh\//,''),()=>select(i),false,label,{
      key:i,className:'mwVoiceBox'+(active===i?' mwEdOn':''),style:{left,width:mwVoicePercent(part.ticks/note.duration)},
      tabIndex:large?0:-1,'aria-pressed':active===i
    }));
    if(i===display.length-1||!selected||disabled)continue;
    const max=part.ticks+display[i+1].ticks-1;
    handles.push(h('span',{key:'b'+i,role:'slider',tabIndex:0,className:'mwVoiceEdge',style:{left:mwVoicePercent(startTick/note.duration)},
      title:t('拖动或用方向键调整分界','Drag or use arrow keys to change timing'),
      'aria-label':`${part.symbol} / ${display[i+1].symbol}`,'aria-valuemin':1,'aria-valuemax':max,'aria-valuenow':part.ticks,
      onPointerDown:e=>start(e,i),onPointerMove:e=>move(e),onPointerUp:e=>move(e,true),onPointerCancel:cancel,onLostPointerCapture:cancel,
      onKeyDown:e=>{
        if(mwVoiceIME(e))return;
        if(e.key==='Escape'&&drag.current){e.stopPropagation();e.preventDefault();cancel();return;}
        if(!['ArrowLeft','ArrowRight'].includes(e.key)||drag.current)return;
        e.preventDefault();e.stopPropagation();
        const ticks=mwVoiceClamp(part.ticks+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1),1,max);
        if(ticks!==part.ticks)commit(musicVocalPhones(parts,note.duration,{op:'boundary',i,ticks}));
      }}));
  }
  return h('div',{ref,className:'mwVoiceStrip',style:{height:large?27:19}},boxes,handles);
}

function MusicVoicePhones({note,parts,advice,info,active,select,commit,disabled,t,time}){
  const i=Math.min(active,Math.max(0,parts.length-1)),part=parts[i],duration=note.duration;
  const [invalid,markInvalid]=React.useState(false);
  const manual=!!note.phonemes,auto=mwValidPhones(advice?.phonemes,duration)&&!advice.error;
  function edit(op,values={},index=i){
    const next=musicVocalPhones(parts,duration,{op,i,...values});
    if(next&&commit(next)!==false)select(index);
  }
  const symbol=h('select',{value:part?.symbol||'',disabled:disabled||!info.symbols.length,'aria-label':t('声库音素','Voice bank phoneme'),
    onChange:e=>edit(part?'symbol':'init',{symbol:e.target.value})},
    !part&&h('option',{value:'',disabled:true},t('选音素开始手调','Pick first phoneme')),
    part&&!info.symbols.includes(part.symbol)&&h('option',{value:part.symbol,disabled:true},part.symbol+' ?'),
    ...info.symbols.map(s=>h('option',{key:s,value:s},s)));
  const title=mwVoiceMarkers(note,advice,t),reset=h(MusicVoiceConfirm,{label:t('恢复原始','Restore auto'),disabled:disabled||!manual||!auto,apply:()=>commit(null),t});
  if(!part)return mwVoiceRow(h('strong',null,title),symbol,mwVoiceHint(advice?.error||t('没有可用的自动发音。','No automatic pronunciation.')));
  const max=duration-parts.length+1;
  let start=note.start;
  const ms=time&&parts.map(p=>{const prev=start;start+=p.ticks;return 1000*(time.sec(start)-time.sec(prev));});
  const short=ms?.some(d=>d<1000*512/44100);
  return h(React.Fragment,null,
    h('div',{style:{margin:'3px 8px'}},h(MusicVoiceStrip,{note,parts,selected:true,large:true,active:i,select,commit,disabled,t})),
    mwVoiceRow(h('strong',{title},title),
      h('select',{value:i,'aria-label':t('音素序号','Phoneme index'),onChange:e=>select(+e.target.value)},
        ...parts.map((p,j)=>h('option',{key:j,value:j},`${j+1} · ${p.symbol}`))),symbol,
      h('label',{className:'mwEdField'},'tick',h('input',{key:i+':'+part.ticks,type:'number',min:1,max,step:1,defaultValue:part.ticks,style:{width:72},
        disabled:disabled||parts.length===1,'aria-label':t('音素时长 tick','Phoneme duration in ticks'),
        onKeyDown:e=>{if(mwVoiceIME(e))return;if(e.key==='Escape')e.target.value=part.ticks;if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.target.blur();}},
        onBlur:e=>{const el=e.currentTarget;if(!el.value||!el.validity.valid){el.value=part.ticks;markInvalid(true);return;}markInvalid(false);if(+el.value!==part.ticks)edit('duration',{ticks:+el.value});}})),
      mwVoiceHint(`${ms?ms[i].toFixed(1)+' ms · ':''}Σ ${duration}`),
      mwVoiceButton(t('＋ 拆分','+ Split'),()=>edit('split',{},i+1),disabled||parts.length===12||part.ticks<2,t('一分为二，再从声库选新音素','Split in two, then pick a new phoneme')),
      h(MusicVoiceConfirm,{key:i,label:t('删除','Remove'),disabled:disabled||parts.length===1,apply:()=>edit('remove',{},Math.min(i,parts.length-2)),t}),reset),
    invalid&&h('div',{className:'mwEdWarn',role:'alert'},t(`时值需为 1–${max} 的整数，已保留原值。`,`Use 1–${max} whole ticks. Original value retained.`)),
    h('div',{className:short?'mwEdWarn':'mwEdHint'},
      short?t('有音素不足一帧（约 11.61 ms），请拉长或合并。','A phoneme is shorter than one frame (~11.61 ms). Lengthen or merge it.'):t('拖动分界线调时值；模型最短约 11.61 ms。','Drag boundaries to retime. Model minimum ≈ 11.61 ms.'),
      manual&&(auto?t(' 原始：',' Auto: ')+advice.phonemes.map(p=>`${p.symbol} ${p.ticks}`).join(' / '):' '+(advice?.error||t('无自动建议','No auto suggestion')))));
}

function MusicVoicePoint({points,duration,spec,active,select,apply,disabled,t}){
  const i=points.findIndex(p=>p[0]===active),[x,y]=points[i]||[active??0,musicVocalValue(points,active??0,spec.base)];
  const tick=React.useRef(null),value=React.useRef(null),[error,tell]=React.useState('');
  function save(move=false){
    const a=tick.current,b=value.current;
    if(!a.reportValidity()||!b.reportValidity())return;
    const next=musicVocalAnchor(points,duration,spec,+a.value,+b.value,move?x:null);
    if(!next)return tell(t('目标已有锚点或超过 4096 点。','Occupied destination or 4096-point limit.'));
    if(apply(next)!==false){select(+a.value);tell('');}
  }
  function keys(e){
    if(mwVoiceIME(e))return;
    if(e.key==='Escape'){tick.current.value=x;value.current.value=y;tell('');}
    if(e.key==='Enter'){e.preventDefault();save(i>=0);}
  }
  return mwVoiceRow(
    mwVoiceButton('‹',()=>select(points[i<0?points.length-1:i-1][0]),!points.length||i===0,t('上一锚点','Previous point')),
    mwVoiceHint(`${i+1} / ${points.length}`),
    mwVoiceButton('›',()=>select(points[i+1][0]),i+1>=points.length,t('下一锚点','Next point')),
    h('label',{className:'mwEdField'},'tick',h('input',{ref:tick,type:'number',defaultValue:x,required:true,step:1,min:0,max:duration,onKeyDown:keys,disabled,style:{width:75}})),
    h('label',{className:'mwEdField'},t('值','Value'),h('input',{ref:value,type:'number',defaultValue:y,required:true,step:'any',min:spec.min,max:spec.max,onKeyDown:keys,disabled,style:{width:86}}),spec.unit),
    mwVoiceButton(t('写点','Set point'),()=>save(),disabled,t('在指定 tick 新增或更新锚点','Add or replace the point at this tick')),
    mwVoiceButton(t('移动','Move'),()=>save(true),disabled||i<0,t('修改所选锚点的位置和值','Move the selected point and change its value')),
    mwVoiceButton(t('删点','Delete point'),()=>{if(apply(musicVocalAnchor(points,duration,spec,x,null))!==false)select(null);},disabled||i<0),
    error&&h('span',{role:'alert',className:'mwEdWarn'},error));
}

function MusicVoiceCurve({notes,lane,role,tool,setTool,left,right,commit,disabled,t,head}){
  const single=notes.length===1,n=notes[0],spec=musicVocalSpec(lane,role),{min,max,base,unit,scale}=spec;
  const start=single?n.start:Math.max(left,Math.min(...notes.map(n=>n.start)));
  const end=single?n.start+n.duration:Math.min(right,Math.max(...notes.map(n=>n.start+n.duration)));
  const span=end-start,points=n.vocalCurves?.[lane]||[],mode=tool==='anchor'&&!single?'pencil':tool;
  const [preview,show]=React.useState(null),[active,select]=React.useState(null),drag=React.useRef(null);
  const height=92,pad=6,px=x=>mwVoicePercent((x-start)/span),py=y=>pad+(max-y)/(max-min)*(height-pad*2);
  const manual=notes.filter(note=>note.vocalCurves?.[lane]?.length);
  const apply=next=>commit([{note:n,next}]);
  function cancel(){drag.current=null;show(null);}
  // Keep the selected anchor through a successful save. Cancel an in-flight
  // gesture if the lane is externally replaced while the pointer is down.
  const stamp=React.useMemo(()=>JSON.stringify(notes.map(n=>n.vocalCurves?.[lane])),[notes,lane]);
  React.useLayoutEffect(cancel,[stamp]);
  function sample(e,rect){
    const x=mwVoiceClamp((e.clientX-rect.left)/rect.width,0,1),y=mwVoiceClamp((e.clientY-rect.top-pad)/(height-pad*2),0,1);
    return [start+Math.round(span*x),Math.round((max-y*(max-min))*scale)/scale];
  }
  function begin(e){
    if(disabled||e.button!==0||drag.current)return;
    e.preventDefault();e.stopPropagation();const el=e.currentTarget,rect=el.getBoundingClientRect();
    if(!rect.width)return;
    el.focus({preventScroll:true});el.setPointerCapture(e.pointerId);
    const [x]=sample(e,rect),radius=Math.max(1,Math.round(5*span/rect.width));
    const d={id:e.pointerId,rect,path:new Map(),x:e.clientX,y:e.clientY,lo:x,hi:x,radius};drag.current=d;
    if(mode==='anchor'){
      const i=points.findIndex(([tick,v])=>Math.abs(tick+n.start-x)<=radius&&Math.abs(py(v)+rect.top-e.clientY)<7);
      if(i>=0){d.index=i;d.from=points[i][0];select(d.from);return;}
    }
    move(e);
  }
  function move(e,finish=false){
    const d=drag.current;if(!d||d.id!==e.pointerId)return;
    if(disabled){cancel();return;}
    let [x,y]=sample(e,d.rect),edits;
    if(mode==='anchor'){
      if(d.index!=null){
        if(!d.moved&&Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)<3){if(finish)cancel();return;}
        d.moved=true;
        x=n.start+mwVoiceClamp(x-n.start,(points[d.index-1]?.[0]??-1)+1,(points[d.index+1]?.[0]??n.duration+1)-1);
      }
      const next=musicVocalAnchor(points,n.duration,spec,x-n.start,y,d.from);
      edits=[{note:n,next:next||[...points,[x-n.start,y]]}];
    }else{
      const erase=mode==='eraser';let path;
      if(erase){
        d.lo=Math.min(d.lo,x);d.hi=Math.max(d.hi,x);
        path=[[Math.max(start,d.lo-d.radius),base],[Math.min(end,d.hi+d.radius),base]];
      }else{
        // Reversing the pencil replaces the crossed samples, not just its tip.
        if(d.last!==undefined)for(const k of d.path.keys())if(k>Math.min(x,d.last)&&k<Math.max(x,d.last))d.path.delete(k);
        d.path.set(x,y);d.last=x;path=Array.from(d.path).sort((a,b)=>a[0]-b[0]);
      }
      edits=notes.map(note=>({note,next:musicVocalStroke(note,lane,spec,path,erase)}));
    }
    if(!finish){show({edits,x,y,erase:mode==='eraser'?[d.lo-d.radius,d.hi+d.radius]:null});return;}
    cancel();if(commit(edits)!==false)select(mode==='anchor'?x-n.start:null);
  }
  function trace(note,i){
    const values=preview?.edits[i].next||note.vocalCurves?.[lane]||[];
    const line=[[0,values[0]?.[1]??base],...values,[note.duration,values.at(-1)?.[1]??base]];
    return h('svg',{key:note.id,x:px(note.start),width:mwVoicePercent(note.duration/span),height,overflow:'hidden',pointerEvents:'none'},
      h('rect',{width:'100%',height,fill:i%2?'var(--bg)':'var(--base)',stroke:'var(--b)'}),
      h('line',{x2:'100%',y1:py(base),y2:py(base),stroke:'var(--line)',strokeDasharray:'4 3'}),
      h('svg',{width:'100%',height,viewBox:`0 0 1000 ${height}`,preserveAspectRatio:'none'},
        h('polyline',{points:line.map(([x,y])=>`${1000*x/note.duration},${py(y)}`).join(' '),stroke:values.length?'var(--hot)':'var(--sub)',fill:'none',strokeWidth:values.length?2:1,vectorEffect:'non-scaling-stroke'})),
      !single&&h('text',{x:4,y:14,fill:'var(--sub)',fontSize:11},note.lyric),
      single&&mode==='anchor'&&values.map(([x,y],j)=>h('circle',{key:j,cx:mwVoicePercent(x/note.duration),cy:py(y),r:active===x?4:2.8,fill:active===x?'var(--brand)':'var(--ink)',stroke:'var(--base)'})));
  }
  const tools=[['pencil',t('手绘','Pencil')],['anchor',t('锚点','Points')],['eraser',t('局部擦除','Eraser')]];
  return h(React.Fragment,null,
    mwVoiceRow(...tools.map(([id,text])=>mwVoiceButton(text,()=>{cancel();setTool(id);},id==='anchor'&&!single,id==='anchor'&&!single?t('单选音符可精调','Select one note for precise editing'):text,
      {key:id,'aria-pressed':id===mode,className:id===mode?'mwEdOn':undefined})),
      mwVoiceHint(single?`${n.lyric} · ${n.duration} tick · `+(points.length?t('手调','Manual'):t('原始','Default')):t(`页内 ${notes.length} 音 · 手调 ${manual.length}`,`${notes.length} visible · ${manual.length} edited`)),
      mwVoiceHint(preview?`${preview.x-(single?n.start:0)} tick · ${preview.erase?base:preview.y}${unit}`:t('基线 ','Base ')+base+unit),
      h(MusicVoiceConfirm,{label:single?t('恢复本音','Reset note'):t('恢复所选整音','Reset entire notes'),disabled:disabled||!manual.length,apply:()=>{commit(manual.map(note=>({note,next:[]})));select(null);},t})),
    h('div',{style:{display:'flex',alignItems:'stretch',background:'var(--bg2)'}},
      h('div',{className:'mwVoiceAxis'},...([max,base,min].map(v=>h('span',{key:v,style:{top:py(v)}},v+unit)))),
      h('svg',{height,tabIndex:0,style:{minWidth:0,flex:1,touchAction:'none',cursor:disabled?'not-allowed':'crosshair',userSelect:'none'},
        'aria-label':t('人声参数曲线','Vocal curve')+' · '+lane,onKeyDown:e=>{if(!mwVoiceIME(e)&&e.key==='Escape'&&drag.current){e.stopPropagation();e.preventDefault();cancel();}},
        onPointerDown:begin,onPointerMove:e=>move(e),onPointerUp:e=>move(e,true),onLostPointerCapture:cancel,onPointerCancel:cancel},
        notes.map(trace),preview?.erase&&h('rect',{x:px(preview.erase[0]),width:mwVoicePercent((preview.erase[1]-preview.erase[0])/span),height,fill:'var(--brand)',opacity:.15}),
        head(start,end))),
    single&&mode==='anchor'&&h(MusicVoicePoint,{key:JSON.stringify([active,points]),points,duration:n.duration,spec,active,select,apply,disabled,t}),
    h('div',{className:'mwEdHint'},mode==='anchor'?t('点空白加锚点，拖点调整。选择锚点后可精确输入。','Click to add; drag or enter precise values.'):t('松开写入，Esc 取消。多选可连画，跳过休止与未选音。','Release to apply, Esc to cancel. Draw across selected notes; gaps and unselected notes are skipped.')));
}

function MusicVocalLanes({track,notes,pageNotes,left,right,choose,change,t,head,loadVocalInfo,roll,width,time,scrollRef,onScroll}){
  const [lane,setLane]=React.useState(''),[tool,setTool]=React.useState('pencil');
  const [pick,setPick]=React.useState(null),[state,update]=React.useState(null),[retry,reload]=React.useState(0);
  const open=!!lane,phones=lane==='phonemes',span=right-left;
  const visible=notes.filter(n=>n.start<right&&n.start+n.duration>left),one=notes.length===1?visible[0]:null;
  const ids=new Set(visible.map(n=>n.id)),locked=track.locked||notes.some(n=>n.locked);
  const select=i=>setPick({id:one?.id,i}),active=one&&pick?.id===one.id?pick.i:0;
  const model=track.voice||'qixuan-2.7.0';
  const bank=model.startsWith('qixuan')?t('绮萱','Qixuan'):model.startsWith('beike')?t('贝壳','Beike'):model;
  const labels=[t('音素','Phonemes'),t('增益','Gain'),t('发音速度','Articulation speed'),t('声线','Gender'),t('气声','Breathiness'),t('有声度','Voicing')];
  const tooltip=i=>i===2?t('发音速度倍率，不是 MIDI 力度或音量。','Articulation speed multiplier, not MIDI velocity or gain.'):labels[i];
  const label=labels[mwVoiceKeys.indexOf(lane)];
  // Editing a curve or hand-timing a syllable never changes its automatic
  // suggestion. Debounce only dictionary inputs, not the whole project revision.
  const request=React.useMemo(()=>{
    if(!open||!pageNotes.length)return null;
    // Keep multi-character pronunciations intact at page breaks. On very
    // long tracks prefer the active page plus neighbouring syllables.
    let list=track.notes;
    if(list.length>5000){
      list=[...list].sort((a,b)=>a.start-b.start);
      const center=one?.start??(left+right)/2;
      const index=list.findIndex(n=>n.start+n.duration>center);
      const from=mwVoiceClamp((index<0?list.length:index)-2500,0,list.length-5000);
      list=list.slice(from,from+5000);
    }
    if(one&&!list.some(n=>n.id===one.id))list=[one,...list.slice(0,4999)];
    return JSON.stringify([model,track.role,retry,list.map(({id,start,duration,lyric,pinyin,consonant})=>({id,start,duration,lyric,pinyin,consonant}))]);
  },[open,pageNotes,model,track.role,track.notes,retry,one?.id,left,right]);
  React.useEffect(()=>{
    if(!request)return;
    const ctrl=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const info=await loadVocalInfo({...track,notes:JSON.parse(request)[3]},ctrl.signal);
        if(!Array.isArray(info?.symbols)||!Array.isArray(info?.notes))throw Error(t('未取得声库字典','No voice dictionary returned'));
        if(!ctrl.signal.aborted)update({request,info,map:new Map(info.notes.map(n=>[n.id,n]))});
      }catch(e){if(!ctrl.signal.aborted)update({request,error:e.message||String(e)});}
    },120);
    return ()=>{clearTimeout(timer);ctrl.abort();};
  },[request]);
  React.useLayoutEffect(()=>{
    const el=scrollRef.current,grid=roll.current;if(!open||!el||!grid)return;
    const sync=()=>{el.style.width=grid.clientWidth+'px';el.scrollLeft=grid.scrollLeft;};
    sync();const observer=new ResizeObserver(sync);observer.observe(grid);return ()=>observer.disconnect();
  },[open,width,roll,scrollRef]);
  const loaded=state?.request===request?state:null,info=loaded?.info;
  const advice=n=>loaded?.map?.get(n.id);
  function partsOf(n){
    const parts=n.phonemes||advice(n)?.phonemes;
    return n.lyric!=='-'&&mwValidPhones(parts,n.duration)?parts:[];
  }
  const allowed=n=>/^[一-鿿]$/u.test(n.lyric||'');
  const supported=k=>!musicVocalSpec(k,track.role)?.variance||!!info?.supportsVariance;
  function commit(edits){
    const changes=edits.filter(({note,next})=>JSON.stringify(phones?note.phonemes:note.vocalCurves?.[lane]||[])!==JSON.stringify(next));
    if(!changes.length)return true;
    if(locked||!info||!supported(lane))return false;
    return change(t('人声','Vocal')+' · '+label,a=>{
      if(a.voice!==track.voice||a.role!==track.role)throw Error(t('声库或角色已变更，请重试。','Voice or role changed. Try again.'));
      const error=musicApplyVocalLanes(a,lane,changes,info);
      if(error)throw Error(error==='limit'?t('单条曲线不能超过 4096 点。','A curve cannot exceed 4096 points.'):t('音符已变更、锁定或参数无效，请重新选择。','Note changed, locked or invalid. Select again.'));
    });
  }
  const write=next=>commit([{note:one,next}]);
  function rowNote(n){
    const selected=one?.id===n.id,parts=partsOf(n),desc=mwVoiceMarkers(n,advice(n),t);
    const pickNote=i=>{if(!selected)choose(track,[n]);setPick({id:n.id,i});};
    return h('div',{key:n.id,className:'mwVoiceCell','data-current':ids.has(n.id)?'yes':undefined,
      style:{left:mwVoicePercent((n.start-left)/span),width:mwVoicePercent(n.duration/span)}},
      mwVoiceButton(desc,()=>pickNote(0),false,desc+' · '+n.duration+' tick',{className:'mwVoiceName'}),
      parts.length?h(MusicVoiceStrip,{key:JSON.stringify([selected,locked,n.duration]),note:n,parts,selected:selected&&phones,
        select:pickNote,active:selected&&phones?active:-1,disabled:locked||!allowed(n)||!info,commit:write,t}):
        mwVoiceButton(n.lyric==='-'?'—':'…',()=>pickNote(0),false,advice(n)?.error||desc,{className:'mwVoiceName'}));
  }
  function body(){
    if(!pageNotes.length)return h('div',{className:'mwEdHint'},t('本页没有音符。','No notes on this page.'));
    if(!info)return loaded?.error?mwVoiceRow(h('span',{className:'mwEdWarn',role:'alert'},loaded.error),mwVoiceButton(t('重试','Retry'),()=>reload(n=>n+1))):
      mwVoiceRow(h('progress',{'aria-label':t('读取声库','Reading voice bank')}),mwVoiceHint(t('读取声库字典…','Reading voice dictionary…')));
    if(!visible.length||phones&&!one)return h('div',{className:'mwEdHint'},phones?t('点一个字，拖动音素分界线或精确改时值。','Pick a syllable to drag boundaries or edit exact durations.'):t('在卷帘选择一个或多个音符，或点上方字音。','Select notes in the piano roll or click a syllable.'));
    if(phones&&!allowed(one))return h('div',{className:'mwEdHint'},one.lyric==='-'?t('延音沿用前字，不单独写音素。可编辑本音的参数曲线。','Ties inherit the previous syllable. Curves remain editable.'):t('请填入 A2 支持的单个汉字（U+4E00–9FFF）。','Enter one A2-supported Chinese character (U+4E00–9FFF).'));
    if(!supported(lane))return h('div',{className:'mwEdHint'},t('当前声库不支持此曲线。','This voice does not support this curve.'));
    const key=JSON.stringify([lane,left,right,locked,model,track.role,visible.map(n=>[n.id,n.start,n.duration,n.lyric])]);
    return phones?h(MusicVoicePhones,{key,note:one,parts:partsOf(one),advice:advice(one),info,active,select,commit:write,disabled:locked,t,time}):
      h(MusicVoiceCurve,{key,notes:visible,lane,role:track.role,tool,setTool,left,right,commit,disabled:locked,t,head});
  }
  function keys(e){
    if(mwVoiceIME(e)||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;
    const k=mwVoiceKeys[Number(e.key)-1];if(!k||!supported(k))return;
    e.preventDefault();e.stopPropagation();setLane(k);
  }
  const title=t('音素与曲线','Phonemes & curves');
  return h('section',{className:'mwVoice',onKeyDown:keys,'aria-label':title},
    h('style',null,`
      .mwEd .mwVoice{min-width:0;border-bottom:1px solid var(--line);background:var(--bg)}
      .mwEd .mwVoiceRow{padding:3px 7px;gap:4px}.mwEd .mwVoiceRow button,.mwEd .mwVoiceRow select{height:23px;padding-inline:6px}
      .mwEd .mwVoiceRow strong{color:var(--ink);font-size:11px}.mwEd .mwVoice .mwEdHint,.mwEd .mwVoice .mwEdWarn{padding:2px 8px 4px;font-size:11px}
      .mwVoiceScroll{overflow-x:auto;overflow-y:hidden;max-width:100%;background:var(--base)}.mwVoiceTime{display:flex;height:39px;position:relative}
      .mwVoiceAxis{flex:none;position:relative;text-align:center;width:51px;background:var(--bg);color:var(--sub);font-size:10px;border-right:1px solid var(--line)}
      .mwVoiceAxis span{position:absolute;inset-inline:0;transform:translateY(-50%)}.mwVoiceTime>.mwVoiceAxis{position:sticky;left:0;z-index:2;line-height:19px}
      .mwVoiceCell{position:absolute;overflow:hidden;top:0;height:39px;border-inline-end:1px solid var(--line);background:var(--bg)}.mwVoiceCell[data-current]{background:var(--wash)}
      .mwEd .mwVoice button.mwVoiceName,.mwEd .mwVoice button.mwVoiceBox{display:block;font-size:11px;padding:0 2px;width:100%;border:none;height:19px;overflow:hidden;border-radius:0;background:transparent;text-align:left}
      .mwEd .mwVoice .mwVoiceStrip{position:relative;background:var(--base);overflow:hidden}.mwEd .mwVoice button.mwVoiceBox{position:absolute;height:100%;text-align:center;border-inline-end:1px solid var(--line);background:var(--bg2);color:var(--sub)}
      .mwEd .mwVoice button.mwVoiceBox.mwEdOn,.mwEd .mwVoice button.mwVoiceBox:hover,.mwEd .mwVoice button.mwVoiceName:hover{color:var(--hot);background:var(--wash)}
      .mwVoiceEdge{position:absolute;inset-block:0;width:9px;transform:translateX(-50%);cursor:ew-resize;touch-action:none;user-select:none;display:grid;justify-content:center}
      .mwVoiceEdge:after{content:'';width:2px;background:var(--ink)}.mwVoiceEdge:hover:after{background:var(--brand);width:4px}
    `),
    mwVoiceRow(mwVoiceButton((open?'▾ ':'▸ ')+title,()=>setLane(open?'':'phonemes'),false,title,{'aria-expanded':open}),
      open&&mwVoiceKeys.map((k,i)=>mwVoiceButton(`${i+1} ${labels[i]}`,()=>setLane(k),!supported(k),tooltip(i)+' · '+(i+1),{key:k,'aria-pressed':lane===k,className:lane===k?'mwEdOn':undefined})),
      mwVoiceHint(`${bank} · A2`),open&&locked&&mwVoiceHint(t('选区已锁定','Selection locked')),
      open&&info&&!info.supportsVariance&&mwVoiceHint(t('此声库无气声/有声度','No breathiness or voicing for this bank'))),
    open&&h('div',{className:'mwVoiceScroll',ref:scrollRef,onScroll},h('div',{className:'mwVoiceTime',style:{minWidth:width+51}},
      h('div',{className:'mwVoiceAxis'},t('字音','Lyric'),h('br'),t('音素','Phones')),
      h('div',{style:{position:'relative',flex:1,overflow:'hidden'}},pageNotes.map(rowNote),h('svg',{width:'100%',height:39,style:{pointerEvents:'none',position:'absolute'}},head(left,right))))),
    open&&body());
}
