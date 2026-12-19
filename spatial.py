"""Count mass is never converted into fictitious tracks or detection markers."""

from functools import lru_cache

import numpy as np

H, W = 48, 64


@lru_cache(maxsize=24)
def transfer(src, dst):
    """Map whole unit cells to target cell overlaps, with column sums of one."""
    x = np.linspace(0, src, dst + 1)
    q = np.arange(src)[None, :]
    return np.maximum(0, np.minimum(x[1:, None], q + 1) - np.maximum(x[:-1, None], q))


def remap(d, h=H, w=W):
    d = d.reshape(d.shape[-2:]).astype(np.float64)
    return transfer(d.shape[0], h) @ d @ transfer(d.shape[1], w).T


def project(raw, maps, weights, anchors, points):
    """Keep discrete evidence at its true coordinates. Only density mass is resampled."""
    density = np.zeros((H, W), dtype=np.float64)
    for k, d in maps.items():
        if weights.get(k, 0) <= 0:
            continue
        mass = remap(d)
        if mass.sum() > 1e-6:
            density += mass * (weights[k] / mass.sum())
    anchors = np.asarray(anchors, dtype=float).reshape(-1, 2)
    points = np.asarray(points, dtype=float).reshape(-1, 2)
    db = weights.get("det", 0.0) if len(anchors) else 0.0
    dp = weights.get("p5", 0.0) if len(points) else 0.0
    dg = float(density.sum())
    norm = dg + db + dp
    if raw > 0.5 and norm < 1.0e-7:
        raise ValueError("Count without spatial evidence")
    norm = max(norm, 1e-7)
    grid = []
    if dg > 1.0e-9:
        grid = np.rint(density.ravel() * (65535 / density.max())).astype(np.uint16).tolist()
    return dict(
        raw=round(float(raw), 6),
        total=int(np.floor(raw + 0.5)),
        width=W,
        height=H,
        grid=grid,
        fractions=[round(float(x / norm), 8) for x in (db, dp, dg)],
        anchors=anchors.clip(0, 1).round(5).tolist(),
        points=points.clip(0, 1).round(5).tolist(),
    )
