// Compiled alongside editor.js inside the client plugin's apply() scope.
export function musicLyricRanges(notes,scope,selected){
  const all=[...notes].sort((a,b)=>a.start-b.start||a.key-b.key);
  const at=all.findIndex(n=>n.id===scope.targets[0]?.id);
  return {all,from:at<0?[]:all.slice(at),selection:selected?scope.targets:[],phrase:scope.phrase,
    previous:at>0?all[at-1]:null,next:at<0?null:all[at+1]??null};
}

export function musicLyricBaseline(notes){
  return notes.map(({id,start,duration,key,lyric})=>({id,start,duration,key,lyric}));
}

// A pasted passage uses only the prefix it needs. Never truncate text, skip
// locked notes or retarget the draft after the score changes.
export function musicLyricPreview(track,base,current,text,from,split=musicLyricChars,plan=musicLyricPlan){
  const chars=split(text),count=chars.length,targets=from?base.slice(0,count):base;
  const stale=(!from&&current.length!==base.length)||targets.some((n,i)=>{
    const a=current[i];return !a||a.id!==n.id||a.start!==n.start||a.duration!==n.duration||a.key!==n.key||a.lyric!==n.lyric;
  });
  if(stale)return {chars,count,targets,error:'stale',changes:[]};
  return {...plan(track,targets,text),chars,targets};
}

// Keep only unsent text and lyric baselines, never entire projects or curves.
const mwLyricDrafts=new Map();
function rememberMusicLyrics(key,draft){
  mwLyricDrafts.delete(key);
  if(!draft)return true;
  const size=key.length+draft.text.length+draft.targets.reduce((s,n)=>s+64+n.id.length+(n.lyric?.length||0),0);
  const budget=1024*1024;
  if(size>budget)return false;
  let used=size;for(const entry of mwLyricDrafts.values())used+=entry.size;
  while(mwLyricDrafts.size>=32||used>budget){
    const first=mwLyricDrafts.keys().next().value;
    used-=mwLyricDrafts.get(first).size;mwLyricDrafts.delete(first);
  }
  mwLyricDrafts.set(key,{draft,size});return true;
}

function mwLyricText(notes,lines=false){
  return notes.map((n,i)=>{
    const prev=notes[i-1],breakHere=lines&&prev&&n.start-prev.start-prev.duration>=120;
    return (breakHere?'\n':'')+(n.lyric||'□');
  }).join('');
}

function mwLyricIssue(plan,t){
  if(!plan)return '';
  const at=plan.index==null?'':t(`第 ${plan.index+1} 音：`,`Note ${plan.index+1}: `);
  if(plan.error)return at+({length:t('字数与音符数不符','Character count does not match notes'),
    character:t('每音限一个汉字或 -','Enter one Han character or - per note'),locked:t('请先解锁','Unlock before editing'),
    phonemes:t('改为延音前，请先在音素面板还原手动音素','Reset manual phonemes in the phoneme panel before tying this note'),
    tie:t('延音须紧接前一个字','A tie must follow a syllable without a gap'),stale:t('原词或音符已变，请重新读取','Lyrics or notes changed. Reload before editing')}[plan.error]);
  return [plan.review?t(`涉及 ${plan.review} 个手调或导入音符，仅改歌词`,`Lyrics only on ${plan.review} tuned or imported notes`):'',
    plan.pronunciation?t(`保留 ${plan.pronunciation} 音的发音设置，请复核拼音、声母与手动音素`,`Check ${plan.pronunciation} preserved pinyin, onset or phoneme overrides`):''].filter(Boolean).join(' · ');
}

function mwLyricButton(label,action,disabled=false,title,extra){
  return h('button',{type:'button',onClick:action,disabled,title,'aria-label':title,...extra},label);
}
function mwLyricIME(e,composing){return composing||e.nativeEvent.isComposing||e.keyCode===229;}

// A right-click within a sparse selection must preserve the selected group;
// the “from here” and “phrase” entries always start at the clicked note.
export function musicLyricPopupRanges(track,popup,scopeOf=musicLyricScope){
  const hit=track.notes.find(n=>n.id===popup.id);
  if(!hit)return null;
  const scope=scopeOf(track.notes,[hit],hit.start,hit.start+hit.duration);
  const ranges=musicLyricRanges(track.notes,scope,true);
  const selected=new Set(popup.selectedIds||[]);
  if(selected.has(hit.id)){
    const ns=ranges.all.filter(n=>selected.has(n.id));
    ranges.selection=ns.length===selected.size?ns:[];
  }
  return {...ranges,hit};
}

