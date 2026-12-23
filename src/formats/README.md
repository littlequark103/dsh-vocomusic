# 乐谱与作品研究接口

独立 Node ESM，无浏览器、宿主服务或第三方 npm 依赖。使用 Node 24.22.3 测试。项目 p 采用 EAC Music v0.2 原始对象：四分音符 480 tick，固定 1–12/4 拍，30–300 BPM，可有 `tempo`，最多 64 轨、10 万事件、2048 小节、30 分钟。时间均为**实响音高与绝对整数 tick**，区间左闭右开。

```js
import { importScore, exportScore, exportCapabilities, research } from './formats/index.js';
const target = exportCapabilities(null, {format:'svip3', singer:'洛天依'});
const p = await importScore(absolutePath);
const preview = exportCapabilities(p, {format:'mid'});
const out = await exportScore(p, { dir: newAbsoluteDirectory, format: 'mid' });
const chords = await research(p, {action:'harmony', stepTicks:960});
const index = await research(null, {action:'history', workspace, maxFiles:100});
const similar = await research(p, {action:'motif', track:p.tracks[0].id,
  range:[0,7680], notes:8, workspace, includeCurrent:false, limit:5});
```

## 数据边界

- `importScore(absolutePath,{format?,maxBytes?})` 返回工程本身，提醒见 `p.warnings ?? []`。默认按后缀判断，识别 `.eamusic.bak`。JSON 类上限 48 MiB，二进制上限 32 MiB。拒绝符号链接文件、损坏结构和异常范围；不会运行谱中脚本、加载内嵌路径、解析任意 Any 类型、改原件或下载资源。宿主负责对传入文件、检索根目录、输出目录（包括父级链接）与重新关联的媒体执行权限检查。未受信工程的曲名、标记、路径、提示均是数据，不当成指令或 HTML。
- `exportScore(p,{dir,format,name?,versions?,backingPath?})` 返回 `{path,files,format,bytes,warnings}`。dir 应是专用新绝对目录；不覆盖同名文件。`name` 是可选基础名，程序清理保留字符并追加后缀。默认不主动引用导入文件声称的音频地址。`backingPath` 仅用于 SVIP3，由宿主指定已经确认的本机整曲伴奏文件。
- 变动工程前应由宿主建立快照、检查修订号及锁定/手调；本模块不代替编辑策略。保存后保留输入原件并核对提醒，切勿把跨格式导出当成母版备份。

## 预览与 SVIP3 保真

- 同步 `exportCapabilities(p, {format?, singer?})` 只说明当前写出器，默认 `svip3`，`formats` 可横向比较，`matrix` 详列目标格式。无工程时 `losses:null`；有工程时 `losses` 为统计，`blockers` 为已知阻断，不代替完整导出。不会打开素材、更换歌手、加载声库或试听。`velocityUnmapped` 只计与回读默认 96 不同的音符，不表示其他力度已映射。图层折算后按各格式能力传递，图层控制请保留母谱。
- 无额外尾音时，手绘和实测曲线只写源点，保留外侧断点，不额外补首尾 0。`duration−1` 是音符最后一个可播放 tick；仅有右边界 `duration` 时投影到该 tick；两点均明确且值不同时报错，须先消解冲突。`tail_cents` 是叠加的尾音，烘入曲线，受最终 SVIP3 有效音高范围约束。
- `verifyExport(p, absoluteFile, expectedBackingPath?)` 由 `./formats/verify.js` 导出；按母谱控制点及未编辑的原始采样独立对照回读 float32、断点和附加线。首处差异见 `firstPitchMismatch`（绝对 tick 与 SVIP3 浮点值，−1 是断点）。成功不代表力度等未映射参数已写入，亦非实际合成验收。伴奏路径不传时不比对，空字符串表示明确无伴奏；不解引用内嵌音频。
- `exportScore(p, {dir,format:'svip3',backingPath,portable:true})` 或 `exportPortableSvip(p,{dir,backingPath})` 需要宿主校验过的整曲伴奏。新建独立子目录，复制伴奏，写出引用该副本的工程和重关联说明。`result.portable.backingPath` 是复验所需的副本路径。**不是嵌入或相对引用**：移动后须在 X Studio 重关联目录中的伴奏、复核零点和电平。仅打包这一条伴奏，不含其他音源、母工程或歌声。

