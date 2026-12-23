"""Write EAC-MUSIC v1 scores, without invoking DSH, a synthesizer or a network.

All musical time arguments are in quarter-note beats, starting at zero. Use
tick(n) for exact 480 TPQ offsets. Measure numbers start at 1.
"""
from bisect import bisect_right
from fractions import Fraction
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5
import json
import math
import re
import unicodedata

__all__ = ['Project', 'Phrase', 'Pattern', 'Section', 'ScoreError', 'tick', 'midi', 'TPQ']
TPQ = 480
_KINDS = {'keys': ('键盘', '#8eafff'), 'vocal': ('主唱', '#f68e99'),
          'guitar': ('吉他', '#f6bc79'), 'bass': ('贝斯', '#b49afa'),
          'drums': ('鼓组', '#7dd4ed'), 'pad': ('铺底', '#94b476'),
          'bell': ('钟琴', '#c5d67f')}
_EXTERNAL = {'agml': ('guitar', 40, 76), 'abpl': ('bass', 28, 64),
             'pianoteq': ('keys', 21, 108), 'pianoteq-b': ('keys', 21, 108),
             'pianoteq-w2': ('keys', 21, 108), 'salamander': ('drums', 0, 127)}
_VOICES = {'绮萱': 'qixuan-2.7.0', '贝壳': 'beike-0.6.0'}
_DRUMS = {'kick': 36, 'snare': 38, 'hat': 42, 'open': 46, 'tom': 45,
          'crash': 49, 'ride': 51, 'pedal': 44}
_FX = dict(low=0, mid=0, high=0, reverb=0, delay=0, compress=0)
_LIMIT = 100_000
_UNSET_GAIN = object()


class ScoreError(ValueError):
    """An invalid event, or a bounded report of incompatible score data."""


def _require(ok, why):
    if not ok:
        raise ScoreError(why)


def _num(value, lo, hi, label, integer=False):
    valid = type(value) is int or (not integer and type(value) is float and math.isfinite(value))
    _require(valid and lo <= value <= hi, f'{label} 应为 {lo}–{hi}{" 整数" if integer else ""}，得到 {value!r}')
    return value


def _text(value, label):
    _require(isinstance(value, str) and value.strip() and
             len(value.encode('utf-16-le')) <= 300 and not re.search(r'[\x00-\x1f]', value),
             f'{label} 必须是非空短文本（≤150）')
    return value


def tick(n):
    """Represent an integer number of ticks in the beat-based public API."""
    _require(type(n) is int, 'tick() 需要整数')
    return Fraction(n, TPQ)


def _beat(value):
    if isinstance(value, Fraction):
        return value
    _require(type(value) is int or (type(value) is float and math.isfinite(value)), '拍数应为实数或 Fraction')
    return Fraction(str(value))


def _pos(value):
    return round(_beat(value) * TPQ)


def midi(pitch):
    """Accept an absolute MIDI key, or a scientific pitch such as C#4 or Eb3."""
    if isinstance(pitch, str):
        match = re.fullmatch(r'([a-gA-G])([b♭#♯]?)(-?\d{1,2})', pitch)
        _require(match, f'未知音名 {pitch!r}，C4=60')
        name, sign, octave = match.groups()
        pitch = (int(octave) + 1)*12 + (0, 2, 4, 5, 7, 9, 11)['CDEFGAB'.index(name.upper())]
        pitch += {'': 0, '#': 1, '♯': 1, 'b': -1, '♭': -1}[sign]
    return _num(pitch, 0, 127, 'MIDI 实响音高', True)


def _id(prefix, *parts):
    # Structured keys keep unrelated insertions from renumbering events.
    # They are identities, not credentials.
    key = json.dumps(parts, ensure_ascii=False, separators=(',', ':'))
    return prefix + uuid5(NAMESPACE_URL, 'eac-music/sdk/v1/' + key).hex


def _identity(sync_id, *default):
    return ('explicit', _text(sync_id, 'sync_id')) if sync_id is not None else ('auto', *default)


