"""Local stereo BS-RoFormer inference. No Torch, pickle, downloads, or implicit model search."""
import hashlib
import math
import mmap
import os
import tempfile
import threading
import time
import zipfile
import zlib
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import contextmanager
from pathlib import Path

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np
import soundfile as sf
from scipy import fft, special
from cuda_projection import CudaError, Projection


_ENGINE = 'bs-roformer-12.9755'
_WEIGHT_HASH = '5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa'
_ROOT = 'model_bs_roformer_ep_181_sdr_12.9755/'  # Internal ZIP prefix, not the filename.
_BANDS = [8]*24 + [16]*12 + [48]*8 + [96]*8 + [192]*8 + [512, 516]
_WINDOW = np.hanning(2049)[:-1].astype('f')
_HOP = 441
_RATE = 44100
_CACHE_VERSION = 'bsr-cpu-v2'


def _digest(file, check):
    file.seek(0)
    h = hashlib.sha256()
    while buf := file.read(4 << 20):
        check()
        h.update(buf)
    file.seek(0)
    return h.hexdigest()


def _layout():
    # Fixed contiguous little-endian storage IDs for this single pinned artifact.
    # For each axis the RoPE tensor is shared across all twelve layers.
    for layer in range(12):
        for axis in range(2):
            if layer == 0:
                yield (32,)
            yield from ((512,), (1536, 512), (8, 512), (8,), (512, 512),
                        (512,), (2048, 512), (2048,), (512, 2048), (512,))
    yield (512,)
    for size in _BANDS:
        yield from ((size,), (512, size), (512,))
    for size in _BANDS:
        yield from ((2048, 512), (2048,), (size*2, 2048), (size*2,))


class _MappedWeights:
    """Map only the current layer. Arrays own their read-only views via frombuffer."""
    def __init__(self, file, tensors):
        self.file = file
        self.tensors = tensors

    def __getitem__(self, index):
        if isinstance(index, slice):
            return [self[i] for i in range(*index.indices(len(self.tensors)))]
        offset, info, shape = self.tensors[index]
        skip = offset % mmap.ALLOCATIONGRANULARITY
        view = mmap.mmap(self.file.fileno(), skip + info.file_size,
                         access=mmap.ACCESS_READ, offset=offset-skip)
        a = np.frombuffer(view, dtype='<f4', offset=skip).reshape(shape)
        # Bypassing ZipExtFile.read must not bypass the entry's CRC check.
        if zlib.crc32(a) != info.CRC or not np.isfinite(a).all():
            raise ValueError(f'模型张量 {index} 内容异常')
        return a


@contextmanager
def _weights(model, check):
    if not model or not str(model).strip():
        raise ValueError('未指定分离模型；请选择已适配的 BS-RoFormer 12.9755 权重')
    path = Path(model)
    if not path.is_file():
        raise FileNotFoundError('未找到分离模型：' + str(path))
    if path.suffix.lower() == '.onnx':
        raise ValueError('未适配该 ONNX 模型，不加载未知图；需要 BS-RoFormer 12.9755')
    with path.open('rb') as file:
        if os.fstat(file.fileno()).st_size != 639331213 or _digest(file, check) != _WEIGHT_HASH:
            raise ValueError('分离权重长度或 SHA-256 不符，可能损坏或未适配；需要 BS-RoFormer 12.9755')
        with zipfile.ZipFile(file) as archive:
            if len(archive.infolist()) != 681 or archive.read(_ROOT+'byteorder') != b'little':
                raise ValueError('分离模型目录或字节序异常')
            tensors = []
            for i, shape in enumerate(_layout()):
                info = archive.getinfo(_ROOT+'data/'+str(i))
                if info.compress_type != zipfile.ZIP_STORED or info.file_size != 4*math.prod(shape):
                    raise ValueError(f'模型张量 {i} 结构异常')
                # ZipFile.open consumes the local header including the variable
                # length extra field. Resolve offsets before starting workers;
                # mmap doesn't move or share the stream position between threads.
                with archive.open(info):
                    tensors.append((file.tell(), info, shape))
            yield lambda: _MappedWeights(file, tensors)


