# 音乐可视化｜用同一时间窗解决一个疑点

用 `music_analyze visualize`，按实际工程或分析结果选择数据源。例：`view:"vocal-pitch", rangeSeconds:[17,35]` 查看 17 至 35 秒，不是 tick。优先看一句及前后气口，不从全曲缩略图估计单字时值。读取实际生成的图和图例，缺数据的图层不当成零值。

- `phrase-review` / `word-review`：用 options.rangeSeconds 放大指定片段，或 `music_inspect inspectPhrase` 按歌词定位并传 options.visualize:true。重测后只看未导入候选可用 visualize 的 options.candidateOnly:true，不同时传 track。
- `vocal-pitch`：看稳定音高、起音滑入、尾音和低置信度区。F0 短暂消失可能是辅音，并非一定漏字。
- `spectrogram`：需要对应 WAV。看倍频间距、齿音和字头；最亮的谐波不一定是基频，先区分叠唱与错八度。
- `lyrics-beats`：核对第一句、弱起、重音和重复副歌有无整体漂移。不要让歌词时间戳替代录音证据。
- `notes`：查一字多音、重叠、休止和异常跳进；`arrangement` 看全曲各轨进出和密度，不能据此判断混音音量。
- `compare`：有可比旧版本时对齐同一时段，检查目标外是否也被修改。不同起点或速度图先校准。

发现疑点后记录轨道、时间和歌词，回到 `locate`、`read` 查实际音符再动手。图像不能代替听评，也不能单独证明声库身份。
