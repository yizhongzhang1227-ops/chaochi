"""CPU tests for model integrity and detection geometry."""

import contextlib
import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

from setup_models import MODEL_DIR, NAMES, manifest, prepare, valid
from vision import Engine, suppress, tileplan


class ModelFiles(unittest.TestCase):
    def test_manifest(self):
        specs = manifest()
        self.assertEqual(set(specs), set(NAMES))
        for item in specs.values():
            self.assertEqual(len(bytes.fromhex(item["sha256"])), 32)
            self.assertGreater(item["size"], 0)
            self.assertTrue(all(url.startswith("https://") for url in item["urls"]))

    def test_reject_partial_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "body.onnx"
            spec = {"size": 4, "sha256": hashlib.sha256(b"abcd").hexdigest()}
            p.write_bytes(b"abc")
            self.assertFalse(valid(p, spec))
            p.write_bytes(b"abce")
            self.assertFalse(valid(p, spec))
            p.write_bytes(b"abcd")
            with patch("setup_models.urlopen") as remote:
                self.assertTrue(prepare(p.name, spec, folder=p.parent))
                remote.assert_not_called()

    def test_download_checks_before_install(self):
        spec = {
            "size": 4,
            "sha256": hashlib.sha256(b"abcd").hexdigest(),
            "urls": ["https://example.invalid/model"],
        }
        with tempfile.TemporaryDirectory() as folder:
            dest = Path(folder) / "body.onnx"
            for payload, expected in [
                (b"1234", False),
                (b"abcde", False),
                (b"abcd", True),
            ]:
                src = io.BytesIO(payload)
                src.geturl = lambda: spec["urls"][0]
                with (
                    patch("setup_models.urlopen", return_value=src),
                    contextlib.redirect_stderr(io.StringIO()),
                    contextlib.redirect_stdout(io.StringIO()),
                ):
                    self.assertEqual(
                        prepare(dest.name, spec, folder=dest.parent), expected
                    )
                    self.assertEqual(dest.exists(), expected)
            self.assertEqual(dest.read_bytes(), b"abcd")


class Geometry(unittest.TestCase):
    def test_views_cover_landscape_and_portrait(self):
        for w, h in [(640, 360), (540, 961), (301, 301)]:
            tiles = tileplan(w, h)
            self.assertEqual(tiles[0], (0, 0, w, h))
            self.assertEqual(len(tiles), 7)
            covered = np.zeros((h, w), dtype=bool)
            for left, top, right, bottom in tiles[1:]:
                self.assertTrue(0 <= left < right <= w and 0 <= top < bottom <= h)
                covered[top:bottom, left:right] = True
            self.assertTrue(covered.all())

    def test_nested_detections_from_different_tiles(self):
        arr = np.array([[0, 0, 1, 1, 0.9], [0.4, 0.4, 0.6, 0.6, 0.7]])
        self.assertEqual(suppress(arr, 0.45, 0.73, np.array([0, 1])).tolist(), [0])
        self.assertEqual(suppress(arr, 0.45, 0.73, np.array([0, 0])).tolist(), [0, 1])
        self.assertEqual(suppress(np.empty((0, 5))).size, 0)


@unittest.skipUnless(
    all((MODEL_DIR / k).is_file() for k in NAMES),
    "run python setup_models.py for inference tests",
)
class Inference(unittest.TestCase):
    def test_all_modes(self):
        import time

        engine = Engine(MODEL_DIR)
        with patch.dict("os.environ", TIDE_CPU="1"):
            engine.start()
            self.assertTrue(engine.ready, engine.error)
            until = time.monotonic() + 60
            while (
                engine.crowd is None
                and not engine.crowd_error
                and time.monotonic() < until
            ):
                time.sleep(0.05)
            self.assertIsNotNone(engine.crowd)
            buf = io.BytesIO()
            Image.new("RGB", (640, 360), (68, 85, 124)).save(buf, format="PNG")
            for mode, views in [
                ("fast", 1),
                ("far", 7),
                ("head", 1),
                ("head-far", 7),
                ("crowd", 1),
            ]:
                with self.subTest(mode=mode):
                    out = engine.detect(buf.getvalue(), mode)
                    self.assertEqual((out["width"], out["height"]), (640, 360))
                    self.assertEqual(out["views"], views)
                    self.assertEqual(out["engine"], "CPU")
                    self.assertEqual(out["mode"], mode)
                    self.assertIsInstance(out["boxes"], list)


if __name__ == "__main__":
    unittest.main()
