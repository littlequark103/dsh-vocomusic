# VocoMusic

DeepSeek Harness 的本地音乐工作室。用自然语言写谱、编曲和调整中文歌声，也可以在钢琴卷帘里手动改音符，再让 Agent 只修改指定片段。工程可保存、对照版本和继续编辑。

**Windows x64 · 0.27.1 测试版**　[安装与升级](src/安装与许可.md) · [工作室手册](src/README.md) · [版本说明](docs/RELEASE.md) · [开发指南](DEVELOPMENT.md)

## 安装

请从 [Releases](https://github.com/littlequark103/dsh-vocomusic/releases) 获取 **主插件**，不要把 GitHub 自动生成的 Source code 或本仓库根目录作为 DSH 插件安装。尚未发布的草稿仅限有权限的维护者访问。

1. **主包**：将 `VocoMusic-0.27.1-win-x64.zip` 解压到新目录。在 DSH「插件 → 添加插件」选择其中的 `dsh-vocomusic`，按提示重启。
2. **真实乐器采样**：另解压 `VocoMusic-Sounds-0.27.0.zip`，在工作室「资源管理」选择 `VocoMusic-Sounds` 文件夹。已安装完整音源包的用户无需重复下载。
3. **校验与许可**：[SHA-256 清单](docs/SHA256SUMS.txt) · [模型来源与使用条件](src/models/README.md)。绮萱声库免费提供，请阅读主包内使用须知；OpenVPI 社区声码器是独立的非商业组件。

## 开始创作

在本地会话中开启「音乐制作」，试着输入：

> 写一段 8 小节的钢琴和贝斯伴奏，让绮萱在第 3 小节进入。先导出一版试听，保留可编辑工程。

> 保留其他轨道，只把最后一个字缩短半拍，下一句不要提前。给我同一句修改前后的试听。

| 想做什么 | 从这里开始 |
| --- | --- |
| 编曲、音符与演唱精修 | [Agent 工作台](src/studio.md) · [写谱 SDK](src/sdk/quick.md) |
| 从音频提取人声、伴奏或钢琴候选 | [双轨分离](src/perception/separation.md) · [乐器扒谱](src/band/guide.md) |
| 自动处理乐句、比较修订或交接工程 | [Music Runtime](src/runtime/guide.md) · [工程格式与边界](src/formats/README.md) |

## 代码导航

| 目录 | 内容 |
| --- | --- |
| [src](src/) | 插件入口、乐谱工程、音频引擎、编辑器与知识库 |
| [tests](tests/) | 宿主、各模块和历史兼容性测试 |
| [scripts](scripts/) | 布局组装、客户端构建和发行校验 |
| [docs](docs/) | 版本说明、校验清单 |

开发者可先运行 `python scripts/build.py`。无需下载模型即可检查客户端构建、宿主入口和基础测试。[完整构建与测试](DEVELOPMENT.md)
