"""Learning-free feature extraction and compact, local view selection.
No filenames, source dimensions, image IDs, EXIF, or ground truth enter inference.
"""

import numpy as np


def features_det(raw, threshold=0.35):
    a = np.asarray(raw, dtype=np.float64).reshape(-1, 5)
    b = a[a[:, 4] >= threshold]
    h = b[:, 3] - b[:, 1]
    w = b[:, 2] - b[:, 0]
    c = [float((a[:, 4] >= t).sum()) for t in (0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8)]
    if not len(b):
        return c + [0.0] * 10
    return c + [
        float(v)
        for v in (
            np.median(h),
            np.quantile(h, 0.8),
            np.mean(h),
            np.std(h),
            np.median(w),
            np.mean(b[:, 4]),
            np.sum(h * w),
            np.mean(h < 0.05),
            np.mean(h > 0.20),
            np.mean((b[:, 3] > 0.985) | (b[:, 1] < 0.015)),
        )
    ]


def features_den(den, prob):
    d = den.ravel().astype(np.float32)
    p = prob.ravel().astype(np.float32)
    return [
        float(v)
        for v in [
            d.sum(),
            p.sum(),
            d.max(),
            p.max(),
            (d * p).sum(),
            (d * d).sum(),
            (d > 0.05).sum(),
            (d > 0.5).sum(),
            (d > 1.25).sum(),
            (d > 2.5).sum(),
            d[d < 0.1].sum(),
            d[d > 1.5].sum(),
            p[p > 0.5].sum(),
            np.sqrt(d).sum(),
            d[p < 0.25].sum(),
            np.std(den.reshape(den.shape[-2:]).sum(axis=1)),
        ]
    ]


def features_point(p, part):
    conf = p[:, 2]
    return [float((conf >= k).sum()) for k in (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)] + [
        float(part),
        0.0,
        float(conf.sum()),
    ]


def component(key, model):
    k, p = key.rsplit(":", 1)
    return model[k][int(p)]


def summarize(features, order, experts):
    # Anonymous geometric evidence and consistency of estimates across scales.
    v = features["det"]
    a = np.array([component(k, features) for k in experts], dtype=np.float64)
    mid = np.median(a) + 1
    f = [v[3], v[3] / mid, (v[7] + 0.5) / (v[3] + 0.5), (v[0] + 0.5) / (v[3] + 0.5), *v[10:], mid]
    ksam = []
    for k in order:
        if k == "det":
            continue
        r = features[k]
        if k[0] == "p":
            n = r[4]
            f.extend(
                [n, (r[0] + 0.5) / (n + 0.5), (r[7] + 0.5) / (n + 0.5), r[9], r[11] / (n + 0.1)]
            )
        else:
            n = r[0]
            f.extend(
                [
                    n,
                    r[2],
                    r[3],
                    r[4] / (n + 0.05),
                    r[5] / (n + 0.05),
                    r[7] / (r[6] + 0.1),
                    r[10] / (n + 0.05),
                    r[11] / (n + 0.05),
                    r[13] / (n + 0.05),
                    r[14] / (n + 0.05),
                ]
            )
        ksam.append(n)
    f.extend((a + 1.0) / mid)
    f.extend((a + 1.0) / (v[3] + 1.0))
    for j in range(len(ksam)):
        for i in range(j):
            f.append((ksam[j] + 1) / (ksam[i] + 1))
    return np.array(f, dtype=np.float32), a


def estimate(weights, candidates, kind="arithmetic"):
    if kind == "arithmetic":
        return (weights * candidates).sum(axis=-1)
    if kind == "geo":
        return np.expm1((weights * np.log1p(candidates)).sum(axis=-1))
    if kind == "median":
        idx = np.argsort(candidates, axis=-1)
        s = np.take_along_axis(weights, idx, axis=-1).cumsum(-1)
        return np.take_along_axis(
            np.take_along_axis(candidates, idx, axis=-1),
            np.argmax(s >= 0.5, axis=-1)[..., None],
            axis=-1,
        )[..., 0]
    raise ValueError(kind)
