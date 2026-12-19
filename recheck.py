"""Per-box score calibration using repeated detections. Boxes come from two detectors and twelve views of the same frame."""

import numpy as np


def boxes(items):
    return np.asarray(items, dtype=np.float64).reshape(-1, 5)


def area(a):
    return np.maximum(0, a[:, 2] - a[:, 0]) * np.maximum(0, a[:, 3] - a[:, 1])


def overlaps(a, b):
    sz = np.clip(
        np.minimum(a[:, None, 2:4], b[None, :, 2:4])
        - np.maximum(a[:, None, :2], b[None, :, :2]),
        0,
        1,
    )
    inter = sz[:, :, 0] * sz[:, :, 1]
    aa = area(a)[:, None]
    bb = area(b)[None, :]
    return inter / np.maximum(1e-10, aa + bb - inter), inter / np.maximum(
        1e-10, np.minimum(aa, bb)
    )


def adapt(views, keys, merge=0.46, contain=0.8, floor=0.17):
    allboxes = []
    which = []
    for j, key in enumerate(keys):
        b = views[key]
        ok = (
            (b[:, 4] >= floor)
            & (b[:, 3] - b[:, 1] > 0.003)
            & (b[:, 2] - b[:, 0] > 0.001)
        )
        if key == "z4":
            ok &= (b[:, 3] - b[:, 1]) < 0.48
        v = b[ok]
        allboxes.append(v)
        which += [j] * len(v)
    if not which:
        return np.empty((0, 5)), np.empty((0, 0))
    raw = np.vstack(allboxes)
    which = np.array(which)
    score = raw[:, 4]
    # Confidence-weighted overlap across independent views.
    order = np.argsort(-score, kind="stable")
    raw = raw[order]
    which = which[order]
    rows = []
    features = []
    # Avoid a full n x n matrix for very crowded frames.
    remain = np.arange(len(raw))
    while len(remain):
        a = remain[0]
        iou, ios = overlaps(raw[a : a + 1], raw[remain])
        iou = iou[0]
        ios = ios[0]
        same = (iou >= merge) | ((ios >= contain) & (iou > 0.22))
        ids = remain[same]
        remain = remain[~same]
        conf = np.zeros(len(keys))
        sim = np.zeros(len(keys))
        kept = []
        for idx, io in zip(ids, iou[same]):
            v = which[idx]
            if conf[v] > 0:
                continue
            conf[v] = raw[idx, 4]
            sim[v] = io
            kept.append(idx)
        q = raw[kept]
        weights = q[:, 4] ** 2
        xy = (q[:, :4] * weights[:, None]).sum(axis=0) / weights.sum()
        left, top, right, bot = xy
        h = bot - top
        w = right - left
        high = conf.max()
        avg = conf.mean()
        cons = (conf > 0).mean()
        m = np.sort(conf)[::-1]
        values = [
            high,
            avg,
            cons,
            m[1] if len(m) > 1 else 0.0,
            np.mean(sim),
            np.mean(conf * sim),
            high**2,
            np.mean(conf**2),
        ]
        values += list(conf)
        values += list(sim * conf)
        # Size, shape and edge cropping, expressed in image fractions.
        logh = np.log(max(0.001, h))
        logw = np.log(max(0.001, w))
        edge = min(left, top, 1 - right, 1 - bot)
        values += [
            logh,
            logw,
            np.clip(logw - logh, -3, 1),
            abs(logw - logh + 1.25),
            min(0.15, h),
            min(0.06, h),
            min(0.03, w),
            h,
            w,
            float(edge < 0.01),
            float(edge < 0.001),
            float(bot >= 0.99),
            float(top <= 0.01),
            min(edge, 0.1),
            np.sqrt(w * h),
        ]
        rows.append([*xy, high])
        features.append(values)
    return boxes(rows), np.asarray(features)


def sigmoid(z):
    return 1 / (1 + np.exp(-np.clip(z, -40, 40)))


def prob(x, w):
    return sigmoid(x @ w[1:] + w[0]) if len(x) else np.zeros(0)


def extended(
    im, base, infer, weights, scan, pool=None, tokens=None, patch=None, audit=None
):
    """Re-examine a sparse view at two scales. Keep a single box per consensus group."""
    w, h = im.size
    poses = {"crowd": boxes(base)}
    job = pool.submit(scan, im, "far") if pool else None
    try:
        partial = []
        for j in range(2):
            for i in range(2):
                l, t, r, b = [
                    round(a * x)
                    for a, x in [
                        (w, max(0, (i - 0.21) / 2)),
                        (h, max(0, (j - 0.24) / 2)),
                        (w, min(1, (i + 1.21) / 2)),
                        (h, min(1, (j + 1.24) / 2)),
                    ]
                ]
                candidates = boxes(infer(im.crop((l, t, r, b)))["boxes"])
                ok = (candidates[:, 2] - candidates[:, 0] > 0.001) & (
                    candidates[:, 3] - candidates[:, 1] > 0.001
                )
                if l > 0:
                    ok &= candidates[:, 0] > 0.009
                if t > 0:
                    ok &= candidates[:, 1] > 0.009
                if r < w:
                    ok &= candidates[:, 2] < 0.991
                if b < h:
                    ok &= candidates[:, 3] < 0.991
                candidates = candidates[ok]
                candidates[:, [0, 2]] = (l + candidates[:, [0, 2]] * (r - l)) / w
                candidates[:, [1, 3]] = (t + candidates[:, [1, 3]] * (b - t)) / h
                partial.append(candidates.round(5))
        cut = np.concatenate(partial)
        order = np.argsort(-cut[:, 4], kind="stable")
        kept = []
        while order.size:
            m = order[0]
            kept.append(m)
            others = order[1:]
            iou, coverage = overlaps(cut[m : m + 1], cut[others])
            order = others[(iou[0] < 0.48) & (coverage[0] < 0.76)]
        poses["z4"] = cut[np.array(kept, int)]
    finally:
        other = job.result() if job else scan(im, "far")
    poses["far"] = boxes(other["boxes"])
    b, x = adapt(poses, ["crowd", "z4", "far"], floor=0.12)
    confidence = prob(x, weights)
    if len(b) and tokens is not None and patch is not None and audit is not None:
        from patchcheck import confirm

        confidence = confirm(tokens, b, confidence, patch, audit)
    b[:, 4] = confidence
    return b[confidence >= 0.2]
