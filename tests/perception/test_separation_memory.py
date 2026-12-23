"""Regressions for bounded BS-RoFormer weight and activation storage."""
import mmap
import os
from pathlib import Path
import sys
import tempfile
import unittest
import weakref
import zipfile
import zlib

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import separation as sep
import numpy as np

MODEL = Path(os.environ.get('VOCOMUSIC_TEST_BSR', HERE.parent / 'models' / 'separation' /
                          'model_bs_roformer_ep_317_sdr_12.9755.ckpt'))


class WeightMemoryTests(unittest.TestCase):
    def test_read_only_unaligned_window_integrity_and_lifetime(self):
        data = np.arange(32, dtype='<f4').reshape(4, 8)
        with tempfile.TemporaryFile() as f:
            tensors = []
            f.seek(mmap.ALLOCATIONGRANULARITY + 64)
            for a in (data, data + 1, data * np.nan):
                info = zipfile.ZipInfo()
                info.file_size = a.nbytes
                info.CRC = zlib.crc32(a)
                tensors.append((f.tell(), info, a.shape))
                f.write(a)
            f.flush()
            weights = sep._MappedWeights(f, tensors)
            first, second = weights[:2]
            np.testing.assert_array_equal(first, data)
            np.testing.assert_array_equal(second, data + 1)
            self.assertFalse(first.flags.writeable)
            self.assertIsInstance(first.base.base.obj, mmap.mmap)
            ref = weakref.ref(first.base.base.obj)
            del first, second
            self.assertIsNone(ref(), 'reader retained a mapped tensor after use')
            with self.assertRaises(ValueError):
                weights[2]  # non-finite data even though CRC matches
            tensors[0][1].CRC ^= 1
            with self.assertRaises(ValueError):
                weights[0]

    @unittest.skipUnless(MODEL.is_file(), 'no local pinned BS-RoFormer weights')
    def test_real_checkpoint_windows_match_zip_reader(self):
        with sep._weights(MODEL, lambda: None) as load, zipfile.ZipFile(MODEL) as archive:
            weights = load()
            for index in (0, 11, 241, 242, 428, 429, 675, 676):
                mapped = weights[index]
                self.assertEqual(mapped.tobytes(), archive.read(sep._ROOT + 'data/' + str(index)))
                self.assertFalse(mapped.flags.writeable)

    def test_norm_preserves_input_and_rounding(self):
        rng = np.random.default_rng(15)
        source = rng.normal(size=(97, 2048)).astype('f')
        source[0] = 0
        before = source.copy()
        for x in (source[:, :512], source[:, ::4]):
            scale = rng.normal(size=512).astype('f')
            expected = x / np.sqrt(np.maximum((x*x).mean(-1, keepdims=True), 1e-25)) * scale
            np.testing.assert_array_equal(sep._norm(x, scale), expected)
        np.testing.assert_array_equal(source, before)

    def test_attention_reuses_only_consumed_rows(self):
        # 67*62 crosses both a grouped QKV projection and the 4096-row
        # residual boundary. Identity Q,K,V and a disabled MLP make the
        # unchunked reference independent of the production batching logic.
        x = np.random.default_rng(42).normal(size=(67, 62, 512)).astype('f')
        scale = np.ones(512, 'f')
        q = sep._norm(x, scale).reshape(67, 62, 8, 64).transpose(0, 2, 1, 3)
        attention = sep.special.softmax((q @ q.swapaxes(-1, -2)) * .125, axis=-1)
        expected = x + .5 * (attention @ q).transpose(0, 2, 1, 3).reshape(x.shape)
        qkv, proj, mlp = object(), object(), object()

        def project(rows, matrix, activation=None):
            self.assertLessEqual(len(rows), 4096)
            if matrix is qkv:
                return np.tile(rows, (1, 3))
            if matrix is proj:
                return rows.copy()
            self.assertIs(matrix, mlp)
            return np.zeros_like(rows)

        weights = (scale, qkv, np.zeros((8, 512), 'f'), np.zeros(8, 'f'), proj,
                   scale, mlp, None, None, np.zeros(512, 'f'))
        actual = sep._block(x, np.zeros(32, 'f'), weights, lambda: None, project)
        self.assertIs(actual, x)
        np.testing.assert_allclose(actual, expected, atol=1e-6, rtol=1e-6)


if __name__ == '__main__':
    unittest.main(verbosity=2)
