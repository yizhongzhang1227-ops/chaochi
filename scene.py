"""On-device checks of the full frame and optional regions. No persistent history or transmitted features."""

import mlx.core as mx
import numpy as np
from mlx import nn
from PIL import Image

MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


class SceneEncoder:
    def __init__(self, path):
        self.p = mx.load(str(path))
        mx.eval(self.p)

    def norm(self, x, k):
        return mx.fast.layer_norm(x, self.p[k + ".weight"], self.p[k + ".bias"], 1e-6)

    def linear(self, x, k):
        return mx.addmm(self.p[k + ".bias"], x, self.p[k + ".weight"].T)

    def __call__(self, x):
        y = mx.conv2d(x, self.p["conv.weight"], stride=14) + self.p["conv.bias"]
        b, h, w, c = y.shape
        y = (
            mx.concatenate(
                [mx.broadcast_to(self.p["class"], (b, 1, c)), y.reshape(b, h * w, c)],
                axis=1,
            )
            + self.p[f"positions-{h}x{w}"]
        )
        for j in range(12):
            tag = str(j) + "."
            qkv = self.linear(self.norm(y, tag + "n1"), tag + "qkv").reshape(
                b, h * w + 1, 3, 6, 64
            )
            q, k, v = [qkv[:, :, i, :, :].transpose(0, 2, 1, 3) for i in range(3)]
            attn = (
                mx.fast.scaled_dot_product_attention(q, k, v, scale=0.125)
                .transpose(0, 2, 1, 3)
                .reshape(y.shape)
            )
            y = y + self.p[tag + "gain1"] * self.linear(attn, tag + "proj")
            z = nn.gelu(self.linear(self.norm(y, tag + "n2"), tag + "expand"))
            y = y + self.p[tag + "gain2"] * self.linear(z, tag + "reduce")
        return self.norm(y, "final").astype(mx.float32)

    def tensor(self, im, shape=(24, 32)):
        h, w = shape
        small = im.resize((14 * w, 14 * h), Image.Resampling.BICUBIC)
        return (np.asarray(small, dtype=np.float32) / 255.0 - MEAN) / STD

    def extract(self, im, shape=(24, 32)):
        x = mx.array(self.tensor(im, shape)[None], dtype=mx.float16)
        return np.asarray(self(x))[0]

    def summarize(self, im, shape=(24, 32)):
        a = self.extract(im, shape)
        patches = a[1:]
        return np.stack([a[0], patches.mean(0), patches.std(0), patches.max(0)])


class PresenceCheck:
    """Second opinion about occupancy, never a person identifier."""

    def __init__(self, folder):
        with np.load(folder / "presence.npz", allow_pickle=False) as z:
            self.shape = tuple(int(v) for v in z["shape"])
            self.channels = z["channels"].tolist()
            self.cut = float(z["cut"])
            self.caution = float(z["caution"])
            self.coef = z["coef"].astype("f8")
            self.origin = float(z["b"])
        with np.load(folder / "angle.npz", allow_pickle=False) as z:
            self.pose_coef = z["coef"].astype("f8")
            self.pose_origin = float(z["b"])
            self.pose_channels = z["channels"].tolist()
            self.pose_cut = float(z["cut"])
        self.encoder = SceneEncoder(folder / "scene.safetensors")
        self.check(Image.new("RGB", (512, 336), (88, 88, 88)))

    def check(self, im, packet=None):
        a = self.encoder.extract(im, self.shape)
        patches = a[1:]
        x = np.stack([a[0], patches.mean(0), patches.std(0), patches.max(0)]).astype(
            "f8"
        )
        if packet is not None:
            packet["tokens"] = patches.reshape((*self.shape, -1))
        # Both linear classifiers consume the same normalized global descriptors.
        norm = np.linalg.norm(x, axis=-1, keepdims=True)
        f = x / np.maximum(1.0e-8, norm)
        margin = float(f[self.channels].ravel() @ self.coef) + self.origin
        angle = float(f[self.pose_channels].ravel() @ self.pose_coef) + self.pose_origin
        if not np.isfinite([margin, angle]).all():
            raise ValueError("Invalid scene output")
        verdict = (
            "empty"
            if margin > self.cut
            else "doubt"
            if margin > 1.25
            else "conflict"
            if margin >= self.caution
            else "present"
        )
        return verdict, angle > self.pose_cut, angle > -1.5

    def local_support(self, im):
        a = self.encoder.summarize(im, self.shape)[self.channels].astype("f8")
        f = (a / np.maximum(1.0e-8, np.linalg.norm(a, axis=-1, keepdims=True))).ravel()
        return bool(float(f @ self.coef) + self.origin < -2.0)
