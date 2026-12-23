// Use a second native dialog: the mixer itself is modal, so an ordinary fixed
// overlay outside it would be inert. The menu always targets the captured id.
const musicTrackMenuCSS=`
.mw .mwTrackMenu{margin:0;position:fixed;inset:auto;left:0;top:0;width:240px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);padding:5px;border:1px solid var(--b);border-radius:12px;background:var(--bg);color:var(--fg);box-shadow:0 8px 32px #0003;overflow:auto;font:inherit}
.mw .mwTrackMenu::backdrop{background:transparent}.mw .mwTrackMenu .mwline{margin:7px 9px 5px;padding-left:8px;border-left:3px solid var(--track);font-weight:650}
.mw .mwTrackMenu button{display:block;width:100%;text-align:left;border:0;border-radius:7px;color:inherit;background:transparent;padding:8px 10px;cursor:pointer;font:inherit}
.mw .mwTrackMenu button:is(:focus-visible,:hover):enabled{background:color-mix(in srgb,var(--brand) 12%,var(--bg));outline:none}.mw .mwTrackMenu button:disabled{opacity:.45;cursor:default}
.mw .mwTrackMenu .mwsub{display:block;padding:6px 10px;white-space:normal}.mw .mwTrackMenu hr{border:0;border-top:1px solid var(--b);margin:4px}
.mw .mwTrackMenu .mwDanger,.mw .mwbt.mwDanger{color:var(--dsw-alias-state-error-primary)}.mw .mwModal[data-page=track-rename],.mw .mwModal[data-page=track-remove]{width:min(420px,94vw)}
`
function MusicTrackPopup({point,title,tk,can,only,choose,close,t}){
  const ref=React.useRef(null)
  React.useLayoutEffect(()=>{
    const el=ref.current,doc=el.ownerDocument,win=doc.defaultView,origin=doc.activeElement
    function position(){
      const bounds=el.getBoundingClientRect()
      el.style.left=Math.max(8,Math.min(point.x,win.innerWidth-bounds.width-8))+'px'
      el.style.top=Math.max(8,Math.min(point.y,win.innerHeight-bounds.height-8))+'px'
    }
    el.showModal();position();win.addEventListener('resize',position)
    return ()=>{win.removeEventListener('resize',position);el.close();if(origin?.isConnected)origin.focus?.({preventScroll:true})}
  },[point])
  const keys=e=>{
    e.stopPropagation()
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    e.preventDefault()
    const items=[...ref.current.querySelectorAll('button:enabled')],i=items.indexOf(e.target)
    items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus()
  }
  const item=(op,text)=>h('button',{type:'button',role:'menuitem',className:op==='remove'?'mwDanger':'',disabled:!can[op],onClick:()=>choose(op)},text)
  const reason=tk.locked?t('请先解锁轨道。','Unlock this track first.'):can.readOnly?t('洛天依谱面只读，可整轨更换歌手。手动改谱或删除需开启导音。','Luo’s score is read-only. You can replace the singer. Enable guide tones to edit or delete.'):only?t('工程至少需要一条轨道。','Keep at least one track.'):can.lockedNotes?t('含锁定音符，不能删除此轨。','Unlock notes before removing this track.'):null
  return h('dialog',{ref,className:'mwTrackMenu','aria-label':title,onKeyDown:keys,onContextMenu:e=>e.preventDefault(),
    onCancel:e=>{e.preventDefault();close()},onClick:e=>{if(e.target===ref.current)close()}},
    h('div',{role:'menu','aria-label':title},h('div',{className:'mwline',title,style:{'--track':tk.color}},title),
      item('rename',t('重命名轨道…','Rename track…')),
      tk.kind!=='audio'&&item('source',tk.kind==='vocal'?t('更换歌手 / 声线…','Change singer / tone…'):t('更换乐器 / 预设…','Change instrument / preset…')),
      h('hr',null),item('remove',t('删除轨道…','Delete track…')),reason&&h('span',{className:'mwsub'},reason)))
}

