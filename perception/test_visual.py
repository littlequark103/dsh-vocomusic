"""Small, deterministic chart tests. No downloaded models, GUI or Pillow."""
import copy
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import zlib

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from visual import visualize, TITLES, _clock


def pixels(file):
    buf = file.read_bytes()
    assert buf[:8] == b'\x89PNG\r\n\x1a\n'
    pos = 8
    while pos < len(buf):
        count, tag = struct.unpack_from('>I4s', buf, pos)
        body = buf[pos+8:pos+8+count]
        assert zlib.crc32(tag+body) == struct.unpack_from('>I', buf, pos+8+count)[0]
        if tag == b'IHDR':
            w, h = struct.unpack_from('>II', body)
        if tag == b'IDAT':
            data = np.frombuffer(zlib.decompress(body), 'u1').reshape(h, w*3+1)
        pos += count+12
    assert tag == b'IEND' and not data[:,0].any()
    return data[:,1:].reshape(h,w,3)


class TestVisual(unittest.TestCase):
    def setUp(self):
        root = HERE.parents[1]/'目录维护'/'v020'
        root.mkdir(exist_ok=True, parents=True)
        tmp = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.source = str(self.folder/'测试音频.wav')
        sr = 16000
        t = np.arange(2*sr)/sr
        y = np.sin(2*np.pi*440*t)*.5
        sf.write(self.source, np.column_stack([y, .5*y]), sr)
        notes = [dict(start=0,duration=480,key=69,lyric='春',pinyin='chun',bend=[[0,-25],[120,0]],
                      phonemes=[dict(symbol='zh/ch',ticks=90),dict(symbol='zh/un',ticks=390)]),
                 dict(start=480,duration=480,key=67,lyric='天',pinyin='tian',reviewRequired=True)]
        self.analysis = dict(frames=[[k/100,69 if k!=80 else 0,.98,-12,-39] for k in range(200)],
                             beatTimes=[0,.5,1.5],bpm=120,notes=notes,duration=2)
        self.score = dict(title='日出',bars=1,beats=4,bpm=120,tempo=[dict(tick=480,bpm=60)],
                          tracks=[dict(id='v',kind='vocal',name='主唱',notes=notes),
                                  dict(id='a',kind='audio',name='伴奏',clips=[dict(start=0,length=1.2)])],
                          markers=[dict(name='开头',tick=0)])

    def test_all_views_with_chinese_labels_and_old_tempo(self):
        before = copy.deepcopy(self.score)
        before['tracks'][0]['notes'][0]['key'] -= 2
        before['tempo'] = []
        images = set()
        for view in TITLES:
            with self.subTest(view=view):
                out = self.folder/(view+'.png')
                result = visualize(self.source,self.analysis,self.score,str(out),
                                   dict(view=view,rangeSeconds=[0,2],previousProject=before))
                json.dumps(result, allow_nan=False)
                if os.name == 'nt':
                    self.assertFalse(result['warnings'])
                self.assertEqual(result['notes'],2)
                self.assertEqual(result['frames'],200)
                self.assertEqual(result['previousNotes'],2 if view=='compare' else 0)
                raster = pixels(out)
                self.assertEqual(raster.shape,(result['height'],result['width'],3))
                self.assertGreater(np.std(raster),10)
                if view == 'spectrogram':
                    self.assertGreater(raster[150:700,200:1450,0].max(),100)
                images.add(zlib.crc32(out.read_bytes()))
        self.assertTrue({'phrase-review', 'word-review'}.issubset(TITLES))
        self.assertEqual(len(images),len(TITLES))

    def test_inputs_can_be_separate_and_ticks_follow_the_tempo_map(self):
        self.assertEqual(_clock(self.score)(960),1.5)
        out = self.folder/'notes.png'
        result = visualize('',None,self.score,str(out),dict(view='notes',track='v',rangeSeconds=[1,1.25]))
        self.assertEqual(result['notes'],1)
        result = visualize('',self.analysis,None,str(self.folder/'voice.png'),dict(view='vocal-pitch'))
        self.assertEqual(result['notes'],2)
        self.assertEqual(result['rangeSeconds'],[0,2])
        with self.assertRaises(FileExistsError):
            visualize('',self.analysis,None,str(out),dict(view='notes'))

    def test_reject_unavailable_data_and_invalid_selection(self):
        out = self.folder/'invalid.png'
        for opts in [dict(view='compare'),dict(view='spectrogram'),dict(view='unknown'),dict(track='missing'),
                     dict(rangeSeconds=[3,1]),dict(rangeSeconds=[0,float('inf')]),dict(overlays=['bad'])]:
            with self.assertRaises(ValueError):
                visualize('',None,self.score,str(out),opts)
        self.assertFalse(out.exists())


if __name__ == '__main__':
    unittest.main()
