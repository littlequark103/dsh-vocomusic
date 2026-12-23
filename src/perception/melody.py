"""Offline, monophonic melody sketch. Frame indices are centiseconds throughout.

No ASR, forced phoneme alignment, model loading or automatic file writes. The host
owns paths and persistence; hints are estimates, not edits to an existing score.
"""
import math
import re

import numpy as np
import soundfile as sf
from pypinyin import Style, lazy_pinyin
from scipy import fft, ndimage as ndi, signal


RATE, HOP = 12000, 120
NAMES = 'C Db D Eb E F Gb G Ab A Bb B'.split()


def _mono(path):
    with sf.SoundFile(path) as f:
        sr = f.samplerate
        if f.channels not in (1, 2) or not 8000 <= sr <= 96000 or not 0 < len(f) <= 1800 * sr:
            raise ValueError('需要不超过 30 分钟的非空标准化单声道或立体声音频')
        # Integer-second blocks keep exact resampling phase and bound peak memory.
        x = np.empty(math.ceil(len(f) * RATE / sr), np.float32)
        pos = 0
        for block in f.blocks(sr * 30, dtype='float32', always_2d=True):
            if not np.isfinite(block).all() or np.max(np.abs(block)) > 100:
                raise ValueError('音频含非有限或异常采样值')
            y = signal.resample_poly(block.mean(axis=1), RATE, sr)
            x[pos:pos + len(y)] = y
            pos += len(y)
        return x, len(f) / sr


