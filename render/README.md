# EAC Music 离线渲染模块

Node ESM，零 npm 依赖。Windows x64 默认使用随包 FFmpeg 8.1.4 音频版（LGPL-2.1+）及 LAME 3.100，对应源码、许可和构建脚本见 `render/ffmpeg-win64`。如需替换，可在启动 DSH 前设置 `VOCOMUSIC_SYSTEM_FFMPEG=1`，使用 PATH 中可信的绝对目录下的兼容版本。即使只输出 WAV 也需要 FFmpeg。无需连接远程服务。内置音源是试听合成器，不是商业采样器，也不模拟歌词发音。

```js
import {audition,render,analyze,compare} from './render/index.js';
import {catalog as scan} from './sound/catalog.js';
const catalog=await scan(workspace,settings);
const preview=await audition('pianoteq-b',{catalog,workspace,dir:previewDir,cacheDir,signal});
const result=await render(p, {
  catalog,workspace,dir,cacheDir,signal,onProgress:(ratio,text)=>{},
  range:[0,1920],tracks:['lead','piano'],mode:'mix',vocalMode:'guide',
  stems:true,format:'wav',sampleRate:48000,bitDepth:24
});
const levels=await analyze(result.path,{signal});
const ab=await compare(pathA,pathB,{dir:otherNewDir,signal,offsetA:0,offsetB:0,duration:8,gap:0.5});
```

## v0.4 目录与试奏

- Host 先按配置扫描一次，把同一个 `catalog` 交给试奏和整曲渲染。不得从用户工程接收 catalog、宿主路径或可执行命令。若省略，保持 v0.3 `discover(workspace)` 兼容路径，仅内置合成、固定 D Mix、AGML、ABPL 和 A2。目录授权变动后须传新目录。轨道存 `instrument` ID，不用音色文件名作 ID；未设置时仍为内置。标为禁用或仅发现的音源不会自动替换。禁用的声库不进入 A2 渲染。
- `audition(source,opts)` 只读取 source 的 ID（亦可直接传 ID），用目录的正式条目生成 112 BPM、4/4 两小节试奏。参数包括 `catalog,workspace,dir,cacheDir,signal,format,kind?,preset?`。每次提供专用新目录；返回结构同 `render`。歌声和音频片段不在标准试奏范围。可传 `kind` 指明试奏轨种；缺省按目录类型选短乐句。鼓组使用打击乐型，按实际映射调整试奏键位；SF2 读取预设真实可用键列表，能区分 MuldjordKit 非 GM 键位、JingPerc 锣鼓及复古鼓组。**试奏通过只说明该短句非静音，不证明全部音域、奏法或授权。** 用户作品按原谱渲染，不会自动移调或将空键改到别处。
- 音色回执：`tracks[].engine` 保留实际音源 ID，`tracks[].preset` 给出钢琴正式预设名或 SF2 bank/program。`notices` 记录来源、约束及目录提供的 `license`，包括缓存命中时；导出与公开发布时仍要核对授权和署名。
- 缓存键包括工程速度表、乐器 ID、实际预设、外部音色文件的真实路径/大小/修改时间/元数据变更时间；SFZ 还会重查映射和采样指纹。Ample 记录插件二进制的元数据，不逐一遍历第三方内部采样库；在原路径替换内部采样或宿主变化时，请传 `refresh:true`。同一 `dir` 不可重用，`cacheDir` 可以跨任务共用。

## 调用约定与边界

