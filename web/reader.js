// The player clock and inference rate are different from the source frame timeline.
const { indexTimes, atTime } = globalThis.ReviewCore;
const interrupt = () => new DOMException("任务已取消", "AbortError");
function check(signal) {
  if (signal?.aborted) throw interrupt();
}
function limit(w, h, maxSide = 3072) {
  if (!w || !h || w * h > 64000000 || Math.max(w / h, h / w) > 8) throw Error("画面过大或宽高比不支持。");
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return [Math.round(w * scale), Math.round(h * scale)];
}
function finish(pts, get, run, close, label, info) {
  let dead = false;
  const cache = new Map();
  function add(i, c) {
    cache.delete(i);
    cache.set(i, c);
    const count = Math.max(2, Math.min(9, Math.floor(16000000 / (c.width * c.height))));
    while (cache.size > count) cache.delete(cache.keys().next().value);
    return c;
  }
  async function read(i, signal) {
    if (dead) throw interrupt();
    check(signal);
    if (!Number.isInteger(i) || i < 0 || i >= pts.length) throw Error("超出当前素材帧号。");
    const c = cache.get(i) || (await get(i, signal));
    if (dead) throw interrupt();
    check(signal);
    return add(i, c);
  }
  async function* range(a, b, signal) {
    if (dead) throw interrupt();
    check(signal);
    if (a < 0 || a > b || b >= pts.length || !Number.isInteger(a) || !Number.isInteger(b))
      throw Error("请检查帧号范围。");
    if (!run) {
      for (let i = a; i <= b; i++) yield { i, c: await read(i, signal) };
      return;
    }
    let expected = a;
    for await (const { i, c } of run(a, b, signal)) {
      if (dead) throw interrupt();
      check(signal);
      if (i !== expected++) throw Error("解码顺序中断，请缩小区间。");
      yield { i, c: add(i, c) };
    }
    if (expected !== b + 1) throw Error("没有完整读出所选区间，请缩小范围或重新打开素材。");
  }
  return {
    pts,
    read,
    range,
    info,
    label,
    locate: (t) => atTime(pts, t),
    dispose() {
      dead = true;
      cache.clear();
      close?.();
    },
  };
}
export async function openSource(source, signal, progress = () => {}) {
  check(signal);
  if (source.files) {
    const pts = indexTimes(source.times);
    if (pts.length !== source.files.length || pts.some((t, i) => t !== source.times[i]))
      throw Error("图片顺序与时间不匹配。");
    async function openImage(i) {
      const file = source.files[i],
        url = typeof file === "string" ? file : URL.createObjectURL(file);
      try {
        const pic = new Image();
        pic.src = url;
        await pic.decode();
        const [w, h] = limit(pic.naturalWidth, pic.naturalHeight, 3000),
          c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d", { alpha: false }).drawImage(pic, 0, 0, w, h);
        return c;
      } finally {
        if (typeof file !== "string") URL.revokeObjectURL(url);
      }
    }
    return finish(pts, openImage, null, null, pts.length === 1 ? "单张图片" : "图片原序", "以导入顺序为准");
  }
  if (!globalThis.VideoDecoder) throw Error("浏览器不支持逐帧解码，请用新版桌面 Chrome，或导入连续图片。");
  const { Input, ALL_FORMATS, BlobSource, EncodedPacketSink, CanvasSink } = await import("./mediabunny.js");
  check(signal);
  let file = source.local;
  if (typeof file === "string") {
    if (!/^\/samples\/[\w-]+\.mp4$/.test(file)) throw Error("仅支持本机素材。");
    const response = await fetch(file, { signal });
    if (!response.ok) throw Error("无法读取本机示例。");
    file = await response.blob();
  }
  if (!(file instanceof Blob)) throw Error("请先导入视频文件。");
  check(signal);
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw Error("此视频编码暂不支持逐帧解码。请改用 H.264 MP4 或连续图片。");
    const w = await track.getDisplayWidth(),
      h = await track.getDisplayHeight(),
      [width, height] = limit(w, h);
    const samples = new EncodedPacketSink(track),
      times = [];
    for await (const p of samples.packets(undefined, undefined, { metadataOnly: true })) {
      check(signal);
      if (p.timestamp < 0 && p.timestamp + p.duration <= 1e-7) continue;
      times.push(p.timestamp);
      if (times.length % 4096 === 0) {
        progress(times.length);
        await new Promise((r) => setTimeout(r, 0));
      }
      if (times.length > 3600000) throw Error("超过 360 万帧，请先截取需要研究的时段。");
    }
    const pts = indexTimes(times);
    const sink = new CanvasSink(track, { width, height, fit: "fill" });
    const target = (i) => pts[i] + Math.min(0.0005, ((pts[i + 1] ?? pts[i] + 0.004) - pts[i]) * 0.25);
    const match = (sample, i) =>
      sample && Math.abs(sample.timestamp - pts[i]) < 0.000002 && atTime(pts, sample.timestamp) === i;
    async function get(i, signal) {
      check(signal);
      const sample = await sink.getCanvas(target(i));
      check(signal);
      if (match(sample, i)) return sample.canvas;
      // Some files use a long GOP or unusually rounded timestamps. A mismatched frame is never labelled as exact.
      const start = pts[Math.max(0, i - 2)] - 0.000001;
      for await (const frame of sink.canvases(start, pts[i] + 0.000002)) {
        check(signal);
        if (match(frame, i)) return frame.canvas;
      }
      throw Error("第 " + (i + 1) + " 帧返回的时间戳不符，已停止，未将相邻画面冒充此帧。");
    }
    async function* run(a, b, signal) {
      let i = a;
      const stop = b + 1 < pts.length ? pts[b] + (pts[b + 1] - pts[b]) * 0.5 : undefined;
      for await (const frame of sink.canvases(pts[a] - 0.000001, stop)) {
        check(signal);
        if (frame.timestamp < pts[a] - 0.000002) continue;
        if (i > b) break;
        if (!match(frame, i)) throw Error("第 " + (i + 1) + " 帧的显示时间戳不符，扫描已停止。");
        yield { i: i++, c: frame.canvas };
        if (i > b) break;
      }
    }
    check(signal);
    return finish(
      pts,
      get,
      run,
      () => input.dispose(),
      source.compat ? "转换副本 · 逐帧" : "视频 · 逐帧",
      w + " × " + h + (w !== width ? " · 预览缩放" : "") + "  /  按显示时间戳定位",
    );
  } catch (e) {
    input.dispose();
    throw e;
  }
}
