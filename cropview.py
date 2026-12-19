"""Check whether a small visible part of a large scene supports a crowd estimate.
A scene-level conflict can pause confirmation, never turn a count into a certain zero.
"""

import numpy as np


def regions(ev):
    weights = np.array(ev.get("grid", []), float)
    height = ev.get("height", 48)
    width = ev.get("width", 64)
    if not weights.size:
        weights = np.zeros((height, width))
    else:
        weights = weights.reshape(height, width)
        weights /= max(float(weights.sum()), 1e-8)
    for points in [ev.get("anchors", []), ev.get("points", [])]:
        if not points:
            continue
        xy = (np.array(points)[:, :2] * np.array([width, height])).astype(int)
        np.add.at(
            weights,
            (xy[:, 1].clip(0, height - 1), xy[:, 0].clip(0, width - 1)),
            1.0 / len(xy),
        )
    candidates = []
    for x, y in [(0, 0), (0.44, 0), (0, 0.44), (0.44, 0.44), (0.22, 0.22)]:
        r, b = min(1, x + 0.56), min(1, y + 0.56)
        score = weights[
            round(y * height) : round(b * height), round(x * width) : round(r * width)
        ].sum()
        candidates.append((float(score), (x, y, r, b)))
    candidates.sort(reverse=True)
    return [p for _, p in candidates]


def examine(image, scene, ev, limit=3):
    w, h = image.size
    tests = []
    for l, t, r, b in regions(ev)[:limit]:
        crop = image.crop((round(l * w), round(t * h), round(r * w), round(b * h)))
        tests.append(scene.local_support(crop))
    return sum(tests), len(tests)


def reconcile(response, verdict, im=None, scene=None):
    ev = response["estimate"]
    count = ev["total"]
    flags = ev["flags"]
    density = ev.get("branches", {})
    head = ev.get("head")
    body = ev["body"]
    coarse = ev.get("route") not in ("height", "tiles", "body")
    extreme = (
        coarse
        and count >= 30
        and "spread" in flags
        and body < 0.2 * count
        and (
            head is not None
            and (head > count * 1.9 or head < 0.28 * count)
            or head is None
            and body < 0.05 * count
            and len(density) >= 2
            and max(density.values()) > 3.0 * max(1, min(density.values()))
        )
    )
    if (
        head is not None
        and ev.get("native")
        and "spread" in flags
        and ev.get("before", 0) > 30
        and body < 0.2 * ev["before"]
    ):
        extreme = extreme or head > 1.9 * ev["before"] or head < 0.28 * ev["before"]
    ambiguous = (
        verdict in ("conflict", "doubt", "empty") or ev.get("texture") == "unusual"
    )
    ev.update(
        scene=verdict, original=count, withheld=False, localViews=0, localSupport=0
    )
    if verdict == "unavailable":
        flags.append("unchecked")
    if "flat" in flags or ev["route"] == "blank":
        ev["withheld"] = True
    elif (ambiguous or extreme) and scene is not None and im is not None and count > 0:
        try:
            limit = 3 if response["mode"] == "still" else 2
            confirmed, tested = examine(im, scene, ev, limit)
            ev.update(localViews=tested, localSupport=confirmed)
            response["views"] += tested
        except Exception:
            flags.append("unchecked")
    if "weakPatch" in flags:
        ev["withheld"] = True
    if ambiguous or extreme:
        ev["withheld"] = True
        if ev.get("texture") != "unusual":
            flags.insert(0, "divergent" if extreme else "background")
        if ev["localSupport"]:
            flags.insert(0, "local")
    ev["review"] = ev["review"] or ev["withheld"] or verdict == "unavailable"
    return response
