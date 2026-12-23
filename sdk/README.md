# EAC Music · Python 写谱接口

有两种用法，均使用 Python 3.9+ 标准库。写谱不调用联网服务、音源或模型。

- **直接提交**：音乐工具 `music_compose submit` 在 DSH 只读沙箱内通过固定入口解析写谱子集。传 `code` 或工作区 `path`，不执行任意 Python，不写 `print` 或 `save`。成功由宿主保存片段与工程修订；`validateOnly:true` 不落盘。手册与完整示例见 `submit.md`。
- **独立脚本**：需要任意 Python 语法或文件处理时使用。把 `quick.md` 的完整示例放在作品制作目录，以 `python -B` 运行，之后导入生成的工程。动态音色 ID、可用键位和授权需按本机核实。

## 约定

- `Project(title,bpm=110,bars=16,beats=4,key='',master=0)`；每小节 1–12 个四分音符，30–300 BPM，最多 2048 小节、30 分钟、64 轨和 10 万音。`bar(小节号,偏移拍=0)` 从 1 数小节；其他起点从 0 数绝对拍。`tempo(起拍,bpm)` 为非零起点的阶跃变速，`marker(起拍,名称)` 为标记。
- 时间为四分音符拍，可用整数、浮点、`Fraction` 或 `tick(整数)`；写入按起止分别舍入至 480 TPQ。**例外**：声母长度和弯音点位置直接用整数 tick，弯音相对该音起点。音高用 MIDI 整数或音名；力度 1–127。`midi('F#4')` 得 66。
- `vocal(voice='绮萱',name=...,role='natural')`，也可选贝壳、warm、bright。重复调用可建同声库多角色分轨。`instrument(source,kind=...,name=...,bank=...,program=...)`；Pianoteq 三款 `pianoteq` / `pianoteq-b` / `pianoteq-w2` 自动为键盘，AGML、ABPL 自动为吉他与贝斯。`drums('salamander')` 建独立鼓轨，`drums()` 默认内置。轨道名默认依类型生成，多条同类建议分别命名。`sf2-`/`sfz-` 后缀必须为音源目录返回的 16 位小写十六进制 ID；显式给兼容 kind。仅 SF2 能设 bank 0–16383 和 program 0–127，省略其一默认为 0，两者都不填则宿主决定。写谱不检查本机可用性。
- 建轨通用关键字参数 `gain` (−60…12 dB)、`pan` (−1…1)、`fx` 字典。可设置 `low/mid/high` (±12 dB)、`compress/reverb/delay` (0–1)。未提供时均为 0。
- `s.vocal('洛天依',name='主唱',sync_id='lead')` 建待回录的 X Studio 谱轨，不分配本地试唱声库。重复调用时分别命名或给不同的 `sync_id`。改谱后写出新版 SVIP3，在 X Studio 重新导出各轨 WAV 并绑定。
- 选填 `transpose`（−24…24 整数半音）、`tuningCents`（−100…100 音分），鼓轨及 SF2 128 号鼓库不移调、不微调；键位按移调后实响检查，保存原谱键位。`performance` 字典可设 `attack`（soft/normal/firm）和/或 `dynamics`（natural/even/wide）。并非每个宿主都支持这些控制，渲染以实际能力为准。
- `note(start,duration,key,velocity=90,lyric=None,**detail)`；`notes(rows,at=0,repeat=1,step=None)` 每行为 `(起拍,时值,音高[,力度,歌词,细节字典])`。`at` 加到每个起点；`repeat` 是总遍数，超过一遍必须给步长 `step`。每批基本参数错误时整批不添加。跨批次与同一批内的重复在 `validate` 汇总。
- `phrase(start,lyrics,notes,velocity=90)` 每行为 `(音高,时值[,力度,细节字典])`；自动顺次安排时间。休止音高用 `None`，不占字。汉字一字一音，`-` 紧接前音延展，标点不自动产生停顿。支持 `pinyin` 无调小写（ü 写 v），`consonant` 声母 tick，`tail_cents` 尾音 ±1200 音分，`bend` 点列 `(相对 tick, ±1200 音分)` 时间严格递增。独立 A2 试唱的尾音限 ±300 音分，发音须查所选声库词典。Pianoteq、Ample、Salamander 和 SF2 鼓组不写逐音弯音。SF2 非鼓的 `bend` 与非零 `tail_cents` 二选一；SF2 和内置 sfizz 1.2.3（Windows x64）使用通道弯音，有弯音的音符不可与其他音符重叠。选择旧版 SFZ 兼容引擎需另配采样 Python，与 A2 和写谱 SDK 各自独立。
- `chord(start,duration,pitches,velocity=80)` 同起；`strum(...,spread=tick(48),direction='down')` 按音高从低到高或 `'up'` 从高到低，将各音起点散布于总跨度内，共同收音。不代替物理指法判断。鼓轨 `drums(hits,at=0,repeat=1,step=None,duration=tick(60))` 每行为 `(起拍,鼓名或实响键位,力度)`。鼓名 `kick/snare/hat/open/tom/crash/ride/pedal` 对应 GM 36/38/42/46/45/49/51/44。非 GM 库请用该映射中的实际键位。

## 可复用的节奏和动机

```python
from eac_music import Project, Phrase, Pattern, tick
s = Project('两句', bars=8)
a = s.section(3, 4, '答句')
p = Phrase([(0, .4, 57, 96), (.5, .4, 60, 82)], length=1)
s.instrument('keys').play(p.transpose(5).reverse(), at=a.bar(1), repeat=4)
r = Pattern([(0, .3, 102), (.5, .15, 84), (.75, .15, 90)], length=1)
left = s.instrument('guitar', name='左', pan=-.6)
right = s.instrument('guitar', name='右', pan=.6)
left.play_pattern(r, [45,52], at=a.bar(2), repeat=4, offsets=[0,tick(-3),tick(5)])
right.play_pattern(r, [45,57], at=a.bar(2), repeat=4,
                   offsets=[tick(7),tick(-2),tick(4),0], accents=[-4,2,1], sync_id='答句右')
```

