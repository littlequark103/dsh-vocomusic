// Metadata stays client-side. Links are fixed documentation pages, never taken
// from a scan result. Paths and raw errors only appear inside expanded details.
const musicEnvStyle=`
.emh .vm-env-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.emh .vm-env-stats button{display:flex;align-items:flex-start;flex-direction:column;gap:0;padding:11px 14px;text-align:left}
.emh .vm-env-stats b{font-size:21px;line-height:1.3;font-weight:630}.emh .vm-env-stats button span{font-size:12px}
.emh .vm-env-list{border:1px solid var(--line);border-radius:13px;overflow:hidden}.emh .vm-env-list details+details{border-top:1px solid var(--line)}
.emh .vm-env-list summary{display:grid;grid-template-columns:minmax(160px,35%) minmax(100px,1fr) auto 12px;align-items:center;gap:12px;padding:12px 15px;list-style:none}
.emh .vm-env-list summary::-webkit-details-marker{display:none}.emh .vm-env-list summary:after{content:'›';font-size:20px;line-height:1;color:var(--dim);text-align:center}
.emh .vm-env-list details[open]>summary:after{transform:rotate(90deg)}.emh .vm-env-list summary:hover,.emh .vm-env-list details[open]>summary{background:var(--surface)}
.emh .vm-env-detail{display:grid;gap:8px;padding:10px 16px 15px;font-size:13px}.emh .vm-env-detail a{color:var(--strong);width:fit-content;text-decoration:underline;text-underline-offset:3px}
.emh .vm-env-detail .emh-path{color:var(--fg);padding:6px 8px;border-radius:6px;background:var(--surface)}.emh .vm-env-list .emh-pill{white-space:nowrap}
.emh .vm-env-list .emh-pill[data-issue=true]{color:var(--bad)}.emh .vm-env-list summary:focus-visible{outline-offset:-3px}
@container musicHome (max-width:620px){.emh .vm-env-list summary{grid-template-columns:minmax(0,1fr) auto 10px;gap:4px 6px;padding:10px}.emh .vm-env-list summary>.emh-small{grid-column:1/-1;grid-row:2}.emh .vm-env-stats button{padding:8px}.emh .vm-env-stats{gap:5px}}
`
export function musicEnvClass(status){
  return ['ok','found','verified'].includes(status)?'ready':['disabled','manual','empty'].includes(status)?'other':'issue'
}
function MusicEnvironment({report,t,active,busy,dirty,check,settings,update,openResources,openSounds,openSamples}){
  const [filter,setFilter]=React.useState('all')
  const row=(...children)=>h('div',{className:'emh-row'},...children),between=(...children)=>h('div',{className:'emh-between'},...children)
  const small=(...children)=>h('div',{className:'emh-small'},...children)
  const button=(text,onClick,primary=false,disabled=false)=>h('button',{type:'button',className:primary?'emh-primary':'',disabled:!!busy||disabled,onClick},text)
  const title=between(h('h2',null,t('环境与依赖','Environment & dependencies')),row(
    button(t('重新检测','Refresh checks'),()=>check(false)),button(t('运行自检','Run diagnostics'),()=>check(true),true)))
  if(!report)return h('div',{className:'emh-stack'},title,small(busy?t('正在检查本机环境…','Inspecting this computer…'):t('暂无结果，请点击「重新检测」。','No results. Refresh to try again.')))
  const rows=report.rows,byId=Object.fromEntries(rows.map(r=>[r.id,r]))
  const labels={ok:t('就绪','Ready'),found:t('已检测','Detected'),verified:t('校验通过','Checked'),missing:t('缺失','Missing'),invalid:t('配置异常','Invalid'),mismatch:t('校验不符','Mismatch'),partial:t('有提示','Partial'),empty:t('未找到采样','No banks'),failed:t('检查失败','Failed'),blocked:t('缺少前置项','Blocked'),unset:t('未配置','Not set'),manual:t('手动确认','Manual'),disabled:t('已禁用','Disabled')}
  labels.unavailable=t('暂无可用','None usable')
  labels.empty=t('可选 · 未找到采样','Optional · no samples')
  const sdkResult=!report.sdkTest?t('SDK 未执行','SDK not tested'):byId.sdk.status==='verified'?t('SDK 通过','SDK passed'):t('SDK 失败','SDK failed')
  const audioResult=byId.ffmpeg.status==='verified'?t('FFmpeg 通过','FFmpeg passed'):t('FFmpeg 未通过','FFmpeg not verified')
  const groups=[
    [t('基础功能','Core features'),[
      ['runtime','Node.js',t('插件宿主 · 由 DSH 提供','Host runtime · supplied by DSH'),t('无需单独安装 Node.js。界面编辑及基础乐谱交换不依赖外部音源。','No separate Node.js installation is required for editing and score exchange.')],
      ['sdk',t('Python · 写谱 SDK','Python · score SDK'),t('AI 脚本写谱与提交','Scripted composition and submission'),t('Windows x64 使用随包解释器。启用音乐会话后运行自检，在只读沙箱中解析一个音符，不写入工程。','Uses the bundled interpreter on Windows x64. Enable music in a session to test a one-note score in the read-only sandbox. No project is saved.'),'https://www.python.org/downloads/', 'PSF'],
      ['ffmpeg','FFmpeg',t('音频导出、分析、试奏','Audio export, analysis, audition'),t('内置 FFmpeg 8.1.4 和 LAME 3.100，含对应源码、许可。用静音自检滤镜，不读取录音。可改用系统 PATH 版本，详见说明。','Bundled FFmpeg 8.1.4 and LAME 3.100 include sources and licenses. Tests use generated silence. See the guide to use system FFmpeg.'),'https://ffmpeg.org/download.html',t('内置版 LGPL-2.1+','Bundled: LGPL-2.1+')],
      ['desktop',t('文件资源管理器','File manager'),t('本机打开目录与定位导出','Open folders and reveal exports'),t('仅桌面宿主可用。不可用时可按目录手动查找文件。','Requires a desktop host. Otherwise open folders manually.')],
      ['installation',t('DSH 资源登记','DSH resources'),t('当前配置档共享','Shared in this profile'),t('在「资源管理」维护路径。旧配置仅兼容读取，无需另建配置文件。未登记外部资源也能编辑乐谱。','Manage paths in Resources. Legacy settings are read-only; no configuration file is required to edit scores.')]
    ]],
    [t('采样与渲染','Samples & rendering'),[
      ['library',t('采样库','Sample library'),t('可用 / 发现：','Usable / found: ')+`SF2 ${byId.library.sf2}/${byId.library.sf2Total} · SFZ ${byId.library.sfz}/${byId.library.sfzTotal}`,t('按库或映射计数，不是预设数。没有可用项时，请核对渲染器和禁用状态，或在音源库添加完整采样目录。','Counts banks or maps, not presets. Check engines, disabled entries and sample folders in Sounds.')],
      ['fluid','FluidSynth','SF2 · '+t('离线渲染','Offline rendering'),t('默认随包。可在高级路径指定兼容的 bin 目录。检查程序与库文件，不加载采样。','Bundled by default. Override with a matching bin folder. Checks engine files without loading samples.'),'https://www.fluidsynth.org/download/','LGPL · DLLs'],
      ['sfizz','sfizz 1.2.3',t('内置 SFZ 引擎 · Windows x64','Bundled SFZ engine · Windows x64'),t('默认引擎不需要 Python 或外部播放器。检查随包 DLL 与原生宿主的指纹，不加载采样。若缺失或不匹配，请恢复同一版本的完整插件包，再到音源库试奏。','The default engine needs neither Python nor an external player. Checks the bundled DLL and native host without loading samples. Restore the complete matching package if needed, then audition in Sounds.'),'https://sfztools.github.io/sfizz/',t('核心库 BSD-2-Clause · 其他组件见随包声明','Core: BSD-2-Clause · see package notices for dependencies')],
      ...(report.engine==='legacy'?[['sampler',t('旧版采样 Python','Legacy sampler Python'),t('当前选用的 SFZ 兼容引擎','Selected legacy SFZ engine'),t('仅在选用旧版引擎时检查。切回内置 sfizz 后无需此解释器。','Only checked when using the legacy engine. Bundled sfizz does not require this interpreter.')]]:[])
    ]],
    [t('本地歌声与外部回录','Singing & external takes'),[
      ['a2',t('A2 歌声引擎','A2 vocals'),t('本地合成与音素分析 · CPU','Local synthesis & phonemes · CPU'),t('默认使用随包运行时、绮萱和声码器。可在「资源管理」登记其他歌手。运行自检会导入推理依赖，不会试唱。','The runtime, Qixuan and vocoder are bundled. Register additional singers in Resources. Diagnostics check imports, not synthesis.')],
      ['vocoder','OpenVPI · PC-NSF-HiFiGAN',t('共享声码器','Shared vocoder'),t('由 A2 配置指定。需要与声库匹配的模型权重，缺少时无法合成。','A2 specifies this model. Its weights must match the voicebank.'),'https://openvpi.github.io/vocoders/','CC BY-NC-SA 4.0'],
      ['qixuan-2.7.0',t('绮萱','Qixuan'),'DiffSinger · 2.7.0',t('检查声库配置与使用须知。需配套声码器。分发时请遵守完整免费分发等条款。','Checks bank configuration and terms. Requires the matching vocoder. Follow full, free redistribution conditions.'),'https://github.com/yqzhishen/qixuan-diffsinger/releases'],
      ['xstudio',t('洛天依 · X Studio','Luo Tianyi · X Studio'),t('可选外部合成 · 不自动探测','Optional external synthesis · not scanned'),t('请自行确认安装与授权。导出 SVIP3，在 X Studio 合成并从零点导出干声 WAV，再回到对应歌声轨关联。','Verify installation and rights separately. Export SVIP3, synthesize in X Studio and bind a dry WAV from time zero.')]
    ]],
    [t('翻唱','Cover songs'),[
      ['separation',t('人声与伴奏分离','Vocal separation'),t('ViperX 1297 · CPU / 可选 CUDA 加速','ViperX 1297 · CPU / optional CUDA'),t('翻唱使用 BS-RoFormer 两轨分离，不需要六轨扩展。自检使用短合成信号。已有干声和伴奏无需分离模型。','BS-RoFormer separates vocals from backing without the six-stem extension. Diagnostics use synthetic input. Existing stems need no separation model.')],
      ['melody',t('旋律提取与歌词对齐','Melody & lyric alignment'),t('基频、节拍、调性与逐字配唱','Pitch, beats, key and syllable timing'),t('从录音估计旋律，按提供的文本或时间歌词配字，不自动识别歌词。自检验证随包分析模块能否加载。','Estimates melody and aligns supplied plain or timed lyrics. No speech recognition. Diagnostics check that the bundled analysis modules load.')],
      ['visual',t('音乐可视化','Music visualization'),t('音高曲线、频谱与歌谱对照','Pitch curves, spectrograms and score overlays'),t('在翻唱面板按时间段生成分析图，核对原唱和目标歌谱。自检只验证绘图模块能否加载，不读取作品。','Create charts for a time range in the cover panel. Diagnostics check module loading without reading any recordings.')]
    ]]
  ]
  const counts=groups.flatMap(([,entries])=>entries).reduce((r,[id])=>{if(byId[id])r[musicEnvClass(byId[id].status)]++;return r},{ready:0,issue:0,other:0})
  const stat=(id,name)=>h('button',{type:'button',key:id,'aria-pressed':filter===id,onClick:()=>setFilter(filter===id?'all':id)},h('b',null,counts[id]),h('span',null,name))
  function entry([id,name,use,help,url,license]){
    const x=byId[id],issue=musicEnvClass(x.status)==='issue'
    return h('details',{key:id},h('summary',null,h('strong',null,name),h('span',{className:'emh-small'},use),
      h('span',{className:'emh-pill'+(musicEnvClass(x.status)==='ready'?' emh-ok':''),'data-issue':issue},h('span',{className:'emh-dot'}),labels[x.status])),
      h('div',{className:'vm-env-detail'},x.version&&h('strong',null,x.version),musicModelSource(x.source,t)&&small(t('来源：','Source: '),musicModelSource(x.source,t)),help,
        id==='library'&&x.status==='empty'&&row(small(t('解压第二包 VocoMusic-Sounds，然后在「共享音源」登记根目录。','Extract VocoMusic-Sounds and select its root under Shared sounds.')),button(t('去资源管理','Open Resources'),openResources,false,!!dirty)),
        x.invalid?.length>0&&small(t('无效字段：','Invalid keys: '),x.invalid.join(', ')),
        ...x.paths.map(path=>h('div',{key:path,className:'emh-path'},x.absent?.includes(path)?t('缺失 · ','Missing · '):'',path)),
        x.error&&h('div',{className:'emh-fault'},x.error),x.status==='disabled'&&small(t('已在音源库禁用，重新启用后保存并扫描。','Enable in Sounds and save to rescan.')),
        license&&small(t('许可参考：','License note: '),license),url&&h('a',{href:url,target:'_blank',rel:'noopener noreferrer'},t('官方页面 ↗','Official page ↗'))))
  }
  return h('div',{className:'emh-stack'},h('style',null,musicEnvStyle),title,h(MusicVoiceTerms,{t}),
    small(new Date(report.time).toLocaleTimeString(),' · ',report.deep?`${audioResult} · ${sdkResult}`:t('静态检测','Static checks'),t(' · 文件存在或指纹匹配，不代表实际发声或已获授权。',' · File checks do not confirm playback or licensing.')),
    report.changed&&h('div',{role:'status',className:'emh-fault'},t('高级路径已变更，请重启 DSH 后复检。','Advanced paths changed. Restart DSH and check again.')),
    h('div',{className:'vm-env-stats'},stat('ready',t('已检测 / 通过','Detected / checked')),stat('issue',t('待处理','Needs attention')),stat('other',t('可选 / 禁用 / 手动','Optional / disabled / manual'))),
    between(small(t('自检会验证 FFmpeg 滤镜、翻唱模块和已适配的分离模型。','Diagnostics check FFmpeg filters, cover modules and supported separation models. '),active?t('同时测试 SDK，不创建工程。','The SDK is also tested without saving.'):t('启用音乐会话后可同时测试写谱 SDK。','Enable a music session to also test the SDK.')),filter!=='all'&&button(t('显示全部','Show all'),()=>setFilter('all'))),
    h('section',{className:'emh-block emh-stack'},between(h('h3',null,t('采样与路径管理','Samples & paths')),row(openSamples,button(t('管理音源','Manage sounds'),openSounds),button(t('资源管理','Resources'),openResources,false,!!dirty))),
      row(h('label',null,t('SFZ 渲染器 ','SFZ engine '),h('select',{value:settings.sfzEngine==='legacy'?'legacy':'sfizz',onChange:e=>update({sfzEngine:e.target.value})},h('option',{value:'sfizz'},t('内置 sfizz 1.2.3','Bundled sfizz 1.2.3')),h('option',{value:'legacy'},t('旧版兼容引擎 · Python','Legacy engine · Python')))),small(t('生效中：','Active: '),report.engine,dirty?t(' · 保存设置后更新检测',' · Save settings to refresh'):'')),
      small(t('知识库、采样和歌手可在「资源管理」登记，保存后刷新。高级引擎路径变更需重启 DSH。','Use Resources for guides, samples and singers. Restart DSH after changing advanced engine paths.')),
      report.samplePath&&h('div',{className:'emh-path'},t('工作区采样：','Workspace samples: '),report.samplePath)),
    ...groups.map(([title,list])=>{
      const visible=list.filter(([id])=>byId[id]&&(filter==='all'||musicEnvClass(byId[id].status)===filter))
      return visible.length?h('section',{key:title,className:'emh-stack'},h('h3',null,title),h('div',{className:'vm-env-list'},...visible.map(entry))):null
    }),filter!=='all'&&!counts[filter]&&small(t('此筛选下没有项目。','Nothing matches this filter.')))
}
