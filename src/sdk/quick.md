# Python 快速写谱（标准库，不读插件源码）

制作目录运行 `python -B 脚本名.py`。1拍=480 tick，从0算；`s.bar(2,.5)` 第二小节第一拍的后半拍。音高用 MIDI 或 C4、F#3。勿复用示例旋律。

```python
import sys
from pathlib import Path
sys.path.insert(0, "<SDK_DIR>")
from eac_music import Project, Phrase, Pattern, tick

s = Project('灯下', bpm=104, bars=2, beats=4, key='D', sync_id='lamp')
s.marker(0,'问').tempo(s.bar(2),100)
v = s.vocal('绮萱', role='natural')
v.phrase(.5,'灯还亮着，', [('F#4',.5),('A4',1),('E4',.75,96),('D4',.25)])
v.phrase(s.bar(2),'等谁呢', [(64,.5),(66,1),(62,.5)])
k = s.instrument('pianoteq', gain=-6, pan=-.1)
k.chord(0,2,[50,57,64],78).chord(4,2,[47,54,62],71)
s.instrument('agml',gain=-6).strum(3,.75,[50,57,62,66],81,spread=tick(40))
s.instrument('abpl',gain=-5).notes([(0,1,38,83),(2,.5,45,77),(4,1,35,89)])
d = s.drums('salamander',gain=-8)
d.drums([(0,'kick',95),(.5,'hat',60),(1,38,80)],repeat=4,step=2)
print(s.validate())
print(s.save(Path(__file__).with_name('灯下.eamusic')))
```

- 洛天依改用 `v=s.vocal('洛天依',name='主唱')`，不设本地音色；导入后 `music_project finish(id,revision,formats=['svip3'])`。交付止于工程回读，未合成歌声。见 `guide xstudio`。
- 内置 keys/guitar/bass/pad/bell、drums()。AGML 40–76、ABPL 28–64（不加八度）。`s.instrument(实际ID,kind='keys',bank=0,program=4)` 仅 SF2 设 bank/program。
- `tr.note(起拍,时值,音高,力度,歌词)`；`tr.notes([(起拍,时值,音高,力度,歌词,细节)],at=0,repeat=1,step=4)` 后三项可省。`phrase` 忽略标点；`(None,.5)` 休止，`-` 紧接前字延音。细节如 `{'pinyin':'di','consonant':32,'bend':[(0,-20),(80,0)]}`，声母、曲线位置为整数 tick。人声每音 80ms–12s，连唱 ≤30s。
- 会改名的工程、轨道及会移音的 `note` 首次给固定唯一 `sync_id`。`save` 每次换新文件。首次 `music_project import(path)`，重跑 `sync(id,revision,path)`；冲突不覆盖。更多见 `guide submit`。
