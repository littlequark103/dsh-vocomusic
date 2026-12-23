# VocoMusic · 第三方许可与署名

适用清单：**VocoMusic 0.27.2 Windows x64 主包**、**VocoMusic Sounds 0.27.0 音源包**。[发行文件校验值](docs/SHA256SUMS.txt)

[GPL-3.0-only](LICENSE) 适用于 VocoMusic 自有程序代码，不把独立的第三方软件、声库、模型或录音改授为 GPL。本页依据随包声明整理，用来查找原作者、使用条件和许可原文，不替代原文，也不是整包商用或再分发授权证明。

## 发布音乐时怎么署名？

- **工具致谢，自愿**：欢迎写「制作工具：VocoMusic · https://github.com/littlequark103/dsh-vocomusic」。不写也可以，不影响使用、导出、发表或商用。这不是 GPL 的附加条件。
- **声库及采样，按实际使用核对**：例如公开发布绮萱合成的歌声，请在明显位置注明「AI 合成歌声：绮萱（DiffSinger）」。若公开分享使用其唱法模型输出的参数、工程或转换成果，也须按原条款标注。使用其他声库或录音时，请写实际来源。
- **软件许可不替代作品授权**：仅使用插件不使歌曲或工程自动适用 GPL。涉及他人词曲、录音、翻唱、改编、立绘或其他素材时，需另行确认相应权利。不要把工具或采样作者列为歌曲创作者或暗示其背书。

## 乐器采样 · VocoMusic Sounds 0.27.0

以下按音源包的 `记录/音源清单.json` 分组，共 9 个来源键、47 个主映射。数量是映射数，不是乐器或录音数。原始链接、逐条记录与改动见音源包根目录的 `署名与许可.md` 及各音源目录中的原始声明。

