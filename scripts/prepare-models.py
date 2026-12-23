"""Build-time import of pinned resources only. No network, discovery, or overwrite."""
import ast
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'models'
SHARED = Path(sys.argv[1]).resolve(strict=True)
files = []

def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def include(name, expected, source=None):
    dst = OUT / name
    if not dst.resolve().is_relative_to(OUT) or dst.resolve() != dst:
        raise ValueError(name)
    if not dst.exists() and source:
        if source.resolve(strict=True) != source or not source.is_file() or sha(source) != expected:
            raise ValueError(f'Unexpected resource: {name}')
        dst.parent.mkdir(parents=True,exist_ok=True)
        with source.open('rb') as src, dst.open('xb') as out:
            shutil.copyfileobj(src,out,4*1024*1024)
    if not dst.is_file() or sha(dst) != expected:
        raise ValueError(f'Check {name}')
    files.append(dict(path=name, sha256=expected, size=dst.stat().st_size))

bank = 'qixuan-2.7.0'
voice = ast.literal_eval((ROOT/'a2/qixuan.py').read_text('utf-8').split('FILES = ',1)[1])
if len(voice) != 31: raise ValueError('Incomplete voicebank definition')
for path, digest in sorted(voice.items()):
    include('voices/'+bank+'/'+path,digest,SHARED/'声库'/bank/path)
vocoder = {
    'NOTICE.txt':'fcfca845812eb462e82f4c19985fce2abc772af979226b9297287c97e9a97f65',
    'NOTICE.zh-CN.txt':'8983f1ac07a0b240b9d4c970c8081007b0f932e5e223d88f8f8aef0e6570ed81',
    'oudep.yaml':'19fbb04590e4608c422488afa8fe639c76792ab8ece010d81491a247e96164fb',
    'pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx':'b297c0c790dbcfe6b2123d87cc20bf8718969f91ffa3170a198c8fb53686155d',
    'STATEMENTS.txt':'fe208abd522fd9e77ee16063ca2b3d6466fe3a35db70578f615d28543dd62d85',
    'vocoder.yaml':'860070499fe420bf2da9657ad7164eaedf31e7d7432f4ea0fc4eb1cea5ee5e08'}
for path,digest in sorted(vocoder.items()):
    include('voices/vocoder/'+path,digest,SHARED/'声库/vocoder'/path)
bs = 'model_bs_roformer_ep_317_sdr_12.9755.ckpt'
include('separation/'+bs,'5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa',SHARED/'分析模型/人声分离'/bs)
include('band/nmp.onnx','2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec',SHARED/'Band/Models/nmp.onnx')
bp = SHARED/'Band/.venv/Lib/site-packages/basic_pitch-0.4.0.dist-info'
include('band/LICENSE','929c910bae2152fa87199a5d0660e09263419b7eee6d4b301d05ee2aaf211c37',bp/'LICENSE')
include('band/NOTICE','b810e55c0e3b520fabb45fc2ccc74880187bf84e309971968541cc812dcde905',bp/'NOTICE')
include('licenses/CC-BY-NC-SA-4.0.txt','e66c269d4819aaab34b49ef5220c4ddab6756f21bb5180761a4eb8561f2b7bbd')
for doc in ['licenses/ViperX-MIT.txt','README.md']:
    include(doc,sha(OUT/doc))
resources = [
    dict(id=bank,author='绮萱 DiffSinger 制作组',capabilities=['sing'],path='voices/'+bank,license='voices/'+bank+'/Terms_of_Use.zh-CN.pdf',source='https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0'),
    dict(id='pc-nsf-hifigan-2025.02',author='OpenVPI',capabilities=['vocode'],path='voices/vocoder',license='licenses/CC-BY-NC-SA-4.0.txt',source='https://openvpi.github.io/vocoders/'),
    dict(id='viperx-bs-roformer-1297',author='ViperX',capabilities=['separate-vocals','separate-instrumental'],path='separation/'+bs,license='licenses/ViperX-MIT.txt',basis='MIT per distributor confirmation; original grant not independently archived',source='https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models'),
    dict(id='basic-pitch-0.4.0',author='Spotify AB',capabilities=['polyphonic-transcription'],path='band/nmp.onnx',license='band/LICENSE',source='https://github.com/spotify/basic-pitch/tree/v0.4.0')]
raw = (json.dumps(dict(resources=resources,files=files),indent=2,ensure_ascii=False)+'\n').encode('utf-8')
manifest = OUT/'manifest.json'
if not manifest.exists():
    with manifest.open('xb') as f: f.write(raw)
if manifest.read_bytes()!=raw: raise ValueError('Inventory changed; review before re-staging')
print(len(files),sum(f['size'] for f in files),sha(manifest))
