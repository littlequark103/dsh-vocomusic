"""Offline, pinned HTDemucs 6s and Basic Pitch adapters. No downloads or imports from model paths."""
from contextlib import ExitStack
from fractions import Fraction
import hashlib
import io
import math
import os
from pathlib import Path
import tempfile

WEIGHTS_SHA256 = '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd'
ONNX_SHA256 = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'
STEMS = ('drums', 'bass', 'other', 'vocals', 'guitar', 'piano')
SR = 44100
BP_RATE, WINDOW, HOP, TRIM = 22050, 43844, 256, 15
STEP = WINDOW - 2 * TRIM * HOP
OUTPUTS = ('note', 'onset', 'contour')
BP_NODES = ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2', 'StatefulPartitionedCall:0']


def _check_device(device):
    if device not in ('cpu', 'auto', 'cuda'):
        raise ValueError('device 仅支持 auto / cpu / cuda')


def _verified(path, size, digest):
    if not path:
        raise ValueError('未配置本地模型')
    p = Path(path)
    if not p.is_file() or p.stat().st_size != size:
        raise ValueError(f'{p.name} 文件缺失或大小不匹配')
    # Inference must consume these same bytes, not reopen a potentially changed file.
    with p.open('rb') as f:
        data = f.read(size + 1)
    if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'{p.name} SHA-256 不匹配，拒绝加载')
    return data


def _progress(callback, value, label):
    if callback is not None:
        callback(float(value), label)


def _choose(device, check_cuda):
    _check_device(device)
    if device == 'cpu':
        return 'cpu', None
    try:
        check_cuda()
        return 'cuda', None
    except Exception as exc:
        if device == 'cuda':
            raise RuntimeError(f'CUDA 不可用：{exc}') from exc
        return 'cpu', str(exc)[:300]


def _demucs(weights, device, deep):
    data = _verified(weights, 54996327, WEIGHTS_SHA256)
    import torch
    import soundfile  # noqa: F401 -- required by separate()
    import numpy  # noqa: F401
    from demucs.htdemucs import HTDemucs

    def cuda_check():
        if not torch.cuda.is_available():
            raise RuntimeError(f'PyTorch {torch.__version__} 没有可用的 CUDA 设备')
        if (torch.ones(2, 2, device='cuda') @ torch.ones(2, 2, device='cuda'))[0, 0].item() != 2:
            raise RuntimeError('CUDA 张量试算失败')

    actual, reason = _choose(device, cuda_check)
    info = dict(available=True, engine='htdemucs_6s', device=actual, fallbackReason=reason,
                sha256=WEIGHTS_SHA256, torch=str(torch.__version__), inferenceTested=False)
    if not deep:
        return info, None
    if torch.get_num_threads() > 10:
        torch.set_num_threads(10)
    with torch.serialization.safe_globals([Fraction, HTDemucs]):
        package = torch.load(io.BytesIO(data), weights_only=True, map_location='cpu')
    if package.get('klass') is not HTDemucs or package['args']:
        raise ValueError('HTDemucs 模型类型不符')
    model = HTDemucs(**package['kwargs'])
    model.load_state_dict(package['state'], strict=True)
    if (tuple(model.sources) != STEMS or model.samplerate != SR or model.audio_channels != 2
            or model.segment != Fraction(39, 5)):
        raise ValueError('HTDemucs 声部、采样率或分段长度不符')
    model.eval()
    try:
        model.to(actual)
    except RuntimeError as exc:
        if device != 'auto' or actual != 'cuda':
            raise
        model.cpu()
        info.update(device='cpu', fallbackReason=str(exc)[:300])
    return info, model


def _predict(model, x, info, requested):
    import torch
    with torch.inference_mode():
        data = torch.from_numpy(x.T.copy())[None]
        try:
            y = model(data.to(info['device'])).cpu()
        except RuntimeError as exc:
            if requested != 'auto' or info['device'] != 'cuda':
                raise
            model.cpu()
            info.update(device='cpu', fallbackReason=str(exc)[:300])
            y = model(data).cpu()
        if y.shape != (1, 6, 2, len(x)) or not torch.isfinite(y).all():
            raise ValueError('HTDemucs 分轨输出形状或数值异常')
        info['inferenceTested'] = True
        return y[0].numpy().transpose(0, 2, 1)