def _frames(x, width, hop=HOP):
    padded = np.pad(x, (width // 2, width // 2 - 1))
    return np.lib.stride_tricks.sliding_window_view(padded, width)[::hop]


def _db(x):
    return 10 * np.log10(np.maximum(1e-12, x))


def _runs(mask):
    return np.flatnonzero(np.diff(np.r_[False, mask, False])).reshape(-1, 2)


def _pitch(x, progress, candidates=None):
    """Window-corrected whitened autocorrelation; favor short equivalent periods."""
    x = signal.sosfilt(signal.butter(2, 58, 'highpass', fs=RATE, output='sos'), x).astype('f')
    windows = _frames(x, 768)
    window = np.hanning(768).astype('f')
    lags = np.arange(188)
    correction = np.correlate(window, window, mode='full')[767:767 + len(lags)]
    correction = (correction[0] / correction) ** .85
    pitch, conf, db, hf = np.empty((4, len(windows)), float)
    for j in range(0, len(windows), 512):
        sl = slice(j, j + 512)
        v = windows[sl]
        db[sl] = _db((v[:, 264:504] ** 2).mean(axis=1))
        spec = np.abs(fft.rfft(v * window, 2048))
        hf[sl] = _db((spec[:, 478:] ** 2).sum(axis=1) * 2 / (2048 * (window @ window)))
        spec[:, :10] = 0
        ac = fft.irfft(spec ** 1.45)[:, :len(lags)]
        ac *= correction / np.maximum(ac[:, :1], 1e-10)
        peaks = (ac[:, 1:-1] >= ac[:, 2:]) & (ac[:, 1:-1] > ac[:, :-2])
        peaks[:, :10] = False
        strength = peaks * ac[:, 1:-1] * np.exp(-lags[1:-1] / 520)
        # Keep real local peaks (including subharmonics) before the voicing
        # gate. A peak is an alternative period, not an independent singer.
        rows = np.arange(len(v))[:, None]
        idx = np.argpartition(-strength, 2, axis=1)[:, :3]
        idx = idx[rows, np.argsort(-strength[rows, idx], axis=1)] + 1
        a, b, c = (ac[rows, idx + offset] for offset in (-1, 0, 1))
        period = idx + np.clip(.5 * (c - a) / np.maximum(1e-8, 2 * b - a - c), -.5, .5)
        midi = 69 + 12 * np.log2(RATE / (440 * period))
        quality = np.where(strength[rows, idx - 1] > 0, np.clip(b, 0, 1), 0)
        pitch[sl], conf[sl] = midi[:, 0], quality[:, 0]
        if candidates is not None:
            for i, alternatives in enumerate(np.stack((midi, quality), axis=-1).round(3).tolist()):
                candidates.append([(j+i)/100] + [pair for pair in alternatives if pair[1] > 0])
        progress(.04 + .36 * min(1, (j + 512) / len(windows)), '提取人声基频和周期置信度')
    gate = max(-65, np.percentile(db, 98) - 33)
    conf *= np.clip((db - gate + 6) / 10, 0, 1)
    voiced = (conf >= .38) & (db >= gate)
    pitch[~voiced] = 0
    return pitch, conf, db, hf


def _norm(x):
    return np.clip(x / max(1e-7, float(np.percentile(x, 98)), float(np.max(x)) * .12), 0, 1)


def _music(x, progress):
    """Onset envelope and harmonic pitch-class evidence on the source mix."""
    frames = _frames(x, 768)
    flux = np.zeros(len(frames))
    win = np.hanning(768).astype('f')
    previous = np.zeros(513)
    for i in range(0, len(frames), 512):
        batch = np.log1p(5 * np.abs(fft.rfft(frames[i:i + 512] * win, 1024)))
        change = np.maximum(0, np.diff(batch, axis=0, prepend=previous[None, :]))
        flux[i:i + len(batch)] = change.mean(axis=1) + change[:, 4:18].mean(axis=1) * .35
        previous = batch[-1]
        progress(.42 + .1 * min(1, (i + 512) / len(frames)), '提取节拍线索')
    frames = _frames(x, 4096, HOP * 10)
    win = np.hanning(4096).astype('f')
    chroma = np.zeros((len(frames), 12))
    freqs = fft.rfftfreq(8192, 1 / RATE)[34:1025]
    midis = 69 + 12 * np.log2(freqs / 440)
    weight = (np.cos((midis - np.round(midis)) * np.pi) ** 2 / np.sqrt(freqs / 100)).astype('f')
    bins = [np.where(np.round(midis) % 12 == pc)[0] for pc in range(12)]
    for i in range(0, len(frames), 128):
        mag = np.abs(fft.rfft(frames[i:i + 128] * win, 8192))[:, 34:1025]
        mag *= (mag == ndi.maximum_filter1d(mag, 9, axis=1)) * weight
        for pc, idx in enumerate(bins):
            chroma[i:i + len(mag), pc] = np.sum(mag[:, idx], axis=1)
        progress(.52 + .09 * min(1, (i + 128) / len(frames)), '估计音级和调性')
    return _norm(np.maximum(0, flux - ndi.uniform_filter1d(flux, 21))), chroma


def _rhythm(flux, fixed):
    """Global lag and phase seed; local phase lock follows mild tempo drift."""
    if fixed is not None and (type(fixed) not in (int, float) or not 30 <= fixed <= 300):
        raise ValueError('bpm 必须是 30–300 之间的数值')
    env = ndi.gaussian_filter1d(flux, 1.5)
    ac = signal.correlate(env, env, method='fft')[len(env) - 1:]
    ac /= max(ac[0], 1e-8)
    periods = np.arange(32, 95, .1)
    votes = np.zeros_like(periods)
    for factor, weight in ((1, 1), (2, .55), (3, .3), (4, .25), (.5, .2)):
        votes += weight * np.interp(periods * factor, np.arange(len(ac)), ac, right=0)
    votes *= np.exp(-.4 * np.log(periods / 52) ** 2)
    best = np.argmax(votes)
    strength = min(1., float(votes[best] / 1.5))
    bpm = fixed or (round(float(6000 / periods[best]), 2) if strength > .09 else 120)
    if len(env) * bpm > 2048 * 24000:
        raise ValueError('当前时长与速度需要超过 2048 小节，请分段处理或降低谱面 BPM')
    # An integer number of bars must also fit inside the host's 30 min limit.
    if math.ceil(len(env) * bpm / 24000) * 240 / bpm > 1800 + 1e-6:
        bpm = math.ceil(len(env) * bpm / 24000) * 240 / 1800
    step = 6000 / bpm
    positions = np.arange(len(env), dtype=float)
    def score(at):
        return np.interp(at, positions, env, left=0, right=0).sum(axis=1)
    phase = np.arange(math.ceil(step))
    seed = score(phase[:, None] + step * np.arange(16))
    center = float(phase[np.argmax(seed)])
    ticks = []
    while center < len(env):
        # Search a small neighborhood, with a weak penalty for phase corrections.
        delta = np.arange(-round(step * .16), round(step * .16) + 1)
        evidence = score(center + delta[:, None] + step * np.arange(-3, 5))
        offset = delta[np.argmax(evidence - .005 * delta ** 2)]
        center += .44 * offset
        if 0 <= center < len(env):
            ticks.append(round(float(center / 100), 4))
        center += step
    return bpm, ticks, round(strength, 3)


def _harmony(chroma, beats, duration):
    scaled = np.sqrt(chroma / np.maximum(1e-5, chroma.sum(axis=1, keepdims=True)))
    evidence = scaled.sum(axis=0)
    if np.ptp(evidence) < 1e-5:
        return 'C', 'unknown', 0., []
    # Krumhansl-Kessler major/minor profiles, roots in chromatic order.
    profiles = np.array([[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
                         [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]])
    profiles = (profiles - profiles.mean(axis=1, keepdims=True)) / profiles.std(axis=1, keepdims=True)
    keys = np.array([np.mean(np.roll(prof, k) * evidence) / evidence.std()
                     for prof in profiles for k in range(12)])
    choice = np.argmax(keys)
    triads = np.array([np.roll(np.isin(np.arange(12), [0, third, 7]), k)
                       for third in (4, 3) for k in range(12)], float)
    chords = []
    edges = [0.] + [t for t in beats[::2] if .3 < t < duration - .3] + [duration]
    for start, end in zip(edges, edges[1:]):
        v = scaled[round(start * 10):round(end * 10)].sum(axis=0)
        scores = triads @ v / max(.01, v.sum())
        top = np.argmax(scores)
        name = NAMES[top % 12] + ('m' if top >= 12 else '')
        strength = float(scores[top])
        if strength < .31 or np.count_nonzero(v > v.max() * .2) < 2:
            name = 'N'
            strength = 0.
        if chords and name == chords[-1]['name']:
            chords[-1]['end'] = end
            chords[-1]['confidence'] = min(chords[-1]['confidence'], round(strength, 3))
        else:
            chords.append(dict(start=start, end=end, name=name, confidence=round(strength, 3)))
    return NAMES[choice % 12], 'minor' if choice >= 12 else 'major', round(float(np.clip(keys[choice],0,1)),3), chords


_CLOCK = re.compile(r'(?:(\d{1,3}):)?(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?')
_LRC = re.compile(r'\[(' + _CLOCK.pattern + r')\]')
_ENHANCED = re.compile(r'<(' + _CLOCK.pattern + r')>')
_MILLI_LINE = re.compile(r'^\s*\[(\d{1,9}),(\d{1,9})\](.*)$')
_MILLI_WORD = re.compile(r'\((\d{1,9}),\d{1,9},\d{1,9}\)')
_KRC_WORD = re.compile(r'<(\d{1,9}),\d{1,9},\d{1,9}>')


def _time(t):
    h, m, s, frac = _CLOCK.fullmatch(t).groups()
    return round(100 * (int(h or 0) * 3600 + int(m) * 60 + int(s) + float('0.' + (frac or '0'))))


def _text(s):
    return ''.join(c for c in re.sub(r'<[^>]*>', '', s) if c.isalnum())


def _word_times(body, pattern, origin, scale):
    # A time tag applies only to the first character in its following chunk.
    # Preserve untagged characters instead of inventing equal word lengths.
    times, chars, cursor, anchor = [], [], 0, None
    for match in pattern.finditer(body):
        part = _text(body[cursor:match.start()])
        if part:
            chars.append(part)
            times.extend([anchor] + [None] * (len(part)-1))
        anchor = origin + scale(match[1])
        cursor = match.end()
    part = _text(body[cursor:])
    if part:
        chars.append(part)
        times.extend([anchor] + [None] * (len(part)-1))
    return ''.join(chars), times


def _lyrics(raw, anchors=None):
    if not isinstance(raw, str) or len(raw) > 200000:
        raise ValueError('请传入不超过 20 万字符的歌词全文')
    raw = raw.lstrip('\ufeff').replace('\r\n', '\n').replace('\r', '\n').strip()
    if raw.startswith('krc1') or '\x00' in raw or '\ufffd' in raw:
        raise ValueError('需要 UTF-8 明文歌词，不能读取二进制 KRC 容器')
    cues = []
    if '-->' in raw:
        for block in re.split(r'\n\s*\n', raw):
            parts = block.splitlines()
            for j, line in enumerate(parts):
                if '-->' not in line:
                    continue
                stamps = list(_CLOCK.finditer(line))
                if len(stamps) == 2:
                    cues.append((_time(stamps[0][0]), _time(stamps[1][0]), _text(''.join(parts[j + 1:]))))
                break
        kind = 'srt'
    elif any(_MILLI_LINE.match(line) for line in raw.splitlines()):
        kind = 'krc' if _KRC_WORD.search(raw) else 'yrc'
        offset = re.search(r'\[offset:([+-]?\d{1,9})\]', raw, re.I)
        shift = round(int(offset[1])/10) if offset else 0
        for line in raw.splitlines():
            head = _MILLI_LINE.match(line)
            if not head:
                continue
            start = round(int(head[1])/10) + shift
            stop = start + round(int(head[2])/10)
            # Plaintext KRC uses line-relative ms; YRC uses absolute ms.
            pattern = _KRC_WORD if kind == 'krc' else _MILLI_WORD
            text, times = _word_times(head[3], pattern, start if kind == 'krc' else shift, lambda s:round(int(s)/10))
            cues.append((start, stop, text))
            if anchors is not None and text:
                anchors[(start, text)] = times
    elif _LRC.search(raw):
        offset = re.search(r'\[offset:([+-]?\d{1,9})\]', raw, re.I)
        shift = round(int(offset[1]) / 10) if offset else 0
        for line in raw.splitlines():
            stamps = list(_LRC.finditer(line))
            if stamps:
                text, times = _word_times(line[stamps[-1].end():], _ENHANCED, shift, _time)
                if len(stamps) * len(text) > 24000:
                    raise ValueError('单行重复歌词过多')
                first = _time(stamps[0][1])
                for m in stamps:
                    at = _time(m[1])
                    cues.append((at + shift, None, text))
                    if anchors is not None and any(t is not None for t in times):
                        anchors[(at + shift, text)] = [None if t is None else t+at-first for t in times]
        kind = 'lrc'
    else:
        kind = 'text' if raw else 'none'
        cues = [(None, None, _text(line)) for line in re.split('[\n，。！？；]', raw)]
    cues = [c for c in cues if c[2]]
    if kind in ('lrc','srt','krc','yrc'):
        cues.sort(key=lambda c: c[0])
    if len(cues) > 5000 or sum(len(c[2]) for c in cues) > 24000:
        raise ValueError('歌词过长，请分段处理（最多 5000 句、24000 字）')
    if raw and not cues:
        raise ValueError('未解析到有效歌词，请检查文本或时间格式')
    return kind, cues


def _short_excursions(smooth, active, conf, db, corrections):
    """Repair weak octave islands bounded by nearby pitches, never a sustained leap."""
    edges = np.flatnonzero(np.abs(np.diff(smooth)) > 8) + 1
    for lo, hi in zip(edges, edges[1:]):
        if not (3 <= hi-lo <= 16 and lo >= 9 and hi+6 <= len(active)):
            continue
        if not active[lo-5:hi+5].all():
            continue
        a, b = np.median(smooth[lo-9:lo]), np.median(smooth[hi:hi+6])
        mid = np.median(smooth[lo:hi])
        shift = 12 if a > mid else -12
        if abs(a-b)>3.5 or max(abs(mid+shift-a), abs(mid+shift-b))>2.6:
            continue
        # Preserve strong deliberately re-attacked octaves, even on short notes.
        if np.median(conf[lo:hi]) > .86 or np.median(db[lo:hi]) > np.median(db[lo-9:lo]) + 1:
            continue
        smooth[lo:hi] += shift
        corrections.append(dict(reason='shortOctave', start=float(lo/100), end=float(hi/100),
                                detected=round(float(mid),2), shift=shift, reviewRequired=True))


def _features(pitch, conf, db, hf, corrections, auto_correct=False):
    active = pitch > 0
    # A weak high-frequency fricative can have an autocorrelation peak of
    # its own. Suppress isolated outliers for segmentation, not in raw F0.
    valid = np.flatnonzero(active)
    if auto_correct and len(valid):
        local = ndi.median_filter(pitch[valid], 89)
        suspect = (np.abs(pitch[valid] - local) > 16) & ((conf[valid] < .68) | (db[valid] < np.percentile(db,90)-13))
        active[valid[suspect]] = False
        for a, b in _runs((pitch > 0) & ~active):
            corrections.append(dict(reason='excludeOutlier', start=float(a/100), end=float(b/100),
                                    detected=round(float(np.median(pitch[a:b])), 2)))
    valid = np.flatnonzero(active)
    for a, b in _runs(~active):
        if a and b < len(pitch) and b - a <= 8:
            active[a:b] = True
    for a, b in _runs(active):
        if b - a < 9:
            active[a:b] = False
    # Smoothing is for segmentation only, never applied to the returned F0.
    smooth = np.interp(np.arange(len(pitch)), valid, pitch[valid]) if len(valid) else pitch
    smooth = ndi.median_filter(smooth, 7)
    if auto_correct:
        _short_excursions(smooth, active, conf, db, corrections)
    w = np.pad(smooth, 10, mode='edge')
    side = np.lib.stride_tricks.sliding_window_view(w, 21)
    left, right = side[:, :8], side[:, -8:]
    change = np.abs(np.median(left, axis=1) - np.median(right, axis=1))
    stable = np.maximum(left.std(axis=1), right.std(axis=1))
    step = np.clip((change - .5) / 1.8, 0, 1) * np.exp(-stable * .8)
    rise = np.maximum(0, np.diff(np.maximum(-60, db), 1, prepend=db[0]))
    consonant = np.maximum(0, hf - db + 17) / 17
    # Ignore sub-dB RMS ripple from periodic signals in short analysis windows.
    rise = ndi.maximum_filter1d(np.maximum(0, rise - .5), 5)
    onset = ndi.gaussian_filter1d(.6 * np.minimum(_norm(rise), rise / 3) + .3 * consonant, 1.5)
    onset = np.clip(onset + .8 * step, 0, 1)
    runs = _runs(active)
    onset[runs[:, 0]] = 1
    # A stable note on either side, not a brief scoop or vibrato excursion.
    jumps = signal.find_peaks(ndi.gaussian_filter1d(step, 1), height=.41, distance=12)[0]
    return active, onset, jumps, smooth


def _phrases(cues, active, onset):
    """Estimate common offset from repeated starts, then snap individual anchors."""
    spans = _runs(active)
    if not len(spans):
        return [], 0
    if not cues:
        return [(int(a), int(b), '', None) for a, b in spans], 0
    starts = spans[:, 0]
    voiced = np.flatnonzero(active)
    sizes = np.array([len(line) for _, _, line in cues])
    raw = np.array([a for a, _, _ in cues])
    shift = 0
    timed = raw[0] is not None
    if timed:
        raw = raw.astype(int)
        # Test first-cue offset and zero. Ignore a single bad first stamp if the
        # remaining lines already coincide with voiced attacks.
        saliency = ndi.maximum_filter1d(onset * active, 23) + active * .5
        def fit(offset):
            return np.interp(raw + offset, np.arange(len(active)), saliency, left=0, right=0).mean()
        candidate = int(starts[0] - raw[0])
        if abs(candidate) > 25 and fit(candidate) > fit(0) + .1:
            shift = candidate
        guesses = raw + shift
    else:
        guesses = voiced[(np.r_[0, sizes.cumsum()[:-1]] * len(voiced) // sizes.sum()).astype(int)]
    boundaries = []
    for i, guess in enumerate(guesses):
        low = boundaries[-1] + 1 if boundaries else 0
        if i == 0 and (not timed or guess < starts[0]):
            guess = starts[0]
        width = 20 if timed else min(150, max(25, sizes[i] * 8))
        a, b = max(low, guess - width), min(len(active), guess + width + 1)
        pos = int(guess)
        if a < b:
            candidates = np.arange(a, b)
            values = onset[a:b] * .6 + active[a:b] * .4 - np.abs(candidates - guess) / width
            if not timed:
                values += np.isin(candidates, starts) * .8
            pos = int(candidates[np.argmax(values)])
        boundaries.append(int(np.clip(pos, low, len(active))))
    result = []
    for i, (stamp, stop, text) in enumerate(cues):
        a = boundaries[i]
        b = boundaries[i + 1] if i + 1 < len(cues) else len(active)
        if stop is not None and stop > stamp:
            b = min(b, a + stop - stamp + 8)
        support = np.flatnonzero(active[a:b])
        if len(support):
            # Ignore isolated residual fragments just ahead of the next cue.
            if timed and len(support) > 30:
                gaps = np.flatnonzero(np.diff(support) >= 60)
                if len(gaps) and len(support) - gaps[-1] <= 26:
                    support = support[:gaps[-1] + 1]
            b = int(a + support[-1] + 1)
            a += int(support[0])
        else:
            b = a
        result.append((a, b, text, stamp))
    return result, shift


def _partition(indices, count, onset, grid, beat, auto_correct=False, anchors=None):
    """DP over voiced time. Pauses carry no syllable-duration pressure."""
    n = len(indices)
    if count == 1:
        return [0, n]
    # Keep candidate sets compact even on long unbroken text.
    value = onset[indices] * .7 + .60 * grid[indices]
    value[np.flatnonzero(np.diff(indices) > 1) + 1] += 1.2
    avg = n / count
    # A common sung rhythm is a regular pulse followed by a sustained syllable.
    # Compare that pulse to the local grid instead of distributing a long final
    # vowel over every preceding word. Keep the grid soft for free rhythm.
    wall = (indices[-1] + 1 - indices[0]) / count
    # A long release can almost double mean syllable duration. Use repeated
    # attack evidence near the beginning to disambiguate half/double pulse.
    def pulse_vote(u):
        k = np.arange(1, min(count, 7))
        at = indices[0] + np.rint(k * u).astype(int)
        near = np.clip(at[:, None] + np.arange(-6, 7), 0, len(onset)-1)
        return float(np.mean(onset[near].max(axis=1))) - .11 * abs(wall/u - 1.25) + .14 * (u < beat * .75)
    choices = [u for u in (beat, beat/2, beat/4) if .92 <= wall/u <= 2.04 and u >= 10]
    pulse = max(choices, key=pulse_vote) if choices else wall
    regular = auto_correct and count >= 4 and pulse != wall and wall < pulse * (1 + 8 / count)
    if not regular:
        pulse = avg
    minimum = min(9, n // count)
    candidates = [np.array([0])]
    back = []
    score = np.zeros(1)
    for i in range(1, count + 1):
        if i == count:
            loc = np.array([n])
        else:
            radius = min(180, round(avg * min(5, count * .28)))
            base = round(avg * i)
            a = max(i * minimum, base - radius)
            b = min(n - (count - i) * minimum, base + radius)
            loc = np.arange(a, b + 1)
            if len(loc) > 60:
                peaks = signal.find_peaks(value[loc], distance=4)[0]
                loc = np.unique(np.r_[loc[peaks[np.argsort(value[loc[peaks]])[-32:]]],
                                      np.linspace(a, b, 24).round().astype(int), base])
            if anchors and anchors[i] is not None:
                # A word timestamp can fall outside the regular pulse window.
                # Keep the neutral path feasible even for unordered/bad cues.
                near = np.searchsorted(indices, anchors[i]) + np.arange(-18, 19)
                loc = np.union1d(loc, near[(near >= i*minimum) & (near <= n-(count-i)*minimum)])
        lengths = loc[:, None] - candidates[-1]
        ratios = lengths / pulse
        cost = .9 * np.minimum((ratios - 1) ** 2, 1.55) + .08 * ratios
        if auto_correct and i == count:
            cost = .13 * np.maximum(0, ratios - 1) + 1.4 * np.maximum(0, 1 - ratios) ** 2
        total = np.where(lengths >= minimum, score - cost, -np.inf)
        best = total.argmax(axis=1)
        score = total[np.arange(len(loc)), best]
        if i < count:
            score += value[loc] - .04 * ((loc - avg * i) / avg) ** 2
            if anchors and anchors[i] is not None:
                score += 2.4 * np.exp(-.5 * ((indices[loc] - anchors[i]) / 10) ** 2)
            if regular:
                # Reward the nearest pulse without prohibiting syncopation.
                delay = (indices[loc] - indices[0] - pulse * i) / pulse
                score += .53 * np.exp(-8 * delay ** 2) - .17 * np.minimum(delay ** 2, 4)
        candidates.append(loc)
        back.append(best)
    path, index = [n], 0
    for i in reversed(range(count)):
        index = back[i][index]
        path.append(int(candidates[i][index]))
    return path[::-1]


def _bend(pitch, conf, a, b, key, duration, policy='measured'):
    raw = pitch[a:b] - key
    if policy == 'none':
        return []
    if policy == 'measured':
        # Missing evidence is not a measured zero. Don't invent a release,
        # compress expression, or clip out-of-range deviations onto the rail.
        valid = np.flatnonzero((pitch[a:b] > 0) & (np.abs(raw) <= 12))
        return [[round(int(i) * duration / (b-a)), round(float(raw[i]) * 100)] for i in valid]
    ok = np.flatnonzero((conf[a:b] > .45) & (np.abs(raw) < 2.8))
    if len(ok) < 6:
        return []
    line = ndi.gaussian_filter1d(np.interp(np.arange(b - a), ok, raw[ok]), 1.35)
    cents = np.clip((line - np.median(line) * .85) * 74, -180, 180)
    points = []
    for frame in range(0, b - a, 4):
        y = round(float(cents[frame]))
        if not points or abs(points[-1][1] - y) >= 5:
            points.append([round(frame * duration / (b - a)), y])
    if max(abs(y) for _, y in points) < 10:
        return []
    return points + [[duration, 0]]


def _consensus(notes, phrases, data, bpm, corrections, review_hints=True):
    """Compare corresponding characters only; never quantize a whole repeated line."""
    pitch, conf = data[:2]
    groups = {}
    rate = 8*bpm
    main = [i for i,n in enumerate(notes) if n['lyric'] != '-']
    cursor = 0
    for phrase in phrases:
        if phrase.get('unaligned'):
            continue
        text = phrase['text']
        if len(text) >= 3:
            groups.setdefault(text, []).append((phrase,main[cursor:cursor+len(text)]))
        cursor += len(text)
    for rows in groups.values():
        if len(rows) < 3:
            continue
        for pos in range(len(rows[0][1])):
            votes = [notes[ix[pos]] for _,ix in rows]
            reliable = [n['key'] for n in votes if n['confidence'] >= .37]
            if len(reliable) < 2:
                continue
            center = round(float(np.median(reliable)))
            support = sum(abs(k-center)<=1 for k in reliable)
            if support < 2 or support <= len(reliable)/2:
                continue
            for phrase, indexes in rows:
                i = indexes[pos]
                while i < len(notes) and (i == indexes[pos] or notes[i]['lyric']=='-'):
                    n = notes[i]
                    i += 1
                    delta = center - n['key']
                    if not (11 <= abs(delta) <= 13 and n['confidence'] < .79 and n['duration'] < rate*.8):
                        continue
                    shift = 12 if delta > 0 else -12
                    a, b = n['start']/rate, (n['start']+n['duration'])/rate
                    corrections.append(dict(reason='repeatRegister', start=round(a,4), end=round(b,4),
                                            detected=n['key'], shift=shift, support=support, reviewRequired=True))
                    # Relative bends are composed after note merges.
                    n['key'] += shift
                    if review_hints:
                        n['reviewRequired'] = phrase['reviewRequired'] = True
    # If an inferred melisma was a spurious octave split, join only that tie.
    affected = {round(c['start']*rate) for c in corrections if c['reason']=='repeatRegister'}
    revised = []
    for n in notes:
        if (n['lyric']=='-' and revised and revised[-1]['key']==n['key'] and
                (n['start'] in affected or revised[-1]['start'] in affected)
                and n['duration']+revised[-1]['duration'] < rate*11.5):
            prev = revised[-1]
            prev['duration'] += n['duration']
            prev['confidence'] = min(prev['confidence'], n['confidence'])
            if review_hints:
                prev['reviewRequired'] = True
            if 'frameRange' in prev:
                prev['frameRange'][1] = n['frameRange'][1]
            else:  # Old callers may pass a previously rendered note list.
                a,b = round(prev['start']*100/rate),round((prev['start']+prev['duration'])*100/rate)
                bend = _bend(pitch,conf,a,b,n['key'],prev['duration'],'legacy')
                prev.pop('bend',None)
                if bend:
                    prev['bend'] = bend
        else:
            revised.append(n)
    return revised


def _emit(regions, data, features, bpm, beat_times, duration, progress, tonic, mode, corrections,
          auto_correct=False, review_hints=False, anchors=None, shift=0):
    pitch, conf, db, hf = data
    active, onset, jumps, smooth = features
    grid = np.zeros(len(pitch))
    for x, y in zip(beat_times, beat_times[1:]):
        for k in range(4):
            i = min(len(grid) - 1, round((x + k * (y - x) / 4) * 100))
            grid[i] = 1 if k % 2 == 0 else .4
    grid = _norm(ndi.gaussian_filter1d(grid, 3))
    notes, phrases, skipped = [], [], 0
    scale = {0,2,4,5,7,9,11} if mode == 'major' else {0,2,3,5,7,8,10}
    root = NAMES.index(tonic)
    reference = np.percentile(db, 90)
    changed = np.zeros(len(pitch), bool)
    for item in corrections:
        changed[round(item['start']*100):round(item['end']*100)] = True
    ticks = lambda frame: round(min(duration, frame / 100) * bpm * 8)
    for line, (a, b, text, stamp) in enumerate(regions):
        if line % 32 == 0:
            progress(.66 + .33 * line / len(regions), '估计逐字边界与目标音符')
        indices = np.flatnonzero(active[a:b]) + a
        if len(indices) < max(1, len(text)) * 9:
            skipped += len(text)
            entry = dict(text=text, start=a / 100, end=b / 100, confidence=0., reviewRequired=True, unaligned=True)
            if stamp is not None:
                entry['inputStart'] = stamp/100
            phrases.append(entry)
            continue
        times = (anchors or {}).get((stamp, text))
        if text:
            aligned = [None if t is None else t+shift for t in times] if times else None
            bounds = _partition(indices, len(text), onset, grid, 6000/bpm, auto_correct, aligned)
            syllables = lazy_pinyin(text, errors=lambda s: list(s))
            initials = lazy_pinyin(text, style=Style.INITIALS, errors=lambda s: list(s))
            finals = lazy_pinyin(text, style=Style.FINALS, errors=lambda s: list(s))
        else:
            attacks = signal.find_peaks(onset[indices], height=.58, distance=12)[0]
            bounds = [0] + [int(k) for k in attacks if min(k, len(indices) - k) >= 10] + [len(indices)]
        first = len(notes)
        for index, (left, right) in enumerate(zip(bounds, bounds[1:])):
            u, v = int(indices[left]), int(indices[right-1]) + 1
            # Only stable internal changes produce a melisma. Do not bridge a
            # silent gap with a continuation; mark such assignments for review.
            pause = np.flatnonzero(~active[u:v])
            gap = bool(len(pause))
            if gap:
                pieces = _runs(active[u:v])
                x, y = max(pieces, key=lambda r:r[1]-r[0])
                u, v = u + int(x), u + int(y)
            cuts = [u]
            for j in jumps[np.searchsorted(jumps, u + 12):np.searchsorted(jumps, v - 11)]:
                if j - cuts[-1] < 12:
                    continue
                before, after = smooth[j-11:j-2], smooth[j+2:j+11]
                if abs(np.median(before) - np.median(after)) > 1.19 and max(before.std(), after.std()) < .55:
                    cuts.append(int(j))
            cuts.append(v)
            for start, stop in zip(cuts, cuts[1:]):
                count = math.ceil((stop - start) / 1150)
                splits = np.linspace(start, stop, count + 1).round().astype(int).tolist()
                for x, y in zip(splits, splits[1:]):
                    begin, end = ticks(x), ticks(y)
                    lyric = (text[index] if x == u else '-') if text else ('啦' if x == start else '-')
                    segment = smooth[x:y]
                    middle = segment[len(segment)//5:len(segment)-len(segment)//8]
                    center = float(np.median(middle))
                    key = int(round(center))
                    if auto_correct and mode != 'unknown' and (key-root) % 12 not in scale and abs(center-key) > .26:
                        delta = 1 if center > key else -1
                        corrections.append(dict(reason='scaleBias', start=x/100, end=y/100, detected=key, shift=delta))
                        key += delta
                        changed[x:y] = True
                    quality = float(np.mean(conf[x:y]) * np.mean(np.abs(segment - key) < 1.1))
                    leap = bool(notes) and abs(notes[-1]['key'] - key) > 10
                    weak = quality < .59 or y-x < 9 or gap or leap or changed[x:y].any() or (bool(text) and x == u and onset[x] < .17)
                    note = dict(start=begin, duration=end-begin, key=key, lyric=lyric,
                                velocity=int(np.clip(88 + (np.median(db[x:y]) - reference) * 1.25, 35, 115)),
                                confidence=round(quality, 3), onsetConfidence=round(float(onset[x]), 3),
                                reviewRequired=bool(review_hints and weak), frameRange=[x,y])
                    if (text and x == u and '\u3400' <= lyric <= '\u9fff' and index < len(syllables)
                            and re.fullmatch('[a-z]{1,12}', syllables[index])):
                        note['pinyin'] = syllables[index]
                        if index < min(len(initials),len(finals)):
                            note.update(initial=initials[index], final=finals[index])
                    if times and x == u and times[index] is not None:
                        note['inputOnset'] = times[index]/100
                    notes.append(note)
        current = notes[first:]
        entry = dict(start=a/100, end=min(b/100, duration), text=text,
                     confidence=round(sum(n['confidence'] for n in current)/len(current), 3),
                     reviewRequired=any(n['reviewRequired'] for n in current))
        if stamp is not None:
            entry.update(inputStart=stamp/100, correction=(a - stamp)/100)
            if abs(a - stamp) > 30:
                entry['reviewRequired'] = True
                entry['timingMismatch'] = True
        phrases.append(entry)
    return notes, phrases, skipped


def _performance(notes, data, policy, duration, corrections):
    """Reference the original frames, never the quantized/edited bend."""
    pitch, conf, db, _ = data
    target = pitch.copy()
    for change in corrections:
        if change['reason'] in ('shortOctave', 'repeatRegister'):
            # Apply an explicit octave shift to the bend reference too, or a
            # full -1200-cent bend would undo a +12 semitone score change.
            section = target[round(change['start']*100):round(change['end']*100)]
            section[section > 0] += change['shift']
    result, skipped = [], 0
    for i, note in enumerate(notes):
        a, b = note['frameRange']
        key = note['key']
        measured = pitch[a:b] > 0
        cents = (pitch[a:b][measured] - key) * 100
        outside = int(np.count_nonzero(abs(target[a:b][measured] - key) > 12))
        skipped += outside
        row = dict(noteIndex=i, start=a/100, end=min(b/100,duration), key=key, frameRange=[a,b],
                   voicedFrames=len(cents), outsideBendRange=outside, source='frames',
                   medianDb=round(float(np.median(db[a:b])),2))
        if len(cents):
            row.update(onsetCents=round(float(cents[0]),1), releaseCents=round(float(cents[-1]),1),
                       medianCents=round(float(np.median(cents)),1), excursionCents=round(float(np.ptp(cents)),1))
        # Estimate modulation on a contiguous voiced interval only. This
        # spectral peak doesn't establish that a singer intended vibrato.
        if len(cents) >= 60:
            lo, hi = max(_runs(measured), key=lambda run:run[1]-run[0])
            if hi-lo >= 60:
                line = pitch[a+lo:a+hi] * 100
                residual = line - ndi.gaussian_filter1d(line, 6)
                power = np.abs(fft.rfft(residual * np.hanning(len(line)), 2048)) ** 2
                freq = fft.rfftfreq(2048, .01)
                band = (freq >= 3) & (freq <= 10)
                peak = int(np.argmax(power*band))
                if power[peak] > 0:
                    share = power[abs(freq-freq[peak]) < 1].sum() / max(1e-8,power.sum())
                    row['modulation'] = dict(hz=round(float(freq[peak]),2), powerShare=round(float(share),3),
                                             rmsCents=round(float(np.std(residual)),1), frameRange=[int(a+lo),int(a+hi)])
        bend = _bend(target, conf, a, b, key, note['duration'], policy)
        if bend:
            note['bend'] = bend
        result.append(row)
    return result, skipped


def _syllables(notes, data, duration):
    """Acoustic boundary candidates, not recognitions of individual phonemes."""
    pitch, conf, db, hf = data
    result = []
    # Aperiodic, relatively bright energy just before a periodic nucleus.
    bright = (hf-db > -15) & (db > max(-68, np.percentile(db,98)-45)) & (conf < .62)
    periodic = (pitch > 0) & (conf >= .45) & (hf-db < -10)
    i = 0
    while i < len(notes):
        n = notes[i]
        j = i+1
        while j < len(notes) and notes[j]['lyric'] == '-':
            j += 1
        a, b = n['frameRange'][0], notes[j-1]['frameRange'][1]
        first = max(notes[i-1]['frameRange'][1] if i else 0, a-22)
        edge = a
        hits = np.flatnonzero(bright[first:a+1]) + first
        if len(hits) >= 2 and hits[-1] >= a-5:
            gaps = np.flatnonzero(np.diff(hits)>3)
            edge = int(hits[gaps[-1]+1] if len(gaps) else hits[0])
        nuclei = _runs(periodic[a:min(b, a+25)])
        vowel = next((a+int(low) for low, high in nuclei if high-low >= 3), None)
        row = dict(lyric=n['lyric'], pinyin=n.get('pinyin'), initial=n.get('initial'), final=n.get('final'),
                   onset=edge/100, vowelStart=vowel/100 if vowel is not None else None, offset=min(b/100,duration),
                   confidence=n['confidence'], noteIndices=list(range(i,j)),
                   onsetEvidence='highFrequency' if edge<a else 'noteBoundary',
                   vowelEvidence='periodic' if vowel is not None else None)
        if 'inputOnset' in n:
            row.update(inputOnset=n['inputOnset'], correction=round(edge/100-n['inputOnset'],3))
        result.append(row)
        i = j
    return result


def _repeats(phrases, notes):
    """Compare time-normalized contours, including lines with different words.

    A bounded nearest-neighbor search, not a song structure classifier. Record
    octave disagreement separately so a repeated tune isn't silently rewritten.
    """
    bank = np.empty((len(phrases), 32))
    lengths = np.zeros(len(phrases))
    original, matches, text_index = [], [], {}
    cursor = 0
    for i, phrase in enumerate(phrases):
        start = cursor
        while cursor < len(notes) and notes[cursor]['frameRange'][0] < round(phrase['end']*100):
            cursor += 1
        line = notes[start:cursor]
        if len(line)<3 or phrase.get('unaligned'):
            continue
        a, b = line[0]['frameRange'][0], line[-1]['frameRange'][1]
        times = a + (np.arange(32)+.5)*(b-a)/32
        ix = np.searchsorted([n['frameRange'][0] for n in line], times, side='right')-1
        contour = np.array([n['key'] for n in line])[ix]
        contour = np.where(times < np.array([n['frameRange'][1] for n in line])[ix], contour, np.nan)
        row = len(original)
        prior = np.arange(max(0,row-512),row)
        text = phrase['text']
        if text and text in text_index and text_index[text] < row-512:
            prior = np.r_[text_index[text], prior]
        if text:
            text_index[text] = row
        bank[row] = contour
        lengths[row] = b-a
        original.append(i)
        if not len(prior):
            continue
        diff = np.abs(bank[prior]-contour)
        valid = np.isfinite(diff)
        overlap = valid.sum(axis=1)
        close = valid & (np.abs((diff+6)%12-6)<=1)
        score = close.sum(axis=1)/np.maximum(1,overlap)
        ratio = lengths[prior]/lengths[row]
        eligible = (overlap>=20) & (score>=.72) & (ratio>=.55) & (ratio<=1.8)
        if not eligible.any():
            continue
        k = int(np.argmax(np.where(eligible,score-.12*np.abs(np.log(ratio)), -1)))
        other = original[prior[k]]
        matches.append(dict(phraseIndices=[other,i], pitchClassAgreement=round(float(score[k]),3),
                            sameText=bool(text and text==phrases[other]['text']), sharedBins=int(overlap[k]),
                            octaveBins=np.flatnonzero(close[k] & (diff[k]>=11)).tolist(), bins=32))
    return matches


def transcribe(source, vocal, lyrics, outdir, progress, options):
    """Analyze time-aligned WAV files. Return strict JSON values, no generated files."""
    options = options or {}
    policy = options.get('pitchPolicy', 'measured')
    auto_correct = options.get('autoCorrect', False)
    review_hints = options.get('reviewHints', False)
    if policy not in ('measured', 'legacy', 'none'):
        raise ValueError('pitchPolicy 仅支持 measured、legacy 或 none')
    if type(auto_correct) is not bool or type(review_hints) is not bool:
        raise ValueError('autoCorrect 和 reviewHints 必须为布尔值')
    anchors = {}
    kind, cues = _lyrics(lyrics or '', anchors)
    warnings = ['单主旋律 DSP 候选，非 ASR、音素强制对齐或目标声库实唱；叠唱、八度、字音及起止未验证。',
                '默认 4/4；速度、调性及大小三和弦仅为候选。']
    if source == vocal:
        warnings.append('使用原音频估计主旋律，伴奏与和声可能被识别为主唱。')
    if not cues:
        warnings.append('未提供歌词，使用“啦”占位。')
    progress(0., '读取标准化音频')
    voice, duration = _mono(vocal)
    candidates = []
    data = _pitch(voice, progress, candidates)
    if source != vocal:
        del voice
        voice, source_length = _mono(source)
        if abs(duration - source_length) > .01:
            raise ValueError('原曲和人声长度不一致，请先对齐')
    flux, chroma = _music(voice, progress)
    del voice
    bpm, beats, beat_score = _rhythm(flux, options.get('bpm'))
    key, mode, key_score, chords = _harmony(chroma, beats, duration)
    progress(.63, '检测气口并校正歌词时间')
    corrections = []
    features = _features(*data, corrections, auto_correct)
    regions, shift = _phrases(cues, features[0], features[1])
    notes, phrases, skipped = _emit(regions, data, features, bpm, beats, duration, progress, key, mode, corrections,
                                     auto_correct, review_hints, anchors, shift)
    if cues and auto_correct:
        notes = _consensus(notes, phrases, data, bpm, corrections, review_hints)
    if corrections:
        for change in corrections:
            change['reviewRequired'] = review_hints
        warnings.append(f'已显式启用自动纠偏，草稿有 {len(corrections)} 处处理记录，原始基频未改。')
    progress(.99, '关联原始音高、声韵边界候选与相似乐句')
    performance, unmapped = _performance(notes, data, policy, duration, corrections)
    syllables = _syllables(notes, data, duration) if cues else []
    repeats = _repeats(phrases, notes)
    if unmapped and policy == 'measured':
        warnings.append(f'{unmapped} 个实测帧偏离目标超过 ±1200 音分，未写入弯音；原值保留在 frames。')
    if not notes:
        warnings.append('没有足够的单音有声证据生成乐谱。')
        skipped = sum(len(c[2]) for c in cues)
    if skipped:
        warnings.append(f'{skipped} 字缺少有效时长或声音证据，未写入音符。')
    if review_hints and beat_score < .15:
        warnings.append('节拍证据弱，可能使用了缺省速度；请人工确认。')
    pitch, confidence, db, hf = data
    spans = _runs(features[0])
    breaths = [dict(start=float(a/100), end=float(b/100)) for a,b in zip(spans[:-1,1], spans[1:,0]) if b-a>=12]
    summary = dict(bpm=bpm, key=key, mode=mode, notes=len(notes), lyrics=sum(n['lyric']!='-' for n in notes) if cues else 0,
                   pitchPolicy=policy, autoCorrect=auto_correct, reviewHints=review_hints, asr=False,
                   syllables=len(syllables), repeatPairs=len(repeats), unmappedPitchFrames=unmapped,
                   phrases=len(phrases), pitchCurves=sum('bend' in n for n in notes), corrections=len(corrections),
                   reviewRequired=sum(n['reviewRequired'] for n in notes), unalignedChars=skipped,
                   firstNote=round(notes[0]['start']/(8*bpm),3) if notes else None,
                   range=[min(n['key'] for n in notes),max(n['key'] for n in notes)] if notes else [])
    frames = np.column_stack((np.arange(len(pitch))/100, pitch.round(3), confidence.round(3), db.round(2), hf.round(2))).tolist()
    progress(1., '单音旋律草稿分析完成')
    return dict(duration=duration, bpm=bpm, beats=4, tpq=480, beatTimes=beats, beatConfidence=beat_score,
                key=key, mode=mode, keyConfidence=key_score, chords=chords, frames=frames, notes=notes,
                pitchCandidates=candidates, performance=performance, syllables=syllables, repeats=repeats,
                provenance=dict(method='autocorrelation', frameSeconds=.01, frameWindowSeconds=.064,
                                pitchPolicy=policy, autoCorrect=auto_correct, reviewHints=review_hints,
                                verified=False, source='vocal' if source != vocal else 'input'),
                phrases=phrases, breaths=breaths, summary=summary, warnings=warnings, corrections=corrections,
                alignment=dict(method='heuristic', format=kind, offsetSeconds=shift/100, asr=False,
                               forcedAlignment=False, verified=False, wordAnchors=sum('inputOnset' in s for s in syllables)))