export function musicLyricPopupPosition({x,y},width,height,vw,vh){
  const cap=(n,hi)=>Math.max(6,Math.min(n,hi-6));
  return {left:Math.round(cap(x,vw-width)),top:Math.round(cap(y+height+12>vh?y-height-12:y+6,vh-height))};
}

// The browser's top layer avoids clipping by either scroll pane.
function MusicLyricFloat({popup,roll,menu,label,close,keys,children}){
  const ref=React.useRef(null);
  React.useLayoutEffect(()=>{
    const el=ref.current,doc=el.ownerDocument,prior=doc.activeElement,viewport=doc.defaultView;
    const note=Array.from(roll.current?.querySelectorAll('[data-note]')||[]).find(v=>v.dataset.note===popup.id);
    if(!popup.point&&note){
      const box=note.getBoundingClientRect(),pane=roll.current.getBoundingClientRect();
      if(box.right<pane.left+55||box.left>pane.right||box.bottom<pane.top+23||box.top>pane.bottom)
        note.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    }
    const place=()=>{
      const box=(note||roll.current)?.getBoundingClientRect();
      const point=menu&&popup.point||{x:box?.left??12,y:box?.bottom??12};
      const {left,top}=musicLyricPopupPosition(point,el.offsetWidth,el.offsetHeight,viewport.innerWidth,viewport.innerHeight);
      el.style.left=left+'px';el.style.top=top+'px';
    };
    el.showModal();place();
    const focus=el.querySelector(menu?'button:not(:disabled)':'input');
    focus?.focus({preventScroll:true});if(!menu)focus?.select();
    const observer=new ResizeObserver(place);observer.observe(el);viewport.addEventListener('resize',place);
    return ()=>{observer.disconnect();viewport.removeEventListener('resize',place);el.close();if(prior?.isConnected)prior.focus?.({preventScroll:true});};
  },[popup,roll,menu]);
  function onKeyDown(e){
    e.stopPropagation();
    if(menu&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
      const list=Array.from(ref.current.querySelectorAll('button:not(:disabled)'));
      const i=list.indexOf(e.target),next=e.key==='Home'?0:e.key==='End'?list.length-1:(i+(e.key==='ArrowDown'?1:-1)+list.length)%list.length;
      e.preventDefault();list[next]?.focus();return;
    }
    keys?.(e);
  }
  return h('dialog',{ref,className:'mwLyricFloat','aria-label':label,onKeyDown,onCancel:e=>{e.preventDefault();close();},
    onClick:e=>{if(e.target!==ref.current)return;const r=e.currentTarget.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}},children);
}

