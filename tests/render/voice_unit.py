"""Deterministic frame-level tests: no model, random sampler or user project needed."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace as NS
import unittest
import numpy as np


spec = importlib.util.spec_from_file_location('adapter', Path(__file__).with_name('voice_editor.py'))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def check(ok, error):
    if not ok:
        raise ValueError(error)


adapter.check = check
adapter.core = NS(np=np, RATE=48000, ROLES={'warm': (-.46, .9, 1.16, .65)})


class Clock:
    ticks, times = [0, 240, 480, 960, 1440], [0, .25, .75, 1.75, 2.75]

    def sec(self, tick):
        return np.interp(tick, self.ticks, self.times)

    def sample(self, tick):
        return round(self.sec(tick) * 48000)


class Voice(unittest.TestCase):
    def test_mixed_phrase(self):
        ds = NS(FPS=100, HEAD_FRAMES=2, TAIL_FRAMES=2)
        keys = ['velocity', 'gender', 'breathiness', 'voicing']
        acoustic = NS(get_inputs=lambda: [NS(name=k) for k in keys], run=lambda _, feeds: feeds)
        original = NS(acoustic=acoustic, _phone_frames=lambda *_: [2, 87, 86, 5, 95])
        symbols = {'zh/n': 'fricative', 'zh/i': 'vowel', 'SP': 'vowel'}
        notes = [dict(start=0, end=480, pinyin='ni', lyric='你',
                      phonemes=[dict(symbol=p, ticks=t) for p, t in zip(symbols, [240, 180, 60])],
                      vocalCurves={'velocity': [[0, .5], [480, 1.5]], 'gender': [[120, .8]],
                                   'breathiness': [[0, 20]], 'voicing': [[0, -24]]}),
                 dict(start=480, end=960, lyric='-', vocalCurves={'gender': [[0, -.8]]}),
                 dict(start=960, end=1440, lyric='你', pinyin='ni')]

        def render(line, clock, role, words, engine, count):
            singer = engine[2]
            self.assertEqual(words[line[0]['pinyin']], list(symbols))
            self.assertEqual(words[line[2]['pinyin']], ['zh/n', 'zh/i'])
            durations = singer._phone_frames([dict(frames=175), dict(frames=100)], [], [3, 2])
            # First 240 ticks take .25 s, next 240 take .50 s. Slur goes to /i/, not SP.
            # Match A2 round-to-even at tick 420 = frame 62.5.
            self.assertEqual(durations, [25, 137, 13, 5, 95])
            feeds = singer.acoustic.run(None, {k: np.full((1, 279), v, np.float32)
                                                for k, v in zip(keys, [.9, -.46, -10, -90])})
            self.assertAlmostEqual(feeds['velocity'][0, 27], .9 * (1 + .005), places=5)
            np.testing.assert_allclose(feeds['gender'][0, [0, 76, 77, 176, 177, -1]],
                                       [.8, .8, -.8, -.8, -.46, -.46])
            self.assertEqual(feeds['breathiness'][0, 5], 0)
            self.assertEqual(feeds['voicing'][0, 5], -96)
            return np.zeros(count, np.float32)

        adapter.edited_render(render, symbols, notes, Clock(), 'warm', {'ni': ['zh/n', 'zh/i']},
                              (ds, {}, original), 132000)
        self.assertIs(original.acoustic, acoustic)
        self.assertEqual(notes[0]['pinyin'], 'ni')

    def test_sample_clock(self):
        wave = np.ones(36000, np.float32) * .1
        note = dict(start=0, end=480, vocalCurves={'gain': [[239, 0], [240, -20], [241, 0]]})
        adapter.apply_gain(wave, [note], Clock())
        np.testing.assert_allclose(wave[[11950, 12000, 12100]], [.1, .01, .1])


if __name__ == '__main__':
    unittest.main()