- `p` 是已通过 Host 验证的 v1 工程，不是外层存档；480 TPQ，`tempo` 为 `{tick,bpm}` 升序阶跃。Host 提供受信任的 `workspace`、专用空目录 `dir`、可复用的私有 `cacheDir` 和 `signal`。不要从工程读取执行文件、配置目录、输出或缓存目录。失败和取消均抛错；重试请创建新目录。长任务中进度是阶段比例，不表示软件可预测声库剩余时间。
- `range` 为绝对 tick 半开区间，默认全曲。默认选择未静音且符合独奏状态的轨道；显式非空 `tracks` 是 ID 列表，优先于静音/独奏。`mode` 可为 `mix`（默认）、`instrumental`、`vocal`；音频素材只有在 `role:'vocal'` 时归入人声，不做人声分离。`vocalMode:'off'` 去除人声，`guide`（底层默认）仅出旋律导音，`a2`（编辑试听默认）优先校验和使用 externalVocal 干声，待回录或过期时拒绝，普通歌声轨用选定试唱声库，不自动降级。旧工程 `take` 不隐式加载。
- 分轨包含轨道效果、自动化、声像与轨道增益，不含母线增益。全轨统一预留样本峰值余量（上限 0.88），缩减量 `trimDb` 同步用于母线和分轨。不是压限母带；MP3 等编码后仍应检查真峰。结束点外不保留余响；需要时在工程末尾预留空小节。
- `automation:[[绝对tick,偏移dB],…]` 相对 `gain`，在 tick 网格线性插值，首尾维持端点值。`pan` 为立体声平衡；均衡器为 150/1100/6500 Hz，混响为简化早反射，不与独立版 WebAudio 逐样本等价。合成音色支持 `bend:[[相对tick,音分],…]`，有手绘曲线时优先于 `tail_cents`。
- 片段 `path` 必须指向工作区内的 WAV、MP3、FLAC、M4A 或 OGG；实际路径解析后检查边界，锁定解复用器和本地文件协议。`start` 用 tick，`offset/length/fadeIn/fadeOut` 用秒。`analyze` / `compare` 可选传 `workspace` 限定输入目录；未传时，调用方必须先确认输入文件可读且已获授权。
- `format` 选 `wav`（16/24 位整数或 32 位浮点）、`flac`（16/24 位）或 `mp3`（320 kbps）。内部 48 kHz 双声道浮点，输出可选 44.1/48/96 kHz（MP3 至多 48 kHz）；升采样不增加细节。返回 `path` 主混音、`files` 绝对路径数组、`tracks`、`cacheHits`、`notices`、`warnings`、`analysis` 等。
- 按工程时间、轨道事件、音源与效果、片段路径/长度/修改时间缓存 48 kHz 双声道浮点分轨；音量、声像、自动化和选区变化只需重混。当前以整轨为单位，首次仅导出选区仍需先算全轨以保持跨界音和效果尾音。更新本地插件或原位替换素材后使用 `refresh:true`。独立 A2 每次先校验声库及声码器，再查分句缓存，命中在 `notices[].hits` 而非 `cacheHits`；`refresh:true` 会绕过分句缓存。缓存每轨每分钟约 22 MiB，无自动清退；任务结束后可由宿主按项目回收。单曲 ≤ 30 分钟，≤ 64 轨，预计单批分轨缓存 ≤ 16 GiB；预留额外临时和输出空间。
- `analyze` 返回解码帧数/时长、采样率、声道、样本峰值和 RMS（dBFS）、真峰（dBTP）、积分响度 LUFS、响度范围 LU、静音与过峰提示。静音或未达到门限的量测用 `null`。不做艺术评分。`compare` 以用户指定的 `offsetA/offsetB` 秒对齐两段，`duration` 默认至多 1800 秒；不会自动猜测同一句位置。按 EBU R128 积分响度统一目标（默认 −16 LUFS，受真峰余量限制），过短或低于门限时双方都改用 RMS，静音拒绝。输出 A、B 和先 A 后 B 的 WAV，回读 `after`、返回 `metric`、`gainsDb`、`bStart`；不同长度不自动拉伸。

## 本机可选引擎

`discover` 报告宿主与已知文件的可用性，不等于授权、音域和全部奏法均已验证。sfizz 由插件提供，其他可选组件使用本机受信任的安装和私有配置，不在工程中搜索可执行脚本。A2 的独立 Python 环境、歌手和声码器由使用者另行准备。迁移机器或更新组件需重新核对路径、指纹及许可。