function MusicEditorLyrics({track,popup,roll,openLyric,apply,removeTargets,t,draftKey,close}){
  const ranges=React.useMemo(()=>musicLyricPopupRanges(track,popup),[track.notes,popup]);
  const [panel,setPanel]=React.useState(popup.kind);
  const [batch,setBatch]=React.useState(()=>({mode:popup.kind==='all'?'all':(ranges?.selection.length>1?'selection':'from')}));
  const [draft,setDraft]=React.useState(()=>mwLyricDrafts.get(draftKey)?.draft??null);
  const [composing,compose]=React.useState(false),input=React.useRef(null),confirm=React.useRef(null);
  const [failed,fail]=React.useState(false);
  const hit=ranges?.hit,initial=hit?.lyric||'',value=draft?.text??initial;
  const plan=React.useMemo(()=>hit&&draft&&!composing?musicLyricPreview(track,draft.targets,[hit],value,false):null,[track,hit,draft,composing,value]);
  const review=!!(plan?.review||plan?.pronunciation),locked=track.locked||hit?.locked;
  function update(text){
    const d=text==null||text===initial?null:{text,targets:draft?.targets??musicLyricBaseline([hit])};
    rememberMusicLyrics(draftKey,d);setDraft(d);fail(false);
  }
  function open(mode,text){if(!composing){setBatch({mode,text});setPanel('batch');}}
  function commit(targets,text){
    if(apply(targets,text)===false){fail(true);return false;}
    rememberMusicLyrics(draftKey,null);return true;
  }
  function finish(next){
    if(composing||locked||plan?.error)return;
    if(plan?.changes.length&&!commit(plan.targets,value))return;
    if(next&&!next.locked)openLyric(next);else close();
  }
  function keys(e){
    if(mwLyricIME(e,composing)||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='Escape'){e.preventDefault();update(null);close();return;}
    if(e.target!==input.current||!['Enter','Tab'].includes(e.key))return;
    if(e.key==='Tab'&&(!ranges[e.shiftKey?'previous':'next']||plan?.error))return;
    e.preventDefault();if(e.repeat)return;
    if(review){confirm.current?.focus();return;}
    if(plan?.count>1){open('from',value);return;}
    finish(e.key==='Tab'?(e.shiftKey?ranges.previous:ranges.next):null);
  }
  const css=h('style',null,mwLyricsCSS),label=t('编辑歌词','Edit lyrics');
  if(!hit)return h(React.Fragment,null,css,h(MusicLyricFloat,{popup,roll,menu:true,label,close},
    h('div',{role:'alert'},t('原音符已移除，未写入。','The note was removed. No update.')),mwLyricButton(t('关闭','Close'),close)));
  if(panel==='menu'){
    const entry=(text,fn,disabled=false)=>mwLyricButton(text,fn,disabled,undefined,{role:'menuitem'});
    return h(React.Fragment,null,css,h(MusicLyricFloat,{popup,roll,menu:true,label,close},
      h('div',{role:'menu',className:'mwLyricMenu','aria-label':label},
        entry(t('修改单字','Edit syllable')+' · '+(hit.lyric||'□'),()=>setPanel('quick'),locked),
        entry(t('批量编辑歌词…','Edit lyrics…'),()=>open(ranges.selection.length>1?'selection':'from'),track.locked),
        ranges.selection.length>1&&entry(t('从此音符填词…','Fill from here…'),()=>open('from'),track.locked),
        entry(t('编辑整句…','Edit phrase…'),()=>open('phrase'),track.locked),
        entry(t('编辑全部歌词…','Edit all lyrics…'),()=>open('all'),track.locked),
        entry(t('删除选中音符','Delete selected notes')+(ranges.selection.length>1?` (${ranges.selection.length})`:''),()=>{if(removeTargets(ranges.selection))close();},
          !ranges.selection.length||track.locked||ranges.selection.some(n=>n.locked)))));
  }
  if(panel==='batch'||panel==='all')return h(React.Fragment,null,css,h(MusicLyricDialog,{track,ranges,dialog:batch,t,close,
    commit:(targets,text)=>{if(!commit(targets,text))return false;close();return true;}}));
  const issue=failed?t('写入失败，原词未变。','Write failed. Lyrics unchanged.'):locked?t('请先解锁。','Unlock first.'):
    plan?.count>1?t('按回车打开批量填词。','Press Enter for batch entry.'):mwLyricIssue(plan,t);
  return h(React.Fragment,null,css,h(MusicLyricFloat,{popup,roll,label:t('修改单字','Edit syllable'),keys,close:()=>{if(!composing)close();}},
    h('div',{className:'mwLyricQuick'},
      h('input',{type:'text',ref:input,value,readOnly:locked,'aria-label':t('单音歌词','Note lyric'),maxLength:4096,autoComplete:'off',spellCheck:false,
        title:t('回车写入 · Tab 换音 · Esc 放弃 · 粘贴整段批量编辑','Enter applies · Tab moves · Esc discards · Paste a passage to edit in bulk'),
        onChange:e=>update(e.currentTarget.value),onCompositionStart:()=>compose(true),onCompositionEnd:()=>compose(false),
        onPaste:e=>{if(composing||locked)return;const text=e.clipboardData.getData('text/plain');if(musicLyricChars(text).length>1){e.preventDefault();open('from',text);}}}),
      mwLyricButton(plan?.count>1?t('批量','Batch'):review?t('确认改词','Confirm'):'↵',()=>plan?.count>1?open('from',value):finish(),
        composing||locked||!plan?.changes.length&&!(plan?.count>1),t('写入歌词','Apply lyric'),{ref:confirm,className:'mwEdOn'}),
      mwLyricButton('×',()=>{update(null);close();},composing,t('取消','Cancel'))),
    issue&&h('div',{className:plan?.error||locked||failed?'mwEdWarn':'mwEdHint',role:'status'},issue)));
}

