"""CPU inference for verified 44.1 kHz / 512-hop DiffSinger banks.

The editor supplies exact pitch and phone timing. Do not run predictors whose
outputs would be overwritten by those controls. Keep all eight sessions loaded
in the original order for model interface checks and reproducible comparisons.
"""
import json
from pathlib import Path
import numpy as np
import onnxruntime as ort
from resources import safe_file, check

SR, HOP = 44100, 512
FPS = SR / HOP
HEAD_FRAMES = TAIL_FRAMES = 8


def column(values):
    return np.array([values], dtype=np.int64)


def forward(session, **feeds):
    # Voicebanks differ in whether they use language and variance embeddings.
    return session.run(None, {item.name: feeds[item.name] for item in session.get_inputs()})


class Singer:
    def __init__(self, model):
        check(model.get('verified'), '声库未经校验')
        root, cfg = Path(model['bank']), model['configs']
        self.phones, self.languages = {}, {}
        for group, meta in cfg.items():
            for attr, field in ((self.phones,'phonemes'), (self.languages,'languages')):
                attr[group] = json.loads(safe_file(root/group, meta[field]).read_text('utf-8-sig'))
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.log_severity_level = 3

        def load(group, field):
            f = safe_file(root/group, cfg[group][field]) if group is not None else model['vocoder']
            session = ort.InferenceSession(str(f), options, providers=['CPUExecutionProvider'])
            check(session.get_providers() == ['CPUExecutionProvider'], 'A2 仅使用 CPU 执行器')
            return session

        self.dur_ling, self.dur = load('dsdur', 'linguistic'), load('dsdur', 'dur')
        self.pitch_ling, self.pitch = load('dspitch', 'linguistic'), load('dspitch', 'pitch')
        self.var_ling, self.var = load('dsvariance', 'linguistic'), load('dsvariance', 'variance')
        self.acoustic, self.vocoder = load('', 'acoustic'), load(None, None)
        self.use_var = bool({'breathiness', 'voicing'} & {x.name for x in self.acoustic.get_inputs()})
        check(not model['variance_unused'] or not self.use_var, '声库输入与方差配置不符')

    def _phone_frames(self, syllables, ph_seq, word_div, cons_frames):
        frames = []
        for word, count, attack in zip(syllables, word_div, cons_frames, strict=True):
            length = word['frames']
            if count == 1:
                frames.append(length)
            else:
                consonant = max(2, min(int(attack), length - count + 1))
                part, extra = divmod(length - consonant, count - 1)
                frames.append(consonant)
                frames.extend(part + (i < extra) for i in range(count - 1))
        return frames

    def render(self, syllables, *, steps, depth, gender, velocity, pitch_manual, cons_frames, log=None):
        phones = [p for s in syllables for p in s['phones']]
        body = self._phone_frames(syllables, phones, [len(s['phones']) for s in syllables], cons_frames)
        check(len(body) == len(phones) and min(body) >= 1, '音素时长无效')
        phones = ['SP', *phones, 'SP']
        durations = column([HEAD_FRAMES, *body, TAIL_FRAMES])
        frames = int(durations.sum())
        pitch = np.asarray(pitch_manual, np.float32).reshape(1, frames)
        f0 = (440.0 * 2.0 ** ((pitch - 69.0) / 12.0)).astype(np.float32)

        def tokens(group):
            languages = self.languages[group]
            return dict(tokens=column([self.phones[group][p] for p in phones]),
                        languages=column([languages.get(p.partition('/')[0] if '/' in p else '', 0) for p in phones]))

        breath, voicing = np.zeros_like(pitch), np.zeros_like(pitch)
        if self.use_var:
            enc = forward(self.var_ling, **tokens('dsvariance'), ph_dur=durations)[0]
            variance = forward(self.var, encoder_out=enc, ph_dur=durations, pitch=pitch,
                               breathiness=breath, voicing=voicing, retake=np.ones((1, frames, 2), bool),
                               steps=np.array(20, dtype=np.int64))
            breath, voicing = (np.clip(v.astype(np.float32), -96., 0.) for v in variance)
        mel = forward(self.acoustic, **tokens(''), durations=durations, f0=f0,
                      breathiness=breath, voicing=voicing, gender=np.full_like(pitch, gender),
                      velocity=np.asarray(velocity, np.float32).reshape(1, frames),
                      depth=np.array(depth, np.float32), steps=np.array(steps, np.int64))[0].astype(np.float32)
        waveform = self.vocoder.run(None, {'mel': mel, 'f0': f0})[0].reshape(-1).astype(np.float32)
        waveform = waveform[HEAD_FRAMES*HOP:-TAIL_FRAMES*HOP]
        peak = float(np.max(np.abs(waveform)))
        if peak > 1:
            waveform = waveform / peak * .95
        return waveform, f0[:, HEAD_FRAMES:-TAIL_FRAMES]
