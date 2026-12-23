"""Local, one-request worker. Only the plugin selects paths and code."""
import json, os, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))

def emit(**record):
    print(json.dumps(record, ensure_ascii=False, allow_nan=False), flush=True)

def run(q):
    from engine import probe, separate, _pitch
    dest = Path(q['dir'])
    device = q['device']
    direct = q.get('direct', False)
    if direct:
        if device != 'cpu' or q['action'] not in ('probe', 'analyze'):
            raise ValueError('随包直接扒谱只支持 CPU 转录与自检')
        info = dict(device='cpu', available=True, source='bundled')
        if q['action']=='probe':
            info['poly'] = _pitch(q['onnx'], 'cpu', True)[0]
            info['inferenceTested'] = info['poly']['inferenceTested']
            return info
        if len(q['stems']) != 1 or q['options']['device'] != 'cpu':
            raise ValueError('直接扒谱需要一条音频')
    else:
        info = probe(q['weights'], q['onnx'], device=device, deep=q['action']=='probe')
        if q['action']=='probe':
            return info
        for component in ['separation'] + ([] if q['action']=='split' or not set(q.get('parts', [])) & {'guitar','piano','other'} else ['poly']):
            item = info.get(component, info)
            if not item.get('available'):
                raise ValueError(item.get('error') or item.get('message') or '模型或执行设备不可用：'+component)
    last = [0.0]
    def progress(fraction, label):
        now = time.monotonic()
        if now-last[0] > .3 or fraction >= 1:
            emit(progress=float(fraction), label=str(label)[:160]);last[0]=now
    if q['action']=='split':
        separate(q['wav'],str(dest),q['weights'],device=device,progress=progress)
    elif q['action']=='analyze':
        from analysis import analyze
        result=analyze(q['stems'],str(dest),q['onnx'],q['options'],progress=progress)
        if direct:
            stem = next(iter(q['stems']))
            info['engine'] = result['evidence'][stem]['source']
            result['limitations'][0] = '直接分析输入录音，不执行乐器分离。八度、重叠起音与力度可能误判；证据强度未经概率校准。'
            if stem == 'other':
                result['tracks'][0]['name'] = '混合音符候选 · MIDI'
                result['limitations'][0] = '混合音符候选，不是独立分轨，不能推断各音符的乐器归属；证据强度未经概率校准。'
        tmp=dest/'notes.pending'
        with tmp.open('x',encoding='utf-8') as f:
            json.dump(result,f,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        os.replace(tmp,dest/'notes.json')
    else:
        raise ValueError('Unknown band action')
    return info

if __name__=='__main__':
    try:
        emit(result=run(json.load(sys.stdin)))
    except Exception as exc:
        emit(error=f'{type(exc).__name__}: {exc}'[:900]);sys.exit(1)
