"""Offline stem-to-score *candidates*. The host owns paths, edits and rendering.

Times in the evidence files are seconds from the (untrimmed) stem origin. The
tempo map converts these to 480 TPQ, independently of beat and accent estimates.
No lyric inference, instrument substitution, hand assignment or auto-correction.
"""
from bisect import bisect_right
from pathlib import Path
import math
import os
import tempfile

import numpy as np
import soundfile as sf
from scipy import fft, ndimage, signal


PARTS = {'drums': ('drums', '鼓组'), 'bass': ('bass', '贝斯'),
         'guitar': ('guitar', '吉他'), 'piano': ('keys', '钢琴'),
         'other': ('pad', '其他声部'), 'vocals': ('keys', '人声旋律导音')}
NAMES = 'C C# D Eb E F F# G Ab A Bb B'.split()
TPQ, FPS = 480, 100
MAX_EVENTS = 50000


def _number(value, lo, hi, name, integer=False):
    if (type(value) not in ((int,) if integer else (int, float)) or
            not lo <= value <= hi or not math.isfinite(value)):
        raise ValueError(f'{name} 需在 {lo}–{hi} 内' + ('（整数）' if integer else ''))
    return value


class _Clock:
    def __init__(self, bpm, tempo):
        if not isinstance(tempo, list) or len(tempo) > 3000:
            raise ValueError('tempo 须为最多 3000 项的速度表')
        self.starts, self.ticks, self.rates = [0.], [0], [bpm * TPQ / 60]
        for point in tempo:
            if not isinstance(point, dict):
                raise ValueError('tempo 格式应为 [{tick,bpm}]')
            tick = _number(point.get('tick'), self.ticks[-1] + 1, 2048 * 12 * TPQ, 'tempo.tick', True)
            self.starts.append(self.seconds(tick))
            self.ticks.append(tick)
            self.rates.append(_number(point.get('bpm'), 30, 300, 'tempo.bpm') * TPQ / 60)

    def tick(self, seconds):
        i = bisect_right(self.starts, seconds) - 1
        return self.ticks[i] + (seconds - self.starts[i]) * self.rates[i]

    def seconds(self, tick):
        i = bisect_right(self.ticks, tick) - 1
        return self.starts[i] + (tick - self.ticks[i]) / self.rates[i]


def _mono(path, rate):
    # Integer-second blocks and float32 prevent whole-song stereo FFT allocations.
    with sf.SoundFile(path) as f:
        sr = f.samplerate
        if (f.format not in ('WAV', 'WAVEX', 'RF64') or f.channels not in (1, 2)
                or not 8000 <= sr <= 192000 or not 0 < len(f) <= sr * 1800):
            raise ValueError('需要不超过 30 分钟的单声道或立体声 WAV')
        data = np.empty(math.ceil(len(f) * rate / sr), np.float32)
        i = 0
        for block in f.blocks(sr * 15, dtype='float32', always_2d=True):
            if not np.isfinite(block).all() or np.max(np.abs(block)) > 100:
                raise ValueError('音频含非有限值或异常采样')
            part = signal.resample_poly(block.mean(axis=1), rate, sr)
            data[i:i + len(part)] = part
            i += len(part)
        if i != len(data):
            raise ValueError('音频帧数不符')
        return data, len(f) / sr


