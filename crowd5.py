"""Local anonymous counting for photographs, paused frames and video.
There are two independent outputs. Density measures occupancy. Only directly
detected bodies are eligible for temporary line crossing tracks.
"""

import os
import platform
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from cropview import reconcile
from gate import features_det, features_point, summarize
from lenses import DEFS, Lens, combine
from mixer import Mixer, mix
from opt import trigger
from recheck import extended
from spatial import project


def body_locations(boxes):
    b = np.asarray(boxes, float).reshape(-1, 5)
    b = b[b[:, 4] >= 0.35]
    return np.column_stack(((b[:, 0] + b[:, 2]) * 0.5, 0.88 * b[:, 1] + 0.12 * b[:, 3]))


def view_stamp(im):
    # 96 grayscale cells for the in-memory, same-view check only.
    return (
        np.asarray(im.resize((12, 8), Image.Resampling.BOX).convert("L"), np.uint8)
        .ravel()
        .tolist()
    )


def appearance(im):
    u = np.asarray(im.resize((128, 96), Image.Resampling.BOX).convert("L"), np.float32)
    contrast = float(np.percentile(u, 97) - np.percentile(u, 3))
    edge = float(
        np.mean(np.abs(np.diff(u, axis=1))) + np.mean(np.abs(np.diff(u, axis=0)))
    )
    return contrast, edge


def reason_codes(d, est, flat, empty):
    out = []
    if flat:
        out.append("flat")
    elif empty:
        out.append("negative")
    else:
        preds = [d[k][0] for k in ("a", "b", "g", "l", "q") if k in d]
        if "p5" in d:
            preds.append(d["p5"][4])
        low, high = np.percentile(preds, [15, 85])
        if high - low > max(3, (est + 1) * 0.32) or abs(est - np.median(preds)) > max(
            2, (est + 1) * 0.32
        ):
            out.append("spread")
        if 0 < d["det"][10] < 0.075:
            out.append("tiny")
        if est >= 18 and d["det"][3] < 0.34 * est:
            out.append("occluded")
        if est > 1200:
            out.append("extreme")
    return out


