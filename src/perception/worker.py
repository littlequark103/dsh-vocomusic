"""Private host protocol. No project-supplied modules, executables or command lines."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))


def send(**event):
    print(json.dumps(event, ensure_ascii=True, allow_nan=False, separators=(',', ':')), flush=True)


def progress(fraction, label, metrics=None):
    send(progress=float(fraction), label=str(label)[:140], metrics=metrics)


def load(name):
    if not name:
        return {}
    with open(name, encoding='utf-8') as stream:
        return json.load(stream)


def execute(q):
    action = q['action']
    if action == 'probeModel':
        from separation import probe
        return probe(q['model'], q.get('deep', False), q.get('device', 'auto'))
    if action == 'checkCoverModules':
        import importlib
        modules = {}
        for name, entry in [('melody', 'transcribe'), ('visual', 'visualize')]:
            try:
                module = importlib.import_module(name)
                if not callable(getattr(module, entry)):
                    raise TypeError(entry)
                modules[name] = {'available': True}
            except Exception as exc:
                modules[name] = {'available': False, 'error': str(exc)[:240]}
        return modules
    if action == 'checkRuntime':
        import numpy, soundfile, scipy, pypinyin
        import separation, melody, visual
        return {'available': True, 'scipy': scipy.__version__, 'numpy': numpy.__version__,
                'devices': separation.devices(), 'minimumMiB': separation.MIN_FREE_MIB,
                'parallelMiB': separation.PARALLEL_MIB}
    opts = q['options']
    if action == 'visualize':
        from visual import visualize
        return visualize(q.get('source', ''), load(q.get('analysis')), load(q['project']), q['file'],
                         dict(opts, previousProject=load(q.get('previous')))) or {}
    if action == 'separate':
        from separation import separate
        return separate(q['source'], q['model'], q['cache'], options=opts, telemetry=progress)
    from melody import transcribe
    result = transcribe(q['source'], q['vocal'], q.get('lyrics', ''), q['dir'], progress, opts)
    with open(q['file'], 'x', encoding='utf-8') as out:
        json.dump(result, out, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    return dict(result['summary'], duration=result['duration'], keyConfidence=result['keyConfidence'],
                beatConfidence=result['beatConfidence'], offsetSeconds=result['alignment']['offsetSeconds'],
                warnings=result.get('warnings', [])[:5])


if __name__ == '__main__':
    try:
        send(result=execute(json.loads(sys.stdin.buffer.read().decode('utf-8'))))
    except Exception as exc:
        send(error=f'{type(exc).__name__}: {str(exc)[:900]}')
        sys.exit(1)
