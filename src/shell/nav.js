// This fragment runs in the client plugin's apply(ctx) closure.
const channels=new Map()
const channel=sid=>createMusicChannel(sid,musicCommand,t,channels)
function useMusic(sid){const c=channel(sid);return React.useSyncExternalStore(c.subscribe,c.snapshot,c.snapshot)}
const flushMusic=sid=>channel(sid).flush(),toggleMusic=(sid,value)=>channel(sid).toggle(value)
async function musicCommand(sid, data, signal) {
  if (!sid) throw Error(t('请先选择会话', 'Select a session first'));
  const r = await ctx.connection.rpc.call('/eac-music', 'run', {sessionId: sid, data}, signal||new AbortController().signal);
  if (!r.ok) throw Error(r.error.message);
  return r.value;
}

// Browsing, catalog queries and workspace preferences have a separate read/write
// contract. They must never manufacture a session or implicitly enable the tools.
async function musicHomeCommand(sid, data, signal) {
  const result = await ctx.connection.rpc.call('/eac-music', 'home', {sessionId:sid || null, data}, signal);
  if (!result.ok) throw Error(result.error.message);
  return result.value;
}

function revealMusicChat(ctx,sid,tab,current){
  if(tab&&ctx.sidebarRight.mounted.getSnapshot()===sid)ctx.sidebarRight.hide(tab.id)
  if(current(sid))ctx.layout.selectPanel(null);else ctx.uiWorkspace.openSession(sid)
}

// The editor may be attached to a retained session other than the visible chat.
// Never use a global composer, replace its document, or submit on the user's behalf.
export function musicDraftTransfer(ctx,t,current){
  const pending=new Set()
  return async function append({sid,text,projectId,client,valid,tab}){
    if(pending.has(sid))return false
    if(typeof text!=='string'||!text.trim())throw Error(t('没有可填入的文字。','No text to insert.'))
    const binding=ctx.sessions.binding(sid)
    const verify=()=>{
      const state=client.snapshot()
      if(!valid()||!binding||binding.sessionId!==sid||ctx.sessions.binding(sid)!==binding||
          !state?.enabled||state.project?.id!==projectId)
        throw Error(t('音乐会话或工程已切换，请重新选择。','The music session or project changed. Select it again.'))
      const session=binding.session.getSnapshot()
      if(session.removed||session.subagent)throw Error(t('目标对话不可用。','Target conversation unavailable.'))
    }
    pending.add(sid)
    try{
      verify()
      await client.flush()
      verify()
      const {input,blocks}=ctx.conversation
      const block=blocks.storeFor(sid)?.getSnapshot()
      if(block||input.for(binding.ctx).state.getSnapshot().phase!=='plain')
        throw Error(block?.reason||t('请先完成当前命令或等待草稿解锁。','Finish the current command or wait for the draft to unlock.'))
      const result=input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:'append'})
      if(result!=='applied')throw Error(t('草稿暂不可编辑，请稍后重试。','The draft cannot be edited right now. Please retry.'))
      try{revealMusicChat(ctx,sid,tab,current)}catch{
        throw Object.assign(Error(t('文字已追加，未发送。请手动打开该对话，避免重复填入。','Text appended, not sent. Open the conversation manually to avoid inserting it again.')),{appended:true})
      }
      return true
    }finally{pending.delete(sid)}
  }
}

