"""Offline diagnostic PNGs. NumPy + soundfile are part of the analysis runtime.
Windows GDI draws text into a private memory bitmap; no window, browser or Pillow.
"""
import bisect
import ctypes as c
import math
import os
import struct
import zlib

import numpy as np
import soundfile as sf


BG, PANEL, GRID, HEAVY = (12, 21, 35), (20, 32, 50), (35, 51, 70), (57, 77, 100)
INK, DIM, JADE, GOLD = (230, 240, 250), (149, 176, 202), (73, 224, 186), (255, 210, 89)
BLUE, PINK, ORANGE = (113, 182, 255), (246, 145, 199), (255, 149, 92)
LEFT, RIGHT, TOP, WIDTH = 112, 1556, 150, 1600
TITLES = {'vocal-pitch': '歌声基频与音高', 'spectrogram': '时频分析', 'lyrics-beats': '歌词与节拍',
          'phrase-review': '乐句观察', 'word-review': '单字观察',
          'notes': '旋律与调教曲线', 'arrangement': '声部总览', 'compare': '改动前后对照'}
ALIASES = {'pitch': 'vocal-pitch', 'spectrum': 'spectrogram', 'lyrics': 'lyrics-beats',
           'note-overlay': 'notes', 'piano-roll': 'notes', 'overview': 'arrangement', 'comparison': 'compare'}


def _font_layer(rgb, labels):
    # A top-down 32-bit DIB has no row padding. Declare pointer-sized handles on Win64.
    if os.name != 'nt':
        return False
    g = c.WinDLL('gdi32', use_last_error=True)
    ptr, i, u = c.c_void_p, c.c_int, c.c_uint

    def api(name, restype, *params):
        f = getattr(g, name)
        f.argtypes, f.restype = params, restype
        return f

    select = api('SelectObject', ptr, ptr, ptr)
    delete = api('DeleteObject', i, ptr)
    set_color = api('SetTextColor', u, ptr, u)
    write = api('TextOutW', i, ptr, i, i, c.c_wchar_p, i)
    create_font = api('CreateFontW', ptr, *([i] * 13), c.c_wchar_p)
    dc = api('CreateCompatibleDC', ptr, ptr)(None)
    if not dc:
        raise OSError('无法创建离屏字体设备')
    bitmap = old_bitmap = old_font = None
    fonts = {}
    try:
        h, w = rgb.shape[:2]
        info = struct.pack('<IiiHH6I', 40, w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        bits = ptr()
        bitmap = api('CreateDIBSection', ptr, ptr, ptr, u, c.POINTER(ptr), ptr, u)(dc, info, 0, c.byref(bits), None, 0)
        if not bitmap or not bits.value:
            raise OSError('无法创建离屏字体位图')
        old_bitmap = select(dc, bitmap)
        view = np.ctypeslib.as_array((c.c_uint8 * (w*h*4)).from_address(bits.value)).reshape(h, w, 4)
        view[:, :, :3] = rgb[:, :, ::-1]
        api('SetBkMode', i, ptr, i)(dc, 1)
        for x, y, s, color, size in labels:
            if size not in fonts:
                fonts[size] = create_font(-size, 0, 0, 0, 600 if size >= 22 else 400,
                                          0, 0, 0, 1, 0, 0, 4, 0, 'Microsoft YaHei UI')
                if not fonts[size]:
                    raise OSError('无法创建字体')
            old = select(dc, fonts[size])
            if not old_font:
                old_font = old
            r, green, b = color
            set_color(dc, r | (green << 8) | (b << 16))
            write(dc, x, y, s, len(s.encode('utf-16-le'))//2)
        g.GdiFlush()
        rgb[:] = view[:, :, 2::-1]
        return True
    finally:
        if old_font:
            select(dc, old_font)
        if old_bitmap:
            select(dc, old_bitmap)
        for font in fonts.values():
            if font:
                delete(font)
        if bitmap:
            delete(bitmap)
        api('DeleteDC', i, ptr)(dc)


def _chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind+data))


