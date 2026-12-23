# 直接扒谱与可选六轨分离 · 0.27

工作室打开一个工程 → 乐器扒谱。已有独立录音可直接转录，无需系统 Python、PyTorch 或六轨环境。混合伴奏只能给出音符候选，不能据此认定是某件乐器。六轨分离是单独的可选扩展，Demucs 官方预训练权重仅供研究，不随包提供。详见同目录《环境.md》。两条路径均不安装依赖、不上传录音、不自动下载。

`music_analyze` 支持：

1. `bandEnvironment`，options.op=status（资源校验）或 probe（真实推理）。看 `basic.available` 判断直接转录，`sixStem.available` 判断可选六轨环境，各自还有 `tested`、`message`。兼容旧版：顶层 `available` 仍指六轨，不代表直接转录状态。
2. `transcribeBand`，传已有 id、revision，选 assetId 或本工作区 path，默认使用登记的整曲原伴奏，不烘入推子、播放偏移或剪裁。对齐按文件零点，非零开头的片段需先准备对齐音频。支持 0.2–1800 秒。`wait:true` 等结果，后台任务用 `music_output job`。结果包含 analysisId，尚未写谱。`options` 可含 device、splitLead、quantize、gridTicks、threshold、tuning、frets。
   - **直接转录**：`options.stem` 选 `guitar`、`piano`、`other`（混合候选，以上使用 Basic Pitch）、`drums`（瞬态）、`bass`、`vocals`（单音）。仅用随包 CPU，device 用 auto 或 cpu，不传 parts、separateOnly。返回 `mode:"direct"`、所选 `stem`、空 `stems` 和候选 `tracks`；`cache.separation:null` 表示没有执行分离，不是缓存未命中。`splitLead:true` 只对吉他作高声部估计。
   - **六轨分离**：不传 stem 保持旧行为，必须有已登记的独立环境，先输出六条 44.1 kHz 浮点 WAV，再按 `options.parts` 数组选择转谱声部（默认不含 vocals），`separateOnly:true` 时只分离。显式 cuda 不可用时报错，不静默代替。
3. `bandSummary` 用 id、revision 和可选 analysisId，默认最近完成。`options.detail` 可读 notes（另传 options.track 为 part-0 等候选 ID）、tempoCandidates、beatCandidates、downbeatCandidates、keyCandidates、chords、sections；options.offset、limit 分页，最多 256 条。完整 notes.json 中 evidence 指向本地 NPZ，含未量化事件、特征、模型帧及吉他各弦可用品位。原始 NPZ 数组不注入上下文。弦序由低到高，可自定义 tuning 和 frets，不能代替整体指法推断。
4. `applyBand` 传 id、revision、analysisId、`options.tracks:["part-0",...]`，以 builtin 作为初始试听音源追加新轨，不改原有音符。仅显式 `options.muteBacking:true` 时静音同源未锁定伴奏。源文件或速度表变化后需重测。相同缓存的候选不能重复追加。缓存按工作区、内容、模型、设备和参数分层，复用前核验。声部可混入其他乐器；主音吉他是高声部估计，不是分离出的独立实录。人声选项只给旋律导音，不做歌词识别。

**钢琴弱八度复核**：仅 `piano` 且未显式指定 `threshold` 时，若上八度候选短弱、稍晚出现、被强低音包住且两者起音峰同步，上音可能只是二次泛音。此类音符暂不进主候选轨与和声统计；不是按置信度一刀切。`tracks` 中的 `octaveReviewCount` 表示待复核数（无则省略）。用 `bandSummary` 的 `options.detail="octaveReview"` 分页查回，或读 `p.band(analysisId).octaveReview`；`index` 和 `lowerIndex` 分别指向钢琴原始 NPZ 的上、下音事件，时间与力度证据保留。真实轻触八度也可能被误分；想要旧版未分流的钢琴候选，以原参数显式传 `threshold:0.35` 重测后择一追加。六轨一次转多声部时阈值会作用于所有选中声部，建议复测只选 `parts:["piano"]`。

`music_run` 的 draft 或 commit 示例（输入文件先放到工作区，或把 path 改成已登记的 assetId）：
```python
r=p.transcribe(stem="guitar",path="吉他.wav",splitLead=True)
parts=[x.id for x in r.tracks if x.count>0]
added=p.add_band(r.analysisId,parts)
out=p.export("mid")
return [added,out.path]
```
若需要写到工程，在 return 前加 `p.commit("乐器分谱")` 并用 commit 模式。`p.band(r.analysisId)` 取完整分析数据，可后续编程处理。只读或按需筛选，不自动纠音、移调或套用固定节奏。候选按工程速度映射；不自动改 BPM。量化强度 0–1 默认 0，网格默认 120 tick。threshold 留空采用各检测器不同门限；数值表示证据强度而非准确率。鼓件、半速/倍速、八度、尾音及声部归属都需复核。
