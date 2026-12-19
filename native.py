"""Native-aspect, high-resolution density pass for a single image, or an enlarged local view."""

import json

import mlx.core as mx
import numpy as np
from mlx import nn
from PIL import Image


class NativeZIP:
    def __init__(self, path):
        self.p = mx.load(str(path))
        self.layers = json.loads(np.asarray(self.p.pop("layers")).tobytes())
        self.mean = mx.array([0.48145466, 0.4578275, 0.40821073], dtype=mx.float32)
        self.std = mx.array([0.26862954, 0.26130258, 0.27577711], dtype=mx.float32)
        self.up = nn.Upsample(scale_factor=2, mode="linear", align_corners=False)
        uses = {}
        for j, item in enumerate(self.layers, 1):
            if item[0] not in ("Conv", "Add", "Relu", "Resize") or not 0 <= item[1] < j:
                raise ValueError("Unexpected operation")
            uses[item[1]] = j
            if item[0] == "Add":
                uses[item[2]] = j
        self.release = [[] for _ in range(len(self.layers) + 1)]
        for prev, last in uses.items():
            self.release[last].append(prev)
        mx.eval(self.p)

    def __call__(self, x):
        ops = {0: x}
        for j, layer in enumerate(self.layers, 1):
            name, src, *arg = layer
            v = ops[src]
            if name == "Conv":
                padding, stride, group = arg
                v = (
                    mx.conv2d(v, self.p[f"w{j}"], stride=stride, padding=padding, groups=group)
                    + self.p[f"b{j}"]
                )
            elif name == "Relu":
                v = mx.maximum(v, 0)
            elif name == "Add":
                v = v + ops[arg[0]]
            else:
                v = self.up(v)
            ops[j] = v
            for past in self.release[j]:
                del ops[past]
        a = ops[len(self.layers)]

        def score(s):
            return mx.softmax(
                (mx.conv2d(a, self.p[s + "w"]) + self.p[s + "b"]).astype(mx.float32), axis=-1
            )

        mass = mx.sum(score("bins") * self.p["centres"].astype(mx.float32), axis=-1)
        occ = score("prob")[..., 1]
        return mass * occ, occ

    def predict(self, im, size, flip=False):
        if im.size != size:
            im = im.resize(size, Image.Resampling.BICUBIC)
        pix = mx.array(np.asarray(im, np.uint8))
        t = ((pix.astype(mx.float32) * (1.0 / 255) - self.mean) / self.std).astype(mx.float16)
        if flip:
            t = t[:, ::-1, :]
        d, p = self(t[None])
        mx.eval(d, p)
        if flip:
            d = d[:, :, ::-1]
            p = p[:, :, ::-1]
        result = np.asarray(d[0]), np.asarray(p[0])
        if not all(np.isfinite(x).all() for x in result):
            raise ValueError("Unusable density")
        return result


def shape_for(im, minimum=640, maximum=2048):
    w, h = im.size
    scale = min(max(1.0, minimum / min(w, h)), maximum / max(w, h))
    return tuple(max(32, round(k * scale / 32) * 32) for k in (w, h))
