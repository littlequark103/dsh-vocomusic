"""Self-contained cache tests plus a short real-model test when locally available."""
import os
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # Windows embeddable Python isolates sys.path.
import separation as sep
import numpy as np
import soundfile as sf

WEIGHTS = Path(os.environ.get('VOCOMUSIC_TEST_BSR',
    'D:/vocomusic/分析模型/人声分离/model_bs_roformer_ep_317_sdr_12.9755.ckpt'))
SCRATCH = HERE.parents[1]/'目录维护'/'v020'


def sample(length):
    t = np.arange(length, dtype='f')/44100
    return np.stack((.2*np.sin(1960*t)+.15*np.sin(600*t), .3*np.cos(2840*t)), axis=1)


class SeparationTests(unittest.TestCase):
    def setUp(self):
        SCRATCH.mkdir(parents=True, exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        self.path = self.dir/'测试音频.wav'
        self.audio = sample(44100+97)
        sf.write(self.path, self.audio, 44100, subtype='FLOAT')

    def run_job(self, progress=None, **opts):
        return sep.separate(str(self.path), str(WEIGHTS), str(self.dir/'cache'), progress,
                            {'device': 'cpu', 'workers': 1, 'chunkFrames': 40, 'overlapFrames': 8, **opts})

    def use_stub(self):
        # Keep orchestration tests independent of the optional 639 MB weight file.
        @contextmanager
        def loader(model, check):
            yield lambda: []
        self.enterContext(patch.object(sep, '_weights', loader))
        self.enterContext(patch.object(sep, '_available_mib', return_value=4096))
        return self.enterContext(patch.object(sep, '_predict', side_effect=lambda x, w, c, notify: x*.25))

    def check_output(self, result):
        for key in ('vocal', 'backing'):
            self.assertTrue(Path(result[key]).is_absolute())
            info = sf.info(result[key])
            self.assertEqual((info.frames, info.channels, info.samplerate, info.subtype),
                             (len(self.audio), 2, 44100, 'FLOAT'))
        v, b = (sf.read(result[k], dtype='float32')[0] for k in ('vocal', 'backing'))
        self.assertTrue(np.isfinite(v).all() and np.isfinite(b).all())
        np.testing.assert_allclose(v+b, self.audio, atol=1e-6)
        return v

    def test_model_rejection(self):
        bad = self.dir/'model.ckpt'
        bad.write_bytes(b'not a checkpoint')
        for model in (None, '', str(bad), str(self.dir/'missing.ckpt'), str(self.path)):
            info = sep.probe(model, True)
            self.assertFalse(info['available'])
            self.assertTrue(info['message'])
            with self.assertRaises((ValueError, FileNotFoundError)):
                sep.separate(self.path, model, self.dir/'unused')
        self.assertFalse((self.dir/'unused').exists())

    def test_invalid_input_and_cancel_file(self):
        predict = self.use_stub()
        for opts in ({'workers': 7}, {'chunkFrames': 0}, {'overlapFrames': 30}, {'device': 'invalid'}, {'reuseCache': 1}):
            with self.assertRaises(ValueError):
                self.run_job(**opts)
        with self.assertRaises(InterruptedError):
            self.run_job(cancelFile=str(self.path))
        for audio, rate in ((self.audio[:, 0], 44100), (self.audio, 48000), (self.audio[:0], 44100)):
            sf.write(self.path, audio, rate)
            with self.assertRaises(ValueError):
                self.run_job()
        predict.assert_not_called()

    def test_cancel_resume_corruption_and_invalidation(self):
        predict = self.use_stub()
        with self.assertRaises(InterruptedError):
            self.run_job(lambda frac, label: frac < .1)
        self.assertEqual(predict.call_count, 1)
        self.assertFalse(list((self.dir/'cache').rglob('*.wav')))
        progress = []
        r = self.run_job(lambda frac, label: progress.append(frac))
        self.assertEqual((progress[0], progress[-1], sorted(progress)), (0., 1., progress))
        self.assertEqual(r['reusedChunks'], 1)
        np.testing.assert_allclose(self.check_output(r), self.audio*.25, atol=1e-7)
        folder = Path(r['vocal']).parent
        (folder/'interrupted.partial').write_bytes(b'terminated')
        self.assertEqual(self.run_job(workers=2)['reusedChunks'], r['chunks'])
        self.assertEqual(self.run_job(reuseCache=False)['reusedChunks'], 0)
        with self.assertRaisesRegex(ValueError, '指纹'):
            self.run_job(sourceSha256='0'*64)
        bad = next(folder.glob('*.pcm'))
        with bad.open('r+b') as stream:
            stream.write(bytes(32))
        self.assertEqual(self.run_job()['reusedChunks'], r['chunks']-1)
        self.assertNotEqual(self.run_job(overlapFrames=4)['cacheKey'], r['cacheKey'])
        sf.write(self.path, -self.audio, 44100, subtype='FLOAT')
        other = self.run_job(workers=2)
        self.assertEqual(other['reusedChunks'], 0)
        self.assertNotEqual(other['vocal'], r['vocal'])

    def test_memory_planning_does_not_change_the_window_or_discard_cache(self):
        predict = self.use_stub()
        with patch.object(sep, '_available_mib', return_value=512):
            with self.assertRaisesRegex(MemoryError, '512 MiB.*768 MiB.*256 MiB'):
                self.run_job(workers=1)
            predict.assert_not_called()
        with patch.object(sep, '_available_mib', return_value=815):
            low = self.run_job(workers=6)
            self.assertEqual((low['workers'], low['memoryMode'], low['chunkFrames']), (1, 'low', 40))
            self.check_output(low)
        with patch.object(sep, '_available_mib', return_value=300):
            cached = self.run_job()
            self.assertEqual(cached['memoryMode'], 'cached')
            self.assertEqual(cached['reusedChunks'], low['chunks'])
        with patch.object(sep.os, 'cpu_count', return_value=8):
            for free, count in [(None,1), (767,0), (768,1), (1050,1), (1449,1), (1450,2), (4096,6)]:
                with patch.object(sep, '_available_mib', return_value=free):
                    self.assertEqual(sep._memory_plan(6)['workers'], count)

    def test_chunk_schedule(self):
        for length in (1, 19, 400, 441*40, 441*40+1, 441*72+2, 441*102+299, 441*800+11):
            for overlap in (1, 8, 20):
                parts = list(sep._chunks(length, 40*441, overlap*441, self.dir, 'x'))
                self.assertEqual((parts[0][0], parts[-1][1]), (0, length))
                for (a, b, _), (c, d, _) in zip(parts, parts[1:]):
                    self.assertTrue(a < c < b < d)

    def test_device_fallback_and_explicit_failure(self):
        self.use_stub()
        with patch.object(sep, 'Projection', side_effect=sep.CudaError('unavailable')):
            result = self.run_job(device='auto')
            self.assertEqual(result['device'], 'cpu')
            self.assertEqual(result['fallbackReason'], 'unavailable')
            with self.assertRaisesRegex(sep.CudaError, 'unavailable'):
                self.run_job(device='cuda')
        with patch.object(sep, 'Projection') as gpu:
            gpu.return_value.name = 'test'
            def fail_cuda(x, w, check, notify, project=None):
                if project:
                    raise sep.CudaError('launch failed')
                return x*.25
            with patch.object(sep, '_predict', side_effect=fail_cuda):
                result = self.run_job(device='auto')
                self.assertEqual(result['fallbackReason'], 'launch failed')
                self.assertEqual(result['device'], 'cpu')
                self.assertEqual(result['reusedChunks'], result['chunks'])
                with self.assertRaisesRegex(sep.CudaError, 'launch failed'):
                    self.run_job(device='cuda')
            self.assertEqual(gpu.return_value.close.call_count, 2)

    @unittest.skipUnless(WEIGHTS.is_file(), 'No local BS-RoFormer checkpoint; skipping real CPU inference')
    def test_real_short_cpu_and_resume(self):
        shallow = sep.probe(str(WEIGHTS), device='cpu')
        self.assertTrue(shallow['available'], shallow)
        self.assertFalse(shallow['inferenceTested'])
        deep = sep.probe(str(WEIGHTS), True, 'cpu')
        self.assertTrue(deep['available'] and deep['inferenceTested'], deep)
        result = self.run_job(workers=2)
        self.assertEqual(result['device'], 'cpu')
        vocal = self.check_output(result)
        self.assertGreater(float(np.max(abs(vocal))), 0.)
        self.assertFalse(np.array_equal(vocal, self.audio))
        again = self.run_job()
        self.assertEqual(again['reusedChunks'], result['chunks'])
        np.testing.assert_array_equal(self.check_output(again), vocal)
        if not sep.devices()[1]['available']:
            return
        metrics = []
        gpu = sep.separate(self.path, WEIGHTS, self.dir/'cache',
                           options=dict(chunkFrames=40, overlapFrames=8, device='cuda', workers=2),
                           telemetry=lambda f, s, row: metrics.append(row))
        self.assertEqual(gpu['device'], 'cuda')
        self.assertNotEqual(result['cacheKey'], gpu['cacheKey'])
        self.assertEqual(gpu['reusedChunks'], 0)
        self.assertEqual(metrics[-1]['completedChunks'], gpu['chunks'])
        self.assertEqual(metrics[-1]['totalChunks'], gpu['chunks'])
        np.testing.assert_allclose(self.check_output(gpu), vocal, atol=2e-5)
        automatic = self.run_job(device='auto')
        self.assertEqual(automatic['device'], 'cuda')
        self.assertEqual(automatic['reusedChunks'], gpu['chunks'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
