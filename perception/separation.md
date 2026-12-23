# 离线双轨分离 · BS-RoFormer 12.9755

这是 `perception/worker.py` 使用的 Python 底层接口。它不启动应用、不搜索磁盘、不安装库或下载模型。主包已在 `models/separation` 提供 ViperX 1297，详见 [模型说明](../models/README.md)。正式宿主负责检查路径权限、把指定素材转成标准 WAV，并分配专用缓存目录。请自行核对录音使用授权。

## 模型范围

当前仅适配本机验证过的 `model_bs_roformer_ep_317_sdr_12.9755.ckpt`，639331213 字节，SHA-256：

```text
5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa
```

文件名不作为可信依据。指纹通过后才检查 ZIP 中的字节序及 677 个固定布局的浮点存储；直接读取原始张量，不运行 pickle、不解包到文件系统、不执行模型附带的代码。该文件内部 ZIP 前缀写着 `ep_181`，与外部文件名不同。未知 checkpoint、其他版本和 ONNX 均拒绝；“未适配”不代表文件必然损坏。

`probe(model, deep=False, device='auto')` 返回 `available`、`engine`、`requestedDevice`、`device`、`deviceName`、`acceleration`、`fallbackReason`、`message`、`inferenceTested`；通过时附 `sha256`。浅检核对权重身份和结构，并在请求加速时试算 CUDA 投影，不代表分离模型已运行。深检加载全部权重，并对 0.2 秒的双声道测试信号运行完整前向计算；检查形状、非有限值和异常幅度，不是分离质量评分。

`devices()` 实测可用设备。64 位 Windows 可通过系统 NVIDIA 驱动的 CUDA Driver API 在首个可见设备运行插件内固定的 FP32 投影与 GELU 激活内核，试算包括 JIT、分配、传输、执行及数值核对。无需 CUDA Toolkit、PyTorch 或另一个模型。`device='cuda'` 表示 **CUDA 投影 + CPU**，并非整个网络均在 GPU 上运行：FFT、注意力、归一化、掩码与拼接仍在 CPU。多个分块线程共用一套 GPU 缓冲，实际耗时受设备、内存带宽和并行度影响。两个后端可能存在浮点舍入差，不混用分块。

## 调用与恢复

```python
from separation import probe, separate

status = probe(model_path, deep=True)
if not status['available']:
    raise ValueError(status['message'])
result = separate(source_wav, model_path, cache_dir, progress,
                  {'device': 'auto', 'workers': 2, 'cancelFile': cancel_path})
```

传入绝对路径。原曲必须为非空、44.1 kHz、双声道 WAV（≤30 分钟）。保持源文件只读稳定；同一缓存任务应由单个宿主写入。推理使用插件自带的 Python、NumPy、SciPy 和 SoundFile。启动前设置 `OPENBLAS_NUM_THREADS=1`、`OMP_NUM_THREADS=1`，避免并行块之间争抢 BLAS 线程。

| 选项 | 默认及限制 |
| --- | --- |
| `device` | `auto` 默认，CUDA 不可用或驱动调用失败时报告 `fallbackReason`，从独立的 CPU 缓存重试。`cpu` 不试 CUDA；显式 `cuda` 不可用即报错，不静默切换。 |
| `reuseCache` | 默认 `true`，`false` 跳过已有块并重新计算。宿主另传 `sourceSha256` 校验实际标准化输入。 |
| `workers` | 底层默认 2，工作室默认最多 6，允许 1–6。按待算块数和 Windows 当前可用物理内存缩减，非 Windows 单路。全命中时为 0。 |
| `chunkFrames` | 默认 480，范围 40–600；每步 441 个样本，即 10 ms。短窗只适合快速测试，不保证同等质量。 |
| `overlapFrames` | 默认 72 或块宽的五分之一（取较小值），至少 1，最多块宽的一半；短尾会向前扩充上下文。 |
| `cancelFile` | 可选，出现即抛 `InterruptedError`。再次运行前由宿主清除取消标志或使用新的标志路径。 |

Windows 按需只读映射权重，缩小层内临时缓冲，不缩短分块或更换模型。模型身份和张量布局校验仍执行。开始推理前，在设备初始化和缓存核对后读取可用物理内存：低于 768 MiB 阻止新推理，768–1449 MiB 限为单路，1450 MiB 起允许两路，之后每多 480 MiB 才增加一路，仍受请求数和 CPU 数限制。并发预算不代表实测峰值或成功保证。监测与结果返回 `availableMiB`、`minimumMiB` 和 `memoryMode`（`blocked`、`low`、`normal`、`unknown`、`cached`）；无法查询时单路保守执行，全命中时跳过推理内存门槛。

`progress(fraction, label)` 仅在主线程调用，返回 `False` 或抛异常可中止。宿主接收 `telemetry(fraction, label, metrics)`；分离阶段 `completedChunks` 包含已复用块，`totalChunks` 是总块数，`speed` 是估算的音频秒/实际秒，`estimatedRemainingSeconds` 仅估算剩余分块推理、无进度证据时为 `null`。回退至 CPU 时按独立缓存重新估算进度。

缓存位于工作区的 `VocoMusic/分析缓存/分离`；同工作区跨工程复用，不扫描用户作品或导入外部分析。硬终止遗留的随机名 `.partial` 不参与恢复。指纹目录基于标准化源文件内容、模型摘要、算法和设备后端版本、窗口和重叠。每块在复用和拼接时另核对解码样本摘要、块标识、长度、输出校验和与有限值，损坏块单独重算；改变并发数不影响复用。成功块原子发布，输出也先写临时文件再逐个替换；**只有函数成功返回才可将一对结果视作完成**，不得根据目录里已有的 WAV 推断完成。宿主读取前后核对输出摘要，作品实际引用独立的分轨文件，不依赖缓存继续存在；手动传入的人声、伴奏和其他分析产物不会写进分离缓存。

`vocal`、`backing` 是绝对路径；同时返回 `frames`、`sampleRate`、`channels`、`duration`、`vocalPeak`、`backingPeak`、`engine`、`device`、`workers`、`chunks`、`reusedChunks`、`chunkFrames`、`overlapFrames`、`cacheKey`、`sourceSha256` 和 `modelSha256`。两路为等长双声道 32 位浮点 WAV，不归一化；伴奏取原曲减估计人声，峰值可能大于 1，转整数 PCM 前需检查电平。人声不区分主唱和和声，可能有残唱、漏音或串音。重构误差小仅说明相减与拼接正常，需另听开唱、密集段、重叠边界和尾音。CPU 非实时；整曲建议提交后台任务。

## 测试

在插件根目录运行：

```powershell
$env:OPENBLAS_NUM_THREADS='1'
& .\a2\runtime\python.exe -B .\perception\test_separation.py
```

维护源码的测试可通过 `VOCOMUSIC_TEST_BSR` 指定本地权重；没有文件时真实推理用例明确跳过。该用例运行浅检、深检及约 1 秒合成片段的多块 CPU 推理，再验证复用和重构；CUDA 通过自检时额外比较多块 CUDA 结果及设备间缓存隔离。其余用例用替代计算检查调度、回退、取消、坏块修复、指纹隔离和输入拒绝，不计为真实模型测试。
