## VocoMusic 0.27.2 · Windows x64 测试版

在 DeepSeek Harness 中用自然语言写谱、编曲，再在钢琴卷帘和混音台上接着修改同一份工程。

### 真实音源监听与混音台

- 选择「跟随编辑」播放时，乐器沿用正式导出的音源、预设、音箱和效果链。首次播放或换音源时需要准备分轨，之后按需读取缓存。裸键和未落谱的新音仍用于提示音高。
- 调整音量和声像时可直接听到变化，保存后重新核对整曲峰值。静音、独奏或修改乐谱时可能短暂缓冲。
- 每轨和总线的推子右侧新增左右声道电平条。柱条显示 RMS，横线显示近期峰值，顶部红灯表示达到 0 dBFS。固定录音不显示各轨电平。
- 无需为监听和电平表另装依赖。SVIP3 导出方式不变。

### 下载与安装

1. 主插件 `VocoMusic-0.27.2-win-x64.zip`：完整解压到固定目录。在 DSH「插件 → 添加插件」选择 `dsh-vocomusic`，按提示重启。不要用 GitHub 自动生成的 Source code 安装。
2. 可选音源包 `VocoMusic-Sounds-0.27.0.zip`：单独解压，在「音乐工作室 → 资源管理」选择 `VocoMusic-Sounds`。
3. 详细步骤见 `Installation-zh-CN.md`，两个压缩包的校验值见 `SHA256SUMS.txt`。

### 许可与署名

自有程序代码采用 GPL-3.0-only，使用插件创作的歌曲不会因此自动适用 GPL。工具致谢完全自愿，不能替代第三方署名要求。

[绮萱 2.7.0](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0) 随包免费提供，使用前请阅读声库使用须知。公开发布绮萱歌声时，请注明「AI 合成歌声：绮萱（DiffSinger）」。[OpenVPI 社区声码器](https://openvpi.github.io/vocoders/) 权重为 CC BY-NC-SA 4.0 非商业组件。各项授权和再分发限制见主包内的 `THIRD_PARTY_NOTICES.md` 及各组件原始条款。
