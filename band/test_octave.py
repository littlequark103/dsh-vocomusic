"""Basic Pitch piano post-processing: protect ambiguous or independent notes."""
from pathlib import Path
import sys
import unittest

import numpy as np

if __package__:
    from .analysis import _piano_octave_review, _polyphonic
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from analysis import _piano_octave_review, _polyphonic


class PianoOctaveTest(unittest.TestCase):
    def candidates(self, key=72, start=13, stop=30, attack=13, weight=.54,
                   confidence=.33, peak=.39, bass=True):
        f = {'time': np.arange(100) / 100, 'rms': np.ones(100),
             'note': np.zeros((100, 88)), 'onset': np.zeros((100, 88)),
             'contour': np.zeros((100, 264))}
        if bass:
            f['note'][10:65, 60-21] = .73
            f['onset'][13, 60-21] = .94
        f['note'][start:stop, key-21] = confidence
        f['note'][start+2, key-21] = peak
        f['onset'][attack, key-21] = weight
        events = _polyphonic(f, 1., .35)
        self.assertEqual(len(events), 2 if bass else 1)
        raw = list(events)
        review = _piano_octave_review(f, events)
        self.assertEqual(raw, events)
        return review

    def test_short_synchronous_octave_echo_is_recoverable_by_raw_index(self):
        self.assertEqual(self.candidates(), {1: 0})

    def test_keep_weak_notes_without_corroboration(self):
        for case in (dict(bass=False), dict(key=71), dict(key=48), dict(start=10),
                     dict(start=18, attack=18), dict(attack=16), dict(weight=.86),
                     dict(weight=0), dict(stop=56), dict(peak=.67), dict(confidence=.47)):
            with self.subTest(**case):
                self.assertEqual(self.candidates(**case), {})


if __name__ == '__main__':
    unittest.main()
