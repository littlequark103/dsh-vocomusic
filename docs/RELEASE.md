## VocoMusic 0.27.1 · Windows x64 测试版

- 初装下载 `VocoMusic-0.27.1-win-x64.zip` 和 `VocoMusic-Sounds-0.27.0.zip`。已有 0.27.0 完整音源包的用户只更新主包。GitHub 的 Source code 不含运行时和权重，不能直接安装。
- 主包解压至新目录，在 DSH 添加其中的 `dsh-vocomusic`。音源包单独解压，在工作室「资源管理」中指向 `VocoMusic-Sounds`。详见附件 `Installation-zh-CN.md`，下载后请核对 `SHA256SUMS.txt`。
- 修复受限环境下 A2 版本查询；ViperX 按层映射权重并支持低内存单路推理；校正原版 Salamander 随机区间；调整部分新轨初始推子；钢琴弱八度候选可单独复核。
- 已在开发机完成解压联测。低内存调度使用模拟读数测试，仍需原机复测。请备份工程，勿覆盖旧版。
- 绮萱 2.7.0 免费提供，[原始来源](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0)，须阅读随包条款。随附 [OpenVPI 社区声码器](https://openvpi.github.io/vocoders/) 为 CC BY-NC-SA 4.0 非商业组件。模型、声库与采样分别适用各自许可，见主包及音源包内的说明。