def _controls(tuningCents, transpose, performance):
    opts = {}
    if tuningCents is not None:
        opts['tuningCents'] = _num(tuningCents, -100, 100, 'tuningCents')
    if transpose is not None:
        opts['transpose'] = _num(transpose, -24, 24, 'transpose', True)
    if performance is not None:
        choices = {'attack': ('soft', 'normal', 'firm'), 'dynamics': ('natural', 'even', 'wide')}
        _require(isinstance(performance, dict) and performance and
                 all(k in choices and v in choices[k] for k, v in performance.items()),
                 'performance 仅接受 attack=soft/normal/firm、dynamics=natural/even/wide')
        opts['performance'] = performance.copy()
    return opts


def _span(value):
    # Stored fractions get reused by transformations, so bound their precision
    # as well as their value (including scores not written to a track yet).
    x = _beat(value)
    _require(abs(x) <= 2048*12 and max(x.numerator.bit_length(), x.denominator.bit_length()) <= 160,
             '乐句时间或精度超出范围')
    return x


def _scaled(velocity, factor, delta=0):
    return max(1, min(127, round(velocity * factor) + delta))


class Pattern:
    """Reusable relative attacks (beat, duration, velocity), not a generator."""
    _pitched = False

    def __init__(self, rows, *, length=None):
        events = []
        for row in rows:
            _require(len(events) < _LIMIT, '乐句过长')
            _require(isinstance(row, (tuple, list)) and len(row) in ((3, 4) if self._pitched else (3,)),
                     'Phrase 需要 (起拍,时值,音高[,力度])' if self._pitched else 'Pattern 需要 (起拍,时值,力度)')
            at, dur = map(_span, row[:2])
            _require(at >= 0 and dur > 0, '乐句起点需非负、时值需为正')
            vel = 90 if self._pitched and len(row) == 3 else row[-1]
            keys = (midi(row[2]),) if self._pitched else ()
            events.append((at, dur, *keys, _num(vel, 1, 127, '力度', True)))
        _require(events, '乐句不能为空')
        end = max(row[0]+row[1] for row in events)
        self.length = _span(math.ceil(end) if length is None else length)
        _require(self.length >= end, '乐句长度小于音符终点')
        self._rows = tuple(sorted(events, key=lambda row: row[0]))

    def reverse(self):
        """Mirror intervals, including rests, in the local time window."""
        return type(self)(((self.length-at-dur, dur, *tail) for at, dur, *tail in self._rows),
                          length=self.length)

    def stretch(self, factor):
        factor = _span(factor)
        _require(factor > 0, '伸缩比例需为正')
        return type(self)(((at*factor, dur*factor, *tail) for at, dur, *tail in self._rows),
                          length=self.length*factor)

    def shift(self, beats):
        beats = _span(beats)
        return type(self)(((at+beats, *tail) for at, *tail in self._rows), length=self.length+beats)

    def velocity(self, factor):
        factor = _num(factor, 0, 127, '力度倍率')
        return type(self)(((*head, _scaled(v, factor)) for *head, v in self._rows), length=self.length)


class Phrase(Pattern):
    """Reusable pitched motif (beat, duration, key[, velocity])."""
    _pitched = True

    def transpose(self, semitones):
        delta = _num(semitones, -127, 127, '移调半音', True)
        return Phrase(((at, dur, key+delta, v) for at, dur, key, v in self._rows), length=self.length)


class Section:
    """Map local bars to absolute beats. Only the optional marker is serialized."""
    def __init__(self, project, first, bars):
        self._beats = project.beats
        self.start = project.bar(first)
        self.bars = _num(bars, 1, project._data['bars'] - first + 1, '段落小节数', True)
        self.end = project.bar(first + bars)

    def bar(self, n=1, beat=0):
        _num(n, 1, self.bars, '段内小节号', True)
        at = self.start + (n-1)*self._beats + _beat(beat)
        _require(self.start <= at <= self.end, '段内起拍越界')
        return at


