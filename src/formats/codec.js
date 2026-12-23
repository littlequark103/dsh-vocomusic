// Port of EAC Music 0.2 ui/formats.js. No browser APIs, script loading or file access.
import {randomUUID} from 'node:crypto';
export const {midi, readMidi, lrc, svip, readSvip, grid, project, track, check, secondsAt, curveForNote, defaultSvipSinger} = (() => {
  'use strict';
  const TPQ = 480, MAX_BYTES = 32 * 1024 * 1024;
  const MAX_NOTES = 100000, MAX_POINTS = 500000, MAX_TRACKS = 64;
  const utf8 = new TextEncoder(), decode = new TextDecoder('utf-8', {fatal: true});
  const uid = randomUUID;
  const byTick = (a, b) => a.tick - b.tick;
  const byStart = (a, b) => a.start - b.start;
  const end = n => n.start + n.duration;
  function check(ok, message) { if (!ok) throw new Error(message); }
  function range(x, low, high, label) {
    check(Number.isFinite(x) && x >= low && x <= high, `${label} 超出 ${low}–${high}`);
    return x;
  }
  function int(x, low, high, label) {
    check(Number.isInteger(x), `${label} 须为整数`);
    return range(x, low, high, label);
  }
  function text(s, length = 1024) {
    check(typeof s === 'string' && s.length <= length && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s), '文件中的文本过长或含控制字符');
    return s;
  }
  function warn(p, s) { if (!p.warnings.includes(s)) p.warnings.push(s); }
  function project(title) {
    return {version: 1, id: uid(), title, bpm: 120, beats: 4, bars: 1, tempo: [], revision: 0,
      tracks: [], markers: [], master: 0, warnings: []};
  }
  const colors = {vocal: '#f48e60', keys: '#64dfbf', bell: '#e6bd73', bass: '#83a4f3',
    drums: '#de829c', guitar: '#88c4df', pad: '#b89bf0'};
  function track(name, kind) {
    return {id: uid(), name, kind, color: colors[kind], gain: 0, pan: 0, mute: false, solo: false,
      locked: false, notes: [], clips: [], role: 'natural', voice: 'qixuan-2.7.0',
      fx: {low: 0, mid: 0, high: 0, reverb: 0, delay: 0, compress: 0}};
  }
  function meter(n, d) {
    check(d === 4, `暂不支持 ${n}/${d} 拍，工程仅支持分母为 4 的固定拍号`);
    return int(n, 1, 12, '拍号分子');
  }
  function tempo(bpm) { return range(bpm, 30, 300, '速度 BPM'); }
  function grid(p) {
    const length = int(p.bars, 1, 2048, '小节数') * meter(p.beats, 4) * TPQ;
    check((p.tempo || []).length <= 3000 && (p.markers || []).length <= 4000, '变速点超过 3000 或标记超过 4000');
    let last = 0, seconds = 0;
    const changes = [{tick: 0, bpm: tempo(p.bpm)}];
    for (const v of p.tempo || []) {
      seconds += (v.tick - last) / TPQ * 60 / changes[changes.length - 1].bpm;
      last = int(v.tick, last + 1, length - 1, '变速点（须按时间递增）');
      changes.push({tick: last, bpm: tempo(v.bpm)});
    }
    seconds += (length - last) / TPQ * 60 / changes[changes.length - 1].bpm;
    check(seconds <= 1800.000001, '工程超过 30 分钟');
    return {length, changes};
  }
  function ordered(t, length, mono = false) {
    const notes = t.notes.slice().sort(byStart);
    let last = 0;
    for (const n of notes) {
      int(n.start, 0, length - 1, '音符起点');
      int(n.duration, 1, length - n.start, '音符时长');
      int(n.key, 0, 127, '音高');
      check(!mono || n.start >= last, `演唱轨「${t.name}」在 tick ${n.start} 有重叠音符，请先分轨`);
      last = end(n);
    }
    return notes;
  }
  function finish(p, length) {
    check(p.tracks.length, '未找到可导入的音符轨');
    int(p.tracks.length, 1, MAX_TRACKS, '轨道数');
    p.title = p.title.trim() || '导入工程';
    if (p.title.length > 150) { p.title = p.title.slice(0, 149); warn(p, '过长工程标题已截短'); }
    p.bars = Math.max(1, Math.ceil(length / (p.beats * TPQ)));
    const limit = p.bars * p.beats * TPQ;
    if (p.tempo.at(-1)?.tick === limit) { p.tempo.pop(); warn(p, '略过工程结束点处未生效的速度'); }
    grid(p);
    return p;
  }

  // All lengths are bounded by the current chunk, never by the parent file alone.
  class Reader {
    constructor(bytes) {
      check(bytes instanceof Uint8Array && bytes.length && bytes.length <= MAX_BYTES, '文件为空、非二进制或超过 32 MiB');
      this.data = bytes; this.i = 0; this.limit = bytes.length;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    }
    take(n) {
      const at = this.i;
      check(n >= 0 && n <= this.limit - at, '文件截断或数据块长度无效');
      this.i += n;
      return at;
    }
    byte() { return this.data[this.take(1)]; }
    bytes(n) { const at = this.take(n); return this.data.subarray(at, at + n); }
    u16() { return this.view.getUint16(this.take(2)); }
    u32() { return this.view.getUint32(this.take(4)); }
    vlq() {
      let x = 0;
      for (let i = 0; i < 4; i++) {
        const b = this.byte(); x = x * 128 + (b & 127);
        if (b < 128) return x;
      }
      throw new Error('MIDI 可变长整数超过 4 字节');
    }
  }
  class Writer {
    constructor() { this.data = new Uint8Array(4096); this.i = 0; }
    room(n) {
      if (this.i + n <= this.data.length) return;
      check(this.i + n <= MAX_BYTES, '导出文件超过 32 MiB');
      const b = new Uint8Array(Math.min(MAX_BYTES, Math.max(this.i + n, this.data.length * 2)));
      b.set(this.data); this.data = b;
    }
    byte(b) { this.room(1); this.data[this.i++] = b; }
    bytes(b) { this.room(b.length); this.data.set(b, this.i); this.i += b.length; }
    u16(n) { this.byte(n >>> 8); this.byte(n); }
    u32(n) { this.u16(n >>> 16); this.u16(n); }
    vlq(n) {
      int(n, 0, 0xfffffff, 'MIDI 时间差或事件长度');
      for (let s = 21; s > 0; s -= 7) if (n >>> s) this.byte(128 | ((n >>> s) & 127));
      this.byte(n & 127);
    }
    done() { return this.data.slice(0, this.i); }
  }

  // SMF 1: separate conductor; a new MIDI port after every 15 pitched tracks.
  const gm = {keys: 0, bell: 10, guitar: 25, bass: 33, pad: 89, vocal: 53};
  function instrument(program) {
    if (program >= 8 && program <= 15) return 'bell';
    if (program >= 24 && program <= 31) return 'guitar';
    if (program >= 32 && program <= 39) return 'bass';
    if (program >= 52 && program <= 54) return 'vocal';
    if ((program >= 40 && program <= 51) || (program >= 88 && program <= 95)) return 'pad';
    return 'keys';
  }
  function midi(p) {
    const {length, changes} = grid(p), out = new Writer();
    const tracks = p.tracks.filter(t => t.kind !== 'audio' && t.notes.length);
    check(tracks.length, '没有可导出的 MIDI 音符');
    int(tracks.length, 1, MAX_TRACKS, '轨道数');
    out.u32(0x4d546864); out.u32(6); out.u16(1); out.u16(tracks.length + 1); out.u16(TPQ);
    const events = [];
    function meta(tick, type, data) {
      events.push({tick, rank: 1, type, data: typeof data === 'string' ? utf8.encode(text(data)) : data});
    }
    function flush() {
      out.u32(0x4d54726b); const at = out.i; out.u32(0);
      let prev = 0;
      // Simultaneous note-offs precede both lyric and replacement note-on.
      events.sort((a, b) => byTick(a, b) || a.rank - b.rank);
      for (const e of events) {
        out.vlq(e.tick - prev); prev = e.tick;
        if (e.type !== undefined) { out.byte(255); out.byte(e.type); out.vlq(e.data.length); }
        out.bytes(e.data);
      }
      out.vlq(length - prev); out.bytes([255, 47, 0]);
      new DataView(out.data.buffer).setUint32(at, out.i - at - 4);
      events.length = 0;
    }
    meta(0, 3, p.title || 'MIDI'); meta(0, 88, [p.beats, 2, 24, 8]);
    for (const c of changes) {
      const us = Math.round(60000000 / c.bpm);
      meta(c.tick, 81, [us >>> 16, us >>> 8, us]);
    }
    for (const m of p.markers || []) meta(int(m.tick, 0, length, '标记位置'), 6, m.name);
    flush();
    let melodic = 0, drums = 0, count = 0;
    for (const t of tracks) {
      const drum = t.kind === 'drums', port = drum ? drums++ : Math.floor(melodic / 15);
      let ch = drum ? 9 : melodic++ % 15;
      if (!drum && ch >= 9) ch++;
      meta(0, 3, t.name); if (port) meta(0, 33, [port]);
      if (!drum) events.push({tick: 0, rank: 1, data: [192 | ch, gm[t.kind] ?? 0]});
      const held = new Map();
      for (const n of ordered(t, length)) {
        check(++count <= MAX_NOTES, 'MIDI 音符过多');
        check((held.get(n.key) || 0) <= n.start, `「${t.name}」同音高有重叠，请先分轨或缩短音符`);
        held.set(n.key, end(n));
        if (n.lyric) meta(n.start, 5, n.lyric);
        events.push({tick: n.start, rank: 2, data: [144 | ch, n.key, int(n.velocity, 1, 127, '力度')]},
          {tick: end(n), rank: 0, data: [128 | ch, n.key, 0]});
      }
      flush();
    }
    return out.done();
  }

  function readMidi(bytes) {
    const r = new Reader(bytes), p = project('导入 MIDI');
    check(r.u32() === 0x4d546864 && r.u32() === 6, '不是有效的标准 MIDI 文件');
    const format = r.u16(), nTracks = r.u16(), division = r.u16();
    check(format === 0 || format === 1, '仅支持 MIDI 格式 0 / 1，不支持独立序列格式 2');
    int(nTracks, 1, format === 0 ? 1 : MAX_TRACKS + 1, 'MIDI 轨道数');
    check(division && !(division & 0x8000), 'MIDI 时间基准为零或 SMPTE，不支持');
    const tempos = new Map(), meters = new Map(), orphans = [], starts = new Map();
    let length = 0, count = 0, events = 0;
    const tick = raw => Math.round(raw * TPQ / division);
    function decodeName(data) {
      check(data.length <= 4096, 'MIDI 文本过长');
      let s;
      try { s = decode.decode(data); } catch {
        warn(p, '非 UTF-8 文本已尝试按中文 GB18030 解码，请核对');
        s = new TextDecoder('gb18030', {fatal: true}).decode(data);
      }
      return text(s.replace(/[\r\n\t]/g, ' ').trim());
    }
    for (let i = 0; i < nTracks; i++) {
      check(r.u32() === 0x4d54726b, '缺少 MTrk 轨道头');
      const size = r.u32(); check(size <= bytes.length - r.i, 'MTrk 轨道截断');
      r.limit = r.i + size;
      let running = 0, raw = 0, name = '', closed = false;
      const channels = new Map(), active = new Map(), lyrics = [], local = new Map();
      const program = new Uint8Array(16);
      while (r.i < r.limit) {
        check(++events <= 600000, 'MIDI 事件过多');
        raw += r.vlq(); const time = tick(raw);
        check(time <= 76800000, 'MIDI 时间超出范围');
        let status = r.byte();
        if (status < 128) {
          check(running, 'MIDI 缺少运行状态'); status = running; r.i--;
        }
        running = status < 240 ? status : 0;
        if (status === 255) {
          const type = r.byte(), data = r.bytes(r.vlq());
          const sizes = {0: 2, 32: 1, 33: 1, 47: 0, 81: 3, 84: 5, 88: 4, 89: 2};
          check(type < 128 && (!(type in sizes) || sizes[type] === data.length), 'MIDI 元事件格式无效');
          if (type === 47) { check(r.i === r.limit, 'MIDI 轨尾有多余数据'); closed = true; }
          if (type === 3) name = decodeName(data);
          if (type === 5) {
            check(lyrics.length < MAX_NOTES && orphans.length < MAX_NOTES, 'MIDI 歌词事件过多');
            lyrics.push({raw, value: decodeName(data)});
          }
          if (type === 6) {
            check(p.markers.length < 4000, 'MIDI 标记过多');
            p.markers.push({tick: time, name: decodeName(data)});
          }
          if (type === 81) {
            const us = data[0] * 65536 + data[1] * 256 + data[2];
            check(us > 0, 'MIDI 速度无效');
            if (tempos.has(time) && tempos.get(time) !== us) warn(p, '同一时间存在多处速度，以最后一处为准');
            tempos.set(time, us);
            check(tempos.size <= 3002, 'MIDI 变速事件过多');
          }
          if (type === 88) {
            const beats = meter(data[0], 2 ** data[1]);
            check(!meters.has(time) || meters.get(time) === beats, '同一时间有冲突拍号'); meters.set(time, beats);
          }
          continue;
        }
        if (status === 240 || status === 247) {
          r.take(r.vlq()); warn(p, '系统专用消息未导入'); continue;
        }
        check(status < 240, 'MIDI 系统事件不适用于标准文件');
        const op = status >> 4, ch = status & 15, a = r.byte(), b = op === 12 || op === 13 ? 0 : r.byte();
        check(a < 128 && b < 128, 'MIDI 数据字节超出 7 位');
        if (op === 12) {
          if (channels.has(ch) && program[ch] !== a) warn(p, '轨内换乐器未还原，按首音的程序号近似映射');
          program[ch] = a; continue;
        }
        if (op !== 8 && op !== 9) { warn(p, '控制器、踏板、触后及通道弯音未导入'); continue; }
        const key = ch * 128 + a;
        if (op === 9 && b) {
          check(++count <= MAX_NOTES, 'MIDI 音符过多');
          if (!channels.has(ch)) channels.set(ch, track('', ch === 9 ? 'drums' : instrument(program[ch])));
          const n = {id: uid(), start: time, key: a, velocity: b};
          channels.get(ch).notes.push(n);
          if (!active.has(key)) active.set(key, {notes: [], next: 0});
          else warn(p, '同通道同音高重叠，按先入先出配对');
          active.get(key).notes.push({n, raw});
          if (!local.has(raw)) local.set(raw, []);
          local.get(raw).push(n);
          starts.set(raw, starts.has(raw) ? null : n);
        } else {
          const queue = active.get(key);
          if (!queue) { warn(p, '略过没有对应起音的关音事件'); continue; }
          const on = queue.notes[queue.next++];
          if (queue.next === queue.notes.length) active.delete(key);
          check(raw > on.raw, 'MIDI 中存在零时长音符');
          on.n.duration = Math.max(1, time - on.n.start);
          length = Math.max(length, end(on.n));
        }
      }
      check(closed && !active.size, 'MIDI 缺少轨道结束事件或有未关闭音符');
      length = Math.max(length, tick(raw)); r.limit = bytes.length;
      if (!i && name) p.title = name;
      const indexes = new Map();
      for (const l of lyrics) {
        const j = indexes.get(l.raw) || 0, notes = local.get(l.raw);
        if (notes && notes[j]) {
          notes[j].lyric = l.value; indexes.set(l.raw, j + 1);
          if (notes.length > 1) warn(p, '和弦上有歌词，按同刻起音顺序匹配');
        } else orphans.push(l);
      }
      for (const [ch, t] of channels) {
        t.name = (name || `MIDI ${i + 1}`) + (channels.size > 1 ? ` · CH${ch + 1}` : '');
        p.tracks.push(t);
      }
    }
    check(r.i === bytes.length, 'MIDI 文件末尾有多余数据');
    for (const l of orphans) {
      const n = starts.get(l.raw);
      if (n && n.lyric === undefined) n.lyric = l.value;
      else warn(p, '部分歌词未找到唯一的同刻音符，已略过');
    }
    for (const t of p.tracks) {
      if (t.kind !== 'drums' && t.notes.some(n => n.lyric)) { t.kind = 'vocal'; t.color = colors.vocal; }
      if (t.kind === 'vocal' && t.notes.some((n, i) => i && n.start < end(t.notes[i - 1])))
        warn(p, '演唱轨存在重叠音符，合成或导出 SVIP3 前请分轨');
    }
    p.beats = meters.get(0) || 4;
    for (const b of meters.values()) check(b === p.beats, '暂不支持中途变拍');
    for (const [time, us] of [...tempos].sort((a, b) => a[0] - b[0])) {
      const bpm = tempo(Math.round(60000000 / us * 10000) / 10000);
      if (!time) p.bpm = bpm; else p.tempo.push({tick: time, bpm});
    }
    if (TPQ % division) warn(p, '已换算至 480 TPQ，时间取整到最近 tick，极短音最少 1 tick');
    p.markers.sort(byTick);
    return finish(p, length);
  }

  function secondsAt(p) {
    const {changes} = grid(p);
    let s = 0;
    changes.forEach((c, i) => {
      if (i) s += (c.tick - changes[i-1].tick) / (8 * changes[i-1].bpm);
      changes[i] = {...c, s};
    });
    return tick => {
      let lo = 0, hi = changes.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (changes[mid].tick <= tick) lo = mid; else hi = mid;
      }
      const c = changes[lo];
      return c.s + (tick - c.tick) / (8 * c.bpm);
    };
  }

  // A half-beat pause, punctuation or a long line starts a new LRC phrase.
  function lrc(p) {
    const lines = [], {length} = grid(p);
    const clean = s => text(s).replace(/[\[\]\r\n\t]/g, ' ').trim();
    const tracks = p.tracks.filter(t => t.kind === 'vocal' && t.notes.some(n => n.lyric && n.lyric !== '-'));
    for (const t of tracks) {
      let line = '', tick = 0, last = -1;
      function flush() {
        if (line) lines.push({tick, value: (tracks.length > 1 ? clean(t.name) + '：' : '') + line});
        line = '';
      }
      for (const n of ordered(t, length)) {
        const word = clean(n.lyric || '');
        if (!word || word === '-') { if (word === '-') last = end(n); continue; }
        if (n.start - last >= TPQ / 2 || line.length >= 14 || /[，。！？；、,.!?;]$/.test(line)) flush();
        if (!line) tick = n.start;
        if (/[a-z]$/i.test(line) && /^[a-z]/i.test(word)) line += ' ';
        line += word; last = end(n);
      }
      flush();
    }
    check(lines.length, '没有可导出的演唱歌词');
    const pad = n => String(n).padStart(2, '0');
    const output = [`[ti:${clean(p.title || '')}]`], sec = secondsAt(p);
    for (const row of lines.sort(byTick)) {
      const cs = Math.round(sec(row.tick) * 100);
      output.push(`[${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}]${row.value}`);
    }
    return output.join('\r\n') + '\r\n';
  }

  // SVIP3. Field numbers follow A2 xs_builder, not a JSON wrapper. Unknown fields
  // are skipped with a warning; never pass an opaque Any payload through to disk.
  const TYPE = 'type.googleapis.com/xstudio.proto.';
  const SINGER = '75805007-db40-4125-a22e-87742c6d3e65';
  const wire = {i: 0, z: 0, f: 5, s: 2, b: 2, B: 2};
  const schemas = {
    Project: ' ssiBBBb i  i B   B',
    Tempo: ' ii', Beat: ' ib', Meter: ' ii', Master: ' f', Mark: ' is', Any: ' sb',
    Track: ' ffisisiBsiifi',
    Audio: ' ffisisiB', AudioPattern: ' siiiiiis',
    Pattern: ' siiiiiiBBBBBBBBBBis', Note: ' iiissiiiiiibiiff',
    Vibrato: ' fffffffff', Point: ' zf'
  };
  function varint(r, signed = false) {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = r.byte();
      n += (b & 127) * 2 ** shift;
      if (b < 128) {
        check(n <= (signed ? 0x7fffffff : 0xffffffff), 'SVIP3 整数越界');
        return n;
      }
      if (shift === 28) {
        check(signed && b >= 248 && r.u32() === 0xffffffff && r.byte() === 1, 'SVIP3 负整数编码无效');
        return n | 0;
      }
    }
  }
  function unpack(kind, data, p) {
    const schema = schemas[kind], values = [];
    for (let k = 1; k < schema.length; k++) if (schema[k] === 'B') values[k] = [];
    if (!data.length) return values;
    const r = new Reader(data);
    while (r.i < r.limit) {
      const tag = varint(r), id = tag >>> 3, type = tag & 7;
      const code = schema[id];
      check(id && [0, 1, 2, 5].includes(type), 'SVIP3 字段或线型无效');
      if (!code || code === ' ') {
        if (type === 0) {
          let k = 0;
          while (r.byte() >= 128) check(++k < 10, 'SVIP3 可变长整数过长');
        } else r.take(type === 2 ? varint(r) : type === 1 ? 8 : 4);
        warn(p, '存在未识别的 SVIP3 扩展字段，另存时不保留');
        continue;
      }
      check(type === wire[code] && (code === 'B' || values[id] === undefined), `SVIP3 ${kind} 字段 ${id} 类型错误或重复`);
      if (code === 'i') values[id] = varint(r, true);
      else if (code === 'z') { const x = varint(r); values[id] = (x >>> 1) ^ -(x & 1); }
      else if (code === 'f') values[id] = range(r.view.getFloat32(r.take(4), true), -1e9, 1e9, 'SVIP3 浮点值');
      else {
        const bytes = r.bytes(varint(r));
        if (code === 'B') {
          const max = kind === 'Project' && id === 6 ? MAX_TRACKS + 1 : kind === 'Pattern' ? MAX_POINTS : 16384;
          check(values[id].length < max, 'SVIP3 子项过多'); values[id].push(bytes);
        } else if (code === 's') {
          check(bytes.length <= 16384, 'SVIP3 文本过长');
          values[id] = text(decode.decode(bytes), 4096);
        } else values[id] = bytes;
      }
    }
    return values;
  }
  function put(w, x) {
    int(x, -2147483648, 4294967295, 'SVIP3 整数');
    if (x < 0) {
      // int32 is sign-extended to a ten-byte protobuf varint (not zigzag).
      for (let i = 0; i < 4; i++) { w.byte((x & 127) | 128); x >>= 7; }
      w.byte(x | 240); w.u32(0xffffffff); w.byte(1); return;
    }
    while (x >= 128) { w.byte((x & 127) | 128); x >>>= 7; }
    w.byte(x);
  }
  const scratch = new DataView(new ArrayBuffer(4));
  function pack(w, kind, fields) {
    const schema = schemas[kind];
    for (const [key, value] of Object.entries(fields)) {
      if (value == null || value === '' || value === 0) continue;
      const id = Number(key), code = schema[id];
      check(wire[code] !== undefined, 'SVIP3 编码字段无效');
      for (const v of code === 'B' ? value : [value]) {
        put(w, id * 8 + wire[code]);
        if (code === 'i') put(w, int(v, -2147483648, 2147483647, 'SVIP3 整数'));
        else if (code === 'z') put(w, v < 0 ? -2 * v - 1 : 2 * v);
        else if (code === 'f') {
          scratch.setFloat32(0, range(v, -1e9, 1e9, 'SVIP3 浮点值'), true);
          w.u32(scratch.getUint32(0));
        } else if (code === 's') {
          const bytes = utf8.encode(text(v, 4096)); put(w, bytes.length); w.bytes(bytes);
        } else {
          // Patch the canonical length prefix after writing the nested message.
          const at = w.i; w.room(5); w.i += 5; v(w);
          const next = w.i; w.i = at; put(w, next - at - 5);
          w.data.copyWithin(w.i, at + 5, next); w.i += next - at - 5;
        }
      }
    }
  }
  const message = (kind, fields) => w => pack(w, kind, fields);
  const point = ([tick, pitch]) => message('Point', {1: tick, 2: pitch});
  const getPoint = (bytes, p) => {
    const v = unpack('Point', bytes, p);
    return [v[1] ?? 0, v[2] ?? 0];
  };
  function pathForFile(s) {
    const path = text(s, 4096).replace(/\\/g, '/');
    check(/^[a-z]:\//i.test(path) && !/[:*?"<>|\r\n\t]/.test(path.slice(2)) &&
      path.slice(3).split('/').every(v => v && !/[ .]$/.test(v)), 'SVIP3 需要本机绝对文件路径');
    return path;
  }
  function db(volume, ref, p) {
    const gain = volume === 0 ? -60 : 20 * Math.log10(volume / ref);
    if (gain < -60 || gain > 12) warn(p, '超出混音器范围的增益已限制在 -60 至 +12 dB');
    return Math.max(-60, Math.min(12, gain));
  }
  const level = (gain, ref) => gain <= -60 ? 0 : ref * 10 ** ((gain || 0) / 20);
  function pitchValue(x) { return x === -1 ? x : range(x, 0, 127.99999, 'SVIP3 音高值'); }

  // Keep exact float32 samples and -1 breaks separate from the editable cents
  // approximation. Reuse them note by note, even if another note was changed.
  function editable(n, p) {
    const src = n.xs.pitch, points = [];
    for (const [offset, value] of src) {
      if (value === -1) continue;
      const cents = (value - n.xs.key - .5) * 100;
      if (p && Math.abs(cents) > 1200) warn(p, '超出 ±1200 音分的部分仅在试听时限幅，未改的手绘线另存仍保留');
      if (points.length && points[points.length - 1][0] === offset) points.pop();
      points.push([offset, Math.round(Math.max(-1200, Math.min(1200, cents)) * 10000) / 10000]);
    }
    if (points.length <= 4096) return points;
    if (p) warn(p, '单音超过 4096 个音高点，编辑视图已抽样，未改的手绘线另存仍保留');
    return Array.from({length: 4096}, (_, i) => points[Math.round(i * (points.length - 1) / 4095)]);
  }
  function curveForNote(n) {
    const x = n.xs, d = n.duration, bend = n.bend || [], tail = range(n.tail_cents ?? 0, -1200, 1200, '尾音');
    if (x?.pitch && !tail && x.duration === d) {
      const old = editable(n);
      if (old.length === bend.length && old.every(([t, y], i) => t === bend[i][0] && y === bend[i][1])) {
        return x.pitch.map(([t, y]) => [n.start + t, y === -1 ? y : range(y + (n.key - x.key), 0, 127.99999, 'SVIP3 移调音高')]);
      }
    }
    if (!bend.length && !tail) return [];
    let prev = -1;
    for (const [t, y] of bend) {
      prev = int(t, prev + 1, d, '弯音点'); range(y, -1200, 1200, '弯音');
    }
    // The editable range includes d, but the last tick owned by this note is
    // d-1. Never let a synthetic zero replace a real sample at that position.
    const pts = bend.slice();
    if (pts.at(-1)?.[0] === d && pts.at(-2)?.[0] === d - 1) {
      check(pts.at(-2)[1] === pts.at(-1)[1], `音符 ${n.start} tick：SVIP3 末点 ${d-1} 和 ${d} 映射到同一 tick，请先合并不同的弯音值`);
      pts.pop();
    }
    // -1 is reserved for explicit line breaks. For a measured or drawn line
    // without additive tail, emit only the requested points, including when
    // the first/last sample was measured inside rather than at a note edge.
    const sample = (t, cents) => [n.start + Math.min(t, d - 1), range(n.key + .5 + cents / 100, 0, 127.99999, 'SVIP3 音高值')];
    if (!tail) return pts.map(([t, cents]) => sample(t, cents));
    if (!pts.length || pts[0][0] > 0) pts.unshift([0, 0]);
    const last = pts.at(-1);
    if (last[0] < d) pts.push([d, last[0] === d - 1 ? last[1] : 0]);
    const ticks = new Set(pts.map(q => q[0]));
    for (let j = 0; j < 32; j++) ticks.add(Math.round(d * (.69 + .31 * j / 32)));
    ticks.delete(d - 1); // d below owns this sample, including the full additive tail.
    const result = []; let idx = 1;
    for (const t of [...ticks].sort((a, b) => a - b)) {
      while (t > pts[idx][0]) idx++;
      const [a, y] = pts[idx - 1], [b, z] = pts[idx];
      const cents = (t === b ? z : y + (z - y) * (t - a) / (b - a)) +
        (t === d ? tail : tail * (Math.max(0, t / d - .69) / .31) ** 2);
      result.push(sample(t, cents));
    }
    return result;
  }
  function encodeNote(n) {
    const x = n.xs || {}, c = int(n.consonant ?? 0, 0, 1000000, '声母时长');
    const same = c === x.consonant;
    const vib = x.vibrato && Object.fromEntries(x.vibrato.map((v, i) => [i + 1, v]));
    return message('Note', {1: n.start, 2: n.duration, 3: n.key, 4: n.lyric ?? '啦', 5: n.pinyin || '',
      6: same ? x.auto : c, 7: same ? x.has : Number(c > 0), 8: same ? x.user : c,
      9: x.sp, 10: x.sil, 11: x.tag, 12: vib ? message('Vibrato', vib) : null,
      13: x.userSp, 14: x.tone ?? 1, 15: x.left ?? -1, 16: x.right ?? -1});
  }
  function svip(p, projectPath, backingPath = '', warnings = []) {
    const {length, changes} = grid(p), out = new Writer();
    const tracks = [], vocals = p.tracks.filter(t => t.kind === 'vocal');
    check(vocals.some(t => t.notes.length), 'SVIP3 需要至少一条含音符的演唱轨');
    int(vocals.length, 1, MAX_TRACKS, '演唱轨数');
    let count = 0, points = 0;
    for (const t of vocals) {
      const x = t.xs || {}, notes = ordered(t, length, true);
      count += notes.length; check(count <= MAX_NOTES, '演唱音符过多');
      const pitch = [], boundaries = new Set();
      for (const n of notes) {
        const line = curveForNote(n);
        if (line.length && !n.xs?.pitch) {
          if (n.start > 0) boundaries.add(n.start - 1);
          boundaries.add(end(n));
        }
        for (const q of line) pitch.push(q);
        check(pitch.length + points <= MAX_POINTS, '音高点过多');
      }
      // Only restore gap samples if their original timeline is still intact.
      const same = x.noteCount === notes.length && notes.every(n => n.xs?.start === n.start && n.xs.duration === n.duration);
      if (!same && (x.gaps?.length || Object.keys(x.lines || {}).length))
        warnings.push(`「${t.name}」音符时间轴已改变，不迁移字间曲线和附加参数线；请保留原稿并在 X Studio 复核。`);
      if (same) for (const q of x.gaps || []) if (q[0] <= length) pitch.push(q);
      for (const q of pitch) boundaries.delete(q[0]);
      for (const tick of boundaries) pitch.push([tick, -1]);
      pitch.sort((a, b) => a[0] - b[0]);
      for (const [tick, y] of pitch) { int(tick, -1, length, '音高点位置'); pitchValue(y); }
      points += pitch.length; check(points <= MAX_POINTS, '音高点过多');
      const pattern = {1: x.patternName || t.name, 2: 2, 4: length, 6: length,
        8: notes.map(encodeNote), 9: pitch.map(point), 18: x.rap ?? -1, 19: x.method || 'F969'};
      if (same) for (let k = 10; k <= 17; k++) if (x.lines?.[k]) {
        points += x.lines[k].length; check(points <= MAX_POINTS, '参数点过多');
        pattern[k] = x.lines[k].map(point);
      }
      const vocal = message('Track', {1: level(t.gain, .8), 2: range(t.pan ?? 0, -1, 1, '声像'),
        3: Number(!!t.mute), 4: t.name, 5: Number(!!t.solo), 6: t.color || '#F48E60', 7: 2,
        8: [message('Pattern', pattern)], 9: x.singer || SINGER, 10: x.reverbOn, 11: x.reverbType,
        12: x.reverb ?? -18, 13: x.rapTrack});
      tracks.push(message('Any', {1: TYPE + 'SingingTrack', 2: vocal}));
    }
    if (backingPath) {
      const audio = message('Audio', {1: .63, 4: `${p.title} · 伴奏`, 6: '#C6AD5A', 7: 1,
        8: [message('AudioPattern', {1: p.title, 2: 1, 4: length, 6: length, 8: pathForFile(backingPath)})]});
      tracks.push(message('Any', {1: TYPE + 'AudioTrack', 2: audio}));
    }
    pack(out, 'Project', {1: pathForFile(projectPath), 2: '3.0.3', 3: length,
      4: changes.map(v => message('Tempo', {1: v.tick, 2: Math.round(v.bpm * 100)})),
      5: [message('Beat', {2: message('Meter', {1: p.beats, 2: 4})})], 6: tracks,
      7: message('Master', {1: level(p.master, 1)}), 9: 8, 12: 1,
      14: (p.xsTones?.length ? p.xsTones : [{tick:0,name:'-'}]).map(m => message('Mark', {1: m.tick, 2: m.name})),
      18: (p.markers || []).map(m => message('Mark', {1: int(m.tick, 0, length, '标记'), 2: m.name}))});
    return out.done();
  }

  function decodeNote(data, p, offset) {
    const q = unpack('Note', data, p);
    const start = offset + (q[1] ?? 0), duration = int(q[2], 1, 12000000, 'SVIP3 音长');
    const key = int(q[3] ?? 0, 0, 127, 'SVIP3 音高');
    const auto = int(q[6] ?? 0, 0, 1000000, '声母长度'), user = int(q[8] ?? 0, 0, 1000000, '自定声母');
    const has = int(q[7] ?? 0, 0, 1, '声母开关'), consonant = has && user ? user : auto;
    const xs = {start, duration, key, auto, user, has, consonant, sp: q[9], sil: q[10], tag: q[11],
      userSp: q[13], tone: q[14] ?? 0, left: q[15] ?? 0, right: q[16] ?? 0};
    if (q[12]) {
      const vib = unpack('Vibrato', q[12], p);
      xs.vibrato = Array.from({length: 9}, (_, i) => vib[i + 1] ?? 0);
      warn(p, 'SVIP3 原颤音参数仅用于另存，试听不模拟该算法');
    }
    return {id: uid(), start, duration, key, velocity: 96, lyric: q[4] || '', pinyin: q[5] || '', consonant, xs};
  }
  // Optional diagnostics are kept out of editable projects. Treat references as
  // data, never as paths to be opened by the importer or verifier.
  function readSvip(bytes, inspection) {
    check(bytes instanceof Uint8Array && bytes.length && bytes.length <= MAX_BYTES, 'SVIP3 文件为空、非二进制或超过 32 MiB');
    const p = project('导入 SVIP3'), doc = unpack('Project', bytes, p);
    check(/^3\.\d+\.\d+$/.test(doc[2]), '仅支持 SVIP3 3.x 二进制工程');
    if (doc[2] !== '3.0.3') warn(p, '当前按 SVIP3 3.0.3 解析，其他版本的扩展可能丢失');
    const title = (doc[1] || '').split(/[\\/]/).pop().replace(/\.svip3$/i, '');
    if (title) p.title = title;
    const length = int(doc[3], 1, 2048 * 12 * TPQ, 'SVIP3 工程总时长');
    if (inspection) Object.assign(inspection, {length, path: doc[1], version: doc[2],
      meters: doc[5].length, audioTracks: 0, audioParts: 0, aligned: true});
    check(doc[4].length && doc[5].length, 'SVIP3 缺少速度或拍号');
    for (const [i, data] of doc[4].entries()) {
      const v = unpack('Tempo', data, p), tick = v[1] ?? 0, bpm = tempo(v[2] / 100);
      if (!i) { check(tick === 0, 'SVIP3 缺少起始速度'); p.bpm = bpm; }
      else p.tempo.push({tick: int(tick, 1, length, '变速位置'), bpm});
    }
    for (const [i, data] of doc[5].entries()) {
      const v = unpack('Beat', data, p);
      check(v[2] && (i || !v[1]), 'SVIP3 缺少起始拍号');
      const size = unpack('Meter', v[2], p), beats = meter(size[1], size[2]);
      check(!i || p.beats === beats, '暂不支持中途变拍'); p.beats = beats;
    }
    if (doc[7]) p.master = db(range(unpack('Master', doc[7], p)[1] ?? 0, 0, 8, '主音量'), 1, p);
    p.xsTones = doc[14].map(data => {
      const m = unpack('Mark', data, p);
      return {tick: m[1] ?? 0, name: m[2] ?? ''};
    });
    for (const data of doc[18]) {
      const m = unpack('Mark', data, p);
      if (m[2]) p.markers.push({tick: int(m[1] ?? 0, 0, length, '段落标记'), name: m[2]});
    }
    if (length % (p.beats * TPQ)) warn(p, '工程尾部已补齐至整小节，音符起止未变');
    let count = 0, points = 0;
    for (const data of doc[6]) {
      const item = unpack('Any', data, p);
      check(item[2], 'SVIP3 轨道缺少内容');
      if (item[1] === TYPE + 'AudioTrack') {
        const a = unpack('Audio', item[2], p);
        check(a[7] === 1, 'SVIP3 音频轨类型不符');
        if (inspection) inspection.audioTracks++;
        for (const part of a[8]) {
          const b = unpack('AudioPattern', part, p);
          check(b[2] === 1 && b[8], 'SVIP3 音频片段无效');
          if (inspection) {
            inspection.audioParts++;
            if (a[3] || b[3] || b[5] || b[7] || b[4] !== length || b[6] !== length) inspection.aligned = false;
          }
          if (!p.backingPath) {
            try { p.backingPath = pathForFile(b[8]); }
            catch { warn(p, '忽略非本机绝对路径的音频引用'); }
          }
          warn(p, '音频不自动打开，仅记录首个本地伴奏路径；请手动关联并核对位置及混音');
        }
        continue;
      }
      check(item[1] === TYPE + 'SingingTrack', 'SVIP3 存在不支持的轨道类型');
      const a = unpack('Track', item[2], p);
      check(a[7] === 2, 'SVIP3 演唱轨类型不符');
      const t = track(a[4] || `演唱 ${p.tracks.length + 1}`, 'vocal');
      if (/^#[0-9a-f]{6}$/i.test(a[6])) t.color = a[6];
      t.gain = db(range(a[1] ?? 0, 0, 8, '演唱音量'), .8, p);
      t.pan = range(a[2] ?? 0, -1, 1, '声像');
      t.mute = !!int(a[3] ?? 0, 0, 1, '静音'); t.solo = !!int(a[5] ?? 0, 0, 1, '独奏');
      const x = t.xs = {singer: a[9], reverbOn: a[10], reverbType: a[11], reverb: a[12] ?? 0,
        rapTrack: a[13], gaps: [], lines: {}};
      const samples = [];
      if (a[8].length > 1) warn(p, '同轨多个片段已合并，采用首个片段的演唱模式');
      for (const part of a[8]) {
        const b = unpack('Pattern', part, p);
        check(b[2] === 2, 'SVIP3 演唱片段类型不符');
        const offset = b[3] ?? 0, dur = int(b[4], 1, 12000000, '片段时长');
        const trim = int(b[5] ?? 0, 0, dur - 1, '片段入点'), play = int(b[6], 1, dur - trim, '片段播放时长');
        const left = offset + trim, right = left + play;
        if (b[7]) { warn(p, '略过静音演唱片段'); continue; }
        if (trim || play !== dur) warn(p, '仅导入播放区域内的完整音符及曲线');
        if (x.patternName === undefined) {
          x.patternName = b[1] || t.name; x.method = b[19]; x.rap = b[18] ?? 0;
        }
        for (const note of b[8]) {
          check(++count <= MAX_NOTES, 'SVIP3 音符过多');
          const n = decodeNote(note, p, offset);
          check(n.start >= offset && end(n) <= offset + dur, 'SVIP3 音符超出所在片段');
          if (n.start < left || end(n) > right) continue;
          check(n.start >= 0 && end(n) <= length, 'SVIP3 音符超出工程范围');
          t.notes.push(n);
        }
        for (let id = 9; id <= 17; id++) {
          if (!b[id].length) continue;
          points += b[id].length; check(points <= MAX_POINTS, 'SVIP3 参数点过多');
          if (id !== 9) warn(p, '额外手调参数线仅在音符时间不变时保留，试听不模拟');
          const dst = id === 9 ? samples : (x.lines[id] ||= []);
          for (const pointData of b[id]) {
            const [tick, value] = getPoint(pointData, p);
            if (id === 9) pitchValue(value);
            if (tick >= Math.max(-1, left - 1) && tick <= Math.min(length, right)) dst.push([tick, value]);
            else warn(p, '片段播放范围外的曲线点未导入');
          }
        }
      }
      t.notes.sort(byStart); x.noteCount = t.notes.length;
      for (let i = 1; i < t.notes.length; i++)
        check(t.notes[i].start >= end(t.notes[i - 1]), `演唱轨「${t.name}」存在重叠音符，请先分轨`);
      samples.sort((a, b) => a[0] - b[0]);
      let j = 0;
      for (const [tick, value] of samples) {
        while (j < t.notes.length && end(t.notes[j]) <= tick) j++;
        const n = t.notes[j];
        if (n && tick >= n.start) (n.xs.pitch ||= []).push([tick - n.start, value]);
        else x.gaps.push([tick, value]);
      }
      for (const n of t.notes) if (n.xs.pitch) {
        const bend = editable(n, p); if (bend.length) n.bend = bend;
      }
      p.tracks.push(t);
    }
    check(p.tracks.some(t => t.notes.length), 'SVIP3 中没有可用演唱音符');
    return finish(p, length);
  }

  return {midi, readMidi, lrc, svip, readSvip, grid, project, track, check, secondsAt, curveForNote, defaultSvipSinger: SINGER};
})();
