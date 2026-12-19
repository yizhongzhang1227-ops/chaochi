"""Tide • anonymous detection only. No identity, persistence or automatic downloads."""

import io
import os
import platform
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from crowd5 import Fusion

Image.MAX_IMAGE_PIXELS = 64_000_000
N = 640
GRIDS = np.concatenate(
    [
        np.stack(np.meshgrid(np.arange(N // s), np.arange(N // s)), 2).reshape(-1, 2)
        for s in [8, 16, 32]
    ]
).astype(np.float32)
STRIDES = np.concatenate([np.full((N // s) ** 2, s, dtype=np.float32) for s in (8, 16, 32)])


def suppress(matrix, iou=0.5, cover=None, groups=None):
    """Ordinary NMS, plus containment suppression across tiles only."""
    if len(matrix) == 0:
        return np.zeros(0, dtype=np.intp)
    order = np.argsort(-matrix[:, 4], kind="stable")
    area = (matrix[:, 2] - matrix[:, 0]) * (matrix[:, 3] - matrix[:, 1])
    picked = []
    while order.size:
        i = order[0]
        picked.append(i)
        rest = order[1:]
        if not len(rest):
            break
        candidates = matrix[rest, :4]
        wh = (
            np.minimum(candidates[:, 2:], matrix[i, 2:4])
            - np.maximum(candidates[:, :2], matrix[i, :2])
        ).clip(0)
        inter = wh[:, 0] * wh[:, 1]
        drop = inter > iou * (area[i] + area[rest] - inter)
        if cover is not None:
            drop |= inter > cover * np.minimum(area[i], area[rest])
        if groups is not None:
            drop &= groups[rest] != groups[i]
        order = rest[~drop]
    return np.asarray(picked, dtype=np.intp)


def tileplan(width, height):
    nx, ny = (3, 2) if width >= height else (2, 3)
    u, v = (0.40, 0.56) if width >= height else (0.56, 0.40)
    w, h = max(1, round(u * width)), max(1, round(v * height))
    out = [(0, 0, width, height)]
    for j in range(ny):
        for i in range(nx):
            x = min(width - w, round(width * i * (1 - u) / (nx - 1)))
            y = min(height - h, round(height * j * (1 - v) / (ny - 1)))
            out.append((x, y, x + w, y + h))
    return out


class Engine:
    def __init__(self, folder):
        self.models = Path(folder)
        self.mutex = threading.Lock()
        self.body = None
        self.head = None
        self.crowd = None
        self.crowd_ml = False
        self.crowd_error = False
        self.provider = "准备模型"
        self.ready = False
        self.error = ""
        self.coreml = False
        self.prepared_ms = 0
        self.frame_count = 0
        self.fusion = None
        self.enhanced_done = False
        self.fusion_ms = 0
        self.upgrade = ThreadPoolExecutor(max_workers=1, thread_name_prefix="anonymous-count")

    def enhanced(self):
        return dict(
            motion=self.fusion is not None,
            still=bool(self.fusion and "still" in self.fusion.method),
            height=bool(self.fusion and self.fusion.aerial is not None),
            done=self.enhanced_done,
            ms=self.fusion_ms,
        )

    def warm_fusion(self):
        s = time.perf_counter()
        try:
            self.fusion = Fusion(self.models, self.coreml)
        except Exception as ex:
            print("Density initialization failed:", type(ex).__name__, flush=True)
        finally:
            self.fusion_ms = round((time.perf_counter() - s) * 1000)
            self.enhanced_done = True

    def close(self):
        self.upgrade.shutdown(wait=True, cancel_futures=True)
        if self.fusion:
            self.fusion.close()

    def session(self, name, ml=False):
        so = ort.SessionOptions()
        so.intra_op_num_threads = min(6, max(1, (os.cpu_count() or 4) - 1))
        so.inter_op_num_threads = 1
        so.log_severity_level = 3
        so.add_session_config_entry("session.intra_op.allow_spinning", "0")
        providers = ["CPUExecutionProvider"]
        if ml:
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
        m = ort.InferenceSession(
            str(self.models / (name + ".onnx")), sess_options=so, providers=providers
        )
        if ml and "CoreMLExecutionProvider" not in m.get_providers():
            raise RuntimeError("Core ML unavailable")
        # Warm up and reject invalid output before accepting the model.
        zeros = np.zeros((1, 3, N, 960 if name == "crowd" else N), dtype=np.float32)
        y = m.run(None, {m.get_inputs()[0].name: zeros})
        if not np.isfinite(y[0]).all():
            raise RuntimeError("Invalid warmup")
        if name == "body" and y[0].shape != (1, 8400, 85):
            raise RuntimeError("Model dimensions")
        return m

    def start(self):
        st = time.perf_counter()
        try:
            if (
                platform.machine() == "arm64"
                and "CoreMLExecutionProvider" in ort.get_available_providers()
                and os.environ.get("TIDE_CPU", "0") != "1"
            ):
                try:
                    self.body = self.session("body", True)
                    self.coreml = True
                except Exception:
                    self.body = None
            if self.body is None:
                self.body = self.session("body")
            self.provider = "Core ML" if self.coreml else "CPU"
            self.head = self.session("head")
            self.prepared_ms = round((time.perf_counter() - st) * 1000)
            self.ready = True
            if (self.models / "crowd.onnx").is_file():

                def prep():
                    try:
                        if self.coreml:
                            try:
                                self.crowd = self.session("crowd", True)
                                self.crowd_ml = True
                            except Exception:
                                self.crowd = None
                        if self.crowd is None:
                            self.crowd = self.session("crowd")
                        if (self.models / "motion.npz").is_file():
                            self.upgrade.submit(self.warm_fusion)
                        else:
                            self.enhanced_done = True
                    except Exception:
                        self.crowd_error = True
                        self.enhanced_done = True

                threading.Thread(target=prep, daemon=True).start()
            else:
                self.crowd_error = True
                self.enhanced_done = True
        except Exception as ex:
            self.error = "模型启动失败。请先运行 python setup_models.py 安装基础模型。"
            print("Model initialization failed:", type(ex).__name__, flush=True)

    def _body(self, im):
        w, h = im.size
        s = N / max(w, h)
        a, b = max(1, round(w * s)), max(1, round(h * s))
        img = im.resize((a, b), Image.Resampling.BILINEAR)
        tensor = np.full((1, 3, N, N), 114, np.float32)
        tensor[0, :, :b, :a] = np.asarray(img).transpose(2, 0, 1)
        try:
            raw = self.body.run(None, {"images": tensor})[0][0]
            if not np.isfinite(raw[:, :6]).all():
                raise ValueError("invalid model output")
        except Exception:
            if not self.coreml:
                raise
            self.body = self.session("body")
            self.coreml = False
            self.provider = "CPU"
            raw = self.body.run(None, {"images": tensor})[0][0]
        scores = raw[:, 4] * raw[:, 5]
        k = np.flatnonzero(scores >= 0.05)
        pts = (raw[k, :2] + GRIDS[k]) * STRIDES[k, None] / np.array([a, b], dtype=np.float32)
        half = (
            0.5
            * np.exp(raw[k, 2:4].clip(-8, 8))
            * STRIDES[k, None]
            / np.array([a, b], dtype=np.float32)
        )
        boxes = np.column_stack([(pts - half).clip(0, 1), (pts + half).clip(0, 1), scores[k]])
        boxes = boxes[(pts[:, 0] <= 1) & (pts[:, 1] <= 1) & (pts[:, 0] >= 0) & (pts[:, 1] >= 0)]
        return boxes[suppress(boxes, 0.52)]

    def _head(self, im):
        a = np.ascontiguousarray(
            np.asarray(im.resize((N, N), Image.Resampling.BILINEAR), dtype=np.float32).transpose(
                2, 0, 1
            )[None]
            / 255
        )
        z, b = self.head.run(["scores", "boxes"], {"pixel_values": a})
        score = z.reshape(-1)
        pts = b.reshape(-1, 4)
        boxes = np.column_stack([pts[:, :2] - pts[:, 2:] / 2, pts[:, :2] + pts[:, 2:] / 2, score])
        return boxes[score >= 0.18]

    def _crowd(self, im):
        if self.crowd is None:
            raise ValueError("loading")
        w, h = im.size
        scale = min(960 / w, 640 / h)
        a, b = max(1, round(w * scale)), max(1, round(h * scale))
        x, y = (960 - a) // 2, (640 - b) // 2
        image = Image.new("RGB", (960, 640), (114, 114, 114))
        image.paste(im.resize((a, b), Image.Resampling.BILINEAR), (x, y))
        tensor = np.ascontiguousarray(
            np.asarray(image, dtype=np.float32).transpose(2, 0, 1)[None] / 255
        )
        try:
            logit, boxes = self.crowd.run(["logits", "pred_boxes"], {"pixel_values": tensor})
            if not np.isfinite(logit).all() or not np.isfinite(boxes).all():
                raise ValueError("shape")
        except Exception:
            if not self.crowd_ml:
                raise
            self.crowd = self.session("crowd")
            self.crowd_ml = False
            logit, boxes = self.crowd.run(["logits", "pred_boxes"], {"pixel_values": tensor})
        score = 1 / (1 + np.exp(-logit.reshape(-1).clip(-40, 40)))
        bx = boxes.reshape(-1, 4)
        mid = bx[:, :2]
        half = bx[:, 2:] / 2
        mat = np.column_stack([mid - half, mid + half, score])
        mat[:, [0, 2]] = (mat[:, [0, 2]] * 960 - x) / a
        mat[:, [1, 3]] = (mat[:, [1, 3]] * 640 - y) / b
        mat = mat[
            (mat[:, 4] >= 0.09)
            & (mat[:, 0] < 1)
            & (mat[:, 1] < 1)
            & (mat[:, 3] > 0)
            & (mat[:, 2] > 0)
        ]
        mat[:, :4] = mat[:, :4].clip(0, 1)
        keep = mat[suppress(mat, 0.6, 0.89)].astype(float).round(5).tolist()
        return dict(
            boxes=keep,
            single=keep,
            threshold=0.35,
            tiny=False,
            views=1,
            engine="Core ML" if self.crowd_ml else "CPU",
            mode="crowd",
        )

    def scan(self, im, mode):
        if mode in ("motion", "still", "height"):
            if not self.enhanced().get(mode):
                raise ValueError("mode unavailable")
            return self.upgrade.submit(self.fusion.run, im, mode, self._crowd, self.scan).result()
        if mode == "crowd":
            return self._crowd(im)
        head = mode.startswith("head")
        multi = mode in ("far", "head-far")
        w, h = im.size
        plan = tileplan(w, h) if multi else [(0, 0, w, h)]
        lists = []
        groups = []
        for j, (x, y, x2, y2) in enumerate(plan):
            sub = im if j == 0 else im.crop((x, y, x2, y2))
            mat = self._head(sub) if head else self._body(sub)
            if j:
                eps = 0.008 if head else 0.004
                edge = (
                    ((x > 0) & (mat[:, 0] < eps))
                    | ((y > 0) & (mat[:, 1] < eps))
                    | ((x2 < w) & (mat[:, 2] > 1 - eps))
                    | ((y2 < h) & (mat[:, 3] > 1 - eps))
                )
                mat = mat[~edge]
                mat[:, [0, 2]] = (x + mat[:, [0, 2]] * (x2 - x)) / w
                mat[:, [1, 3]] = (y + mat[:, [1, 3]] * (y2 - y)) / h
                if not head:
                    mat = mat[(mat[:, 3] - mat[:, 1]) <= 0.26]
            mat[:, :4] = mat[:, :4].clip(0, 1)
            mat = mat[(mat[:, 2] > mat[:, 0]) & (mat[:, 3] > mat[:, 1])]
            lists.append(mat)
            groups.append(np.full(len(mat), j))
        allb = np.concatenate(lists)
        groups = np.concatenate(groups)
        if head:
            kept = allb[suppress(allb, 0.36, 0.70)]
        elif multi:
            kept = allb[suppress(allb, 0.45, 0.73, groups)]
        else:
            kept = allb
        full = lists[0]
        if head:
            full = full[suppress(full, 0.36, 0.7)]
        heights = kept[kept[:, 4] >= 0.14]
        far = (
            not head
            and len(heights) >= 4
            and np.median(heights[:, 3] - heights[:, 1]) < 0.045
            and np.sum(full[:, 4] >= 0.2) <= 3
        )
        cutoff = 0.4 if head else (0.11 if far else (0.22 if multi else 0.25))
        return {
            "boxes": kept.round(5).astype(float).round(5).tolist(),
            "single": full.round(5).astype(float).round(5).tolist(),
            "threshold": cutoff,
            "tiny": bool(far),
            "views": len(plan),
            "engine": "CPU" if head else self.provider,
            "mode": mode,
        }

    def detect(self, payload, mode, original=False):
        if not self.ready:
            raise RuntimeError("服务还没就绪")
        t = time.perf_counter()
        with self.mutex:
            with Image.open(io.BytesIO(payload)) as pic:
                if (
                    pic.format not in {"JPEG", "PNG", "WEBP", "BMP"}
                    or pic.width * pic.height
                    > (64_000_000 if original and pic.format == "JPEG" else 40_000_000)
                    or min(pic.size) < 16
                ):
                    raise ValueError("图片尺寸或格式不支持")
                if max(pic.size) / min(pic.size) > 8:
                    raise ValueError("暂不支持超长图")
                if original and pic.format == "JPEG":
                    # Decode at native JPEG scale before allocating the RGB frame.
                    ratio = min(1.0, 2560 / max(pic.size))
                    goal = tuple(max(1, round(ratio * dim)) for dim in pic.size)
                    if ratio <= 0.5:
                        pic.draft("RGB", goal)
                    orient = pic.getexif().get(274, 1)
                    if pic.size != goal:
                        image = pic.resize(goal, Image.Resampling.BILINEAR)
                    else:
                        image = pic.copy()
                    if orient in (2, 3, 4, 5, 6, 7, 8):
                        # Operations are in EXIF order. No metadata is returned.
                        image = image.transpose(
                            {
                                2: Image.Transpose.FLIP_LEFT_RIGHT,
                                3: Image.Transpose.ROTATE_180,
                                4: Image.Transpose.FLIP_TOP_BOTTOM,
                                5: Image.Transpose.TRANSPOSE,
                                6: Image.Transpose.ROTATE_270,
                                7: Image.Transpose.TRANSVERSE,
                                8: Image.Transpose.ROTATE_90,
                            }[orient]
                        )
                    if image.mode != "RGB":
                        image = image.convert("RGB")
                else:
                    image = ImageOps.exif_transpose(pic).convert("RGB")
            result = self.scan(image, mode)
            result["width"], result["height"] = image.size
            result["ms"] = round((time.perf_counter() - t) * 1000, 1)
            self.frame_count += 1
        return result
