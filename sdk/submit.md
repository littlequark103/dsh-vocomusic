# 一次提交 SDK 乐谱

`music_project(action="submit", code=下方代码字符串)`。也可传 `path` 指向工作区中相同语法的 UTF-8 .py 片段，二选一。自动校验、保存片段、建立可编辑工程，返回 id、revision、script、时长和事件数。`validateOnly:true` 只校验源谱，不写入、不做合并。更新传当前 id、revision 和完整新片段，保持 sync_id，冲突不写。无需 shell、print 或 save。

```python
s = Project('示范', bpm=144, beats=4, bars=18, key='Fm', sync_id='replace-this-key')
s.marker(0,'开头').marker(32,'主段')
d = s.drums('builtin', name='鼓', gain=-4, fx={'compress':.15})
d.drums([(0,'kick',108),(.5,'hat',74),(1,'snare',92)],repeat=36,step=2)
b = s.instrument('bass', gain=-6, pan=0)
roots = [41,37,44,39]
for i in range(18):
    b.note(i*4,.75,roots[i%4],98)
```

示例只演示接口。预置 Project、Phrase、Pattern、midi、tick。1 拍 = 480 tick；从 0 数拍，s.bar(1) 为第 1 小节起。可在上例后接：

```python
def echo(tr, start, delta=2):
    p=Phrase([(i*.5,.35,k,90) for i,k in enumerate([65,68,72])],length=2)
    return tr.play(p.transpose(delta).reverse(),at=start)
a=s.section(3,4,'回应')
g=s.instrument('guitar')
echo(g,a.bar(1))
r=Pattern([(0,.35,110),(.5,.16,80),(.75,.16,95)],length=1)
g.play_pattern(r,pitches=[41,48],at=a.bar(2),repeat=4,offsets=[tick(3),tick(-2)],accents=[2,-3])
```

- s.section(首小节,小节数,可选段名).bar(段内小节号,偏移拍=0) 返回绝对拍。Phrase 行为(起拍,时值,音高[,力度])，Pattern 行为(起拍,时值,力度)，每次齐奏 pitches。两者有 reverse()/stretch(倍数)/shift(拍)/velocity(倍数)，Phrase 另可 transpose(半音)。play 和 play_pattern 可传 at、repeat、step（默认 length）、transpose、velocity、offsets（循环拍差）、accents（循环力度差）、sync_id。
- 只解释写谱子集：变量、数值运算、列表/字典/元组、下标/切片、append、if、顶层 def/return（≤32 普通参数，默认值仅标量常量，不递归），for 或列表推导（每式一个 for）中可用序列、range、enumerate、zip。可用 len/round/min/max/abs。无任意导入、文件操作、属性读取、装饰器或动态调用。128 KiB、24000 事件、计算量和输出有界。完整 Python 见 guide sdk。

- Project 可设 master；s.tempo(拍,bpm)。各轨支持 name、sync_id、gain、pan、fx（low/mid/high ±12，compress/delay/reverb 0–1）、transpose、tuningCents、performance。
- 歌手按角色独立建轨：s.vocal('绮萱',name='和声',role='bright') 或贝壳，role 可用 natural/warm/bright。s.vocal('洛天依',name='主唱',sync_id='lead') 只写外部歌声谱；导音用 guide，写出 SVIP3 交 X Studio，改谱后需重新导出并绑定各轨干声。
- s.instrument('keys'/'bass'/'pad'/'guitar'/'bell')；真实 SF2 用 s.instrument(实际ID,kind='keys',bank=0,program=81)，SFZ 省 bank/program。sources(queries=['Synth Bass','Saw Wave'],source='SC-88') 查实际音色。鼓键 kick/snare/hat/open/tom/crash/ride/pedal 或 MIDI。
- tr.note(拍,时值,音高,力度,歌词可省,sync_id='固定键')；tr.notes([(拍,时值,音高,力度)],at=0,repeat=2,step=4)；tr.chord(拍,时值,[音高],力度)；tr.strum 同参加 spread=tick(48)。s.vocal('绮萱').phrase(拍,'你好',[(62,.5),(64,1)])。
- MIDI 模拟，非实录奏法：g.palm_mute(0,.5,45,gate=.45)、g.hammer_on(1,.5,45,48)、g.slide(2,1,48,50)、g.vibrato(3,1,50,depth=25,cycles=3)。弯音需宿主支持；SF2 非鼓有弯音的音符需独占通道。g.rig(pre={'highpass':85},drive=.4,amp='crunch',cabinet='4x12',outputDb=-6)；g.rig() 清除。
- 结合用户意图选择输出：render 可生成音频，finish 可导出乐谱文件，可以组合使用。
