"""Shape-preserving context and independent local review of ambiguous scenes."""

import numpy as np
from PIL import Image

from gate import features_den
from native import NativeZIP


def dims(im, limit, mp=3350000):
    w, h = im.size
    ratio = min(limit / max(w, h), (mp / (w * h)) ** 0.5, max(1.0, 544 / min(w, h)))
    return tuple(max(32, 32 * round(x * ratio / 32)) for x in (w, h))


class Detail:
    def __init__(self, folder):
        self.nets = {k: NativeZIP(folder / f"detail-{k}.safetensors") for k in ("nwpu", "qnrf")}

    def views(self, im):
        shapes = {"nwpu": dims(im, 2368, 3550000), "qnrf": dims(im, 2048, 3150000)}
        pixels = {}
        features = {}
        grids = {}
        for k, model in self.nets.items():
            size = shapes[k]
            if size not in pixels:
                pixels[size] = im if size == im.size else im.resize(size, Image.Resampling.BICUBIC)
            name = "dn" if k == "nwpu" else "dq"
            d, p = model.predict(pixels[size], size)
            features[name] = features_den(d, p)
            grids[name] = d
        return features, grids

    def start(self, folder):
        import mlx.core as mx

        from mixer import Mixer

        mx.set_cache_limit(384 * 1024**2)
        self.selector = Mixer(folder, "detail")
        self.views(Image.new("RGB", (736, 512), (123, 132, 146)))

    def estimate(self, im, d, raw, weights, maps):
        from opt import descriptor

        f, grids = self.views(im)
        d.update(f)
        x, options = descriptor(d, raw, im.size)
        choice = np.maximum(self.selector.score(x), 1.0e-9) ** self.selector.power
        choice = choice / choice.sum()
        choice = 0.45 * choice + 0.55 * np.array([0.15, 0.55, 0.30])
        # Retain a greater share of base evidence at modest resolution.
        gain = np.clip((max(im.size) - 1060) / 800, 0.24, 1.0)
        if min(im.size) / max(im.size) < 0.55:
            gain = max(0.62, gain)
        if raw < 40 and d["det"][3] >= 4:
            gain *= 0.45
        if min(options[1:]) < 0.4 * max(1.0, raw) and max(options[1:]) > 1.6 * max(1.0, raw):
            gain *= 0.5
        choice = choice * gain
        choice[0] += 1.0 - gain
        corrected = float(np.expm1(choice @ np.log1p(options)))
        result = {key: value * choice[0] for key, value in weights.items()}
        result.update(dn=choice[1], dq=choice[2])
        maps.update(grids)
        return corrected, result
