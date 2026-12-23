# 调教｜先听句法，再选一个动作

先用 `music_compose locate` 找歌词和出现次数，再 `read` 确认主字、延音、前后气口及手调。`music_vocal diagnose` 用于找候选，不是审美裁决。先修错误读音和音符重叠，再做曲线；未解决的错八度不能靠夸张弯音掩盖。

**局部试改。** 在当前 `id`、`revision` 上，用 `music_vocal ornament` 指定 `track`、真实 `noteId`，如 `type:"scoop", depthCents:65, durationMs:90, previewOnly:true`。这是一次轻滑入的试值，不是整首歌的模板。短音应留出稳定韵腹，不给每个音都加滑音。连音先看前音怎样结束，长音颤动要有进入和结束。

**乐句试改。** `express` 可按 `track`、`lyric`、`occurrence` 定位；试 `expression:{onset:"soft",vibrato:"late",release:"falling",intensity:0.7}`。先预览影响和跳过项，核对后再提交。尊重锁、手调和导入标记；已有弯音叠加后检查边界是否突跳。`adaptSinger` 提出音区候选；不默认升八度或更换歌手。

比较同一句前后版本，听字头是否清楚、句尾是否抢下一句、人物是否仍可辨。导音只查音高和节奏，不能证明真实歌手的发音、音色或断声情况。见 `vocal`、`voice`、`verification`。
