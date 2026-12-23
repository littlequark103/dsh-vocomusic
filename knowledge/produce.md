# 音乐制作短流程

在 music_project 中按需组合以下操作，不限交付格式或轮数。

1. `prepare(instruments=['古筝','节奏吉他','大锣'],limit=2)` 一次取本机音色与 SDK。核对 ID、kinds、bank、program、映射音域和替代音色；`deep:true` 补抽测。`music_study audit(source=真实ID,bank=0,program=29,deep=true,keys=[38,45,50])` 查单项，SFZ 省略 bank/program。
2. `produce(code=乐谱字符串,outputs=['wav','mp3','eamusic','mid'])`。例（演示 API，不是预制乐曲）：

```python
s=Project('小节试音',bpm=120,bars=2,sync_id='example-id')
g=s.instrument('guitar',name='节奏')
g.rig(pre={'highpass':85},drive=.25,amp='crunch',cabinet='4x12',outputDb=-6)
def motif(t,at):
    t.play(Phrase([(0,.4,50,97),(.5,.2,57,82)],length=1),at=at,repeat=2)
motif(g,0)
g.vibrato(4,1.5,62,depth=18)
```

完整 SDK 片段语法见 guide submit。可用 path 读受限 .py 片段或 .eamusic。初稿省略 id 和 revision，重交同源完整乐谱时附二者三方合并；不传乐谱只传 id+revision 可直接制作当前稿。`validateOnly:true` 在内存合并、全轨预检，不写入。已存稿也能独立 preflight(id,revision)。

3. `remix(id,revision,adjustments=[{track:'节奏',gainDelta:-2,pan:-.35}],outputs=['wav'])` 直接调推子，沿用未变轨道缓存，不重写创作源稿。还可设 master，或每轨设置 gain、mute、solo、fx、automation、rig（整块替换）。

outputs 自选 wav/mp3/flac/eamusic/mid/musicxml/svip3/lrc/txt/json，省略表示不导出，render:true 未给 outputs 时写 WAV。音频共用一次混音，stems:true 另存第一音频格式的分轨。mode=mix/vocal/instrumental；vocalMode=guide/a2/off，guide 仅旋律导音。range 为绝对 tick，tracks 为轨名或 ID，仅限制音频。默认等待，wait:false 后 music_output job 或 cancel(jobId)。

核对 status、revision、delivery.scope/current/ready、files 和 errors。partial 保留已写成果；仅重新请求缺少的格式。分轨电平不含总推子，详情在 report；analysis:false 省略分段诊断。技术通过不代表人工认可。出现复制双轨、短音拖尾、频段冲突时，先核对乐器选择、奏法和配器，不靠加大总音量修复。