| 参数 | 本机引擎与约束 |
|---|---|
| `instrument:'builtin'` 或未指定 | keys、guitar、pad、bass、bell、drums、旋律导音 |
| `pianoteq` | keys 21–108，Pianoteq 9 · NY Steinway D Mix，离线 MIDI，网格约 0.5 ms |
| `pianoteq-b`、`pianoteq-w2` | 需 v0.4 目录；Steinway B Close Mic、W2 BritRock Dyna，两种均为独立 ID，不允许从工程传任意命令行预设名；短试奏不等于 88 键逐项确认 |
| `agml` | guitar 40–76，Ample Guitar M Lite；仅普通按键 |
| `abpl` | bass 28–64，Ample Bass P Lite；填写实响键，现有宿主自动加 12 一次 |
| `sf2-…` | 目录中的 SF2 + 本机 FluidSynth；轨道 `preset:{bank:0,program:0}`，bank 0–16383、program 0–127，bank 128 为第十通道；未显式指定则用目录默认或文件首个预设，不能假设所有银行都遵循 GM |
| `sfz-…` | 默认内置 sfizz 1.2.3（Windows x64）。MIDI 通道弯音需独立声部，KS 以实际 MIDI 键位编写；奏法取决于原映射和引擎支持。可显式改用 `legacy` Python 兼容采样器。 |
| `salamander` | 真实打击乐采样；仅可用 `catalog` 中所列 GM 键，音源库中的非 GM 物理映射由 SFZ 宿主处理，不支持弯音 |
| `vocalMode:'a2'` | [独立 A2 引擎](../a2/README.md)；`voice` 为 `qixuan-2.7.0` / `beike-0.6.0`，角色 `natural/warm/bright`。单音 80 ms–12 s、连续句 ≤ 30 s、单汉字或紧接延音 `-`。保留 `notices` 返回的声库条款。不是洛天依实际演唱。 |

Pianoteq、Ample、Salamander 不写逐音弯音，遇到非空曲线或尾音偏移会拒绝，不静默忽略。Ample 由独立 Python 进程整轨加载，长曲可能占用较多内存。SFZ 的干吉他采样不等于已经添加音箱与过载。

## v0.6 单音推弦与轨道处理链

SF2 旋律音色可给单音写 `bend:[[0,0],[240,200],[480,0]]`，或以 `tail_cents:-100` 在末 1/4 时长滑向目标。非空弯音曲线与非零尾音二选一。横坐标为音符内严格递增的整数 tick，每音最多 4096 点，音分范围 ±1200。使用 FluidSynth MIDI 通道弯音（RPN ±12 半音），变速点插值，约每 4 ms 更新，松键时回中。普通和弦不受限，但带弯音或非零尾音的音符不可与任何音符重叠；鼓轨及 bank 128 禁用。需要同时奏和弦时请另开一轨。SF2 不支持整轨 `tuningCents`。推弦是音高模拟，不等同于采样库中的特殊奏法。

`rig` 是可选的轨道对象，编辑时整体替换；省略、`null` 或 `{}` 不处理，并复用原分轨缓存。渲染顺序为乐器和片段叠加 → 门限 → 前均衡 → 过载 → 音箱 → 箱体卷积 → 后均衡 → 输出增益 → 原 `fx` → 轨道推子。仅实际配置的模块生效。例如：

```js
const rig={
  gate:{thresholdDb:-48,attackMs:2,releaseMs:60},
  pre:{highpass:85,lowpass:9500,bands:[{hz:260,q:1,gainDb:-3}]},
  drive:.6,amp:'crunch',cabinet:'4x12',post:{lowpass:7200},outputDb:-6
};
```

