"""Offline entry for the independent VocoMusic A2 engine. Runs once per isolated subprocess."""
from copy import copy
import hashlib
import json
from pathlib import Path
import re
import sys
from time import perf_counter


# Lightweight checks for suggestions: dictionary, then config + token map for each stage.
# Rendering additionally runs the original full bank, runtime and vocoder verification.
DICTIONARIES = {
    'qixuan-2.7.0': 'd39ff0bead481899f01234bd0a54c77065b6db3d421b3b7771832905328fc88c',
    'beike-0.6.0': '1143b82c6972e3dde6973f688fcf79b345775d29c3450507d671cd36da869c63',
}
RANGES = {'gain': (-36, 12), 'velocity': (.5, 2), 'gender': (-1, 1),
          'breathiness': (-24, 24), 'voicing': (-24, 24)}
VARIANCE = {'breathiness', 'voicing'}


def dictionary(model):
    from resources import digest, safe_file, yaml
    root = Path(model['bank'])
    path = safe_file(root, 'dsdur/dsdict-zh.yaml')
    hashes, tokens = [digest(path)], []
    for group in ('', 'dsdur', 'dspitch', 'dsvariance'):
        folder = root / group
        cfg = safe_file(folder, 'dsconfig.yaml')
        meta = yaml.safe_load(cfg.read_text('utf-8-sig'))
        ph = safe_file(folder, meta['phonemes'])
        hashes.extend([digest(cfg), digest(ph)])
        tokens.append(set(json.loads(ph.read_text('utf-8-sig'))))
    check(hashlib.sha256(''.join(hashes).encode('ascii')).hexdigest() == DICTIONARIES[model['id']],
          'A2 声库词典或音素表已变更，请重新核验')
    # Qixuan has >1M lines after the Chinese section; Beike puts symbols at EOF.
    header = []
    with path.open(encoding='utf-8-sig') as stream:
        for row in stream:
            if row.startswith('- grapheme: en/'):
                break
            header.append(row)
    table = yaml.load(''.join(header), Loader=yaml.BaseLoader)  # also retain literal "no"
    common = set.intersection(*tokens)
    symbols = {s['symbol']: s['type'] for s in table['symbols'] if s['symbol'] in common
               and (s['symbol'].startswith('zh/') or s['symbol'] in ('SP', 'AP'))}
    words = {}
    for entry in table['entries']:
        phones = entry['phonemes']
        if 1 <= len(phones) <= 3 and all(p in symbols for p in phones):
            words.setdefault(entry['grapheme'], phones)
    return symbols, words


