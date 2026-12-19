"""Deterministic guardrails. Uses packaged numeric data only, no external downloads."""

import unittest

import numpy as np
from PIL import Image

from cropview import reconcile, regions
from crowd5 import appearance, body_locations, reason_codes, view_stamp
from gate import features_den, features_det, features_point
from mixer import Mixer, mix
from recheck import adapt, prob
from setup_models import MODEL_DIR, manifest, valid
from spatial import project, remap, transfer


class Evidence(unittest.TestCase):
    def test_conflict_keeps_evidence_without_false_clearance(self):
        for verdict in ["present", "empty", "doubt", "conflict", "unavailable"]:
            ev = dict(
                total=273,
                raw=272.7,
                body=2,
                review=False,
                flags=[],
                grid=[3],
                points=[[0.4, 0.4]],
                route="density",
            )
            r = reconcile(dict(estimate=ev, boxes=[[0.0, 0.1, 0.2, 0.8, 0.91]], single=[]), verdict)
            self.assertEqual(r["estimate"]["total"], 273)
            self.assertEqual(r["estimate"]["original"], 273)
            self.assertEqual(r["estimate"]["withheld"], verdict in ("empty", "doubt", "conflict"))
            self.assertEqual(len(r["estimate"]["points"]), 1)

    def test_grid_targets_actual_region(self):
        cells = [0] * 64 * 48
        cells[-1] = 100
        view = regions({"grid": cells, "width": 64, "height": 48})
        self.assertEqual(len(view), 5)
        self.assertEqual(view[0], (0.44, 0.44, 1, 1))

    def test_count_localization_conflict_is_not_cleared(self):
        ev = dict(total=540, body=7, head=1450, review=False, flags=["spread"], route="mixed")
        self.assertTrue(reconcile({"estimate": ev}, "present")["estimate"]["withheld"])

    def test_weights_are_local_and_verified(self):
        self.assertEqual(len(manifest()), 22)
        for name, spec in manifest().items():
            with self.subTest(name=name):
                if (MODEL_DIR / name).exists():
                    self.assertTrue(valid(MODEL_DIR / name, spec))
                if spec.get("converted"):
                    self.assertFalse(spec["urls"])
                    self.assertEqual(len(bytes.fromhex(spec["sourceSHA256"])), 32)

    def test_area_transfer_conserves_mass(self):
        for a, b in [
            (17, 80),
            (80, 17),
            (48, 48),
            (44, 64),
            (88, 48),
            (270, 48),
            (480, 64),
        ]:
            tr = transfer(a, b)
            self.assertGreaterEqual(tr.min(), 0)
            np.testing.assert_allclose(tr.sum(0), np.ones(a), atol=1e-9)
        rng = np.random.default_rng(660)
        for h, w in [(48, 64), (32, 44), (24, 32), (270, 480)]:
            d = rng.uniform(0, 1, (h, w))
            self.assertAlmostEqual(remap(d).sum(), d.sum(), places=7)

    def test_no_pseudo_objects_even_in_large_crowds(self):
        mat = np.full((27, 41), 0.58)
        ev = project(934.7, {"k": mat}, {"k": 1.0}, [], [])
        self.assertEqual(ev["total"], 935)
        self.assertEqual(ev["anchors"], [])
        self.assertEqual(ev["points"], [])
        self.assertEqual(ev["fractions"], [0.0, 0.0, 1.0])
        self.assertEqual(len(ev["grid"]), ev["width"] * ev["height"])
        with self.assertRaises(ValueError):
            project(3, {}, {"k": 1.0}, [], [])

    def test_real_point_fractions(self):
        g = np.zeros((32, 32))
        g[:, 16:] = 0.05
        ev = project(
            11.1,
            {"b": g},
            {"det": 0.15, "p5": 0.23, "b": 0.62},
            [[0.3, 0.8]],
            [[0.1, 0.2], [0.9, 0.95]],
        )
        self.assertEqual(ev["total"], 11)
        self.assertEqual(len(ev["anchors"]), 1)
        self.assertEqual(len(ev["points"]), 2)
        np.testing.assert_allclose(ev["fractions"], [0.15, 0.23, 0.62])
        self.assertEqual(
            np.array(ev["grid"]).reshape(ev["height"], -1)[:, : ev["width"] // 2].sum(),
            0,
        )

    def test_blank_and_stamp(self):
        im = Image.new("RGB", (1335, 565), (14, 14, 14))
        self.assertEqual(appearance(im), (0.0, 0.0))
        self.assertEqual(len(view_stamp(im)), 96)
        self.assertEqual(reason_codes({}, 0, True, True), ["flat"])
        self.assertEqual(reason_codes({}, 0, False, True), ["negative"])

    def test_head_projection_separate_from_line_foot(self):
        b = body_locations([[0, 0.1, 0.2, 0.6, 0.36], [0.2, 0.2, 0.3, 0.4, 0.33]])
        np.testing.assert_allclose(b, [[0.1, 0.16]])

    @unittest.skipUnless((MODEL_DIR / "still.npz").exists(), "requires research mixers")
    def test_compact_mixer_and_dynamic_shapes(self):
        features = {
            "det": features_det([]),
            "p5": features_point(np.zeros((0, 3)), 0.0),
        }
        for name in ["a", "b", "g", "q", "l"]:
            features[name] = features_den(np.zeros((1, 1, 24, 32)), np.zeros((1, 1, 24, 32)))
        for key in ["motion", "still"]:
            m = Mixer(MODEL_DIR, key)
            c, w = m.predict(features)
            self.assertAlmostEqual(sum(w), 1.0, places=8)
            self.assertGreaterEqual(w.min(), 0.0)
            self.assertEqual(mix(c, w), 0.0)
        self.assertAlmostEqual(mix(np.array([100, 100]), np.array([0.5, 0.5])), 100)

    def test_duplicate_body_merged_and_calibrated(self):
        q = np.array([[0.05, 0.06, 0.17, 0.26, 0.78], [0.4, 0.17, 0.5, 0.44, 0.87]])
        views = {"crowd": q, "far": q, "z4": q.copy()}
        b, x = adapt(views, ["crowd", "z4", "far"], floor=0.12)
        self.assertEqual(len(b), 2)
        if not (MODEL_DIR / "sparse.npy").is_file():
            self.skipTest("requires research box weights")
        w = np.load(MODEL_DIR / "sparse.npy", allow_pickle=False)
        self.assertTrue(np.isfinite(prob(x, w)).all())
        self.assertTrue((prob(x, w) >= 0.2).all())


if __name__ == "__main__":
    unittest.main()
