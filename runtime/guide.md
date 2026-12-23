# Music Runtime 0.27 · 在现有工程上编程

已分轨音频可直接转录：在 `draft` / `commit` 中调用 `r=p.transcribe(path="钢琴.wav",stem="piano")`，先读 `r.tracks`，按需再追加。不填 stem 保留可选六轨路径；`stem="other"` 是混合参考，并不自动拆分乐器。

`music_run` 只有 `action:"run"`。示例：`{"action":"run","code":"g=p.track('guitar')\nreturn [g.measure().key,len(g.overlaps())]"}`。也可将同语法 UTF-8 程序保存为工作区 .music / .voco / .py，改传 path。不是 Python 进程，不执行普通 Python 文件、任意导入、系统命令或网络请求。一次提交内的运算与等待都在本机完成。通过 `music_project get` 确认当前工程，创建新谱仍可用 submit/create。

## 工作副本

- `mode:"read"`（默认）读谱、测量、读取已保存的分析。`draft` 可改工作副本、分离转谱、试奏、导出新文件，不提交工程。`commit` 必传 `id` 和 `revision`，并在程序末尾调用选定副本的 `p.commit("标签")`，只在整个程序成功后提交一次。保持原版本；未提交的内存草稿不会跨次保留。若要留存可传 `p.export("eamusic")`。失败或取消不撤回已完成的缓存和独立输出文件。音频渲染和导出不等于声音已经过验听。
- 默认等待；`wait:false` 提交后台任务。`options.timeoutMs` 限制等待，0–600000，超时不取消；`music_output job(jobId, wait:true)` 继续等，`cancel` 取消。单次程序最多 128 KiB、500 万解释步、20 次媒体/文件操作、8 个分支或历史副本、1 小时。读写版本变化会停止。明确锁定不可修改；手调音符先读谱核实，在 `options.reviewIds` 列所需 ID。`options.seed` 固定 `random()` 初值。时间默认绝对 tick，480 / 四分音符；bars 从 1 起含末小节，range 与 seconds 左闭右开。
- 写 `return` 指定结果，返回纯数据而非对象句柄。大结果自动返回 `{ref,path,size}`，下次 `return load("result-…")[0:12]`。`store("名称",数据)` 保存普通数组、字典或数值；`load("名称")` 绑定当前工程版本，换版拒绝过期数据。程序文件可复用函数定义，不持久化 Python 进程或函数对象。

## 对象

- `p=studio.current()` 已预置。`p.summary()`、`p.tracks`、`p.track("唯一名称/轨道 ID/唯一轨型")`、`p.version(5)`（历史只读）、`old.diff(p)`、`p.fork()`（独立工作副本）、`p.add_track("guitar","主音")`。可改 title/bpm/beats/bars/master/key。`p.seconds(tick)`、`p.tick(seconds)` 支持变速。`p.edit(ops)` 支持 patch/write/replace/transform/clean/copy，沿用 edit 约束。歌声轨 `v.layers()` 查图层，`v.perform({"velocityDelta":3},layerName="试验")` 新增表现层。含演唱图层的轨道不直接覆写基线。
- 音轨 g 的 `g.notes`、`g.bars(5,8)`、`g.select(seconds=[10,18])`、`g.find_lyrics("春风")` 返回音符对象或分组；`g.summary()`、`g.measure()`、`g.overlaps(same_key=True)` 返回数据。可改 name、gain、pan、mute、solo、transpose、tuningCents、automation、fx、performance。`g.note(start,duration,key,velocity,lyric)` 的后两项可省；`g.duplicate("新轨")`、`g.clear_notes(range=[0,960])`。`n.summary()` 读取音符；可改 key/start/duration/velocity/lyric/pinyin/consonant/bend/tail_cents/vocalCurves。`n.scale_bend(0.9)` 缩放已有控制点。列表和字典为副本，嵌套修改后需整字段写回。
- `sounds.list(query="guitar")`，`s=sounds.get("agml")`，`s.range`、`s.playable(实响键)`、`s.octaves(实响键)`。`g.compatibility(s)` 只看，`g.assign(s,method="mute")` 更换。SF2 可传 preset 字典。返回 ok/assigned/requires/rows/issues；不自动选择音乐处理方法。详见 guide studio。`p.preflight(vocalMode="guide")` 按选中或可听轨预检。
- `p.render(bars=[1,4],tracks=["主音"],format="wav",vocalMode="guide")` 也可用 seconds 或 range。vocalMode 选 guide/a2/off；导音不是真实歌声。返回 path、lufs、rmsDb、truePeakDb、tracks、notices 等。`audio.measure(path)`、`audio.compare(a,b,duration=10)` 等响度 A/B；`p.export("mid")`、`p.produce(["wav","eamusic"])`。试奏记录与正式混音区分。
- `audio.samples(path,start=0,duration=1,rate=16000)` 取单声道浮点窗口，最多十万点；`dsp.rms(x)`、`dsp.peaks(x,floor=0,distance=1)`、`dsp.stft(x,size=1024,hop=256)` 单边 Hann 幅度矩阵，频点 k 对应 k×rate/size Hz。`p.transcribe(...)`、`p.band(analysisId)`、`p.add_band(analysisId,tracks)` 见 guide band。

支持 if/elif/else、for、def、推导式、切片、字典、列表、range、zip、enumerate、sorted、math、mean、median、quantile。例（draft）：

```python
takes=[]
for gain in [-6,-3]:
    q=p.fork()
    q.track("guitar").gain=gain
    takes.append(q.render(bars=[1,2]).path)
return audio.compare(takes[0],takes[1],duration=3).path
```
