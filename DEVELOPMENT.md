# 从源码构建 VocoMusic 0.27.1

这里保存的是插件代码和测试，不是完整安装包。Windows x64 使用者请在 [Releases](https://github.com/littlequark103/dsh-vocomusic/releases) 选择主包和音源包，不要把 GitHub 自动生成的 Source code 压缩包当作安装包。草稿只能由有权限的维护者查看。

## 本地开发

1. 准备现代 Node.js（建议 22 或更高）、Python 3.12 和 Git。保留仓库的原始换行符，代码与资源清单有字节级校验。
2. 基础客户端语法检查：`node build.mjs --check`。无模型时可运行 `node --test compact26.test.mjs shell/cover.test.mjs`。
3. 如需完整测试或重新打包，先核对同版主包的 SHA-256。只在干净的本地开发副本中，从主包的 `dsh-vocomusic` 目录补齐 `a2/runtime`、`models`、`sound/fluid-win64`、`render/ffmpeg-win64`，以及 `sound/sfizz-win64` 下的 `sfizz.dll` 和 `voco-sfizz.exe`。不要用旧版主包覆盖开发源码，不要提交这些二进制资源。音源包按[安装指南](安装与许可.md)独立部署。可选的外部模型、商业软件与私人样本不属于本仓库。
4. 运行 `node build.mjs`，再用 `node stage-release.mjs ../vocomusic-stage` 输出到尚不存在的目录。此脚本校验随包组件指纹并按白名单暂存，不会下载资源。不要打包整个开发目录。

## 授权范围

本仓库尚未对自有代码指定公开开源许可证。第三方代码、模型、音源的许可各自独立。详见[模型与授权范围](models/README.md)、[运行时声明](a2/runtime/NOTICES.md)、[FFmpeg](render/ffmpeg-win64/NOTICE.txt)、[FluidSynth](sound/fluid-win64/NOTICES.txt)、[sfizz](sound/sfizz-win64/NOTICES.txt) 及对应发行附件中的原版条款与配套源码。公开再分发前需完成权重、声库及音源的许可复核。
