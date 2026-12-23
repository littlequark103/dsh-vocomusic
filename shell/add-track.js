// Compiled in the same apply() closure as sound/families.js and shell/studio.js.
// Keep the display index separate from the small, explicit create-track payload.
function addTrackKinds(t){
  return {keys:t('键盘','Keys'),guitar:t('吉他','Guitar'),bass:t('贝斯','Bass'),drums:t('鼓组','Drums'),
    pad:t('铺底','Pad'),bell:t('钟琴','Bell'),vocal:t('歌声','Vocal'),audio:t('音频','Audio')}
}

export function musicAddRows(catalog,t){
  const names=addTrackKinds(t),builtins=[],voices=[],instruments=[]
  const usable=x=>x?.available&&!x.disabled&&x.engine!=='discovery'
  for(const x of catalog?.instruments||[]){
    if(!usable(x))continue
    const kinds=(x.kinds||[]).filter(k=>Object.hasOwn(names,k)&&k!=='vocal'&&k!=='audio')
    if(!kinds.length)continue
    if(x.id==='builtin'){
      for(const kind of kinds){
        const label=names[kind],title=t('内置','Built-in')+' · '+label
        builtins.push({id:'builtin/'+kind,group:'instrument',source:x,kinds:[kind],title,name:label,
          search:[kind,title,kind==='keys'?'钢琴 电钢琴 piano':'',kind==='bell'?'钟琴 bell':''].join(' ')})
      }
    }else if(x.format==='sf2'||x.engine==='sf2'){
      // An SF2 bank is never itself a preset. Bank 0 may also be a dedicated kit.
      for(const [i,p] of (x.presets||[]).entries()){
        const code=p.bank+':'+p.program,name=p.name||x.name+' '+code
        instruments.push({id:x.id+'/'+code,group:'instrument',source:x,preset:p,range:x.keyRanges?.[i]||x.range,
          kinds:p.bank===128&&kinds.includes('drums')?['drums']:kinds,
          title:`${name} · ${code} · ${x.name}`,name})
      }
    }else instruments.push({id:x.id,group:'instrument',source:x,kinds,title:x.name,name:x.name,range:x.range})
  }
  const roles=[['natural',t('自然','Natural')],['bright',t('明亮','Bright')],['warm',t('温暖','Warm')]]
  for(const x of catalog?.voices||[]){
    if(!usable(x)||catalog.a2===false)continue
    for(const [role,label] of roles){
      const name=x.name+' · '+label
      voices.push({id:'voice/'+x.id+'/'+role,source:x,group:'vocal',role,kinds:['vocal'],name,title:name+' · A2',
        search:`${label} ${role} vocal 歌声 人声 歌手 ${x.id.startsWith('qixuan')?'琦萱':''}`})
    }
  }
  voices.push({id:'xstudio',group:'vocal',singer:'洛天依',kinds:['vocal'],name:'洛天依',
    title:'洛天依 · X Studio · '+t('手动编辑默认只读','Read-only by default'),search:'洛天依 luo tianyi luotianyi xstudio x studio 人声 歌手 歌声 vocal SVIP3 WAV'})
  const audio={id:'audio',group:'audio',kinds:['audio'],title:t('空音频轨','Empty audio track'),name:names.audio,search:'audio 录音 音频 伴奏 采样 WAV'}
  return [...builtins,...voices,audio,...instruments]
}

export function musicAddResults(rows,group,category,query,match=musicSourceMatch){
  const q=query.trim().toLowerCase(),matches=new Map()
  return rows.filter(row=>{
    const x=row.source
    if(group&&row.group!==group)return false
    if(category==='favorite'&&!x?.favorite)return false
    if(category.startsWith('cat:')&&x?.category!==category.slice(4))return false
    if(category.startsWith('format:')&&x?.format!==category.slice(7))return false
    if(category.startsWith('bank:')&&x?.id!==category.slice(5))return false
    if(!q)return true
    if(!x)return q.split(/\s+/).every(w=>(row.title+' '+row.search).toLowerCase().includes(w))
    if(row.preset){
      // Only match terms belonging to one preset; never combine siblings.
      if(!matches.has(x))matches.set(x,match(x,q))
      const result=matches.get(x)
      return result.matched&&(!result.accepts||result.accepts(row.preset))
    }
    return match(x,q,row.search).matched
  })
}