- `s.section(first,bars,name=None)` 从第 first 小节起占 bars 小节，指定 name 才加段落标记。`a.bar(n=1,beat=0)` 把段内小节转换为绝对拍；不会自动截断跨段音符。
- `Phrase` 行为 `(相对拍,时值,音高[,力度=90])`，`Pattern` 行为 `(相对拍,时值,力度)`。`length` 默认把最后收音点向上取整拍，指定时必须覆盖全部音符。`reverse()` 沿全长镜像含休止的音符区间；`stretch(倍数)` 缩放时值、位置和全长；`shift(拍差)` 移动起音和全长，起音不可为负；`velocity(倍率)` 缩放力度；`Phrase.transpose(整数半音)` 移调。均返回新对象。
- `play(phrase,...)` 播放动机；`play_pattern(pattern,pitches,...)` 每次齐奏整组音高。关键字参数 `at=0,transpose=0,velocity=1,repeat=1,step=None,offsets=(),accents=(),sync_id=None`。步长默认乐句全长。按时间排序，每行循环施加拍差、整数力度差；整组和弦同步，跨重复轮次连续计数，力度最终限制为 1–127。两轨可分别写触弦、音色和音程，偏移仅提供确定性控制，不等于两次实录。指定 sync_id 时每音身份按该键、轮次、行号、和弦内序号确定，重排事件请核对同步结果。

## 吉他与表情

以下只生成普通 MIDI 音符或曲线，**模拟奏法**，不选择或宣称具有相应实录采样。`strum` 见上。除 `hammer_on` 外，下列单音方法也接受 `sync_id`。所有选项均为关键字参数。

- `g.palm_mute(start,duration,key,velocity=90,gate=.45)` 缩短门长；实际释放尾音仍受音源限制。
- `g.hammer_on(start,duration,key,target,velocity=90,split=.5,second_velocity=None)` 将总时值拆为相邻上行两音，第二音默认原力度 ×0.78。
- `g.slide(start,duration,key,target,velocity=90,glide=.5)` 用音符前半段滑到目标音，glide 为所占比例，最大一个八度。
- `g.vibrato(start,duration,key,velocity=90,depth=25,cycles=3,delay=0)` 经 delay 拍后在剩余时值内正弦揉音，depth 为音分，1–64 个完整周期，每周期至少四 tick。
- `g.rig(gate={'thresholdDb':-48},pre={'highpass':85,'bands':[{'hz':260,'q':1,'gainDb':-3}]},drive=.4,amp='crunch',cabinet='4x12',post={'lowpass':7200},outputDb=-6)` 替换整条效果链，字段可省略，`g.rig()` 清除。噪声门 thresholdDb −96…0、attackMs 0.1…500、releaseMs 1…5000；均衡 highpass/lowpass 和 hz 为 20…20000 Hz，bands 最多八段，q 0.1…20、gainDb ±24。drive 0…1、amp 为 clean/crunch/high-gain、outputDb −60…12。cabinet 为 1x12、4x12 或 `{'path':'箱体/近场.wav'}` 工作区相对路径；SDK 不读取 IR，渲染前由宿主复核。

## 保存与交接

`validate()` 返回时长、各轨事件数、同键部分重叠告警。空轨、同轨同起点同键重复、人声重叠、无前字延音抛 `ScoreError`，批量错误最多列 12 处。变速下单音短于 80 ms 或超过 12 s、连唱超过 30 s 属于本地试唱约束，默认只警告；`validate(for_singing=True)` 严格检查本地声库。外部歌手轨不套用这些引擎限制。不做查重、合成或响度测量。

`save(path)` 自动校验并写入新 `.eamusic`，上限 48 MiB，返回绝对 `Path`。采用独占创建；重跑用新文件名。输出原生 EAC-MUSIC v1，含全部轨道、空版本表、初始 revision=0；不改插件索引或历史。首次 `music_project import(path)` 导入取得实际工程 ID 和 revision；之后可用 `music_compose sync(id,revision,path)` 与上次成功的源稿三方比较。冲突时核对当前稿与源稿，不覆盖。要试听用 `music_output render`，其他文件用 `music_project finish`。

## 保持同步身份

```python
s = Project('灯下', sync_id='lamp-01')
k = s.instrument('keys', name='钢琴', sync_id='piano')
k.note(0, 1, 60, sync_id='motif-first')
```

源工程默认按标题、轨道按类型与名称、音符按起点 tick 与原谱键位生成可重复 ID。修改时值、力度、音色或插入其他音符不会使未变音符重新编号。若会改标题、重命名轨道、移动或移调音符，请从首稿就给相应对象固定的 `sync_id`（非空短字符串），并在重跑时保留；不同作品即使同名也应使用不同的工程键。`notes`、`phrase` 可在细节字典内给出 `sync_id`，单轨中每音唯一；重复段不要复用同一显式键。改动默认身份字段会成为删除和新增，不做相似度匹配。旧 SDK 随机 ID 的重跑稿、无基线的工程和未区分身份的同类同名轨不能安全同步，请保留原稿，核对后另行迁移。

## 测试

在插件根目录运行 `python -B -m unittest discover -s sdk -v`。测试只在临时目录生成工程，不写入真实作品或会话。
