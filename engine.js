/* A single worker per open session. No image data are ever sent to any server.
 * Letterbox, grid decode and non-max suppression ported from Chaochi (MIT).
 * See models/Chaochi-MIT.txt and references.html.
 */
"use strict";
importScripts("./runtime/ort.wasm.min.js");
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./runtime/", self.location.href).href;
ort.env.logLevel = "error";
const cache = new Map();
const notice = (text) => postMessage({ progress: text });
const clamp = (x) => Math.max(0, Math.min(1, x));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
async function session(name, sha) {
  if (cache.has(name)) return cache.get(name);
  const res = await fetch("./models/" + name, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw new Error("无法读取模型，请检查网络并重试。");
  const bytes = await res.arrayBuffer();
  const dig = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if ([...dig].map((x) => x.toString(16).padStart(2, "0")).join("") !== sha)
    throw new Error("模型完整性检查未通过，请刷新重试。");
  const api = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  cache.set(name, api);
  return api;
}
const gridNet = () =>
  session(
    "object_detection_yolox_2022nov.onnx",
    "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
  );
function overlap(a, b, contain = false) {
  const i =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return (
    i / (contain ? Math.min(area(a), area(b)) : area(a) + area(b) - i || 1)
  );
}
function suppress(rows, limit = 0.52, cap = 350, contain = false) {
  const keep = [];
  for (const r of rows.sort((a, b) => b[4] - a[4])) {
    if (
      !keep.some(
        (b) => overlap(b, r) > limit || (contain && overlap(b, r, true) > 0.82),
      )
    )
      keep.push(r);
    if (keep.length >= cap) break;
  }
  return keep;
}
const full = [0, 0, 1, 1];
function pixels(img, rect = full, w = 224, h = w, size = null, flip = false) {
  const [x, y, r, b] = rect,
    pad = size || w;
  const canvas = new OffscreenCanvas(pad, size || h);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.fillStyle = size ? "#727272" : "#f4f4f0";
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (flip) {
    g.translate(w, 0);
    g.scale(-1, 1);
  }
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(
    img,
    x * img.width,
    y * img.height,
    (r - x) * img.width,
    (b - y) * img.height,
    0,
    0,
    w,
    h,
  );
  return g.getImageData(0, 0, canvas.width, canvas.height).data;
}
function rgb(data, n, normalize = false) {
  const t = n * n,
    x = new Float32Array(3 * t);
  const m = [0.48145466, 0.4578275, 0.40821073],
    s = [0.26862954, 0.26130258, 0.27577711];
  for (let k = 0; k < 3; k++)
    for (let i = 0; i < t; i++)
      x[k * t + i] = normalize
        ? (data[i * 4 + k] / 255 - m[k]) / s[k]
        : data[i * 4 + k];
  return new ort.Tensor("float32", x, [1, 3, n, n]);
}
async function boxes(img, category, min, rect = full, flip = false) {
  const net = await gridNet(),
    rw = rect[2] - rect[0],
    rh = rect[3] - rect[1],
    w = rw * img.width,
    h = rh * img.height,
    scale = 640 / Math.max(w, h);
  const a = Math.max(1, Math.round(w * scale)),
    b = Math.max(1, Math.round(h * scale));
  const x = rgb(pixels(img, rect, a, b, 640, flip), 640);
  const out = await net.run({ [net.inputNames[0]]: x });
  const pred = out[net.outputNames[0]].data;
  if (pred.length !== 8400 * 85) throw new Error("模型输出维度异常。");
  const rows = [];
  let k = 0;
  for (const stride of [8, 16, 32]) {
    for (let i = 0; i < 640 / stride; i++)
      for (let j = 0; j < 640 / stride; j++, k += 85) {
        const score = pred[k + 4] * pred[k + 5 + category];
        if (!Number.isFinite(score) || score < min) continue;
        let cx = ((pred[k] + j) * stride) / a,
          cy = ((pred[k + 1] + i) * stride) / b;
        if (cx < 0 || cx > 1 || cy < 0 || cy > 1) continue;
        if (flip) cx = 1 - cx;
        const dx = (Math.exp(Math.min(8, pred[k + 2])) * 0.5 * stride) / a;
        const dy = (Math.exp(Math.min(8, pred[k + 3])) * 0.5 * stride) / b;
        const r = [
          rect[0] + rw * clamp(cx - dx),
          rect[1] + rh * clamp(cy - dy),
          rect[0] + rw * clamp(cx + dx),
          rect[1] + rh * clamp(cy + dy),
          score,
        ];
        if (Math.min(r[2] - r[0], r[3] - r[1]) > 0.004) rows.push(r);
      }
  }
  return suppress(
    rows,
    category === 43 ? 0.3 : 0.52,
    category === 43 ? 12 : 350,
  );
}
self.onmessage = async ({ data: { img, opts } }) => {
  try {
    if (cache.size === 0) notice("首次加载并校验本地模型，图片留在浏览器内…");
    await prepare();
    notice("正在本机分析…");
    const start = performance.now(),
      res = await analyze(img, opts);
    postMessage({
      res: {
        ...res,
        ms: Math.round(performance.now() - start),
        width: img.width,
        height: img.height,
      },
    });
  } catch (err) {
    console.error(err);
    postMessage({ error: err.message.slice(0, 110) });
  } finally {
    img.close();
  }
};
const prepare = gridNet;
async function analyze(img, { tiles }) {
  let rows = await boxes(img, 0, 0.075);
  if (tiles) {
    for (const x of [0, 0.4])
      for (const y of [0, 0.4]) {
        const local = await boxes(img, 0, 0.16, [x, y, x + 0.6, y + 0.6]);
        for (const r of local) {
          if (
            (x && r[0] - x < 0.003) ||
            (y && r[1] - y < 0.003) ||
            (!x && r[2] > 0.597) ||
            (!y && r[3] > 0.597)
          )
            continue;
          rows.push(r);
        }
      }
    rows = suppress(rows, 0.48, 450, true);
  }
  return { boxes: rows };
}
