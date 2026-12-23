"""Assemble the Windows plugin in a fresh temporary tree; no downloads or in-place builds."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
HOST = ('core', 'agent', 'production', 'resources')
INVENTORIES = ('a2/runtime', 'models', 'render/ffmpeg-win64', 'sound/fluid-win64')
NATIVE = ('sound/sfizz-win64/voco-sfizz.exe', 'sound/sfizz-win64/sfizz.dll')


def local(base, name):
    path = base / name
    if not path.is_relative_to(base) or path.resolve() != path or '..' in path.parts:
        raise ValueError(f'Invalid path or link: {path}')
    return path


def copy(src, work, name):
    path = local(work, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with src.open('rb') as reader, path.open('xb') as writer:
        shutil.copyfileobj(reader, writer)


def assemble(work):
    # Host entry points share a runtime directory. Resolve by manifest name,
    # not by rewriting JS imports, Python search paths or code inside strings.
    pkg = json.loads((SRC / 'package.json').read_text('utf-8'))
    expected = set(pkg['files']) - set(INVENTORIES) - set(NATIVE) - {'client.js'}
    for name in sorted(expected | {'package.json'}):
        roots = [SRC]
        if '/' not in name:
            roots.extend(SRC / group for group in HOST)
            roots.append(ROOT / 'scripts')
        matches = [local(folder, name) for folder in roots if (folder / name).is_file()]
        if len(matches) != 1:
            raise ValueError(f'Expected exactly one source for {name}, got {matches}')
        copy(matches[0], work, name)
    for name in ('stage-release.mjs', 'prepare-models.py'):
        copy(local(ROOT / 'scripts', name), work, name)
    for name in INVENTORIES:
        copy(local(SRC, name + '/manifest.json'), work, name + '/manifest.json')
    tests = ROOT / 'tests'
    for test in sorted(tests.rglob('*')):
        if not test.is_file() or test.suffix not in ('.mjs', '.js', '.py'):
            continue
        rel = test.relative_to(tests)
        name = rel.name if rel.parts[0] in ('host', 'regression') else rel.as_posix()
        copy(local(tests, rel), work, name)


def add_resources(work, bundle):
    # Only import the pinned component payloads, never host code from the ZIP.
    sums = (ROOT / 'docs/SHA256SUMS.txt').read_text('utf-8').splitlines()
    approved = {s.split()[0] for s in sums if 'win-x64.zip' in s}
    with bundle.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() not in approved:
            raise ValueError('Main ZIP does not match docs/SHA256SUMS.txt')
        with zipfile.ZipFile(stream) as archive:
            names = list(NATIVE)
            for folder in INVENTORIES:
                data = json.loads((work / folder / 'manifest.json').read_text('utf-8'))
                names.extend(folder + '/' + f['path'] for f in data['files'])
            for name in names:
                dest = local(work, name)
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open('dsh-vocomusic/' + name) as reader, dest.open('xb') as writer:
                    shutil.copyfileobj(reader, writer, 1024 * 1024)


def add_licenses(target):
    # The installed plugin has no src/ wrapper. Checksums live outside the ZIP.
    copy(local(ROOT, 'LICENSE'), target, 'LICENSE')
    notices = local(ROOT, 'THIRD_PARTY_NOTICES.md').read_text('utf-8')
    notices = notices.replace('](src/', '](').replace(
        '[发行文件校验值](docs/SHA256SUMS.txt)', '校验值见同版发行附件 `SHA256SUMS.txt`。')
    with local(target, 'THIRD_PARTY_NOTICES.md').open('x', encoding='utf-8', newline='\n') as f:
        f.write(notices)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default='node', help='Node 24 executable')
    parser.add_argument('--bundle', type=Path, help='Original Windows x64 main ZIP, read only')
    parser.add_argument('--full', action='store_true', help='Run the Node and Python SDK suites')
    parser.add_argument('--engines', action='store_true', help='Run Windows audio engine tests')
    parser.add_argument('--stage', type=Path, help='Create a new installable plugin directory')
    args = parser.parse_args()
    if (args.full or args.engines or args.stage) and not args.bundle:
        parser.error('--full / --engines / --stage requires --bundle PATH-TO-MAIN-ZIP')
    if args.stage:
        target = args.stage.resolve()
        if args.stage.exists() or args.stage.is_symlink() or any(target.is_relative_to(ROOT / d) for d in ('src', 'tests', 'scripts', 'docs', '.git')):
            parser.error('Choose a new output directory outside source folders')
    env = dict(os.environ, EAC_TEST_PYTHON=sys.executable)
    with tempfile.TemporaryDirectory(prefix='vocomusic-') as tmp:
        # Some tests use a sibling scratch folder relative to the plugin.
        work = Path(tmp).resolve() / 'work' / 'dsh-vocomusic'
        work.mkdir(parents=True)
        assemble(work)
        if args.bundle:
            add_resources(work, args.bundle)

        def run(*cmd):
            subprocess.run(cmd, cwd=work, env=env, check=True)

        run(args.node, 'build.mjs')
        run(args.node, '--input-type=module', '-e', "await import('./index.js')")
        if args.full:
            run(args.node, '--test', '--test-concurrency=2', '--test-reporter=spec',
                '*.test.mjs', '*/*.test.mjs', '*/*.test.js')
            run(sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'sdk')
        else:
            run(args.node, '--test', 'tool-output.test.mjs', 'shell/cover.test.mjs')
        if args.engines:
            python = work / 'a2/runtime/python.exe'
            env['VOCOMUSIC_TEST_BSR'] = str(work / 'models/separation/model_bs_roformer_ep_317_sdr_12.9755.ckpt')
            env['OPENBLAS_NUM_THREADS'] = env['OMP_NUM_THREADS'] = '1'
            for suite in ('band', 'perception'):
                run(python, '-B', '-I', '-X', 'utf8', '-m', 'unittest', 'discover', '-s', suite)
            run(python, '-B', '-I', '-X', 'utf8', 'render/voice_unit.py')
        if args.stage:
            target.parent.mkdir(parents=True, exist_ok=True)
            run(args.node, 'stage-release.mjs', str(target))
            add_licenses(target)


if __name__ == '__main__':
    main()
