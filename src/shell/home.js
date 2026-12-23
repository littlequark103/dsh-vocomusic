// Applied inside the native Client closure. No project or session is created by browsing.
const musicHomeStyle = `
.emh{--line:var(--dsw-alias-border-l1);--edge:var(--dsw-alias-border-l2);--paper:var(--dsw-alias-bg-base);--surface:var(--dsw-alias-bg-layer-1);--fg:var(--dsw-alias-label-primary);--dim:var(--dsw-alias-label-secondary);--ink:var(--dsw-alias-brand-primary);--tint:color-mix(in srgb,var(--ink) 9%,var(--paper));--strong:color-mix(in srgb,var(--ink) 68%,var(--fg));--ok:var(--dsw-alias-state-success-primary);--bad:var(--dsw-alias-state-error-primary);background:var(--paper);color:var(--fg);font:inherit;font-size:14px;line-height:1.55;height:100%;min-height:0;min-width:0;overflow:auto;overflow-wrap:anywhere;container:musicHome / inline-size;scrollbar-width:thin;font-variant-numeric:tabular-nums;user-select:text}
.emh *{box-sizing:border-box;min-width:0}.emh-inner{width:min(100%,1040px);margin:auto;padding:26px clamp(16px,4.5cqw,52px) 55px}.emh .emh-row,.emh .emh-between{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.emh .emh-between{justify-content:space-between;gap:12px}.emh .emh-fill{flex:1 1 180px}.emh-stack{display:flex;flex-direction:column;gap:15px}.emh-small,.emh .emh-note{font-size:12px;line-height:1.6;color:var(--dim)}.emh .emh-note{margin-top:4px}.emh .emh-path{word-break:break-all;font-family:ui-monospace,monospace;font-size:11px;color:var(--dim)}.emh .emh-cut{display:block;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.emh h1,.emh h2,.emh h3,.emh p{margin:0}.emh h1{font-size:23px;line-height:1.4;letter-spacing:-.035em;font-weight:650}.emh h2{font-size:16px;font-weight:630}.emh h3{font-size:14px;font-weight:600}.emh strong{font-weight:600}.emh .emh-mark{color:var(--strong);display:inline-flex;align-items:center;justify-content:center;width:41px;height:41px;flex:none;border-radius:12px;background:var(--tint)}
.emh button,.emh input,.emh textarea,.emh select{font:inherit;font-size:13px;color:inherit;min-height:34px;min-width:0;max-width:100%;padding:6px 11px;background:var(--paper);border:1px solid var(--edge);border-radius:9px;line-height:1.5}.emh button,.emh summary,.emh select,.emh label:has(input[type=checkbox]){cursor:pointer}.emh button{font-weight:500;display:inline-flex;align-items:center;gap:6px;justify-content:center}.emh input::placeholder,.emh textarea::placeholder{color:var(--dim)}.emh textarea{width:100%;resize:vertical;min-height:112px;line-height:1.7}.emh input[type=checkbox]{inline-size:15px;height:15px;min-height:0;margin:0;accent-color:var(--ink)}.emh input[type=number]{width:110px}.emh button.emh-plain{background:transparent;border-color:transparent}.emh button.emh-primary,.emh button[aria-pressed=true]{background:var(--tint);border-color:color-mix(in srgb,var(--ink) 32%,var(--paper));color:var(--strong);font-weight:600}.emh button:disabled,.emh select:disabled{opacity:.48;cursor:default}.emh button:hover:not(:disabled),.emh summary:hover{background:color-mix(in srgb,var(--ink) 12%,var(--paper));color:var(--strong)}.emh :focus-visible{outline:2px solid var(--ink);outline-offset:2px}.emh fieldset{border:0;margin:0;padding:0}.emh fieldset:disabled{opacity:.72}.emh progress{width:130px;max-width:100%;accent-color:var(--ink);height:6px}.emh audio{max-width:100%;height:36px;display:block}
.emh .emh-bound,.emh .emh-block{padding:16px 18px;border:1px solid var(--line);border-radius:15px}.emh .emh-bound{background:linear-gradient(105deg,var(--tint),var(--paper) 84%);margin-top:6px}.emh .emh-bound .emh-small{margin-top:2px}.emh .emh-pill{display:inline-flex;font-size:11px;font-weight:500;line-height:20px;align-items:center;gap:5px;padding:1px 7px;border-radius:6px;color:var(--dim);background:var(--surface);border:1px solid var(--line)}.emh .emh-ok{color:color-mix(in srgb,var(--ok) 72%,var(--fg))}.emh .emh-fault{color:var(--bad);font-size:13px}.emh .emh-dot{width:6px;height:6px;flex:none;background:currentColor;border-radius:50%}.emh .emh-tabs{position:sticky;top:0;z-index:2;background:var(--paper);display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:6px 0 0;border-bottom:1px solid var(--line)}.emh .emh-tabs button[aria-current]{margin:0 0 -1px;padding:10px 4px 12px;border:0;background:none;border-radius:0;border-bottom:2px solid transparent;color:var(--dim);font-size:14px}.emh .emh-tabs button[aria-current=page]{border-color:var(--ink);color:var(--fg);font-weight:650}.emh .emh-actions{display:flex;gap:6px;align-items:center;margin-left:auto;flex-wrap:wrap;padding-bottom:6px}.emh .emh-list{border:1px solid var(--line);border-radius:15px;overflow:hidden}.emh .emh-entry{padding:13px 16px}.emh .emh-entry+.emh-entry{border-top:1px solid var(--line)}.emh .emh-empty{background:var(--surface);font-size:13px;color:var(--dim);border-radius:12px;text-align:center;padding:23px}.emh .emh-format{flex:none;display:flex;align-items:center;justify-content:center;color:var(--strong);background:var(--tint);font-size:11px;line-height:1.45;letter-spacing:.02em;font-weight:600;min-width:54px;min-height:34px;padding:4px 7px;border-radius:9px}.emh .emh-sep{height:1px;background:var(--line)}.emh .emh-group{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:12px}.emh .emh-map{display:grid;gap:7px;align-content:start}.emh .emh-map select{width:100%}.emh .emh-formats{display:flex;flex-wrap:wrap;gap:12px 20px}.emh .emh-formats label{font-size:13px;min-height:30px}.emh summary{font-weight:550;padding:2px 0;border-radius:6px}.emh details[open]>summary{margin-bottom:13px}.emh .emh-bottom{padding:12px 16px 16px;background:var(--surface)}.emh .emh-preview{position:sticky;bottom:8px;z-index:1;border:1px solid var(--edge);border-radius:13px;background:var(--paper);padding:12px}.emh .emh-flush{padding:0}.emh .emh-option{font-size:13px;padding:2px 0}.emh .emh-option+.emh-option{border-top:1px solid var(--line);padding-top:12px}
.emh .emh-family{padding:0}.emh .emh-family>summary{padding:13px 16px}.emh .emh-family[open]>summary{background:var(--tint)}.emh .emh-family-body{margin:0 12px 12px;border-left:2px solid var(--line);padding-left:5px}.emh .emh-family-body>.emh-between{padding:8px 12px}.emh .emh-variants{margin:0 14px 12px 18px}.emh .emh-variants>summary{padding:5px 0}
@container musicHome (max-width:620px){.emh .emh-entry:not(.emh-family),.emh .emh-block,.emh .emh-bound{padding:12px}.emh .emh-responsive{flex-basis:100%}.emh .emh-tabs{gap:4px 10px}.emh .emh-actions{margin-left:0}.emh .emh-entry .emh-format{min-width:42px;font-size:10px}.emh .emh-inner{padding-top:14px}.emh .emh-entry .emh-fill{flex-basis:120px}.emh .emh-small{font-size:12px}.emh .emh-preview audio{width:100%}}
`;
const preferenceDrafts=new Map();
// TrackSources: browsing a series must not
// edit the track or silently replace a bank/program with the first preset.
function MusicSourcePicker({rows,source,value,query='',label,className,disabled,onChange}){
  const [browse,setBrowse]=React.useState(null);
  const groups=musicGroups(rows.filter(x=>musicSourceMatch(x,query).matched));
  const current=groups.find(g=>g.items.some(x=>x.id===value));
  const selected=(browse?.value===value&&browse.query===query&&groups.find(g=>g.key===browse.key))||current;
  const name=x=>[`${x.favorite?'★ ':''}${x.name}`,x.format?.toUpperCase()].filter(Boolean).join(' · ');
  const commit=x=>{setBrowse(null);onChange(x)};
  const choose=key=>{
    const choice=musicChoice(groups,key);
    if(choice?.source)commit(choice.source);else if(choice?.browse)setBrowse({key,value,query});
  };
  const option=(id,text,locked=false)=>h('option',{key:id,value:id,disabled:locked},text);
  const member=selected?.items.find(x=>x.id===value);
  return h(React.Fragment,null,
    h('select',{className,disabled,'aria-label':label,title:label,value:selected?.key||'',onChange:e=>choose(e.target.value)},
      !current&&option('',source?name(source):value+' · '+t('不可用','Unavailable'),true),
      ...groups.map(g=>option(g.key,g.items.length>1?`${g.series} (${g.items.length})`:name(g.items[0])))),
    selected?.items.length>1&&h('select',{className,disabled,'aria-label':label+' · '+t('型号','Model'),value:member?.id||'',onChange:e=>commit(selected.items.find(x=>x.id===e.target.value))},
      !member&&option('',t('选择型号（尚未更改）','Choose model (unchanged)'),true),
      ...selected.items.map(x=>option(x.id,name(x)))),
    !!query.trim()&&!groups.length&&h('small',{className:'mwsub'},t('没有匹配的音源。','No matching sounds.')));
}