def _session(data, device):
    import onnxruntime as ort
    provider = 'CUDAExecutionProvider' if device == 'cuda' else 'CPUExecutionProvider'
    if provider not in ort.get_available_providers():
        raise RuntimeError(f'ONNX Runtime {ort.__version__} 缺少 {provider}')
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(os.cpu_count() or 1, 5)
    session = ort.InferenceSession(data, opts, providers=[provider])
    session.disable_fallback()
    if session.get_providers()[0] != provider:
        raise RuntimeError(f'{provider} 初始化失败，实际为 {session.get_providers()}')
    return session


def _bp_run(session, batch):
    import numpy as np
    result = session.run(BP_NODES, {'serving_default_input_2:0': batch})
    for output, size in zip(result, (88, 88, 264), strict=True):
        if output.shape != (len(batch), 172, size) or not np.isfinite(output).all():
            raise ValueError('Basic Pitch 输出形状或数值异常')
    return result


def _pitch(onnx, device, deep):
    data = _verified(onnx, 230444, ONNX_SHA256)
    import numpy as np
    import soundfile  # noqa: F401
    import scipy.signal  # noqa: F401
    import onnxruntime as ort
    session = None

    def check_cuda():
        nonlocal session
        session = _session(data, 'cuda')
        _bp_run(session, np.zeros((1, WINDOW, 1), dtype=np.float32))

    actual, reason = _choose(device, check_cuda)
    if actual == 'cpu':
        session = _session(data, 'cpu')
        if deep:
            _bp_run(session, np.zeros((1, WINDOW, 1), dtype=np.float32))
    info = dict(available=True, engine='basic_pitch_onnx', device=actual, fallbackReason=reason,
                sha256=ONNX_SHA256, onnxruntime=ort.__version__, providers=session.get_providers(),
                inferenceTested=deep or actual == 'cuda')
    return info, session, data


def probe(weights, onnx, device='auto', deep=False):
    """Return independent component status. CUDA here denotes the model/provider, not all host DSP."""
    _check_device(device)
    result = {'requestedDevice': device}
    try:
        info, model = _demucs(weights, device, deep)
        if deep:
            import numpy as np
            time = np.arange(int(model.segment * SR)) / SR
            x = np.stack((np.sin(time * 1382), np.cos(time * 2073)), axis=1).astype('float32')
            _predict(model, x, info, device)
            del model
        result['separation'] = info
    except Exception as exc:
        result['separation'] = dict(available=False, device='none', inferenceTested=False, error=str(exc)[:500])
    try:
        result['poly'] = _pitch(onnx, device, deep)[0]
    except Exception as exc:
        result['poly'] = dict(available=False, device='none', inferenceTested=False, error=str(exc)[:500])
    parts = (result['separation'], result['poly'])
    devices = {item['device'] for item in parts if item['available']}
    result.update(available=all(item['available'] for item in parts),
                  device='mixed' if len(devices) > 1 else next(iter(devices), 'none'),
                  inferenceTested=all(item['inferenceTested'] for item in parts),
                  fallbackReason='；'.join(i['fallbackReason'] for i in parts if i.get('fallbackReason')) or None)
    return result


def _validate_audio(f):
    if (f.format not in ('WAV', 'WAVEX', 'RF64') or f.channels not in (1, 2)
            or not 8000 <= f.samplerate <= 192000 or not 0 < len(f) <= 1800 * f.samplerate):
        raise ValueError('需要有效的单/双声道 WAV，8–192 kHz，时长不超过 30 分钟')


def _normalization(f):
    import numpy as np
    total = energy = 0.
    for block in f.blocks(blocksize=SR * 4, dtype='float32', always_2d=True):
        if not np.isfinite(block).all():
            raise ValueError('输入音频包含无效值')
        ref = block.mean(axis=1, dtype='float64')
        total += ref.sum()
        energy += (ref * ref).sum()
    mean = total / len(f)
    variance = max(0., energy - total * mean) / max(1, len(f) - 1)
    return mean, math.sqrt(variance) if variance > 1e-16 else 1.


def _label(info):
    reason = info.get('fallbackReason')
    return info['device'].upper() + (' · ' + reason if reason else '')


