"use strict";
const $ = (id) => document.getElementById(id),
  project = document.body.dataset.project;
const screenEl = $("screen"),
  g = screenEl.getContext("2d"),
  W = 1320,
  H = 730;
const graph = document.createElement("canvas");
graph.width = W;
graph.height = H;
const base = graph.getContext("2d");
const pct = (x) => (Number.isFinite(x) ? Math.round(x * 100) + "%" : "—"),
  fix = (x) => (Number.isFinite(x) ? x.toFixed(1) : "—");
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)),
  pad = (n) => String(n).padStart(2, "0");
const logical = (p) => [view.x + p[0] * view.w, view.y + p[1] * view.h];
let view = { x: 0, y: 0, w: W, h: H },
  seq = [],
  cursor = 0,
  selected = 0,
  local = false,
  playing = null,
  worker = null,
  pending = null,
  busy = false,
  epoch = 0,
  flags = [],
  reviews = {},
  reviewKey = "",
  warming = true,
  showBoxes = true;
const maxFiles = { "01": 90, "06": 12, "08": 24 }[project];
function warn(t = "") {
  $("alert").hidden = !t;
  $("alert").textContent = t;
}
function setPressed(id, val) {
  $(id)?.setAttribute("aria-pressed", String(val));
}
function stat(labels) {
  $("stats").innerHTML = labels
    .map(
      ([title, value, color]) =>
        '<div class="stat"><small>' +
        title +
        "</small><strong" +
        (color ? ' style="color:' + color + '"' : "") +
        ">" +
        value +
        "</strong></div>",
    )
    .join("");
}
function data(label, value) {
  return (
    '<div class="data"><span>' +
    label +
    "</span><strong>" +
    value +
    "</strong></div>"
  );
}
function grid(ctx, ink = "#163438", line = "#ffffff0b") {
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let x = 0; x < W; x += 55) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
  }
  for (let y = 0; y < H; y += 55) {
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();
}
function label(
  ctx,
  text,
  x,
  y,
  color = "#f3faf6",
  bg = "#163339df",
  size = 22,
) {
  ctx.save();
  ctx.font = "550 " + size + "px system-ui";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 26,
    h = size + 16;
  x = clamp(x, 6, W - w - 6);
  y = clamp(y, 6, H - h - 6);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, x + 13, y + h / 2);
  ctx.restore();
}
function box(rect, caption, color = "#ffd28d", strong = false) {
  const [x, y] = logical(rect),
    w = (rect[2] - rect[0]) * view.w,
    h = (rect[3] - rect[1]) * view.h;
  g.save();
  g.strokeStyle = color;
  g.lineWidth = strong ? 5 : 2.4;
  g.strokeRect(x, y, w, h);
  if (caption)
    label(g, caption, x, y > 48 ? y - 43 : y + 5, "#112c38", color, 21);
  g.restore();
}
function imageBackground() {
  const img = seq[cursor]?.thumb;
  view = { x: 0, y: 0, w: W, h: H };
  if (!img) {
    grid(base);
    return false;
  }
  base.fillStyle = "#132232";
  base.fillRect(0, 0, W, H);
  const scale = Math.min(W / img.width, H / img.height),
    w = scale * img.width,
    h = scale * img.height;
  view = { x: (W - w) / 2, y: (H - h) / 2, w, h };
  base.drawImage(img, view.x, view.y, w, h);
  return true;
}
function point(e) {
  const b = screenEl.getBoundingClientRect();
  return [
    clamp((((e.clientX - b.left) * W) / b.width - view.x) / view.w),
    clamp((((e.clientY - b.top) * H) / b.height - view.y) / view.h),
  ];
}
function halt() {
  clearInterval(playing);
  playing = null;
  $("play").textContent =
    project === "06" && !local
      ? "切换示意"
      : project === "08"
        ? "更换演练"
        : "播放序列";
}
function change(i) {
  if (!seq.length) return;
  cursor = clamp(i, 0, seq.length - 1);
  selected = 0;
  draw();
}
function togglePlay() {
  if (playing) {
    halt();
    return;
  }
  if (seq.length < 2) return;
  if (cursor >= seq.length - 1) change(0);
  $("play").textContent = "暂停";
  playing = setInterval(
    () => {
      change(cursor + 1);
      if (cursor >= seq.length - 1) halt();
    },
    project === "01" ? 300 : 1000,
  );
}
function listing(entries, empty, key) {
  flags = entries;
  reviewKey = key || "frame-" + cursor;
  $("rows").innerHTML = entries.length
    ? entries
        .map(
          (a, i) =>
            '<button class="row ' +
            (a.key === key ? "sel" : "") +
            '" data-entry="' +
            i +
            '"><small>' +
            a.when +
            "</small><span>" +
            a.title +
            '</span><span class="badge">' +
            (reviews[a.key]?.decision || a.detail || "待复核") +
            "</span></button>",
        )
        .join("")
    : '<p class="empty">' + empty + "</p>";
  $("verdict").value = reviews[reviewKey]?.decision || "待复核";
  $("saved").textContent = reviews[reviewKey] ? "已记录本次意见" : "";
  $("save").disabled = !seq.length || seq[cursor].waiting === true;
  $("export").disabled = $("save").disabled;
}
function stamp() {
  const item = seq[cursor];
  $("source").textContent = local ? "本机图片" : "图形演练";
  $("source").classList.toggle("local", local);
  $("meta").textContent = item?.waiting
    ? "未分析"
    : local
      ? item.width + " × " + item.height + " · 推理 " + item.ms + " ms"
      : "预设数据 · 非模型输出";
  $("slider").max = Math.max(0, seq.length - 1);
  $("slider").value = cursor;
  $("pos").textContent = seq.length
    ? pad(cursor + 1) + " / " + pad(seq.length)
    : "—";
  $("back").disabled = cursor === 0;
  $("next").disabled = cursor >= seq.length - 1;
  $("slider").disabled = seq.length < 2;
  $("play").disabled = seq.length < 2 && project !== "06";
  $("pick").disabled = busy;
}
function draw() {
  if (!seq.length) return;
  if (!playing)
    $("play").textContent =
      project === "06" && !local
        ? "切换示意"
        : project === "08"
          ? "更换演练"
          : "播放序列";
  stamp();
  imageBackground();
  paint();
}
function release(array) {
  for (const a of array) {
    a.thumb?.close?.();
  }
}
function replaceSeries(next, isLocal = false, start = 0) {
  halt();
  release(seq);
  seq = next;
  local = isLocal;
  cursor = start;
  selected = 0;
  reviews = {};
  flags = [];
  warn();
  rebuild();
  draw();
}
function stopWorker() {
  epoch++;
  worker?.terminate();
  worker = null;
  warming = true;
  if (pending) pending.reject(new Error("已停止分析，本组未写入。"));
  pending = null;
  loading(false);
}
function loading(value) {
  busy = value;
  $("loader").hidden = !busy;
  for (const id of [
    "pick",
    "sample",
    "tiles",
    "apply",
    "activate",
    "area",
    "step",
    "yellow",
    "orange",
    "red",
    "threshold",
    "duration",
    "camera",
    "replay",
    "play",
    "clear",
  ])
    if ($(id)) $(id).disabled = busy;
  if (!busy && seq.length) {
    stamp();
    if (typeof gate === "function") gate();
  }
}
function infer(img, opts, stamp) {
  if (!worker) {
    worker = new Worker("./engine.js");
    worker.onmessage = ({ data }) => {
      if (data.progress) {
        $("info").textContent = stampText + "　" + data.progress;
        return;
      }
      const p = pending;
      pending = null;
      if (data.error) p?.reject(new Error(data.error));
      else {
        warming = false;
        p?.resolve(data.res);
      }
    };
    worker.onerror = () => {
      pending?.reject(new Error("识别组件未启动，请使用新版 Chrome 或 Edge。"));
      pending = null;
      worker?.terminate();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    worker.postMessage({ img, opts }, [img]);
  });
}
let stampText = "";
function checkFiles(files) {
  if (!files.length || files.length > maxFiles)
    throw Error("一次请选择 1 至 " + maxFiles + " 张静态图片。");
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > 320 * 1024 * 1024) throw Error("本组超过 320 MB，请拆成多组。");
  for (const f of files)
    if (
      !/^image\/(png|jpeg|webp)$/.test(f.type) ||
      !f.size ||
      f.size > 12 * 1024 * 1024
    )
      throw Error(
        "请选择完整的 JPEG、PNG 或 WebP 静态图片，单张不超过 12 MB。",
      );
}
async function validateStatic(file) {
  const buf = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
  const head = String.fromCharCode(...buf.slice(0, 16));
  const animated =
    (file.type === "image/png" &&
      new TextDecoder("latin1").decode(buf).includes("acTL")) ||
    (head.startsWith("RIFF") && head.endsWith("VP8X") && Boolean(buf[20] & 2));
  if (animated) throw Error("不接受动画，请改用静态图片序列。");
}
async function preview(img) {
  const resize = Math.min(
    1,
    (project === "06" ? 2600 : 1280) / Math.max(img.width, img.height),
  );
  return await createImageBitmap(img, {
    resizeWidth: Math.max(1, Math.round(img.width * resize)),
    resizeHeight: Math.max(1, Math.round(img.height * resize)),
    resizeQuality: "high",
  });
}
async function hashStill(thumb, file) {
  const pix = document.createElement("canvas");
  pix.width = 40;
  pix.height = 30;
  const ctx = pix.getContext("2d");
  ctx.drawImage(thumb, 0, 0, 40, 30);
  const raw = ctx.getImageData(0, 0, 40, 30).data;
  const luma = [];
  for (let i = 0; i < raw.length; i += 4)
    luma.push(
      Math.round(0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2]),
    );
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
  );
  return {
    preview: luma,
    fingerprint: [...bytes]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join(""),
  };
}
async function processFiles(list) {
  if (busy) return;
  warn();
  halt();
  const files = Array.from(list).sort((a, b) =>
    a.name.localeCompare(b.name, "zh", { numeric: true }),
  );
  const id = ++epoch,
    output = [];
  try {
    checkFiles(files);
    if (typeof validate === "function") validate();
    if (typeof allowed === "function" && !allowed())
      throw new Error("请先手动开启值班时段。");
    if (!window.isSecureContext || !window.OffscreenCanvas)
      throw Error("请使用 HTTPS 和支持离屏画布的新版浏览器。");
    loading(true);
    $("meter").removeAttribute("value");
    for (const [i, file] of files.entries()) {
      stampText = "第 " + (i + 1) + " / " + files.length + " 张";
      $("info").textContent = stampText + "　读取图片…";
      await validateStatic(file);
      let img = await createImageBitmap(file);
      if (
        Math.min(img.width, img.height) < 64 ||
        img.width * img.height > 24000000
      ) {
        img.close();
        throw Error("图片短边至少 64 像素，最多 2400 万像素。");
      }
      const thumb = await preview(img);
      const extra = project === "08" ? await hashStill(thumb, file) : {};
      if (epoch !== id) {
        thumb.close();
        img.close();
        return;
      }
      const res = await infer(img, { tiles: !!$("tiles")?.checked }, stampText);
      if (epoch !== id) {
        thumb.close();
        return;
      }
      output.push({ ...res, thumb, ...extra });
      $("meter").max = files.length;
      $("meter").value = i + 1;
      if (typeof allowed === "function" && !allowed())
        throw Error("值班时段已结束，本次结果未写入。");
    }
    if (epoch === id) {
      replaceSeries(output, true, 0);
      if (typeof afterFiles === "function") afterFiles();
    }
  } catch (e) {
    if (seq !== output) release(output);
    if (id === epoch)
      warn(
        "未完成分析。" +
          (e.message || "请核对图片格式与网络。") +
          " 原有记录保持不变。",
      );
  } finally {
    if (id === epoch) loading(false);
  }
}
function exportReport() {
  const out = {
    project,
    version: "web-1",
    input: local ? "local-static-images" : "simulated-observations",
    generated: new Date().toISOString(),
    description: "仅供人工复核。未包含图片、文件名和身份信息。",
    review: reviews,
    ...report(),
  };
  const a = document.createElement("a");
  a.download = "review-" + project + "-" + Date.now() + ".json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 6000);
}
function boot() {
  $("pick").onclick = () => $("files").click();
  $("files").onchange = (e) => {
    let files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    if (typeof chosen === "function") chosen(files);
    else processFiles(files);
  };
  $("sample").onclick = () => {
    if (!busy) demo();
  };
  $("slider").oninput = (e) => {
    halt();
    change(+e.target.value);
  };
  $("back").onclick = () => {
    halt();
    change(cursor - 1);
  };
  $("next").onclick = () => {
    halt();
    change(cursor + 1);
  };
  $("play").onclick = togglePlay;
  $("cancel").onclick = () => {
    stopWorker();
    warn("已停止，未写入本组结果。");
  };
  if ($("boxswitch"))
    $("boxswitch").onclick = () => {
      showBoxes = !showBoxes;
      setPressed("boxswitch", showBoxes);
      draw();
    };
  $("rows").onclick = (e) => {
    const row = e.target.closest("button[data-entry]");
    if (!row) return;
    halt();
    const a = flags[+row.dataset.entry];
    cursor = a.index;
    selected = a.slot ?? 0;
    draw();
  };
  $("save").onclick = () => {
    if ($("save").disabled) return;
    const decision = $("verdict").value;
    reviews[reviewKey] = { decision, at: new Date().toISOString() };
    draw();
    $("saved").textContent = "已记录 · " + decision;
  };
  $("export").onclick = exportReport;
  $("clear").onclick = () => $("confirm").showModal();
  $("confirm").onclose = () => {
    if ($("confirm").returnValue === "ok") {
      stopWorker();
      if (typeof resetDuty === "function") resetDuty();
      demo();
      warn("已清空本机图片和复核记录，当前显示图形演练。");
    }
  };
  init();
  demo();
}

