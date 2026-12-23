## VocoMusic 0.27.1 · Windows x64 测试版（打包修订 r2）

**已安装 0.27.1 的用户无需重装。** r2 补入 GPLv3 全文和第三方许可索引，更新安装说明。插件功能、引擎和模型未变，工作室仍显示 0.27.1。

### 下载与安装

1. 主插件 `VocoMusic-0.27.1-r2-win-x64.zip`：备份工程，完整解压到新目录。在 DSH「插件 → 添加插件」选择 `dsh-vocomusic`。不要用 GitHub 自动生成的 Source code 安装。
2. 可选音源包 `VocoMusic-Sounds-0.27.0.zip`：单独解压，在「音乐工作室 → 资源管理」选择 `VocoMusic-Sounds`。已有这版音源包无需重复下载。
3. 详细步骤见 `Installation-zh-CN.md`，两个压缩包的校验值见 `SHA256SUMS.txt`。

### 从 0.27.0 升级

- 修复受限环境下的 A2 版本查询。ViperX 按层加载权重，低内存时可切换到单路推理。低内存调度使用模拟读数测试，仍需在实际低内存设备上复测。
- 校正原版 Salamander 鼓组的随机区间，调整部分新轨的初始推子。钢琴转谱时可单独复核疑似八度音。

### 许可与署名

自有程序代码采用 GPL-3.0-only，使用插件创作的歌曲不会因此自动适用 GPL。工具致谢完全自愿，不能替代第三方署名要求。

[绮萱 2.7.0](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0) 随包免费提供，使用前请阅读声库使用须知。公开发布绮萱歌声时，请注明「AI 合成歌声：绮萱（DiffSinger）」。[OpenVPI 社区声码器](https://openvpi.github.io/vocoders/) 权重为 CC BY-NC-SA 4.0 非商业组件。各项授权和再分发限制见主包内的 `THIRD_PARTY_NOTICES.md` 及各组件原始条款。