| 来源键 | 映射数 | 来源、作者与处理 | 许可 |
| --- | ---: | --- | --- |
| `melodica` | 1 | [Hohner Melodica](https://freesound.org/people/fese/packs/1425/) · fese。SFZ 调整起音、校音、键位和包络，未改写原始 WAV。 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `jingperc` | 5 | [QMUL-BeijingOperaPercussion](https://freesound.org/people/ajaysm/packs/14056/) · ajaysm；演奏 Ying Wan（London Jing Kun Opera Association），录音 Mi Tian，Queen Mary University of London，2013。JingPerc 有裁切、低切、淡化、增益、格式与键位处理。 | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| `salamander` | 1 | [The Salamander Drumkit](https://sfzinstruments.github.io/drums/salamander/) · Alexander Holm。选取 ALL 映射和 OH 采样。0.27.1 对原版映射中的两处随机区间作运行时校正，不改原文件。 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| `black-green` | 11 | [Black And Green Guitars 1.000](https://github.com/sfzinstruments/karoryfer.black-and-green-guitars) · © 2022 Karoryfer Lecolds；Brian Wood 录音。Green、Black 及组合奏法。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `accordion` | 1 | [FreePats Button Accordion HN](https://freepats.zenvoid.org/) · Jeff Stauffer 录音，Piotr Barz 协助，michael02022 处理与建库。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `piano` | 1 | [Meta Piano](https://github.com/facebookincubator/Meta-open-sound/tree/514c926efecdb3c7812bf00eedf8e5c8d61dd681/systems/instruments/meta-piano) · Meta Creative Audio。352 份采样转 48 kHz / 24 bit FLAC，转码前降低 1 dB，在 SFZ 补回并更新路径。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `steel` | 1 | [Meta Steel Guitar](https://github.com/facebookincubator/Meta-open-sound/tree/514c926efecdb3c7812bf00eedf8e5c8d61dd681/systems/instruments/meta-steel-guitar) · Meta Creative Audio。原版 Ogg Vorbis。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `xsxb` | 17 | [XSXB-Band-Samples](https://github.com/sparklecatta-lang/XSXB-Band-Samples/blob/4ce222ecff5f6f1e38470b1e8b22eb31b1a3a040/README.md) · 像素小宝（sparklecatta-lang）。[古筝录音 Pufermufin](https://freesound.org/people/Pufermufin/sounds/396868/)、[VSCO-2-CE](https://github.com/sgossner/VSCO-2-CE) 双簧管和 [VCSL](https://github.com/sgossner/VCSL) 竖笛；后两者模拟唢呐和箫。另附单奏法和均衡映射。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `gfunk` | 9 | [XSXB-Band-Samples](https://github.com/sparklecatta-lang/XSXB-Band-Samples/blob/4ce222ecff5f6f1e38470b1e8b22eb31b1a3a040/README.md) · 像素小宝。G-Funk Bass、Lead 原版及 7 个单奏法映射，保留原采样与循环点。 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

对需要署名的采样，按许可保留作者、作品名、来源、许可链接及适用的修改说明。分发 Salamander 改编物时还须核对相同方式共享条件；不能仅凭使用了鼓组就断言整首歌必须或一定不必相同方式共享。CC0 本身不要求署名，仍欢迎致谢作者。

## 声库、声码器和模型权重

| 资源 | 来源与许可 | 使用或再分发注意事项 |
| --- | --- | --- |
| 绮萱 2.7.0 | 绮萱 DiffSinger 制作组；[免费获取原版](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0)。独立声库条款，使用前请阅读主包 `models/voices/qixuan-2.7.0/Terms_of_Use.zh-CN.pdf`。 | 允许在条款范围内制作、发行商业音乐。不得直接或间接售卖声库、拆分分发或擅改权重。再分发须完整保留原版须知、模型及人物图，明确告知免费并提醒阅读。训练、网络服务及画师不伊子的立绘另有限制。 |
| PC-NSF-HiFiGAN 2025.02 | [OpenVPI Team / DiffSinger Community](https://openvpi.github.io/vocoders/) · [CC BY-NC-SA 4.0](src/models/licenses/CC-BY-NC-SA-4.0.txt) · [下载](https://github.com/openvpi/vocoders/releases/tag/pc-nsf-hifigan-44.1k-hop512-128bin-2025.02) · [完整致谢](src/models/voices/vocoder/NOTICE.zh-CN.txt) | 权重为非商业组件。发布方明确此许可本身不限制合成或制作商业作品。分发须附协议、来源署名与项目链接或完整贡献名单；与付费产品捆绑或自动下载时，另按上游要求在购买或订阅前告知。 |
| Basic Pitch 0.4.0 ONNX | Copyright 2022 Spotify AB · [上游项目](https://github.com/spotify/basic-pitch/tree/v0.4.0) · [Apache-2.0](src/models/band/LICENSE) · [NOTICE](src/models/band/NOTICE) | 按原项目随附许可和声明，保留版权与必要的修改说明；商业渠道分发前复核权重条件。 |
| BS-RoFormer 1297 | ViperX · [权重来源](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models) · [随包说明](src/models/licenses/ViperX-MIT.txt) | **上游授权依据待核。** 当前 MIT 标注来自发行方确认，非作者提供的原始许可文件。不能根据 UVR 软件许可推定权重许可；公开分发前应取得并归档适用于该权重的依据，否则不随公开包分发。 |

## 引擎与运行库

以下列出主要许可；各组件内的其他依赖、例外、源码和构建说明仍须一并查阅。表中链接指向仓库中保留的声明，配套源码归档及运行库原始许可证在主包对应目录。

| 随包组件 | 主要许可与出处 |
| --- | --- |
| FFmpeg 8.1.4 / LAME 3.100 | 音频版 FFmpeg：LGPL-2.1-or-later；LAME 编码库：GNU Library GPL 第 2 版或以后。保留原始声明、完整对应源码及构建脚本。[FFmpeg / LAME 声明](src/render/ffmpeg-win64/NOTICE.txt) |
| FluidSynth 2.6.1 / libsndfile 1.2.2 | 两者均为 LGPL-2.1-or-later。保留许可目录与对应源码归档。GCEM、Signalsmith 等构建依赖适用各自条款。[组件许可与重建说明](src/sound/fluid-win64/NOTICES.txt) |
| sfizz 1.2.3 | sfizz 主库为 BSD-2-Clause；并不涵盖所有内嵌依赖。独立宿主 `voco-sfizz` 与上游 DLL 区分。Cephes、Faust 等范围见[详细声明及待核事项](src/sound/sfizz-win64/NOTICES.txt)。 |
| CPython 3.12.10 | PSF 及随附软件各自许可。保留随包 `a2/runtime/LICENSE.txt` 和[便携运行时声明](src/a2/runtime/NOTICES.md)。 |
| NumPy 2.3.5、SciPy 1.18.1、ONNX Runtime 1.32.0 | NumPy、SciPy 主许可 BSD-3-Clause；ONNX Runtime 主许可 MIT。各自附带组件适用独立条款。[版本与许可文件索引](src/a2/runtime/NOTICES.md) |
| SoundFile 0.14.0 | Python 封装 BSD-3-Clause。随包替换的 libsndfile 同上；其余依赖见[运行库说明](src/a2/runtime/NOTICES.md)。 |
| PyYAML、pypinyin、cffi、flatbuffers | 分别为 MIT、MIT、MIT-0、Apache-2.0。[详细版本与原文位置](src/a2/runtime/NOTICES.md) |
| packaging、protobuf、pycparser、typing_extensions | 分别为 Apache-2.0 或 BSD-2-Clause、BSD-3-Clause、BSD-3-Clause、PSF-2.0。[详细版本与原文位置](src/a2/runtime/NOTICES.md) |

## 再分发检查

分发软件时，须区分 VocoMusic 程序与独立资源。保留各自的许可、版权、免责及修改声明，并按适用条款提供对应源码、构建资料或获取途径。许可不明的部分应先核实或移除。不要用这份索引替代原始许可文件。

本清单不授权外部宿主、用户自行添加的声库、商业乐器、X Studio 或 Demucs 预训练权重。它们不在上述两份分发包中。
