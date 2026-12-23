"""Read-only DiffSinger resources. Models are data, never Python import paths."""
import hashlib
import json
import os
from pathlib import Path
import yaml

VOCODER = 'pc_nsf_hifigan_44.1k_hop512_128bin_2025.02'
VOCODER_HASH = 'b297c0c790dbcfe6b2123d87cc20bf8718969f91ffa3170a198c8fb53686155d'
BEIKE_HASH = '84f9cfe24b4d819e5475025bf2b51246463282638352c17acbb8598485f527c2'
GROUPS = {'': ('acoustic',), 'dsdur': ('linguistic', 'dur'),
          'dspitch': ('linguistic', 'pitch'), 'dsvariance': ('linguistic', 'variance')}
BANKS = {
    'qixuan-2.7.0': ('绮萱', 'Terms_of_Use.zh-CN.pdf',
        '绮萱 2.7.0 声库免费提供，使用前请阅读使用须知。发布请显著标明 AI 合成、绮萱、DiffSinger。'
        '官方下载及条款：https://github.com/yqzhishen/qixuan-diffsinger/releases/tag/v2.7.0'),
    'beike-0.6.0': ('deepseek贝壳', 'README.md',
        'AI 合成：deepseek贝壳（DiffSinger）；SingularityT. / Singularity Team；原始 TTS 音色来源：DeepSeek「贝壳」。'
        'https://singularityds.top 。第三方制作，非官方。商用和再分发需另行确认授权。'),
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def safe_file(root, key):
    check(isinstance(key, str) and key and not Path(key).anchor and ':' not in key
          and '..' not in Path(key).parts, '声库文件名无效')
    p = root / key
    check(p.resolve() == p and p.is_file() and p.stat().st_size > 0, f'声库文件缺失或重定向：{key}')
    return p


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


class Catalog:
    def __init__(self, models):
        self.models = Path(models)
        check(self.models.is_absolute() and self.models.resolve() == self.models, '请使用本机真实模型目录')

    def inspect(self, key, verify=False):
        check(key in BANKS, '未知声库')
        name, terms, notice = BANKS[key]
        # The host supplies only owner-registered banks; their contents are still
        # verified against the original digests below. Never execute bank code.
        roots = json.loads(os.environ.get('VOCOMUSIC_BANKS') or '{}')
        root = Path(roots[key]) if key in roots else self.models / key
        check(root.is_absolute() and root.resolve() == root and not root.is_junction(), '声库目录已重定向')
        terms = safe_file(root, terms)
        files = [safe_file(root, 'dsdur/dsdict-zh.yaml')]
        configs = {}
        for group, keys in GROUPS.items():
            folder = root / group
            cfg = safe_file(folder, 'dsconfig.yaml')
            check(cfg.stat().st_size < 262144, '声库配置过大')
            files.append(cfg)
            meta = configs[group] = yaml.safe_load(cfg.read_text('utf-8-sig'))
            check(isinstance(meta, dict), '声库配置格式错误')
            if not group:
                unused = all(meta.get(f'use_{v}_embed') is False for v in ('breathiness','voicing','energy','tension'))
                check(meta.get('num_mel_bins') == 128 and meta.get('vocoder') == VOCODER, '声码器配置不匹配')
            rate = meta.get('sample_rate'), meta.get('hop_size')
            check(rate == (44100, 512) or (group == 'dsvariance' and unused and rate == (None, None)), '声库采样率或帧移不匹配')
            for field in ('languages', 'phonemes', *keys):
                f = safe_file(folder, meta.get(field))
                if field in keys:
                    check(f.suffix.lower() == '.onnx' and not {'seeded','noisein'}.intersection(x.lower() for x in f.parts), '不接受模型变体')
                files.append(f)
        result = dict(id=key, name=name, terms=str(terms), notice=notice, bank=str(root),
                      variance_unused=unused, configs=configs)
        if verify:
            vocoder = safe_file(self.models, 'vocoder/' + VOCODER + '.onnx')
            check(digest(vocoder) == VOCODER_HASH, 'OpenVPI 声码器版本不符')
            if key == 'qixuan-2.7.0':
                from qixuan import FILES
                check(len(FILES) == 31, '绮萱校验清单不完整')
                for rel, expected in FILES.items():
                    check(digest(safe_file(root, rel)) == expected, f'绮萱 2.7.0 原版文件不符：{rel}')
                identity = digest(Path(__file__).with_name('qixuan.py'))
            else:
                hashes = {f.relative_to(root).as_posix(): digest(f) for f in files}
                identity = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
                check(identity == BEIKE_HASH and not (root/'dsdur/dsdict.yaml').exists(), '贝壳原版模型或词典校验未通过')
            result.update(vocoder=str(vocoder), verified=[identity, VOCODER_HASH])
        return result
