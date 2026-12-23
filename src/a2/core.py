"""VocoMusic A2: isolated 480 TPQ score to mono 48 kHz PCM, CPU only."""
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from importlib.metadata import version
from resources import Catalog, digest

RATE = 48000
TPQ = 480
VOICES = {'qixuan-2.7.0': '绮萱', 'beike-0.6.0': 'deepseek贝壳'}
# Normalized key-shift embedding (±1 = ±5 semitones of formant shift),
# speed embedding, consonant scale, onset dip. This does not transpose notes.
ROLES = {'natural': (0., 1., 1., .48), 'bright': (.40, 1.12, .85, .23),
         'warm': (-.46, .90, 1.16, .65)}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(x, lo, hi, field, integer=False):
    check((type(x) is int or not integer and type(x) is float) and lo <= x <= hi,
          f'{field} 应为 {lo}～{hi}' + (' 的整数' if integer else ''))
    return x


def offline(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo', 'subprocess.Popen', 'os.system', 'os.spawn', 'os.startfile'):
        raise RuntimeError('本地试唱禁止联网或启动其他程序')


class Clock:
    """Step tempo map. The inverse is used for bends spanning a tempo change."""
    def __init__(self, p):
        tempo = {0: number(p['bpm'], 1, 1000, 'BPM')}
        for q in p.get('tempo', []):
            tick = number(q['tick'], 0, 100_000_000, '变速位置', True)
            tempo[tick] = number(q['bpm'], 1, 1000, 'BPM')
        ticks = sorted(tempo)
        self.ticks = np.array(ticks + [200_000_001], dtype=np.float64)
        rates = np.array([tempo[t] for t in ticks], dtype=np.float64)
        self.times = np.r_[0., np.cumsum(np.diff(self.ticks) * (60 / TPQ) / rates)]

    def sec(self, tick):
        return float(np.interp(tick, self.ticks, self.times))

    def sample(self, tick):
        return round(self.sec(tick) * RATE)


def read_score(path, track_id):
    check(path.stat().st_size <= 64 * 1024**2, '工程大于 64 MiB')
    p = json.loads(path.read_text('utf-8-sig'))
    check(p['version'] == 1, '仅支持工程版本 1')
    clock = Clock(p)
    tracks = [t for t in p['tracks'] if t['id'] == track_id]
    check(len(tracks) == 1 and tracks[0]['kind'] == 'vocal', '请选择唯一的人声轨')
    t = tracks[0]
    voice, role = t.get('voice'), t.get('role', 'natural')
    check(voice in VOICES, '未选择受支持的声库')
    check(role in ROLES, '不支持的角色参数')
    check(0 < len(t['notes']) <= 50000, '请选择含有音符的人声轨（最多 50000 个音符）')
    lines, end = [], -1
    for raw in sorted(t['notes'], key=lambda n: n['start']):
        st = number(raw['start'], 0, 100_000_000, '起音 tick', True)
        d = number(raw['duration'], 1, 100_000_000, '时长 tick', True)
        text = raw.get('lyric', '')
        check(isinstance(text, str) and re.fullmatch(r'[一-鿿]|-', text), f'{st} tick：请填写单个汉字或连音符 -')
        check(end <= st, f'{st} tick：人声重叠，请拆分到不同轨道')
        if end != st:
            check(text != '-', f'{st} tick：连音符 - 需要紧接前一个字')
            lines.append([])
        end = st + d
        length = clock.sec(end) - clock.sec(st)
        check(.079999 <= length <= 12.000001, f'{st} tick：单音时长须在 80 ms～12 s')
        key = number(raw['key'], 0, 127, 'MIDI 音高', True)
        vel = number(raw.get('velocity', 96), 1, 127, '力度', True)
        cons = raw.get('consonant')
        if cons is not None:
            number(cons, 0, d - 1, '声母 tick', True)
        tail = number(raw.get('tail_cents', 0), -300, 300, '尾音（音分）')
        bend = raw.get('bend', [])
        check(isinstance(bend, list) and len(bend) <= 4096, '每音最多 4096 个曲线点')
        prev = -1
        for pos, cents in bend:
            prev = number(pos, prev + 1, d, '曲线位置（须递增）', True)
            number(cents, -1200, 1200, '曲线音分')
        lines[-1].append(dict(start=st, duration=d, end=end, key=key, velocity=vel,
                              lyric=text, pinyin=raw.get('pinyin') or '', consonant=cons,
                              tail_cents=tail, bend=bend))
    bars = number(p['bars'], 1, 100000, '小节数', True)
    beats = number(p['beats'], 1, 64, '每小节拍数', True)
    check(bars * beats * TPQ <= 100_000_000, '工程小节数超过试唱范围')
    frames = clock.sample(max(end, bars * beats * TPQ))
    check(frames <= 3600 * RATE, '单次试唱请控制在 60 分钟内')
    for line in lines:
        check(clock.sec(line[-1]['end']) - clock.sec(line[0]['start']) <= 30.000001,
              f"{line[0]['start']} tick：连续演唱超过 30 秒，请在句间留出休止")
        heads = [n for n in line if n['lyric'] != '-']
        py = lazy_pinyin(''.join(n['lyric'] for n in heads))
        check(len(py) == len(heads), '分字失败，请检查歌词')
        for n, auto in zip(heads, py):
            y = (n['pinyin'] or auto).lower().strip().replace('ü', 'v')
            check(re.fullmatch('[a-z]{1,8}', y), f"{n['start']} tick：请使用无声调拼音")
            n['pinyin'] = y
    return voice, role, lines, frames, clock


def resources(models, voice, lines):
    model = Catalog(models).inspect(voice, verify=True)
    root = Path(model['bank'])
    needed = {n['pinyin'] for line in lines for n in line if n['lyric'] != '-'}
    words, word = {}, None
    with (root / 'dsdur/dsdict-zh.yaml').open(encoding='utf-8-sig') as f:
        for row in f:
            if row.startswith('- grapheme: '):
                if needed <= words.keys():
                    break
                word = row.split(': ', 1)[1].strip().strip("'")
                if word in needed:
                    words.setdefault(word, [])
            elif row.startswith('  - zh/') and word in needed:
                words[word].append(row.strip()[2:])
    missing = [w for w in needed if not 1 <= len(words.get(w, [])) <= 3]
    check(not missing, '声库缺少可用音节：' + '、'.join(sorted(missing)[:20]))
    scripts = [Path(__file__), Path(__file__).with_name('resources.py'),
               Path(__file__).with_name('inference.py'), Path(__file__).parent.parent / 'render/voice_editor.py']
    fingerprint = ['vocomusic-a2-v1', voice, model['verified'], *map(digest, scripts),
                   *(version(k) for k in ('numpy', 'scipy', 'onnxruntime', 'pypinyin', 'soundfile', 'PyYAML'))]
    return model, words, fingerprint


def load_singer(model):
    import inference as ds
    singer = ds.Singer(model)
    return ds, dict(depth=.30, steps=32), singer


def render(line, clock, role, words, engine, samples):
    ds, preset, singer = engine
    gender, speed, attack, dip = ROLES[role]
    start = clock.sec(line[0]['start'])
    limits = [0] + [round((clock.sec(n['end']) - start) * ds.FPS) for n in line]
    times = start + (np.arange(limits[-1]) + .5) / ds.FPS
    ticks = np.interp(times, clock.times, clock.ticks)
    pitch, strength = np.empty_like(ticks), np.empty_like(ticks)
    syllables, consonants = [], []
    for i, n in enumerate(line):
        a, b = limits[i:i+2]
        st, dur = n['start'], n['duration']
        sec = times[a:b] - clock.sec(st)
        rel = np.clip(ticks[a:b] - st, 0, dur)
        u = rel / dur
        cents = np.zeros_like(rel)
        if n['bend']:
            points = {0: 0, dur: 0, **dict(n['bend'])}
            pos = sorted(points)
            cents = np.interp(rel, pos, [points[x] for x in pos])
        cents += n['tail_cents'] * np.clip((u - .69) / .31, 0, 1)**2
        pitch[a:b] = n['key'] + cents / 100
        strength[a:b] = (n['velocity'] / 96)**.65
        if n['lyric'] == '-':
            # Extend the original phones, not the consonant. F0 and dynamics
            # still have independent segments on every note of the slur.
            syllables[-1]['frames'] += b - a
            continue
        if not n['bend']:
            pitch[a:b] -= (dip if not i else dip * .35) * np.exp(-sec / .039)
        phones = words[n['pinyin']]
        syllables.append(dict(phones=phones, frames=b-a, midi=n['key']))
        c = n['consonant']
        if c is None:
            c = min(dur // 5, 56 if n['pinyin'][0] in 'sczxjq' else 39) * attack
        frames = round((clock.sec(st + c) - clock.sec(st)) * ds.FPS)
        consonants.append(min(b - a - len(phones) + 1, max(2, frames)))
    pad = (ds.HEAD_FRAMES, ds.TAIL_FRAMES)
    pitch = gaussian_filter1d(pitch, 1.15, mode='nearest')
    strength = gaussian_filter1d(strength, 1.25, mode='nearest')
    opts = dict(preset, gender=gender, velocity=np.pad(speed * strength**.25, pad, mode='edge'),
                pitch_manual=np.pad(pitch, pad, mode='edge'), cons_frames=consonants, log=lambda *_: None)
    wave, _ = singer.render(syllables, **opts)
    check(len(wave) == len(times) * ds.HOP and np.isfinite(wave).all() and wave.std() > 1e-4,
          f"{line[0]['start']} tick：人声静音或渲染异常")
    y = signal.resample_poly(wave, 160, 147)
    check(abs(len(y) - samples) <= 294, '乐句时长不匹配')
    y = signal.sosfilt(signal.butter(2, 75, 'highpass', fs=RATE, output='sos'), y[:samples])
    # Phrase-local gain keeps every unaffected phrase bit-identical on edits.
    gain = np.interp(np.arange(len(y)) / RATE, times - start, strength)
    y = .88 * np.tanh(y * (.16 / max(y.std(), .001)) * gain)
    y[:155] *= np.linspace(0, 1, 155)
    y[-450:] *= np.linspace(1, 0, 450)
    return np.pad(y, (0, samples - len(y))).astype('<f4')


def cache_read(path, key, samples):
    if not path.is_file() or path.stat().st_size != samples * 4 + 32:
        return None
    data = path.read_bytes()
    if hashlib.sha256(key + data[32:]).digest() != data[:32]:
        return None
    y = np.frombuffer(data, dtype='<f4', offset=32)
    if np.isfinite(y).all() and np.abs(y).max() < 1 and y.std() > 1e-5:
        return y
    return None


def produce(models, project, track_id, output, adapter):
    voice, role, lines, frames, clock = read_score(project, track_id)
    score = json.loads(project.read_text('utf-8-sig'))
    track = next(t for t in score['tracks'] if t['id'] == track_id)
    raw = {n['start']: n for n in track['notes']}
    for line in lines:
        for n in line:
            adapter.attach_edits(n, raw[n['start']], voice)
    auto = [[n for n in line if 'phonemes' not in n] for line in lines]
    model, words, fingerprint = resources(models, voice, auto)
    symbols = {}
    if any('phonemes' in n for line in lines for n in line):
        symbols, _ = adapter.dictionary(model)
        for line in lines:
            for n in line:
                for phone in n.get('phonemes', []):
                    check(phone['symbol'] in symbols, f"{n['start']} tick：声库不支持音素 {phone['symbol']}")
    cache = os.getenv('VOCOMUSIC_A2_CACHE')
    if cache:
        cache = Path(cache) / 'a2-phrases-v1'
        check(cache.is_absolute(), 'A2 缓存必须是绝对目录')
        cache.mkdir(parents=True, exist_ok=True)
    hits, engine = 0, None
    with tempfile.TemporaryDirectory(dir=output.parent, prefix='voco-voice-') as temp:
        take = Path(temp) / 'take.wav'
        with sf.SoundFile(take, 'w', RATE, 1, subtype='PCM_24') as out:
            for line in lines:
                st, end = line[0]['start'], line[-1]['end']
                first, last = clock.sample(st), clock.sample(end)
                samples, y = last - first, None
                if cache:
                    # Include only tempo segments affecting this phrase, but
                    # also its absolute position on the project sample clock.
                    knots = [st, *clock.ticks[(clock.ticks > st) & (clock.ticks < end)], end]
                    timing = [(q, clock.sec(q)) for q in knots]
                    key = hashlib.sha256(json.dumps([fingerprint, role, line, timing], sort_keys=True).encode()).digest()
                    entry = cache / (key.hex() + '.pcm')
                    y = cache_read(entry, key, samples)
                if y is None:
                    if engine is None:
                        engine = load_singer(model)
                    if any('phonemes' in n or 'vocalCurves' in n for n in line):
                        y = adapter.edited_render(render, symbols, line, clock, role, words, engine, samples)
                    else:
                        y = render(line, clock, role, words, engine, samples)
                    check(len(y) == samples and np.isfinite(y).all() and y.std() > 1e-5, '试唱分句无有效音频')
                    if cache:
                        data = y.tobytes()
                        with tempfile.TemporaryDirectory(dir=cache) as work:
                            blob = Path(work) / 'new.pcm'
                            blob.write_bytes(hashlib.sha256(key + data).digest() + data)
                            os.replace(blob, entry)
                else:
                    hits += 1
                out.seek(first)
                out.write(y)
            if out.tell() < frames:
                out.seek(frames - 1)
                out.write(np.zeros(1))
        info = sf.info(take)
        check((info.samplerate, info.channels, info.frames, info.subtype) == (RATE, 1, frames, 'PCM_24'), '回读 WAV 失败')
        os.replace(take, output)
    return dict(ok=True, voice=voice, name=model['name'], role=role, phrases=len(lines), hits=hits,
                misses=len(lines)-hits, frames=frames, rate=RATE, channels=1, variants=False,
                notice=model['notice'], terms=model['terms'])


def synthesize(models, project, track_id, output, adapter):
    global np, sf, signal, gaussian_filter1d, lazy_pinyin
    check(output.suffix.lower() == '.wav' and output.resolve() != project.resolve(), '输出须为独立 WAV 文件')
    check(not output.exists() and not output.resolve().is_relative_to(models.resolve()), '不得覆盖现有文件或声库')
    import numpy as np
    import soundfile as sf
    from scipy import signal
    from scipy.ndimage import gaussian_filter1d
    from pypinyin import lazy_pinyin
    return produce(models, project, track_id, output, adapter)