class Canvas:
    def __init__(self, height):
        self.rgb = np.empty((height, WIDTH, 3), dtype=np.uint8)
        self.rgb[:] = BG
        self.labels = []

    def rect(self, x0, y0, x1, y1, color):
        self.rgb[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = color

    def text(self, x, y, label, color=INK, size=17):
        text = str(label).replace('\x00', '').replace('\n', ' ')[:120]
        if text:
            self.labels.append((int(x), int(y), text, color, size))

    def curve(self, xs, ys, color, breaks=None, thick=2):
        # Rasterize successive samples in batches; never connect a silent/invalid frame.
        if not len(xs):
            return
        xs, ys = np.asarray(xs, int), np.asarray(ys, int)
        self.rgb[ys, xs] = color
        for k in range(0, len(xs)-1, 4096):
            x, y = xs[k:k+4097], ys[k:k+4097]
            dx, dy = np.diff(x), np.diff(y)
            steps = np.maximum(abs(dx), abs(dy))
            if breaks is not None:
                steps[np.asarray(breaks[k:k+len(steps)])] = 0
            at = np.repeat(np.arange(len(steps)), steps)
            frac = (np.arange(len(at))-(np.cumsum(steps)-steps)[at])/steps[at]
            xx = x[at] + np.rint(dx[at]*frac).astype(int)
            yy = y[at] + np.rint(dy[at]*frac).astype(int)
            for j in range(thick):
                self.rgb[yy+j, xx] = color

    def save(self, outfile):
        labeled = _font_layer(self.rgb, self.labels)
        h, w = self.rgb.shape[:2]
        scanlines = np.zeros((h, 1+w*3), dtype='u1')
        scanlines[:, 1:] = self.rgb.reshape(h, -1)
        data = zlib.compress(scanlines.tobytes(), 5)
        with open(outfile, 'xb') as f:
            f.write(b'\x89PNG\r\n\x1a\n')
            f.write(_chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)))
            f.write(_chunk(b'IDAT', data))
            f.write(_chunk(b'IEND', b''))
        return labeled


def _clock(p):
    ticks, seconds, rates = [0], [0.], [8*float(p.get('bpm') or 120)]
    for m in p.get('tempo', []):
        seconds.append(seconds[-1]+(m['tick']-ticks[-1])/rates[-1])
        ticks.append(m['tick'])
        rates.append(8*m['bpm'])

    def sec(tick):
        j = max(0, bisect.bisect_right(ticks, tick)-1)
        return seconds[j]+(tick-ticks[j])/rates[j]

    return sec


def _track(p, name):
    tracks = p.get('tracks', [])
    if name:
        hits = [t for t in tracks if name in (t.get('id'), t.get('name'))]
        if not hits and name in ('主唱', 'vocal'):
            hits = [t for t in tracks if t['kind'] == 'vocal']
        if len(hits) != 1:
            raise ValueError('请提供唯一轨道名或 ID')
        return hits[0]
    return next((t for t in tracks if t.get('notes') and t['kind'] == 'vocal'),
                next((t for t in tracks if t.get('notes')), {}))


def _notes(track, sec, lo, hi):
    for n in track.get('notes', []):
        start, end = sec(n['start']), sec(n['start']+n['duration'])
        if start < hi and end > lo:
            yield start, end, n


def _spectrum(cvs, source, lo, hi, bottom):
    # One Hann-windowed FFT per pixel, bounded independently of recording length.
    h, w = bottom-TOP, RIGHT-LEFT
    with sf.SoundFile(source) as f:
        sr = f.samplerate
        size = 2048 if sr <= 48000 else 4096
        window = np.hanning(size)
        hz = min(12000, sr/2)
        bins = np.rint(np.geomspace(hz, 50, h)*size/sr).astype(int)
        palette = np.array([BG, (34, 55, 93), (31, 135, 155), JADE, GOLD, (255, 254, 211)])
        ramp = np.stack([np.interp(np.linspace(0, 5, 256), np.arange(6), a) for a in palette.T], axis=1).astype('u1')
        for i, t in enumerate(np.linspace(lo, hi, w, endpoint=False)):
            at = int(t*sr)-size//2
            if at >= len(f):
                continue
            f.seek(max(0, at))
            val = np.zeros(size)
            pad = max(0, -at)
            val[pad:] = f.read(size-pad, always_2d=True, dtype='float32', fill_value=0).mean(1)
            db = 20*np.log10(1e-9+abs(np.fft.rfft(val*window))[bins]*2/window.sum())
            cvs.rgb[TOP:bottom, LEFT+i] = ramp[np.clip((db+90)*3, 0, 255).astype(int)]
    for freq in [50, 100, 200, 400, 800, 1600, 3200, 6400, 12000]:
        if freq <= hz:
            y = TOP+round(h*math.log(hz/freq)/math.log(hz/50))
            cvs.text(26, y-10, f'{freq} Hz', DIM, 15)
    for i, color in enumerate(ramp):
        cvs.rect(LEFT+i, bottom+76, LEFT+i+1, bottom+92, color)
    cvs.text(LEFT, bottom+98, '-90 dB', DIM, 15)
    cvs.text(LEFT+210, bottom+98, '-5 dB', DIM, 15)
    cvs.text(LEFT+300, bottom+75, f'Hann / {size} 点    ·    对数频率轴    ·    每像素一帧，短瞬态请放大区间', DIM)


