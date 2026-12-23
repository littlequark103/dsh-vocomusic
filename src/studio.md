# VocoMusic 0.26.0 · Agent 工作台

已有工程的本地组合操作用 `music_run`（guide runtime），多乐器分离、候选谱及选轨追加见 guide band。get、versions、edit、snapshot、import、render、export、job 等默认精简返回；可用 options.full:true 在预算内查看原字段。versions 支持 offset/limit，job 可用 options.part 分页查 notices/files/warnings/errors/levels/sections/findings。

以下接口彼此独立，没有规定制作顺序或音乐风格。`music_knowledge parameters(query=动作名)` 列该动作的有效参数；`options.xxx` 即 `options:{xxx:值}`。除 action 外只传所需字段。写已有工程时传当前 id、revision，`music_project get` 可读取。时间范围为左闭右开，480 tick / 四分音符，秒数用 rangeSeconds。

## 读谱、量测和局部观察

- `music_compose`：create / read / locate / edit / submit / sync。`music_project`：导入、素材、修订、分支、制作及预检。`music_study`：音源、音频测量与可选审谱。旧工具名仍保留原调用处理器，模型只展示一个主入口。
- `music_inspect` 按当前工程读取；可传 id 与 revision 校验，track 可用轨名或 ID。定位可用 lyric + occurrence（从 1 起）、noteId、rangeSeconds，或 options 内的 section、phrase、range。选区和可提供的数据取决于动作。示例：

```json
{"action":"inspectPhrase","track":"主唱","lyric":"我记得","occurrence":2,"options":{"contextBars":1,"visualize":true,"audition":true,"tracks":["vocal","主唱"]}}
```

- `inspectPhrase`：乐句上下文。detail 可选 summary / notes / curves / frames。无正式歌谱时可只读观察未应用的分析候选。音高帧为录音测量，谱线是编辑数据，不能冒充目标声库的实际输出。可用 options.analysisId 指定分析；offset、limit 分页。
- `audition`：本地截取不超过 60 秒。options.tracks 可给音频轨、绑定的同版干声轨或 source / vocal / backing / render，最多 6 项；render 使用已有同版整曲，导音会标明。返回实际文件、响度和缺失原因；可用时提供等响 A/B。它不会偷偷合成或向模型发送音频。`music_study listen(path,options:{focus,duration,offsetA})` 可另将片段发给已配置的本机模型；未配置时仅有声学数据与试听文件。
- `compareMelody`：同轨等音符数窗口找近似乐句，或用 options.rangeB / phraseB / occurrenceB 指定一处比较。只列差异，不统一唱法。
- `measureScore`：原谱 MIDI、力度、音长、相邻空隙、音程序列分布、弯音全部点/内部点/首末/峰峰值。options.bands 自定绝对音分计数区间，detail:notes 分页逐音查看。分布按点计数，不是时长占比或质量评分。

## 更换乐器与预设

混音台和轨道右键菜单会检查拟分配的音源。定位、取消和填入对话草稿不提交音源。灰色音符在当前音源下不发声，拖回可用键位即恢复；原谱的弯音和尾音不会因忽略奏法而删除。静音和忽略仅适用于工作室播放和音频渲染，外部 MIDI 等乐谱仍可能播放原始音符。临时试奏在播放来源中选择，未写入工程。手动替换、移动八度及拆分会另存修订。

Agent 同一接口：`music_compose edit(id, revision, ops)` 仅传一项 `{"op":"assignSource","track":"轨道ID","source":{"kind":"guitar","instrument":"agml"},"preview":true}`。SF2 在 source 内带 preset:{bank,program}。预览不写入，去掉 preview 按请求提交。若返回 requires=range 或 technique，未写入；rows 使用实响 MIDI，tick 是该键首次出现。method 可选 strict（默认）、mute（保留原音符，越界静音）、octave（只移动越界音）、manual（replacements 如 {"38":50}）、split（backup 结构同 source）。ignoreTechniques:true 仅在明确要忽略报告中的不兼容奏法时使用。涉及手调的移调、拆分需先读谱核对，再附 reviewIds。普通 track.set 不会自动静音或自动处理。

## 分离和转录

`music_analyze prepareCover` 的输入为工作区 path，或已有 id、revision、assetId；可提供 lyricsPath 或 options.lyrics，已有同版分轨可传 options.vocalPath / backingPath。分离设备 options.device=auto / cpu / cuda；CUDA 仅加速部分算子。复用已验证分离块可用 options.reuseCache:false 关闭。只分离用 separate；单独转录用 transcribeMelody；有词对齐用 alignLyrics。单主旋律估计不等于 ASR 或音素级强制对齐。

- `pitchPolicy`：measured 默认按有效帧的实际偏移写候选，不统一缩放或补零；none 不写弯音；legacy 使用旧平滑与压缩。`autoCorrect` 与 `reviewHints` 分别控制旧纠偏和启发式标记，默认均关闭。三项放 options，原始测量独立留存。分段、周期识别、整数音高选择仍是估计。
- `analysisSummary` 的 options.detail 可读 frames、pitchCandidates、notes、performance、syllables、repeats、phrases、chords、beatTimes、breaths、corrections。noteIndex 是报告内零基索引。支持 TXT、LRC、SRT、增强 LRC、UTF-8 明文 YRC/KRC。applyAnalysis 才会追加轨道。visualize 可选 phrase-review、word-review 和 options.rangeSeconds。
- `music_output job(jobId,wait:true,timeoutMs:600000)` 等该任务终态，超时返回 timedOut 和进度，不取消任务。也可不等待，查询时传 options.notify:true，在任务结束后向仍启用的原会话下一步追加一次状态，不唤醒空闲会话。取消用 cancel。

## 演唱图层和版本

- `music_vocal perform`：传 track 和所需选区，options.style 可指定 pitchCents、bend（音内相对 tick 与增量音分）、bendScale（相对原始曲线）、transpose、velocityDelta、gainDb。也可用 type 或 options.expression 替代 style。示例 `options:{layerName:"尾句",style:{pitchCents:-8},strength:0.5}` 只对所选音符叠加 −4 分；不是推荐幅度。可先 `previewOnly:true`。layers 列出图层，compareLayer 对照开关，setLayer 传 options.layerId 及 enabled / strength / locked 或单独 remove:true。已锁层单独解锁。手调、外部稿或基线已变的音符不被图层覆盖。ornament / express 是直接编辑，非图层。
- `adaptSinger` 可传 options.comfortableRange 自定义 MIDI 参考区间，仅给出移调对照，不声称声库实测。diagnose、pronunciationReview、review 为按需建议。渲染时的 reviewHints 与转录标记相互独立。
- `music_project branch` 从当前或 options.from 修订建分支；不切换当前稿。compareBranches、mergeBranch 需要 options.branchId、branchRevision；合并还须 track 和 options.range。默认预览，显式 options.previewOnly:false 提交。仅同源父子或兄弟的单轨音符，冲突整批不写；不合并混音、素材或图层。

## 格式

`music_output exportCapabilities(format)` 查询适配器能力；带 id、revision 时预览当前工程损失。`exportSvip` 自动独立回读；复核用 verifyExport。可选 options.portable:true 附整曲伴奏副本和重关联说明，仍为绝对引用；复验副本要传 options.backingPath 指向该副本。SVIP3 不映射通用力度和本地音素控制；保留母工程。工程回读不等于在 X Studio 合成或听过洛天依。
