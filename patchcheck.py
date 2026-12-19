"""Anonymous local validation using the scene encoder's existing spatial features."""

import numpy as np


def describe(tokens, candidates):
    h, w, _ = tokens.shape
    parts = []
    for x, y, r, b, _ in candidates:
        # Average over the central area, reducing overlap at the edges of a loose box.
        left, right = np.clip(
            np.array([0.8 * x + 0.2 * r, 0.2 * x + 0.8 * r]) * w, 0, w - 0.001
        ).astype(int)
        top, bottom = np.clip(
            np.array([0.9 * y + 0.1 * b, 0.1 * y + 0.9 * b]) * h, 0, h - 0.001
        ).astype(int)
        feature = tokens[top : bottom + 1, left : right + 1].mean((0, 1))
        parts.append(feature / max(np.linalg.norm(feature), 1e-6))
    return np.asarray(parts)


def confirm(tokens, b, confidence, patch, audit):
    coef, bias = patch
    z = describe(tokens, b) @ coef + bias
    original = confidence >= 0.2
    n = int(original.sum())
    # Appearance is least reliable when one token covers several small objects.
    # Limit adjustments there. Do not add detections for unlocalized responses.
    size = np.clip((b[:, 3] - b[:, 1]) / 0.10, 0.28, 1)
    adjustment = np.where(
        z > 0, 0.15 * np.minimum(z, 2), 0.33 * np.maximum(z, -4) * size
    )
    if n > 9:
        adjustment *= 0.32
    logits = np.log(np.clip(confidence, 1e-8, 1)) - np.log(
        np.clip(1 - confidence, 1e-8, 1)
    )
    result = 1 / (1 + np.exp(-np.clip(logits + adjustment, -30, 30)))
    supported = (original | (result >= 0.2)) & (z > -1.55)
    reject = bool(0 < n <= 8 and not supported.any() and np.max(confidence) < 0.85)
    audit.update(before=n, unsupported=reject)
    # Preserve weak candidates for a human review, never manufacture a certain zero.
    if reject or (n and not (result >= 0.2).any()):
        audit["unsupported"] = True
        return confidence
    # An inconclusive patch is common at distance. Never drop an existing box
    # unless a separate whole-frame estimate also points to substantial overcount.
    coarse = audit.get("globalEstimate")
    if coarse is None or coarse * 2 >= n:
        result[original] = np.maximum(confidence[original], result[original])
    return result