// Filter only the candidates, never the user's stored or draft selection. A
// legacy SF2 mapping without a preset still means the bank's own default.
function MusicDefaultMapping({instruments,config,kinds,update}){
  const [kind,setKind]=React.useState('keys'),[query,setQuery]=React.useState(''),[category,setCategory]=React.useState('');
  const rows=React.useMemo(()=>musicAddRows({instruments:instruments.map(x=>({...x,
    disabled:x.disabled||config.disabled.includes(x.id),favorite:config.favorites.includes(x.id)}))},t)
    .filter(r=>r.group==='instrument'),[instruments,config.disabled,config.favorites]);
  const compatible=React.useMemo(()=>rows.filter(r=>r.kinds.includes(kind)),[rows,kind]);
  const results=React.useMemo(()=>musicAddResults(compatible,'instrument',category,query),[compatible,category,query]);
  function selection(k){
    const id=config.defaults[k]||'builtin',p=config.presets[k];
    const found=rows.find(r=>r.kinds.includes(k)&&r.source.id===id&&r.preset?.bank===p?.bank&&r.preset?.program===p?.program);
    if(id==='builtin')return {row:found,title:t('内置','Built-in')};
    if(found)return {row:found,title:found.title};
    const source=instruments.find(x=>x.id===id);
    if(!p&&source?.presets?.length&&rows.some(r=>r.source.id===id&&r.kinds.includes(k)))
      return {title:source.name+' · '+t('默认预设','Default preset')};
    return {title:[source?.name||id,p&&`${p.bank}:${p.program}`,t('不可用','Unavailable')].filter(Boolean).join(' · '),unavailable:true};
  }
  function assign(row){
    const {instrument,preset}=musicAddSpec(row,kind,'');
    const defaults={...config.defaults},presets={...config.presets};
    if(instrument==='builtin')delete defaults[kind];else defaults[kind]=instrument;
    if(preset)presets[kind]=preset;else delete presets[kind];
    update({defaults,presets});
  }
  const current=selection(kind),selected=results.includes(current.row)?current.row.id:'';
  const reset=()=>{setQuery('');setCategory('')};
  const search=t('搜音源、预设或 bank:program','Find a sound, preset or bank:program');
  return h('details',{className:'emh-block'},h('summary',null,t('乐器映射与默认预设','Instrument mapping and presets')),
    h('div',{className:'emh-stack'},
      h('p',{className:'emh-note'},t('仅对新建时未指定音源的乐器轨生效。手选音色优先，不改已有轨道。歌手和音频请在「添加轨道」中单独选择。','Defaults apply only to new instrument tracks without an assigned sound. Explicit selections and existing tracks stay unchanged. Choose singers and audio separately in Add track.')),
      h('div',{className:'emh-group'},...Object.entries(kinds).map(([k,name])=>{
        const {title,unavailable}=selection(k);
        return h('button',{key:k,type:'button',title,'aria-pressed':k===kind,style:{justifyContent:'flex-start'},onClick:()=>{if(k!==kind){setKind(k);reset()}}},
          h('strong',{style:{flexShrink:0}},name),h('span',{className:'emh-cut '+(unavailable?'emh-fault':'emh-small')},title));
      })),
      h('div',{className:'emh-row'},
        h('input',{className:'emh-fill',type:'search',value:query,maxLength:100,'aria-label':search,placeholder:search,onChange:e=>setQuery(e.target.value)}),
        h(MusicSourceCategory,{rows:compatible,t,value:category,onChange:setCategory}),
        (category||query)&&h('button',{type:'button',onClick:reset},t('清空筛选','Clear filters'))),
      h('div',{className:'emh-map'},
        h('div',{className:'emh-small',role:'status'},kinds[kind],' · ',current.title,' · ',results.length?t(`可选 ${results.length} 项`,`${results.length} matches`):t('无匹配，当前设置不变','No matches. Selection unchanged.')),
        h('select',{size:6,value:selected,disabled:!results.length,'aria-label':kinds[kind]+' · '+t('默认音色','Default sound'),
          style:{width:'100%',height:'clamp(120px,22vh,185px)',padding:3,overflow:'auto'},onChange:e=>{
            const row=results.find(r=>r.id===e.target.value);if(row)assign(row);
          }},
          !selected&&h('option',{value:'',disabled:true},t('当前设置未列出，选择后更改','Current setting not listed. Select to change.')),
          ...results.map(r=>h('option',{key:r.id,value:r.id,title:r.title,style:{padding:'4px 7px'}},(r.source.favorite?'★ ':'')+r.title))))));
}

