"""Run with the bundled Python -B. Optional non-writing real song comparison."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent))
from melody import transcribe, _short_excursions, _consensus


SR = 24000


def tone(key, seconds, scoop=0, vibrato=0):
    t = np.arange(round(seconds * SR)) / SR
    midi = key + vibrato * np.sin(t * 5 * 2 * np.pi) - scoop * np.maximum(0, 1 - t / .14)
    phase = np.cumsum(440 * 2 ** ((midi - 69) / 12) * 2 * np.pi / SR)
    return .35 * (np.sin(phase) + .25 * np.sin(2 * phase) + .1 * np.sin(3 * phase))


def rest(seconds):
    return np.zeros(round(seconds * SR))


def verify(r):
    json.dumps(r, allow_nan=False, ensure_ascii=False)
    assert 30 <= r['bpm'] <= 300 and r['beats'] == 4
    assert all(0 <= a < b for a,b in zip(r['beatTimes'],r['beatTimes'][1:]))
    assert all(len(row) == 5 and 0 <= row[2] <= 1 for row in r['frames'])
    end = 0
    for i,n in enumerate(r['notes']):
        assert type(n['start']) is int and type(n['duration']) is int
        assert 0 <= end <= n['start'] and n['duration'] > 0
        assert n['lyric'] != '-' or (i > 0 and end == n['start'] and 'pinyin' not in n)
        end = n['start'] + n['duration']
        assert 0 <= n['key'] <= 127 and 1 <= n['velocity'] <= 127
        assert 0 <= n['confidence'] <= 1 and type(n['reviewRequired']) is bool
        prev = -1
        for tick, cents in n.get('bend', []):
            assert prev < tick <= n['duration'] and abs(cents) <= 1200
            prev = tick
    assert end <= round(r['duration'] * r['bpm'] * 8)


class MelodyTest(unittest.TestCase):
    def analyze(self, x, lyrics='', opts=None, mix=None):
        events = []
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / '人声.wav')
            sf.write(path, x, SR)
            source = path
            if mix is not None:
                source = str(Path(directory) / '原曲.wav')
                sf.write(source, mix, SR)
            r = transcribe(source, path, lyrics, directory, lambda f,label:events.append(f), opts or {})
        verify(r)
        self.assertEqual(events, sorted(events))
        self.assertEqual((events[0],events[-1]), (0,1))
        return r

    def test_silence(self):
        result = self.analyze(rest(2), '没有声音')
        self.assertEqual(result['notes'], [])
        self.assertEqual(result['summary']['unalignedChars'], 4)
        self.assertEqual(result['mode'], 'unknown')
        self.assertFalse(any(x[1] for x in result['frames']))

    def test_scoop_and_vibrato(self):
        audio = np.r_[rest(.2),tone(60, 1.5, 1.2, .24),rest(.2)]
        r = self.analyze(audio, '叶')
        self.assertEqual(len(r['notes']), 1)
        self.assertEqual(r['notes'][0]['key'],60)
        self.assertGreater(len(r['notes'][0]['bend']), 4)
        self.assertLess(abs(np.median([f[1] for f in r['frames'][50:150]]) - 60), .1)

    def test_melisma(self):
        r = self.analyze(np.r_[tone(60,.5),tone(64,.5),rest(.4),tone(65,.45)], '[00:00.00]山\n[00:01.40]丘')
        self.assertEqual([n['lyric'] for n in r['notes']], ['山','-','丘'])
        self.assertEqual([n['key'] for n in r['notes']], [60,64,65])
        self.assertEqual(len(r['breaths']), 1)

    def test_lrc_wrong_first_stamp(self):
        x = np.r_[rest(4),tone(60,.55),rest(1.45),tone(64,.6),rest(1.4),tone(67,.65)]
        r = self.analyze(x, '[ti:test]\n[00:00.1]山\n[00:06.00]云\n[00:08.00]雨')
        self.assertAlmostEqual(r['summary']['firstNote'], 4, delta=.05)
        self.assertEqual(r['alignment']['offsetSeconds'],0)
        self.assertTrue(r['phrases'][0]['reviewRequired'])
        self.assertEqual([n['key'] for n in r['notes']], [60,64,67])

    def test_repeated_lrc_global_shift(self):
        x = np.r_[rest(2),tone(60,.5),tone(65,.5),rest(1),tone(62,.5),tone(64,.5)]
        r = self.analyze(x, '[00:00][00:02]叶落')
        self.assertAlmostEqual(r['alignment']['offsetSeconds'],2,delta=.05)
        self.assertEqual([n.get('pinyin') for n in r['notes'] if n['lyric']!='-'], ['ye','luo']*2)

    def test_srt_and_short_input(self):
        srt = '1\n00:00:00,200 --> 00:00:01,050\n春\n\n2\n00:00:01,200 --> 00:00:02,000\n风'
        r = self.analyze(np.r_[rest(.2),tone(69,.85),rest(.15),tone(71,.8)],srt,{'bpm':110.5})
        self.assertEqual(r['alignment']['format'], 'srt')
        self.assertEqual(r['bpm'],110.5)
        self.assertEqual([n['lyric'] for n in r['notes']], ['春','风'])
        self.assertGreater(self.analyze(tone(69,.1),'太多歌词')['summary']['unalignedChars'],0)
        self.assertEqual(self.analyze(rest(.01))['notes'],[])

    def test_unanchored(self):
        r = self.analyze(np.r_[tone(60,.5),tone(62,.5),rest(.45),tone(64,.5),tone(65,.5)],'春风，秋雨')
        self.assertEqual([n['lyric'] for n in r['notes']],list('春风秋雨'))
        self.assertEqual([n['key'] for n in r['notes']], [60,62,64,65])
        self.assertFalse(r['alignment']['asr'])

    def test_no_lyrics_long_notes(self):
        r = self.analyze(tone(52,12.6))
        self.assertEqual([n['lyric'] for n in r['notes']], ['啦','-'])
        self.assertEqual(r['summary']['lyrics'],0)

    def test_short_octave_weak_only(self):
        for strength, length, expected in [(.66,10,62),(.96,10,50),(.66,32,50)]:
            curve = np.r_[np.full(35,63.), np.full(length,50.), np.full(26,61.)]
            active = np.ones(len(curve), bool)
            marks = []
            _short_excursions(curve, active, np.full(len(curve),strength), np.full(len(curve),-16.), marks)
            self.assertEqual(curve[38],expected)
            self.assertEqual(len(marks),int(expected==62))
        r = self.analyze(np.r_[tone(67,.6),tone(55,.15),tone(67,.6)], '春风起')
        self.assertTrue(any(n['key']==55 for n in r['notes']))

    def test_repeated_text_consensus(self):
        # One weak observation may follow two independent matching references.
        # A strong octave variation and a genuine new interval remain intact.
        rows = [dict(text='春风起') for _ in range(3)]
        notes = [dict(start=i*480,duration=480,confidence=.5 if i in (6,8) else .93,
                      lyric='春风起'[i%3],key=k) for i,k in enumerate([60,64,67,60,64,67,48,52,59])]
        marks = []
        edited = _consensus(notes, rows, (None,None),120,marks)
        self.assertEqual([n['key'] for n in edited[-3:]], [60,52,59])
        self.assertEqual(len(marks),1)
        self.assertTrue(edited[-3]['reviewRequired'])
        self.assertEqual(marks[0]['support'],2)

    def test_click_track_drift_and_chords(self):
        voice = rest(20)
        mix = sum(tone(k, 20) * .2 for k in [48,52,55])
        rng = np.random.default_rng(21)
        times = np.cumsum(np.linspace(.51,.49,40))[:-1]
        for t in times:
            mix[round(SR*t):round(SR*t)+230] += rng.uniform(-.5,.5,230)
        r = self.analyze(voice, mix=mix)
        self.assertAlmostEqual(r['bpm'],120,delta=3)
        self.assertIn('C',[c['name'] for c in r['chords']])
        grid = np.array(r['beatTimes'])
        self.assertLess(np.median(np.min(abs(grid[:,None]-times),axis=0)),.06)
        self.assertGreater(np.median(np.diff(grid)[:12]),np.median(np.diff(grid)[-12:]))

    def test_reject_bad_input(self):
        with self.assertRaises(ValueError):
            self.analyze(tone(60,.2),opts={'bpm':-10})
        with self.assertRaises(ValueError):
            self.analyze(tone(60,.2),mix=tone(60,2))
        with self.assertRaises(ValueError):
            self.analyze(tone(60,.2), lyrics='雨'*25000)


def benchmark(root, out):
    """Local comparison only. The reference project moves the verses up 12 st."""
    base = root / '制作'
    raw = (root/'走你 - 歌词.lrc').read_text('utf-8-sig')
    r = transcribe(str(base/'source.wav'), str(base/'lead.wav'), raw, str(out), lambda *args:None, {})
    verify(r)
    print(r['summary'], r['alignment'])
    ref = json.loads((base/'notes.json').read_text('utf8'))
    t = [n for n in ref if n['lyric'] != '-']
    n = [n for n in r['notes'] if n['lyric'] != '-']
    assert [a['lyric'] for a in n] == [a['lyric'] for a in t]
    seconds = np.array([a['start']/904 for a in t])
    det = np.array([a['start']/(8*r['bpm']) for a in n])
    adapted = ((seconds>51.6)&(seconds<85)) | ((seconds>119.55)&(seconds<153))
    delta = np.array([a['key'] for a in n]) - (np.array([a['key'] for a in t])-12*adapted)
    print('abs onset error q25/50/75/90/95/max s:', np.round(np.percentile(abs(det-seconds),[25,50,75,90,95,100]),3))
    print('same MIDI / within 1 st / pinyin diff:', int(sum(delta==0)),int(sum(abs(delta)<2)),sum(a.get('pinyin')!=b.get('pinyin') for a,b in zip(t,n)))
    out.mkdir(exist_ok=True, parents=True)
    with (out/'comparison.json').open('x', encoding='utf8') as f:
        json.dump(r, f, ensure_ascii=False, allow_nan=False)


if __name__ == '__main__':
    if sys.argv[1:2] == ['--benchmark']:
        benchmark(Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        unittest.main()
