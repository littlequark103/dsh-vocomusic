// The profile owns paths; a workspace owns its files. Only explicit actions write.
const musicResourceEngines=['a2','fluid','python','tools','workspace']
export function musicResourceArgs(action,report,value,t){
  function path(input){
    const s=input.trim().replace(/^"(.*)"$/,'$1')
    if(s&&(!/^(?:[a-z]:[\\/]|\/)[^\\/]/i.test(s)||/[\x00-\x1f"]/.test(s)))
      throw Error(t('请填写本机绝对路径，不能使用磁盘根目录：','Enter a local absolute path, not a drive root: ')+s)
    return s
  }
  const revision=report?.revision
  switch(action){
    case 'resources':case 'initialize':case 'repair':case 'repairShared':return {}
    case 'resourcesOpen':
      if(['shared','samples','common','extension','workspaceKnowledge','pack','models'].includes(value))return {target:value}
      break
    case 'saveResources':{
      const paths={}
      for(const name of ['common','pack','models',...musicResourceEngines])paths[name]=path(value[name]||'')
      for(const name of ['extensions','samples'])paths[name]=[...new Set((value[name]||[]).map(path).filter(Boolean))]
      return {revision,paths}
    }
    case 'addBank':{
      const folder=path(value)
      if(folder)return {revision,path:folder}
      break
    }
    case 'removeBank':if(report.banks.some(bank=>bank.id===value))return {revision,id:value};break
    case 'voiceWish':if(value.trim())return {query:value.trim()};break
  }
  throw Error(t('请检查资源操作和输入。','Check the resource action and input.'))
}
function musicResourceLabel(action,t){
  return ({resources:t('读取资源','Reading resources'),initialize:t('初始化工作区','Initializing workspace'),repair:t('修复工作区','Repairing workspace'),repairShared:t('补齐共享目录','Restoring shared folders'),
    saveResources:t('保存资源路径','Saving resource paths'),resourcesOpen:t('打开目录','Opening folder'),addBank:t('核对声库','Checking voicebank'),
    removeBank:t('解除登记','Unregistering'),voiceWish:t('保存声库愿望','Saving request')})[action]
}
export function musicResourceResult(action,before,result,t){
  if(action==='repairShared')return result.sharedIssues.length?t('请检查共享路径，不会覆盖已有文件。','Check shared paths. Existing files were preserved.'):t('已补齐默认目录和缺失的通用文档，不含音源包和声库。','Default folders and missing guides restored. Sound packs and models are separate.')
  if(action==='initialize'||action==='repair')return result.work.ready?t('工作区已就绪。','Workspace ready.'):t('请查看仍待处理的工作区项目。','Review outstanding workspace items.')
  if(action==='addBank')return t('已返回声库检查结果，请核对下方状态。登记不代表可合成。','See the voicebank status below. Registration does not guarantee synthesis.')
  if(action==='removeBank')return t('已解除登记，原声库文件未删除。','Unregistered. The original files were not deleted.')
  if(action==='voiceWish')return t('愿望已记录在本机，未下载或安装模型。','Saved locally. No model was downloaded or installed.')
  return musicResourceEngines.some(k=>before.paths[k]!==result.paths[k])?
    t('资源路径已保存。请重启 DSH 以应用高级路径。','Paths saved. Restart DSH to apply advanced paths.'):
    t('资源路径已保存。知识库、采样和歌手无需重启。','Paths saved. Guides, samples and singers need no restart.')
}
function musicModelSource(source,t){
  return source==='bundled'?t('随包','Bundled'):source==='registered'?t('单独登记','Registered'):source==='external'?t('外部','External'):''
}
function MusicVoiceTerms({t}){
  const link=(title,href)=>h('a',{href,target:'_blank',rel:'noopener noreferrer',style:{color:'var(--strong)',textDecoration:'underline',textUnderlineOffset:3}},title+' ↗')
  return h('section',{className:'emh-bound emh-map'},
    h('div',{className:'emh-between'},h('strong',null,t('绮萱 2.7.0 免费提供，使用前请阅读使用须知。','Qixuan 2.7.0 is free. Read the terms before use.')),
      link(t('获取免费原版','Original free release'),'https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0')),
    h('div',{className:'emh-path',style:{userSelect:'text'}},t('插件目录内：','In the plugin folder: '),'models/voices/qixuan-2.7.0/Terms_of_Use.zh-CN.pdf'),
    h('div',{className:'emh-row'},link(t('OpenVPI 声码器','OpenVPI vocoder'),'https://openvpi.github.io/vocoders/'),t('CC BY-NC-SA 4.0 · 非商业组件','CC BY-NC-SA 4.0 · non-commercial component')))
}
function MusicResources({report,t,busy,stale,draft,edit,act,openSounds,openEnvironment,includeDefaults}){
  const [mode,setMode]=React.useState('local'),[bank,setBank]=React.useState(''),[wish,setWish]=React.useState('')
  const [removing,setRemoving]=React.useState(null)
  const div=(className,...children)=>h('div',{className},...children)
  const small=(...children)=>div('emh-small',...children),row=(...children)=>div('emh-row',...children)
  const between=(...children)=>div('emh-between',...children),stack=(...children)=>div('emh-stack',...children)
  const group=(title,...children)=>h('section',{className:'emh-block emh-stack'},h('h3',null,title),...children)
  const blocked=!!busy||!!stale||!!draft
  const button=(text,onClick,options={})=>h('button',{type:'button',onClick,disabled:blocked,...options},text)
  const primary={className:'emh-primary'}
  const head=between(h('h2',null,t('资源管理','Resources')),button(draft?t('刷新并保留路径草稿','Refresh and keep path edits'):t('刷新资源','Refresh resources'),()=>act('resources'),{disabled:!!busy||!!stale}))
  if(!report)return stack(head,small(busy?t('读取中…','Loading…'):t('暂无结果，请刷新资源。','No data. Refresh to retry.')))
  const {work,defaults={},banks=[],wishes=[]}=report,paths=draft||report.paths
  const change=(key,value)=>edit({...paths,[key]:value})
  const pathText=s=>div('emh-path',s)
  const input=(name,value,onChange,placeholder)=>h('input',{className:'emh-fill','aria-label':name,value,placeholder,spellCheck:false,autoComplete:'off',onChange:e=>onChange(e.target.value)})
  const pathField=(key,name)=>h('label',{className:'emh-map',key},small(name),
    input(name,paths[key]||'',s=>change(key,s),defaults[key]||t('可选 · 本机绝对路径','Optional · absolute path')),
    defaults[key]&&pathText(t('默认：','Default: ')+defaults[key]))
  const multi=(key,name)=>{
    const list=paths[key]||[]
    return h('label',{className:'emh-map'},small(name),h('textarea',{'aria-label':name,rows:Math.max(2,Math.min(5,list.length)),style:{minHeight:60},spellCheck:false,
      placeholder:t('每行一个本机目录','One local folder per line'),value:list.join('\n'),onChange:e=>change(key,e.target.value.split(/\r?\n/))}))
  }
  const open=(target,label,enabled=true)=>button(label,()=>act('resourcesOpen',target),{disabled:blocked||!enabled})
  const status=(text,ready)=>h('span',{className:'emh-pill'+(ready?' emh-ok':'')},h('span',{className:'emh-dot'}),text)
  const warnings=(items,title)=>items?.length>0&&h('div',null,small(title),...items.map((x,i)=>h('div',{key:i,className:'emh-path'},String(x?.message||x?.path||x))))
  const knowledge=work.root+(work.root.includes('\\')?'\\':'/')+'知识库'
  const known={supported:t('格式支持','Supported format'),registered:t('已登记','Registered'),missing:t('缺失','Missing'),pending:t('待适配','Pending support')}
  const voices=Array.isArray(report.voiceResources)?report.voiceResources:[]
  function voiceRow(x){
    const ready=x.absent?.length===0&&!!x.vocoderFound
    return h('details',{className:'emh-entry',key:x.id},h('summary',null,h('strong',null,x.name||x.id),' · ',musicModelSource(x.source,t),' · ',
      status(ready?t('文件已核验','Files checked'):t('请检查文件','Check files'),ready)),
      pathText(x.bank),small(t('声码器 · ','Vocoder · '),musicModelSource(x.vocoderSource,t)),pathText(x.vocoder),
      warnings(x.absent,t('声库文件缺失或不符','Missing or invalid voice files')),
      !x.vocoderFound&&small(t('未找到匹配的声码器。','No matching vocoder.')),
      ...[x.error,x.vocoderError].filter(Boolean).map((e,i)=>h('div',{className:'emh-fault',key:i},String(e))))
  }
  const voice=row(...[['local',t('已有本地声库','I have a local bank')],['wish',t('我想添加歌手','Request a singer')]].map(([id,name])=>button(name,()=>setMode(id),{key:id,'aria-pressed':mode===id,disabled:!!busy})))
  function bankRow(b){
    const confirm=removing===b.id
    return h('article',{key:b.id,className:'emh-entry'},between(div('emh-fill',row(h('strong',null,b.name||b.id),status(known[b.status]||b.status,b.status==='supported')),
      b.detail&&small(b.detail),b.path&&pathText(b.path)),
      confirm?row(button(t('取消','Cancel'),()=>setRemoving(null)),button(t('确认解除登记','Confirm unregister'),()=>act('removeBank',b.id,()=>setRemoving(null)))):
      button(t('解除登记','Unregister'),()=>setRemoving(b.id),{'aria-label':t('解除登记 ','Unregister ')+(b.name||b.id)})),
      confirm&&small(t('只从当前配置档移除，不删除声库文件。使用该声库的工程可能无法合成。','Files are kept. Projects using this bank may no longer synthesize.')))
  }
  return stack(head,h(MusicVoiceTerms,{t}),
    h('section',{className:'emh-bound emh-stack'},between(row(h('h3',null,t('当前工作区','Current workspace')),status(work.ready?t('已就绪','Ready'):t('待处理','Needs attention'),work.ready)),
      row(!work.ready&&button(t('初始化工作区','Initialize workspace'),()=>act('initialize'),primary),button(t('修复工作区','Repair workspace'),()=>act('repair')))),
      pathText(work.root),small(t('无需启用音乐制作。只在点击后补齐缺失项，不会新建歌曲。','No music session required. Missing items are created only on request. No song is created.')),
      warnings(work.missing,t('缺失项','Missing')),warnings(work.issues,t('请检查','Review')),warnings(work.created,t('本次已创建','Created now'))),
    defaults.root&&group(t('全局资源目录','Shared resource root'),between(pathText(defaults.root),row(open('shared',t('打开共享目录','Open shared root')),button(t('补齐默认目录和通用文档','Restore folders and guides'),()=>act('repairShared')))),
      small(t('配置仍由 DSH 保存。目录中的资源跨工作区共用。留空使用所示默认位置；自定义路径优先，不移动原文件。','DSH keeps the settings. Resources are shared across workspaces. Leave a field blank for its default. Overrides do not move files.')),
      warnings(report.sharedIssues,t('共享目录待处理','Shared folders need attention'))),
    small(t('以下路径由当前 DSH 配置档共享。粘贴可信本机绝对路径；移除登记不删除文件。','The paths below are shared in this DSH profile. Paste trusted absolute local paths. Removing entries does not delete files.'),
      report.legacy&&t(' 当前兼容读取旧配置，不会改写旧文件。',' Legacy settings are read-only.')),
    group(t('创作知识库','Music guides'),div('emh-group',
      div('emh-map',h('strong',null,t('通用知识库','Common')),pathField('common',t('替换目录 · 留空使用共享通用库','Override · blank for shared guides')),row(open('common',t('打开通用库','Open common')))),
      div('emh-map',h('strong',null,t('全局扩展知识库','Profile extensions')),multi('extensions',t('扩展目录 · 每行一个','Extension folders · one per line')),
        defaults.extensions?.length>0&&pathText(t('默认：','Default: ')+[defaults.extensions].flat().join(' · ')),
        row(open('extension',t('打开首个扩展库','Open first extension'),!!(paths.extensions?.length||defaults.extensions?.length)))),
      div('emh-map',h('strong',null,t('工作区知识库','Workspace')),small(work.ready?t('仅当前工作区使用。','Only for this workspace.'):t('请先初始化或修复工作区。','Initialize or repair the workspace first.')),pathText(knowledge),row(open('workspaceKnowledge',t('打开工作区知识库','Open local guides'),work.ready))))),
    group(t('共享音源','Shared sounds'),pathField('pack',t('默认外置音源包根目录 · 解压后的 VocoMusic-Sounds（含「采样」子目录）','External pack root · extracted VocoMusic-Sounds containing 采样')),
      !report.packReady&&small(paths.pack?t('未找到音源包。请核对指定路径，或清空路径恢复默认位置，保存后刷新。','Check the custom pack path or clear it to restore the default, then save and refresh.'):t('可选：解压第二包，将包含采样和记录的 VocoMusic-Sounds 文件夹路径填入上方，保存后刷新。','Optional: extract the second package, select the VocoMusic-Sounds folder with samples and records, save and refresh.')),
      defaults.samples?.length>0&&row(pathText(t('全局个人采样：','Personal samples: ')+defaults.samples[0]),open('samples',t('打开全局采样','Open personal samples'))),
      multi('samples',t('附加采样目录 · 每行一个','Additional sample folders · one per line')),
      includeDefaults===false&&small(t('此工作区已关闭共享音源。到音源库的扫描目录勾选「包含工作区采样、共享音源包及全局目录」并保存。','Shared sounds are off here. Enable shared folders in Sounds and save.')),
      row(open('pack',t('打开音源包','Open pack'),!!report.packReady),button(t('去音源库试奏','Audition sounds'),openSounds))),
    group(t('DiffSinger 声库与声码器','DiffSinger voices & vocoder'),
      voices.length>0&&div('emh-list',...voices.map(voiceRow)),
      small(t('绮萱和匹配的声码器随包提供，不必重复登记。文件核验不等于试唱或授权。外部声库（如贝壳）需自行取得授权，待适配声库不能渲染。','Qixuan and its vocoder are bundled; no registration required. File checks do not confirm synthesis or licensing. External banks such as Beike require permission. Pending banks cannot render.')),
      row(h('a',{href:'https://singularityds.top/',target:'_blank',rel:'noopener noreferrer',style:{color:'var(--strong)'}},t('贝壳 0.6.0 · 可选外部声库 ↗','Beike 0.6.0 · optional external bank ↗'))),
      pathField('models',t('可选外部模型根目录 · 声码器放在 vocoder 子目录','Optional external model root · use the vocoder subfolder for weights')),
      pathText(t('外部声码器相对路径：','External vocoder path: ')+'vocoder/pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx'),
      between(voice,open('models',paths.models||defaults.root?t('打开外部声库目录','Open external voices'):t('打开随包声库目录','Open bundled voices'),!!(paths.models||defaults.models))),
      draft&&small(t('先保存或撤回上方路径更改，再登记歌手或提交愿望。','Save or discard path changes before registering a bank or request.')),
      mode==='local'?div('emh-map',small(t('解压已获授权的声库，复制包含 dsconfig.yaml 的目录路径。登记后按检查结果确认兼容性。','Extract a licensed bank and copy the folder path containing dsconfig.yaml. Review compatibility after registration.')),
        row(input(t('已解压声库目录','Extracted bank folder'),bank,setBank,t('粘贴本机声库目录绝对路径','Paste an absolute voicebank folder path')),
          button(t('一键添加本地声库','Add local voicebank'),()=>act('addBank',bank,()=>setBank('')),{...primary,disabled:blocked||!bank.trim()}))):
        div('emh-map',small(t('可用中文写下歌手名或需求。愿望仅保存在本机，不会自动下载或安装未知模型。','Describe a singer or request in Chinese. Saved locally only; no unknown models are downloaded or installed automatically.')),
          row(input(t('中文声库愿望','Voicebank request'),wish,setWish,t('例如：想添加一位适合民谣的中文男声','For example: 中文民谣男声')),
            button(t('保存本机愿望','Save local request'),()=>act('voiceWish',wish,()=>setWish('')),{...primary,disabled:blocked||!wish.trim()}))),
      banks.length?div('emh-list',...banks.map(bankRow)):small(t('未单独登记外部声库。','No individually registered external banks.')),
      row(button(t('到环境与依赖核验','Check environment'),openEnvironment)),
      wishes.length>0&&h('details',{open:mode==='wish'},h('summary',null,t('本机愿望','Local requests')+' · '+wishes.length),...wishes.map(w=>h('div',{className:'emh-entry',key:w.name},w.name,' · ',known[w.status]||w.status,w.detail&&small(w.detail),
        w.candidate&&row(pathText(w.candidate),button(t('核验并登记这位歌手','Verify and register singer'),()=>act('addBank',w.candidate))))))),
    h('details',{className:'emh-block'},h('summary',null,t('高级路径 · 更改后重启 DSH','Advanced paths · restart DSH after changes')),
      stack(small(t('仅指定可信的引擎与程序。保留为空时使用默认值（如有）。','Only use trusted binaries. Leave blank for defaults where available.')),
        small(t('默认使用随包的 A2 运行时。可单独登记模型，无需更改运行时。','A2 uses the bundled runtime by default. Register models independently.')),
        pathField('a2',t('可选 A2 运行目录覆盖 · 含 runtime/Scripts/python.exe','Optional A2 override · contains runtime/Scripts/python.exe')),
        pathField('fluid',t('FluidSynth 的 bin 目录','FluidSynth bin folder')),pathField('python',t('兼容采样器与 Ample 的 Python 可执行文件','Legacy sampler and Ample Python executable')),
        pathField('tools',t('Ample 适配器根目录','Ample adapter root')),pathField('workspace',t('默认工作区','Default workspace')))),
    small(t('保存后，知识库、采样和歌手无需重启。高级路径请在重启 DSH 后到「环境与依赖」复检。','Guides, samples and singers refresh without restart. Recheck advanced paths in Environment after restarting DSH.')))
}