function MusicLyricDialog({ranges,track,dialog,t,close,commit}){
  const modal=React.useRef(null),field=React.useRef(null),confirm=React.useRef(null);
  const [composing,compose]=React.useState(false),[failed,setFailed]=React.useState(false),[page,setPage]=React.useState(0);
  const [mode,setMode]=React.useState(dialog.mode),from=mode==='from',notes=ranges[mode];
  const makeDraft=m=>{
    const text=m==='from'?'':mwLyricText(ranges[m],true);
    return {targets:musicLyricBaseline(ranges[m]),text,original:text};
  };
  const [drafts,setDrafts]=React.useState(()=>{
    const entry=dialog.seed??makeDraft(dialog.mode);
    return {[dialog.mode]:dialog.text==null?entry:{...entry,text:dialog.text}};
  });
  const draft=drafts[mode],{text,targets}=draft;
  const plan=React.useMemo(()=>composing?null:musicLyricPreview(track,targets,notes,text,from),[track,targets,notes,text,from,composing]);
  const ready=text!==draft.original&&!!plan?.changes.length,review=!!(plan?.review||plan?.pronunciation);
  const size=16,pages=Math.max(1,Math.ceil(targets.length/size)),start=page*size;
  const title=t('编辑歌词','Edit lyrics'),count=plan?.count??0;
  const labels={from:t('从当前音符起','From this note'),selection:t('选中范围','Selection'),phrase:t('整句','Phrase'),all:t('全轨歌词','All lyrics')};
  React.useLayoutEffect(()=>{const d=modal.current;d.showModal();return ()=>d.close();},[]);
  React.useLayoutEffect(()=>{field.current.focus();field.current.select();},[mode]);
  function switchTo(m,reset=false){
    if(composing)return;
    if(!drafts[m]||reset)setDrafts({...drafts,[m]:makeDraft(m)});
    setMode(m);setPage(0);setFailed(false);
  }
  function submit(){if(ready&&!commit(plan.targets,text,mode))setFailed(true);}
  function keyDown(e){
    e.stopPropagation();if(mwLyricIME(e,composing))return;
    if(e.key==='Escape'){e.preventDefault();close();return;}
    if(e.key!=='Enter'||e.shiftKey)return;
    if(e.repeat){e.preventDefault();return;}
    if(e.target===field.current){e.preventDefault();if(ready){if(review)confirm.current.focus();else submit();}}
  }
  const issue=failed?t('写入失败，草稿已保留，请核对工程状态','Could not apply. Draft retained; check the project state.'):
    from&&!count&&!track.locked?'':from&&count>targets.length?t('超出轨尾，请减少字数','Too many characters for the remaining notes'):mwLyricIssue(plan,t);
  return h('dialog',{ref:modal,className:'mwLyricsDialog','aria-label':title,onKeyDown:keyDown,
    onCancel:e=>{e.preventDefault();if(!composing)close();}},
    h('div',{className:'mwEdRow'},h('strong',null,title),h('span',{className:'mwEdDim'},track.name)),
    h('div',{className:'mwEdRow'},...Object.keys(labels).map(m=>mwLyricButton(labels[m],()=>switchTo(m),!ranges[m].length||composing,undefined,
      {key:m,'aria-pressed':m===mode,className:m===mode?'mwEdOn':''}))),
    h('textarea',{ref:field,value:text,'aria-label':labels[mode],readOnly:!!track.locked,spellCheck:false,
      placeholder:from?t('粘贴或输入一段歌词，剩余音符保留原词','Paste a passage. Remaining notes keep their lyrics.'):labels[mode],
      onChange:e=>{setDrafts({...drafts,[mode]:{...draft,text:e.currentTarget.value}});setFailed(false);},
      onCompositionStart:()=>compose(true),onCompositionEnd:()=>compose(false)}),
    h('div',{className:'mwEdRow'},h('span',{className:'mwEdDim'},t('一音一字 · - 延音 · 忽略空白与常用标点 · Shift+Enter 换行','One character per note · - ties · Spaces and common punctuation ignored · Shift+Enter for newline')),
      h('span',{className:'mwEdSpacer'}),h('strong',null,composing?'…':t(`${count} 字 / ${targets.length} 音`,`${count} chars / ${targets.length} notes`))),
    h('div',{className:'mwEdRow'},t('对齐预览 · 原词 → 新词','Alignment · old → new'),h('span',{className:'mwEdSpacer'}),
      plan?.index!=null&&Math.floor(plan.index/size)!==page&&mwLyricButton(t('定位问题','Show issue'),()=>setPage(Math.floor(plan.index/size))),
      pages>1&&mwLyricButton('‹',()=>setPage(page-1),!page,t('上一页','Previous page')),pages>1&&`${page+1} / ${pages}`,
      pages>1&&mwLyricButton('›',()=>setPage(page+1),page>=pages-1,t('下一页','Next page'))),
    h('div',{className:'mwLyricCells'},...targets.slice(start,start+size).map((n,j)=>{
      const i=start+j,c=plan?.chars[i],old=n.lyric||'□',changed=c!=null&&c!==old;
      return h('div',{key:n.id,'data-changed':changed?'':undefined,'data-error':i===plan?.index?'':undefined,title:`MIDI ${n.key} · ${n.start} tick`},
        h('small',null,`#${i+1}`,notes[i]?.locked?t(' 锁',' locked'):''),
        h('span',null,changed?`${old} → ${c}`:c==null&&!from&&!composing?`${old} → □`:old));
    })),
    h('div',{role:'status',className:issue?'mwEdWarn':'mwEdHint'},issue||t(`仅写入当前范围 · 改动 ${plan?.changes.length??0} 音 · 保留拼音与曲线`,`Active scope only · ${plan?.changes.length??0} changes · Pronunciation and curves preserved`)),
    h('div',{className:'mwEdRow'},mwLyricButton(t('重读原词','Reload'),()=>switchTo(mode,true),composing),h('span',{className:'mwEdSpacer'}),
      mwLyricButton(t('取消','Cancel'),close),mwLyricButton(review?t('确认改词','Confirm lyrics'):t('写入歌词 ↵','Apply lyrics ↵'),submit,!ready,undefined,{ref:confirm,className:ready?'mwEdOn':''})));
}

