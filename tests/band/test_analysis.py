"""Run with the band environment, optionally passing the verified model via VOCO_TEST_ONNX."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf

if __package__:
    from .analysis import analyze, _Clock, _polyphonic, _parts, _guitar, _midi_candidates
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from analysis import analyze, _Clock, _polyphonic, _parts, _guitar, _midi_candidates


class BandTest(unittest.TestCase):
    def test_repeated_hits_are_midi_compatible_and_traceable(self):
        rows = _midi_candidates([dict(start=s, duration=d, key=k, confidence=c, index=i)
                                 for i, (s,d,k,c) in enumerate([(5,36,40,.8),(5,11,40,.9),(17,32,40,.7),(11,9,43,.8)])])
        self.assertEqual([(r['start'],r['duration']) for r in rows], [(5,12),(11,9),(17,32)])
        self.assertEqual(rows[0]['coincidentIndices'],[0]); self.assertEqual(rows[0]['originalDuration'],36)

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='vm-band-test-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.sr = 44100
        self.t = np.arange(6*self.sr) / self.sr

    def wav(self, stem, samples, rate=None):
        path = self.root / (stem+'.wav')
        sf.write(path, np.column_stack([samples, samples]), rate or self.sr, subtype='FLOAT')
        return str(path)

    def run_analysis(self, stems, **settings):
        log = []
        result = analyze(stems, self.root/'out', os.environ.get('VOCO_TEST_ONNX'), settings,
                         lambda f, label: log.append(f))
        self.assertEqual(log, sorted(log))
        self.assertEqual(log[-1], 1.)
        json.dumps(result, allow_nan=False)
        for lane in result['tracks']:
            end = 0
            for n in lane['notes']:
                self.assertGreaterEqual(n['start'], end)
                self.assertGreaterEqual(n['duration'], 1)
                self.assertTrue(1 <= n['velocity'] <= 127)
                self.assertTrue(0 <= n['confidence'] <= 1)
                self.assertIsInstance(n['start'], int)
                self.assertIsInstance(n['duration'], int)
                end = n['start']
        return result

    def test_silence_short_and_no_hypotheses(self):
        for n in [1, 120000]:
            x = self.wav('silence', np.zeros(n))
            r = self.run_analysis({'drums': x, 'bass': x, 'vocals': x}, threshold=0)
            self.assertEqual(sum(len(t['notes']) for t in r['tracks']), 0)
            self.assertEqual(r['bpmSource'], 'fallback')
            for k in ('beatCandidates', 'tempoCandidates', 'downbeatCandidates', 'keyCandidates', 'chords', 'sections'):
                self.assertFalse(r[k])

    def test_monophonic_real_signal_tempo_map(self):
        x = np.zeros_like(self.t)
        for start, stop, hz in [(.24, .85, 55.), (1.25, 1.75, 82.407), (3.25, 4., 110.)]:
            mask = (self.t >= start) & (self.t < stop)
            x[mask] = .4*np.sin(2*np.pi*hz*self.t[mask])
        mix = self.wav('bass', x)
        tempo = [{'tick': 960, 'bpm': 60}]
        r = self.run_analysis({'bass': mix}, bpm=120, tempo=tempo, quantize=1)
        notes = r['tracks'][0]['notes']
        self.assertEqual([n['key'] for n in notes], [33, 40, 45])
        self.assertEqual([n['start'] for n in notes], [240, 1080, 2040])
        self.assertEqual(r['tempo'], tempo)
        with np.load(r['evidence']['bass']['path'], allow_pickle=False) as z:
            self.assertEqual(z['pitchHz'].shape, (600, 3))
            self.assertAlmostEqual(float(z['pitchHz'][50, 0]), 55, delta=1)
            self.assertEqual(z['events'].shape, (3, 5))
            self.assertNotEqual(z['events'][0, 0], notes[0]['start']/960)
        clock = _Clock(120, tempo)
        for i in [0, 959, 960, 2160]:
            self.assertAlmostEqual(clock.tick(clock.seconds(i)), i)

    def test_kick_and_hat_real_signal(self):
        time = self.t % .5
        kick = np.sin(2*np.pi*68*time) * np.exp(-time*38)
        hats = np.sin(2*np.pi*6500*time) * np.exp(-time*32)
        r = self.run_analysis({'drums': self.wav('drums', .55*kick + .4*hats)}, beats=3)
        self.assertAlmostEqual(r['tempoCandidates'][0]['bpm'], 120, delta=4)
        self.assertAlmostEqual(r['downbeatCandidates'][1]-r['downbeatCandidates'][0], 1.5, delta=.05)
        for k in (36, 42):
            self.assertGreaterEqual(sum(n['key']==k for n in r['tracks'][0]['notes']), 10)
        with np.load(r['evidence']['drums']['path'], allow_pickle=False) as z:
            self.assertEqual(z['drumSalience'].shape, (600, 4))
            self.assertEqual(z['bandRms'].shape, (600, 7))

    def test_poly_retrigger_chord_split_fretboard(self):
        frames = {'time': np.arange(100) / 100, 'note': np.zeros((100, 88)),
                  'contour': np.zeros((100, 264)), 'onset': np.zeros((100, 88)), 'rms': np.ones(100)}
        for key in (45, 52, 57):
            frames['note'][10:90, key-21] = .8
            frames['onset'][[10, 48], key-21] = .9
        events = _polyphonic(frames, 1, .4)
        self.assertEqual(len(events), 6)
        self.assertEqual(_polyphonic(frames, 1, .85), [])
        mapping = _guitar(events, [40, 45, 50, 55, 59, 64], 22)
        self.assertEqual(mapping['fretsByString'][0].tolist(), [5, 0, -1, -1, -1, -1])
        notes = [{'start': round(a*960), 'duration': round((b-a)*960), 'key': k} for a, b, k, _, _ in events]
        lead, other = _parts('guitar', notes, True)
        self.assertEqual([n['key'] for n in lead['notes']], [57, 57])
        self.assertEqual(len(other['notes']), 4)

    def test_invalid_inputs(self):
        self.assertRaises(ValueError, analyze, {}, self.root, None, {})
        x = self.wav('short', np.zeros(900))
        y = self.wav('long', self.t)
        for options in [{'quantize': 1.1}, {'threshold': -1}, {'bpm': float('nan')}, {'gridTicks': 0},
                        {'beats': False}, {'tuning': []}, {'bpm': 123, 'tempo': [{'tick': 0, 'bpm': 90}]}]:
            self.assertRaises(ValueError, analyze, {'bass': x}, self.root, None, options)
        self.assertRaises(ValueError, analyze, {'drums': x, 'bass': y}, self.root, None, {})
        self.assertRaises(ValueError, analyze, {'../oops': x}, self.root, None, {})
        self.assertRaises(ValueError, analyze, {'bass': self.wav('bad', [float('nan')])}, self.root, None, {})

    @unittest.skipUnless(os.environ.get('VOCO_TEST_ONNX'), 'set VOCO_TEST_ONNX for Basic Pitch CPU integration')
    def test_basic_pitch_real_chord(self):
        x = np.zeros_like(self.t)
        for freq in (261.626, 329.628, 391.995):
            for h in range(1, 5):
                x += .14/h*np.sin(2*np.pi*freq*h*self.t)*np.exp(-h*.9*(self.t % 1.5))
        y = self.wav('chord', x)
        r = self.run_analysis({'guitar': y, 'piano': y}, bpm=80, device='cpu', splitGuitar=True)
        self.assertTrue(r['chords'])
        self.assertTrue(r['keyCandidates'])
        self.assertTrue({60, 64, 67} <= {n['key'] for t in r['tracks'] for n in t['notes']})
        for stem in ('guitar', 'piano'):
            e = r['evidence'][stem]
            with np.load(e['path'], allow_pickle=False) as z:
                self.assertEqual(z['note'].shape, (e['frames'], 88))
                self.assertEqual(z['contour'].shape, (e['frames'], 264))
                self.assertEqual(len(z['events']), e['events'])


if __name__ == '__main__':
    unittest.main()