def _wave(cvs, source, lo, hi, top, bottom):
    with sf.SoundFile(source) as f:
        edge = np.rint(np.linspace(lo, hi, RIGHT-LEFT+1)*f.samplerate).astype(int)
        if edge[0] >= len(f):
            return
        f.seek(edge[0])
        mid = (top+bottom)//2
        for i, count in enumerate(np.diff(edge)):
            if count < 1:
                continue
            chunk = f.read(count, dtype='float32')
            if not len(chunk):
                break
            amp = int(min(1, np.max(abs(chunk)))*(mid-top))
            cvs.rect(LEFT+i, mid-amp, LEFT+i+1, mid+amp+1, BLUE)


def visualize(source, analysis, project, outfile, options):
    analysis, project, options = analysis or {}, project or {}, options or {}
    view = options.get('view') or 'vocal-pitch'
    view = ALIASES.get(view, view)
    if view not in TITLES:
        raise ValueError('view: '+', '.join(TITLES))
    review = view in ('phrase-review', 'word-review')
    previous = options.get('previousProject') or {}
    if view == 'compare' and not (previous and project):
        raise ValueError('compare 需提供前后两个工程版本')
    if view == 'spectrogram' and not source:
        raise ValueError('spectrogram 需要 WAV 原始素材')
    if source:
        info = sf.info(source)
        if info.format not in ('WAV', 'WAVEX', 'RF64') or info.channels > 8 or not 8000 <= info.samplerate <= 192000:
            raise ValueError('请提供标准化 WAV 音频')
    tracks = project.get('tracks') or []
    if view == 'arrangement' and not tracks:
        raise ValueError('编曲总览需要工程轨道')
    track = _track(project, options.get('track')) if tracks else {}
    before = {}
    if view == 'compare':
        before = next((t for t in previous['tracks'] if t['id'] == track.get('id')), None)
        if before is None:
            before = _track(previous, track.get('name') or options.get('track'))
    sec = _clock(project or analysis)
    past = _clock(previous)
    length = sec(project.get('bars', 0)*project.get('beats', 4)*480)
    frames = np.asarray(analysis.get('frames') or [], dtype=float).reshape(-1, 5)
    if not np.isfinite(frames).all() or len(frames)>200000:
        raise ValueError('音高分析数据异常')
    if not options.get('track') and not track.get('notes') and analysis.get('notes') and view not in ('arrangement', 'compare'):
        track = analysis
    note_sec = _clock(analysis) if track is analysis else sec
    duration = max(length, info.duration if source else 0, float(analysis.get('duration', 0)),
                   frames[-1, 0]+.01 if len(frames) else 0,
                   max((note_sec(n['start']+n['duration']) for n in track.get('notes', [])), default=0),
                   past(previous.get('bars', 0)*previous.get('beats', 4)*480) if view == 'compare' else 0)
    span = options.get('rangeSeconds')
    if span is None:
        span = [0, duration]
    if (not isinstance(span, (list, tuple)) or len(span)!=2 or not all(isinstance(v, (int,float)) and math.isfinite(v) for v in span)
            or not 0 <= span[0] < span[1] <= 1800.01 or span[0] >= duration or min(duration,span[1])-span[0] < .00001):
        raise ValueError('rangeSeconds 需为音频或工程内非空区间 [起,止) 秒')
    lo, hi = float(span[0]), min(float(span[1]), duration)
    frames = frames[(frames[:, 0]>=lo)&(frames[:, 0]<hi)]
    notes, old = list(_notes(track, note_sec, lo, hi)), list(_notes(before, past, lo, hi))
    if view=='spectrogram' and lo>=info.duration:
        raise ValueError('所选区间在 WAV 末尾之后')
    if view not in ('arrangement', 'spectrogram') and not (notes or old or len(frames) or source and lo<info.duration):
        raise ValueError('所选区间无数据，请指定有音符的轨道或分析素材')
    warnings = []
    if (view == 'vocal-pitch' or review) and not len(frames):
        warnings.append('无实测基频帧，仅显示可用的谱面或波形。')
    if review and hi-lo > (4 if view=='word-review' else 30):
        warnings.append('观察区间较长，可用 rangeSeconds 缩小至单字或乐句。')
    layers = options.get('overlays') or ['waveform', 'pitch', 'notes', 'lyrics', 'beats', 'phonemes', 'energy']
    if not isinstance(layers, list) or any(k not in ('waveform','pitch','notes','lyrics','beats','phonemes','energy') for k in layers):
        raise ValueError('overlays 支持 waveform/pitch/notes/lyrics/beats/phonemes/energy')
    overview = view == 'arrangement'
    bottom = TOP+max(420, len(tracks)*55) if overview else (656 if view=='lyrics-beats' else 700)
    cvs = Canvas(bottom+(114 if overview else 378 if review else 208))
    scale = (RIGHT-LEFT-1)/(hi-lo)

    def x(t):
        return LEFT+round((min(hi, max(lo, t))-lo)*scale)

    def xs(ts):
        return LEFT+np.rint((np.clip(ts, lo, hi)-lo)*scale).astype(int)

    cvs.rect(40, 32, 47, 68, JADE)
    cvs.text(65, 28, TITLES[view], INK, 32)
    cvs.text(444, 38, str(project.get('title') or 'VocoMusic')[:24]+'    /    '+('全轨' if overview else str(track.get('name') or '分析素材')[:18]), DIM, 19)
    cvs.text(1280, 38, f'{lo:07.2f}  —  {hi:07.2f} s', INK, 20)
    cvs.rect(LEFT, TOP, RIGHT, bottom, PANEL)
    beats = [] if review and project else analysis.get('beatTimes') or []
    if not beats:
        beats = []
        for i in range(25000):
            t = sec(i*480)
            if t>=hi:
                break
            beats.append(t)
    meter = project.get('beats') or analysis.get('beats') or 4
    if view!='spectrogram' and 'beats' in layers:
        last = -999
        for i, t in enumerate(beats):
            if not lo<=t<hi:
                continue
            xx=x(t)
            if xx-last<5:
                continue
            major = i%meter==0
            cvs.rect(xx, TOP, xx+1, bottom, HEAVY if major else GRID)
            if major and xx-last>=24:
                cvs.text(xx+3, TOP-24, f'B{i//meter+1}', DIM, 14)
            last=xx
    for s in np.linspace(lo, hi, 11):
        xx=x(s)
        cvs.rect(xx, bottom, xx+1, bottom+8, DIM)
        cvs.text(xx-24, bottom+13, f'{s:.2f}', DIM, 16)
    legend=[]
    if view=='spectrogram':
        _spectrum(cvs, source, lo, hi, bottom)
        legend=[(GOLD,'频谱强度 / dBFS 近似值')]
    elif overview:
        legend=[(JADE,'歌声'),(BLUE,'器乐'),(PINK,'音频'),(GOLD,'段落标记')]
        stride=(bottom-TOP)//len(tracks)
        for i,t in enumerate(tracks):
            y0 = TOP+i*stride
            cvs.rect(LEFT, y0, RIGHT, y0+1, HEAVY)
            color = DIM if t.get('mute') else JADE if t['kind']=='vocal' else BLUE
            cvs.text(10, y0+stride//2-11, t['name'][:6], color, 16)
            for start,end,n in _notes(t,sec,lo,hi):
                y=y0+stride-8-round((stride-16)*n['key']/127)
                cvs.rect(x(start), y-2, max(x(start)+1,x(end)), y+2, color)
            for clip in t.get('clips', []):
                start=sec(clip['start']);end=start+clip['length']
                if start<hi and end>lo:
                    cvs.rect(x(start),y0+12,x(end),y0+stride-12,PINK if not t.get('mute') else DIM)
        last=-100
        for mark in sorted(project.get('markers',[]),key=lambda m:m['tick']):
            s=sec(mark['tick']);xx=x(s)
            if lo<=s<hi and xx-last>100:
                cvs.rect(xx,TOP,xx+1,bottom,GOLD);cvs.text(xx,bottom+55,mark['name'][:7],GOLD,15);last=xx
    else:
        voiced=frames[(frames[:,1]>0)&(frames[:,1]<=127)&(frames[:,2]>=(0 if review else .3))]
        keys = [n['key'] for _,_,n in notes+old]
        if review:
            keys.extend(n['key']+cent/100 for _,_,n in notes for _,cent in n.get('bend') or [])
        if len(voiced) and 'pitch' in layers:
            keys.extend([voiced[:,1].min(),voiced[:,1].max()])
        low,high = math.floor(min(keys,default=55))-2,math.ceil(max(keys,default=65))+2
        high=max(high,low+(4 if view=='word-review' else 10))
        per=(bottom-TOP)/(high-low)

        def y(midi):
            return round(bottom-(max(low+.1,min(high-.1,midi))-low)*per)

        for key in range(low+1,high):
            if per<21 and key%(12 if per<6 else 4 if per<11 else 2):
                continue
            yy=y(key)
            color=HEAVY if key%12==0 else GRID
            cvs.rect(LEFT,yy,RIGHT,yy+1,color)
            label=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][key%12]+str(key//12-1)
            cvs.text(24,yy-10,f'{label}   {key}',DIM,15)
        if old:
            legend.append((PINK,'前版音符 / 曲线'))
        if notes and 'notes' in layers:
            legend.append((BLUE,'现版音符' if view=='compare' else '目标音符'))
            legend.append((JADE,'调教音高'))
            if any(n.get('reviewRequired') or n.get('estimate',{}).get('reviewRequired') for _,_,n in notes):
                legend.append((ORANGE,'待复核'))
        if len(voiced) and 'pitch' in layers:
            legend.append((GOLD,'源录音 F0 估计' if review else '实测 F0'))
        if review and 'pitch' in layers:
            peaks=[(x(row[0]),y(row[1][0])) for row in analysis.get('pitchCandidates',[]) if
                   len(row)>1 and lo<=row[0]<hi and low<row[1][0]<high]
            if peaks:
                legend.append((DIM,'门控前首候选'))
                for xx,yy in peaks:
                    cvs.rect(xx-1,yy-2,xx+2,yy+3,DIM)
        if 'notes' in layers:
            for rows,clock,is_old in [(old,past,True),(notes,note_sec,False)]:
                for start,end,n in rows:
                    xx,xx2,yy=x(start),x(end),y(n['key'])
                    ink=PINK if is_old else ORANGE if n.get('reviewRequired') or n.get('estimate',{}).get('reviewRequired') else BLUE
                    half=max(2,min(12,round(per*.36)))
                    if is_old:
                        cvs.rect(xx,yy-half-4,xx2,yy-half-1,ink)
                    else:
                        cvs.rect(xx,yy-half,max(xx+1,xx2-1),yy+half,tuple(v//2 for v in ink))
                        cvs.rect(xx,yy-half,max(xx+1,xx2-1),yy-half+2,ink)
                    points=n.get('bend') or []
                    if points:
                        px=[x(clock(n['start']+tick)) for tick,_ in points]
                        py=[y(n['key']+cent/100) for _,cent in points]
                        cvs.curve(px,py,PINK if is_old else JADE)
        if len(voiced) and 'pitch' in layers:
            breaks=(np.diff(voiced[:,0])>.035)|(abs(np.diff(voiced[:,1]))>3)
            cvs.curve(xs(voiced[:,0]),np.rint(bottom-(voiced[:,1]-low)*per).astype(int),GOLD,breaks,3)
        if 'lyrics' in layers:
            last=-999;skipped=0
            for start,end,n in notes:
                xx=x(start);lyric=n.get('lyric') or ''
                if not lyric:
                    continue
                if xx-last<23:
                    skipped+=1;continue
                # Give F0 and comparison traces an independent text lane, so glides remain visible.
                yy=bottom+47 if view in ('vocal-pitch','compare') else y(n['key'])-40
                if view=='lyrics-beats' or review:
                    yy=bottom+51
                    if not review:
                        cvs.rect(xx,TOP,xx+1,bottom,HEAVY)
                    if n.get('pinyin') and x(end)-xx>43:
                        cvs.text(xx,yy+25,n['pinyin'][:6],DIM,14)
                cvs.text(xx,yy,lyric[:3],INK,19)
                last=xx
            if skipped:
                warnings.append(f'歌词标签过密，省略 {skipped} 个；请缩小查看区间。')
        if 'phonemes' in layers:
            for _,_,n in notes:
                tick=n['start']
                for ph in n.get('phonemes') or []:
                    xx=x(note_sec(tick));tick+=ph['ticks'];xx2=x(note_sec(tick))
                    if xx2>xx:
                        cvs.rect(xx,bottom-24,xx+1,bottom,ORANGE)
                        if xx2-xx>36:
                            cvs.text(xx+2,bottom-23,ph['symbol'].split('/')[-1][:5],ORANGE,14)
        if review:
            # Independent lanes: score, measured/estimated speech timing and pitch deviations.
            # Absolute F0 above stays in the recording's key even after a score transposition.
            if 'lyrics' in layers:
                cvs.text(18,bottom+51,'谱面',INK,16)
            if 'phonemes' in layers:
                last=-999
                for s in analysis.get('syllables',[]):
                    a,b,v=s.get('onset'),s.get('offset'),s.get('vowelStart')
                    if a is None or b is None or a>=hi or b<=lo:
                        continue
                    left,right=x(a),x(b)
                    cvs.rect(left,bottom+119,right,bottom+124,JADE)
                    if v is not None and a<=v<=b:
                        cvs.rect(left,bottom+119,x(v),bottom+124,ORANGE)
                    if left-last>24:
                        cvs.text(left,bottom+98,s.get('lyric','')[:2],DIM,15);last=left
                if last>=0:
                    cvs.text(18,bottom+98,'音节估计',DIM,16)
                    legend.extend([(ORANGE,'元音前估计'),(JADE,'元音起至尾')])
            if 'notes' in layers:
                mid=bottom+193
                max_cent=max([25]+[abs(c) for _,_,n in notes for _,c in n.get('bend') or []])
                cvs.rect(LEFT,mid-49,RIGHT,mid+50,PANEL)
                cvs.rect(LEFT,mid,RIGHT,mid+1,HEAVY)
                cvs.text(18,mid-49,f'+{max_cent:g} c',DIM,15)
                cvs.text(18,mid-10,'谱面偏移',JADE,16)
                cvs.text(18,mid+29,f'−{max_cent:g} c',DIM,15)
                missing=True
                for start,end,n in notes:
                    cvs.rect(x(start),mid-49,x(start)+1,mid+50,HEAVY)
                    pts=n.get('bend') or []
                    if pts:
                        missing=False
                        px=[x(note_sec(n['start']+dt)) for dt,_ in pts]
                        py=[mid-round(c*45/max_cent) for _,c in pts]
                        cvs.curve(px,py,JADE)
                        for xx,yy in zip(px,py):
                            cvs.rect(xx-1,yy-2,xx+2,yy+3,JADE)
                if missing:
                    cvs.text(LEFT+12,mid-34,'无谱面弯音控制点',DIM,16)
        top=bottom+(260 if review else {'lyrics-beats':111,'vocal-pitch':84,'compare':84}.get(view,60))
        base=bottom+(341 if review else 170)
        if source and 'waveform' in layers:
            cvs.text(19,top,'WAV 峰值',BLUE,15)
            _wave(cvs,source,lo,hi,top,base)
        if len(frames) and 'energy' in layers:
            for idx,ink,title in [(3,JADE,'能量 dB'),(4,ORANGE,'高频 dB')]:
                cvs.text(19,top+(idx-2)*21,title,ink,15)
                yvals=np.rint(top+(base-top)*np.clip(-frames[:,idx]/80,0,1)).astype(int)
                cvs.curve(xs(frames[:,0]),yvals,ink,np.diff(frames[:,0])>.035)
            cvs.text(LEFT,base+7,'能量刻度：顶部 0 dB，底部 −80 dB',DIM,14)
    xx=LEFT
    for color,label in legend:
        cvs.rect(xx,99,xx+20,104,color);cvs.text(xx+28,90,label,DIM,17);xx+=max(166,len(label)*18+60)
    if not cvs.save(outfile):
        warnings.append('系统不支持 Windows GDI，仅绘图形，无字体标签。')
    return {'view':view,'path':str(outfile),'width':WIDTH,'height':cvs.rgb.shape[0],
            'rangeSeconds':[lo,hi],'notes':len(notes),'previousNotes':len(old),
            'frames':len(frames),'tracks':len(tracks) if overview else int(bool(track)),
            'warnings':warnings}