function registerMusicUI() {
  ctx.effect(()=>()=>{for(const c of channels.values())c.dispose();channels.clear()})
  const gate=musicSwitchGate(ctx.conversation.blocks,t('正在切换音乐制作…','Switching music tools…'))
  ctx.effect(()=>()=>gate.dispose())
  const panel = 'eac-music', kind = 'eac-music-tracks', tabId = 'eac-music/tracks';
  const studioLabel = () => t('音乐工作室', 'Music studio');
  const tracksLabel = () => t('音轨', 'Tracks');
  const navButton = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    padding: '4px 7px', minHeight: 27, border: 0, borderRadius: 7, cursor: 'pointer',
    color: 'inherit', background: 'transparent', font: 'inherit', fontSize: 13, whiteSpace: 'nowrap',
  };
  const tint = 'color-mix(in srgb, currentColor 9%, transparent)';
  function Icon({size = 18}) {
    return h('svg', {width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
      strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true},
      h('path', {d:'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4'}));
  }

  // The main view is the only place that can grant access. Editing a different
  // conversation requires explicit selection from its existing music grants.
  function mainId(list) {
    let selected;
    for (const s of Object.values(list.byId)) {
      if (!(s.retainedBy?.mainView > 0)||s.origin==='subagent') continue;
      if (selected) return undefined; // transient navigation: fail closed
      selected = s.id;
    }
    return selected;
  }
  const current = sid => !!sid && mainId(ctx.sessions.list.getSnapshot()) === sid;
  const appendDraft=musicDraftTransfer(ctx,t,current)
  function Toggle({sid, menu, dismiss, hero=false, submitting=false}) {
    const state = useMusic(sid);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const enabled = !!state?.enabled;
    const fault = error || (!enabled && state?.error&&!state.conflict ? String(state.error.message || state.error) : '');
    const label = enabled ? t('关闭本会话音乐制作', 'Disable music in this session')
      : t('启用本会话音乐制作', 'Enable music in this session');
    async function change() {
      if (busy || submitting || !state || !current(sid)) return;
      const binding=ctx.sessions.binding(sid);if(!binding)return
      setBusy(true); setError('');
      try {
        await gate.run(sid,async()=>{
          if (enabled) await flushMusic(sid);
          if (!current(sid)||ctx.sessions.binding(sid)!==binding) return;
          await toggleMusic(sid, !enabled);
        })
        if (current(sid)) dismiss?.(false);
      } catch (e) { setError(String(e.message || e)); }
      finally { setBusy(false); }
    }
    return h('button', {
      type:'button', role:menu ? 'menuitem' : undefined, 'aria-label':label, title:fault || (hero?label+t(' · 建议使用标准预设，开启后再发第一条消息。',' · Use the standard preset and enable before sending.'):label),
      'aria-pressed':menu ? undefined : enabled, disabled:busy || !state || submitting, onClick:change,
      style:{...navButton, ...(hero?{minHeight:30,padding:'4px 10px',borderRadius:9,border:'1px solid var(--dsw-alias-border-l1)',color:enabled?'var(--dsw-alias-brand-primary)':'inherit'}:menu ? {width:'100%', justifyContent:'flex-start', padding:'7px 10px'}
        : {padding:3, minHeight:22, width:22}),
        background:enabled ? tint : 'transparent'},
    }, busy ? '…' : fault ? '!' : h(Icon, {size:16}), menu && (fault || label),hero&&(fault?t('重试音乐开关','Retry music'):enabled?t('音乐已开启','Music on'):t('音乐制作','Music')));
  }
  function Hero({sessionId,useSessions,useSession,useInput}){
    const main=useSessions(mainId),subagent=useSession(s=>!!s.subagent)
    const submitting=useInput(s=>['adjudicating','submitting','sending'].includes(s.phase))
    return main===sessionId&&!subagent?h(Toggle,{key:sessionId,sid:sessionId,hero:true,submitting}):null
  }
  function Row({sessionId, useSessions}) {
    const active = useSessions(list => mainId(list)===sessionId);
    return active ? h(Toggle, {key:sessionId, sid:sessionId}) : null;
  }
  function Menu({sessionId, useSessions, useMenuOpenState}) {
    const [, dismiss] = useMenuOpenState();
    const active = useSessions(list => mainId(list)===sessionId);
    return active ? h(Toggle, {key:sessionId, sid:sessionId, menu:true, dismiss}) : null;
  }
  function openRight(sid) {
    if (current(sid) && ctx.sidebarRight.mounted.getSnapshot() === sid) ctx.sidebarRight.openTab(kind);
  }
  function HeaderButton({sid}) {
    const state = useMusic(sid);
    const [error, setError] = React.useState('');
    if (!state?.enabled) return null;
    const count = state.project?.tracks?.length;
    return h('button', {type:'button', style:{...navButton, background:tint}, title:error || tracksLabel(),
      onClick:() => { try { openRight(sid); setError(''); } catch (e) { setError(String(e.message || e)); } }},
      h(Icon, {size:16}), error ? '!' : tracksLabel(), Number.isInteger(count) ? count : null);
  }
  function Header({sessionId, useSessions}) {
    const active = useSessions(list => list.byId[sessionId]?.retainedBy?.mainView > 0);
    return active ? h(HeaderButton, {key:sessionId, sid:sessionId}) : null;
  }
  let expandFromTracks;
  function Surface({sid, mode, tab, home, targetValid,sessionPicker,initialTab}) {
    const state = useMusic(sid);
    const [error, setError] = React.useState('');
    const alive = React.useRef(false);
    React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    if (!state?.enabled) return mode === 'chat' ? null : h('div', {style:{padding:20}},
      state?.error || (!state ? t('读取中…','Loading…') : t('请从左侧「音乐工作室」启用本会话。','Enable music in this session from Music studio.')));
    async function navigate(destination, text, report) {
      const valid=()=>alive.current&&(targetValid?targetValid():current(sid))
      try {
        setError('');
        if(destination==='draft')return await appendDraft({sid,text,projectId:state.project?.id,client:channel(sid),valid,tab})
        if(!valid())return false
        const binding = ctx.sessions.binding(sid);
        await flushMusic(sid);
        if (!valid() || !binding || ctx.sessions.binding(sid) !== binding) return false;
        if (destination === 'full') {
          expandFromTracks = sid;
          try { ctx.layout.selectPanel(panel); } catch (e) { expandFromTracks = null; throw e; }
          return true;
        }
        if (destination === 'home') { home(); return true; }
        revealMusicChat(ctx,sid,tab,current);
        return true;
      } catch (e) { if(report)report(e);else setError(String(e.message || e)); return false; }
    }
    return h(React.Fragment, null,
      error && h('div', {role:'alert', style:{padding:8}}, error),
      h(Studio, {sid, mode,sessionPicker,initialTab, home:home && (() => navigate('home')), back:() => navigate('chat'), send:(text,report) => navigate('draft', text,report),
        openFull:() => navigate('full'), openRight:() => openRight(sid)}));
  }
  function SessionHome({sid,title,targetValid,sessionPicker,editing,setEditing,isMain,reload}) {
    const state = useMusic(sid);
    const [initialTab,openTab]=React.useState('');
    React.useEffect(() => { if (state?.enabled === false) setEditing(false); }, [state?.enabled]);
    if (editing && state?.enabled) return h(Surface, {sid, mode:'full',targetValid,sessionPicker,initialTab, home:() => setEditing(false)});
    // Recheck the selected binding after saves: opening a project must not target
    // a new conversation selected while the previous draft was being committed.
    async function operate(data, signal) {
      const binding = ctx.sessions.binding(sid);
      const verify = () => {
        signal.throwIfAborted();
        if (!targetValid() || !binding || ctx.sessions.binding(sid) !== binding)
          throw Error(t('当前对话已切换。','The selected conversation changed.'));
      };
      verify();
      if (data?.action === 'toggle') {
        if(!current(sid))throw Error(t('请在目标对话内切换创作权限。','Change access in the selected conversation.'))
        await gate.run(sid,async()=>{if(!data.enabled)await flushMusic(sid);verify();await toggleMusic(sid,data.enabled)})
        reload()
        return;
      }
      if (!channel(sid).snapshot()?.enabled) throw Error(t('请先启用本会话音乐制作。','Enable music in this session first.'));
      if (data && !['openCover','openBand'].includes(data.action)) {
        await flushMusic(sid);
        verify();
        await channel(sid).request(data);
      }
      verify();
      openTab(data?.action==='openCover'?'cover':data?.action==='openBand'?'band':'');
      setEditing(true);
    }
    return h(MusicHome, {sid,title,state,operate,sessionPicker,isMain,onBack:()=>{
      if(current(sid))ctx.layout.selectPanel(null);else if(targetValid())ctx.uiWorkspace.openSession(sid)
    }});
  }
  function Full({useSessions}) {
    const list=useSessions(x=>x),main=mainId(list)
    const [chosen,choose]=React.useState(null),[ids,setIds]=React.useState([]),[busy,setBusy]=React.useState(false)
    const [fault,fail]=React.useState(''),[editing,setEditing]=React.useState(()=>!!main&&main===expandFromTracks)
    const held=React.useRef(null),pending=React.useRef(null),scan=React.useRef(null),alive=React.useRef(false)
    const sid=chosen||main,rows=musicTargetRows(list,ids,main),target=rows.find(x=>x.id===sid)
    const targetValid=()=>alive.current&&!pending.current&&(chosen?held.current?.id===sid&&held.current.valid():!held.current&&current(sid))
    const reload=React.useCallback(async()=>{
      scan.current?.abort();const ctrl=scan.current=new AbortController()
      try{const result=await musicHomeCommand(null,{action:'targets'},ctrl.signal);if(!ctrl.signal.aborted)setIds(result.ids)}
      catch(e){if(!ctrl.signal.aborted)fail(String(e.message||e))}
    },[])
    React.useEffect(()=>{
      alive.current=true;expandFromTracks=null;reload()
      return ()=>{
        alive.current=false;scan.current?.abort();pending.current?.abort()
        const ref=held.current;held.current=null
        if(ref)flushMusic(ref.id).catch(channel(ref.id).error).finally(ref.release)
      }
    },[reload])
    async function switchTo(next){
      if(next===sid||pending.current)return
      const ctrl=pending.current=new AbortController(),signal=ctrl.signal
      let lease
      setBusy(true);fail('')
      try{
        if(sid)await flushMusic(sid)
        signal.throwIfAborted()
        const now=ctx.sessions.list.getSnapshot(),active=mainId(now)
        if(next!==active){
          if(!next||!ids.includes(next)||!now.ids.includes(next)||now.byId[next]?.origin==='subagent')throw Error(t('目标已失效，请刷新','Target unavailable. Refresh the list.'))
          lease=musicTargetLease(ctx.sessions,next,signal,(id,s)=>musicCommand(id,{action:'bind'},s))
          await lease.ready
        }
        if(next)await channel(next).sync(true)
        signal.throwIfAborted()
        if(sid){await flushMusic(sid);channel(sid).stop()}
        signal.throwIfAborted()
        if(lease?!lease.valid()||!channel(next).snapshot()?.enabled:next!==mainId(ctx.sessions.list.getSnapshot()))throw Error(t('目标会话已变更','Conversation changed'))
        const old=held.current;held.current=lease||null;choose(lease?next:null);lease=null
        if(!next||!channel(next).snapshot()?.enabled)setEditing(false)
        old?.release()
      }catch(e){if(!signal.aborted)fail(String(e.message||e))}
      finally{lease?.release();if(pending.current===ctrl)pending.current=null;if(alive.current){setBusy(false);reload()}}
    }
    const label=t('编辑会话','Edit conversation')
    const sessionPicker=h('div',{style:{display:'flex',gap:5,alignItems:'center',flexWrap:'wrap',minWidth:0,maxWidth:'100%'}},
      h('label',{style:{display:'flex',alignItems:'center',fontSize:12,gap:6,minWidth:0}},label,
        h('select',{'aria-label':label,value:sid||'',disabled:busy,onFocus:reload,onChange:e=>switchTo(e.target.value||undefined),title:target?.cwd,
          style:{minWidth:0,maxWidth:'min(260px,43vw)',border:'1px solid var(--dsw-alias-border-l1)',background:'var(--dsw-alias-bg-layer-1)',color:'var(--dsw-alias-label-primary)',borderRadius:7,padding:'4px 6px',font:'inherit'}},
          !main&&h('option',{value:''},t('浏览工作区','Browse workspace')),
          sid&&!target&&h('option',{value:sid,disabled:true},t('会话已失效','Unavailable')),
          ...rows.map(r=>h('option',{key:r.id,value:r.id},[r.main?t('当前','Current'):null,r.blank?t('新对话','New chat'):r.title,r.cwd?.split(/[\\/]/).pop(),r.id.slice(-6)].filter(Boolean).join(' · '))))),
      h('button',{type:'button',style:navButton,disabled:busy,onClick:reload,title:t('刷新创作会话','Refresh music sessions'),'aria-label':t('刷新创作会话','Refresh music sessions')},busy?'…':'↻'),
      fault&&h('span',{role:'alert',style:{color:'var(--dsw-alias-state-error-primary)',fontSize:12}},fault))
    if(!sid)return h(MusicHome,{key:'unbound',sessionPicker})
    if(chosen&&!target&&list.phase==='ready')return h('div',{style:{padding:16}},sessionPicker,h('p',null,t('此对话不再可用，请选择其他创作会话。','Choose an available music conversation.')))
    return h(SessionHome,{key:sid,sid,title:target?.title,sessionPicker,editing,setEditing,isMain:sid===main,targetValid,reload})
  }
  function Right({sessionId, useSessions, useTabInfo}) {
    const {tab} = useTabInfo();
    const active = useSessions(list => list.byId[sessionId]?.retainedBy?.mainView > 0);
    return active && tab.visible ? h(Surface, {key:sessionId, sid:sessionId, mode:'right', tab}) : null;
  }
  function Chat({sessionId, turn, useSessions, useConversation}) {
    const active = useSessions(list => list.byId[sessionId]?.retainedBy?.mainView > 0);
    const latest = useConversation(s => s.views.get('chat')?.timeline.turnOrder.at(-1));
    return active && latest === turn.turn ? h(Surface, {key:sessionId, sid:sessionId, mode:'chat'}) : null;
  }
  function slot(name, options, component) {
    ctx.slots.inject(name, () => ctx.slots.register({name, ...options}, component));
  }
  ctx.effect(() => ctx.sidebarRightTabs.register({id:tabId, kind, title:tracksLabel}));
  slot('sidebar.right.pane.tab', {key:tabId}, Right);
  slot('main', {key:panel}, Full);
  slot('sidebar.panellist', {id:panel, order:60, label:studioLabel}, Icon);
  slot('conversation.hero.options',{id:panel,order:50},Hero);
  slot('sidebar.workspaces.session.row.action', {id:panel, order:50}, Row);
  slot('sidebar.workspaces.session.menu.item', {id:panel, order:50}, Menu);
  slot('conversation.session.header.utilities', {id:panel, order:12}, Header);
  slot('conversation.chat.turnTail', {id:panel, order:70}, Chat);
}
