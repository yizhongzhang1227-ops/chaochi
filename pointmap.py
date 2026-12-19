"""Point-query inference for anonymous aggregate counts. See the upstream notices.
Converted PET graph by C. Liu et al., using Awiros' finetuned checkpoint.
Fixed window layout, shared parameters, BN folded, no per-pixel dense embedding allocation.
"""

import mlx.core as mx
import numpy as np
from mlx import nn
from PIL import Image


def position(h, w, stride):
    def make(n):
        phase = (np.arange(stride // 2, n, stride, dtype=np.float32) + 1) / (n + 1e-6) * (2 * np.pi)
        values = phase[:, None] / (10000 ** (np.arange(64, dtype=np.float32) / 64))
        return np.stack([np.sin(values), np.cos(values)], axis=2).reshape(-1, 128)

    a = np.broadcast_to(make(h)[:, None, :], (h // stride, w // stride, 128))
    b = np.broadcast_to(make(w)[None, :, :], (h // stride, w // stride, 128))
    return mx.array(np.concatenate([a, b], axis=2)[None], dtype=mx.float16)


def blocks(a, ph, pw):
    _, h, w, c = a.shape
    return a.reshape(h // ph, ph, w // pw, pw, c).transpose(0, 2, 1, 3, 4).reshape(-1, ph * pw, c)


def grid(a, h, w, ph, pw):
    c = a.shape[-1]
    return a.reshape(h // ph, w // pw, ph, pw, c).transpose(0, 2, 1, 3, 4).reshape(1, h, w, c)


def up(x):
    return mx.repeat(mx.repeat(x, 2, axis=1), 2, axis=2)


class PointModel:
    def __init__(self, path):
        self.params = mx.load(str(path))
        self.cache = {}
        self.pool = nn.MaxPool2d(2, 2)
        self.avg = nn.AvgPool2d((8, 16), (8, 16))
        mx.eval(self.params)

    def geometry(self, h, w):
        if (h, w) in self.cache:
            return self.cache[h, w]
        constant = {"context": position(h // 8, w // 8, 1)}
        for s, ph, pw in [(4, 4, 8), (8, 8, 16)]:
            uv = np.meshgrid(np.arange(s // 2, h, s), np.arange(s // 2, w, s), indexing="ij")
            coord = mx.array(np.stack(uv, axis=-1)[None], dtype=mx.float32)
            constant["xy" + str(s)] = blocks(coord, ph, pw)
            constant["query" + str(s)] = blocks(position(h, w, s), ph, pw)
        mx.eval(constant)
        if len(self.cache) >= 3:
            self.cache.pop(next(iter(self.cache)))
        self.cache[h, w] = constant
        return constant

    def conv(self, x, k):
        w = self.params[k + ".weight"]
        return mx.conv2d(x, w, padding=w.shape[1] // 2) + self.params[k + ".bias"]

    def fc(self, x, k):
        return mx.addmm(self.params[k + ".bias"], x, self.params[k + ".weight"].T)

    def norm(self, x, k):
        return mx.fast.layer_norm(x, self.params[k + ".weight"], self.params[k + ".bias"], 1e-5)

    def attention(self, query, key, value, name):
        w = self.params[name + ".in_proj_weight"]
        b = self.params[name + ".in_proj_bias"]

        def linear(x, k):
            v = mx.addmm(b[k : k + 256], x, w[k : k + 256].T)
            return v.reshape(*v.shape[:2], 8, 32).transpose(0, 2, 1, 3)

        q = linear(query, 0)
        k = linear(key, 256)
        v = linear(value, 512)
        z = mx.fast.scaled_dot_product_attention(q, k, v, scale=32 ** (-0.5))
        return self.fc(z.transpose(0, 2, 1, 3).reshape(query.shape), name + ".out_proj")

    def ffn(self, x, k):
        return self.fc(mx.maximum(self.fc(x, k + ".linear1"), 0), k + ".linear2")

    def backbone(self, x):
        pieces = []
        for i, indices in enumerate([[0, 3], [7, 10], [1, 4, 7], [1, 4, 7], [1, 4, 7]]):
            if i:
                x = self.pool(x)
            for j in indices:
                x = mx.maximum(self.conv(x, "backbone.0.body" + str(max(1, i)) + "." + str(j)), 0)
            if i >= 2:
                pieces.append(x)
        low, mid, top = pieces
        prefix = "backbone.0.fpn.P"
        h5 = self.conv(top, prefix + "5_1")
        h4 = up(h5) + self.conv(mid, prefix + "4_1")
        h3 = up(h4) + self.conv(low, prefix + "3_1")
        a = self.conv(self.conv(h3, prefix + "3_2"), "input_proj.0")
        b = self.conv(self.conv(h4, prefix + "4_2"), "input_proj.1")
        return a, b

    def __call__(self, x, geom):
        h, w = x.shape[1:3]
        fine, coarse = self.backbone(x)
        ctx = coarse
        position = geom["context"]
        for j, (ph, pw) in enumerate([(16, 32), (16, 32), (8, 16), (8, 16)]):
            k = "context_encoder.encoder.layers." + str(j)
            y = blocks(ctx, ph, pw)
            q = y + blocks(position, ph, pw)
            y = self.norm(y + self.attention(q, q, y, k + ".self_attn"), k + ".norm1")
            y = self.norm(y + self.ffn(y, k), k + ".norm2")
            ctx = grid(y, h // 8, w // 8, ph, pw)
        split = mx.sigmoid(self.conv(self.avg(ctx), "quadtree_splitter.1"))
        outputs = []
        for stride, branch, feat, ph, pw, r in [
            (8, "sparse", coarse, 8, 16, 1),
            (4, "dense", fine, 4, 8, 2),
        ]:
            dec = "quadtree_sparse.transformer.decoder."
            mem = blocks(ctx, ph // r, pw // r)
            pos = blocks(position, ph // r, pw // r)
            query = geom["query" + str(stride)]
            z = blocks(feat, ph, pw)
            for j in range(2):
                k = dec + "layers." + str(j)
                q = z + query
                z = self.norm(z + self.attention(q, q, z, k + ".self_attn"), k + ".norm1")
                z = self.norm(
                    z + self.attention(z + query, mem + pos, mem, k + ".multihead_attn"),
                    k + ".norm2",
                )
                z = self.norm(z + self.ffn(z, k), k + ".norm3")
            n = self.norm(z, dec + "norm")
            prefix = "quadtree_" + branch + "."
            score = mx.softmax(self.fc(n, prefix + "class_embed").astype(mx.float32), axis=-1)[
                ..., 1:
            ]
            z = n
            for j in range(3):
                z = self.fc(z, prefix + "coord_embed.layers." + str(j))
                if j < 2:
                    z = mx.maximum(z, 0)
            xy = geom["xy" + str(stride)] + (mx.sigmoid(z.astype(mx.float32)) - 0.5) * 512
            outputs.append(mx.concatenate([xy, score], -1))
        return split, *outputs

    def predict(self, im, size=(512, 768)):
        h, w = size
        im = im.resize((w, h), Image.Resampling.BILINEAR)
        a = np.asarray(im, dtype=np.float32) * (1.0 / 255)
        a = (a - np.array([0.485, 0.456, 0.406], np.float32)) / np.array(
            [0.229, 0.224, 0.225], np.float32
        )
        x = mx.array(a[None], dtype=mx.float16)
        split, sp, ds = self(x, self.geometry(h, w))
        mx.eval(split, sp, ds)
        flag = np.array(split[0, :, :, 0].astype(mx.float32)) > 0.5
        dense = flag.repeat(4, 0).repeat(4, 1).ravel()
        p = np.concatenate(
            [np.asarray(sp)[~flag.ravel()].reshape(-1, 3), np.asarray(ds)[dense].reshape(-1, 3)]
        )
        p = p[p[:, 2] > 0.02][:, [1, 0, 2]]
        p[:, 0] = (p[:, 0] / w).clip(0, 1)
        p[:, 1] = (p[:, 1] / h).clip(0, 1)
        return p, float(flag.mean())
