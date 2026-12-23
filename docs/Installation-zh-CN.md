# VocoMusic 0.27.2 · Windows x64 安装指南

主插件为 `VocoMusic-0.27.2-win-x64.zip`。需要配套乐器采样时，另下载 `VocoMusic-Sounds-0.27.0.zip`。两个包独立安装。

## 先核对下载文件

需要 Windows x64、DeepSeek Harness（`^0.3.0-rc.3`）和 [Visual C++ x64 运行库](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist)。GitHub 的 Source code 不含完整运行时和模型，不能直接安装。

在下载目录打开 PowerShell，运行下列命令，把每个文件的 Hash 与同版 `SHA256SUMS.txt` 逐一对照。没下载音源包就跳过第二条。

```powershell
Get-FileHash -Algorithm SHA256 .\VocoMusic-0.27.2-win-x64.zip | Format-List
Get-FileHash -Algorithm SHA256 .\VocoMusic-Sounds-0.27.0.zip | Format-List
```

## 安装

1. **主插件**：完整解压到新的、固定的本机目录。在 DSH「插件 → 添加插件」中选择直接含 `package.json` 的 `dsh-vocomusic` 文件夹。按提示重启，不要同时启用两个副本。
2. **可选乐器采样**：单独解压音源包。在「音乐工作室 → 资源管理」中选择直接含 `采样` 和 `记录` 的 `VocoMusic-Sounds` 文件夹，保存并重新扫描。音源包不是插件。
3. **开始创作**：在对话中选择本地工作区，点击「音乐制作」。看到「音乐已开启」后，从左侧栏打开「音乐工作室」，按提示初始化工作区。可以先写几小节试听，确认工程可以保存和重开。

## 首次使用

- 在工作室中确认版本为 0.27.2。播放来源选「跟随编辑」，首次播放或更换音源时请等待分轨准备完成。乐器与导出使用同一渲染器；裸键和未落谱的新音仅提示音高。
- 打开混音台，推子右侧的左右声道电平条显示 RMS，横线保持近期峰值，顶部红灯表示达到 0 dBFS。播放固定录音时不显示分轨电平。
- 主包支持本地绮萱合成、人声与伴奏分离、单音频扒谱，无需另装 Python 或 PyTorch。六轨分离环境、X Studio 和商业乐器不随包提供。
- Windows 双轨分离启动时要求至少 768 MiB 可用物理内存，低于 1450 MiB 自动单路运行。此门槛不保证一定成功。内存不足时请先释放内存，保留原工程重试。
- 首次安装时，DSH 可能需要联网解析依赖。计划离线使用时，先在目标电脑上完成安装、重启和发声测试。使用云端对话模型仍需联网。

## 许可

VocoMusic 自有程序代码采用 GPL-3.0-only。主包根目录附 `LICENSE` 和 `THIRD_PARTY_NOTICES.md`。音源包的采样许可见包内 `署名与许可.md`。

[绮萱 2.7.0](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0) 免费提供，请先阅读主包内 `models/voices/qixuan-2.7.0/Terms_of_Use.zh-CN.pdf`。公开发布绮萱歌声时请注明「AI 合成歌声：绮萱（DiffSinger）」。[OpenVPI 社区声码器](https://openvpi.github.io/vocoders/) 权重为 CC BY-NC-SA 4.0 非商业组件。请按实际使用的声库、模型和素材分别核对许可。
