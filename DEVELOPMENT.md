# 从源码构建 VocoMusic 0.27.1

这里保存的是插件代码和测试，不是完整安装包。Windows x64 使用者请在 [Releases](https://github.com/littlequark103/dsh-vocomusic/releases) 选择主包和音源包，不要把 GitHub 自动生成的 Source code 压缩包当作安装包。草稿只能由有权限的维护者查看。

## 本地开发

使用 Node.js 24、Python 3.12 或更高版本，从仓库根运行。无需 `npm install`。如果 Node 不在 PATH 中，给下面任一命令添加 `--node "Node 可执行文件路径"`。保留原始换行符：部分脚本及资源清单按字节校验。

```powershell
# 快速检查：可直接在不带模型的源码副本运行
python scripts/build.py

# 完整 Node 回归、SDK 与 Windows 音频引擎测试：需要同版原始主包
$bundle = '..\VocoMusic-0.27.1-win-x64.zip'
python scripts/build.py --bundle $bundle --full --engines

# 构建可安装的主插件目录。目标必须尚不存在，避免覆盖旧工程或安装目录
python scripts/build.py --bundle $bundle --stage dist/dsh-vocomusic
```

`--bundle` 先核对 [SHA-256](docs/SHA256SUMS.txt)，只从主包取清单中的运行时、模型和原生组件，不复用旧版宿主代码或生成的客户端。全程不下载依赖。`--full` 运行 Node 测试和 Python SDK 测试；`--engines` 用主包解释器运行扒谱、分离、可视化和歌声单元测试。个别测试需要自行准备的外部资源，缺失时会跳过。需要完整的安装目录时才用 `--stage`。旧音源包按[安装指南](src/安装与许可.md)单独部署。

## 开发目录与运行目录

根目录是开发工作区，不是可加载的 DSH 插件。真正的插件清单为 [src/package.json](src/package.json)。仓库分组和运行时相对路径由 [scripts/build.py](scripts/build.py) 对应，`jsconfig.json` 的 `rootDirs` 为编辑器提供同样的虚拟根。**不要在源码目录直接执行插件入口或裸跑测试**，旧手册里的直接命令仅适用于已组装的开发树。

| 开发位置 | 内容 | 组装后位置 |
| --- | --- | --- |
| [src/core](src/core/) | 工程、音符、版本、演唱表现与手调保护 | 插件根 |
| [src/agent](src/agent/) | Agent 工具、查询、测量和交接 | 插件根 |
| [src/production](src/production/) | 素材、准备、制作、预检和成品记录 | 插件根 |
| [src/resources](src/resources/) | 安装路径、资源库与依赖检查 | 插件根 |
| [src/index.js](src/index.js)、`src/` 下其他模块 | DSH 入口、音频引擎、界面、文档等 | 去掉 `src/` 前缀，保留子目录 |
| [tests/host](tests/host/)、[tests/regression](tests/regression/) | 宿主集成和历史回归 | 临时开发树根，不发行 |
| `tests/<模块>` | 与模块同名的测试组 | 临时开发树对应模块，不发行 |
| [scripts](scripts/) | 构建与资源准备 | 临时开发树根，仅清单中的脚本随包 |

组装时按插件清单取文件，不改写源码中的相对导入和哈希。举例：`src/core/workspace.js` 引用 `./delivery.js`，实现位于 `src/agent/delivery.js`，两者运行时在同一层。新增文件必须在清单登记运行路径；同名冲突或缺失会中止构建。`client.js` 由 [客户端构建脚本](scripts/build.mjs) 从界面模块生成，不提交生成物。脚本使用独立临时目录，测试结束自动释放，发行内容由 [白名单脚本](scripts/stage-release.mjs) 再校验。

## 授权范围

本仓库尚未对自有代码指定公开开源许可证。第三方代码、模型、音源的许可各自独立。详见[模型与授权范围](src/models/README.md)、[运行时声明](src/a2/runtime/NOTICES.md)、[FFmpeg](src/render/ffmpeg-win64/NOTICE.txt)、[FluidSynth](src/sound/fluid-win64/NOTICES.txt)、[sfizz](src/sound/sfizz-win64/NOTICES.txt) 及对应发行附件中的原版条款与配套源码。公开再分发前需完成权重、声库及音源的许可复核。
