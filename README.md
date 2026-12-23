# VocoMusic

VocoMusic 是 DeepSeek Harness（DSH）的本地音乐工作室插件。你可以用自然语言写谱、编曲和调整中文歌声，也可以在钢琴卷帘里手动编辑。你和 AI 改的是同一份多轨工程，改完可以试听、比较版本或回到原稿。

## 试听

[《空一拍给你》伴奏（MP3，3:45）](docs/audio/kong-yi-pai-gei-ni.mp3)

这段伴奏由 GPT-6.3a 生成。全曲有七处所有乐器一起停一拍，第一次在开头约 3.3 秒。副歌回来时，留白也跟着回来。听到 1:30，八音盒又敲出了开头的节奏。

鼓组：[The Salamander Drumkit](https://sfzinstruments.github.io/drums/salamander/) · Alexander Holm · [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。[采样选用与处理说明](THIRD_PARTY_NOTICES.md)

## 安装

适用于 Windows x64，需安装兼容的 DeepSeek Harness（`^0.3.0-rc.3`）和 [Visual C++ x64 运行库](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist)。

从 [Releases](https://github.com/littlequark103/dsh-vocomusic/releases) 下载发行附件。GitHub 自动生成的 **Source code 不能直接安装**。

1. **安装主插件**（0.27.2，约 790 MiB）。把 `VocoMusic-0.27.2-win-x64.zip` 完整解压到固定目录。在 DSH「插件 → 添加插件」中选择解压后的 `dsh-vocomusic` 文件夹，按提示重启。
2. **按需添加乐器采样**。下载 `VocoMusic-Sounds-0.27.0.zip`（约 1.16 GiB），单独解压，在「音乐工作室 → 资源管理」中选择 `VocoMusic-Sounds` 文件夹。[音源来源与许可](THIRD_PARTY_NOTICES.md)
3. **开启音乐制作**。在新对话或已有对话中选择本地工作区，点击「音乐制作」。看到「音乐已开启」后，就可以直接说你想写什么，或从左侧栏打开「音乐工作室」。

如果你有更棒的音源，也可以指定自己的采样目录。这项功能还在测试中，配置时可以请 Agent 帮忙排查，遇到问题欢迎[提交 Issue](https://github.com/littlequark103/dsh-vocomusic/issues)。

[安装与升级说明](docs/Installation-zh-CN.md) · [文件校验值](docs/SHA256SUMS.txt) · [版本说明](docs/RELEASE.md)

## 使用示例

可以先让 AI 写一段伴奏：

> 写一段 8 小节的吉他、贝斯和鼓，4/4 拍，128 BPM。第 4 小节最后一拍所有乐器停下来，第 5 小节一起回来。导出 WAV 试听，保留可编辑工程。

听过之后，再试另一种处理：

> 保留原版，另做一版。空出来的那一拍只让贝斯接两个八分音符，吉他和鼓不动。把两版的第 3 到第 6 小节放在一起，先听原版。

也可以把「音乐工作室」当作简易的数字音频工作站（DAW）。在钢琴卷帘里写好旋律并保存，Agent 就能在同一份工程上接着做：

> 给我刚写的旋律配上和弦。保留旋律不动，另开一条钢琴轨，再告诉我为什么这样配。

## Agent 怎么和你一起写歌？

比如上面那句「只让贝斯接两个八分音符」，你可以在钢琴卷帘里选中那一拍，把选区发给 Agent。它能读到这段的音符和所在轨道，在原工程的副本上试改，导出同一段的前后两版给你听。你不需要写代码。

为了让 Agent 少花时间搬运音符和反复调用工具，VocoMusic 提供了几种专门的写谱和编辑方式：

- **用乐句写谱。** [Python 写谱 SDK](src/sdk/README.md) 可以把一段旋律写成 `Phrase`，把节奏单独写成 `Pattern`。比如让吉他在副歌里重复前奏的节奏，第二遍换和弦、改重音，就不用逐个重写音符。
- **一次试几种改法。** [Music Runtime](src/runtime/guide.md) 让 Agent 在一次调用里读谱、修改副本、渲染指定小节，再把两版调到相近的听感音量，方便比较。只想试一试，可以不改原稿。
- **保护你的手调。** 重新提交同一份 [SDK 乐谱](src/sdk/submit.md) 时，插件会对照上次提交的谱子、你当前的工程和 Agent 的新稿。你改了主唱、Agent 改了贝斯，两边的修改可以一起保留；如果修改冲突，插件会停下来，不覆盖当前工程。
- **按需查资料。** Agent 可以查询本机有哪些音源、哪些键能发声，也可以按主题查阅通用知识库。常用的编曲方法可以写成 Markdown，放进全局扩展知识库；只适用于当前工作区的咬字、配器和混音偏好，则可以放进 `VocoMusic/知识库` 。

## 对话模型和音频模型分别做什么？

你可以在 DSH 里选择支持工具调用的对话模型，让 Agent 理解你的要求、写谱和修改工程。VocoMusic 不绑定某一个对话模型。歌声合成、分离和扒谱则由主包里集成的专用模型在本机完成：

| 你想做的事         | 使用的模型                                        | 得到的结果                         |
| ------------- | -------------------------------------------- | ----------------------------- |
| 让写好的旋律唱出来     | 绮萱（DiffSinger）与 OpenVPI 的 PC-NSF-HiFiGAN 声码器 | 根据音符、歌词和演唱参数合成中文歌声            |
| 把一首歌里的人声和伴奏分开 | ViperX 训练的 BS-RoFormer 1297                  | 两条可分别试听的音频，不是每件乐器一个分轨         |
| 把钢琴或吉他录音变成乐谱  | Spotify Basic Pitch                          | 可试听、校对并加入工程的候选音符，复音和弱奏处建议人工复核 |

以上音频处理均支持本地 CPU，无需另装 Python 或 PyTorch。使用云端对话模型时，对话仍需联网。[查看随包模型与使用条件](src/models/README.md)

**洛天依需在外部合成。** VocoMusic 不提供洛天依声库或合成服务。请自行通过官方渠道获取网易云音乐·X Studio，在遵守其用户协议及歌手授权条款的前提下打开导出的 SVIP3 工程并合成歌声。用官方客户端从工程零点导出 WAV 干声，保留开头的静音，再将你有权使用的干声导入 VocoMusic，关联到对应人声轨，继续混音。

[工作室手册](src/README.md) · [歌声编辑](src/knowledge/voice.md) · [乐器扒谱](src/band/guide.md) · [工程导出](src/formats/README.md) · [开发指南](DEVELOPMENT.md)

## 作者的话

就目前而言，我觉得把整首歌都交给 AI，做出来的东西还是 AI slop，尤其是歌词。这也是我只放伴奏的原因。反复「抽卡」偶尔能抽到好结果，但我不太提倡这种写法。

如果你脑子里已经有一段旋律，只是不太懂乐理，或者正想学一点，可以来这里试试。自己写几小节，让 Agent 配上和弦，再换一种配法听听差别。

这个插件要改的地方还很多，欢迎[提 Issue](https://github.com/littlequark103/dsh-vocomusic/issues)！

## 许可与署名

VocoMusic 自有程序代码采用 [GPLv3](LICENSE)（GPL-3.0-only）。用插件创作的歌曲和工程不会仅因使用了插件就自动适用 GPLv3。请自行确认作品所用词曲、录音和其他素材的授权。声库、模型、采样和第三方引擎分别适用[各自的许可](THIRD_PARTY_NOTICES.md)。

[绮萱 2.7.0](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0) 随主包免费提供，使用前请阅读包内的声库使用须知。公开发布绮萱歌声时，请在明显位置注明「AI 合成歌声：绮萱（DiffSinger）」。

[OpenVPI 社区声码器](https://openvpi.github.io/vocoders/)权重为 CC BY-NC-SA 4.0 非商业组件，该许可本身不限制所合成音乐的商用。

如果 VocoMusic 帮你完成了一首歌，欢迎在作品简介或制作名单中加上下面这行。**这份致谢完全自愿**，不替代三方声库和采样要求的署名。

> 制作工具：VocoMusic · https://github.com/littlequark103/dsh-vocomusic


Copyright © 2026 littlequark103 and contributors.