def _rig(settings):
    """Validate and copy only the declarative rig; the host resolves user IRs."""
    def fields(value, ranges, required=()):
        _require(type(value) is dict and set(value) <= set(ranges) and set(required) <= set(value),
                 'rig 参数不符：' + '/'.join(ranges))
        return {k: _num(v, *ranges[k], k) for k, v in value.items()}

    out = {}
    for key, value in settings.items():
        if key == 'gate':
            out[key] = fields(value, {'thresholdDb': (-96,0), 'attackMs': (.1,500), 'releaseMs': (1,5000)})
        elif key in ('pre', 'post'):
            _require(type(value) is dict, 'rig 均衡器需要字典')
            data = value.copy()
            bands = data.pop('bands', None)
            eq = fields(data, {'highpass': (20,20000), 'lowpass': (20,20000)})
            _require(eq.get('highpass', 0) < eq.get('lowpass', 20001), '高通频率应低于低通')
            if 'bands' in value:
                _require(type(bands) in (tuple, list) and len(bands) <= 8, '均衡器最多八段')
                limits = {'hz': (20,20000), 'q': (.1,20), 'gainDb': (-24,24)}
                eq['bands'] = [fields(band, limits, limits) for band in bands]
            out[key] = eq
        elif key == 'amp':
            _require(value in ('clean', 'crunch', 'high-gain'), 'amp 需 clean/crunch/high-gain')
            out[key] = value
        elif key == 'cabinet':
            if type(value) is dict:
                path = value.get('path')
                _require(set(value) == {'path'} and type(path) is str and len(path.encode('utf-16-le')) <= 2048 and
                         len(path) > 4 and path.lower().endswith('.wav') and not re.search(r'[:\x00-\x1f]', path) and
                         all(part and not part.endswith(('.', ' ')) for part in re.split(r'[/\\]', path)),
                         'cabinet.path 须为工作区相对 WAV 路径')
                value = value.copy()
            else:
                _require(value in ('1x12', '4x12'), 'cabinet 需 1x12/4x12 或 {path: ...}')
            out[key] = value
        else:
            out.update(fields({key:value}, {'drive': (0,1), 'outputDb': (-60,12)}))
    return out