def separate(wav, out_dir, weights, device='auto', progress=None):
    """Overlap-add in bounded memory. Host owns a private per-cache-key output directory."""
    import numpy as np
    import soundfile as sf
    _check_device(device)
    out = Path(out_dir).resolve()
    paths = {stem: out / (stem + '.wav') for stem in STEMS}
    if Path(wav).resolve() in paths.values():
        raise ValueError('输出目录不能覆盖原始音频')
    _progress(progress, 0., '核验 HTDemucs 6s 权重')
    with sf.SoundFile(str(wav)) as f:
        _validate_audio(f)
        if f.samplerate != SR:
            raise ValueError('HTDemucs 输入需先转换为 44100 Hz WAV')
        info, model = _demucs(weights, device, True)
        _progress(progress, .03, 'HTDemucs 6s · ' + _label(info))
        center, scale = _normalization(f)
        # HTDemucs uses a fixed segment length. Keep 35% overlap and a
        # normalized triangular window, with no stochastic time shifts.
        size = int(model.segment * SR)
        stride = int(size * .65)
        offsets = range(0, len(f), stride)
        ramp = np.arange(1, size + 1, dtype=np.float32)
        weight = np.minimum(ramp, ramp[::-1]) / (size // 2)
        out.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=out, prefix='.six-') as stage:
            with ExitStack() as stack:
                files = [stack.enter_context(sf.SoundFile(str(Path(stage) / p.name), 'x', SR, 2,
                                                          format='WAV', subtype='FLOAT')) for p in paths.values()]
                accum = np.zeros((6, size, 2), dtype=np.float32)
                norm = np.zeros(size, dtype=np.float32)
                for idx, start in enumerate(offsets):
                    n = min(size, len(f) - start)
                    left = (size - n) // 2
                    f.seek(max(0, start - left))
                    src = f.read(n + min(start, left), dtype='float32', always_2d=True)
                    x = np.zeros((size, 2), dtype=np.float32)
                    x[left + n - len(src):left + n] = (src - np.float32(center)) / np.float32(scale)
                    y = _predict(model, x, info, device)[:, left:left+n]
                    accum[:, :n] += y * weight[None, :n, None]
                    norm[:n] += weight[:n]
                    emit = min(stride, n)
                    chunk = accum[:, :emit] / norm[None, :emit, None] * np.float32(scale) + np.float32(center)
                    if not np.isfinite(chunk).all():
                        raise ValueError('分轨结果异常')
                    for file, samples in zip(files, chunk):
                        file.write(samples)
                    keep = size - stride
                    accum[:, :keep] = accum[:, stride:]
                    norm[:keep] = norm[stride:]
                    accum[:, keep:] = 0
                    norm[keep:] = 0
                    _progress(progress, .05 + .93 * (idx + 1) / len(offsets),
                              f'HTDemucs 6s · {idx+1}/{len(offsets)} · {_label(info)}')
            for path in paths.values():
                os.replace(Path(stage) / path.name, path)
    _progress(progress, 1., '六声部分离完成 · ' + _label(info))
    return {stem: str(p) for stem, p in paths.items()}


def poly(wav, onnx, device='auto', progress=None):
    """Raw Basic Pitch activations; time is in seconds at the source timeline."""
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly
    _check_device(device)
    _progress(progress, 0., '核验 Basic Pitch ONNX')
    info, session, data = _pitch(onnx, device, False)
    with sf.SoundFile(str(wav)) as f:
        _validate_audio(f)
        sr = f.samplerate
        duration = len(f) / sr
        x = f.read(dtype='float32', always_2d=True).mean(axis=1)
    if not np.isfinite(x).all():
        raise ValueError('输入音频包含无效值')
    gcd = math.gcd(BP_RATE, sr)
    x = resample_poly(x, BP_RATE // gcd, sr // gcd)
    x /= max(.001, np.max(np.abs(x)))
    count = math.ceil(len(x) / STEP)
    x = np.pad(x, (TRIM * HOP, WINDOW))
    windows = np.lib.stride_tricks.sliding_window_view(x, WINDOW)[::STEP][:count]
    width = 172 - 2 * TRIM
    time = (np.arange(count)[:, None] * STEP + np.arange(width)[None, :] * HOP).ravel() / BP_RATE
    n = int(np.searchsorted(time, duration))
    result = {'time': time[:n]}
    for name, bins in zip(OUTPUTS, (88, 88, 264)):
        result[name] = np.empty((n, bins), dtype=np.float32)
    for i in range(0, count, 8):
        batch = np.ascontiguousarray(windows[i:i+8, :, None])
        try:
            arrays = _bp_run(session, batch)
        except Exception as exc:
            if device != 'auto' or info['device'] != 'cuda':
                raise
            info.update(device='cpu', fallbackReason=str(exc)[:300])
            session = _session(data, 'cpu')
            arrays = _bp_run(session, batch)
        begin, end = i * width, min(n, (i + len(batch)) * width)
        for name, arr in zip(OUTPUTS, arrays):
            result[name][begin:end] = arr[:, TRIM:-TRIM].reshape(-1, arr.shape[-1])[:end-begin]
        _progress(progress, (i + len(batch)) / count,
                  f'Basic Pitch · {i+len(batch)}/{count} · {_label(info)}')
    return result