def suggest(note, auto, words, attack):
    pinyin = (note.get('pinyin') or auto).strip().lower().replace('ü', 'v')
    out = {'id': note.get('id'), 'pinyin': pinyin, 'phonemes': []}
    phones = words.get(pinyin)
    d = note['duration']
    if not phones:
        return dict(out, error='声库缺少可用音节：' + pinyin)
    if d < len(phones):
        return dict(out, error='音符 tick 数不足以分配音素')
    parts = [d]
    if len(phones) > 1:
        c = note.get('consonant')
        if c is None:
            c = round(min(d // 5, 56 if pinyin[0] in 'sczxjq' else 39) * attack)
        elif type(c) is not int or not 0 <= c < d:
            return dict(out, error='声母 tick 需为小于音符时长的非负整数')
        c = max(1, min(c, d - len(phones) + 1))
        base, extra = divmod(d - c, len(phones) - 1)
        parts = [c] + [base + (i < extra) for i in range(len(phones) - 1)]
    out['phonemes'] = [dict(symbol=p, ticks=t) for p, t in zip(phones, parts)]
    return out


def info(config, source, output):
    from resources import Catalog
    from pypinyin import lazy_pinyin
    t = json.loads(source.read_text('utf-8'))
    check(t['voice'] in DICTIONARIES and t['role'] in core.ROLES, '不支持的声库或角色')
    check(len(t['notes']) <= 5000, '单次最多查询 5000 个音符')
    model = Catalog(config).inspect(t['voice'])  # metadata only, no ONNX session
    symbols, words = dictionary(model)
    attack = core.ROLES[t['role']][2]
    results, heads = [None] * len(t['notes']), []

    def flush():
        if not heads:
            return
        py = lazy_pinyin(''.join(n['lyric'] for _, n in heads))
        for (i, n), auto in zip(heads, py, strict=True):
            results[i] = suggest(n, auto, words, attack)
        heads.clear()

    end = None
    for i, n in sorted(enumerate(t['notes']), key=lambda pair: pair[1]['start']):
        lyric = n.get('lyric') or ''
        if n['start'] != end:
            flush()
        if re.fullmatch('[一-鿿]', lyric):
            heads.append((i, n))
        else:
            results[i] = dict(id=n.get('id'), pinyin='', phonemes=[])
            if lyric != '-':
                flush()
                results[i]['error'] = '请填写单个汉字或连音符 -'
            elif not heads:
                results[i]['error'] = '连音符 - 需要紧接前一个字'
        end = n['start'] + n['duration']
    flush()
    data = dict(symbols=sorted(symbols), supportsVariance=not model['variance_unused'], notes=results)
    with output.open('x', encoding='utf-8') as stream:
        json.dump(data, stream, ensure_ascii=False)
    return dict(ok=True)


def attach_edits(note, raw, voice):
    d, pos = note['duration'], note['start']
    if raw.get('phonemes') is not None:
        phones = raw['phonemes']
        check(note['lyric'] != '-', f'{pos} tick：延音不重复填写音素')
        check(isinstance(phones, list) and 1 <= len(phones) <= 12, '每音须有 1～12 个音素')
        total = 0
        for p in phones:
            check(isinstance(p, dict) and isinstance(p.get('symbol'), str), '音素格式错误')
            total += core.number(p.get('ticks'), 1, d, '音素 tick', True)
        check(total == d, f'{pos} tick：音素时长之和须等于音符时长')
        note['phonemes'] = phones
    curves = raw.get('vocalCurves')
    if curves is None:
        return
    check(isinstance(curves, dict) and curves.keys() <= RANGES.keys(), '人声曲线类型错误')
    check(voice != 'beike-0.6.0' or not VARIANCE.intersection(curves), '贝壳不支持气声和浊声曲线')
    for name, points in curves.items():
        check(isinstance(points, list) and 1 <= len(points) <= 4096, '每条曲线须有 1～4096 个点')
        prev = -1
        for tick, value in points:
            prev = core.number(tick, prev + 1, d, f'{name} 曲线位置（须递增）', True)
            core.number(value, *RANGES[name], name)
    if curves:
        note['vocalCurves'] = curves


def allocations(note, a, b, origin, clock, fps, symbols):
    """Round cumulative boundaries, reserving one acoustic frame per phone."""
    phones = note['phonemes']
    check(b - a >= len(phones), f"{note['start']} tick：音符太短，无法为每个音素保留一帧（约 11.6 ms）")
    boundaries, tick, sustain = [a], note['start'], -1
    for i, p in enumerate(phones):
        symbol = p['symbol']
        if symbol.startswith('zh/') and symbols[symbol] == 'vowel':
            sustain = i
        tick += p['ticks']
        target = round((clock.sec(tick) - origin) * fps)
        boundaries.append(min(b - len(phones) + i + 1, max(boundaries[-1] + 1, target)))
    return [y - x for x, y in zip(boundaries, boundaries[1:])], sustain


class Acoustic:
    """Apply edits at the actual acoustic input, after variance prediction."""
    def __init__(self, session, curves, padding):
        self.session = session
        self.get_inputs = session.get_inputs
        names = {i.name for i in self.get_inputs()}
        check(curves.keys() <= names, '声学模型不支持指定的人声曲线')
        self.curves = {k: core.np.pad(v, padding, mode='edge')[None, :] for k, v in curves.items()}

    def run(self, outputs, feeds):
        for name, curve in self.curves.items():
            if name in VARIANCE:
                feeds[name] = core.np.clip(feeds[name] + curve, -96, 0)
            elif name == 'velocity':
                feeds[name] = feeds[name] * curve
            else:
                feeds[name] = curve
        return self.session.run(outputs, feeds)


def apply_gain(y, line, clock):
    # Unlike acoustic embeddings, gain has sample resolution. Invert the tempo map
    # on the output clock so even a short drawn point between model frames survives.
    np = core.np
    origin = clock.sample(line[0]['start'])
    db = np.zeros(len(y), np.float32)
    for n in line:
        points = n.get('vocalCurves', {}).get('gain')
        if points:
            a, b = clock.sample(n['start']), clock.sample(n['end'])
            ticks = np.interp(np.arange(a, b) / core.RATE, clock.times, clock.ticks)
            db[a-origin:b-origin] = np.interp(ticks - n['start'], *zip(*points))
    # De-click adjacent notes with different endpoint values, not individual drawn points.
    for n in line[1:]:
        at = clock.sample(n['start']) - origin
        if abs(db[at] - db[at-1]) > .1:
            db[at-48:at+48] = np.linspace(db[at-48], db[at+47], 96)
    y *= 10 ** (db / 20)
    hot = np.abs(y) > .9
    y[hot] = np.sign(y[hot]) * (.9 + .099 * np.tanh((np.abs(y[hot]) - .9) / .099))


def edited_render(render, symbols, line, clock, role, words, engine, samples):
    np = core.np
    ds, preset, original = engine
    singer = copy(original)  # keep the loaded sessions, never mutate the next phrase
    origin = clock.sec(line[0]['start'])
    bounds = [0] + [round((clock.sec(n['end']) - origin) * ds.FPS) for n in line]
    times = (np.arange(bounds[-1]) + .5) / ds.FPS
    ticks = np.interp(origin + times, clock.times, clock.ticks)
    curves, custom, syllable = {}, {}, -1
    defaults = dict(gender=core.ROLES[role][0], velocity=1.)
    words = words.copy()
    notes = [n.copy() for n in line]
    for i, n in enumerate(notes):
        a, b = bounds[i:i+2]
        for key, points in n.get('vocalCurves', {}).items():
            if key == 'gain':
                continue
            if key not in curves:
                curves[key] = np.full(len(times), defaults.get(key, 0.), np.float32)
            curves[key][a:b] = np.interp(ticks[a:b] - n['start'], *zip(*points))
        if n['lyric'] == '-':
            if syllable in custom:
                frames, sustain = custom[syllable]
                frames[sustain] += b - a
            continue
        syllable += 1
        if 'phonemes' in n:
            # Local lookup key: two occurrences of the same syllable may have different edits.
            n['pinyin'] = f'@{i}'
            words[n['pinyin']] = [p['symbol'] for p in n['phonemes']]
            custom[syllable] = allocations(n, a, b, origin, clock, ds.FPS, symbols)

    def durations(syllables, ph_seq, word_div, *args, **kwargs):
        body = original._phone_frames(syllables, ph_seq, word_div, *args, **kwargs)
        offset = 0
        for i, count in enumerate(word_div):
            if i in custom:
                frames = custom[i][0]
                check(len(frames) == count and sum(frames) == syllables[i]['frames'], '手动音素分帧错误')
                body[offset:offset + count] = frames
            offset += count
        return body

    if custom:
        singer._phone_frames = durations
    if curves:
        singer.acoustic = Acoustic(original.acoustic, curves, (ds.HEAD_FRAMES, ds.TAIL_FRAMES))
    y = render(notes, clock, role, words, (ds, preset, singer), samples)
    if any('gain' in n.get('vocalCurves', {}) for n in line):
        # After phrase normalization, otherwise a constant dB edit is cancelled.
        apply_gain(y, line, clock)
    return y


def _offline_platform():
    # On bundled CPython 3.12 a denied WMI query makes platform.uname() try
    # `cmd /c ver` before sys.getwindowsversion(). Skip just the shell probe
    # while populating the uname cache used by ONNX Runtime. Keep audit active.
    import platform
    from functools import partial
    probe = getattr(platform, '_syscmd_ver', None)
    if probe is not None:
        try:
            platform._syscmd_ver = partial(probe, supported_platforms=())
            platform.uname()
        finally:
            platform._syscmd_ver = probe


def main():
    global core, check
    if sys.platform != 'win32' or not (__debug__ and sys.flags.isolated and sys.flags.dont_write_bytecode):
        raise RuntimeError('请使用 Windows 原生 Python -I -B -X utf8')
    # Import only bundled source; never import from a voicebank, song or settings file.
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'a2'))
    import core
    check = core.check
    sys.addaudithook(core.offline)
    _offline_platform()
    mode, *args = sys.argv[1:]
    if mode == 'check':
        from importlib.metadata import version
        import numpy, scipy, soundfile, pypinyin, onnxruntime, yaml
        from scipy import signal
        from inference import Singer
        return dict(ok=True, python=sys.version.split()[0], versions={k: version(k) for k in
                    ('numpy','scipy','soundfile','pypinyin','onnxruntime','PyYAML')})
    check(mode in ('info', 'render') and len(args) == 3, 'A2: info|render MODELS INPUT OUTPUT')
    models, source, output = map(Path, args)
    check(all(p.is_absolute() for p in (models, source, output)), 'A2 需要本机绝对路径')
    check(not output.resolve().is_relative_to(models.resolve()), '声库目录只读')
    if mode == 'info':
        return info(models, source, output)
    return core.synthesize(models, source, 'lead', output, sys.modules[__name__])


if __name__ == '__main__':
    start = perf_counter()
    try:
        result = main()
    except Exception as exc:
        result = dict(ok=False, error=f'{type(exc).__name__}: {exc}'[:1200])
    print(json.dumps(dict(result, seconds=round(perf_counter() - start, 3)), ensure_ascii=False), flush=True)
    sys.exit(0 if result['ok'] else 1)
