# VocoMusic A2 · 独立歌声引擎

插件自带谱面时钟、中文发音、逐音素分帧、手绘参数、ONNX CPU 推理及 WAV 输出代码。无需旧版桌面程序、外部推理脚本、OpenUtau、VST 或采样播放器。Windows x64 包内含便携 Python 3.12.10 与推理依赖，模型独立。原始模型 44.1 kHz、512 帧移、128 mel，输出 48 kHz 单声道 24 位 PCM。

## 本机安装

0.27 主包提供完整绮萱与声码器，见[默认模型与条款](../models/README.md)。下列目录只用于外部自选资源，不必把内置文件再复制过去。

无需创建虚拟环境。模型默认根为 `D:/vocomusic/声库`，可在「资源管理 → DiffSinger 声库添加向导」另指定本机目录。可直接在根内按下方标准名称放置已授权的完整声库，或在任意本机目录单独登记。单独登记优先；解除后仍可发现模型根下的标准声库。详见 [歌手添加指南](banks.md)、[运行环境与许可](runtime/NOTICES.md)。

```text
  声库/
    qixuan-2.7.0/                完整原版，目录内直接有 dsconfig.yaml 和中文协议
    beike-0.6.0/                 可选，保留原始 README 和完整文件
    vocoder/                     保留 OpenVPI 声明和致谢
      pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx
```

在插件根目录验证随包环境。高级路径的 A2 覆盖只为旧 `runtime/Scripts/python.exe` 布局保留，留空即可用随包引擎。验证解释器不代表已安装模型。

```powershell
& .\a2\runtime\python.exe -I -B -X utf8 render/voice_editor.py check
```

在「环境与依赖 → 运行自检」查看实际 Python、ONNX Runtime 和科学计算库版本。插件还会检查解释器及引擎源码指纹，不同构建即使版本名相同也可能不匹配。维护者变更构建或源码时须核验来源、检查差异并复测，再更新 host.js 中对应 SHA-256（Python 源文件统一 LF）。不要跳过校验，也不要用项目携带的解释器。程序按需读所选歌手，不要求同时装两套声库。自检不推理，真实歌声需要配置至少一个受支持的完整声库及匹配的声码器。

## 开发验证

`render/voice_editor.py` 是固定命令行入口，使用隔离模式 `-I -B -X utf8`，`check` 检查依赖；`info MODELS INPUT OUTPUT` 输入单轨 JSON，输出字典建议；`render MODELS INPUT OUTPUT` 输入 version=1 工程 JSON，含一条 id 为 `lead` 的歌声轨，输出新 WAV。所有路径均为本机绝对路径。`a2/core.py` 保留原有分句和变速时钟，`inference.py` 使用原始八个 CPU 会话，直接使用谱面指定的时长和音高，不以模型预测覆盖手调。`resources.py` 按歌手验证原始文件和声码器，`qixuan.py` 只包含校验摘要，不包含声库。不同推理批次有随机差异；渲染时模型校验先于分句缓存。`refresh:true` 强制不读写分句缓存。

## 分发边界

单独发布 A2 源码时不包括 Python 运行目录、第三方二进制、模型、录音、安装配置或缓存。按各自条款另行获取：[绮萱 2.7.0](https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0)、[贝壳](https://singularityds.top/)、[OpenVPI 社区声码器](https://openvpi.github.io/vocoders/)。绮萱请完整保留原版并阅读中文使用须知；贝壳为第三方声库，未经授权不捆绑；声码器权重按 CC BY-NC-SA 4.0 许可，保留声明、许可和完整致谢。免费开源代码不改变这些资源的授权。