function MusicSeriesRows({group,expanded,renderRow,pager,perPage,available,fav}){
  const [open,setOpen]=React.useState(expanded),[offset,setOffset]=React.useState(0);
  const {items,series}=group,{start,members}=musicSeriesPage(items,offset,perPage,open);
  const stars=items.filter(fav).length;
  return h('details',{className:'emh-entry emh-family',open,onToggle:e=>setOpen(e.currentTarget.open)},
    h('summary',null,h('strong',null,series),'  ',h('span',{className:'emh-small'},
      `${items.filter(available).length} / ${items.length} ${t('可用','available')} · ${[...new Set(items.map(x=>x.format?.toUpperCase()))].join(' / ')}`,stars?` · ★ ${stars}`:'')),
    open&&h('div',{className:'emh-family-body'},...members.map(renderRow),pager(items.length,start,setOffset)));
}

export function musicProjects(rows,query){
  const q=query.trim().toLowerCase(),match=x=>[x.title,x.id].join(' ').toLowerCase().includes(q);
  const byId=new Map(rows.map(x=>[x.id,x])),byParent=new Map();
  for(const x of rows){
    if(!x.parentId)continue;
    let parent=byId.get(x.parentId);
    const visited=new Set([x.id]);
    while(parent?.parentId&&!visited.has(parent.id)){visited.add(parent.id);parent=byId.get(parent.parentId)}
    const id=parent&&!parent.parentId?parent.id:null;
    if(!byParent.has(id))byParent.set(id,[]);
    byParent.get(id).push(x);
  }
  const groups=[];
  for(const parent of rows.filter(x=>!x.parentId).concat(byParent.has(null)?[null]:[])){
    const exact=parent&&match(parent),children=(byParent.get(parent?.id??null)||[]).filter(x=>exact||match(x));
    if(exact||children.length)groups.push({parent,children});
  }
  return groups;
}