export function musicAddSpec(row,kind,customName){
  if(!row?.kinds.includes(kind))throw Error('Invalid track kind')
  const spec={kind,name:Array.from(customName.trim()||row.name).slice(0,100).join('')}
  if(kind==='audio')return spec
  if(row.singer)return {...spec,singer:row.singer}
  if(kind==='vocal')return {...spec,voice:row.source.id,role:row.role}
  spec.instrument=row.source.id
  if(row.preset)spec.preset={bank:row.preset.bank,program:row.preset.program}
  return spec
}

// Home uses the same filters, restricted to rows compatible with the selected default slot.
function MusicSourceCategory({rows,t,value,onChange,className}){
  const categories=React.useMemo(()=>{
    const cats=new Map(),formats=new Map(),banks=new Map()
    for(const r of rows){
      const x=r.source
      if(!x||r.group!=='instrument')continue
      if(x.category)cats.set('cat:'+x.category,x.category)
      if(x.format)formats.set('format:'+x.format,x.format.toUpperCase())
      if(r.preset)banks.set('bank:'+x.id,x.name)
    }
    return [[t('乐器分类','Instrument families'),cats],[t('格式','Format'),formats],[t('SF2 音色库','SF2 banks'),banks]]
  },[rows,t])
  const option=([id,label])=>h('option',{key:id,value:id},label)
  return h('select',{className,style:{maxWidth:'min(100%,200px)'},value,'aria-label':t('音源分类','Source category'),onChange:e=>onChange(e.target.value)},
    option(['',t('全部分类','All categories')]),option(['favorite',t('我的收藏','Favorites')]),
    ...categories.filter(([,map])=>map.size).map(([label,map])=>h('optgroup',{key:label,label},...Array.from(map,option))))
}

export function musicAssignedRow(track){
  if(!track)return ''
  if(track.kind==='vocal'){
    if(isLuoTrack(track))return 'xstudio'
    if(track.externalVocal||track.pendingSinger||track.take)return ''
    return 'voice/'+(track.voice||'qixuan-2.7.0')+'/'+(track.role||'natural')
  }
  const id=track.instrument||'builtin'
  if(id==='builtin')return 'builtin/'+track.kind
  return track.preset?`${id}/${track.preset.bank}:${track.preset.program}`:id
}

