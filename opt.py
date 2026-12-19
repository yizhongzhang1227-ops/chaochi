"""Rank evidence for scenes where the original view carries more detail than the standard views."""

import numpy as np


def descriptor(features, raw, size):
    d = features
    w, h = size
    # Pixel budget and aspect control selector reliability. Never identify a file or camera.
    values = np.array([raw, d["dn"][0], d["dq"][0]], float)
    m = np.median(values) + 1
    scale = min(2.5, np.sqrt(h * w / 786432))
    data = [w / h, scale, abs(np.log((w / h) * 0.75)), np.log1p(raw)]
    det = d["det"]
    data += [det[3], det[10], det[15], det[17], det[3] / m]
    ref = [det[3], d["p5"][4], d["a"][0], d["b"][0], d["g"][0], d["l"][0], d["q"][0]]
    data.extend([(v + 1) / m for v in ref])
    data.extend([(v + 1) / m for v in values])
    for k in ["dn", "dq"]:
        z = d[k]
        n = z[0]
        data.extend(
            [
                np.log1p(n),
                z[2],
                z[4] / (n + 0.1),
                z[5] / (n + 0.1),
                z[7] / (z[6] + 0.1),
                z[10] / (n + 0.1),
                z[11] / (n + 0.1),
                z[13] / (n + 0.1),
                z[14] / (n + 0.1),
                z[15] / (n + 0.1),
            ]
        )
        for other in ref[1:]:
            data.append((n + 1) / (other + 1))
    return np.array(data, dtype=np.float32), values


def trigger(features, raw, size):
    w, h = size
    # The long-edge check is a detail budget, not a site-specific preset.
    larger = max(size) > 1160 or w / h < 1.0 or w / h > 1.88
    evidence = max([features[k][0] for k in ["g", "b", "l"]])
    return bool(
        larger and (max(raw, evidence) >= 24 or (features["q"][0] > 75 and features["det"][3] < 20))
    )