class Track:
    """Use Project.instrument / Project.vocal / Project.drums to create tracks."""

    def __init__(self, project, kind, name, gain, pan, fx, sync_id=None, **settings):
        self._project = project
        self.kind = kind
        self.name = _text(name, '轨名')
        effects = _FX.copy()
        for k, value in (fx or {}).items():
            _require(k in effects, f'不支持的效果器 {k}')
            lo, hi = (-12, 12) if k in ('low', 'mid', 'high') else (0, 1)
            effects[k] = _num(value, lo, hi, k)
        tid = _id('sdkt_', project._data['id'], _identity(sync_id, kind, name))
        # Old scripts with duplicate unnamed tracks can still export. Do not
        # silently treat their creation order as a stable identity on sync.
        if any(t._data['id'] == tid for t in project._tracks):
            _require(sync_id is None, '轨道 sync_id 重复')
            tid = _id('sdkdup_', tid, len(project._tracks))
        self._implicit_gain = gain is _UNSET_GAIN
        self._data = dict(id=tid, name=name, kind=kind, color=_KINDS[kind][1],
                          notes=[], clips=[], gain=_num(0 if self._implicit_gain else gain, -60, 12, 'gain'),
                          pan=_num(pan, -1, 1, 'pan'), mute=False, solo=False,
                          locked=False, fx=effects, **settings)
        _require(len(project._tracks) < 64, '工程最多 64 轨')
        project._tracks.append(self)

    def _event(self, start, duration, key, velocity=90, lyric=None, detail=None):
        start, duration = _beat(start), _beat(duration)
        at = _pos(start)
        length = _pos(start + duration) - at
        label = f'{self.name} @ {at} tick'
        _require(start >= 0 and length >= 1 and at + length <= self._project.length,
                 f'{label} 起点或时长越界，音长 {length}，工程终点 {self._project.length} tick')
        key = midi(key)
        sounding = midi(key + self._data.get('transpose', 0))
        source = self._data.get('instrument')
        if source in _EXTERNAL:
            _, lo, hi = _EXTERNAL[source]
            _num(sounding, lo, hi, f'{label} {source} 实响音高', True)
        if detail is not None:
            _require(isinstance(detail, dict), f'{label} 细节应为字典')
        identity = _identity((detail or {}).get('sync_id'), at, key)
        n = dict(id=_id('sdkn_', self._data['id'], identity), start=at, duration=length, key=key,
                 velocity=_num(velocity, 1, 127, f'{label} 力度', True))
        singer = self.kind == 'vocal'
        if singer:
            _require(isinstance(lyric, str) and re.fullmatch(r'[一-鿿]|-', lyric),
                     f'{label} 需要单个汉字或延音 -，得到 {lyric!r}')
            n['lyric'] = lyric
        else:
            _require(lyric is None, f'{label} 非人声轨不能带唱词')
        if detail is not None:
            for field, v in detail.items():
                if field == 'sync_id':
                    continue
                if field == 'pinyin' and singer and lyric != '-':
                    _require(isinstance(v, str) and re.fullmatch('[a-zü]{1,8}', v), f'{label} 拼音须为小写无调')
                    n[field] = v.replace('ü', 'v')
                elif field == 'consonant' and singer and lyric != '-':
                    n[field] = _num(v, 0, length-1, f'{label} 声母 tick', True)
                elif field == 'tail_cents':
                    n[field] = _num(v, -1200, 1200, f'{label} 尾音音分')
                elif field == 'bend':
                    _require(len(v) <= 4096, f'{label} 曲线点过多')
                    n[field], prev = [], -1
                    for x, cents in v:
                        prev = _num(x, prev+1, length, f'{label} 弯音相对 tick', True)
                        n[field].append([prev, _num(cents, -1200, 1200, f'{label} 弯音音分')])
                else:
                    raise ScoreError(f'{label} 无效细节 {field!r}')
            sf2 = not singer and source.startswith('sf2-')
            if sf2:
                _require(not (n.get('bend') and n.get('tail_cents')), f'{label} SF2 弯音和尾音不可同时指定')
                _require(not (n.get('bend') or n.get('tail_cents')) or
                         self.kind != 'drums' and self._data.get('preset', {}).get('bank') != 128,
                         f'{label} SF2 鼓轨不支持弯音')
            _require(singer or source == 'builtin' or source.startswith('sfz-') or sf2 or
                     not (n.get('bend') or n.get('tail_cents')),
                     f'{label} {source} 不支持逐音弯音')
        return n

    def notes(self, rows, *, at=0, repeat=1, step=None):
        """(beat, length, key[, velocity[, lyric[, details]]]); atomic per batch."""
        offset = _beat(at)
        _num(repeat, 1, _LIMIT, 'repeat', True)
        gap = _beat(0 if step is None else step)
        _require(repeat == 1 or gap > 0, '重复需要正数步长 step（拍）')
        source = []
        room = _LIMIT - self._project._count
        for row in rows:
            _require((len(source)+1)*repeat <= room, '全曲事件超过 10 万')
            _require(isinstance(row, (list, tuple)) and 3 <= len(row) <= 6,
                     'notes 需要 (起拍,时值,音高[,力度,歌词,细节]) 行')
            source.append(row)
        _require(source, f'{self.name} 空音符批次')
        batch = [self._event(offset + i*gap + _beat(row[0]), *row[1:])
                 for i in range(repeat) for row in source]
        self._data['notes'].extend(batch)
        self._project._count += len(batch)
        return self

    def note(self, start, duration, key, velocity=90, lyric=None, **detail):
        return self.notes([(start, duration, key, velocity, lyric, detail)])

    def rig(self, **settings):
        """Replace the optional effect chain. With no arguments, clear it."""
        if settings:
            self._data['rig'] = _rig(settings)
        else:
            self._data.pop('rig', None)
        return self

    def _play(self, motif, pitches, at, transpose, velocity, repeat, step, offsets, accents, sync_id):
        _num(repeat, 1, _LIMIT, 'repeat', True)
        _num(transpose, -127, 127, '移调半音', True)
        _num(velocity, 0, 127, '力度倍率')
        size = len(motif._rows)*repeat*(len(pitches) if pitches is not None else 1)
        _require(self._project._count+size <= _LIMIT, '全曲事件超过 10 万')
        at, step = _beat(at), motif.length if step is None else _beat(step)
        _require(repeat == 1 or step > 0, '重复需要正数步长 step（拍）')
        if sync_id is not None:
            _text(sync_id, 'sync_id')
        for seq in (offsets, accents):
            _require(type(seq) in (tuple, list) and len(seq) <= _LIMIT, '偏移或力度变化需为列表或元组')
        shifts = tuple(map(_span, offsets)) or (0,)
        deltas = tuple(_num(v, -126, 126, '力度偏移', True) for v in accents) or (0,)

        def events():
            for i in range(repeat):
                for j, row in enumerate(motif._rows):
                    slot = i*len(motif._rows) + j
                    pos = at + step*i + row[0] + shifts[slot % len(shifts)]
                    vel = _scaled(row[-1], velocity, deltas[slot % len(deltas)])
                    for k, key in enumerate(pitches if pitches is not None else (row[2],)):
                        detail = None if sync_id is None else {'sync_id': _id('part_', sync_id, i, j, k)}
                        yield pos, row[1], key + transpose, vel, None, detail
        return self.notes(events())

    def play(self, phrase, *, at=0, transpose=0, velocity=1, repeat=1, step=None,
             offsets=(), accents=(), sync_id=None):
        """Write a pitched motif; optional beat and velocity deltas cycle by row."""
        _require(isinstance(phrase, Phrase), 'play 需 Phrase')
        return self._play(phrase, None, at, transpose, velocity, repeat, step, offsets, accents, sync_id)

    def play_pattern(self, pattern, pitches, *, at=0, transpose=0, velocity=1, repeat=1, step=None,
                     offsets=(), accents=(), sync_id=None):
        """All pitches play at each attack. Use Phrase for a changing melody."""
        _require(type(pattern) is Pattern, 'play_pattern 需 Pattern')
        _require(type(pitches) in (tuple, list) and 0 < len(pitches) <= 128, 'pitches 需 1–128 个音高')
        return self._play(pattern, tuple(map(midi, pitches)), at, transpose, velocity, repeat, step,
                          offsets, accents, sync_id)

    def phrase(self, start, lyrics, notes, *, velocity=90):
        """One Chinese character (or '-') per pitched event. (None, beats) rests."""
        _require(self.kind == 'vocal' and isinstance(lyrics, str), 'phrase 用于人声轨及中文唱词')
        chars = [c for c in lyrics if c == '-' or not (c.isspace() or unicodedata.category(c).startswith('P'))]
        _require(chars and all(re.fullmatch('[一-鿿]|-', c) for c in chars), '请用汉字、标点或 - 延音')
        pos, rows = _beat(start), []
        for item in notes:
            _require(2 <= len(item) <= 4, 'phrase 需要 (音高,时值[,力度,细节])')
            pitch, duration = item[:2]
            duration = _beat(duration)
            _require(duration > 0, '乐句时值必须为正')
            if pitch is not None:
                ch = chars[len(rows)] if len(rows) < len(chars) else None
                rows.append((pos, duration, pitch, item[2] if len(item)>2 else velocity,
                             ch, item[3] if len(item)>3 else None))
            pos += duration
        _require(len(rows) == len(chars), f'{self.name}「{lyrics[:24]}」{len(chars)} 字 / {len(rows)} 音，休止不计字')
        return self.notes(rows)

    def chord(self, start, duration, pitches, velocity=80):
        return self.notes([(start, duration, k, velocity) for k in pitches])

    def strum(self, start, duration, pitches, velocity=80, *, spread=tick(48), direction='down'):
        """Simulated strum: stagger attacks over spread, then release together."""
        _require(direction in ('down', 'up'), '扫弦方向为 down 或 up')
        keys = sorted(map(midi, pitches), reverse=direction == 'up')
        width, length, origin = _beat(spread), _beat(duration), _beat(start)
        _require(0 <= width < length, '扫弦总跨度需小于时值')
        offsets = [width*i/max(1, len(keys)-1) for i in range(len(keys))]
        return self.notes([(origin+off, length-off, k, velocity) for k, off in zip(keys, offsets)])

    def palm_mute(self, start, duration, key, velocity=90, *, gate=.45, sync_id=None):
        """Simulate damping by shortening MIDI gate; no claim of a muted sample."""
        gate = _span(gate)
        _require(0 < gate <= 1, '闷音 gate 需大于 0 且不超过 1')
        return self.note(start, _beat(duration)*gate, key, velocity, sync_id=sync_id)

    def slide(self, start, duration, key, target, velocity=90, *, glide=.5, sync_id=None):
        """Simulate a slide to target over the first glide fraction of the note."""
        glide = _span(glide)
        _require(0 < glide <= 1, '滑音 glide 需大于 0 且不超过 1')
        length = _pos(_beat(start)+_beat(duration)) - _pos(start)
        cents = (midi(target)-midi(key))*100
        _require(0 < abs(cents) <= 1200, '滑音目标与起音需相差 1–12 个半音')
        return self.note(start, duration, key, velocity, sync_id=sync_id,
                         bend=[(0,0), (max(1,round(length*glide)),cents)])

    def hammer_on(self, start, duration, key, target, velocity=90, *, split=.5, second_velocity=None):
        """Simulate hammer-on with two adjacent notes and a softer second attack."""
        split = _span(split)
        _require(0 < split < 1 and midi(target)>midi(key), '击弦需上行且 0 < split < 1')
        first = _beat(duration)*split
        if second_velocity is None:
            second_velocity = _scaled(_num(velocity, 1, 127, '力度', True), .78)
        return self.notes([(start, first, key, velocity),
                           (_beat(start)+first, _beat(duration)-first, target, second_velocity)])

    def vibrato(self, start, duration, key, velocity=90, *, depth=25, cycles=3, delay=0, sync_id=None):
        """Simulate vibrato: whole sine cycles after delay beats, depth in cents."""
        _num(depth, 1, 1200, '揉音深度')
        _num(cycles, 1, 64, '揉音周期数', True)
        length = _pos(_beat(start)+_beat(duration)) - _pos(start)
        begin = _pos(delay)
        _require(0 <= begin and length-begin >= 4*cycles, '揉音延迟或音长不足，每周期至少四 tick')
        steps = min(length-begin, cycles*8)
        points = [(begin+round(i*(length-begin)/steps), round(depth*math.sin(math.tau*cycles*i/steps), 4))
                  for i in range(steps+1)]
        return self.note(start, duration, key, velocity, sync_id=sync_id, bend=points)

    def drums(self, hits, *, at=0, repeat=1, step=None, duration=tick(60)):
        _require(self.kind == 'drums', '请用 Project.drums() 新建鼓轨')
        rows = ((pos, duration, _DRUMS.get(key, key), vel) for pos, key, vel in hits)
        return self.notes(rows, at=at, repeat=repeat, step=step)


