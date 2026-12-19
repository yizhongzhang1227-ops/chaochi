"""A small fully convolutional density regressor for high-angle distant views."""

import mlx.core as mx
import mlx.nn as nn


def up2(x):
    return mx.repeat(mx.repeat(x, 2, axis=1), 2, axis=2)


class Conv(nn.Module):
    def __init__(self, i, o, stride=1, sz=3):
        super().__init__()
        self.c = nn.Conv2d(i, o, sz, stride=stride, padding=sz // 2, bias=False)
        self.n = nn.BatchNorm(o, momentum=0.03)

    def __call__(self, x):
        return nn.silu(self.n(self.c(x)))


class Block(nn.Module):
    def __init__(self, k):
        super().__init__()
        self.a = Conv(k, k)
        self.b = nn.Conv2d(k, k, 3, padding=1, bias=False)
        self.n = nn.BatchNorm(k, momentum=0.03)

    def __call__(self, x):
        return nn.silu(x + self.n(self.b(self.a(x))))


class Overhead(nn.Module):
    def __init__(self, z=16):
        super().__init__()
        self.stem = nn.Sequential(Conv(3, z, 2), Conv(z, z), Conv(z, z * 2, 2), Block(z * 2))
        self.mid = nn.Sequential(Conv(z * 2, z * 3, 2), Block(z * 3), Block(z * 3))
        self.far = nn.Sequential(
            Conv(z * 3, z * 4, 2), Block(z * 4), Block(z * 4), Conv(z * 4, z * 2, 1, 1)
        )
        self.merge = nn.Sequential(Conv(z * 5, z * 2), Block(z * 2))
        self.read = nn.Sequential(Conv(z * 4, z * 2), Conv(z * 2, 16), nn.Conv2d(16, 1, 1))

    def __call__(self, x):
        a = self.stem(x)
        b = self.mid(a)
        c = self.far(b)
        h = self.merge(mx.concatenate((b, up2(c)), axis=-1))
        y = self.read(mx.concatenate((a, up2(h)), axis=-1))
        return 0.055 * nn.softplus(y - 3)


class AerialCounter:
    """High-angle density estimates. Source coordinates are never rotated in the output."""

    def __init__(self, path):
        self.net = Overhead()
        self.net.load_weights(str(path))
        self.net.eval()
        from PIL import Image

        self.predict(Image.new("RGB", (1920, 1080), (80, 80, 80)))

    def predict(self, im):
        import numpy as np
        from PIL import Image

        w, h = im.size
        portrait = h > w
        if portrait:
            im = im.transpose(Image.Transpose.TRANSPOSE)
        w, h = im.size
        # Keep aspect, including for cameras with a 4:3 output.
        s = min(1920 / max(w, h), 1440 / min(w, h), (1920 * 1080 / (w * h)) ** 0.5)
        width = max(16, round(w * s / 4) * 4)
        height = max(16, round(h * s / 4) * 4)
        if (width, height) != im.size:
            im = im.resize((width, height), Image.Resampling.BICUBIC)
        image = np.asarray(im, np.uint8)
        padded = np.pad(image, ((0, -height % 16), (0, -width % 16), (0, 0)), mode="edge")
        normalized = padded.astype(np.float32) / 255.0 - 0.45
        x = mx.array(normalized)
        out = self.net(mx.stack([x, x[:, ::-1, :]], axis=0) * 4)
        n = np.asarray(out)[:, : height // 4, :, 0]
        result = (n[0] + n[1, :, ::-1])[:, : width // 4] * 0.5
        if not np.isfinite(result).all():
            raise ValueError("invalid high-angle output")
        # Low-energy responses without a supported neighbourhood are a
        # common source of overcounts on road markings and empty pavement.
        h, w = result.shape
        padded = np.pad(result, ((0, -h % 10), (0, -w % 10)))
        mass = padded.reshape((h + 9) // 10, 10, (w + 9) // 10, 10).sum((1, 3))
        reliability = np.clip((mass - 0.08) / 0.08, 0.0, 1.0)
        support = reliability.repeat(10, 0).repeat(10, 1)[:h, :w]
        grid = result * support * 0.972
        return np.ascontiguousarray(grid.T) if portrait else grid