// The public build uses the same geometry, hysteresis and prediction code as the desktop release.
const stages = ["蓝", "黄", "橙", "红"],
  colors = ["#2674c3", "#916600", "#bf5612", "#b62e27"];
const defaults = () => ({
  zone: [
    [0.07, 0.18],
    [0.93, 0.18],
    [0.93, 0.9],
    [0.07, 0.9],
  ],
  line: [
    [0.34, 0.89],
    [0.34, 0.18],
  ],
  area: 100,
  cuts: [8, 13, 18],
  step: 0.5,
});
let conf = defaults(),
  drawing = "",
  dots = [],
  analysis = [],
  events = [],
  heat = true,
  net = null;
function demo() {
  drawing = "";
  dots = [];
  const frames = Array.from({ length: 90 }, (_, i) => {
    const boxes = [];
    for (let j = 0; j < 11; j++) {
      const x = 0.49 + (j % 4) * 0.093 + 0.014 * Math.sin(i / 7 + j * 2),
        y = 0.33 + Math.floor(j / 4) * 0.19 + 0.023 * Math.cos(i / 8 + j * 1.6);
      boxes.push([x - 0.022, y - 0.12, x + 0.022, y, 0.91]);
    }
    for (let j = 0; j < 18; j++) {
      const x =
        j % 4 === 3 ? 0.97 - 0.018 * (i - j * 4) : -0.06 + 0.018 * (i - j * 4);
      const y = 0.27 + (j % 5) * 0.14 + 0.015 * Math.sin(i / 4 + j);
      if (x > 0.02 && x < 0.98)
        boxes.push([x - 0.023, y - 0.119, x + 0.023, y, 0.93]);
    }
    return { boxes, width: W, height: H };
  });
  replaceSeries(frames, false, 72);
}
function validate() {
  const cuts = ["yellow", "orange", "red"].map((k) => Number($(k).value));
  const step = Number($("step").value),
    area = Number($("area").value);
  if (!(
    cuts[0] > 0 &&
    cuts[1] > cuts[0] &&
    cuts[2] > cuts[1] &&
    cuts[2] <= 100000 &&
    area >= 1 &&
    area <= 100000 &&
    step >= 0.1 &&
    step <= 12
  ))
    throw Error("请检查面积、间隔与递增的三档阈值。");
  conf = { ...conf, cuts, area, step };
}
function rebuild() {
  drawing = "";
  dots = [];
  const analyzer = new Tide.Analyzer({
    threshold: 0.3,
    confirm: 2,
    hold: 2,
    dwell: 90,
    gap: 1,
    zones: [
      {
        id: "area",
        name: "观察区",
        poly: conf.zone,
        area: conf.area,
        cuts: conf.cuts,
        example: !local,
      },
    ],
    lines: [{ id: "gate", zone: "area", points: conf.line, name: "出入口" }],
  });
  analysis = seq.map((o, i) => {
    const at = i * conf.step,
      res = analyzer.push({ ...o, mode: "body", single: o.boxes }, at, {
        still: seq.length === 1,
        photoSeries: true,
      });
    return {
      t: +at.toFixed(2),
      ...res.regions[0],
      ...analyzer.lines.get("gate"),
      objects: res.objects,
      issued: res.issued,
    };
  });
  events = analysis
    .flatMap((a, index) =>
      a.issued
        .filter((v) => v.kind === "level")
        .map((v) => ({
          key: "warn-" + index,
          index,
          when: fix(a.t) + " 秒",
          title: v.info.replace("演示 · ", ""),
          detail: stages[v.level] + "级",
        })),
    )
    .reverse();
  net = analysis.at(-1);
}
function path(pts, line, fill = false) {
  if (!pts.length) return;
  g.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = logical(p);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  if (fill) {
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }
  g.lineWidth = 3;
  g.strokeStyle = line;
  g.stroke();
}
function paint() {
  const a = analysis[cursor];
  if (!local) {
    grid(base, "#142e36", "#37505a65");
    base.lineWidth = 1.8;
    base.strokeStyle = "#66828c77";
    base.fillStyle = "#233f48";
    for (const n of [0, 1])
      for (let j = 0; j < 8; j++) {
        const x = j * 175 - 28,
          y = n ? 687 : -30;
        base.beginPath();
        base.roundRect(x, y, 155, 94, 9);
        base.fill();
        base.stroke();
      }
    label(base, "A　/　平面示意", 26, 24, "#cfede1", "#1a4549", 21);
  }
  g.drawImage(graph, 0, 0);
  path(conf.zone, "#88e2bf", "#6bd9ad14");
  if (heat) {
    for (const o of a.objects) {
      const [x, y] = logical([o.x, o.y]),
        r = 105;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, "#ffb72baa");
      grad.addColorStop(0.42, "#7ac99772");
      grad.addColorStop(1, "#38bfb000");
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  g.setLineDash([14, 9]);
  path(conf.line, "#f6cc7e");
  g.setLineDash([]);
  const [p, q] = conf.line.map(logical);
  const ang = Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2;
  g.save();
  g.translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  g.rotate(ang);
  g.lineWidth = 5;
  g.strokeStyle = "#ffe1a0";
  g.beginPath();
  g.moveTo(-27, 0);
  g.lineTo(32, 0);
  g.lineTo(19, -11);
  g.moveTo(32, 0);
  g.lineTo(19, 11);
  g.stroke();
  g.restore();
  label(g, "进向", q[0] - 37, q[1] - 45, "#2b3637", "#ffe2a8");
  for (const o of a.objects) {
    const [x, y] = logical([o.x, o.y]),
      inside = Tide.inside([o.x, o.y], conf.zone);
    const c = inside ? "#bcffde" : "#c0cbd0";
    if (local) box([o.l, o.u, o.r, o.b], "", c);
    g.beginPath();
    g.arc(x, y, local ? 5 : 12, 0, 2 * Math.PI);
    g.fillStyle = c;
    g.fill();
    g.strokeStyle = "#16433d";
    g.lineWidth = 3;
    g.stroke();
  }
  path(dots, "#fef1ab");
  for (const d of dots) {
    g.beginPath();
    g.arc(...logical(d), 8, 0, Math.PI * 2);
    g.fillStyle = "#ffda81";
    g.fill();
  }
  screenEl.classList.toggle("drawing", !!drawing);
  label(
    g,
    fix(a.t) + " s　·　" + a.n + " 人",
    W - 237,
    22,
    "white",
    "#102831c9",
  );
  stat([
    ["区域人数", a.n],
    ["进入 / 离开", seq.length === 1 ? "—" : a.plus + " / " + a.minus],
    ["人 / 100 ㎡", fix(a.d)],
    ["当前密度", stages[a.level] + "级", colors[a.level]],
  ]);
  $("hint").innerHTML = drawing
    ? (drawing === "zone"
        ? "依次点击至少三个边界点。"
        : "点击进出线两个端点，箭头即进入方向。") +
      " 已选 " +
      dots.length +
      ' 点。<button id="finishDraw">应用</button><button id="undo">撤销</button><button id="abort">取消</button>'
    : (local ? "按人体框底边中点计数。" : "预设点位示范客流变化。") +
      " 箭头为进向，峰值 " +
      a.peak +
      " 人。连续超过阈值 2 秒记录预警。";
  const pred = a.pred;
  $("prediction").innerHTML = pred
    ? "<b>" +
      pred.points.at(-1)[0] +
      " 人</b> 第 10 分钟估计<br>参考区间 " +
      pred.points.at(-1)[1] +
      " – " +
      pred.points.at(-1)[2] +
      " 人"
    : "连续观测至少 30 秒后显示预测。";
  const top = pred ? Math.max(...pred.points.map((p) => p[0]), 1) : 1;
  $("chart").innerHTML = pred
    ? pred.points
        .map(
          (p, i) =>
            '<span class="bar" title="参考区间 ' +
            p[1] +
            "–" +
            p[2] +
            '">' +
            p[0] +
            '<i style="height:' +
            Math.max(2, (p[0] * 56) / top) +
            'px"></i>+' +
            (i + 1) +
            "</span>",
        )
        .join("")
    : "";
  listing(
    events,
    seq.length === 1
      ? "当前是单图，仅显示瞬时密度。"
      : "本组尚无持续越级事件。",
    events.find((r) => r.index === cursor)?.key || "frame-" + cursor,
  );
}
function report() {
  return {
    settings: conf,
    observations: analysis.map(
      ({ t, n, d, level, plus, minus, peak, alert, pred }, i) => ({
        t,
        n,
        d,
        level: stages[level],
        plus,
        minus,
        peak,
        confirmed: seq.length === 1 ? null : alert,
        forecast: pred?.points || null,
        ms: seq[i].ms,
      }),
    ),
    events,
  };
}
function init() {
  function edit(mode) {
    halt();
    warn();
    dots = [];
    drawing = mode;
    draw();
  }
  function apply() {
    try {
      validate();
      rebuild();
      reviews = {};
      warn();
      drawing = "";
      dots = [];
      draw();
    } catch (e) {
      warn(e.message);
    }
  }
  $("heat").onclick = () => {
    heat = !heat;
    setPressed("heat", heat);
    draw();
  };
  $("roi").onclick = () => edit("zone");
  $("cross").onclick = () => edit("line");
  $("apply").onclick = apply;
  $("restore").onclick = () => {
    const d = defaults();
    conf.zone = d.zone;
    conf.line = d.line;
    apply();
  };
  $("hint").onclick = (e) => {
    if (e.target.id === "abort") edit("");
    else if (e.target.id === "undo") {
      dots.pop();
      draw();
    } else if (e.target.id === "finishDraw") {
      if (
        (drawing === "zone" && !Tide.validPolygon(dots)) ||
        (drawing === "line" &&
          (dots.length !== 2 ||
            Math.hypot(dots[0][0] - dots[1][0], dots[0][1] - dots[1][1]) <
              0.03))
      )
        return warn("区域应闭合且互不交叉，进出线应有两个不同端点。");
      try {
        validate();
        conf[drawing] = dots.map((p) => [...p]);
        apply();
      } catch (err) {
        warn(err.message);
      }
    }
  };
  screenEl.onclick = (e) => {
    if (!drawing) return;
    if (dots.length < (drawing === "line" ? 2 : 18)) dots.push(point(e));
    draw();
  };
}

boot();