class Fusion:
    """Called only on the dedicated inference thread, including MLX setup."""

    def __init__(self, path, use_core):
        self.path = path
        self.lenses = {}
        self.method = {}
        self.blank = {}
        self.points = None
        self.tile_weights = None
        self.patch = None
        self.aerial = None
        for k in ("motion", "still"):
            try:
                if k == "still" and (
                    os.environ.get("TIDE_CPU") == "1"
                    or platform.machine() != "arm64"
                    or platform.system() != "Darwin"
                ):
                    continue
                m = Mixer(path, k)
                self.blank[k] = Mixer(path, k + "-empty")
                for key in m.order:
                    if key in DEFS and key not in self.lenses:
                        self.lenses[key] = Lens(path, key, use_core)
                if k == "still":
                    from pointmap import PointModel

                    self.points = PointModel(path / "points.safetensors")
                    self.tile_weights = np.load(path / "sparse.npy", allow_pickle=False)
                    self.points.predict(Image.new("RGB", (520, 360), (96, 96, 96)))
                self.method[k] = m
            except Exception as ex:
                print("Extra model unavailable:", k, type(ex).__name__, flush=True)
        if "motion" not in self.method:
            raise RuntimeError("Unable to load offline density model")
        self.parallel = (
            ThreadPoolExecutor(max_workers=2, thread_name_prefix="local-lens")
            if use_core and os.environ.get("TIDE_SERIAL") != "1"
            else None
        )
        if self.points is not None and (path / "patch.npz").exists():
            with np.load(path / "patch.npz", allow_pickle=False) as z:
                self.patch = z["coef"], float(z["b"])
        self.prepare_height()
        self.scene = None
        if self.points is not None:
            try:
                from scene import PresenceCheck

                self.scene = PresenceCheck(path)
            except Exception as ex:
                print(
                    "Independent scene check unavailable:",
                    type(ex).__name__,
                    flush=True,
                )

        self.detail = None
        self.material = None
        if self.scene is not None:
            try:
                from material import Material

                media = Material(path / "material.safetensors")
                media(Image.new("RGB", (256, 256), (83, 81, 86)))
                self.material = media
            except Exception as ex:
                print("Image type check unavailable:", type(ex).__name__, flush=True)
            try:
                from detail import Detail

                check = Detail(path)
                check.start(path)
                self.detail = check
            except Exception as ex:
                print("Native view unavailable:", type(ex).__name__, flush=True)

    def close(self):
        if self.parallel:
            self.parallel.shutdown(wait=True, cancel_futures=True)

    def prepare_height(self):
        if self.points is None or not (self.path / "overhead.safetensors").is_file():
            return
        try:
            from sky_model import AerialCounter

            self.aerial = AerialCounter(self.path / "overhead.safetensors")
        except Exception as ex:
            print("Overhead mode unavailable:", type(ex).__name__, flush=True)

    def run_height(self, image, infer):
        if self.aerial is None:
            raise RuntimeError("Overhead mode is not available")
        # Body boxes remain camera-local and are the only tracking input.
        worker = self.parallel.submit(infer, image) if self.parallel else None
        try:
            contrast, edge = appearance(image)
            flat = contrast < 3 and edge < 1.6
            density = self.aerial.predict(image)
        finally:
            body = worker.result() if worker else infer(image)
        unfiltered = float(density.sum())
        if flat:
            body["boxes"] = []
        boxes = body_locations(body["boxes"])
        raw = 0.0 if flat else unfiltered
        ev = project(
            raw,
            {"overhead": density},
            {"overhead": 1.0} if not flat else {},
            boxes,
            np.empty((0, 2)),
        )
        flags = ["flat"] if flat else ["perspective"]
        if raw > max(15, len(boxes) * 3):
            flags.append("occluded")
        ev.update(
            signature=view_stamp(image),
            route="blank" if flat else "height",
            flags=flags,
            body=len(boxes),
            base=len(boxes),
            head=None,
            pointCount=None,
            branches={"overhead": round(unfiltered, 1)},
            review=True,
            before=round(raw, 1),
        )
        body.update(
            estimate=ev,
            mode="height",
            tiny=True,
            views=3,
            engine=body["engine"] + " + MLX",
        )
        return body

    def run(self, image, mode, infer, scan):
        # Select a top-down pass only for strong high-angle evidence in automatic
        # video mode. A manually chosen technique retains the operator's choice.
        packet = {}
        verdict, overhead, possible = "unavailable", False, False
        if self.scene is not None:
            try:
                verdict, overhead, possible = self.scene.check(image, packet)
            except Exception:
                verdict, overhead, possible = "unavailable", False, False
        auto = (
            mode == "motion"
            and overhead
            and verdict not in ("empty", "doubt")
            and self.aerial is not None
        )
        response = self.count(
            image, "height" if auto else mode, infer, scan, packet.get("tokens")
        )
        response["mode"] = mode
        response["estimate"]["autoHeight"] = auto
        response["estimate"]["probableHeight"] = overhead
        if mode in ("motion", "still") and possible and not auto:
            response["estimate"]["flags"].insert(0, "tryHeight")
            response["estimate"]["review"] = True
        ev = response["estimate"]
        ev["texture"] = "unknown"
        if self.material is not None and ev["route"] != "height":
            try:
                z = self.material(image)
                gaps = z[1:] - z[0]
                test = (gaps > np.array([0.02, 0.06, 0.065, 0.08])) & np.isfinite(gaps)
                if test.any():
                    ev["texture"] = "unusual"
                    ev["flags"].insert(0, "material")
                else:
                    ev["texture"] = "photo"
            except Exception:
                ev["flags"].append("unchecked")
        response = reconcile(response, verdict, image, self.scene)
        return response

    def count(self, image, mode, infer, scan, tokens=None):
        t = time.perf_counter()
        method = "motion" if mode == "motion" else "still"
        if mode == "height":
            return self.run_height(image, infer)
        if method not in self.method:
            raise RuntimeError("Mode unavailable")
        m = self.method[method]
        # Overlap resize / inference for independent backbones. Distinct
        # sessions handle each stream. Only MLX runs on the dedicated caller.
        d = {}
        feeds = {}
        maps = {}
        if self.parallel:
            left = self.parallel.submit(combine, image, self.lenses, ["a"], d)
            right = self.parallel.submit(
                combine, image, self.lenses, ["b", "g"], d, feeds
            )
        try:
            body = infer(image)
            before = body["boxes"]
            d["det"] = features_det(before)
            anchors = body_locations(before)
            contrast, edge = appearance(image)
            flat = contrast < 3 and edge < 1.6
        finally:
            if self.parallel:
                try:
                    maps.update(left.result())
                finally:
                    maps.update(right.result())
        if not self.parallel:
            maps = combine(image, self.lenses, self.method["motion"].order, d, feeds)
        # When both general models see a sparse scene, recheck the bodies
        # using overlapping tiles instead of running two more density passes.
        views = 1 + len(maps)
        points = np.empty((0, 2))
        sparse_first = (
            method == "still"
            and d["det"][3] < 25
            and d["b"][0] < 25
            and d["g"][0] < 25
            and d["a"][0] < 60
            and not (max(image.size) >= 1560 and d["det"][3] <= 2 and not flat)
        )
        # A second look only for a distant, occluded view with major inter-model disagreement.
        # Use the same image and the same tracked bodies. No pending frame queue.
        dynamic_detail = False
        if method == "motion" and self.detail and not flat and max(image.size) >= 1400:
            estimates = [d[k][0] for k in ("a", "b", "g")]
            center = float(np.median(estimates))
            if (
                center >= 160
                and d["det"][3] < 0.20 * center
                and max(estimates) - min(estimates) > 0.42 * center
            ):
                method = "still"
                m = self.method["still"]
                dynamic_detail = True
        if sparse_first:
            m = self.method["motion"]
        elif method == "still":
            extra_order = [k for k in m.order if k not in maps]
            if self.parallel:
                high = self.parallel.submit(
                    combine, image, self.lenses, extra_order, d, feeds
                )
                try:
                    p, flag = self.points.predict(image)
                finally:
                    maps.update(high.result())
            else:
                maps.update(combine(image, self.lenses, extra_order, d, feeds))
                p, flag = self.points.predict(image)
            d["p5"] = features_point(p, flag)
            points = p[p[:, 2] >= 0.5, :2]
            views = 2 + len(maps)
        c, w = m.predict(d)
        row, _ = summarize(d, m.order, m.experts)
        background = float(
            self.blank["motion" if sparse_first else method].score(row)[0]
        )
        raw = mix(c, w)
        weights = dict(zip(m.order, w))
        nbody = d["det"][3]
        sizes = np.array([d[k][0] for k in ("b", "g", "l", "q") if k in d])
        med = float(np.median(sizes))
        veto = (
            background > 0.78
            and d["g"][0] < 1.6
            and d.get("l", d["g"])[0] < 3.0
            and (nbody <= 2 or d["det"][15] < 0.57)
        )
        audit = {}
        route = "mixed"
        initial = raw
        native = False
        if (
            method == "still"
            and not sparse_first
            and not flat
            and self.detail is not None
        ):
            if trigger(d, raw, image.size) or (
                max(image.size) >= 1560 and nbody <= 2 and raw < 25
            ):
                try:
                    raw, weights = self.detail.estimate(image, d, raw, weights, maps)
                    views += 2
                    native = True
                    if d["dn"][0] >= 10 and d["dq"][0] >= 10:
                        veto = False
                except Exception as ex:
                    print("Extra view skipped:", type(ex).__name__, flush=True)
        if flat or veto:
            raw = 0.0
            route = "blank"
            weights = {}
            anchors = np.empty((0, 2))
            points = np.empty((0, 2))
            body[
                "boxes"
            ] = []  # do not create synthetic crossing events on a blank frame
        else:
            # For sparse estimates, inspect overlapping tiles. Density never
            # creates a synthetic detection, point marker or trajectory.
            sparse = (
                sparse_first
                or med < 41
                and nbody < 35
                and (raw < 32 or med < 12 and raw < 40)
            )
            if native and nbody <= 2 and raw < 10 and max(image.size) > 1600:
                sparse = False
            if sparse and method == "still" and not dynamic_detail:
                audit["globalEstimate"] = round(float(initial), 3)
                extra = extended(
                    image,
                    before,
                    infer,
                    self.tile_weights,
                    scan,
                    self.parallel,
                    tokens,
                    self.patch,
                    audit,
                )
                views += 11
                nn = len(extra)
                if nn or (med < 5 and nbody <= 2):
                    body["boxes"] = extra.round(5).tolist()
                    body["threshold"] = 0.20
                    anchors = body_locations(
                        np.column_stack([extra[:, :4], np.ones(nn)])
                    )
                    raw = float(nn)
                    weights = {"det": 1.0}
                    route = "tiles"
            elif sparse and nbody > 0 and (med < 24 or d["det"][10] > 0.13):
                raw = float(nbody)
                weights = {"det": 1.0}
                route = "body"
            if route == "mixed":
                if weights.get("det", 0) > 0.8:
                    route = "body"
                elif weights.get("p5", 0) > 0.6:
                    route = "points"
                elif sum(weights.get(k, 0.0) for k in maps) > 0.68:
                    route = "density"
        flags = reason_codes(d, raw, flat, veto)
        if native and raw > 0:
            if abs(raw - initial) > max(5.0, 0.25 * raw) and "spread" not in flags:
                flags.append("spread")
            if (
                route == "density"
                and weights.get("dn", 0) + weights.get("dq", 0) > 0.48
            ):
                route = "detail"
        if contrast < 28 and not flat:
            flags.append("dim")
        if background > 0.36 and not flat and not veto:
            flags.append("clutter")
        if (
            route == "tiles"
            and abs(initial - raw) > max(2, raw * 0.20)
            and "spread" not in flags
        ):
            flags.append("spread")
        if dynamic_detail:
            flags.append("dynamicDetail")
        if route == "tiles" and audit.get("unsupported"):
            flags.insert(0, "weakPatch")
        ev = project(raw, maps, weights, anchors, points)
        if route == "tiles" and audit:
            ev["patch"] = audit
        ev.update(
            signature=view_stamp(image),
            route=route,
            flags=flags,
            body=len(anchors),
            base=int(nbody),
            head=len(points) if "p5" in d else None,
            branches={k: round(float(d[k][0]), 1) for k in maps},
            pointCount=int(d["p5"][4]) if "p5" in d and route != "blank" else None,
            review=bool(
                set(flags) & {"flat", "spread", "extreme", "dim", "clutter", "negative"}
            ),
            before=round(initial, 1),
            native=native,
        )
        body.update(
            estimate=ev,
            mode=mode,
            single=before,
            tiny="tiny" in flags,
            views=views,
            engine=body["engine"] + (" + MLX" if "p5" in d else ""),
            ms=round((time.perf_counter() - t) * 1000, 1),
        )
        return body
