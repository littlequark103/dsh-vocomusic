"""Integration checks against the deployed isolated stdin/stdout contract."""
import json
from pathlib import Path
import subprocess
import sys
import unittest


ENTRY = Path(__file__).resolve().with_name('submit.py')
BASE = "s = Project('夜航', bpm=144, bars=18, sync_id='night')\nt = s.instrument('keys')\nt.note(0, 1, 60)\n"


class SubmitTests(unittest.TestCase):
    def invoke(self, text):
        data = text if isinstance(text, bytes) else text.encode('utf8')
        return subprocess.run([sys.executable, '-I', '-S', '-B', '-X', 'utf8', str(ENTRY)],
                              input=data, capture_output=True, timeout=8, check=False)

    def submit(self, text):
        result = self.invoke(text)
        self.assertEqual(result.returncode, 0, result.stderr.decode('utf8'))
        self.assertEqual(result.stderr, b'')
        output = json.loads(result.stdout)
        self.assertEqual(set(output), {'project', 'report'})
        self.assertEqual(output['report']['events'], sum(len(t['notes']) for t in output['project']['tracks']))
        return output

    def reject(self, text, message=None):
        result = self.invoke(text)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b'')
        err = result.stderr.decode('utf8')
        self.assertRegex(err, r'^第 \d+ 行：[^\n]+\n$')
        self.assertLess(len(err), 300)
        if message:
            self.assertIn(message, err)

    def test_dance(self):
        source = '''from eac_music import Project, tick, midi
s = Project('电流', bpm=144, bars=18, key='Fm', sync_id='edm')
s.marker(0, '开场').marker(s.bar(9), '落点')
drum = s.drums(name='底鼓', fx={'low': 1, 'compress': .1})
drum.drums([(0, 'kick', 118), (.5, 'hat', 88)], repeat=72, step=1)
lead = s.instrument('sf2-c9b32a9650ef5ede', kind='keys', bank=0, program=81, pan=-.2)
tones = [midi('F4'), 68, 72, 75]
rows = []
for bar in range(18):
    for i, key in enumerate(tones):
        if bar % 2 == 1 and i in (1, 3):
            key += 12
        else:
            key = tones[i]
        rows.append((4*bar+i, tick(180), key, 120 if i == 0 else 98))
lead.notes(rows)
pad = s.instrument('pad', performance={'attack': 'soft'}, tuningCents=-20)
for bar in range(0, 18, 2):
    pad.chord(bar*4, 7.5, [53, 56, 60], 68)
'''
        out = self.submit(source)
        self.assertEqual(out['report']['duration'], 30)
        self.assertEqual(out['report']['events'], 216 + 27)
        tracks = out['project']['tracks']
        self.assertEqual(tracks[0]['name'], '底鼓')
        self.assertEqual(tracks[1]['preset'], {'bank': 0, 'program': 81})
        self.assertEqual(tracks[1]['notes'][5]['key'], 80)
        self.assertEqual(tracks[1]['notes'][5]['duration'], 180)
        self.assertEqual(tracks[2]['tuningCents'], -20)

    def test_voices_and_stable_ids(self):
        fragment = BASE + '''s.vocal().phrase(.5, '你好', [(60, .5), (62, 1)])
s.tempo(4, 130)
s.instrument('guitar').strum(1, 2, [45, 52, 60], spread=tick(48))
s.validate()
'''
        a, b = self.submit(fragment), self.submit(fragment)
        self.assertEqual(a, b)
        self.assertEqual(a['project']['tracks'][1]['notes'][1]['lyric'], '好')

    def test_luo_cast_is_external_and_independent(self):
        script = BASE + "s.vocal('洛天依',name='甲').phrase(0,'你',[(60,1)])\ns.vocal('洛天依',name='乙').phrase(1,'好',[(62,1)])"
        a, b = self.submit(script)['project']['tracks'][1:]
        self.assertNotEqual(a['id'], b['id'])
        for part in (a, b):
            self.assertEqual(part['pendingSinger'], '洛天依')
            self.assertNotIn('voice', part)
            self.assertNotIn('role', part)
        self.reject(BASE + "s.vocal('洛天依',role='bright')", 'X Studio')

    def test_sdk_guides(self):
        def examples(filename):
            text = ENTRY.with_name(filename).read_text(encoding='utf8')
            return [block.split('```',1)[0] for block in text.split('```python\n')[1:]]
        first, extra = examples('submit.md')
        old = self.submit(first)['report']
        self.assertEqual((old['duration'],old['events']), (30,126))
        self.assertEqual(self.submit(first+extra)['report']['events'],153)
        self.assertEqual(self.submit(examples('README.md')[0])['report']['events'],56)

    def test_bounds_and_validation(self):
        for source, message in [
            (BASE + 't.note(72, 1, 67)', '第 4 行'),
            (BASE + 't.note(0, 1, 60)', '重复'),
            (BASE + "s2=Project('二')", '一个 Project'),
            (BASE + 't.note(', '第 4 行'),
            (BASE + 'x = 1e999', '有限'),
            (BASE + 'x = 1000000*1000000', '有限'),
            (BASE + 'for i in range(999999): pass', '循环'),
            (BASE + 'for i in range(1000):\n    for j in range(1000): pass', '计算量'),
            (BASE + 's.drums().drums([(0,"kick",120)], repeat=100000, step=.25)', 'repeat'),
            (BASE + 't.notes([(0,.25,66,100,None,{"bend":[(0,1),(5,1),(6,2),(7,1),(8,2),(9,3),(10,4),(11,5)]})],repeat=16000,step=.25)', '计算量'),
            (b'#'*131073, '128 KiB'), (b'\xff', 'utf-8'),
        ]:
            with self.subTest(message=message):
                self.reject(source, message)

    def test_not_general_python(self):
        cases = ['import pathlib', 'from eac_music import Path', 'from eac_music import Project as P',
                 'from .eac_music import Project', 'if False: import sys', 's.save("example.eamusic")',
                 't._data', 'f=t.note', 'Project=100', 'print(s)', 'a = (k for k in range(100))',
                 's.note(2,1,60)', 'while True: pass', 't.note(**{})', 'x = "a"*10000',
                 'x = [1]; x[0] = 3', 'x=[]; x.append(x)', 'x=[]; y=[x]; x.append(y)',
                 'a=[0]\nfor i in range(40): a=[a,a]', 'x=1/0']
        for statement in cases:
            with self.subTest(statement=statement):
                self.reject(BASE + statement)

    def test_functions_and_motifs(self):
        code = '''from eac_music import Project, Phrase, Pattern, tick
s=Project('示例',bars=4)
a=s.section(1,4,'主题')
g=s.instrument('guitar',name='左')
h=s.instrument('guitar',name='右')
def make(keys, velocity=96):
    data=[]
    for i,(key,offset) in enumerate(zip(keys,range(4))):
        if i == 3:
            return Phrase(data,length=2)
        data.append((offset*.5,.25,key,min(127,velocity+round(i*1.5))))
    return Phrase(data)
def take(tr,shift=-1):
    if shift < 0: return
    tr.play(make([55,57]+[60,62],velocity=100).reverse().stretch(.5).velocity(.8).transpose(2),
            at=a.bar(1),repeat=2,offsets=[tick(shift)],accents=[-1,2],sync_id='hook')
for i,tr in enumerate([g,h]):
    take(tr,i*4)
    tr.rig(amp='crunch',cabinet='4x12',drive=.45)
    tr.play_pattern(Pattern([(0,.4,80),(.5,.2,90)]).shift(.125),[50,57],at=a.bar(2))
    tr.palm_mute(6,.5,50).hammer_on(7,.5,50,52).slide(8,1,52,55).vibrato(9,1,55)
i=77
seq=[k for k in range(8) if k%2==0]
rows=[(12+i,.5,k+60,max(70,abs(-80))) for i,k in enumerate(seq[:3])]
g.notes(rows)
h.note(12,len(seq)-2,60,i)
'''
        result = self.submit(code)
        self.assertEqual(result, self.submit(code))
        self.assertEqual(result['report']['events'],34)
        left,right = result['project']['tracks']
        self.assertEqual(left['rig']['drive'],.45)
        self.assertEqual(right['notes'][0]['start'] - left['notes'][0]['start'],4)
        self.assertEqual(right['notes'][-1]['velocity'],77)
        self.assertEqual([n['key'] for n in left['notes'][-3:]], [60,62,64])

    def test_function_restrictions_and_expansion(self):
        for statement in [
            'return 3', 'def run(): return open("no")', 'def f(): return t._data', 'def f(): return f()',
            'def f(): return f()\nf()', 'def f(): return g()\ndef g(): return f()\nf()',
            'def f():\n    def g(): pass', 'def f(*args): pass', 'def f(**kw): pass',
            'def f(x=[]): pass', '@midi\ndef f(): pass', 'def f(x:int): pass',
            'def f(x,x): pass', 'def f(x): pass\nf(1,x=1)', 'def f(): pass\nf=1',
            'def f(Project): pass','def f(): pass\nx=f', 'def f():\n    x=1\nf()\nt.note(2,1,x)',
            'def f():\n    s.save("x.eamusic")', 'def f(a): a.append(a)\nf([])',
            'p=Phrase([(0,.5,60)])\np._rows', 't.play(Phrase([(0,.25,60)]),offsets=[t])',
            't.play_pattern(Pattern([(0,.2,90),(.25,.2,90)]),[48,55],repeat=7000)',
            'p=Phrase([(0,.25,60)])\nfor i in range(1000): p=p.stretch(.99)',
            'a=[i for i in range(2) for j in range(2)]', 'a=[k for k in range(20000)]',
            'x=round(1,99999)', 'for a in zip(range(30000),range(1)): pass',
            'def f():\n    for i in range(1000): pass\nfor i in range(1000): f()',
            'x=[1]\nfor i in range(40): x=x+x', 't.rig(cabinet={"path":"../a.wav"})',
        ]:
            with self.subTest(statement=statement):
                self.reject(BASE + statement)


if __name__ == '__main__':
    unittest.main()