def _norm(x, scale):
    out = x*x
    denom = np.sqrt(np.maximum(out.mean(-1, keepdims=True), 1e-25))
    np.divide(x, denom, out=out)
    out *= scale
    return out


def _block(x, rotary, weights, check, project=None):
    # x is private contiguous worker scratch. Keep the residual in place.
    scale, qkv, gates, bias, proj, post, first, b1, second, b2 = weights
    batch, frames, channels = x.shape
    h = _norm(x.reshape(-1, channels), scale)
    angle = np.arange(frames, dtype='f')[:, None] * rotary
    rotation = np.exp(1j * angle)
    gate = special.expit(h @ gates.T + bias).reshape(batch, frames, 8, 1)
    # Each input row is dead after QKV projection; reuse h for attention output.
    result = h.reshape(batch, frames, 8, 64)
    # Bound quadratic attention scratch per worker; do not build the whole batch.
    step = max(1, 1000000 // (frames*frames*8))
    # Reuse a projection over multiple batches without increasing the bound
    # on the quadratic attention workspace.
    group = max(step, (4096 // (frames*step))*step) if project else step
    for i in range(0, batch, step):
        check()
        if project:
            if i % group == 0:
                projected = project(h[i*frames:(i+group)*frames], qkv)
            base = (i % group)*frames
            fused = projected[base:base+step*frames]
        else:
            fused = h[i*frames:(i+step)*frames] @ qkv.T
        q, k, v = fused.reshape(-1, frames, 3, 8, 64).transpose(2, 0, 3, 1, 4)
        q.view('F')[:] *= rotation
        k.view('F')[:] *= rotation
        attention = q @ k.swapaxes(-1, -2)
        attention *= .125
        attention -= attention.max(-1, keepdims=True)
        np.exp(attention, out=attention)
        attention /= attention.sum(-1, keepdims=True)
        result[i:i+step] = (attention @ v).transpose(0, 2, 1, 3)
        del attention, q, k, v, fused
        if project and (i+step >= batch or (i+step) % group == 0):
            del projected
    result *= gate
    y = x.reshape(-1, channels)
    for i in range(0, len(y), 4096):
        check()
        flat = h[i:i+4096]
        y[i:i+4096] += project(flat, proj) if project else flat @ proj.T
    del h, result, flat
    batch_size = 4096 if project else 1024
    for i in range(0, len(y), batch_size):
        check()
        part = y[i:i+batch_size]
        norm = _norm(part, post)
        if project:
            part += project(norm, first, (b1, second)) + b2
        else:
            hidden = norm @ first.T
            hidden += b1
            hidden *= special.ndtr(hidden)
            part += hidden @ second.T + b2
            del hidden
    return x


def _predict(audio, w, check, layer_done=None, project=None):
    padded = np.pad(audio, ((1024, 1024), (0, 0)), mode='reflect')
    frames = np.lib.stride_tricks.sliding_window_view(padded, 2048, axis=0)[::_HOP]
    spec = fft.rfft(frames*_WINDOW).transpose(0, 2, 1).copy()
    raw = spec.view('f').reshape(len(spec), -1)
    x = np.empty((62, len(spec), 512), 'f')
    offset = 0
    for i, width in enumerate(_BANDS):
        scale, weight, bias = w[243+i*3:246+i*3]
        x[i] = _norm(raw[:, offset:offset+width], scale) @ weight.T + bias
        offset += width
    for block in range(24):
        start = 1 if block == 0 else 2+10*block
        x = _block(x, w[11*(block % 2)], w[start:start+10], check, project).swapaxes(0, 1).copy()
        if layer_done is not None:
            layer_done(block+1)
    masks = []
    for i, band in enumerate(x):
        check()
        first, b1, second, b2 = w[429+i*4:433+i*4]
        hidden = np.tanh(_norm(band, w[242]) @ first.T + b1)
        value, gate = np.split(hidden @ second.T + b2, 2, -1)
        masks.append(value * special.expit(gate))
    spec *= np.concatenate(masks, axis=1).view('F').reshape(spec.shape)
    signal = np.zeros_like(padded)
    strength = np.zeros((len(signal), 1), 'f')
    for i, frame in enumerate(fft.irfft(spec, axis=1)):
        pos = i*_HOP
        signal[pos:pos+2048] += frame*_WINDOW[:, None]
        strength[pos:pos+2048, 0] += _WINDOW**2
    vocal = signal[1024:-1024]/strength[1024:-1024]
    if not np.isfinite(vocal).all():
        if project:
            raise CudaError('CUDA 分离推理产生非有限值')
        raise ValueError('分离推理产生非有限值')
    return vocal


def _select(request):
    if request not in ('auto', 'cuda', 'cpu'):
        raise ValueError('device 必须为 auto、cuda 或 cpu')
    if request == 'cpu':
        return None, None
    try:
        return Projection(), None
    except CudaError as exc:
        if request == 'cuda':
            raise
        return None, str(exc)


def _device_info(request, project, reason):
    return dict(requestedDevice=request, device='cuda' if project else 'cpu',
                acceleration='fp32-projections' if project else 'none',
                deviceName=project.name if project else 'CPU', fallbackReason=reason)


def devices():
    project, reason = _select('auto')
    if project:
        project.close()
    return [dict(device='cpu', available=True),
            dict(device='cuda', available=bool(project), name=project.name if project else None,
                 acceleration='fp32-projections', reason=reason)]


def probe(model, deep=False, device='auto'):
    """Test the device kernel, check pinned tensors and optionally run the model."""
    result = dict(available=False, engine=_ENGINE, requestedDevice=device, inferenceTested=False)
    project = None
    try:
        with _weights(model, lambda: None) as load:
            project, reason = _select(device)
            if deep:
                t = np.arange(8820, dtype='f') / _RATE
                audio = .2*np.stack((np.sin(1382*t), np.cos(2073*t)), axis=1)
                weights = load()
                try:
                    output = _predict(audio, weights, lambda: None, project=project)
                    if project and (output.shape != audio.shape or not (0 < np.max(abs(output)) < 4)):
                        raise CudaError('CUDA 分离模型短推理输出异常')
                except CudaError as exc:
                    if device != 'auto':
                        raise
                    project.close()
                    project, reason = None, str(exc)
                    output = _predict(audio, weights, lambda: None)
                if output.shape != audio.shape or not (0 < np.max(abs(output)) < 4):
                    raise ValueError('分离模型短推理输出异常')
                result['inferenceTested'] = True
        backend = 'CUDA 投影 + CPU' if project else 'CPU'
        result.update(available=True, sha256=_WEIGHT_HASH, **_device_info(device, project, reason),
                      message=backend + (' 短推理通过' if deep else '，权重指纹和结构通过，未试推理'))
    except Exception as error:
        result['message'] = str(error) or type(error).__name__
    finally:
        if project:
            project.close()
    return result


# Budget for one full window, layer-local weights, BLAS/CUDA host buffers and
# OS headroom. The model is mapped on demand, not a 610 MiB private copy.
MIN_FREE_MIB = 768
PARALLEL_MIB = 1450


def _available_mib():
    if os.name == 'nt':
        import ctypes
        status = (ctypes.c_ulonglong * 8)()
        status[0] = ctypes.sizeof(status)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return status[2] >> 20
    return None


def _memory_plan(requested):
    free = _available_mib()
    limit = 1
    mode = 'unknown'
    if free is not None:
        if free < MIN_FREE_MIB:
            mode, limit = 'blocked', 0
        elif free < PARALLEL_MIB:
            mode = 'low'
        else:
            mode, limit = 'normal', 2 + (free - PARALLEL_MIB) // 480
    return dict(availableMiB=free, minimumMiB=MIN_FREE_MIB, memoryMode=mode,
                workers=min(requested, limit, os.cpu_count() or 1))


def _integer(options, key, default, lo, hi):
    value = options.get(key, default)
    if type(value) is not int or not lo <= value <= hi:
        raise ValueError(f'{key} 必须为 {lo}–{hi} 的整数')
    return value


@contextmanager
def _atomic(path):
    # Never reuse partials left by a terminated process, even in the same job.
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.partial', delete=False) as f:
        tmp = Path(f.name)
    try:
        yield tmp
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _cached(path, frames, source_hash=None):
    # A raw, bounded payload; never deserialize cache objects or trust their shapes.
    size = frames * 8
    try:
        if path.is_symlink() or path.stat().st_size != 64+size:
            return None
        with path.open('rb') as stream:
            expected, stored_hash, data = stream.read(32), stream.read(32), stream.read(size+1)
        if source_hash is not None and source_hash != stored_hash:
            return None
        if len(data) != size or hashlib.sha256(path.name.encode()+stored_hash+data).digest() != expected:
            return None
        samples = np.frombuffer(data, '<f4').reshape(frames, 2)
        return samples.copy() if np.isfinite(samples).all() else None
    except FileNotFoundError:
        return None


def _process(path, audio, weights, check, layer_done, project):
    if not np.isfinite(audio).all():
        raise ValueError('原曲含有非有限值')
    source_hash = hashlib.sha256(audio).digest()
    output = (_predict(audio, weights, check, layer_done, project) if project else
              _predict(audio, weights, check, layer_done))
    payload = output.astype('<f4', copy=False).tobytes()
    check()
    with _atomic(path) as tmp:
        with tmp.open('wb') as stream:
            stream.write(hashlib.sha256(path.name.encode()+source_hash+payload).digest())
            stream.write(source_hash)
            stream.write(payload)


def _chunks(frames, width, overlap, folder, key):
    start = 0
    while True:
        end = min(start+width, frames)
        yield (start, end, folder/f'{key}-{start}.pcm')
        if end == frames:
            break
        # Give a very short tail real preceding context instead of a zero pad.
        start = min(end-overlap, ((frames-width//2)//_HOP)*_HOP)


def _compute(parts, reader, load, workers, check, report, stop, project, reuse):
    missing = []
    for start, end, path in parts:
        check()
        # Also bind to the decoded samples: a source changed mid-job cannot
        # leave a usable-but-wrong checkpoint under the previous file hash.
        if reuse and path.exists():
            reader.seek(start)
            block_hash = hashlib.sha256(reader.read(end-start, dtype='float32')).digest()
            if _cached(path, end-start, block_hash) is not None:
                continue
        missing.append((start, end, path))
    reused = done = len(parts) - len(missing)
    report(.05+.88*done/len(parts), f'已复用 {done}/{len(parts)} 块',
           completedChunks=done, totalChunks=len(parts), reusedChunks=reused)
    if not missing:
        return reused, 0
    # Check after cache lookup and device initialisation. A fully cached job
    # can be assembled even when there is no room for another forward pass.
    plan = _memory_plan(min(workers, len(missing)))
    threads, free = plan['workers'], plan['availableMiB']
    label = '分离内存预检' if free is None else f'可用物理内存 {free} MiB，分离最低 {MIN_FREE_MIB} MiB'
    report(.05+.88*done/len(parts), label, **plan)
    if not threads:
        raise MemoryError(f'{label}；还差 {MIN_FREE_MIB-free} MiB，请释放内存后重试（仅减少线程无效）')
    weights = load()
    pending = {}
    tasks = iter(missing)
    started = last_report = time.monotonic()
    with ThreadPoolExecutor(threads) as pool:
        try:
            while done < len(parts):
                check()
                while len(pending) < threads:
                    task = next(tasks, None)
                    if task is None:
                        break
                    start, end, path = task
                    reader.seek(start)
                    audio = reader.read(end-start, dtype='float32')
                    if len(audio) != end-start:
                        raise ValueError('原曲读取不完整')
                    # Each worker only advances its own count. Only the main
                    # thread may invoke the host's progress callback.
                    layers = [0]
                    def mark(count, state=layers):
                        state[0] = count
                    pending[pool.submit(_process, path, audio, weights, check, mark, project)] = layers
                finished, _ = wait(pending, timeout=.25, return_when=FIRST_COMPLETED)
                for future in finished:
                    future.result()
                    del pending[future]
                    done += 1
                if finished or time.monotonic()-last_report >= 3:
                    units = done + sum(state[0] for state in pending.values())/25
                    backend = 'CUDA 投影 + CPU' if project else 'CPU'
                    if plan['memoryMode'] == 'low':
                        backend += ' · 低内存单路'
                    elapsed = max(.001, time.monotonic()-started)
                    rate = (units-reused)/elapsed
                    report(.05+.88*units/len(parts), f'{backend} 分离 {done}/{len(parts)} 块',
                           completedChunks=done, workers=threads,
                           estimatedRemainingSeconds=round((len(parts)-units)/rate) if rate else None,
                           speed=round(rate*reader.frames/_RATE/len(parts), 3))
                    last_report = time.monotonic()
        except BaseException:
            stop.set()
            raise
    return reused, threads


def _assemble(parts, reader, vocal, backing, check, report):
    kwargs = dict(mode='w', samplerate=_RATE, channels=2, format='WAV', subtype='FLOAT')
    peak = [0., 0.]
    reader.seek(0)
    with sf.SoundFile(vocal, **kwargs) as v, sf.SoundFile(backing, **kwargs) as b:
        tail = None
        for i, (start, end, path) in enumerate(parts):
            check()
            reader.seek(start)
            samples = reader.read(end-start, dtype='float32')
            chunk = _cached(path, end-start, hashlib.sha256(samples).digest())
            if chunk is None:
                raise ValueError('分离缓存损坏，请重试以补算')
            if tail is not None:
                fade = np.linspace(0, 1, len(tail), dtype='f')[:, None]
                chunk[:len(tail)] = tail*(1-fade) + chunk[:len(tail)]*fade
            cut = (parts[i+1][0] if i+1 < len(parts) else end) - start
            head, tail = chunk[:cut], chunk[cut:]
            mix = samples[:cut]
            if len(mix) != cut or not np.isfinite(mix).all():
                raise ValueError('原曲异常或读取不完整')
            instrumental = mix-head
            if not np.isfinite(instrumental).all():
                raise ValueError('分离伴奏电平异常')
            v.write(head)
            b.write(instrumental)
            peak[0] = max(peak[0], float(np.max(abs(head))))
            peak[1] = max(peak[1], float(np.max(abs(instrumental))))
            report(.93+.06*(i+1)/len(parts), f'重叠拼接 {i+1}/{len(parts)}')
        if v.tell() != b.tell() or v.tell() != reader.frames:
            raise ValueError('分轨时长与原曲不一致')
    return peak


def separate(source, model, outdir, progress=None, options=None, telemetry=None):
    """Separate a normalized WAV into two float stems. Raise, never return partial outputs."""
    options = options or {}
    request = options.get('device', 'auto')
    reuse = options.get('reuseCache', True)
    if type(reuse) is not bool:
        raise ValueError('reuseCache 必须为布尔值')
    width = _integer(options, 'chunkFrames', 480, 40, 600)
    overlap = _integer(options, 'overlapFrames', min(72, width//5), 1, width//2)
    workers = _integer(options, 'workers', 2, 1, 6)
    cancel = Path(options['cancelFile']) if options.get('cancelFile') else None
    stop = threading.Event()

    def check():
        if stop.is_set() or (cancel and cancel.exists()):
            raise InterruptedError('已中止分离；已完成块可复用')

    metrics = dict(stage='separation', requestedDevice=request)
    def report(fraction, label, **update):
        check()
        metrics.update(update)
        if telemetry:
            telemetry(fraction, label, dict(metrics))
        if progress is not None and progress(fraction, label) is False:
            raise InterruptedError('进度回调已中止分离')
        check()

    report(0., '核对模型与输入指纹')
    if not Path(source).is_file():
        raise ValueError('请选择有效原曲 WAV')
    root = Path(outdir).absolute()
    if root.resolve() != root:
        raise ValueError('缓存根目录不能为链接')
    with _weights(model, check) as load, open(source, 'rb') as file:
        digest = _digest(file, check)
        if options.get('sourceSha256', digest) != digest:
            raise ValueError('原曲与宿主标准化指纹不符')
        with sf.SoundFile(file, 'r', closefd=False) as reader:
            if (reader.format not in ('WAV', 'WAVEX') or reader.samplerate != _RATE
                    or reader.channels != 2 or not 0 < reader.frames <= 1800*_RATE):
                raise ValueError('输入须为 44100 Hz 双声道 WAV，非空且不超过 30 分钟')
            frames = reader.frames
            project, reason = _select(request)
            while True:
                try:
                    device = _device_info(request, project, reason)
                    report(.04, '核对缓存；'+device['deviceName'], **device,
                           completedChunks=0, estimatedRemainingSeconds=None, speed=None,
                           memoryMode='cached', availableMiB=None, minimumMiB=MIN_FREE_MIB, workers=0)
                    version = 'bsr-cuda-proj-v1' if project else _CACHE_VERSION
                    key = hashlib.sha256(f'{version}:{digest}:{_WEIGHT_HASH}:{width}:{overlap}'.encode()).hexdigest()
                    folder = root/key
                    vocal, backing = folder/'vocal.wav', folder/'backing.wav'
                    if folder.resolve() != folder or Path(source).resolve() in (vocal, backing):
                        raise ValueError('缓存目录不能为链接，也不能覆盖输入')
                    folder.mkdir(parents=True, exist_ok=True)
                    parts = list(_chunks(frames, width*_HOP, overlap*_HOP, folder, key))
                    reused, threads = _compute(parts, reader, load, workers, check, report, stop, project, reuse)
                    break
                except CudaError as exc:
                    if request != 'auto' or not project:
                        raise
                    # Do not combine CPU and CUDA checkpoints in one result.
                    reason = str(exc)[:240]
                    stop.clear()
                finally:
                    if project:
                        project.close()
                project = None
                report(.03, 'CUDA 失败，改用 CPU 从独立缓存重试', device='cpu', fallbackReason=reason)
            with _atomic(vocal) as v, _atomic(backing) as b:
                peaks = _assemble(parts, reader, v, b, check, report)
                if _digest(file, check) != digest:
                    raise ValueError('分离期间原曲发生变化，请使用稳定的素材副本重试')
                with v.open('rb') as vf, b.open('rb') as bf:
                    vocal_hash, backing_hash = _digest(vf, check), _digest(bf, check)
                check()
    report(1., '人声及伴奏分离完成')
    return dict(vocal=str(vocal), backing=str(backing), engine=_ENGINE, **device,
                frames=frames, sampleRate=_RATE, channels=2, duration=frames/_RATE,
                vocalPeak=peaks[0], backingPeak=peaks[1], cacheKey=key,
                 sourceSha256=digest, modelSha256=_WEIGHT_HASH, workers=threads,
                 memoryMode=metrics['memoryMode'], availableMiB=metrics['availableMiB'], minimumMiB=MIN_FREE_MIB,
                vocalSha256=vocal_hash, backingSha256=backing_hash,
                chunks=len(parts), reusedChunks=reused, chunkFrames=width, overlapFrames=overlap)