class Project:
    def __init__(self, title, bpm=110, bars=16, beats=4, key='', master=0, *, sync_id=None):
        self.beats = _num(beats, 1, 12, '每小节四分音符数', True)
        self.length = TPQ * self.beats * _num(bars, 1, 2048, '小节数', True)
        title = _text(title, '标题')
        self._data = dict(version=1, id=_id('sdkp_', _identity(sync_id, title)), revision=0, title=title,
                          bpm=_num(bpm, 30, 300, 'BPM'), beats=beats, bars=bars,
                          key=_text(key, '调性') if key else '', master=_num(master, -60, 12, 'master'),
                          tempo=[], markers=[])
        self._tracks = []
        self._count = 0

    def bar(self, n, beat=0):
        _num(n, 1, self._data['bars']+1, '小节号', True)
        return (n-1)*self.beats + _beat(beat)

    def section(self, first, bars, name=None):
        section = Section(self, first, bars)
        if name is not None:
            self.marker(section.start, name)
        return section

    def tempo(self, at, bpm):
        pos = _num(_pos(at), 1, self.length-1, '变速 tick（起始速度用 Project 的 bpm 参数）', True)
        table = self._data['tempo']
        _require(len(table)<3000 and all(c['tick']!=pos for c in table), '变速点重复或过多')
        table.append({'tick':pos, 'bpm':_num(bpm, 30, 300, 'BPM')})
        return self

    def marker(self, at, name):
        _require(len(self._data['markers'])<4000, '标记过多')
        pos = _num(_pos(at), 0, self.length, '标记 tick', True)
        self._data['markers'].append({'tick':pos, 'name':_text(name, '段名')})
        return self

    def vocal(self, voice='绮萱', *, name=None, role='natural', gain=0, pan=0, fx=None,
              sync_id=None, tuningCents=None, transpose=None, performance=None):
        if voice == '洛天依':
            _require(role == 'natural', '洛天依角色请分轨命名，声线在 X Studio 调整')
            return Track(self, 'vocal', name or '洛天依', gain, pan, fx, sync_id, pendingSinger=voice,
                         **_controls(tuningCents, transpose, performance))
        voice = _VOICES.get(voice, voice)
        _require(voice in _VOICES.values(), '本机试唱声库仅支持绮萱或贝壳')
        _require(role in ('natural', 'warm', 'bright'), '角色仅支持 natural / warm / bright')
        return Track(self, 'vocal', name or '主唱', gain, pan, fx, sync_id, voice=voice, role=role,
                     **_controls(tuningCents, transpose, performance))

    def instrument(self, source, *, kind=None, name=None, bank=None, program=None, gain=_UNSET_GAIN, pan=0, fx=None,
                   sync_id=None, tuningCents=None, transpose=None, performance=None):
        if source in _KINDS and source != 'vocal':
            _require(kind in (None, source), '内置轨道类型冲突')
            kind, source = source, 'builtin'
        elif source in _EXTERNAL:
            expected = _EXTERNAL[source][0]
            _require(kind in (None, expected), f'{source} 只支持 {expected} 轨')
            kind = expected
        else:
            _require(source == 'builtin' or re.fullmatch(r'(sf2|sfz)-[0-9a-f]{16}', source), '请填写有效的音源 ID')
        _require(kind in _KINDS and kind != 'vocal', '请指定 kind=keys/guitar/bass/drums/pad/bell')
        options = {'instrument': source}
        if bank is not None or program is not None:
            _require(source.startswith('sf2-'), 'bank/program 只用于 SF2')
            options['preset'] = {'bank':_num(0 if bank is None else bank, 0, 16383, 'bank', True),
                                 'program':_num(0 if program is None else program, 0, 127, 'program', True)}
        controls = _controls(tuningCents, transpose, performance)
        if kind == 'drums' or bank == 128:
            _require(not tuningCents and not transpose, '鼓轨或鼓预设不支持移调或微调')
        return Track(self, kind, name or _KINDS[kind][0], gain, pan, fx, sync_id, **options, **controls)

    def drums(self, source='builtin', **options):
        return self.instrument(source, kind='drums', **options)

    def _clock(self):
        positions, rates, times = [0], [self._data['bpm']], [0.0]
        for c in self._data['tempo']:
            times.append(times[-1] + (c['tick']-positions[-1])/(8*rates[-1]))
            positions.append(c['tick'])
            rates.append(c['bpm'])

        def seconds(x):
            i = bisect_right(positions, x)-1
            return times[i] + (x-positions[i])/(8*rates[i])
        return seconds

    def validate(self, *, for_singing=False):
        """Check the full score, not just individual batches. No file or bank access."""
        _require(self._tracks and self._count, '请至少写入一轨和一个音符')
        for k in ('tempo', 'markers'):
            self._data[k].sort(key=lambda c: c['tick'])
        sec = self._clock()
        _require(sec(self.length) <= 1800, '总时长超出 30 分钟')
        errors, warnings, counts = [], [], []
        points = 0
        for tr in self._tracks:
            notes = tr._data['notes']
            notes.sort(key=lambda n: (n['start'], n['key']))
            if tr._data['id'].startswith('sdkdup_'):
                warnings.append(f'{tr.name}: 同类型同名轨无法安全同步，请在首次导入前分别指定 sync_id')
            counts.append({'name':tr.name, 'kind':tr.kind, 'notes':len(notes)})
            singer = tr.kind == 'vocal'
            if not notes:
                errors.append(f'{tr.name}: 空轨，请补写或不要创建此轨')
            local_singer = singer and not tr._data.get('pendingSinger')
            singing_issues = errors if for_singing else warnings
            if local_singer and len(notes)>50000:
                singing_issues.append(f'{tr.name}: 试唱最多 50000 音')
            last, stop, head, long = {}, -1, 0, False
            sf2 = tr._data.get('instrument', '').startswith('sf2-')
            bend_stop = -1
            seen = set()
            for n in notes:
                points += len(n.get('bend', ()))
                x, key = n['start'], n['key']
                y = x + n['duration']
                where = f'{tr.name} 第{x//(self.beats*TPQ)+1}小节 @{x} tick MIDI {key}'
                if key in last and x == last[key][0]:
                    errors.append(f'{where}: 同时同音重复')
                elif n['id'] in seen:
                    errors.append(f'{where}: 音符 sync_id 重复，每音须唯一')
                elif not singer and key in last and x < last[key][1]:
                    warnings.append(f'{where}: 同键重叠，请检查松键')
                seen.add(n['id'])
                last[key] = (x, max(y, last.get(key, (0, 0))[1]))
                if sf2:
                    bent = bool(n.get('bend') or n.get('tail_cents'))
                    if x < (stop if bent else bend_stop):
                        errors.append(f'{where}: SF2 弯音为通道级，重叠音请分轨')
                    if bent:
                        bend_stop = y
                    stop = max(stop, y)
                if not singer:
                    continue
                if x < stop:
                    errors.append(f'{where}: 人声重叠，请分轨')
                if x != stop:
                    head, long = x, False
                    if n['lyric'] == '-':
                        errors.append(f'{where}: 延音 - 必须紧接前字')
                if local_singer and not .079999 <= sec(y)-sec(x) <= 12.000001:
                    singing_issues.append(f'{where}: 试唱单音须 80 ms–12 s')
                if local_singer and sec(y)-sec(head)>30.000001 and not long:
                    singing_issues.append(f'{where}: 连唱超过 30 秒，需留气口')
                    long = True
                stop = max(stop, y)
        _require(points <= 500000, '总曲线点数超过 50 万')
        if errors:
            raise ScoreError(f'共 {len(errors)} 处错误（最多列 12 处）：\n'+'\n'.join(errors[:12]))
        report = dict(duration=round(sec(self.length), 6), events=self._count,
                      tracks=counts, warnings=warnings[:12], warning_count=len(warnings))
        # Only the host knows if an ID is a new lane or a sync. Keep the
        # omission hint out of project data and standalone .eamusic exports.
        implicit = [t._data['id'] for t in self._tracks if t._implicit_gain and
                    (t._data['instrument'] == 'salamander' or t._data['instrument'].startswith('sfz-'))]
        if implicit:
            report['implicitGains'] = implicit
        return report

    def save(self, path):
        """Write a new .eamusic; never modify an existing file or a DSH session."""
        self.validate()
        target = Path(path).expanduser().absolute()
        _require(target.suffix.lower()=='.eamusic', '请提供 .eamusic 文件名')
        body = dict(self._data, tracks=[t._data for t in self._tracks])
        obj = dict(format='EAC-MUSIC', version=1, project=body, versions=[])
        data = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf8')
        _require(len(data)<=48*1024*1024, '工程超过 48 MiB')
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(data)
        return target