- 门限范围 −96～0 dB、起动 0.1～500 ms、释放 1～5000 ms。`gate:{}` 使用示例默认值。`pre`、`post` 高低通和中心频率均为 20～20000 Hz，高通须低于低通；各最多 8 个 `bands`，每段必填 `hz`、`q`（0.1～20）、`gainDb`（±24）。
- `drive` 为 0～1；`amp` 选 `clean`、`crunch` 或 `high-gain`。非线性处理使用 2 倍采样率的限幅、饱和与滤波组合；不是实体设备建模或品牌复刻。`outputDb` 为 −60～12 dB。
- `cabinet` 的 `1x12`、`4x12` 使用合成脉冲响应，不是实测 IR。也可指定 `cabinet:{path:'素材/箱体.wav'}`，仅接受受信任工作区内相对路径，不能含 `..`。IR 须为非静音 RIFF WAV，8～192 kHz，单/双声道 PCM16/24/32 或 float32，最长 2 秒且 ≤4 MiB。单声道作用于左右两路，立体声按左右独立卷积，不做 IR 自动增益归一。IR 内容变化即使文件大小和时间戳不变也会刷新缓存。用户须自行确认 IR 授权，迁移工程时保留相对路径。
- 在插件根目录执行 `node --test render/rig.test.mjs`，验证门限、均衡、音箱、卷积采样点、缓存和 SF2 复位。真实 SF2 音高测试仅在本机已核验 FluidSynth 和指定 SC-88 音色可用时执行。

## 统一 SFZ 后端

`sound/sfizz.js` 校验随包的 `sound/sfizz-win64/sfizz.dll` 与 `voco-sfizz.exe`，不需要 Python 或外部播放器。目标为 Windows 10 1903 及以上 x64；原生宿主使用 UTF-8 清单。扫描阶段静态检查相对路径、包含文件与采样，渲染时复核指纹，将展开的映射和 MIDI 事件交给每轨独立的原生进程。取消或超时会结束该进程。弯音按通道发送，幅度 ±12 半音；松键时回中。有弯音的音符不能与其他音符重叠。未验证的宏、动态路径、脚本和越界引用不属于支持范围。

`sfzEngine:'sfizz'` 是默认值，`sfzEngine:'legacy'` 显式选择旧版 Python 兼容模式；两者不共用分轨缓存。两者对映射的解释不同，换引擎后请重新试奏，尤其要核对力度层、切换键、松键和循环。SF2 仍走 FluidSynth。扫描通过不代表实际发声或许可通过。插件根目录执行 `node --test sound/sfizz.test.mjs`，设置 `EAC_SFIZZ_TEST=1` 加入本机多音色与缓存专项验证。

单奏法子映射若只有一个 `<global>` 和一个 `sw_last`、有切换键范围却无 `sw_default` 或键位偏移，适配器仅在传给引擎的副本里设定该默认切换键。多奏法库不猜默认值。渲染结果的 `notices` 保留未知指令提示；标签、加载提示缺失通常不同于包络或调制指令缺失。旧工程重渲后应先单听 SFZ 轨并核对混音平衡，不做全局响度补偿。

维护者可在 `sound/sfizz-win64` 用 MinGW-w64 按 `host.c` 文件头命令构建原生宿主。须嵌入 UTF-8 清单，核对 `NOTICES.txt` 的上游版本，并在核验新构建后更新 `sound/sfizz.js` 中对应的 SHA-256。不要使用项目指定的二进制文件。

## 本机验证

在本目录执行 `node test.mjs` 检查变速、轨道、区间、自动化、导出、素材、响度对齐、路径与取消。`node --test catalog.test.mjs` 检查目录隔离、预设与版本键；在本机已配置合法音源、需要真实器乐试奏时才设置 `EAC_LOCAL_INSTRUMENT_TEST=1` 后运行，额外覆盖 Pianoteq 三款、Ample 两款、SF2 多银行、SFZ 与样本变化，不使用歌声。`node test.mjs --local` 另测 A2 复用与 Pianoteq；`node probe.mjs` 显式加载旧版发现的本机音源与声库检查短谱发声。测试使用本目录独立临时目录，结束时清理本次生成物。
