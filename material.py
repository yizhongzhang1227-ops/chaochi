"""A narrow, local image-type warning. No text or image ever leaves the machine."""

import mlx.core as mx
import numpy as np
from mlx import nn
from PIL import Image


class Material:
    def __init__(self, path):
        self.p = mx.load(str(path))
        mx.eval(self.p)

    def ln(self, x, k):
        return mx.fast.layer_norm(x, self.p[k + ".weight"], self.p[k + ".bias"], 1e-5)

    def linear(self, x, k):
        return mx.addmm(self.p[k + ".bias"], x, self.p[k + ".weight"].T)

    def __call__(self, im):
        img = im.resize((224, 224), Image.Resampling.BICUBIC)
        x = (
            np.asarray(img, np.float32) / 255.0 - np.array([0.48145466, 0.4578275, 0.40821073], "f")
        ) / np.array([0.26862954, 0.26130258, 0.27577711], "f")
        y = mx.conv2d(mx.array(x[None], dtype=mx.float16), self.p["conv"], stride=16).reshape(
            196, 256
        )
        y = self.ln(
            mx.concatenate([self.p["class"].reshape(1, 256), y], 0) + self.p["pos"], "pre_layrnorm"
        )
        for j in range(10):
            k = str(j) + "."
            a = self.linear(self.ln(y, k + "layer_norm1"), k + "qkv").reshape(197, 3, 4, 64)
            q, keys, v = [a[:, i].transpose(1, 0, 2)[None] for i in range(3)]
            att = (
                mx.fast.scaled_dot_product_attention(q, keys, v, scale=0.125)[0]
                .transpose(1, 0, 2)
                .reshape(197, 256)
            )
            y = y + self.linear(att, k + "self_attn.out_proj")
            z = nn.gelu(self.linear(self.ln(y, k + "layer_norm2"), k + "mlp.fc1"))
            y = y + self.linear(z, k + "mlp.fc2")
        result = (self.p["output"] @ self.ln(y[0], "post_layernorm")).astype(mx.float32)
        scores = self.p["targets"].astype(mx.float32) @ (
            result / mx.maximum(mx.linalg.norm(result), 1e-8)
        )
        return np.asarray(scores)