export function MusicAddTrack({c,t,create,disabled,target,backup=false}){
  const fixedGroup=target?(target.kind==='vocal'?'vocal':'instrument'):''
  const assigned=musicAssignedRow(target)
  const [request,retry]=React.useState(0),[data,setData]=React.useState(null)
  const [group,setGroup]=React.useState(fixedGroup),[category,setCategory]=React.useState(''),[query,setQuery]=React.useState('')
  const [chosen,choose]=React.useState(assigned),[kind,setKind]=React.useState(''),[name,setName]=React.useState('')
  const needsUnlink=target?.kind==='vocal'&&!!(target.externalVocal||target.take)
  const [dictionary,setDictionary]=React.useState(null)
  const busy=React.useRef(false),[saving,setSaving]=React.useState(false),[error,setError]=React.useState('')
  React.useEffect(()=>{
    const controller=new AbortController(),{signal}=controller
    c.rpc({action:'sources',...(request?{refresh:true}:{})},signal).then(catalog=>{
      if(!signal.aborted)setData({c,request,catalog})
    }).catch(e=>{if(!signal.aborted)setData({c,request,error:String(e.message||e)})})
    return ()=>controller.abort()
  },[c,request])
  const current=data?.c===c&&data.request===request?data:null,catalog=current?.catalog
  const names=addTrackKinds(t),rows=React.useMemo(()=>musicAddRows(catalog,t),[catalog,t])
  const results=React.useMemo(()=>musicAddResults(rows,group,category,query),[rows,group,category,query])
  const row=results.find(x=>x.id===chosen)||(!target?results[0]:null)
  const preferred=kind||target?.kind,kindValue=row?.kinds.includes(preferred)?preferred:row?.kinds[0]
  const unchanged=!!target&&row?.id===assigned&&kindValue===target.kind
  const singer=target?.kind==='vocal'&&!unchanged?(row?.singer||row?.source?.id):null
  const checkPhones=React.useMemo(()=>!!(singer&&row?.role&&target.notes.some(n=>n.phonemes?.length)),[target,singer,row?.role])
  // Only request dictionary metadata for a real manual phoneme edit, not a synthesis.
  React.useEffect(()=>{
    if(!checkPhones)return
    const controller=new AbortController(),{signal}=controller,project=c.snapshot().project
    const finish=symbols=>{if(!signal.aborted)setDictionary({singer,symbols})}
    c.rpc({action:'phonemes',id:project.id,revision:project.revision,track:target.id,draft:{voice:singer,role:'natural',notes:[]}},signal)
      .then(info=>finish(info.symbols),()=>finish(null))
    return ()=>controller.abort()
  },[c,checkPhones,singer,target?.id])
  const checking=checkPhones&&dictionary?.singer!==singer
  const warnings=React.useMemo(()=>musicSingerWarnings(target,singer,t,checkPhones&&!checking?dictionary?.symbols:null),[target,singer,t,checkPhones,checking,dictionary])
  const blocked=disabled||!current||!row||unchanged||checking
  const incompatiblePitch=target&&row?.group==='instrument'&&
    (kindValue==='drums'||row.source.id==='salamander'||!['builtin','sf2','sfz'].includes(row.source.format))&&
    target.notes.some(n=>n.bend?.length||n.tail_cents)
  const reset=()=>{choose('');setKind('');setError('')}
  async function submit(){
    if(blocked||busy.current)return
    busy.current=true;setSaving(true);setError('')
    try{await create(musicAddSpec(row,kindValue,name),needsUnlink)}
    catch(e){setError(String(e.message||e))}
    finally{busy.current=false;setSaving(false)}
  }
  const hint=(...text)=>h('span',{className:'mwsub'},...text)
  const option=([id,label])=>h('option',{key:id,value:id},label)
  const choices=[['',t('全部','All')],['instrument',t('乐器','Instruments')],['vocal',t('歌声','Vocals')],['audio',t('音频','Audio')]]
  const note=row?.singer?t('可重复添加洛天依声部。默认限制手动编辑，AI 可改谱；改谱后请在 X Studio 重新导出并绑定干声。','Add multiple Luo parts. Manual edits are restricted by default; AI can edit the score. Re-export and bind dry vocals from X Studio after changes.'):
    row?.role?t('本地 A2 试唱。相同歌手和声线也可以添加多条独立轨道。','Local A2 voice. Each part is independent, even with the same singer and tone.'):
    row?.group==='audio'?t('仅创建空音频轨，不会生成或导入录音。','Creates an empty track without importing or generating audio.'):
    [row?.source?.id,row?.range?.length?'MIDI '+row.range.join('–'):'',row?.source?.articulations?.join(' / ')].filter(Boolean).join(' · ')
  return h('fieldset',{className:'mwcol',disabled:disabled||saving,style:{margin:0,padding:0,border:0,minWidth:0}},
    h('div',{className:'mwrow',role:'group','aria-label':t('轨道分类','Track filters')},
      target&&hint(backup?t('拟用：','Proposed: '):t('当前：','Current: '),rows.find(r=>r.id===assigned)?.title||target.externalVocal?.singer||target.pendingSinger||assigned||'—'),
      ...(!target?choices:[]).map(([id,label])=>h('button',{key:id,type:'button',className:'mwbt'+(group===id?' active':''),'aria-pressed':group===id,
        onClick:()=>{setGroup(id);setCategory('');reset()}},label)),
      h('span',{className:'mwfill'}),current&&h('button',{className:'mwbt',type:'button',onClick:()=>{reset();setCategory('');retry(n=>n+1)}},t('刷新','Refresh'))),
    h('div',{className:'mwrow'},h('input',{type:'search',className:'mwfield mwfill',value:query,maxLength:100,
      'aria-label':t('搜索音源、预设或歌手','Search sources, presets or singers'),placeholder:t('乐器、歌手、声线或 bank:program','Instrument, singer, tone or bank:program'),onChange:e=>{setQuery(e.target.value);reset()}}),
      (!group||group==='instrument')&&h(MusicSourceCategory,{rows,t,className:'mwfield',value:category,onChange:v=>{setCategory(v);reset()}})),
    !current?h('div',{role:'status'},t('读取本机音源…','Reading local sounds…')):
      h(React.Fragment,null,
        data.error&&h('div',{role:'alert',className:'mwerr'},t('音源读取失败，请刷新。','Could not read sounds. Refresh to retry. '),data.error),
        catalog?.partial&&hint(t('音源目录未扫描完，请在首页核对扫描范围。','Partial catalog. Check scan folders on the home page.')),
        h('span',{className:'mwsub',role:'status'},results.length?t(`可选 ${results.length} 项 · 仅列出启用的本机音色及外部轨道`,`${results.length} choices · Enabled sounds and external tracks`):t('没有匹配项，请换分类或清空搜索。','No matches. Change the category or clear the search.')),
        results.length>0&&h(React.Fragment,null,
          h('select',{className:'mwfield',size:7,value:row?.id||'',key:group+'/'+category,'aria-label':t('选择音色或轨道','Choose a sound or track'),
            style:{width:'100%',padding:3,overflow:'auto',height:'clamp(110px,24vh,201px)'},onChange:e=>{choose(e.target.value);setKind('');setError('')}},
            !row&&h('option',{value:'',disabled:true},t('选择要换用的音色','Select a replacement')),
            ...results.map(r=>h('option',{key:r.id,value:r.id,title:r.title,style:{padding:'5px 7px'}},(r.source?.favorite?'★ ':'')+r.title))),
          row&&h('div',null,h('strong',null,row.title),h('div',null,hint(note))),
          row&&h('div',{className:'mwrow'},h('label',{className:'mwrow'},hint(t('轨型','Type')),
            h('select',{className:'mwfield',value:kindValue,disabled:row.kinds.length===1,onChange:e=>setKind(e.target.value)},...row.kinds.map(k=>option([k,names[k]])))),
            target?hint(t('保留轨名、音符、调声与混音。','Keeps the track name, notes, tuning and mix.')):h('label',{className:'mwrow mwfill'},hint(t('名称','Name')),h('input',{className:'mwfield mwfill',type:'text',value:name,maxLength:100,placeholder:row.name,
              onChange:e=>setName(e.target.value),onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();submit()}}}))),
          incompatiblePitch&&h('div',{className:'mwerr',role:'status'},t('此轨已有弯音或尾音，应用时会核对兼容性，不会删除原曲线。','Existing bends or tails will be checked on apply. Original curves are kept.')),
          checking&&hint(t('核对目标声库的手调音素…','Checking manual phonemes…')),
          checkPhones&&!checking&&!dictionary?.symbols&&hint(t('未能读取目标声库字典，手调音素兼容性尚未核实。','Could not verify manual phonemes against the new dictionary.')),
          warnings.length>0&&h('div',{className:'mwerr',role:'alert'},h('strong',null,t('歌手参数兼容性 · 保留原参数','Singer compatibility · original settings kept')),
            ...warnings.map(text=>h('div',{key:text},text))),
          needsUnlink&&hint(t('确认更换后，本轨将同时解绑原 WAV。原文件和历史版本保留。','Replacing this singer also unlinks the WAV. The file and version history are kept.')),
          error&&h('div',{role:'alert',className:'mwerr'},error),
          h('button',{className:'mwbt active',type:'button',disabled:blocked,onClick:submit},saving?'…':needsUnlink?t('更换歌手并解绑 WAV','Replace singer and unlink WAV'):target?t('应用更改','Apply changes'):t('添加轨道','Add track')))))
}
