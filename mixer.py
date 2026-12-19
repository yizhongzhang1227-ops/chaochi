"""Small numeric forests built off-line. No pickles, evaluation labels or image IDs."""

from pathlib import Path

import numpy as np

from gate import summarize


class Mixer:
    def __init__(self, folder, name):
        with np.load(Path(folder) / (name + ".npz"), allow_pickle=False) as src:
            self.starts = src["roots"]
            self.left = src["left"]
            self.right = src["right"]
            self.features = src["features"]
            self.threshold = src["thresholds"]
            self.weights = src["values"]
            self.experts = src["experts"].tolist()
            self.power = float(src["power"])
            self.rule = src["rule"].item()
        self.order = list(dict.fromkeys(k.split(":")[0] for k in self.experts))
        if self.weights.shape[1] != len(self.experts) or not np.isfinite(self.weights).all():
            raise ValueError("Invalid mixer")

    def score(self, row):
        pos = self.starts
        for _ in range(32):
            k = self.features[pos]
            leaf = k < 0
            if np.all(leaf):
                break
            nxt = np.where(row[k] <= self.threshold[pos], self.left[pos], self.right[pos])
            pos = np.where(leaf, pos, nxt)
        else:
            raise ValueError("Invalid predictor depth")
        return self.weights[pos].astype(float).mean(axis=0)

    def predict(self, descriptors):
        row, c = summarize(descriptors, self.order, self.experts)
        if not np.isfinite(row).all() or not np.isfinite(c).all():
            raise ValueError("Invalid inputs")
        z = self.score(row)
        if self.rule == "risk":
            z = -self.power * z
            w = np.exp(z - z.max())
        else:
            w = np.maximum(z, 1.0e-9) ** self.power
        w /= w.sum()
        w[w < 0.018] = 0
        w /= w.sum()
        return c, w


def mix(c, w):
    return float(np.expm1(w @ np.log1p(c)))
