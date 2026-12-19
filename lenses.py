"""Local multi-scale counts on the same RGB image. ZIP-T • see 来源与许可.md."""

import os

import numpy as np
import onnxruntime as ort
from PIL import Image

from gate import features_den

NORM = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32).reshape(1, 1, 3)
SD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32).reshape(1, 1, 3)
# (height, width). Inputs share the same normalized coordinate system.
DEFS = {
    "a": ("sha-nae", (512, 704)),
    "b": ("shb-mae", (768, 1024)),
    "g": ("nwpu-nae", (768, 1024)),
    "l": ("nwpu-nae", (1024, 1408)),
    "q": ("qnrf-mae", (768, 1024)),
}


def pixels(im, sz):
    h, w = sz
    img = im.resize((w, h), Image.Resampling.BICUBIC)
    a = np.asarray(img, dtype=np.float32) * (1 / 255.0)
    return np.ascontiguousarray(((a - NORM) / SD).transpose(2, 0, 1)[None])


class Lens:
    def __init__(self, path, key, ml):
        name, self.size = DEFS[key]
        self.path = path / (name + ".onnx")
        self.ml = ml
        self.model = None
        self.predict(np.zeros((1, 3, *self.size), np.float32))

    def load(self):
        so = ort.SessionOptions()
        so.intra_op_num_threads = min(5, max(1, (os.cpu_count() or 4) - 1))
        so.inter_op_num_threads = 1
        so.add_session_config_entry("session.intra_op.allow_spinning", "0")
        so.log_severity_level = 3
        so.add_free_dimension_override_by_name("h", self.size[0])
        so.add_free_dimension_override_by_name("w", self.size[1])
        providers = ["CPUExecutionProvider"]
        if self.ml:
            providers.insert(
                0,
                (
                    "CoreMLExecutionProvider",
                    {
                        "ModelFormat": "MLProgram",
                        "MLComputeUnits": "ALL",
                        "RequireStaticInputShapes": "1",
                    },
                ),
            )
        m = ort.InferenceSession(str(self.path), so, providers=providers)
        self.ml = "CoreMLExecutionProvider" in m.get_providers()
        return m

    def run(self, x):
        if self.model is None:
            self.model = self.load()
        d, p = self.model.run(None, {"image": x})
        if (
            d.shape != p.shape
            or d.ndim != 4
            or d.shape[:2] != (1, 1)
            or not np.isfinite(d).all()
            or not np.isfinite(p).all()
        ):
            raise ValueError("Invalid density data")
        return d.clip(min=0), p

    def predict(self, x):
        try:
            return self.run(x)
        except Exception:
            if not self.ml:
                raise
            self.model = None
            self.ml = False
            return self.run(x)


def combine(image, nets, order, features, inputs=None):
    if inputs is None:
        inputs = {}
    maps = {}
    for k in order:
        if k not in DEFS:
            continue
        model = nets[k]
        if model.size not in inputs:
            inputs[model.size] = pixels(image, model.size)
        d, p = model.predict(inputs[model.size])
        maps[k] = d[0, 0]
        features[k] = features_den(d, p)
    return maps