let musicSampleOwner=null
const musicBandPlayers=new Set()
function stopMusicSample(except){musicSampleOwner?.();for(const player of musicBandPlayers)if(player!==except)player.pause()}
function MusicHome({sid, title, state, operate, sessionPicker, onBack, isMain=true}) {
  const {useState, useRef, useEffect} = React;
  const [info, setInfo] = useState(null), [config, setConfig] = useState(null);
  const [page, selectPage] = useState('projects'), [fault, setFault] = useState(''), [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(''), [catalog, setCatalog] = useState(null), [clip, setClip] = useState(null);
  const [tested, markTest] = useState({});
  const [audit,setAudit] = useState(null);
  const [environment,setEnvironment]=useState(null);
  const [resources,setResources]=useState(null), [resourceDraft,setResourceDraft]=useState(null);
  const resourceDirty=!!resourceDraft;
  const [legacy, setLegacy] = useState(null), [recentFilter, setRecentFilter] = useState(''), [archiveFilter, setArchiveFilter] = useState(''), [recentPage, setRecentPage] = useState(0);
  const [soundQuery, setSoundQuery] = useState(''), [filter, setFilter] = useState('all'), [soundPage, setSoundPage] = useState(0);
  const [presets, setPresets] = useState({}), [root, setRoot] = useState('');
  const operation = useRef(null), player = useRef(null), currentURL = useRef(null);
  const dirty = config && info && config !== info.settings;
  const active = !!(sid && state?.enabled), perPage=8;
  const kinds = {keys:t('键盘','Keys'),guitar:t('吉他','Guitar'),bass:t('贝斯','Bass'),drums:t('鼓组','Drums'),pad:t('铺底','Pad'),bell:t('钟琴','Bell')};
  const labelKind = k => kinds[k] || (k === 'vocal' ? t('歌声','Vocals') : k);
  const txt = o => String(o?.notice ?? o?.message ?? o?.error ?? o?.name ?? o?.engine ?? o ?? '');
  const msg = (zh,en) => {throw Error(t(zh,en))};
  const call = (action, opts, signal) => musicHomeCommand(sid, {action, ...opts}, signal);
  const resetAudio = () => {
    player.current?.pause();
    if(currentURL.current) URL.revokeObjectURL(currentURL.current);
    currentURL.current=null;
  };
  function stop(){resetAudio();setClip(null)}
  useEffect(()=>{
    function halt(){player.current?.pause();if(player.current)player.current.currentTime=0}
    musicSampleOwner=halt
    return ()=>{if(musicSampleOwner===halt)musicSampleOwner=null}
  },[])
  async function perform(label, fn, cancellable=false) {
    if(operation.current) return;
    const token = new AbortController();operation.current=token;
    setBusy({label,cancellable});setFault('');setFeedback('');
    try { await fn(token.signal); }
    catch(e){ if (!token.signal.aborted) setFault(txt(e)); }
    finally{ if(operation.current===token){operation.current=null;setBusy('')} }
  }
  function bind(data){
    setInfo(data);setEnvironment(null);setResources(null);setResourceDraft(null);
    if(data.indexError)setFault(data.indexError);
    const draft=preferenceDrafts.get(data.workspace);
    if(draft?.revision===data.settings.revision){
      setConfig(draft);setFeedback(t('已恢复上次未保存的偏好。','Recovered unsaved preferences.'));
    }else{setConfig(data.settings);preferenceDrafts.delete(data.workspace)}
  }
  useEffect(()=>{if(dirty)preferenceDrafts.set(info.workspace,config)},[info,config,dirty]);
  const refresh = () => perform(t('读取工作区','Loading workspace'),async signal=>{
    const data=await call('get',{},signal);signal.throwIfAborted();bind(data);
    setRecentPage(0);setCatalog(null);setLegacy(null);setRoot('');stop();
    if(page==='sounds') await loadCatalog(signal,false);
    if(page==='environment')await loadEnvironment(signal,false,data.workspace);
    if(page==='resources')await loadResources(signal,data.workspace);
  });
  useEffect(()=>{
    refresh();
    return ()=>{operation.current?.abort();operation.current=null;resetAudio()};
  },[]);
  const update = changes => {setFeedback('');setFault('');setConfig(prev=>({...prev,...changes}))};
  const toggleList = (key,id) => {
    const values=config[key]||[];
    update({[key]:values.includes(id)?values.filter(x=>x!==id):[...values,id]});
  };
  async function loadCatalog(signal, refresh){
    const data=await call('sources',{refresh},signal);signal.throwIfAborted();
    setCatalog(data);setSoundPage(0);setPresets({});markTest({});setAudit(null);
  }
  function scan(refresh=true){
    stop();setEnvironment(null);perform(refresh?t('扫描音源','Scanning sources'):t('读取音源库','Loading sounds'),s=>loadCatalog(s,refresh),true);
  }
  async function loadEnvironment(signal,deep,workspace=info.workspace){
    const data=await call('environment',{workspace,deep},signal);signal.throwIfAborted();
    setEnvironment(data);setCatalog(null);
  }
  const checkEnvironment=deep=>perform(deep?t('运行环境自检','Running diagnostics'):t('检查环境与依赖','Checking dependencies'),signal=>loadEnvironment(signal,deep),true);
  async function loadResources(signal,workspace){
    const result=await call('resources',{workspace},signal);signal.throwIfAborted();
    setResources(result);setResourceDraft(null);
  }
  const resourceAction=(action,value,done)=>perform(musicResourceLabel(action,t),async signal=>{
    if(stale)msg('工作区已切换，请先刷新。','Workspace changed. Refresh first.');
    const args=musicResourceArgs(action,resources,value,t);
    const result=await call(action,{workspace:info.workspace,...args},signal);signal.throwIfAborted();
    if(action==='resourcesOpen'){
      if(!result?.opened)msg('系统未接受打开目录请求。','The system did not accept the folder request.');
      setFeedback(t('已请求打开：','Requested folder: ')+result.path);return;
    }
    if(action==='resources'&&resourceDraft){
      if(Object.keys(resources.paths).some(k=>JSON.stringify(resources.paths[k])!==JSON.stringify(result.paths[k])))
        msg('其他页面已更改路径，未覆盖。请先保留需要的改动，撤回草稿后刷新。','Another page changed paths. Copy your edits, discard the draft and reload.');
      setResources(result);setFeedback(t('资源已刷新，路径草稿已保留。','Resources refreshed. Your path edits are preserved.'));return;
    }
    setResources(result);setResourceDraft(null);
    if(action==='resources'){setCatalog(null);setEnvironment(null)}
    if(action!=='resources'){
      setEnvironment(null);setCatalog(null);setAudit(null);markTest({});
      setFeedback(musicResourceResult(action,resources,result,t));
    }
    done?.();
  });
  function save(){
    perform(t('保存工作室设置','Saving preferences'),async signal=>{
      const budget=Number(config.budget);
      if(!Number.isInteger(budget)||budget<2000||budget>20000)msg('返回预算须为 2,000 至 20,000 的整数。','Enter a whole number from 2,000 to 20,000.');
      if((config.context||'').length>4000)msg('初始上下文不能超过 4,000 字符。','The initial context is limited to 4,000 characters.');
      if(!config.formats?.length)msg('请至少选一种文件导出格式。','Choose at least one file export format.');
      const data=await call('settings',{workspace:info.workspace,settings:{...config,budget}},signal);signal.throwIfAborted();
      for(const channel of channels.values())if(channel.snapshot()?.workspace===data.workspace){
        channel.set({guideOnly:data.settings.guideOnly===true,sfzEngine:data.settings.sfzEngine,configRevision:data.settings.revision})
      }
      preferenceDrafts.delete(info.workspace);
      bind(data);setFeedback(t('工作室设置已保存','Studio preferences saved'));
      if(page==='sounds'){stop();await loadCatalog(signal,true)}else setCatalog(null);
      if(page==='environment')await loadEnvironment(signal,false,data.workspace);
    });
  }
  function go(tab){
    if(page===tab||resourceDirty)return;
    stop();selectPage(tab);setFault('');setFeedback('');
    if(tab==='sounds'&&!catalog)scan(false);
    if(tab==='environment')checkEnvironment(false);
    if(tab==='resources'){
      setResources(null);
      perform(t('读取资源','Reading resources'),signal=>loadResources(signal,info.workspace));
    }
    if(tab==='legacy'&&!legacy)search(archiveFilter,0);
  }
  function search(text, offset, refresh=false){
    perform(t('搜索插件谱库','Searching VocoMusic scores'),async signal=>{
      const data=await call('legacy',{query:text.trim(),offset,limit:perPage,refresh},signal);signal.throwIfAborted();
      setLegacy({...data,query:text.trim(),offset});
    },true);
  }
  function session(data){
    perform(data?.action==='import'?t('导入新副本','Importing copy'):t('连接工作室','Connecting studio'),async signal=>{
      if(!sid || !operate)msg('请先在左栏选择一个对话。','Select a conversation in the sidebar first.');
      if(data?.action!=='toggle'&&!active) msg('请先启用本会话音乐制作。','Enable music for this session first.');
      stop();await operate(data,signal);
    });
  }
  function back(){
    perform(t('返回对话','Returning to chat'),async signal=>{
      if(active) await flushMusic(sid);
      signal.throwIfAborted();if(onBack)onBack();else ctx.layout.selectPanel(null);
    });
  }
  function audition(x,preset){
    if(typeof stopLiveForFile==='function')stopLiveForFile()
    stop();perform(t('正在生成试奏','Rendering sample'),async signal=>{
      const probeKey=x.id+'/'+code(preset);
      let data;
      try{
        data=await call('audition',{id:x.id,...(preset?{preset}:{})},signal);signal.throwIfAborted();
        if(!data?.chunk)msg('没有返回试奏音频。','The engine did not return audio.');
      }catch(e){if(!signal.aborted)markTest(prev=>({...prev,[probeKey]:'failed'}));throw e}
      markTest(prev=>({...prev,[probeKey]:data.analysis?.silent===false?'sounded':'generated'}));
      for(const c of channels.values()) c.pause();
      const wave=Uint8Array.from(atob(data.chunk),x=>x.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([wave],{type:'audio/wav'}));currentURL.current=url;
      const {duration,lufs,truePeakDb}=data.analysis||{};
      const measurements=[Number.isFinite(duration)&&`${duration.toFixed(2)} s`, Number.isFinite(lufs)&&`${lufs} LUFS`, Number.isFinite(truePeakDb)&&`${truePeakDb} dBTP`];
      setClip({url,name:[x.name,preset?.name].filter(Boolean).join(' · '),notes:[...measurements,...(data.notices||[]).map(txt)].filter(Boolean).join(' · ')});
    },true);
  }
  function addRoot(){
    const path=root.trim().replace(/^"(.*)"$/,'$1');
    if(!/^(?:[a-z]:[\\/]|\/(?!\/))[^\\/]/i.test(path)){setFault(t('请填写本机子目录的绝对路径，不能选择磁盘根目录。','Enter an absolute local folder, not a drive root.'));return}
    if(config.roots.length>=16){setFault(t('最多添加 16 个目录。','Up to 16 custom folders are supported.'));return}
    const fold=value=>value.replace(/[\\/]+$/,'').replaceAll('\\','/').toLowerCase();
    if(config.roots.some(x=>fold(x)===fold(path))){setFault(t('此目录已经在列表中。','This folder is already listed.'));return}
    update({roots:[...config.roots,path]});setRoot('');
  }
  const div=(className,...children)=>h('div',{className},...children);
  const row=(...args)=>div('emh-row',...args),between=(...args)=>div('emh-between',...args),stack=(...args)=>div('emh-stack',...args);
  const fill=(...args)=>div('emh-fill',...args),small=(...args)=>div('emh-small',...args),note=(...args)=>div('emh-note',...args);
  const label=s=>h('strong',null,s),section=(...children)=>h('section',{className:'emh-block emh-stack'},...children);
  const heading=s=>h('h2',null,s),empty=s=>div('emh-empty',s),pathText=s=>h('div',{className:'emh-path emh-cut',title:s},s);
  const pill=(s,ok=false)=>h('span',{className:'emh-pill'+(ok?' emh-ok':'')},h('span',{className:'emh-dot'}),s);
  function button(text,onClick,options={}){
    const {kind,disabled,...rest}=options;
    return h('button',{type:'button',className:kind?'emh-'+kind:'',onClick,disabled:!!(busy||disabled),...rest},text);
  }
  const input=(name,value,fn,props={})=>h('input',{'aria-label':name,value,onChange:e=>fn(e.target.value),placeholder:name,...props});
  const checkbox=(name,value,onChange)=>h('label',{className:'emh-row'},h('input',{type:'checkbox',checked:value,onChange,disabled:!!busy}),name);
  const select=(name,value,values,onChange,disabled=false)=>h('select',{'aria-label':name,title:name,value,disabled:!!(disabled||busy),onChange:e=>onChange(e.target.value)},...values.map(([id,label])=>h('option',{key:id,value:id},label)));
  const searching=!!busy;
  function pager(total,first,change){
    if(total<=perPage&&!first)return null;
    return between(small(`${Math.min(total,first+1)}–${Math.min(total,first+perPage)} / ${total}`),row(
      button(t('上一页','Previous'),()=>change(Math.max(0,first-perPage)),{disabled:first<=0}),
      button(t('下一页','Next'),()=>change(first+perPage),{disabled:first+perPage>=total})));
  }
  const stale=active&&info&&state?.workspace&&state.workspace!==info.workspace;
  // A host-side workspace change can arrive while this panel is still mounted.
  // Never offer a previous workspace's unsaved paths or late responses for reuse.
  useEffect(()=>{
    if(!stale)return;
    if(page==='resources')operation.current?.abort();
    setResources(null);setResourceDraft(null);setFeedback('');
  },[stale,state?.workspace,page]);
  function directoryButton(target,text){
    const suffix=target==='workspace'?'':target==='works'?'VocoMusic/作品':'VocoMusic/采样';
    const path=info?.workspace||'',sep=path.includes('\\')?'\\':'/';
    const title=suffix?path.replace(/[\\/]$/,'')+sep+suffix.replace('/',sep):path;
    return button(text,()=>perform(t('正在打开目录','Opening folder'),async signal=>{
      const result=await call('openDirectory',{workspace:path,target},signal);signal.throwIfAborted();
      setFeedback(t('已请求打开：','Requested folder: ')+result.path);
    }),{disabled:!info||stale,title:stale?t('工作区已切换，请刷新','Workspace changed. Refresh first.'):title});
  }
  const openHelp=stale?t('工作区已切换，请刷新。','Workspace changed. Refresh first.'):active?t('请先保存或撤回设置修改。','Save or discard preference changes first.'):t('请先为选中的对话启用音乐制作。','Enable music in the selected session first.');
  const canOpen=!!(active&&!dirty&&!stale);
  const openButton=(text,data)=>button(text,()=>session(data),{disabled:!canOpen,title:canOpen?text:openHelp});
  function projects(){
    const legacyMode=page==='legacy';
    const query=legacyMode?archiveFilter:recentFilter, setQuery=legacyMode?setArchiveFilter:setRecentFilter;
    const recent=legacyMode?[]:musicProjects(info.projects||[],query);
    const items=legacyMode?legacy?.items||[]:recent.slice(recentPage,recentPage+perPage);
    const count=legacyMode?legacy?.total:recent.length;
    function projectRow(item){
      const current=!legacyMode&&item.id===state?.project?.id;
      return h('div',{className:'emh-entry emh-row',key:legacyMode?item.path:item.id},
        div('emh-format',legacyMode?String(item.format||'').toUpperCase():item.parentId?t('分支','Branch'):'EAC'),
        fill(row(label(item.title||item.path),current&&pill(t('当前','Current'),true)),
          legacyMode?small([item.bpm&&`${item.bpm} BPM`,item.bars&&`${item.bars} ${t('小节','bars')}`,item.tracks&&`${item.tracks} ${t('轨','tracks')}`,item.modified&&new Date(item.modified).toLocaleDateString()].filter(Boolean).join(' · ')):
            small('v'+item.revision,' · ',new Date(item.updated).toLocaleString()),
          legacyMode&&pathText(item.path)),
        legacyMode?openButton(t('导入副本','Import copy'),{action:'import',path:item.path,append:false}):
          openButton(current?t('继续编辑','Resume'):t('打开','Open'),current?null:{action:'open',id:item.id}));
    }
    function projectGroup({parent,children}){
      return h('div',{key:parent?.id||'orphan',className:'emh-entry',style:{padding:0}},parent&&projectRow(parent),
        children.length>0&&h('details',{className:'emh-variants',key:query,open:!!query.trim()},
          h('summary',{className:'emh-small'},t('分支 / 试验','Branches / experiments'),` (${children.length})`,!parent&&t(' · 主工程不在列表内',' · Parent not listed'),
            children.some(x=>x.id===state?.project?.id)&&t(' · 当前工程',' · Current project')),...children.map(projectRow)));
    }
    return stack(
      between(row(heading(legacyMode?t('插件谱库','VocoMusic scores'):t('最近工程','Recent projects')),legacyMode&&directoryButton('works',t('打开作品目录','Open works folder'))),
        h('form',{className:'emh-row emh-fill',onSubmit:e=>{e.preventDefault();if(legacyMode)search(query,0)}},
          input(legacyMode?t('搜索作品名或文件','Search works or files'):t('筛选工程','Filter projects'),query,v=>{setQuery(v);setRecentPage(0)},{className:'emh-fill',type:'search'}),
          legacyMode&&button(t('搜索','Search'),undefined,{type:'submit'}),
          button(t('刷新','Refresh'),legacyMode?()=>search(query,0,true):refresh,{disabled:!!dirty}))),
      legacyMode&&small(t('仅检索当前工作区的 VocoMusic/作品。其他乐谱请手动导入，原文件不变。','Only VocoMusic/作品 in this workspace is indexed. Import other scores explicitly; originals stay intact.'),legacy?.partial&&t(' 结果不完整，可缩小搜索范围。',' Partial results; narrow your search.')),
      !active&&small(openHelp),
      items.length?div('emh-list',...items.map(legacyMode?projectRow:projectGroup)):!searching&&empty(query.trim()||legacyMode?t('未找到匹配作品。','No matching works.'):t('这里将显示已保存的工程。启用后，可以直接在对话中描述你想写的歌。','Saved projects appear here. Enable music and describe your song in chat.')),
      legacyMode&&legacy&&legacy.query!==query.trim()&&small(t('关键词已更改，按回车重新搜索。','Press Enter to apply your new search.')),
      count!=null&&pager(count,legacyMode?legacy.offset:recentPage,legacyMode?o=>search(legacy.query,o):setRecentPage));
  }
  function preferences(){
    return stack(section(
      heading(t('编辑试听','Editor playback')),
      checkbox(t('人声只听导音','Use guide tones instead of singing'),!!config.guideOnly,()=>update({guideOnly:!config.guideOnly})),
       small(t('默认播放绑定的干声或本地试唱。洛天依谱面限制手动编辑，AI 可改谱；改谱后请在 X Studio 重新导出并绑定干声。开启后只听导音，可手动编辑洛天依谱面。','Playback uses bound dry vocals or local singing by default. Manual edits to Luo scores are restricted, but AI can edit them. After changes, re-export and bind dry vocals from X Studio. Guide mode plays tones only and allows manual score edits.'))),section(
      between(heading(t('制作初始上下文','Initial music context')),small(`${(config.context||'').length} / 4000`)),
      small(t('写入常用制作偏好，勿输入密码或密钥。','Add your music preferences, never passwords or keys.')),
      h('textarea',{'aria-label':t('制作初始上下文','Initial music context'),rows:8,maxLength:4000,placeholder:t('例如：主唱按口气断句，吉他在歌声停顿时接话。','For example: let the guitar answer in the pauses between vocal phrases.'),value:config.context||'',onChange:e=>update({context:e.target.value})}),
      div('emh-sep'),between(fill(label(t('单次工具返回预算','Tool response budget')),note(t('单位为字符，范围 2,000–20,000。','2,000–20,000 characters per result.'))),
        input(t('返回字符数','Result characters'),config.budget,v=>update({budget:v}),{type:'number',min:2000,max:20000,step:1}))),
      section(heading(t('文件导出预设','File export presets')),small(t('只用于「写出文件」，不限制助手交付音频或其他内容。','Only for file export. Audio and other deliverables remain available.')),
        div('emh-formats',...['eamusic','mid','svip3','musicxml','lrc','txt','json'].map(f=>checkbox(({eamusic:t('工程 · .eamusic','Project · .eamusic'),mid:'MIDI',musicxml:'MusicXML'})[f]||f.toUpperCase(),config.formats.includes(f),()=>toggleList('formats',f))))),
      small(t('修订','Revision'),' ',config.revision,' · ',t('当前工作区已启用音乐的对话共用这组设置，不直接改写已有工程。','Shared by music conversations in this workspace. Existing projects are not rewritten.')));
  }
  function directories(){
    return h('details',{className:'emh-block'},h('summary',null,t('扫描目录','Scan folders'),' · ',config.roots.length,t(' 个自选目录',' custom')),
      stack(checkbox(t('包含工作区采样、共享音源包及全局目录','Include workspace samples, shared pack and global folders'),config.includeDefaults!==false,()=>update({includeDefaults:config.includeDefaults===false})),
        ...config.roots.map(path=>between(fill(div('emh-path',path)),button(t('移除','Remove'),()=>update({roots:config.roots.filter(x=>x!==path)}),{'aria-label':`${t('移除','Remove')} ${path}`}))),
        h('form',{className:'emh-row',onSubmit:e=>{e.preventDefault();addRoot()}},
          input(t('本机音源目录的绝对路径','Absolute local sound folder'),root,setRoot,{className:'emh-fill'}),button(t('添加目录','Add folder'),undefined,{type:'submit',disabled:!root.trim()})),
        small(t('保存设置后重新扫描。移除目录不会删除文件。','Save preferences to rescan. Removing a folder does not delete its files.')),
        catalog?.roots?.length>0&&h('details',null,h('summary',{className:'emh-small'},t('上一次扫描路径','Last scan paths')),...catalog.roots.map(s=>div('emh-path',s)))));
  }
  const code=p=>p&&p.bank!=null&&p.program!=null?`${p.bank}:${p.program}`:'';
  function presetPicker(name,source,value,onChange,accepts){
    const options=(source?.presets||[]).map((p,i)=>{
      const range=source.keyRanges?.[i];
      return [code(p),`${p.bank}:${p.program} · ${p.name}${range?.length===2?' · MIDI '+range.join('–'):''}`];
    }).filter(([id],i)=>!accepts||value===id||accepts(source.presets[i]));
    if(value&&!options.some(([id])=>id===value))options.unshift([value,value+t(' · 未识别',' · Unknown')]);
    return options.length?select(name,value,accepts?options:[['',t('默认预设','Default preset')],...options],onChange):null;
  }
  function sources(){
    const instruments=catalog?.instruments||[],voices=(catalog?.voices||[]).map(x=>({...x,isVoice:true,kinds:['vocal'],format:x.format||'A2'}));
    const all=instruments.concat(voices),isOff=x=>config.disabled.includes(x.id),fav=x=>config.favorites.includes(x.id);
    const available=x=>x.available&&!isOff(x);
    const hits=new Map();
    const shown=musicGroups(all.filter(x=>{
      if(filter==='favorites'&&!fav(x)||filter==='available'&&!available(x)||filter==='disabled'&&!isOff(x)||filter==='discovery'&&x.engine!=='discovery')return false;
      if((kinds[filter]||filter==='vocal')&&!x.kinds?.includes(filter))return false;
      const match=musicSourceMatch(x,soundQuery);
      if(match.matched)hits.set(x.id,match);
      return match.matched;
    }));
    const start=Math.min(soundPage,Math.max(0,Math.floor((shown.length-1)/perPage)*perPage));
    function soundRow(x){
      const match=hits.get(x.id),selected=x.presets?.find(p=>code(p)===presets[x.id]);
      const preset=match?.preset&&(!selected||!match.accepts(selected))?match.preset:selected,value=code(preset);
      const pending=!!x.disabled!==isOff(x);
      const status=pending?(isOff(x)?t('待禁用','Pending disable'):t('待启用','Pending enable')):isOff(x)?t('已禁用','Disabled'):x.engine==='discovery'?t('仅发现','Discovered only'):available(x)?t('探测可用','Detected'):t('不可用','Unavailable');
      const probe=tested[x.id+'/'+code(preset)];
      const result=probe==='failed'?t('试奏失败','Test failed'):probe==='sounded'?t('试奏有声','Signal verified'):probe==='generated'?t('已生成试奏','Sample rendered'):t('未试奏','Untested');
      const description=[x.kinds?.map(labelKind).join(' / '),x.range?.length?'MIDI '+x.range.join('–'):'',typeof x.preset==='string'?x.preset:'',x.articulations?.join(' · ')].filter(Boolean).join(' · ');
      const mayPlay=available(x)&&!x.isVoice&&catalog.ffmpeg!==false&&x.engine!=='discovery'&&x.audition!==false;
      const auditKey=x.id+'/'+value,details=audit?.key===auditKey?audit.data:null;
      const inspectSource=()=>perform(t('分析采样和键区','Measuring samples'),async signal=>{
        const data=await call('audit',{source:x.id,bank:preset?.bank,program:preset?.program,deep:true},signal);
        signal.throwIfAborted();setAudit({key:auditKey,data});
      },true);
      return h('article',{className:'emh-entry emh-stack',key:x.id},
        row(div('emh-format',String(x.format||x.engine||'—').toUpperCase()),fill(row(label(x.name),pill(status,available(x)),available(x)&&pill(x.isVoice?t('未试唱','Voice untested'):result,probe==='sounded')),small(description)),
          row(button(fav(x)?'★':'☆',()=>toggleList('favorites',x.id),{'aria-pressed':fav(x),'aria-label':`${t('收藏','Favorite')} ${x.name}`,title:t('收藏','Favorite')}),
            x.id!=='builtin'&&button(isOff(x)?t('启用','Enable'):t('禁用','Disable'),()=>toggleList('disabled',x.id)),
            available(x)&&['sf2','sfz'].includes(x.format)&&button(t('采样分析','Sample analysis'),inspectSource,{'aria-label':`${t('采样分析','Sample analysis')} ${x.name}`}),
            mayPlay&&button('▷ '+t('试奏','Audition'),()=>audition(x,preset),{'aria-label':`${t('试奏','Audition')} ${x.name}`}))),
        presetPicker(x.name+' · '+t('预设','Preset'),x,value,v=>setPresets({...presets,[x.id]:v}),match?.accepts),
        x.traits&&small(x.traits.summary,' · ',x.traits.source),
        x.notice&&small(txt(x.notice)),
        details&&div('emh-stack',label(details.summary||details.status),
          details.status==='partial'&&small(t('部分解析 · 条件奏法等需实际试奏','Partial analysis · audition conditional articulations')),
          ...(details.warnings||[]).map(v=>small(txt(v))),
          ...(details.measurements?.anomalies||[]).map(v=>small(`MIDI ${v.from} → ${v.to} · Δ RMS ${v.rmsDeltaDb} dB · Δ ${t('前导延迟','Onset delay')} ${v.onsetDeltaMs} ms`)),
          details.measurements?.keys?.length>0&&h('details',null,h('summary',null,t('原采样抽测 · 非混音电平','Raw samples · not mix levels'),` · ${details.measurements.keys.length} MIDI · ${t('力度','Velocity')} ${details.measurements.velocity}`),
            ...details.measurements.keys.map((k,i)=>h('div',{key:i},`MIDI ${k.key} · ${k.rmsDb??'—'} dBFS · ${t('前导延迟','Onset delay')} ${k.onsetMs??'—'} ms · ${t('起音至 −3 dB','Attack to −3 dB')} ${k.attackMs??'—'} ms`)))),
        h('details',null,h('summary',{className:'emh-small'},t('来源与标识','Source details')),small(x.engine,' · ',x.id),x.path&&div('emh-path',x.path),x.license&&small(txt(x.license))));
    }
    return stack(between(row(heading(t('本机音源','Local sounds')),button(t('打开全局采样','Open shared samples'),()=>resourceAction('resourcesOpen','samples')),directoryButton('samples',t('工作区专属采样','Workspace samples'))),
      row(catalog&&small(`${all.filter(available).length} / ${all.length} ${t('探测可用','detected')}`),button(t('重新扫描','Rescan'),()=>scan(),{disabled:!!dirty}))),
      section(between(fill(label(t('统一 SFZ 渲染器','SFZ playback engine')),note(t('Windows x64 默认使用内置 sfizz，无需 Python。切换后保存并重新试奏；音量与奏法可能不同。SF2 不受影响。','Bundled sfizz is the Windows x64 default and needs no Python. Save and audition after switching; levels and articulations may differ. SF2 is unaffected.'))),
        select(t('SFZ 渲染器','SFZ engine'),config.sfzEngine==='legacy'?'legacy':'sfizz',[['sfizz',t('内置 sfizz 1.2.3','Bundled sfizz 1.2.3')],['legacy',t('旧版兼容引擎 · Python','Legacy engine · Python')]],sfzEngine=>update({sfzEngine})))),
      catalog&&small(catalog.sfzError||[catalog.sfzEngine==='legacy'?t('旧版兼容引擎','Legacy engine'):'sfizz 1.2.3',`${instruments.filter(x=>x.format==='sfz'&&available(x)).length} / ${instruments.filter(x=>x.format==='sfz').length} SFZ`,t('静态预检，不代表已试奏','Preflight only, not a playback test')].join(' · ')),
      between(fill(small(t('常用音源放入全局采样，默认包在「资源管理」查看。只有本工作区使用的音源才放 VocoMusic/采样。','Use shared samples for all workspaces. See Resources for the sound pack. Only private sounds go in VocoMusic/采样.'))),button(t('管理共享资源','Shared resources'),()=>go('resources'),{disabled:!!dirty})),
      directories(),catalog&&h(MusicDefaultMapping,{instruments,config,kinds,update}),
      catalog&&row(input(t('搜名称、预设或 bank:program','Search names, presets or bank:program'),soundQuery,v=>{setSoundQuery(v);setSoundPage(0)},{className:'emh-fill',type:'search'}),
        select(t('筛选音源','Filter sounds'),filter,[['all',t('全部','All')],['favorites',t('收藏','Favorites')],['available',t('可用','Available')],['disabled',t('已禁用','Disabled')],['discovery',t('仅发现','Discovered only')],...Object.entries(kinds),['vocal',t('歌声','Vocals')]],v=>{setFilter(v);setSoundPage(0)})),
      catalog&&small(t('扫描只识别文件和映射，不验证授权或发声。试奏结果仅针对当前预设，本次浏览有效。','Scanning checks files and mappings, not licensing or sound. Audition results apply only to this preset during this visit.')),
      catalog?.ffmpeg===false&&div('emh-fault',t('本机未检测到 FFmpeg，无法生成试奏。','FFmpeg is required for auditions.')),
      catalog?.partial&&small(t('本次扫描仅覆盖部分文件。','The scan covered only part of the library.')),
      catalog?.issues?.length>0&&h('details',null,h('summary',null,t('扫描提示','Scan notes'),' · ',catalog.issues.length),...catalog.issues.map(x=>small(txt(x)))),
      catalog&&small(`${shown.length} ${t('组 / 单项','groups / singles')} · ${hits.size} ${t('项','sources')}`),
      catalog&&(shown.length?div('emh-list',...shown.slice(start,start+perPage).map(group=>
        group.items.length===1?soundRow(group.items[0]):h(MusicSeriesRows,{key:JSON.stringify([group.key,filter,soundQuery]),group,
          expanded:!!soundQuery.trim()||filter!=='all',renderRow:soundRow,pager,perPage,available,fav}))):empty(t('没有匹配的音源。','No matching sounds.'))),
      pager(shown.length,start,setSoundPage),
      clip&&div('emh-preview emh-stack',between(fill(label(clip.name)),h('audio',{key:clip.url,src:clip.url,ref:player,controls:true,onPlay:()=>{stopLiveForFile();for(const c of channels.values())c.pause()},'aria-label':clip.name,onError:()=>setFault(t('试奏文件无法播放，请重新试奏。','Could not play the sample. Try again.'))}),button(t('关闭','Close'),stop)),clip.notes&&small(clip.notes)));
  }
  const tabs=[['projects',t('最近工程','Projects')],['legacy',t('插件谱库','VocoMusic scores')],['sounds',t('音源库','Sounds')],['resources',t('资源管理','Resources')],['environment',t('环境与依赖','Environment')],['settings',t('设置','Settings')]];
  const resourceNotice=page==='resources'&&(fault||feedback)&&h('div',{role:fault?'alert':'status',className:fault?'emh-fault':'emh-ok',
    style:{flexBasis:'100%',maxHeight:'15vh',overflow:'auto',fontSize:13,paddingBottom:6}},fault||feedback);
  return h('div',{className:'emh'},h('style',null,musicHomeStyle),div('emh-inner emh-stack',
    between(row(div('emh-mark',h('svg',{width:25,height:25,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.9,strokeLinecap:'round','aria-hidden':true},h('path',{d:'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4'}))),
        div('',h('h1',null,t('音乐工作室','Music studio')),small('dsh-VocoMusic · v'+musicClientVersion))),
      button('‹ '+(active?t('返回对话创作','Compose in chat'):t('返回对话','Back to chat')),back,{kind:active?'primary':'',disabled:!!dirty||resourceDirty})),
    sessionPicker&&h('fieldset',{disabled:!!busy||!!dirty||resourceDirty},sessionPicker),
    info&&row(h('div',{style:{minWidth:0,flex:'0 1 auto',maxWidth:'calc(100% - 125px)'}},pathText(info.workspace)),directoryButton('workspace',t('打开目录','Open folder'))),
    div('emh-bound emh-between',fill(
      row(label(sid?title||t('未命名对话','Untitled session'):t('浏览模式','Browse mode')),sid&&pill(active?t('已启用音乐制作','Music enabled'):t('未启用','Not enabled'),active)),
       !isMain&&sid&&small(t('正在编辑另一个已启用的对话。返回对话会打开它，不会切换其他会话的工程。','Editing another enabled conversation. Back opens that conversation.')),
      small(!sid?t('无需绑定即可查看作品、音源与设置。要编辑，请先在左栏选择对话。','Browse works, sounds and preferences here. To edit, first select a conversation in the sidebar.'):
        active?t('直接在对话里说：「先核对唢呐是不是替代音色，写一段国风摇滚，只给 WAV。」也可以只改混音，不改谱。','Try “Check the source first, then make a rock cue and export just WAV.” You can also remix without rewriting the score.'):t('只为这个对话启用，其他会话不变。','Only this conversation will gain music tools.')),
      state?.error&&div('emh-fault',txt(state.error))),
       sid&&row(isMain&&button(active?t('关闭音乐制作','Disable music'):t('启用音乐制作','Enable music'),()=>session({action:'toggle',enabled:!active}),{kind:active?'plain':'primary',disabled:resourceDirty||!state||!!(!active&&state.error&&!state.conflict)}),
         active&&button(t('翻唱与音乐感知','Cover & analysis'),()=>session({action:'openCover'}),{disabled:!!dirty||resourceDirty}),
         active&&button(t('乐器扒谱','Transcribe instruments'),()=>session({action:'openBand'}),{disabled:!!dirty||resourceDirty}),
         active&&button(t('进入编辑器','Open editor')+' ›',()=>session(),{disabled:!!dirty||resourceDirty}))),
    h('nav',{className:'emh-tabs','aria-label':t('工作室页面','Studio pages')},...tabs.map(([key,name])=>button(name,()=>go(key),{key,'aria-current':key===page?'page':'false',disabled:!config||resourceDirty||!!dirty&&key==='resources'})),
      div('emh-actions',dirty&&button(t('撤回更改','Discard changes'),()=>{preferenceDrafts.delete(info.workspace);setConfig(info.settings);setFault('');setFeedback('')},{kind:'plain'}),
        resourceDirty&&button(t('撤回路径更改','Discard paths'),()=>{setResourceDraft(null);setFault('');setFeedback('')},{kind:'plain'}),
        resourceDirty&&button(t('保存资源路径','Save resource paths'),()=>resourceAction('saveResources',resourceDraft),{kind:'primary',disabled:!!stale}),
        dirty&&button(page==='sounds'?t('保存并扫描','Save and scan'):t('保存设置','Save preferences'),save,{kind:'primary'}),
        busy&&row(small(busy.label),h('progress',{'aria-label':busy.label}),busy.cancellable&&h('button',{type:'button',onClick:()=>operation.current?.abort()},t('取消','Cancel')))),resourceNotice),
    dirty&&small(t('有未保存的工作室设置，请保存或撤回后再离开。','Save or discard studio preferences before leaving.')),
    resourceDirty&&small(t('资源路径尚未保存。保存将影响当前 DSH 配置档下的所有工作区。','Unsaved paths. Saving affects all workspaces in this DSH profile.')),
    stale&&between(small(openHelp),button(t('刷新','Refresh'),refresh,{disabled:!!dirty||resourceDirty})),
    !resourceNotice&&fault&&h('div',{className:'emh-between emh-fault',role:'alert'},fill(fault),button(t('重新读取','Reload'),refresh,{disabled:!!dirty||resourceDirty})),
    !resourceNotice&&feedback&&h('div',{role:'status',className:'emh-ok'},feedback),
    config&&h('fieldset',{disabled:!!busy,'aria-busy':!!busy},page==='sounds'?sources():page==='settings'?preferences():
      page==='resources'?!stale&&stack(
        h(MusicBandEnvironment,{key:'band:'+info.workspace,sid,workspace:info.workspace,t,disabled:!!busy||resourceDirty}),
        h(MusicResources,{key:info.workspace,report:resources,t,busy,stale,draft:resourceDraft,includeDefaults:config.includeDefaults,act:resourceAction,edit:paths=>{setResourceDraft(paths);setFeedback('');setFault('')},openSounds:()=>go('sounds'),openEnvironment:()=>go('environment')})):
      page==='environment'?stack(
        h(MusicEnvironment,{report:environment,t,active,busy,dirty,check:checkEnvironment,settings:config,update,openResources:()=>go('resources'),openSounds:()=>go('sounds'),openSamples:directoryButton('samples',t('工作区专属采样','Workspace samples'))}),
        !stale&&h(MusicBandEnvironment,{key:'band:'+info.workspace,sid,workspace:info.workspace,t,disabled:!!busy||!!dirty})):projects())));
}
