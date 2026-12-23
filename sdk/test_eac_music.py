"""Run `python -B -m unittest discover -s sdk` from the plugin directory."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main

from eac_music import Project, ScoreError, Phrase, Pattern, midi, tick


def sample():
    s = Project('灯下', bpm=104, bars=2, beats=4, key='D')
    s.marker(0, '问').tempo(s.bar(2), 100)
    v = s.vocal('绮萱', role='natural')
    v.phrase(.5, '灯还亮着，', [('F#4', .5), ('A4', 1), ('E4', .75, 96), ('D4', .25)])
    v.phrase(s.bar(2), '等谁呢', [(64, .5), (66, 1), (62, .5)])
    k = s.instrument('pianoteq', gain=-6, pan=-.1)
    k.chord(0, 2, [50, 57, 64], 78).chord(4, 2, [47, 54, 62], 71)
    g = s.instrument('agml', gain=-6)
    g.strum(3, .75, [50, 57, 62, 66], 81, spread=tick(40))
    b = s.instrument('abpl', gain=-5)
    b.notes([(0, 1, 38, 83), (2, .5, 45, 77), (4, 1, 35, 89)])
    s.drums('salamander', gain=-8).drums(
        [(0, 'kick', 95), (.5, 'hat', 60), (1, 38, 80)], repeat=4, step=2)
    return s


def emitted(s):
    with TemporaryDirectory() as root:
        path = s.save(Path(root)/'测试.eamusic')
        return json.loads(path.read_text(encoding='utf8'))


class MusicTests(TestCase):
    def test_quick_guide_limits(self):
        guide = Path(__file__).with_name('quick.md').read_text(encoding='utf8')
        self.assertLessEqual(len(guide), 1800)
        source = guide.split('```python\n', 1)[1].split('```', 1)[0]
        compile(source, 'quick.md', 'exec')

    def test_example(self):
        s = sample()
        self.assertEqual(s.validate()['events'], 32)
        self.assertAlmostEqual(s.validate()['duration'], 4*60/104 + 4*60/100, places=6)
        doc = emitted(s)
        self.assertEqual((doc['format'], doc['version'], doc['versions']), ('EAC-MUSIC', 1, []))
        p = doc['project']
        self.assertEqual(p['markers'], [{'tick':0, 'name':'问'}])
        self.assertEqual(p['tempo'], [{'tick':1920, 'bpm':100}])
        self.assertEqual(p['revision'], 0)
        v, k, g, b, d = p['tracks']
        self.assertEqual([len(t['notes']) for t in p['tracks']], [7, 6, 4, 3, 12])
        self.assertEqual(v['voice'], 'qixuan-2.7.0')
        self.assertEqual([t['instrument'] for t in [k,g,b,d]], ['pianoteq','agml','abpl','salamander'])
        self.assertEqual([n['start'] for n in g['notes']], [1440,1453,1467,1480])
        self.assertEqual({n['start']+n['duration'] for n in g['notes']}, {1800})
        self.assertEqual([n['key'] for n in b['notes']], [38,45,35])
        self.assertEqual([n['key'] for n in d['notes']], [36,42,38]*4)
        ids = [p['id']] + [t['id'] for t in p['tracks']] + [n['id'] for t in p['tracks'] for n in t['notes']]
        self.assertEqual(len(ids), len(set(ids)))

    def test_no_overwrite(self):
        with TemporaryDirectory() as root:
            s = sample()
            path = s.save(Path(root)/'制作'/'新作.eamusic')
            content = path.read_bytes()
            self.assertTrue(path.is_absolute())
            with self.assertRaises(FileExistsError):
                sample().save(path)
            self.assertEqual(content, path.read_bytes())
            with self.assertRaises(ScoreError):
                s.save(Path(root)/'孤本.json')

    def test_stable_identity(self):
        self.assertEqual(emitted(sample()), emitted(sample()))
        def make(changed):
            p = Project('改名' if changed else '原名', sync_id='stable')
            if changed:
                p.instrument('bell').note(0, .5, 67)
            t = p.instrument('keys', name='A' if changed else 'B', sync_id='keys')
            if changed:
                t.note(0, .25, 60)
            t.note(1, .5 if changed else 1, 59, 66 if changed else 80)
            t.note(3 if changed else 2, .5, 65 if changed else 60, sync_id='held')
            return emitted(p)['project']
        a, b = make(False), make(True)
        self.assertEqual(a['id'], b['id'])
        self.assertTrue(a['id'].startswith('sdkp_'))
        left, right = a['tracks'][0], b['tracks'][-1]
        self.assertEqual(left['id'], right['id'])
        self.assertEqual([n['id'] for n in left['notes']], [n['id'] for n in right['notes'][1:]])
        self.assertNotIn('sync_id', right['notes'][-1])

    def test_ambiguous_identity(self):
        s = Project('重复')
        s.instrument('keys').note(0, 1, 60)
        s.instrument('keys').note(0, 1, 64)
        self.assertIn('sync_id', s.validate()['warnings'][0])
        self.assertTrue(emitted(s)['project']['tracks'][1]['id'].startswith('sdkdup_'))
        t = s.instrument('keys', sync_id='unique')
        with self.assertRaisesRegex(ScoreError, '轨道 sync_id'):
            s.instrument('bell', sync_id='unique')
        t.note(0, 1, 60, sync_id='same').note(1, 1, 62, sync_id='same')
        with self.assertRaisesRegex(ScoreError, '音符 sync_id'):
            s.validate()

    def test_track_controls(self):
        s = Project('音轨')
        opts = dict(attack='soft', dynamics='wide')
        s.instrument('keys', transpose=-24, tuningCents=100, performance=opts).note(0, 1, 64)
        s.vocal(transpose=24, tuningCents=-100, performance={'attack':'firm'}).note(0, 1, 60, 80, '字')
        s.instrument('agml', transpose=1).note(0, 1, 39)
        a, b, c = emitted(s)['project']['tracks']
        self.assertEqual((a['transpose'], a['tuningCents'], a['performance']), (-24, 100, opts))
        self.assertEqual((b['transpose'], b['tuningCents'], b['performance']), (24, -100, {'attack':'firm'}))
        self.assertEqual(c['notes'][0]['key'], 39)
        self.assertNotIn('tuningCents', c)
        for kw in [dict(transpose=25), dict(transpose=1.5), dict(tuningCents=-101),
                   dict(tuningCents=True), dict(performance={'bad':'wide'}),
                   dict(performance={'attack':'hard'}), dict(performance={'dynamics':'firm'})]:
            with self.assertRaises(ScoreError):
                s.instrument('keys', **kw)
        with self.assertRaises(ScoreError):
            s.drums(transpose=1)
        with self.assertRaises(ScoreError):
            s.instrument('agml', transpose=1).note(0, 1, 76)
        with self.assertRaises(ScoreError):
            s.instrument('keys', transpose=-1).note(0, 1, 0)

    def test_atomic_rows(self):
        p = Project('回滚', bars=1)
        tr = p.instrument('bass').note(0, .5, 36)
        with self.assertRaises(ScoreError):
            tr.notes([(1,1,38),(3,2,39)])
        with self.assertRaises(ScoreError):
            tr.notes([(0, .5, 40)], repeat=100001, step=1)
        self.assertEqual(p.validate()['events'], 1)

    def test_motif_section_and_takes(self):
        s = Project('动机', bars=4, beats=3)
        section = s.section(2, 3, '回声')
        self.assertEqual((section.start, section.end, section.bar(2, .5)), (3,12,6.5))
        motif = Phrase([(0,.25,'C4',100), (.75,.5,62,80)], length=2)
        tr = s.instrument('keys')
        tr.play(motif.transpose(2).velocity(1.5).reverse().stretch(.5).shift(.25), at=section.bar())
        tr.play(motif, at=section.bar(2), velocity=.5, transpose=-1)
        rhythm = Pattern([(0,.4,90), (.5,.125,120)])
        left = s.instrument('guitar', name='左').play_pattern(rhythm, pitches=[40,47], repeat=2)
        right = s.instrument('guitar', name='右').play_pattern(rhythm, [40,47], repeat=2,
                     offsets=[tick(4),tick(-5),tick(2)], accents=[-3,9])
        self.assertEqual(s.validate()['events'], 20)
        p = emitted(s)['project']
        self.assertEqual(p['markers'], [{'tick':1440,'name':'回声'}])
        self.assertEqual([(n['start'],n['duration'],n['key'],n['velocity']) for n in p['tracks'][0]['notes']],
                         [(1740,120,64,120), (1980,60,62,127), (2880,120,59,50), (3240,240,61,40)])
        self.assertEqual([n['start'] for n in left._data['notes'][::2]], [0,240,480,720])
        self.assertEqual([n['start'] for n in right._data['notes'][::2]], [4,235,482,724])
        self.assertEqual([n['velocity'] for n in right._data['notes'][::2]], [87,127,87,127])

    def test_motif_stable_ids_and_bounds(self):
        def version(changed):
            s = Project('身份')
            tr = s.instrument('keys')
            tr.play(Phrase([(0,.25,60),(1,.25,61)]), repeat=2, offsets=[tick(changed)],
                    transpose=changed, sync_id='主题')
            return [n['id'] for n in emitted(s)['project']['tracks'][0]['notes']]
        self.assertEqual(version(0), version(7))
        self.assertEqual(len(set(version(0))), 4)
        s = Project('边界', bars=1)
        tr = s.instrument('keys')
        motif = Phrase([(0,.5,60)])
        for bad in [lambda: Phrase([]), lambda: Pattern([(0,2,65)], length=1), lambda: motif.shift(-1),
                    lambda: motif.stretch(0), lambda: motif.transpose(100), lambda: s.section(1,2,'错误'),
                    lambda: s.section(1,1).bar(2), lambda: tr.play(motif, repeat=5),
                    lambda: tr.play_pattern(Pattern([(0,1,90)]),[40,41],repeat=90000),
                    lambda: tr.play(motif, offsets=[-.1]), lambda: tr.play_pattern(motif, [60])]:
            with self.assertRaises(ScoreError):
                bad()
        self.assertEqual(s._count,0)
        self.assertEqual(s._data['markers'], [])

    def test_guitar_simulation_and_rig(self):
        s = Project('拨弦')
        g = s.instrument('sf2-0123456789abcdef', kind='guitar', program=29)
        eq = {'highpass':80,'bands':[{'hz':200,'q':1.2,'gainDb':-4}]}
        g.rig(gate={'thresholdDb':-45}, pre=eq, drive=.42, amp='crunch',
              cabinet={'path':'箱体/一.wav'}, post={'lowpass':7000}, outputDb=-6)
        eq['bands'][0]['hz'] = 0
        g.palm_mute(0,.5,41,90,gate=.5).hammer_on(.5,.5,45,48,100)
        g.slide(1,1,48,50,105).vibrato(2,1,52,depth=40,cycles=2,delay=.25)
        track = emitted(s)['project']['tracks'][0]
        self.assertEqual(track['rig']['pre']['bands'][0]['hz'], 200)
        self.assertEqual(track['rig']['amp'], 'crunch')
        a,b,c,d,e = track['notes']
        self.assertEqual((a['duration'],b['start'],c['start'],c['velocity']), (120,240,360,78))
        self.assertEqual(d['bend'], [[0,0],[240,200]])
        self.assertEqual((e['bend'][0], e['bend'][-1]), ([120,0],[480,0]))
        self.assertEqual(max(p[1] for p in e['bend']), 40)
        self.assertNotIn('rig',g.rig()._data)
        g.note(4,1,60,tail_cents=-1200)
        g.note(5,1,60,tail_cents=1200)
        with self.assertRaises(ScoreError):
            g.note(6,1,60,tail_cents=1201)
        for bad in [dict(pre={'highpass':200,'lowpass':190}),dict(outputDb=15),dict(amp='metal'),
                    dict(gate={'attackMs':501}),dict(drive=True),dict(post={'bands':[{}]}),dict(mystery=0),
                    *[dict(cabinet={'path':p}) for p in ('C:/a.wav','../a.wav','x/../a.wav','//s/f.wav','a.txt',
                                                         'x//b.wav','x./b.wav','x/./b.wav')]]:
            with self.assertRaises(ScoreError):
                g.rig(**bad)
        for bad in [lambda: g.slide(3,1,50,63),lambda: g.vibrato(3,.01,60),lambda: g.hammer_on(3,1,60,50),
                    lambda: g.palm_mute(3,1,60,gate=0),lambda: g.note(3,1,60,bend=[(1,0)],tail_cents=5)]:
            with self.assertRaises(ScoreError):
                bad()
        g.note(1.25,.25,64)
        with self.assertRaisesRegex(ScoreError, '重叠音'):
            s.validate()
        drums = Project('鼓').drums('sf2-0123456789abcdef', bank=128, program=0)
        with self.assertRaisesRegex(ScoreError, '鼓轨'):
            drums.vibrato(0,1,38)

    def test_ticks(self):
        p = Project('刻度', bars=2, beats=3)
        self.assertEqual(p.bar(2, tick(1)), tick(1441))
        tr = p.instrument('keys')
        tr.notes([(0,1/3,'C4')], at=tick(7), repeat=9, step=1/3)
        tr.note(5, tick(1), 20)
        ns = emitted(p)['project']['tracks'][0]['notes']
        self.assertEqual([n['start'] for n in ns], [7+i*160 for i in range(9)] + [2400])
        self.assertEqual(ns[-1]['duration'], 1)
        self.assertEqual([midi(k) for k in ['C4','F#3','G♭3','B♭4','C-1','G9']], [60,54,54,70,0,127])
        for invalid in ['B9',-1,True,'44','unknown']:
            with self.assertRaises(ScoreError):
                midi(invalid)

    def test_batch_collisions(self):
        s = Project('重复')
        tr = s.instrument('pianoteq-b')
        tr.notes([(0, .75, 61),(1, .5, 62)])
        tr.chord(0,.5,[61,64,67])
        tr.notes([(1,.25,62)])
        with self.assertRaisesRegex(ScoreError, '共 2 处'):
            s.validate()
        s = Project('延迟松键')
        s.instrument('pianoteq-w2').notes([(0,1.1,64),(1,.5,64)])
        self.assertEqual(s.validate()['warning_count'], 1)

    def test_lyrics_and_tuning(self):
        s = Project('字音')
        t = s.vocal('贝壳', role='bright')
        t.phrase(0,'雨-，停',[(64,.75,99,{'pinyin':'yu','consonant':20,'bend':[(0,-33),(120,0)]}),
                            (65,.5),(None,.5),('C4',.25)])
        notes = emitted(s)['project']['tracks'][0]['notes']
        self.assertEqual([(n['start'], n['lyric']) for n in notes], [(0,'雨'),(360,'-'),(840,'停')])
        self.assertEqual(notes[0]['bend'], [[0,-33],[120,0]])
        with self.assertRaisesRegex(ScoreError, '2 字 / 1 音'):
            t.phrase(3,'回家',[(60,1)])
        with self.assertRaisesRegex(ScoreError, '汉字'):
            t.phrase(3,'bye',[(60,1)])
        with self.assertRaisesRegex(ScoreError, '拼音'):
            t.note(3,.5,60,82,'雨',pinyin='yu3')
        with self.assertRaisesRegex(ScoreError, '相对 tick'):
            t.note(3,.5,60,82,'雨',bend=[(40,0),(40,30)])

    def test_vocal_time(self):
        s = Project('气口', bpm=120)
        s.tempo(1,30)
        s.vocal().note(0,7,64,90,'雨')  # 0.5 + 6*2 = 12.5s
        self.assertEqual(s.validate()['warning_count'], 1)
        self.assertIn('project', emitted(s))
        with self.assertRaisesRegex(ScoreError, '80 ms'):
            s.validate(for_singing=True)
        s = Project('气口', bpm=60)
        s.vocal().phrase(0,'长风又一夜',[(62,7)]*5)
        self.assertIn('project', emitted(s))
        with self.assertRaisesRegex(ScoreError, '连唱'):
            s.validate(for_singing=True)
        s = Project('气口')
        s.vocal().phrase(0,'你-',[('G4',1),(None,.5),('F4',.5)])
        with self.assertRaisesRegex(ScoreError, '紧接'):
            s.validate()
        s = Project('气口')
        s.vocal().notes([(0,1,66,90,'我'),(.75,1,64,80,'们')])
        with self.assertRaisesRegex(ScoreError, '重叠'):
            s.validate()

    def test_sources(self):
        s = Project('选音')
        sf2 = 'sf2-0123456789abcdef'
        sfz = 'sfz-0123456789abcdef'
        s.instrument(sf2,kind='keys',bank=12,program=86).note(0,.5,64)
        s.instrument(sfz,kind='guitar').note(0,1,55,bend=[(0,0),(120,10)])
        p = emitted(s)['project']
        self.assertEqual(p['tracks'][0]['preset'],dict(bank=12,program=86))
        self.assertNotIn('preset', p['tracks'][1])
        for src, args in [(sf2,dict(kind='keys',bank=16384)),(sf2,dict(kind='keys',program=128)),
                          (sfz,dict(kind='pad',program=0)),('abpl',dict(kind='drums')),('unknown',{})]:
            with self.assertRaises(ScoreError):
                s.instrument(src,**args)
        for src, key in [('agml',77),('abpl',27),('pianoteq',109)]:
            with self.assertRaises(ScoreError):
                s.instrument(src).note(0,.5,key)


if __name__ == '__main__':
    main()
