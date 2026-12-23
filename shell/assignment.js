export function musicKeyName(k){
  return ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][(k%12+12)%12]+(Math.floor(k/12)-1)
}
export function musicKeySpan(pair){return pair?pair.map(musicKeyName).join(' – '):'—'}
export function musicAssignmentText(p,tk,r){
  const label=x=>JSON.stringify(String(x??'').replace(/[\x00-\x1f]/g,' '))
  return ['【VocoMusic · 换乐器兼容性】',`工程：${label(p.title)} · ${p.id} · v${p.revision}`,
    `音轨：${label(tk.name)} · ${tk.id} · ${tk.kind} → ${r.kind}`,
    `当前音源：${tk.instrument||'builtin'}；拟换：${label(r.name)} (${r.source}${r.preset?` · bank ${r.preset.bank} / program ${r.preset.program}`:''})，尚未分配。`,
    `实响音域：${musicKeySpan(r.actual)}；目标范围：${musicKeySpan(r.supported)}；整轨移调：${tk.transpose||0} 半音。`,
    r.count&&`超域或空键 ${r.count} 个：`+r.rows.map(x=>`${musicKeyName(x.key)} (MIDI ${x.key}) × ${x.count}，首处 ${x.tick} tick`).join('；'),
    ...r.issues, '请先核对当前工程版本和音符，帮我处理上述不兼容项并换用目标音源。保留其他音轨、时值、手调与锁定项；需要取舍时先问我。'].filter(Boolean).join('\n')
}
export function musicOutlierIds(tk,report){
  const keys=new Set(report.rows.map(g=>g.scoreKey))
  return tk.notes.filter(n=>keys.has(n.key)).sort((a,b)=>a.start-b.start).map(n=>n.id)
}
export function musicMoveOverlaps(tk,rows,values){
  const destinations=new Map(rows.map(g=>[g.scoreKey,values?values[g.key]:g.octave]))
  const ends=new Map(),hits=new Set()
  for(const n of [...tk.notes].sort((a,b)=>a.start-b.start)){
    const moved=destinations.has(n.key),key=moved?destinations.get(n.key):n.key+(tk.transpose||0)
    if(key==null)continue
    const prev=ends.get(key),end=n.start+n.duration
    if(prev?.end>n.start){if(moved)hits.add(n.id);if(prev.moved)hits.add(prev.id)}
    if(!prev||prev.end<end)ends.set(key,{end,moved,id:n.id})
  }
  return hits.size
}

// Both the mixer and the track menu use the same revision-pinned operation.
// An unresolved decision returns data, never a partial edit.
function useMusicAssignment(c){
  const [state,set]=React.useState(null),pending=React.useRef(false),alive=React.useRef(false)
  React.useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[c])
  async function run(tk,source,extra={},previous){
    if(pending.current)return
    const start=c.snapshot(),id=start?.project?.id
    pending.current=true;set({previous,busy:true})
    try{
      await c.flush()
      const s=c.snapshot(),p=s?.project
      if(!alive.current)return
      if(!s.enabled||s.conflict||s.dirty||!p||p.id!==id||!p.tracks.some(q=>q.id===tk.id)||
        (previous&&(p.id!==previous.r.id||p.revision!==previous.r.revision||s.configRevision!==previous.r.configRevision))||
        (!previous&&!start.dirty&&!start.saving&&start.project.revision!==p.revision))throw Error(t('工程或音源库已变化，请重新选择。','Score or library changed. Select again.'))
      const op={op:'assignSource',track:tk.id,source,configRevision:s.configRevision,...extra}
      const r=await c.request({action:'edit',id,revision:p.revision,ops:[op]})
      if(!alive.current)return
      if(r.trial){set(null)}else if(r.written){
        if(c.snapshot().project?.id===id&&c.snapshot().transportMode==='file'){c.unload();c.set({transportMode:'live'})}
        set(null)
      }else if(r.requires)set({r,op,tk:p.tracks.find(q=>q.id===tk.id)})
      else throw Error(t('未收到分配结果，请重新读取工程。','Missing assignment result. Reload the score.'))
    }catch(e){if(alive.current)set({previous,error:String(e?.message||e)})}
    finally{pending.current=false}
  }
  return {state,run,clear:()=>set(null),back:()=>set(state?.previous||null)}
}