def _frames(x, width, hop):
    padded = np.pad(x, (width // 2, width // 2 - 1))
    return np.lib.stride_tricks.sliding_window_view(padded, width)[::hop]


def _spectral(x):
    # Absolute band energies plus broadband positive spectral flux. The drum
    # classifier below is a set of onset hypotheses, not separated drum mics.
    windows = _frames(x, 640, 160)
    win = np.hanning(640).astype('f')
    limits = np.array([30, 115, 180, 380, 900, 2500, 4800, 8000])
    cuts = np.searchsorted(fft.rfftfreq(1024, 1 / 16000), limits)
    band = np.empty((len(windows), len(limits) - 1), 'f')
    flux, rms = np.empty((2, len(windows)), 'f')
    prev = np.zeros(513, 'f')
    for start in range(0, len(windows), 512):
        sl = slice(start, start + 512)
        frames = windows[sl]
        spec = np.abs(fft.rfft(frames * win, 1024))
        rms[sl] = np.sqrt(np.mean(frames[:, 240:400] ** 2, axis=1))
        power = spec ** 2 * (2. / (1024 * (win @ win)))
        band[sl] = np.sqrt(np.add.reduceat(power, cuts, axis=1)[:, :-1])
        log = np.log1p(spec * 10)
        flux[sl] = np.maximum(0, np.diff(log, axis=0, prepend=prev[None])).mean(axis=1)
        prev = log[-1].copy()
    return {'featureTime': np.arange(len(flux)) / FPS, 'bandHz': limits,
            'bandRms': band, 'rms': rms, 'flux': flux}


def _peaks(a, distance, height):
    return signal.find_peaks(np.pad(a, 1), distance=distance, height=max(float(height), 1e-8))[0] - 1


def _event(start, stop, key, score, strength):
    return (float(start), float(stop), int(key), float(np.clip(score, 0, 1)), float(strength))


def _drums(f, duration, threshold):
    band = f['bandRms']
    # Low, low-mid, broad mid and treble transients are independent: a kick
    # and hat at the same instant should not compete for a single note slot.
    energy = np.column_stack([band[:, 0], band[:, 1:3].max(axis=1),
                              band[:, 3:5].max(axis=1), band[:, 5:].max(axis=1)])
    rise = np.maximum(energy - np.pad(energy, ((3, 0), (0, 0)))[:-3], 0)
    scale = np.quantile(rise, .995, axis=0)
    salience = np.minimum(1, rise / np.maximum(scale, max(1e-5, .05 * float(scale.max()))))
    f['drumSalience'] = salience.astype('f')
    events = []
    for lane in range(4):
        for i in _peaks(salience[:, lane], 5, threshold):
            low, body, mid, high = energy[i]
            if lane == 0:
                if low < .22 * max(body, mid, high):
                    continue
                key = 36
            elif lane == 1:
                if body < 1.3 * max(low, mid, high):
                    continue
                key = 45 if band[i, 1] > band[i, 2] else 48
            elif lane == 2:
                if mid < .28 * max(high, low) or body > 1.3 * max(low, mid, high):
                    continue
                key = 38
            else:
                if high < .4 * max(mid, body):
                    continue
                decay = float(energy[i + 6:i + 20, 3].mean()) if i + 6 < len(energy) else 0
                key = 49 if decay > .58 * high else 46 if decay > .24 * high else 42
            onset = i / FPS
            events.append(_event(onset, min(duration, onset + .10), key,
                                 salience[i, lane], energy[i, lane]))
    return sorted(events)


def _periods(x, low, high, width):
    """Normalized overlapping-window correlation with three local alternatives."""
    frames = _frames(x, width, 40)
    lags = np.arange(max(2, math.floor(4000 / high)), math.ceil(4000 / low) + 1)
    freq, quality = np.zeros((2, len(frames), 3), 'f')
    for start in range(0, len(frames), 512):
        sl = slice(start, start + 512)
        v = frames[sl] - frames[sl].mean(axis=1, keepdims=True)
        power = np.pad(np.cumsum(v * v, axis=1), ((0, 0), (1, 0)))
        ac = fft.irfft(np.abs(fft.rfft(v, width * 2)) ** 2)[:, :lags[-1] + 2]
        idx = np.arange(ac.shape[1])
        den = np.sqrt(power[:, width - idx] * np.maximum(0, power[:, -1:] - power[:, idx]))
        ac /= np.maximum(den, 1e-9)
        peaks = (ac[:, lags] > ac[:, lags-1]) & (ac[:, lags] >= ac[:, lags+1])
        strength = peaks * np.maximum(ac[:, lags], 0) * np.exp(-lags / (width * 2))
        rows = np.arange(len(v))[:, None]
        ix = np.argsort(-strength, axis=1)[:, :3]
        periods = lags[ix]
        a, b, c = [ac[rows, periods + off] for off in (-1, 0, 1)]
        offset = np.clip(.5 * (c - a) / np.maximum(1e-8, 2 * b - a - c), -.5, .5)
        mask = strength[rows, ix] > 0
        freq[sl] = np.where(mask, 4000 / (periods + offset), 0)
        quality[sl] = np.where(mask, np.clip(b, 0, 1), 0)
    return freq, quality


def _monophonic(stem, x, f, duration, threshold):
    # Broad pitch limits are for fundamental detection, not a playback range.
    bass = stem == 'bass'
    y = signal.resample_poly(x, 1, 4)
    if bass:
        y = signal.sosfilt(signal.butter(3, 650, fs=4000, output='sos'), y).astype('f')
    hz, conf = _periods(y, 23 if bass else 60, 420 if bass else 1100, 512 if bass else 256)
    f['pitchHz'], f['periodicity'] = hz, conf
    rms, flux = f['rms'], f['flux']
    keys = np.rint(69 + 12 * np.log2(np.maximum(hz[:, 0], 1) / 440)).astype(int)
    keys[(conf[:, 0] < threshold) | (rms < max(1e-5, np.percentile(rms, 98) * .012))] = -1
    keys = ndimage.median_filter(keys, 5, mode='nearest')
    cuts = np.flatnonzero(keys[1:] != keys[:-1]) + 1
    peaks = _peaks(flux, 8, np.percentile(flux, 98) * .55)
    # Re-articulation requires a rise in *level*, not just moving harmonics.
    peaks = peaks[(peaks >= 4) & (rms[np.minimum(peaks + 2, len(rms)-1)] > 1.4 * rms[peaks-4])]
    boundaries = np.unique(np.r_[0, cuts, peaks, len(keys)])
    events = []
    for a, b in zip(boundaries, boundaries[1:]):
        if b-a >= 4 and 0 <= keys[a] <= 127:
            events.append(_event(a / FPS, min(duration, b / FPS), keys[a],
                                 conf[a:b, 0].mean(), rms[a:b].max()))
    return events


def _polyphonic(f, duration, threshold):
    times = f['time']
    if times.ndim != 1 or not len(times) or len(times) > duration * 120 + 200 or not np.isfinite(times).all() or times[0] < 0 or (np.diff(times) <= 0).any():
        raise ValueError('复音检测帧时间异常')
    for name, size in [('note', 88), ('onset', 88), ('contour', 264)]:
        x = f[name]
        if x.shape != (len(times), size) or not np.isfinite(x).all():
            raise ValueError('复音模型帧格式异常：' + name)
    valid = np.searchsorted(times, duration)
    events = []
    for i in range(88):
        note, onset = f['note'][:valid, i], f['onset'][:valid, i]
        if not len(note):
            continue
        # A lower sustain threshold prevents breaking the same decaying tone
        # into fragments when its confidence oscillates around the onset gate.
        strong = note > max(threshold, .05)
        sustained = note > max(threshold * .78, .05)
        active = ndimage.binary_propagation(strong, mask=sustained)
        runs = np.flatnonzero(np.diff(np.r_[False, active, False])).reshape(-1, 2)
        attacks = _peaks(onset, 5, max(.10, min(1, threshold*1.4)))
        for a, b in runs:
            idx = attacks[np.searchsorted(attacks, a):np.searchsorted(attacks, b)]
            edges = np.r_[a, idx[(idx > a + 3) & (idx < b - 3)], b]
            for left, right in zip(edges, edges[1:]):
                stop = times[right] if right < valid else duration
                if stop - times[left] < .055:
                    continue
                ix = min(len(f['rms'])-1, int(times[left] * FPS))
                level = f['rms'][ix:max(ix+1, math.ceil(stop * FPS))].max()
                if level < 1e-5:
                    continue
                strength = note[left:right].mean()
                events.append(_event(times[left], stop, 21 + i, strength, strength * level))
                if len(events) > MAX_EVENTS:
                    raise ValueError('音符候选超过上限，请提高阈值或分段分析')
    return sorted(events)


def _piano_octave_review(f, events):
    """Flag short, faint octave shadows, not weak notes in general.

    Work on raw seconds before quantization. A delayed note activation with
    the same attack peak as a strong lower key can be its second harmonic.
    Keep the original event and its index even when set aside for review.
    """
    times, last, review = f['time'], {}, {}
    for i, (a, b, key, score, _) in enumerate(events):
        lower = last.get(key - 12)
        last[key] = i
        if lower is None or score >= .38 or b - a > .30:
            continue
        start, end, _, base, _ = events[lower]
        if not (0 < a - start <= .05 and b <= end and b - a <= .55 * (end - start)
                and base >= .65 and score <= .5 * base):
            continue
        lo, hi, stop = times.searchsorted([start - .04, a + .05, b])
        col = key - 21
        if f['note'][times.searchsorted(a):stop, col].max() > .45:
            continue
        # Require affirmative evidence on both keys. Separate attacks or
        # a convincing upper strike are good reasons to keep a weak octave.
        attacks = f['onset'][lo:hi, [col - 12, col]]
        u, v = attacks.argmax(axis=0)
        low, high = attacks[u, 0], attacks[v, 1]
        if (low >= .75 and .10 <= high <= .70 * low and
                abs(times[lo + u] - times[lo + v]) <= .015):
            review[i] = lower
    return review


def _meter(envelope, beats):
    if len(envelope) < 100 or np.max(envelope) < 1e-6:
        return [], [], []
    x = np.maximum(0, envelope - ndimage.uniform_filter1d(envelope, 31))
    x = np.minimum(x, np.percentile(x, 99.8) or x.max())
    corr = signal.correlate(x, x, mode='full', method='fft')[len(x)-1:]
    corr /= max(1e-12, float(corr[0]))
    lags = signal.find_peaks(corr[:min(len(x)//2, 201)], height=.05)[0]
    lags = sorted(lags[lags >= 20], key=lambda i: -corr[i])[:5]
    def period_at(i):
        a, b, c = [float(v) for v in corr[i-1:i+2]]
        return min(200., max(20., int(i) + .5*(c-a)/max(1e-9, 2*b-a-c)))

    candidates = [{'bpm': round(60*FPS/period_at(i), 2), 'strength': round(float(corr[i]), 4)} for i in lags]
    if not candidates:
        return [], [], []
    period = period_at(lags[0])
    phases = np.rint(np.arange(len(x)) % period).astype(int)
    phase = int(np.argmax(np.bincount(phases, weights=x)))
    taps = np.rint(np.arange(phase, len(x), period)).astype(int)
    taps = taps[taps < len(x)]
    offset = int(np.argmax(np.bincount(np.arange(len(taps)) % beats, weights=x[taps])))
    return candidates, (taps/FPS).tolist(), (taps[offset::beats]/FPS).tolist()


def _harmony(tracks, duration, clock):
    # Duration-weighted pitch classes on the supplied tempo grid. Candidate
    # strengths are similarities, not calibrated posteriors or key corrections.
    n = min(9000, math.ceil(clock.tick(duration) / TPQ))
    chroma = np.zeros((n, 12))
    for t in tracks:
        if t['stem'] == 'drums':
            continue
        for note in t['notes']:
            a = note['start']; b = a + note['duration']
            for j in range(a//TPQ, min(n, (b+TPQ-1)//TPQ)):
                chroma[j, note['key'] % 12] += (min(b, (j+1)*TPQ) - max(a, j*TPQ)) * note['confidence']
    if not np.any(chroma):
        return [], []
    names, templates = [], []
    for label, intervals in [('', [0, 4, 7]), ('m', [0, 3, 7]), ('7', [0, 4, 7, 10]), ('sus4', [0, 5, 7])]:
        for root in range(12):
            names.append(NAMES[root] + label)
            templates.append(np.isin((np.arange(12)-root) % 12, intervals) / math.sqrt(len(intervals)))
    scores = chroma @ np.array(templates).T / np.maximum(np.linalg.norm(chroma, axis=1, keepdims=True), 1e-9)
    chords = []
    for j, index in enumerate(scores.argmax(axis=1)):
        if np.count_nonzero(chroma[j]) < 2:
            continue
        if chords and chords[-1]['name'] == names[index] and chords[-1]['end'] == j*TPQ:
            chords[-1]['end'] = (j+1)*TPQ
            chords[-1]['strength'] = min(chords[-1]['strength'], round(float(scores[j, index]), 3))
        else:
            chords.append({'name': names[index], 'start': j*TPQ, 'end': (j+1)*TPQ,
                           'strength': round(float(scores[j, index]), 3)})
    total = chroma.sum(axis=0)
    keys = []
    if np.count_nonzero(total) >= 3:
        for suffix, scale in [('', [0, 2, 4, 5, 7, 9, 11]), ('m', [0, 2, 3, 5, 7, 8, 10])]:
            for root in range(12):
                weight = np.isin((np.arange(12)-root) % 12, scale).astype(float)
                weight[root] += .4
                keys.append({'name': NAMES[root]+suffix, 'strength': round(float(total @ weight / (1.4 * total.sum())), 3)})
    if chords:
        chords[-1]['end'] = min(chords[-1]['end'], max(chords[-1]['start']+1, round(clock.tick(duration))))
    return chords, sorted(keys, key=lambda x: -x['strength'])[:4]


def _sections(profiles, duration):
    # Novelty in stem energies on either side of a boundary, not a guessed
    # verse/chorus designation. Return only local maxima above the median.
    n = min(map(len, profiles)) // FPS
    if n < 8:
        return []
    levels = np.array([r[:n*FPS].reshape(n, FPS).mean(axis=1) for r in profiles])
    logs = np.log1p(levels / np.maximum(1e-5, .01 * levels.max(axis=1, keepdims=True)))
    smooth = ndimage.uniform_filter1d(logs, 4, axis=1)
    contrast = np.linalg.norm(smooth[:, 4:] - smooth[:, :-4], axis=0)
    return [{'start': int(i+2), 'strength': round(float(contrast[i]), 3)}
            for i in _peaks(contrast, 4, max(.1, np.median(contrast)*1.5)) if i+2 < duration]


def _evidence(path, data):
    # Never leave a half-written archive for a resumed analysis to consume.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        try:
            np.savez_compressed(tmp, **data)
            tmp.close()
            os.replace(tmp.name, path)
        finally:
            tmp.close()
            Path(tmp.name).unlink(missing_ok=True)


def _guitar(events, tuning, frets):
    # Report all feasible string/fret pairs independently (not a hand solver).
    positions = np.full((len(events), len(tuning)), -1, dtype=np.int16)
    for i, (_, _, key, _, _) in enumerate(events):
        for string, base in enumerate(tuning):
            if 0 <= key - base <= frets:
                positions[i, string] = key - base
    return {'tuning': np.array(tuning), 'fretsByString': positions}


def _parts(stem, notes, split):
    kind, name = PARTS[stem]
    lane = {'stem': stem, 'kind': kind, 'name': name+' · MIDI', 'notes': notes}
    if not split or stem != 'guitar' or not notes:
        return [lane]
    # Optional upper-voice hypothesis only. No claim of isolated guitar stems.
    rhythm, lead = [], []
    for n in sorted(notes, key=lambda x: (x['start'], -x['key'])):
        if lead and lead[-1]['start'] + lead[-1]['duration'] > n['start']:
            rhythm.append(n)
        else:
            lead.append(n)
    return [dict(lane, role=role, name=title, notes=part) for role, title, part in
            [('lead', '吉他 · 高声部候选', lead), ('rhythm', '吉他 · 其余声部', rhythm)] if part]


def _midi_candidates(notes):
    """Resolve note-off ambiguity only in the candidate MIDI view, never in raw events."""
    last, rows = {}, []
    for note in sorted(notes, key=lambda n: (n['start'], n['key'], -n['confidence'])):
        prev = last.get(note['key'])
        if prev is not None:
            if prev['start'] == note['start']:
                prev.setdefault('coincidentIndices', []).append(note['index'])
                prev['duration'] = max(prev['duration'], note['duration'])
                continue
            if prev['start'] + prev['duration'] > note['start']:
                prev['originalDuration'] = prev['duration']
                prev['duration'] = note['start'] - prev['start']
        last[note['key']] = note
        rows.append(note)
    return rows


def analyze(stems, out_dir, onnx, options, progress=None):
    """Return JSON-ready candidate tracks. Raw arrays are only written locally."""
    if not isinstance(stems, dict) or not stems or not stems.keys() <= PARTS.keys():
        raise ValueError('请指定有效声部')
    progress = progress or (lambda fraction, label: None)
    if not isinstance(options, dict):
        raise ValueError('分析参数须为对象')
    beats = _number(options.get('beats', 4), 1, 12, 'beats', True)
    bpm = options.get('bpm')
    tempo = options.get('tempo', [])
    if options.get('device', 'auto') not in ('auto', 'cpu', 'cuda') or type(options.get('splitGuitar', False)) is not bool:
        raise ValueError('device 或 splitGuitar 格式无效')
    if bpm is not None:
        _Clock(_number(bpm, 30, 300, 'bpm'), tempo)
    q = _number(options.get('quantize', 0), 0, 1, 'quantize')
    grid = _number(options.get('gridTicks', 120), 1, TPQ*12, 'gridTicks', True)
    threshold = options.get('threshold')
    if threshold is not None:
        _number(threshold, 0, 1, 'threshold')
    tuning = options.get('tuning', [40, 45, 50, 55, 59, 64])
    if not isinstance(tuning, list) or not 1 <= len(tuning) <= 16:
        raise ValueError('tuning 须为 1–16 个空弦 MIDI 整数')
    for key in tuning:
        _number(key, 0, 127, 'tuning', True)
    frets = _number(options.get('frets', 22), 0, 48, 'frets', True)
    directory = Path(out_dir).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    evidence, decoded, profiles, rhythms = {}, {}, [], []
    octave_pairs, octave_review = {}, []
    total, duration = 0, None
    for j, (stem, wav) in enumerate(stems.items()):
        def stage(fraction, label):
            progress((j + fraction) * .9 / len(stems), stem+' · '+label)
        stage(0, '分析起音与频带')
        x, seconds = _mono(wav, 16000)
        if duration is None:
            duration = seconds
        if abs(seconds-duration) > .05:
            raise ValueError('分轨长度不一致，请从同一起点分离')
        f = _spectral(x)
        if stem not in ('bass', 'vocals'):
            del x
        profiles.append(f['rms'])
        rhythms.append(f['flux'])
        cutoff = threshold if threshold is not None else {'drums': .25, 'bass': .45, 'vocals': .45}.get(stem, .35)
        if stem == 'drums':
            source = 'band-flux'
            events = _drums(f, seconds, cutoff)
        elif stem in ('bass', 'vocals'):
            source = 'periodicity'
            events = _monophonic(stem, x, f, seconds, cutoff)
        else:
            source = 'basic-pitch'
            if __package__:
                from .engine import poly
            else:
                from engine import poly
            result = poly(wav, onnx, device=options.get('device', 'auto'),
                          progress=lambda v, msg: stage(.1+.7*v, msg))
            f.update({k: result[k] for k in ('time', 'onset', 'note', 'contour')})
            del result
            events = _polyphonic(f, seconds, cutoff)
            if stem == 'piano' and threshold is None:
                octave_pairs = _piano_octave_review(f, events)
        total += len(events)
        if total > MAX_EVENTS:
            raise ValueError('音符候选超过 50000，请提高阈值或分段分析')
        stage(.85, '保存未量化候选与原始帧')
        if stem == 'guitar':
            f.update(_guitar(events, tuning, frets))
        f['events'] = np.asarray(events, dtype=float).reshape(-1, 5)
        path = directory / (stem+'.analysis.npz')
        _evidence(path, f)
        evidence[stem] = {'path': str(path), 'frames': len(f.get('time', f['featureTime'])),
                          'events': len(events), 'source': source, 'threshold': cutoff}
        decoded[stem] = events
        del f
        if stem in ('bass', 'vocals'):
            del x
    progress(.91, '估计节拍与重音位置')
    length = min(map(len, rhythms))
    candidates, taps, down = _meter(sum(r[:length] for r in rhythms), beats)
    bpm_source = 'project' if bpm is not None else 'estimated' if candidates else 'fallback'
    if bpm is None:
        bpm = candidates[0]['bpm'] if candidates else 120
    clock = _Clock(bpm, tempo)
    end = max(1, round(clock.tick(duration)))

    def snap(sec):
        tick = clock.tick(sec)
        return round(tick + q * (round(tick/grid)*grid - tick))

    tracks = []
    for stem, events in decoded.items():
        scale = max(1e-8, float(np.percentile([e[4] for e in events], 99))) if events else 1.
        notes = []
        for i, (a, b, key, certainty, strength) in enumerate(events):
            start = min(end-1, snap(a))
            stop = min(end, snap(b))
            note = {'start': start, 'duration': max(1, stop-start), 'key': key,
                    'velocity': min(127, max(1, round(120 * math.sqrt(strength / scale)))),
                    'confidence': round(certainty, 4), 'source': evidence[stem]['source'], 'index': i}
            if stem == 'piano' and i in octave_pairs:
                octave_review.append(dict(note, stem=stem, lowerIndex=octave_pairs[i]))
            else:
                notes.append(note)
        tracks.extend(_parts(stem, _midi_candidates(notes), options.get('splitGuitar') is True))
    progress(.97, '统计和声与分段候选')
    chords, keys = _harmony(tracks, duration, clock)
    sections = _sections(profiles, duration)
    progress(1., '乐器候选完成')
    return {'tracks': tracks, 'bpm': bpm, 'beats': beats, 'tempo': tempo, 'bpmSource': bpm_source,
            'duration': duration, 'tpq': TPQ, 'tempoCandidates': candidates,
            'beatCandidates': taps, 'downbeatCandidates': down, 'chords': chords,
            'sections': sections, 'keyCandidates': keys, 'evidence': evidence, 'octaveReview': octave_review,
            'units': 'notes/chords=480 TPQ；beatCandidates/downbeatCandidates/sections.start=秒；NPZ events[index]=起始秒/结束秒/MIDI/证据强度/相对力度原值；fretsByString=-1 表示不可用',
             'limitations': ['分离串音、八度、重叠起音、鼓件类别和力度均可能误判；证据强度未经概率校准。',
                             '候选 MIDI 同键重击截到下次起音，同刻同键合并；未量化的起止和各次检测仍在 NPZ events。',
                            '鼓组由频带瞬态推测，贝斯与人声按单音估计，不识别歌词；吉他高声部是可选启发式分配，不是独立录音。',
                            '节拍为固定周期候选，不自动覆盖工程速度表。重拍、和弦、调性、段落与弦品仅供参考。']}
