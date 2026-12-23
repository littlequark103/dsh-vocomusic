"""BAND_TEST_WEIGHTS and BAND_TEST_ONNX opt into real, offline CPU tests."""
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import engine
else:
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import engine


class EngineChecks(unittest.TestCase):
    def test_invalid_artifacts_and_device(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / 'fake.th'
            p.write_bytes(b'not a model')
            result = engine.probe(p, p, deep=True)
            self.assertFalse(result['available'])
            self.assertFalse(result['poly']['inferenceTested'])
            self.assertFalse(result['separation']['inferenceTested'])
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                engine._verified(p, p.stat().st_size, hashlib.sha256(b'a').hexdigest())
            with self.assertRaisesRegex(ValueError, 'device'):
                engine.probe(p, p, device='anything')

    def test_no_silent_cuda_downgrade(self):
        def fail():
            raise RuntimeError('no test driver')
        self.assertEqual(engine._choose('auto', fail), ('cpu', 'no test driver'))
        self.assertEqual(engine._choose('cpu', fail), ('cpu', None))
        with self.assertRaisesRegex(RuntimeError, 'no test driver'):
            engine._choose('cuda', fail)

    def test_streaming_overlap_and_atomic_writes(self):
        try:
            import numpy as np
            import soundfile as sf
        except ImportError:
            self.skipTest('requires numpy and soundfile')
        class Model:
            segment = .1
        def repeat(_model, x, *_args):
            return np.repeat(x[None], 6, axis=0)
        with tempfile.TemporaryDirectory() as temp, patch.object(engine, '_demucs', return_value=(
                dict(device='cpu'), Model())), patch.object(engine, '_predict', repeat):
            root = Path(temp)
            signal = np.linspace(-.6, .7, 31009, dtype=np.float32)
            wav = root / 'in.wav'
            sf.write(wav, signal, engine.SR, subtype='FLOAT')
            def interrupted(fraction, label):
                if fraction > .25:
                    raise RuntimeError('cancel')
            out = root / 'out'
            with self.assertRaisesRegex(RuntimeError, 'cancel'):
                engine.separate(wav, out, 'fake', progress=interrupted)
            self.assertEqual(list(out.iterdir()), [])
            paths = engine.separate(str(wav), str(out), 'fake')
            for path in paths.values():
                result, rate = sf.read(path, dtype='float32')
                self.assertEqual((rate, result.shape), (engine.SR, (len(signal), 2)))
                np.testing.assert_allclose(result[:, 0], signal, atol=2e-6)
                np.testing.assert_array_equal(result[:, 0], result[:, 1])
            with self.assertRaisesRegex(ValueError, '覆盖'):
                engine.separate(paths['drums'], out, 'fake')

    @unittest.skipUnless(os.environ.get('BAND_TEST_WEIGHTS') and os.environ.get('BAND_TEST_ONNX'),
                         'no local model fixture supplied')
    def test_real_four_second_cpu(self):
        import numpy as np
        import soundfile as sf
        weights, onnx = os.environ['BAND_TEST_WEIGHTS'], os.environ['BAND_TEST_ONNX']
        report = engine.probe(weights, onnx, device='auto')
        self.assertTrue(report['available'], report)
        deep = engine.probe(weights, onnx, device='cpu', deep=True)
        self.assertTrue(deep['inferenceTested'], deep)
        self.assertEqual(deep['device'], 'cpu')
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            wav = root / 'in.wav'
            sr = engine.SR
            x = np.arange(4 * sr) / sr
            y = .2 * np.sin(2 * np.pi * 440 * x)
            sf.write(wav, np.stack((y, y * .9), axis=1), sr, subtype='FLOAT')
            steps = []
            def progress(fraction, label):
                self.assertTrue(label)
                steps.append(fraction)
            paths = engine.separate(str(wav), str(root / 'out'), weights, 'cpu', progress)
            self.assertEqual(set(paths), set(engine.STEMS))
            self.assertEqual(steps, sorted(steps))
            self.assertEqual(steps[-1], 1.)
            for name, path in paths.items():
                self.assertTrue(Path(path).is_absolute())
                result, rate = sf.read(path)
                self.assertEqual((rate, result.shape), (sr, (4*sr, 2)))
                self.assertTrue(np.isfinite(result).all(), name)
            steps.clear()
            data = engine.poly(wav, onnx, 'cpu', progress)
            self.assertEqual(steps, sorted(steps))
            self.assertEqual(steps[-1], 1.)
            times = data['time']
            self.assertTrue((np.diff(times) > 0).all())
            self.assertEqual(times[0], 0.)
            self.assertTrue(3.98 < times[-1] < 4.)
            for key, bins in [('note', 88), ('onset', 88), ('contour', 264)]:
                self.assertEqual(data[key].shape, (len(times), bins))
                self.assertTrue(np.isfinite(data[key]).all())
                self.assertTrue(np.min(data[key]) >= 0 and np.max(data[key]) <= 1)
            self.assertEqual(int(data['note'].mean(axis=0).argmax()) + 21, 69)


if __name__ == '__main__':
    unittest.main()