function MusicAssignment({flow,p,c,send,locate}){
  const {state,run,clear,back}=flow,{r,op,tk,busy,error}=state
  const [page,show]=React.useState(''),[values,fill]=React.useState({}),[sending,writing]=React.useState(false),[problem,fail]=React.useState(''),[appended,markAppended]=React.useState(false)
  const overlaps=React.useMemo(()=>r&&((page==='quick'&&r.canOctave)||page==='manual')?musicMoveOverlaps(tk,r.rows,page==='manual'?values:null):0,[tk,r,page,values])
  const btn=(label,click,primary=false,disabled=false)=>h('button',{type:'button',className:'mwbt'+(primary?' active':''),disabled:disabled||sending,onClick:click},label)
  const row=(...children)=>h('div',{className:'mwrow',style:{justifyContent:'flex-end'}},...children)
  const small=(...children)=>h('div',{className:'mwsub'},...children)
  const cancel=btn(t('取消','Cancel'),clear),prev=btn(t('返回','Back'),()=>show(page==='quick'?'':'quick'))
  const stale=r&&(r.id!==p?.id||r.revision!==p?.revision||c.snapshot().dirty||c.snapshot().configRevision!==r.configRevision)
  if(busy||error||stale)return h(MusicWindow,{page:'assignment',close:clear,busy:busy?'…':'',title:t('乐器兼容性','Instrument compatibility')},
    busy?h('div',{role:'status'},t('正在核对音源和谱面…','Checking the patch and score…')):h('div',{className:'mwcol'},h('div',{className:'mwerr',role:'alert'},error||t('工程或音源库已变化，请重新选择。','Score or library changed. Select again.')),row(state.previous&&btn(t('返回','Back'),back),cancel)))
  const technique=r.requires==='technique'
  const apply=extra=>run(tk,op.source,{...op,...extra},state)
  async function draft(){
    if(sending)return
    writing(true);fail('')
    try{
      let reason
      if(await send(musicAssignmentText(p,tk,r),e=>{reason=e}))clear()
      else {if(reason?.appended)markAppended(true);fail(reason?.message||t('未能切换到对话，请查看会话状态及已有草稿。','Could not open chat. Check the session and draft.'))}
    }catch(e){fail(String(e.message||e))}finally{writing(false)}
  }
  const agent=btn(t('发送给 Agent','Send to Agent'),draft,false,appended),draftHint=small(t('只填入本会话草稿并跳转，不会自动发送，也不会更改工程。','Opens an unsent draft in this chat. No score changes.'))
  const overlapHint=overlaps>0&&small(t(`移动后有 ${overlaps} 个音符与同键音重叠，可能影响发音，不会自动合并。`,`${overlaps} moved notes overlap the same key. They will not be merged.`))
  const summary=h('div',{className:'mwcol'},h('strong',null,r.name||r.source,r.preset&&` · ${r.preset.bank}:${r.preset.program}`),
    small(tk.name,' · ',r.source),
    h('div',{style:{display:'grid',gridTemplateColumns:'auto 1fr',gap:'7px 24px',borderBlock:'1px solid var(--b)',paddingBlock:12}},
      tk.transpose?t(`实响音域（移调 ${tk.transpose}）`,`Sounding range (${tk.transpose})`):t('当前谱面音域','Score range'),h('b',null,musicKeySpan(r.actual)),t('乐器支持音域','Instrument range'),h('b',null,musicKeySpan(r.supported))),
    r.partial&&small(t('仅核对已知边界，未能确认所有采样键位。','Only known limits checked; mapping incomplete.')))
  const note=(g)=>`${musicKeyName(g.key)}  × ${g.count}`
  const count=t(`${r.count} 个音符超出范围或未映射`,`${r.count} notes outside range or unmapped`)
  const list=h('div',{className:'mwshelf'},r.rows.map(g=>h('div',{key:g.key,className:'mwrow',style:{padding:'3px 0'}},
    h('strong',{style:{minWidth:'6em'}},note(g)),small('MIDI ',g.key,' · ',g.tick,' tick',g.hole&&t(' · 空键',' · unmapped')))))
  let body,footer,title=t('音域不匹配','Range mismatch')
  if(technique){
    title=t('弯音或特殊奏法不兼容','Pitch or articulation conflict')
    body=h(React.Fragment,null,summary,...r.issues.map((s,i)=>h('div',{role:'alert',key:i},s)),
      op.audition?small(t('本次仅试奏，不改工程。','Preview only. No edits.')):r.count>0&&small(t('确认后同时应用上一步的音域处理。','Confirmation also applies the selected range action.')),
      small(t('忽略奏法本身不会将音符标灰。','Ignoring techniques does not grey out notes.')),draftHint)
    footer=row(cancel,agent,btn(t('无视特殊奏法','Ignore techniques'),()=>apply({ignoreTechniques:true}),true))
  }else if(page==='quick'){
    title=t('快速处理','Quick actions')
    const octaves=r.canOctave?r.rows.map(g=>note(g)+' → '+musicKeyName(g.octave)).join(' · '):''
    body=h(React.Fragment,null,h('strong',null,tk.name,' · ',count),
      btn(t('仅将超出音域的音符移动八度','Move only outliers by octaves'),()=>apply({method:'octave'}),true,!r.canOctave),
      small(r.blocked||(r.canOctave?octaves:r.kit?t('鼓组按键位区分乐器，不自动移动八度。','Drum keys cannot be octave shifted.'):t('没有覆盖全部越界音的同名音。','Some pitches have no playable octave.'))),
      overlapHint,btn(t('手动指定替代音高','Map pitches manually'),()=>show('manual'),false,!!r.blocked||!r.usable.length),
      btn(t('切换备用音源','Choose a backup instrument'),()=>show('backup')),
      btn(t('仅将越界音符拆至备用轨','Move outliers to a backup track'),()=>show('split'),false,!!r.blocked||p.tracks.length>=64),
      btn(t('跳过越界音，仅试奏本轨','Skip outliers and preview only'),()=>apply({method:'mute',audition:true})),
      small(t('生成临时录音，不改工程。完成后在播放来源选择「试奏」。','Temporary render only. Select the trial in Playback source when ready.')),
      agent,draftHint)
    footer=row(prev,cancel)
  }else if(page==='manual'){
    title=t('选择替代音高','Remap outliers')
    body=h(React.Fragment,null,small(t('按实响音高替换同键越界音符，不改变起点、时值或其他音符。','Replace by sounding pitch. Timing and other notes stay intact.')),overlapHint,
      ...r.rows.map(g=>h('label',{className:'mwrow',key:g.key},h('span',{className:'mwfill'},note(g)),h('select',{className:'mwfield',value:values[g.key]??'',onChange:e=>fill({...values,[g.key]:Number(e.target.value)})},h('option',{value:'',disabled:true},'—'),...r.usable.map(k=>h('option',{value:k,key:k},`${musicKeyName(k)} · ${k}`))))))
    footer=row(prev,cancel,btn(t('应用替换','Apply'),()=>apply({method:'manual',replacements:values}),true,r.rows.some(g=>values[g.key]==null)))
  }else if(page==='backup'||page==='split'){
    const split=page==='split'
    title=split?t('为越界音符选择备用轨音源','Choose a patch for outliers'):t('为整轨切换备用音源','Replace whole track')
    body=h(React.Fragment,null,small(split?t('原轨使用目标音源；越界音符保留原音高，移至新轨。','Keep the requested patch and route outliers to a new track.'):t('整轨改用下方音源，重新检查兼容性。','Recheck the entire track with the patch below.')),
      h(MusicAddTrack,{backup:true,target:{...tk,...op.source,preset:op.source.preset,name:tk.name},c,t,disabled:sending,create:backup=>split?apply({method:'split',backup}):run(tk,backup,{},state)}))
    footer=row(prev,cancel)
  }else{
    body=h(React.Fragment,null,summary,h('strong',null,'⚠ ',count),list,
      small(t('仍然分配：保留原谱，越界和空键音符静音并在钢琴窗显示为灰色。','Assign anyway keeps the score. Unmapped notes are silent and grey in the piano roll.')))
    footer=row(cancel,btn(t('定位音符','Locate notes'),()=>locate(tk,r)),btn(t('仍然分配','Assign anyway'),()=>apply({method:'mute'})),btn(t('快速处理','Quick actions'),()=>show('quick'),true))
  }
  return h(MusicWindow,{page:'assignment',title,close:clear,busy:sending?'…':'',footer},h('div',{className:'mwcol'},body,problem&&h('div',{className:'mwerr',role:'alert'},problem)))
}