const mwLyricsCSS=`
  .mwEd .mwLyricFloat{position:fixed;inset:auto;margin:0;max-width:min(270px,96vw);max-height:94vh;padding:5px;overflow:auto;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:9px;box-shadow:0 6px 24px color-mix(in srgb,var(--fg) 16%,transparent);font:inherit}
  .mwLyricFloat::backdrop{background:transparent}.mwLyricQuick{display:flex;align-items:center;gap:4px}
  .mwEd .mwLyricQuick input{width:66px;height:29px;font-size:16px;text-align:center}.mwLyricQuick button{flex:none}
  .mwEd .mwLyricMenu{display:grid;min-width:min(174px,88vw);gap:2px}.mwEd .mwLyricMenu button{background:transparent;text-align:left;padding:0 10px;border:0;height:30px}
  .mwEd .mwLyricMenu button:focus-visible{background:var(--wash);outline-offset:-2px}.mwEd .mwLyricFloat .mwEdHint,.mwEd .mwLyricFloat .mwEdWarn{padding:5px 4px 0;line-height:1.45}
  .mwEd .mwLyricsDialog{margin:auto;padding:10px;width:min(680px,94vw);max-height:90vh;overflow:auto;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:12px;font:inherit}
  .mwLyricsDialog::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent)}
  .mwEd .mwLyricsDialog .mwEdRow{border:0;padding:6px 2px;gap:6px;overflow-wrap:anywhere}
  .mwEd .mwLyricsDialog textarea{display:block;width:100%;height:clamp(80px,19vh,180px);resize:vertical;min-height:64px;color:var(--fg);background:var(--base);font:inherit;font-size:16px;line-height:1.7;letter-spacing:.1em;padding:8px;border:1px solid var(--line);border-radius:5px}
  .mwEd .mwLyricsDialog textarea:focus{outline:2px solid var(--brand);outline-offset:1px}
  .mwLyricsDialog .mwLyricCells{display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:4px;max-height:30vh;overflow:auto;margin-bottom:10px}
  .mwLyricCells>div{padding:5px;background:var(--base);border-radius:5px;text-align:center;overflow-wrap:anywhere}
  .mwLyricCells small{display:block;color:var(--sub)}.mwLyricCells [data-changed]{color:var(--hot);background:var(--wash);font-weight:600}
  .mwLyricCells [data-error]{box-shadow:inset 0 0 0 1px var(--dsw-alias-state-error-primary)}`;