function MusicTrackMenu({point,p,guideOnly,c,t,close,assign}){
  const index=p.tracks.findIndex(track=>track.id===point.track),tk=p.tracks[index]
  const [op,choose]=React.useState(''),[name,setName]=React.useState(tk?.name||''),[error,fail]=React.useState(''),[busy,saving]=React.useState(false)
  const pending=React.useRef(false)
  if(!tk||point.id!==p.id)return null
  const title=String(index+1).padStart(2,'0')+' · '+tk.name,can=musicTrackRestrictions(p,tk,guideOnly)
  const stale=point.revision!==p.revision
  if(!op&&!stale)return h(MusicTrackPopup,{point,title,tk,can,only:p.tracks.length===1,choose,close,t})
  async function commit(extra){
    if(pending.current||stale)return
    pending.current=true;saving(true);fail('')
    try{
      const state=c.snapshot()
      if(state.conflict||state.dirty||state.project?.id!==point.id||state.project.revision!==point.revision)throw Error(t('工程已更新，请重新打开轨道菜单。','Project changed. Reopen the track menu.'))
      if(op==='source'&&tk.kind!=='vocal'&&assign){close();return await assign(tk,extra.source)}
      await c.request({action:'manageTrack',op,id:point.id,revision:point.revision,track:tk.id,...extra})
      const next=c.snapshot()
      if(op==='remove'&&next.project?.id===point.id&&(!next.selection||next.selection.track===tk.id)){
        const list=next.project.tracks
        c.set({selection:{track:list[Math.min(index,list.length-1)].id,ids:[],range:null}})
      }
      close()
    }catch(e){fail(String(e.message||e))}
    finally{pending.current=false;saving(false)}
  }
  const cancel=h('button',{className:'mwbt',type:'button',onClick:close,disabled:busy},t('取消','Cancel'))
  const heading=op==='rename'?t('重命名轨道','Rename track'):op==='remove'?t('删除轨道','Delete track'):tk.kind==='vocal'?t('更换歌手 / 声线','Change singer / tone'):t('更换乐器 / 预设','Change instrument / preset')
  const buttons=(...children)=>h('div',{className:'mwrow',style:{justifyContent:'flex-end'}},cancel,...children)
  return h(MusicWindow,{page:'track-'+op,title:heading+' · '+title,close,busy:busy?'…':'',footer:error&&h('div',{className:'mwerr',role:'alert'},error)},
    stale?h('div',{role:'alert'},t('工程已更新，请重新打开轨道菜单。','Project changed. Reopen the track menu.')):
    op==='rename'?h('form',{className:'mwcol',onSubmit:e=>{e.preventDefault();if(name.trim()&&name.trim()!==tk.name)commit({name:name.trim()})}},
      h('input',{className:'mwfield',type:'text',value:name,maxLength:150,autoFocus:true,disabled:busy,'aria-label':t('轨道名称','Track name'),onFocus:e=>e.target.select(),onChange:e=>setName(e.target.value)}),
      buttons(h('button',{className:'mwbt active',type:'submit',disabled:busy||!name.trim()||name.trim()===tk.name},t('保存名称','Save name')))):
    op==='remove'?h('div',{className:'mwcol'},h('strong',null,t(`确认删除「${title}」？`,`Delete “${title}”?`)),
      h('span',null,t(`将从工程移除 ${tk.notes.length} 个音符、${tk.clips.length} 个录音片段和本轨混音设置。`,`Removes ${tk.notes.length} notes, ${tk.clips.length} clips and the channel mix.`)),
      h('span',{className:'mwsub'},t('原始录音文件不会删除。可从历史版本找回原轨。','Original files are not deleted. The track remains in version history.')),
      buttons(h('button',{className:'mwbt mwDanger',type:'button',disabled:busy,onClick:()=>commit({confirmed:true})},t('确认删除轨道','Delete track')))):
    h(MusicAddTrack,{target:tk,c,t,disabled:busy,create:(source,confirmed)=>commit({source,confirmed})}))
}