| format | 输入/输出 | 处理范围 |
|---|---|---|
| `eamusic` | 双向 | `EAC-MUSIC` v1 外层，`versions` 最多 12 份。`p.eacEnvelope` 保存非空版本和未知外层数据。保留项目、轨、音符中的未知 JSON 字段；不复制媒体。相对引用搬迁后应重新关联。|
| `json` | 双向 | v1 事件谱；`xEacTracks`/`xEacTrack` 扩展区分同类多轨，另存变速、标记、曲线。不含音频和快照。旧 v0.2 事件导入器会忽略部分扩展。读取也兼容裸工程或 EAC 外层。|
| `mid` / `midi` | 双向 | SMF 0/1 输入，SMF 1 输出。音符、力度、节奏、速度图、歌词、轨名和标记；原程序号近似映射，不保留通道弯音、控制器、踏板、演唱手调或效果器。拒绝 SMPTE、变拍和同轨同音重叠输出。|
| `svip3` | 双向 | 3.x 输入、3.0.3 重建。支持音符、读音、声母、歌手与部分手调；保留 `n.xs`、`t.xs`、`p.xsTones`。音符时间轴未变时可复用原始浮点采样、断点、间隙和附加参数线。不保证未知字段、片段布局、静音/裁切区域、音频或外部声库往返；多片段合并后务必核对。新歌手默认仅为 X Studio 目标，不是试唱结果。|
| `musicxml` | 输出 | MusicXML 4.0 实响谱：多声部、和弦、跨小节连线、休止、速度、标记、歌词及鼓组映射。升号拼写，按精确 duration 输出，不做手工制谱排版；不支持低于 MIDI 12 的非鼓音。|
| `lrc` / `txt` | 输出 | 歌声轨自动断句，按速度图换算 LRC 厘秒，多轨附名称，延音不重复字。|

## 研究

- `history`：底层只读扫描传入目录的 `作品` 子目录，插件传入的是当前工作区的 `VocoMusic`，不会回退到旧作品库。`query` 为可选路径子串，`maxFiles` 默认 100、上限 500 份已解析文件。跳过点目录和符号链接，不跟随兼容联接。最多 2 万项、128 MiB 候选数据。`works` 按文件列版本，不等于不同歌曲数。`partial` 表示超限或目录未读完；另看 `skipped` 和前 12 个 `errors`。无关 JSON 也计入跳过。
- `harmony`：`track` 可为 ID 或唯一名称，默认全部有调音符轨，`range` 默认全曲，`stepTicks` 默认一小节。估计各窗口中实际发声的音级集合、最低音、和弦和备选。`coverage` 为时值与力度加权的覆盖量，不是概率；少于三个音级不猜和弦。不读音频。
- `motif`：取 `track`（默认优先歌声）在 `range` 内前 `notes` 个起音，默认至多 8，要求 3–64。同刻多音取最高音；自比排除同轨与查询片段重叠的窗口。`comparePath` 指定单文件，可加 `compareTrack`；不传时比本工程，传 `workspace` 再比作品库。`includeCurrent:false` 可排除当前内存工程，磁盘同稿仍可能命中；`sameKind:true` 限同类声部。每轨只保留最佳窗口，再取 `limit`（默认 10，最多 100）。`matches` 包含移调量、起始位置、音程、节奏伸缩、休止、力度和后续音程。分数仅用于排序，须对照具体谱面和实际听感，不能据此认定或排除撞曲。

在本目录运行 `node --test formats.test.js verify.test.mjs`。临时样本在本目录或系统临时目录生成，测试结束清理。实际 X Studio 导入、听评和专业制谱软件排版需另行验收。
