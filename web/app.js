"use strict";
const $ = (id) => document.getElementById(id),
  el = (tag, cls) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  };
const { Analyzer, inside, area, solveQuad, mapGround, zoneArea, validPolygon, clamp, med, colorLevel } = Tide;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const num = (n, k = 1) => (Number.isFinite(n) ? Number(n.toFixed(k)) : "—"),
  z2 = (n) => String(n).padStart(2, "0");
const fmt = (t) =>
  !Number.isFinite(t)
    ? "—"
    : (t >= 3600 ? z2(Math.floor(t / 3600)) + ":" : "") +
      z2(Math.floor(t / 60) % 60) +
      ":" +
      z2(Math.floor(t) % 60);
const short = (t) => fmt(t) + "." + (Math.floor(Math.max(0, t) * 10 + 1e-5) % 10);
const wall = () => performance.now() / 1000,
  sleepTick = (n) => new Promise((r) => setTimeout(r, n));
const levelNames = ["蓝色", "黄色", "橙色", "红色"],
  levelColors = ["#65b6ff", "#ffe16b", "#ff9850", "#ff696e"];
const zoneColors = ["#6ce9cb", "#73bdff", "#ffc177", "#c7a2ff", "#fa92bd", "#85e5fe"];
const v = $("player"),
  d = $("dialog"),
  overlay = $("mask"),
  g = overlay.getContext("2d"),
  photo = $("still"),
  frame = $("frame"),
  stage = $("stage");
let uid = 1;
const zone = (name, poly = null) => ({
  name,
  id: "Z" + uid++,
  poly,
  area: 100,
  cuts: [4, 7, 10],
  example: true,
  color: zoneColors[0],
});
const gate = (name, points) => ({ name, id: "L" + uid++, points, flip: false, zone: null });
function initial() {
  const z = zone("全画面"),
    l = gate("入口 1", [
      [0.5, 1],
      [0.5, 0],
    ]);
  return { zones: [z], lines: [l], cal: null, hold: 2, dwell: 15, confirm: 2, gap: 0.9, threshold: 0 };
}
const modes = {
  motion: "动态估算",
  still: "多尺度精查",
  height: "高位俯拍",
  fast: "全图高速",
  far: "远景增强",
  head: "遮挡优先",
  "head-far": "密集精查",
  crowd: "街景快检",
};
const modeInfo = {
  motion: "视频默认 · 自动判断近垂直俯拍",
  still: "图片默认 · 增加头部点和局部放大",
  height: "实验 · 仅用于接近垂直的俯拍",
  fast: "全图人体 · 优先跟上快速移动",
  far: "分区人体 · 放大远景复查",
  head: "全图头部 · 身体相互遮挡",
  "head-far": "分区头部 · 适合暂停或慢放",
  crowd: "独立人体模型 · 街景与局部遮挡",
};
const integrated = (k) => ["motion", "still", "height"].includes(k);
const kindName = {
  video: "本地视频",
  demo: "实拍示例",
  camera: "摄像头",
  photo: "单张图片",
  seq: "连续图片",
  folder: "目录接收",
  empty: "未选择",
};
let cfg = initial(),
  engine = new Analyzer(cfg),
  zId = cfg.zones[0].id,
  lId = cfg.lines[0].id;
const selected = () => cfg.zones.find((e) => e.id === zId) || cfg.zones[0],
  selectedLine = () => cfg.lines.find((e) => e.id === lId) || cfg.lines[0];
let media = { type: "empty", title: "未选择素材" },
  settingsTab = "zone",
  drawMode = null;
let mode = "motion",
  fpsTarget = 10,
  interval = 0.25,
  rate = 1,
  resolution = 1920,
  ready = false,
  server = null,
  reqToken = 0,
  working = false,
  controller = null;
let playing = false,
  seeking = false,
  lastStart = -1,
  lastStamp = -1,
  detSamples = [],
  lag = 0,
  stats = [],
  cached = null,
  seqIndex = 0,
  seqTimer = null;
let clock0 = 0,
  hiddenPause = false,
  stillValid = false,
  frameSize = [16, 9],
  liveTrack = null,
  watchTimer = null,
  folderKey = 0,
  videoKey = 0,
  currentFile = null,
  screenZoom = 1;
const cadence = new FlowTools.Cadence();
let lastAudit = -Infinity;
let priorSample = null,
  decodeError = false,
  endPending = false,
  seqEpoch = 0;
const isVid = () => ["video", "demo"].includes(media.type);
const isLive = () => ["camera", "folder"].includes(media.type);
const isImage = () => ["photo", "seq", "folder"].includes(media.type);
const isSeq = () => media.type === "seq";
const nowTime = () =>
  isVid()
    ? v.currentTime
    : media.type === "camera"
      ? Math.max(0, wall() - clock0)
      : media.type === "folder"
        ? engine.latest?.at || 0
        : isSeq()
          ? media.times[seqIndex] || 0
          : 0;
let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3200);
}
function notice(text = "") {
  $("noticeText").textContent = text;
  $("notice").hidden = !text;
}
function loading(text = "") {
  $("loader").hidden = !text;
  $("loadText").textContent = text;
}
function button(label, id, cls = "mini", more = "") {
  return `<button type="button" data-action="${id}" class="${cls}" ${more}>${label}</button>`;
}
function bind(root, actions) {
  root.querySelectorAll("[data-action]").forEach(
    (b) =>
      (b.onclick = () => {
        const f = actions[b.dataset.action];
        if (f) f(b);
      }),
  );
}
function modal(title, body, wide = false) {
  if (d.open) {
    let old = d.querySelector("video");
    if (old) {
      old.pause();
      old.removeAttribute("src");
      old.load();
    }
  }
  d.className = wide ? "wide" : "";
  d.innerHTML = `<div class="row top between"><h2>${esc(title)}</h2><button type="button" id="closeDlg" class="mini">关闭 ×</button></div>${body}`;
  $("closeDlg").onclick = () => d.close();
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}
d.onclose = () => {
  if (d.open) return;
  let m = d.querySelector("video");
  if (m) {
    m.pause();
    m.removeAttribute("src");
    m.load();
  }
  d.innerHTML = "";
};
function hint(txt) {
  let m = $("formHint");
  if (m) m.textContent = txt;
  else toast(txt);
}
function yesNo(title, text, label, yes, no = null) {
  modal(
    title,
    `<p>${esc(text)}</p><div class="row actions">${button("取消", "no", "")}${button(label, "yes", "primary")}</div>`,
  );
  bind(d, {
    no: () => {
      d.close();
      no?.();
    },
    yes: () => {
      d.close();
      yes();
    },
  });
}
function setSize(w, h) {
  if (!w || !h) return;
  frameSize = [w, h];
  const k = Math.min(stage.clientWidth / w, stage.clientHeight / h);
  frame.style.width = Math.round(w * k) + "px";
  frame.style.height = Math.round(h * k) + "px";
  let s = Math.min(2000 / w, 1450 / h);
  overlay.width = Math.max(1, Math.round(w * s));
  overlay.height = Math.max(1, Math.round(h * s));
  drawOverlay();
}
function resetSession() {
  window.FrameReview?.segment();
  cadence.reset();
  lastAudit = -Infinity;
  window.WatchChat?.reset();
  reqToken++;
  priorSample = null;
  controller?.abort();
  controller = null;
  working = false;
  lastStamp = -1;
  lastStart = -1;
  detSamples = [];
  stats = [];
  lag = 0;
  cached = null;
  endPending = false;
  engine = new Analyzer(cfg);
  updateUI();
  drawOverlay();
}
function stopCamera() {
  if (liveTrack) {
    let stream = liveTrack;
    liveTrack = null;
    stream.getTracks().forEach((t) => t.stop());
  }
  v.srcObject = null;
}
function pause() {
  playing = false;
  v.pause();
  if (seqTimer) clearTimeout(seqTimer);
  seqTimer = null;
  seqEpoch++;
  syncPlayer();
}
function resetSource(wipe = true) {
  window.LocalHistory?.source();
  window.FrameReview?.reset();
  videoKey++;
  pause();
  stopCamera();
  folderKey++;
  clearTimeout(watchTimer);
  watchTimer = null;
  if (media.url?.startsWith("blob:")) URL.revokeObjectURL(media.url);
  v.removeAttribute("src");
  v.load();
  v.hidden = true;
  photo.width = 1;
  photo.height = 1;
  photo.hidden = true;
  media = { type: "empty", title: "未选择素材" };
  seqIndex = 0;
  seeking = false;
  stillValid = false;
  decodeError = false;
  currentFile = null;
  endDraw(false);
  loading();
  notice();
  $("empty").hidden = false;
  $("empty").querySelector("h2").textContent = "拖入视频、单图或连续图片";
  $("credit").textContent = "仅本机处理 · 不上传云端 · 结果仅供人工复核";
  $("source").textContent = media.title;
  $("sourceType").textContent = kindName.empty;
  if (wipe) {
    cfg = initial();
    zId = cfg.zones[0].id;
    lId = cfg.lines[0].id;
  }
  settingsTab = "zone";
  $("filter").value = "all";
  resetSession();
  showSettings();
  syncPlayer();
}
function setSource(m) {
  media = m;
  mode =
    media.type === "photo" && server?.enhanced?.still
      ? "still"
      : server?.enhanced?.motion
        ? "motion"
        : server?.crowd
          ? "crowd"
          : "far";
  $("source").textContent = m.title;
  $("source").title = m.title;
  $("sourceType").textContent = kindName[m.type];
  $("empty").hidden = true;
  $("credit").textContent = m.credit || "仅本机处理 · 不上传云端 · 无人脸或身份比对 · 所有结果需人工复核";
  v.hidden = isImage();
  photo.hidden = !isImage();
  if (isVid()) {
    $("seek").step = ".01";
    $("seek").max = 1;
  }
  $("filter").value = "all";
  showSettings();
  syncPlayer();
}
function safeChange(cb) {
  if (
    window.FrameReview?.hasRecords() ||
    playing ||
    engine.events.some((e) => e.review !== "待复核") ||
    engine.nframes >= 4 ||
    isLive()
  ) {
    if (!isLive()) pause();
    yesNo(
      "切换素材并重新计数？",
      "当前片段的统计、研究帧和复核记录将清空。如需保留，请先打开“值班报告”导出。原文件不会改变。",
      "继续切换",
      cb,
    );
  } else cb();
}
function clockReset() {
  cadence.reset(engine.last);
  detSamples = [];
  lastStart = -1;
  lag = 0;
}
function syncPlayer() {
  window.WatchChat?.tick();
  let live = isLive(),
    disable =
      live || media.type === "empty" || media.type === "photo" || media.type === "stopped" || !!drawMode;
  $("review").disabled = !stillValid || !!drawMode || !(isVid() || isSeq() || media.type === "photo");
  $("review").hidden = live || media.type === "stopped";
  $("play").disabled =
    $("restart").disabled =
    $("stepper").disabled =
    $("seek").disabled =
    $("speed").disabled =
      disable;
  $("play").innerHTML = `<svg><use href="#${playing ? "pause" : "run"}"/></svg>`;
  $("play").setAttribute("aria-label", playing ? "暂停" : "播放");
  $("stopCam").hidden = !live;
  $("stopCam").textContent = media.type === "folder" ? "停止接收" : "关闭摄像头";
  $("playLabel").textContent = drawMode
    ? "标定中"
    : media.type === "camera"
      ? "相机实时"
      : media.type === "folder"
        ? "持续接收"
        : playing
          ? "检测中"
          : media.type === "photo"
            ? "图片"
            : v.ended && isVid()
              ? "已结束"
              : "已暂停";
  $("osd").classList.toggle("playing", playing || live);
  $("osd").hidden = media.type === "empty";
  $("modeLabel").textContent = engine.latest?.estimate?.autoHeight ? "动态 · 自动俯拍" : modes[mode];
  $("zoom").disabled = !stillValid;
  $("manual").disabled = !engine.latest;
  if (isSeq()) {
    $("seek").max = Math.max(1, media.files.length - 1);
    $("seek").step = 1;
  }
  $("seek").hidden = live || media.type === "photo";
  $("duration").hidden = live || media.type === "photo";
  $("speed").hidden = live || media.type === "photo";
  $("speed").value = String(rate);
  $("osdInfo").textContent =
    media.type === "empty"
      ? ""
      : isImage()
        ? media.type === "photo"
          ? "STILL"
          : seqIndex + 1 + (isSeq() ? "/" + media.files.length : "") + " 帧"
        : media.type === "camera"
          ? "LIVE"
          : short(nowTime());
  renderTime();
}
function renderTime() {
  let t = nowTime();
  $("current").textContent = fmt(t);
  if (isVid() && Number.isFinite(v.duration)) {
    $("duration").textContent = fmt(v.duration);
    $("seek").max = v.duration;
    if (!seeking) $("seek").value = t;
    $("osdInfo").textContent = short(t);
  } else if (isSeq()) {
    $("duration").textContent = fmt(media.times.at(-1));
    if (!seeking) $("seek").value = seqIndex;
  } else $("duration").textContent = "00:00";
}
async function sampleClip(name = "crossing") {
  const choices = {
    crossing: ["涩谷路口 · 远景", "Basile Morin / Wikimedia Commons / CC BY-SA 4.0 · 节选转码，已静音"],
    street: ["夜间路口 · 连续机位", "Gst / Wikimedia Commons / CC BY-SA 3.0 · 已静音转码"],
    walk: ["斑马线 · 行人", "Amada44 / Wikimedia Commons / CC BY-SA 3.0 · 节选转码，已静音"],
  };
  // Only curated files may be selected this way. No URL or file path comes from query parameters.
  let [title, credit] = choices[name];
  await openVideo("/samples/" + name + ".mp4", title, credit);
}
async function openVideo(file, title, credit = "", compat = false) {
  resetSource();
  let key = videoKey,
    url = typeof file === "string" ? file : URL.createObjectURL(file);
  if (typeof file === "string") {
    cfg.zones[0].area = url.includes("walk.mp4") ? 180 : 1200;
    if (url.includes("walk.mp4")) {
      cfg.lines[0].points = [
        [0.5, 1],
        [0.5, 0.78],
      ];
      cfg.lines[0].name = "前景线";
    }
  }
  setSource({ type: typeof file === "string" ? "demo" : "video", title, credit, url, compat, local: file });
  loading("在本机读取视频…");
  v.muted = true;
  v.preload = "auto";
  v.playsInline = true;
  v.playbackRate = rate;
  try {
    await new Promise((ok, bad) => {
      const clean = () => {
        v.removeEventListener("loadeddata", yes);
        v.removeEventListener("error", fail);
        clearTimeout(timer);
      };
      const yes = () => {
          clean();
          ok();
        },
        fail = () => {
          clean();
          bad(new Error("浏览器无法解码此文件"));
        },
        timer = setTimeout(fail, 18000);
      v.addEventListener("loadeddata", yes);
      v.addEventListener("error", fail);
      v.src = url;
      v.load();
    });
    if (key !== videoKey) return;
    if (!v.videoWidth || !Number.isFinite(v.duration)) throw Error("未找到可播放的画面");
    setSize(v.videoWidth, v.videoHeight);
    stillValid = true;
    syncPlayer();
    loading("分析首帧…");
    await capture(v, v.currentTime, true);
    if (key === videoKey) {
      loading();
      syncPlayer();
    }
  } catch (e) {
    if (key !== videoKey) return;
    loading();
    resetSource();
    const ext = title.split(".").pop().toLowerCase();
    if (file instanceof File && !compat && server?.convert && ["mov", "mp4", "m4v", "qt"].includes(ext)) {
      yesNo(
        "此编码需要本机兼容转换",
        "浏览器无法直接播放此文件。可使用 macOS 自带的转换器，仅在本机临时目录中处理所选文件，完成后清理临时文件。原片不变，等待时间取决于片长。",
        "仅在本机转换",
        () => convertFile(file, ext),
      );
    } else notice("未能打开该视频。请尝试标准 H.264 MP4 或更换浏览器。");
  }
}
async function convertFile(f, ext) {
  const key = videoKey;
  loading("正在本机转换手机视频，原文件保持不变…");
  try {
    const r = await fetch("/api/compat?ext=" + ext, {
      method: "POST",
      headers: { "X-Tide-Local": "1" },
      body: f,
    });
    if (!r.ok) throw Error((await r.json()).error);
    let b = await r.blob();
    if (key !== videoKey) return;
    await openVideo(b, f.name + " · 兼容播放", "macOS 本机转换 · 原片未改写", true);
  } catch (e) {
    if (key === videoKey) {
      loading();
      notice("转换未完成。" + e.message);
    }
  }
}
async function openCamera() {
  resetSource();
  let key = videoKey;
  loading("等待浏览器相机授权…");
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Error("请用本机 127.0.0.1 地址打开。");
    let s = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 25 } },
      audio: false,
    });
    if (key !== videoKey || document.hidden) {
      s.getTracks().forEach((t) => t.stop());
      if (key === videoKey) {
        resetSource();
        notice("窗口不可见，已停止相机。");
      }
      return;
    }
    liveTrack = s;
    v.srcObject = s;
    v.muted = true;
    v.playbackRate = 1;
    setSource({ type: "camera", title: "本机相机 · 未录像" });
    s.getVideoTracks()[0].onended = () => {
      if (liveTrack === s) {
        resetSource();
        notice("相机已断开。");
      }
    };
    await v.play();
    if (key !== videoKey) return;
    setSize(v.videoWidth, v.videoHeight);
    clock0 = wall();
    playing = true;
    stillValid = true;
    syncPlayer();
    loading();
    notice("本地实时分析。请保持机位固定，离开页面或点击关闭即停止相机。");
  } catch (e) {
    if (key === videoKey) {
      resetSource();
      notice("无法启动相机。请检查浏览器和系统的相机权限，或改用本地视频。");
    }
  }
}

function inputList(files) {
  if (!ready) return notice("模型尚未准备好。");
  if (!files.length) return;
  let list = [...files],
    movies = list.filter((x) => x.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|qt)$/i.test(x.name));
  if (movies.length && list.length > 1) return notice("每次选择一段视频，或多张连续图片。请勿混选。");
  if (movies.length) {
    safeChange(() => openVideo(movies[0], movies[0].name));
    return;
  }
  if (!list.every((x) => /\.(jpg|jpeg|png|webp|bmp)$/i.test(x.name)))
    return notice("请用 MP4、MOV、WebM 或 JPG、PNG、WebP、BMP 图片。");
  list.sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }));
  if (list.length === 1) return safeChange(() => openImages(list, null, "单张图片"));
  modal(
    list.length === 3 ? "三张独立图片，还是同机位的连续画面？" : "连续图片的时间基准",
    `${list.length === 3 && !isLive() ? '<div class="ring"><b>三张图片分开测</b><p>分别识别、核数和计时，不串联机位。原任务保留。</p><button data-action="separate" class="mini primary">三图独立自测</button></div><h3>同机位连续分析</h3>' : ""}<p>已按文件名自然顺序选中 ${list.length} 张。只使用同一固定机位、同一时段拍摄的连续图片。</p><div class="formrow"><label for="stepTime">相邻图片间隔（秒）</label><input id="stepTime" type="number" step=".01" min=".03" max="600" value="${interval}"></div><label class="formrow">使用文件修改时间差（确认等于采集时间时勾选）<input type="checkbox" id="clockFiles"></label><p class="explain">图像会按顺序全部检测，不会跳过。若推理耗时更长，回放会变慢。打开后将清空旧统计和研究记录，请先保存。</p><p class="warning" id="formHint"></p><div class="actions row">${button("载入图片", "accept", "primary")}</div>`,
  );
  bind(d, {
    separate: () => StillTrial(list),
    accept: () => {
      let step = +$("stepTime").value;
      if (!(step >= 0.03 && step <= 600)) return hint("时间间隔需在 0.03 至 600 秒之间。");
      let times = list.map((x, i) =>
        $("clockFiles").checked ? (x.lastModified - list[0].lastModified) / 1000 : i * step,
      );
      if (times.some((x, i) => i && x <= times[i - 1])) return hint("修改时间并非严格递增，请改用等间隔。");
      interval = step;
      d.close();
      openImages(list, times, "连续图片 · " + list.length + " 帧");
    },
  });
}
async function openImages(files, times, title, credit = "") {
  resetSource();
  setSource({
    type: files.length === 1 ? "photo" : "seq",
    title: files.length === 1 ? files[0].name || title : title,
    credit,
    files,
    times: times || [0],
  });
  await showImage(0, true);
}
async function decodeStill(f, canvas = el("canvas"), key = null) {
  let pic = new Image(),
    link = typeof f === "string" ? f : URL.createObjectURL(f);
  try {
    pic.src = link;
    await pic.decode();
    if (key !== null && videoKey !== key) return null;
    const w = pic.naturalWidth,
      h = pic.naturalHeight;
    if (!w || !h || w * h > 6.4e7 || Math.max(w / h, h / w) > 8)
      throw Error("图片超过 6400 万像素或尺寸无效");
    let scale = Math.min(1, 3000 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d").drawImage(pic, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    if (typeof f !== "string") URL.revokeObjectURL(link);
  }
}
async function readImage(f, key) {
  const canvas = await decodeStill(f, photo, key);
  if (!canvas || key !== videoKey) return false;
  setSize(photo.width, photo.height);
  stillValid = true;
  currentFile = f;
  return true;
}
// Send only the selected JPEG bytes, never a path or multipart filename. The
// browser decodes a preview in parallel. Other formats use the canvas fallback.
function localJPEG(file) {
  return (
    file instanceof Blob &&
    file.type === "image/jpeg" &&
    file.size >= 1000000 &&
    file.size <= 28 * 1024 * 1024
  );
}
function beginStill(file, chosen, ctl = new AbortController()) {
  const started = wall();
  const promise = (async () => {
    // Image files saved as .jpg can contain PNG streams or multiple JPEG
    // pictures (MPF/MPO). Use the browser's first displayed view for those.
    const bytes = new Uint8Array(await file.slice(0, 150 * 1024).arrayBuffer());
    const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!jpg) return { useCanvas: true };
    for (let i = 0; i < bytes.length - 3; i++) {
      if (bytes[i] === 77 && bytes[i + 1] === 80 && bytes[i + 2] === 70 && bytes[i + 3] === 0)
        return { useCanvas: true };
    }
    const r = await fetch("/api/detect?photo=1&mode=" + chosen, {
      method: "POST",
      headers: { "X-Tide-Local": "1" },
      body: file.slice(0, file.size, "image/jpeg"),
      signal: ctl.signal,
    });
    const data = await r.json();
    if (r.status === 422) return { useCanvas: true };
    if (!r.ok) throw Error(data.error || "识别失败");
    return { data };
  })().catch((error) => ({ error }));
  return { ctl, started, promise };
}
async function showImage(i, first = false) {
  const key = videoKey,
    ver = reqToken;
  seqIndex = i;
  let f = media.files[i];
  const direct =
    media.type === "photo" && first && localJPEG(f)
      ? beginStill(f, mode === "head" ? "head-far" : mode)
      : null;
  if (direct) controller = direct.ctl;
  if (first) loading("本机识别中…");
  try {
    const ok = await readImage(f, key);
    if (!ok || ver !== reqToken) return;
    if (!first && cached && Math.abs(cached.width / cached.height - photo.width / photo.height) > 0.025) {
      pause();
      cfg = initial();
      zId = cfg.zones[0].id;
      lId = cfg.lines[0].id;
      resetSession();
      showSettings();
      notice("画面比例变化，上一片段已结束。区域和计数已重置，请核对机位后继续。");
    }
    await capture(photo, media.times[i], true, direct);
    if (key === videoKey) syncPlayer();
  } catch (e) {
    if (key === videoKey) {
      direct?.ctl.abort();
      notice("无法读取第 " + (i + 1) + " 张图。" + e.message);
      pause();
    }
  } finally {
    if (key === videoKey) loading();
  }
}
function sequencePlay() {
  const stamp = ++seqEpoch;
  async function run() {
    if (!playing || stamp !== seqEpoch || !isSeq()) return;
    if (seqIndex >= media.files.length - 1) {
      pause();
      return;
    }
    const next = seqIndex + 1,
      dt = media.times[next] - media.times[seqIndex],
      started = wall();
    if (working) {
      seqTimer = setTimeout(run, 60);
      return;
    }
    await showImage(next);
    if (playing && stamp === seqEpoch)
      seqTimer = setTimeout(
        run,
        Math.max(0, 1000 * ((media.times[next + 1] - media.times[next] || dt) / rate - (wall() - started))),
      );
  }
  if (seqIndex >= media.files.length - 1) {
    resetSession();
    showImage(0, true).then(() => {
      if (playing && stamp === seqEpoch)
        seqTimer = setTimeout(run, (1000 * (media.times[1] || interval)) / rate);
    });
  } else
    seqTimer = setTimeout(
      run,
      Math.max(15, (1000 * (media.times[seqIndex + 1] - media.times[seqIndex])) / rate),
    );
}
async function folderStart() {
  if (!window.showDirectoryPicker) {
    notice("该浏览器不支持监听文件夹，请使用桌面 Chrome 或直接多选图片。");
    return;
  }
  let entry;
  try {
    entry = await showDirectoryPicker({ mode: "read" });
  } catch (e) {
    if (e.name !== "AbortError") notice("目录权限不可用，请尝试直接选择图片。");
    return;
  }
  if (!entry) return;
  resetSource();
  const fid = folderKey,
    key = videoKey;
  const seen = new Set();
  let baseTime = null,
    prevTime = -1;
  seqIndex = -1;
  setSource({ type: "folder", title: "本机目录 · 等待新图" });
  notice(
    "当前选择的目录中已有和新到的图片将依修改时间顺序逐张检测，时间相同时按设定间隔递增。只读，不写入目录。",
  );
  const watch = async () => {
    if (fid !== folderKey) return;
    try {
      let list = [];
      for await (let [name, f] of entry.entries()) {
        if (fid !== folderKey) return;
        if (f.kind !== "file" || !/\.(jpeg|jpg|webp|png)$/i.test(name)) continue;
        const image = await f.getFile(),
          id = name + "|" + image.lastModified + "|" + image.size;
        if (image.size > 0 && !seen.has(id)) list.push({ id, image });
      }
      list.sort(
        (a, b) =>
          a.image.lastModified - b.image.lastModified ||
          a.image.name.localeCompare(b.image.name, "zh", { numeric: true }),
      );
      for (let { id, image } of list) {
        if (fid !== folderKey || drawMode || working) break;
        if (!(await readImage(image, key)) || fid !== folderKey) return;
        const t = image.lastModified / 1000;
        if (baseTime == null) baseTime = t;
        let at = t - baseTime;
        if (at <= prevTime) at = prevTime + interval;
        seen.add(id);
        seqIndex++;
        prevTime = at;
        await capture(photo, at, true);
        if (key === videoKey) {
          $("source").textContent = "目录接收 · " + (seqIndex + 1) + " 帧";
          syncPlayer();
        }
      }
    } catch (e) {
      if (fid === folderKey) notice("目录暂不可读。请确认选择的是专用的连续图片目录。");
    }
    if (fid === folderKey) watchTimer = setTimeout(watch, 650);
  };
  watch();
}
function stampNow() {
  return media.type === "camera" ? wall() - clock0 : isVid() ? v.currentTime : nowTime();
}
function jpegFrom(src, maxEdge = 0) {
  const w = src.videoWidth || src.width,
    h = src.videoHeight || src.height;
  if (w < 16 || h < 16) return Promise.reject(Error("当前帧尚未解码"));
  const s = Math.min(1, (maxEdge || (media.type === "photo" ? 2560 : resolution)) / Math.max(w, h)),
    c = el("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext("2d", { alpha: false }).drawImage(src, 0, 0, c.width, c.height);
  return new Promise((ok, no) =>
    c.toBlob((b) => (b ? ok(b) : no(Error("图片未完整解码"))), "image/jpeg", 0.94),
  );
}
function snapshotEv(e, src) {
  if (!src || !stillValid) return;
  let c = el("canvas");
  c.width = 460;
  c.height = Math.min(800, Math.round((c.width * frameSize[1]) / frameSize[0]));
  let q = c.getContext("2d");
  if (media.type !== "camera") {
    q.drawImage(src, 0, 0, c.width, c.height);
  } else {
    q.fillStyle = "#102434";
    q.fillRect(0, 0, c.width, c.height);
  }
  q.drawImage(overlay, 0, 0, c.width, c.height);
  e.snap = c.toDataURL("image/jpeg", 0.72);
  e.markersOnly = media.type === "camera";
  for (let i = 40; i < Math.min(46, engine.events.length); i++) delete engine.events[i].snap;
}
const cutCanvas = el("canvas");
cutCanvas.width = 36;
cutCanvas.height = 24;
const cutCtx = cutCanvas.getContext("2d", { willReadFrequently: true });
function scanChange(src, at) {
  cutCtx.drawImage(src, 0, 0, 36, 24);
  let arr = cutCtx.getImageData(0, 0, 36, 24).data,
    last = priorSample;
  priorSample = { arr, at };
  if (!last || at - last.at > 1 || at <= last.at) return false;
  let changed = 0,
    strong = 0,
    total = 0;
  for (let i = 0; i < arr.length; i += 4) {
    let x =
      (Math.abs(arr[i] - last.arr[i]) +
        Math.abs(arr[i + 1] - last.arr[i + 1]) +
        Math.abs(arr[i + 2] - last.arr[i + 2])) /
      3;
    if (x > 28) changed++;
    if (x > 48) strong++;
    total += x;
  }
  return changed > 864 * 0.52 && strong > 864 * 0.28 && total > 864 * 37;
}
async function capture(src, at, force = false, early = null) {
  if (!ready || working || drawMode || !stillValid || !Number.isFinite(at)) return false;
  if (at <= engine.last + 0.0001) return false;
  if (!force && !cadence.take(at, (isVid() ? rate : 1) / fpsTarget)) return false;
  let key = reqToken,
    ctl = early?.ctl || new AbortController();
  controller = ctl;
  let start = early?.started ?? wall();
  lastStart = start;
  working = true;
  let useMode = mode;
  if (media.type === "photo" && mode === "head") useMode = "head-far";
  try {
    const cutFlag = media.type !== "photo" && scanChange(src, at);
    const sent =
      early ||
      (media.type === "photo" && localJPEG(currentFile) ? beginStill(currentFile, useMode, ctl) : null);
    let data;
    if (sent) {
      const answer = await sent.promise;
      if (key !== reqToken) return false;
      if (answer.error) throw answer.error;
      data = answer.data;
    }
    if (!data) {
      const blob = await jpegFrom(src);
      if (key !== reqToken) return false;
      const r = await fetch("/api/detect?mode=" + useMode, {
        method: "POST",
        headers: { "X-Tide-Local": "1" },
        body: blob,
        signal: ctl.signal,
      });
      data = await r.json();
      if (key !== reqToken) return false;
      if (!r.ok) throw Error(data.error || "本机服务出错");
    }
    lastStamp = at;
    cached = data;
    const prior = engine.latest;
    let res = engine.push(data, at, {
      still: media.type === "photo",
      cut: cutFlag,
      photoSeries: isSeq() || media.type === "folder",
    });
    if (!res) return false;
    if (!force && at - lastAudit > 4 && (isVid() || media.type === "camera")) {
      const issue = FlowTools.gapIssue(prior, res, cfg.lines, (isVid() ? rate : 1) / fpsTarget);
      if (issue) {
        lastAudit = at;
        engine.event(issue);
      }
    }
    window.LocalHistory?.record();
    lag = Math.max(0, stampNow() - at);
    if (cutFlag) {
      heatStamp = null;
      toast("疑似镜头切换 · 已停止跨镜头匹配，区域与计数线请重新核对。");
    }
    if (res.issued.length || media.type === "photo") drawOverlay(true);
    for (let ev of res.issued) {
      if (ev.kind !== "flow" || !isVid()) snapshotEv(ev, src);
    }
    const end = wall();
    detSamples.push({ wall: end, t: at, ms: (end - start) * 1000 });
    detSamples = detSamples.filter((a) => end - a.wall < 5).slice(-80);
    stats.push({ ms: Math.round((end - start) * 1000), model: data.ms, at, delay: lag });
    if (stats.length > 3600) stats.shift();
    updateUI();
    drawOverlay();
    if (decodeError) {
      decodeError = false;
      notice();
    }
    return true;
  } catch (e) {
    if (key === reqToken && e.name !== "AbortError") {
      decodeError = true;
      notice(
        "本帧未能检测。" + (e.message === "Failed to fetch" ? "请检查本机潮尺服务是否仍在运行。" : e.message),
      );
      if (!isLive()) pause();
    }
    return false;
  } finally {
    if (key === reqToken) {
      working = false;
      controller = null;
      syncPlayer();
      if (endPending) {
        endPending = false;
        finishVideo();
      }
    }
  }
}
function finishVideo() {
  if (!isVid() || !v.ended) return;
  if (working) {
    endPending = true;
    return;
  }
  if (v.currentTime - lastStamp > 0.065 && v.readyState >= 2) capture(v, v.currentTime, true);
}
function arrival(t, frameMeta) {
  if (
    !(isVid() || media.type === "camera") ||
    !playing ||
    seeking ||
    drawMode ||
    v.seeking ||
    v.readyState < 2 ||
    !stillValid
  )
    return;
  let s = media.type === "camera" ? wall() - clock0 : (frameMeta?.mediaTime ?? v.currentTime);
  if (s > lastStamp + 0.001) capture(v, s);
}
function vframe(t, meta) {
  v.requestVideoFrameCallback(vframe);
  arrival(t, meta);
}
if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(vframe);
function pulse() {
  if (!v.requestVideoFrameCallback) arrival();
  if (playing || media.type === "camera") {
    renderTime();
    if (engine.latest && !isImage()) drawOverlay();
  }
  requestAnimationFrame(pulse);
}
v.addEventListener("ended", () => {
  if (!isVid()) return;
  playing = false;
  syncPlayer();
  finishVideo();
});
v.addEventListener("waiting", () => {
  if (isVid() && playing) $("playLabel").textContent = "解码中";
});
v.addEventListener("playing", () => {
  if (isVid()) syncPlayer();
});
v.addEventListener("error", () => {
  if (isVid() && stillValid) {
    pause();
    notice("视频解码中断，请尝试转换为 H.264 MP4。");
  }
});
async function playPause() {
  if (!ready || drawMode || (!isVid() && !isSeq())) return;
  if (playing) {
    pause();
    return;
  }
  if (isVid() && (v.ended || v.currentTime >= v.duration - 0.01)) {
    await seekTo(0, false);
    if (!isVid()) return;
  }
  playing = true;
  clockReset();
  syncPlayer();
  if (isSeq()) {
    sequencePlay();
    return;
  }
  try {
    v.playbackRate = rate;
    await v.play();
  } catch (e) {
    pause();
    notice("请再点一次播放，或换一段本机能播放的 MP4 文件。");
  }
}
async function seekTo(t, resume = false, advance = false) {
  if (!(isVid() || isSeq())) return;
  pause();
  seeking = true;
  if (!advance) {
    resetSession();
    notice("已按新起点重新统计，跳过的时段不累计人次。研究帧另存至换片。");
  }
  const key = videoKey,
    token = reqToken;
  if (isSeq()) await showImage(clamp(Math.round(t), 0, media.files.length - 1), true);
  else {
    const dest = clamp(t, 0, Math.max(0, v.duration - 0.002));
    if (Math.abs(v.currentTime - dest) > 0.0001 || v.ended) {
      await new Promise((ok) => {
        let timer = setTimeout(done, 4000);
        function done() {
          clearTimeout(timer);
          v.removeEventListener("seeked", done);
          ok();
        }
        v.addEventListener("seeked", done, { once: true });
        v.currentTime = dest;
      });
    }
    if (key === videoKey && token === reqToken && v.readyState >= 2) await capture(v, v.currentTime, true);
  }
  if (key !== videoKey || token !== reqToken) return;
  seeking = false;
  renderTime();
  syncPlayer();
  if (resume) playPause();
}
function recalc() {
  const prior = cached,
    at = engine.latest?.at || 0;
  resetSession();
  if (!stillValid) return;
  if (prior && media.type !== "camera") {
    cached = prior;
    lastStamp = at;
    engine.push(prior, at, { still: media.type === "photo" });
    window.LocalHistory?.record();
    updateUI();
    drawOverlay();
  }
}
function changeConfig(fn, keepPlaying = false) {
  const was = playing;
  if (!keepPlaying && !isLive()) pause();
  fn();
  recalc();
  showSettings();
  updateUI();
  drawOverlay();
  if (keepPlaying && was && isVid()) syncPlayer();
  if (stillValid && media.type !== "photo") notice("已按新设置开始统计，旧计数不会叠加。");
}
async function changeDetector(value) {
  if (!(value in modes) || mode === value) return;
  if (integrated(value) && !server?.enhanced?.[value])
    return toast("当前设备未加载这个模式。可改用街景快检。");
  if (value === "crowd") {
    try {
      const check = await (await fetch("/api/status", { cache: "no-store" })).json();
      if (!check.crowd) {
        toast(check.crowdError ? "本机街景模型不可用，请使用其他模式。" : "街景模型仍在预热，几秒后请重试。");
        return;
      }
    } catch (e) {
      notice("本机服务未运行，请先启动潮尺。");
      return;
    }
  }
  if (!isLive()) pause();
  mode = value;
  cfg.threshold = 0;
  resetSession();
  showSettings();
  syncPlayer();
  if (stillValid && !isLive()) {
    loading("按新模式重算当前帧…");
    await capture(isImage() ? photo : v, stampNow(), true);
    loading();
  }
  if (stillValid) notice("已切换检测模式，临时轨迹和统计已重置。");
}

const heatCanvas = el("canvas");
let heatStamp = null,
  paintAt = 0;
function polyPath(k, pts, w, h, close = true) {
  k.beginPath();
  pts.forEach(([x, y], i) => (i ? k.lineTo(x * w, y * h) : k.moveTo(x * w, y * h)));
  if (close) k.closePath();
}
function heatDraw(k, R, w, h) {
  if (R.estimate?.withheld) return;
  let n = +$("heat").value;
  if (n < 0) return;
  const token = [reqToken, R.at, n, overlay.width, overlay.height, cfg.threshold, zId].join("-");
  if (token !== heatStamp) {
    heatStamp = token;
    const cw = 200,
      ch = Math.max(30, Math.round((h / w) * cw));
    heatCanvas.width = cw;
    heatCanvas.height = ch;
    let raw = new Float32Array(cw * ch),
      points =
        n > 0 && !R.still
          ? engine.heat.filter((p) => p.t >= R.at - n)
          : [R.layer ? { t: R.at, layer: R.layer } : { t: R.at, pts: R.objects.map((b) => [b.x, b.y]) }];
    const radius = clamp(Math.round(Math.min(ch, cw) * 0.09), 4, 15),
      zonesel = selected();
    const decay = (t) => (n > 0 ? 0.2 + 0.8 * Math.exp((-3 * (R.at - t)) / n) : 1);
    if (R.layer) {
      const { width: gw, height: gh } = R.estimate;
      let layer = new Float32Array(gw * gh);
      for (const q of points)
        if (q.layer) {
          let a = decay(q.t);
          for (let i = 0; i < layer.length; i++) layer[i] += q.layer[i] * a;
        }
      let pts = [];
      for (let i = 0; i < layer.length; i++)
        if (layer[i] > 0.0005) pts.push([((i % gw) + 0.5) / gw, (Math.floor(i / gw) + 0.5) / gh, layer[i]]);
      points = [{ t: R.at, pts }];
    }
    for (let q of points) {
      for (let pt of q.pts) {
        const weight = (pt[2] ?? 1) * decay(q.t);
        if (!inside(pt, zonesel.poly)) continue;
        let xx = Math.floor(cw * pt[0]),
          yy = Math.floor(ch * pt[1]);
        for (let j = Math.max(0, yy - radius); j <= Math.min(ch - 1, yy + radius); j++)
          for (let i = Math.max(0, xx - radius); i <= Math.min(cw - 1, xx + radius); i++) {
            let a = 1 - ((i - xx) ** 2 + (j - yy) ** 2) / radius ** 2;
            if (a > 0) raw[j * cw + i] += weight * a * a;
          }
      }
    }
    const c = heatCanvas.getContext("2d"),
      im = c.createImageData(cw, ch);
    let peak = Math.max(3, points.length * 0.42);
    for (let v of raw) peak = Math.max(v, peak);
    for (let i = 0; i < raw.length; i++) {
      const x = Math.sqrt(raw[i] / peak);
      if (x < 0.04) continue;
      let col =
        x < 0.32
          ? [42, 156, 255]
          : x < 0.54
            ? [17, 227, 209]
            : x < 0.7
              ? [252, 222, 94]
              : x < 0.85
                ? [252, 132, 61]
                : [255, 56, 67];
      im.data.set([...col, Math.min(176, 205 * x)], 4 * i);
    }
    c.putImageData(im, 0, 0);
  }
  k.save();
  if (selected().poly) {
    polyPath(k, selected().poly, w, h);
    k.clip();
  }
  k.drawImage(heatCanvas, 0, 0, w, h);
  k.restore();
}
function label(k, x, y, text, color, w, h, fs = 17) {
  k.font = "600 " + fs + "px system-ui";
  let width = k.measureText(text).width + 15;
  x = clamp(x, 0, Math.max(0, w - width));
  y = clamp(y, fs + 10, h - 2);
  k.fillStyle = "#05131dda";
  k.fillRect(x, y - fs - 9, width, fs + 9);
  k.fillStyle = color;
  k.textAlign = "left";
  k.fillText(text, x + 7, y - 6);
}
function drawGate(k, l, w, h, s, focus) {
  let [a, b] = l.points.map((p) => [p[0] * w, p[1] * h]);
  let dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = Math.hypot(dx, dy) || 1,
    sg = l.flip ? -1 : 1,
    nx = (-dy / len) * sg,
    ny = (dx / len) * sg;
  let cx = (a[0] + b[0]) / 2,
    cy = (a[1] + b[1]) / 2;
  let c = focus ? "#ffe39a" : "#e2dfc5";
  k.strokeStyle = c;
  k.fillStyle = c;
  k.lineWidth = (focus ? 2.7 : 1.6) * s;
  k.setLineDash([10 * s, 6 * s]);
  k.beginPath();
  k.moveTo(...a);
  k.lineTo(...b);
  k.stroke();
  k.setLineDash([]);
  for (let p of [a, b]) {
    k.beginPath();
    k.arc(...p, 4 * s, 0, Math.PI * 2);
    k.fill();
  }
  k.save();
  k.translate(cx, cy);
  k.rotate(Math.atan2(ny, nx));
  k.strokeStyle = "#0c151f";
  k.lineWidth = 7 * s;
  for (let i = 0; i < 2; i++) {
    if (i) {
      k.strokeStyle = c;
      k.lineWidth = 3 * s;
    }
    k.beginPath();
    k.moveTo(-11 * s, 0);
    k.lineTo(28 * s, 0);
    k.moveTo(18 * s, -8 * s);
    k.lineTo(28 * s, 0);
    k.lineTo(18 * s, 8 * s);
    k.stroke();
  }
  k.restore();
  label(k, cx + nx * 40 * s - 12 * s, cy + ny * 40 * s + 11 * s, "进", c, w, h, 15 * s);
  let count = engine.lines.get(l.id);
  label(
    k,
    a[0] + 6 * s,
    a[1] - 5 * s,
    l.name + (count ? "  " + count.plus + " / " + count.minus : ""),
    c,
    w,
    h,
    15 * s,
  );
}
function drawOverlay(force = false) {
  if (!force && playing && wall() - paintAt < 0.04) return;
  paintAt = wall();
  let w = overlay.width,
    h = overlay.height,
    s = clamp(w / 1120, 0.66, 2);
  g.clearRect(0, 0, w, h);
  if (!stillValid) return;
  const r = engine.latest;
  let stale = r && (isVid() || media.type === "camera") && (playing || seeking) && stampNow() - r.at > 1.1;
  if (r && !stale && !drawMode) heatDraw(g, r, w, h);
  if ($("zones").checked || drawMode) {
    for (let z of cfg.zones)
      if (z.poly) {
        polyPath(g, z.poly, w, h);
        g.fillStyle = z.color + (z.id === zId ? "13" : "08");
        g.fill();
        g.lineWidth = (z.id === zId ? 2.6 : 1.6) * s;
        g.strokeStyle = z.color;
        g.stroke();
        const p = z.poly.slice().sort((a, b) => a[1] - b[1])[0],
          rec = r?.regions.find((u) => u.id === z.id);
        label(
          g,
          p[0] * w + 3 * s,
          p[1] * h + 26 * s,
          z.name + (rec ? "  " + rec.n + " 人" : ""),
          z.color,
          w,
          h,
          16 * s,
        );
      }
    if (cfg.cal) {
      let c = cfg.cal;
      g.save();
      g.strokeStyle = "#d3b7ff";
      g.lineWidth = 1.7 * s;
      g.setLineDash([6 * s, 5 * s]);
      polyPath(g, c.pts, w, h);
      g.stroke();
      g.restore();
      label(g, c.pts[0][0] * w, c.pts[0][1] * h, "标定 " + c.w + " × " + c.h + " m", "#e3ccff", w, h, 15 * s);
    }
    if (!r?.still) for (let line of cfg.lines) drawGate(g, line, w, h, s, line.id === lId);
  }
  if (r && !stale && !drawMode) {
    const lagNow = (isVid() || media.type === "camera") && playing ? clamp(stampNow() - r.at, 0, 0.14) : 0,
      activeMap = new Map();
    for (let t of r.live) activeMap.set(t.id, t);
    if ($("trails").checked && !r.still)
      for (let t of r.live) {
        if (t.path.length < 3) continue;
        g.strokeStyle = "#82eaffb0";
        g.lineWidth = 1.6 * s;
        polyPath(g, t.path, w, h, false);
        g.stroke();
      }
    if ($("pointLayer").checked && r.estimate?.head != null)
      RangeView.markers(g, r.estimate, w, h, s, selected().poly);
    if ($("boxes").checked || $("ids").checked)
      for (let o of r.objects) {
        const anchorY = r.estimate ? o.u * 0.88 + o.b * 0.12 : o.y;
        const hit = inside([o.x, anchorY], selected().poly),
          track = activeMap.get(o.key);
        let dx = (track?.vx || 0) * lagNow,
          dy = (track?.vy || 0) * lagNow;
        const c = !hit
          ? "#e3edf84d"
          : o.score < (r.head ? 0.5 : 0.3)
            ? "#ffbd6f"
            : r.head
              ? "#dbb8ff"
              : "#65ffcd";
        let x = (o.l + dx) * w,
          y = (o.u + dy) * h,
          bw = o.w * w,
          bh = o.h * h;
        if ($("boxes").checked) {
          g.strokeStyle = c;
          g.lineWidth = (hit ? 1.9 : 1.1) * s;
          g.strokeRect(x, y, bw, bh);
          if (hit) {
            g.fillStyle = c;
            g.beginPath();
            g.arc((o.x + dx) * w, (anchorY + dy) * h, 2.6 * s, 0, Math.PI * 2);
            g.fill();
          }
        }
        if (hit && $("ids").checked && track?.hits >= 2) label(g, x, y - 1, "#" + o.key, c, w, h, 13 * s);
      }
  }
  if (drawMode) {
    let pts = drawMode.pts;
    g.fillStyle = "#0003";
    g.fillRect(0, 0, w, h);
    if (pts.length) {
      polyPath(g, pts, w, h, false);
      g.strokeStyle = "#66ffcd";
      g.lineWidth = 2.7 * s;
      g.stroke();
      if (pts.length >= 3) {
        g.fillStyle = "#65e4c62a";
        g.fill();
      }
      pts.forEach(([x, y], i) => {
        g.fillStyle = "#3af0c2";
        g.beginPath();
        g.arc(x * w, y * h, 6 * s, 0, Math.PI * 2);
        g.fill();
        label(g, x * w + 8 * s, y * h + 10 * s, String(i + 1), "#b3ffef", w, h, 14 * s);
      });
    }
  }
  if (stale) label(g, 12, h - 14, "检测延迟，暂隐旧框", "#ffd081", w, h, 17 * s);
}
let lastChart = 0;
function drawChart() {
  let c = $("chart"),
    w = Math.max(260, c.clientWidth),
    h = c.clientHeight || 116,
    s = Math.min(2, devicePixelRatio || 1);
  c.width = w * s;
  c.height = h * s;
  const ctx = c.getContext("2d");
  ctx.scale(s, s);
  let z = engine.zones.get(zId),
    r = z?.snapshot,
    ps = z?.samples || [],
    pred = r?.pred?.points || [],
    base = w > 490 ? 0.63 : 0.58;
  let anchor = w * base,
    px = w - 9,
    start = 32,
    y0 = h - 23,
    high = 10;
  let series = ps.slice(),
    final = engine.latest?.at || 0;
  if (r && !r.withheld && series.at(-1)?.t !== final) series.push({ t: final, n: r.n });
  let max = Math.max(5, ...series.map((p) => p.n), ...pred.map((p) => p[2]));
  max = Math.ceil(max / 5) * 5;
  const Y = (n) => y0 - (n / max) * (y0 - high),
    X = (t) => anchor + ((t - final) / Math.max(5, final - (series[0]?.t || 0))) * (anchor - start),
    F = (i) => anchor + ((px - anchor) * i) / 10;
  ctx.font = "11px system-ui";
  ctx.fillStyle = "#8eaabd";
  ctx.lineWidth = 1;
  for (let tick of [0, Math.round(max / 2), max]) {
    let y = Y(tick);
    ctx.strokeStyle = "#213849";
    ctx.beginPath();
    ctx.moveTo(start, y);
    ctx.lineTo(w - 5, y);
    ctx.stroke();
    ctx.fillText(tick, 1, y + 4);
  }
  ctx.fillText(fmt(Math.max(0, series[0]?.t || 0)), start, h - 3);
  ctx.fillText("当前", anchor - 14, h - 3);
  ctx.fillText("+10 分", w - 42, h - 3);
  ctx.strokeStyle = "#567086";
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(anchor, 4);
  ctx.lineTo(anchor, y0);
  ctx.stroke();
  ctx.setLineDash([]);
  if (r && series.length) {
    ctx.beginPath();
    for (let i = 0; i < series.length; i++) {
      let p = series[i];
      if (!i || p.t - series[i - 1].t > 12) ctx.moveTo(X(p.t), Y(p.n));
      else ctx.lineTo(X(p.t), Y(p.n));
    }
    ctx.strokeStyle = "#62e2c2";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(anchor, Y(r.n), 4, 0, Math.PI * 2);
    ctx.fillStyle = "#72f3d3";
    ctx.fill();
  }
  if (pred.length) {
    ctx.fillStyle = "#ffd18c25";
    ctx.beginPath();
    ctx.moveTo(anchor, Y(r.n));
    pred.forEach((q, i) => ctx.lineTo(F(i + 1), Y(q[2])));
    for (let i = 9; i >= 0; i--) ctx.lineTo(F(i + 1), Y(pred[i][1]));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#ffc677";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(anchor, Y(r.n));
    pred.forEach((q, i) => ctx.lineTo(F(i + 1), Y(q[0])));
    ctx.stroke();
  }
  $("spanInfo").textContent = selected().name + " · " + Math.round(final - (series[0]?.t || 0)) + " 秒";
  $("predNum").textContent = pred.length ? "10 分钟后约 " + pred[9][0] + " 人" : "数据不足";
  $("why").textContent = pred.length
    ? "参考范围 " +
      pred[9][1] +
      "–" +
      pred[9][2] +
      " 人 · " +
      (r.pred.linked ? "人数趋势与已绑定出入口净流入" : "基于当前区域历史人数") +
      " · 仅作趋势提示"
    : engine.latest?.still
      ? "单图无法判断人流方向或未来变化。"
      : "需至少 30 秒有效历史，分布在 6 个以上时间段。";
}
function updateUI() {
  let r = engine.latest,
    reg = engine.zones.get(zId)?.snapshot,
    total = engine.lines.get(lId);
  $("regionTag").textContent = selected().name;
  $("nowCount").classList.toggle("unconfirmed", !!reg?.withheld);
  $("lineTag").textContent = selectedLine()?.name || "未划线";
  $("nowCount").textContent = reg?.n ?? "—";
  $("peak").textContent = "峰值 " + (reg?.peakAt == null ? "—" : reg.peak);
  $("areaTag").textContent =
    (reg?.calibrated ? "标定 " : selected().example ? "示例 " : "手填 ") +
    num(reg?.area ?? selected().area) +
    " m²";
  $("density").textContent = reg && !reg.withheld ? num(reg.d, 2) : "—";
  let canFlow = r && !r.still && total && engine.nframes > 1;
  $("plus").textContent = canFlow ? total.plus : "—";
  $("minus").textContent = canFlow ? total.minus : "—";
  $("net").textContent = canFlow
    ? "净 " + (total.plus - total.minus > 0 ? "+" : "") + (total.plus - total.minus)
    : "需序列";
  $("level").textContent = reg ? levelNames[reg.level] : "—";
  $("level").style.color = reg ? levelColors[reg.level] : "";
  $("alarmState").textContent =
    (!reg
      ? ""
      : (!reg.calibrated && selected().example) || selected().cuts.every((x, i) => x === [4, 7, 10][i])
        ? "示例 · "
        : "") +
    (!reg
      ? "待检测"
      : r.still
        ? "单帧参考"
        : reg.level !== reg.alert
          ? "持续确认中"
          : reg.alert > 0
            ? "持续提示"
            : "观察中");
  $("alarmState").className = "tag " + (reg?.alert ? "hot" : "");
  $("levelBar").innerHTML = levelColors
    .map((c, i) => `<i style="background:${c}" class="${reg && i <= reg.level ? "lit" : ""}"></i>`)
    .join("");
  if (reg?.withheld) {
    $("level").textContent = "待核";
    $("level").style.color = "#ffd48d";
    $("levelBar").innerHTML = "";
  }
  window.DutyOps?.refresh(reg, r);
  RangeView.shortProof(r, reg);
  $("nowCount").classList.toggle("wideNumber", reg?.n >= 1000);
  $("density").classList.toggle("wideNumber", reg?.d >= 1000);
  $("quality").textContent = r?.estimate
    ? RangeView.title(r.estimate)
    : r
      ? num(r.threshold, 2) + " 门槛 · " + reg?.weak + " 低分候选 · " + r.views + " 视图"
      : "等待识别";
  const dur = detSamples.length > 1 ? detSamples.at(-1).wall - detSamples[0].wall : 0;
  const hz = dur > 0 ? (detSamples.length - 1) / dur : 0;
  let motionSpan = detSamples.length > 1 ? detSamples.at(-1).t - detSamples[0].t : 0,
    eff = motionSpan > 0 ? (detSamples.length - 1) / motionSpan : 0;
  $("speedInfo").innerHTML = r
    ? `<b>${!r.still && hz ? hz.toFixed(1) + " 次/秒" : "单帧"}</b>　${r.engine}　模型 ${Math.round(r.ms)} ms${detSamples.length ? "　送帧至返回 " + Math.round(detSamples.at(-1).ms) + " ms" : ""}`
    : "等待输入";
  $("lagInfo").textContent =
    r && !r.still
      ? "已测 " +
        engine.nframes +
        " 帧　" +
        (detSamples.length >= 5 && eff < 5 ? "采样偏低 · " : "") +
        "滞后 " +
        Math.round(lag * 1000) +
        " ms"
      : "只在本机处理";
  $("lagInfo").className = detSamples.length >= 5 && eff < 5 ? "warning" : "";
  if (wall() - lastChart > 0.23 || !playing || !r) {
    lastChart = wall();
    drawChart();
  }
  updateSettings();
  renderEvents();
  syncPlayer();
  window.FrameReview?.refresh();
  window.WatchChat?.tick();
}
function updateSettings() {
  for (let z of cfg.zones) {
    let r = engine.zones.get(z.id)?.snapshot;
    if ($("cnt" + z.id)) $("cnt" + z.id).textContent = r?.n ?? "—";
    if ($("lv" + z.id))
      $("lv" + z.id).textContent = r
        ? (r.withheld ? "候选待核" : levelNames[r.level]) +
          " / " +
          num(r.area) +
          " m² / 峰值 " +
          (r.peakAt == null ? "—" : r.peak)
        : "面积 " + z.area + " m²";
  }
  for (let l of cfg.lines) {
    let c = engine.lines.get(l.id);
    if (c && $("cnt" + l.id)) $("cnt" + l.id).textContent = c.plus + " / " + c.minus;
  }
  if ($("levelText"))
    $("levelText").textContent = engine.zones.get(zId)?.snapshot
      ? engine.zones.get(zId).snapshot.withheld
        ? "待核"
        : levelNames[engine.zones.get(zId).snapshot.level]
      : "待检测";
}

function showSettings() {
  document
    .querySelectorAll("#tabs button")
    .forEach((b) => b.classList.toggle("selected", b.dataset.panel === settingsTab));
  const z = selected(),
    l = selectedLine(),
    c = cfg.cal,
    box = $("settings");
  const zoneRows = cfg.zones
    .map(
      (t) =>
        `<button class="sector ${t.id === zId ? "active" : ""}" data-z="${t.id}"><span><em style="background:${t.color}"></em>${esc(t.name)}</span><small id="lv${t.id}"></small><strong id="cnt${t.id}">—</strong></button>`,
    )
    .join("");
  const lineRows = cfg.lines
    .map(
      (t) =>
        `<button class="sector ${t.id === lId ? "active" : ""}" data-l="${t.id}"><span>${esc(t.name)}</span><small>${t.flip ? "反向" : "正向"} · 进 / 出</small><strong id="cnt${t.id}">—</strong></button>`,
    )
    .join("");
  const choices = Object.keys(modes)
    .map(
      (key, i) =>
        `<button class="choose ${mode === key ? "active" : ""}" data-m="${key}">${modes[key]}<small>${modeInfo[key]}</small></button>`,
    )
    .join("");
  if (settingsTab === "zone")
    box.innerHTML = `<div class="row between"><h3>观察区域 <small>${cfg.zones.length} / 6</small></h3>${button("＋ 划区域", "addZ", "mini", cfg.zones.length >= 6 ? "disabled" : "")}</div>
 ${zoneRows}<div class="actions row">${button("名称与面积", "editZ")}${button("重新划定", "redoZ", "mini", !z.poly ? "disabled" : "")}${button("移除", "removeZ", "mini", !z.poly ? "disabled" : "")}</div>
 <hr><div class="row between"><h3>地面标定</h3>${button(c ? "重新标定" : "四点标定", "calib")}</div>
 <p class="explain">${c ? "已标定 " + c.w + " × " + c.h + " 米。仅完全位于标定地面内的区域使用自动面积。" : "按实测长宽标定同一平面。未标定时使用示例或手填面积。"}</p>${c ? button("取消标定", "clearCal", "link") : ""}
 <div class="ring"><div class="row between"><small>${esc(z.name)} · 每百平方米</small><b id="levelText"></b></div>${bands(z)}<div class="row between"><small>${z.example && !zoneArea(z.poly, c) ? "请先填写实际面积" : "数值仅供人工复核"}</small>${button("修改阈值", "thresholds", "link")}</div></div>`;
  if (settingsTab === "line")
    box.innerHTML = `<div class="row between"><h3>计数线 <small>${cfg.lines.length} / 4</small></h3>${button("＋ 画线", "addL", "mini", cfg.lines.length >= 4 ? "disabled" : "")}</div>${lineRows}
 <div class="row actions">${button("重画", "redoL")}${button("反转进出", "flip")}${button("移除", "removeL", "mini", cfg.lines.length < 2 ? "disabled" : "")}</div>
 <label class="stacked"><small>计数线名称</small><input class="wide" maxlength="12" id="lineName" value="${esc(l.name)}"></label>
 <div class="formrow"><label for="lineZone">关联净流入</label><select id="lineZone"><option value="">仅独立统计</option>${cfg.zones.map((q) => `<option value="${q.id}" ${q.id === l.zone ? "selected" : ""}>${esc(q.name)}</option>`).join("")}</select></div>
 <div class="formrow"><label for="confirmCount">越线确认次数</label><select id="confirmCount">${[2, 3, 4].map((n) => `<option value="${n}" ${cfg.confirm === n ? "selected" : ""}>连续 ${n} 次</option>`).join("")}</select></div>
 <div class="row actions">${button("应用并重新计数", "setL", "mini primary")}</div>
 <p>箭头指向进入方向。只有计数线对应区域真实出入口时才关联。跨线后需稳定停在另一侧。统计为通行人次，同一人折返分别计入。</p>`;
  if (settingsTab === "alarm")
    box.innerHTML = `<div class="row between"><h3>${esc(z.name)} · 警戒阈值</h3><span id="levelText" class="tag"></span></div>${bands(z)}
 <div class="fields triple">${z.cuts.map((c, i) => `<label>${levelNames[i + 1]}起点<input type="number" min=".01" step=".1" id="cut${i}" value="${c}"></label>`).join("")}</div>
 <p>单位为人 / 100 m²。区域面积必须取实测值，示例门槛不代表现场管理规定。</p>
 <div class="formrow"><label for="hold">持续超限（秒）</label><input id="hold" type="number" min="0" max="90" step=".5" value="${cfg.hold}"></div>
 <div class="formrow"><label for="dwell">位置停留（秒）</label><input id="dwell" type="number" min="2" max="1800" step="1" value="${cfg.dwell}"></div>
 <div class="row actions">${button("应用并重算", "applyAlarm", "mini primary")}${button("示例值", "example")}</div>
 <p>黄、橙、红分别计时，越过高档时低档继续累计。仅记录已确认的最高档变化。回落等待时间为升档的 1.5 倍，至少 1.5 秒。</p>`;
  if (settingsTab === "run")
    box.innerHTML = `<div class="row between"><h3>推理模式</h3><span class="tag">本机离线</span></div>${choices}
 <div class="formrow"><label for="fps">目标检测频率</label><select id="fps">${[4, 8, 10, 12, 16, 20, 25].map((f) => `<option value="${f}" ${f === fpsTarget ? "selected" : ""}>${f} 次/秒</option>`).join("")}</select></div>
 <div class="formrow"><label for="res">视频推理长边</label><select id="res">${[960, 1280, 1440, 1920].map((f) => `<option value="${f}" ${f === resolution ? "selected" : ""}>${f} px</option>`).join("")}</select></div>
 <div class="formrow"><label for="confidence">检测门槛</label><select id="confidence" ${integrated(mode) ? "disabled" : ""}>${[0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8].map((f) => `<option value="${f}" ${f === cfg.threshold ? "selected" : ""}>${f || "自动"}</option>`).join("")}</select></div>
 <div class="row actions">${button("应用并重算", "applyRun", "mini primary")}</div>
 <p>${integrated(mode) ? "融合模式自动控制门槛。密度贡献不参与过线。" : ""}按素材时间均匀取帧，慢放能多看细节。忙时跳过过期帧并提示过线附近的长间隔。用「逐帧研究」复查原片。切换模式会清空当前统计。单张图片的遮挡模式默认执行密集精查。</p>`;
  box.querySelectorAll("[data-z]").forEach(
    (b) =>
      (b.onclick = () => {
        zId = b.dataset.z;
        heatStamp = null;
        showSettings();
        updateUI();
        drawOverlay(true);
        drawChart();
      }),
  );
  box.querySelectorAll("[data-l]").forEach(
    (b) =>
      (b.onclick = () => {
        lId = b.dataset.l;
        showSettings();
        updateUI();
        drawOverlay(true);
      }),
  );
  box
    .querySelectorAll("[data-m]")
    .forEach((b) => (b.onclick = () => guardChange(() => changeDetector(b.dataset.m))));
  bind(box, {
    addZ: () => beginDraw("newzone"),
    redoZ: () => beginDraw("zone"),
    editZ: () => zoneDialog(z),
    removeZ: () =>
      guardChange(() =>
        changeConfig(() => {
          cfg.lines.forEach((l) => {
            if (l.zone === zId) l.zone = null;
          });
          cfg.zones = cfg.zones.filter((q) => q.id !== zId);
          zId = cfg.zones[0].id;
        }),
      ),
    calib: () => beginDraw("cal"),
    clearCal: () => guardChange(() => changeConfig(() => (cfg.cal = null))),
    thresholds: () => tab("alarm"),
    addL: () => beginDraw("newline"),
    redoL: () => beginDraw("line"),
    flip: () => guardChange(() => changeConfig(() => (l.flip = !l.flip))),
    removeL: () =>
      guardChange(() =>
        changeConfig(() => {
          cfg.lines = cfg.lines.filter((v) => v.id !== l.id);
          lId = cfg.lines[0].id;
        }),
      ),
    setL: () => {
      let a = $("lineName").value.trim(),
        s = $("lineZone").value,
        cc = +$("confirmCount").value;
      if (!a) return toast("请输入名称");
      guardChange(() =>
        changeConfig(() => {
          l.name = a;
          l.zone = s || null;
          cfg.confirm = cc;
        }),
      );
    },
    example: () => {
      [4, 7, 10].forEach((c, i) => ($("cut" + i).value = c));
      $("hold").value = 2;
      $("dwell").value = 15;
    },
    applyAlarm: () => {
      let u = [0, 1, 2].map((i) => +$("cut" + i).value),
        h = +$("hold").value,
        dt = +$("dwell").value;
      if (!(
        u[0] > 0 &&
        u[0] < u[1] &&
        u[1] < u[2] &&
        u[2] <= 1e6 &&
        $("hold").value !== "" &&
        h >= 0 &&
        h <= 90 &&
        dt >= 2 &&
        dt <= 1800
      ))
        return toast("阈值应为正且严格递增。持续 0–90 秒，停留 2–1800 秒。");
      guardChange(() =>
        changeConfig(() => {
          z.cuts = u;
          cfg.hold = h;
          cfg.dwell = dt;
        }),
      );
    },
    applyRun: () => {
      let a = +$("fps").value,
        s = +$("res").value,
        t = +$("confidence").value;
      if (mode.startsWith("head") && t > 0 && t < 0.18) return toast("头部检测手动门槛请至少设为 0.20。");
      guardChange(() =>
        changeConfig(() => {
          fpsTarget = a;
          resolution = s;
          cfg.threshold = t;
        }),
      );
    },
  });
  updateSettings();
  window.DutyOps?.panel();
}
function guardChange(func) {
  if (!stillValid || (engine.nframes < 3 && !engine.events.length && !window.FrameReview?.hasRecords())) {
    func();
    return;
  }
  if (!isLive()) pause();
  yesNo(
    "从当前位置重新统计？",
    "设置变化会重置当前片段、事件和临时编号。研究帧独立保留至换片。需要留存请先导出报告。",
    "应用",
    func,
  );
}
function bands(z) {
  return (
    '<div class="measureline">' +
    levelNames
      .map(
        (n, i) =>
          `<span style="border-color:${levelColors[i]}">${n[0]} ${i ? "≥ " + z.cuts[i - 1] : "&lt; " + z.cuts[0]}</span>`,
      )
      .join("") +
    "</div>"
  );
}
function tab(name) {
  settingsTab = name;
  showSettings();
}
function zoneDialog(z, newZ = false) {
  const m = zoneArea(z.poly, cfg.cal);
  modal(
    newZ ? "新建观察区域" : "区域设置",
    `<div class="fields"><label>名称<input id="zName" maxlength="12" value="${esc(z.name)}"></label><label>${m ? "标定面积（m²）" : "实际面积（m²）"}<input id="zArea" type="number" step=".1" value="${num(m || z.area, 2)}" ${m ? "readonly" : ""}></label></div>
 <p class="explain">${m ? "区域完全处于已标定的平面内，面积由四点映射得出。" : "请填入实际面积。未校准的密度与阈值只供功能演示。"}</p>
 ${!m ? `<label class="row"><input id="zExample" type="checkbox" ${z.example ? "checked" : ""}>保留示例面积标记</label>` : ""}
 <p class="warning" id="formHint"></p><div class="row actions">${button("应用到当前画面", "ok", "primary")}</div>`,
  );
  if ($("zExample"))
    $("zArea").oninput = () => {
      $("zExample").checked = false;
    };
  bind(d, {
    ok: () => {
      let a = +$("zArea").value,
        name = $("zName").value.trim(),
        ex = $("zExample")?.checked;
      if (!name || !a || a < 0.1 || a > 1e7) return hint("请输入名称与有效面积。");
      if (cfg.zones.some((o) => o !== z && o.name === name)) return hint("该区域名已存在。");
      d.close();
      guardChange(() =>
        changeConfig(() => {
          if (newZ) cfg.zones.push(z);
          zId = z.id;
          z.name = name;
          if (!m) {
            z.area = a;
            z.example = ex;
          }
        }),
      );
    },
  });
}
function beginDraw(type) {
  if (!stillValid) return toast("先导入素材并等待首帧");
  if (drawMode) endDraw(false);
  if (!isLive()) pause();
  drawMode = { type, pts: [], start: null, preview: null };
  $("drawBar").hidden = false;
  stage.classList.add("edit");
  $("zones").checked = true;
  $("drawHint").textContent = type.includes("line")
    ? "在入口两侧各点一次"
    : type === "cal"
      ? "顺序点击地面矩形四角"
      : "逐点画多边形，或拖出矩形";
  syncPlayer();
  drawOverlay(true);
}
function endDraw(repaint = true) {
  drawMode = null;
  $("drawBar").hidden = true;
  stage.classList.remove("edit");
  if (repaint) {
    syncPlayer();
    drawOverlay(true);
  }
}
function coord(ev) {
  let b = overlay.getBoundingClientRect();
  return [clamp((ev.clientX - b.left) / b.width, 0, 1), clamp((ev.clientY - b.top) / b.height, 0, 1)];
}
overlay.onpointerdown = (e) => {
  if (!drawMode) return;
  e.preventDefault();
  drawMode.start = coord(e);
  drawMode.wasEmpty = !drawMode.pts.length;
  overlay.setPointerCapture(e.pointerId);
};
function rect(p, q) {
  return [
    [p[0], p[1]],
    [q[0], p[1]],
    [q[0], q[1]],
    [p[0], q[1]],
  ];
}
overlay.onpointermove = (e) => {
  if (!drawMode?.start || !drawMode.wasEmpty || drawMode.type === "cal") return;
  const a = drawMode.start,
    b = coord(e);
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.025) {
    drawMode.pts = drawMode.type.includes("line") ? [a, b] : rect(a, b);
    drawMode.preview = true;
    drawOverlay(true);
  }
};
overlay.onpointerup = (e) => {
  if (!drawMode?.start) return;
  let l = drawMode.type.includes("line"),
    m = l ? 2 : drawMode.type === "cal" ? 4 : 16;
  if (!drawMode.preview && drawMode.pts.length < m) drawMode.pts.push(coord(e));
  drawMode.start = null;
  drawMode.preview = false;
  drawOverlay(true);
};
overlay.onpointercancel = () => {
  if (drawMode) drawMode.start = null;
};
$("undo").onclick = () => {
  if (drawMode) {
    drawMode.pts.pop();
    drawOverlay(true);
  }
};
$("cancel").onclick = () => endDraw();
$("finish").onclick = () => {
  if (!drawMode) return;
  let { pts, type } = drawMode;
  if (type.includes("line")) {
    if (pts.length !== 2 || Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) < 0.04)
      return toast("需要两个相隔足够远的端点。");
    endDraw();
    guardChange(() =>
      changeConfig(() => {
        if (type === "line") selectedLine().points = pts;
        else {
          let l = gate("入口 " + (cfg.lines.length + 1), pts);
          lId = l.id;
          cfg.lines.push(l);
        }
      }),
    );
    return;
  }
  if (!validPolygon(pts)) return toast("至少选三个点，区域需有面积且不能交叉。");
  if (type === "cal") {
    if (!solveQuad(pts, 1, 1)) return toast("请沿地面矩形依次选取四角，不能交叉。");
    endDraw();
    modal(
      "地面透视标定",
      `<p>按地面矩形的真实边长填写。点 1 到 2 为宽，点 2 到 3 为深。仅适用于同一个平面和固定机位。</p><div class="fields"><label>实测宽（米）<input id="cw" type="number" min=".1" step=".1" placeholder="点 1 到 2"></label><label>实测深（米）<input id="ch" type="number" min=".1" step=".1" placeholder="点 2 到 3"></label></div><label class="row"><input id="ca" type="checkbox" checked>同时把标定面设为观察区</label><p class="warning" id="formHint"></p><div class="row actions">${button("完成标定", "ok", "primary")}</div>`,
    );
    bind(d, {
      ok: () => {
        let w = +$("cw").value,
          h = +$("ch").value,
          ad = $("ca").checked,
          c = solveQuad(pts, w, h);
        if (!c || w * h < 0.1 || w * h > 1e7) return hint("请输入有效长宽。");
        if (ad && cfg.zones.length >= 6) return hint("区域数量已达上限，请取消同时设为观察区。");
        d.close();
        guardChange(() =>
          changeConfig(() => {
            cfg.cal = c;
            if (ad) {
              let q = zone("标定面 " + cfg.zones.length, pts);
              q.area = w * h;
              q.example = false;
              q.color = zoneColors[cfg.zones.length];
              cfg.zones.push(q);
              zId = q.id;
            }
          }),
        );
      },
    });
  } else if (type === "zone") {
    endDraw();
    guardChange(() =>
      changeConfig(() => {
        selected().poly = pts;
        selected().example = true;
      }),
    );
  } else {
    endDraw();
    let z = zone("区域 " + cfg.zones.length, pts);
    z.color = zoneColors[cfg.zones.length];
    zoneDialog(z, true);
  }
};

let eventSignature = "";
function renderEvents() {
  const filter = $("filter").value,
    all = engine.events.filter(
      (e) =>
        filter === "all" ||
        e.kind === filter ||
        (filter === "todo" && e.review === "待复核") ||
        (filter === "open" && ["待复核", "复核中", "需跟进"].includes(e.review)),
    );
  const sig = [reqToken, filter, all.length, engine.eventN, all[0]?.review].join(":");
  if (sig === eventSignature) return;
  eventSignature = sig;
  $("eventN").textContent = String(engine.eventN);
  const openCount = engine.events.filter((e) => ["待复核", "复核中", "需跟进"].includes(e.review)).length;
  $("todo").textContent = "未完成 " + openCount;
  $("eventList").innerHTML = all.length
    ? all
        .map(
          (e) =>
            `<button class="evt" data-e="${e.i}"><span class="row between"><strong>${esc(e.label)}</strong><time>${short(e.t)}</time></span><span class="row between"><small style="color:${e.level != null ? levelColors[e.level] : e.dir === 1 ? "#6ae6c7" : e.dir === -1 ? "#86baf6" : "#e0cb95"}">${esc(e.info)}</small><span class="flag">${esc(e.review)}</span></span></button>`,
        )
        .join("")
    : `<div class="eventBlank"><svg><use href="#pin"/></svg>暂无匹配事件<br><small>进出、等级变化和停留会出现在这里</small></div>`;
}
$("eventList").onclick = (ev) => {
  let btn = ev.target.closest("[data-e]");
  if (btn) reviewEvent(+btn.dataset.e);
};
function reviewEvent(i) {
  const e = engine.events.find((t) => t.i === i);
  if (!e) return;
  if (!isLive()) pause();
  const canPlay = isVid() && !!media.url,
    canSee = isSeq() && !!media.files.length;
  modal(
    "事件复核",
    `<div class="ring"><strong>${esc(e.label)}　${short(e.t)}</strong><p>${esc(e.info)}</p></div>
 ${canPlay ? '<video class="stageview" id="replay" muted playsinline controls></video><small>独立回看前后各 3 秒，不改变主窗口计数。可拖动核查原片。</small>' : canSee ? '<img class="stageview" id="replayImg" alt="对应序列图片">' : e.snap ? `<img src="${e.snap}" class="stageview" alt="事件记录"><small>${e.markersOnly ? "相机未录像，仅显示匿名标记。" : "本次会话内的事件预览。"}</small>` : '<p class="dim">该事件没有保留原画面。</p>'}
 ${canPlay || canSee ? '<div class="row actions">' + button("逐帧看此处", "goFrame", "mini primary") + (e.started != null ? button("查看首次变化", "onset", "mini") : "") + "</div>" : ""}
 <div class="formrow"><label for="reviewChoice">人工复核结论</label><select id="reviewChoice">${["待复核", "复核中", "已核对", "误报", "需跟进"].map((s) => `<option ${s === e.review ? "selected" : ""}>${s}</option>`).join("")}</select></div>
 <textarea ${e.kind === "flag" ? "hidden disabled" : ""} maxlength="180" placeholder="备注，勿录入个人信息" id="note">${esc(e.note)}</textarea><p class="explain">人工标记单独记录。请仅核对客流情况，勿记录个人信息。</p><div class="row actions">${button("保存复核", "ok", "primary")}</div>`,
  );
  if (canPlay) {
    const player = $("replay");
    player.src = media.url;
    player.muted = true;
    player.onloadedmetadata = () => {
      player.currentTime = Math.max(0, e.t - 3);
      player.play().catch(() => {});
    };
    player.ontimeupdate = () => {
      if (player.currentTime >= e.t + 3) player.pause();
    };
  } else if (canSee) {
    let n = media.times.reduce((p, v, j) => (Math.abs(v - e.t) < Math.abs(media.times[p] - e.t) ? j : p), 0);
    const image = $("replayImg"),
      url = URL.createObjectURL(media.files[n]);
    image.onload = image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  }
  const keep = () => {
    e.review = $("reviewChoice").value;
    if (e.kind !== "flag") e.note = $("note").value.trim();
    window.LocalHistory?.review(e);
    eventSignature = "";
    renderEvents();
  };
  const research = (t) => {
    const draft = { ...e, review: $("reviewChoice").value, note: $("note").value };
    d.close();
    window.FrameReview.open(t, draft);
  };
  bind(d, {
    goFrame: () => research(e.t),
    onset: () => research(e.started),
    ok: () => {
      keep();
      d.close();
      toast("已保存至本次值班记录");
    },
  });
}
function manual() {
  if (!engine.latest) return;
  const recordNumber = engine.nframes,
    savedCuts = engine.cuts,
    savedGaps = engine.discontinuities;
  if (!isLive()) pause();
  let r = engine.latest,
    reg = r.regions.find((z) => z.id === zId),
    name = selected().name;
  modal(
    "人工核对人数",
    `<div class="ring">${esc(name)}　/　${short(r.at)}　/　模型计数 <strong>${reg.n} 人</strong></div><p>请填写独立清点的参考人数。核对不会改变原计数，误差记录将列入报告。${isLive() ? "同一机位保存三次有效人工核数后，后续画面可显示校准参考。" : ""}</p>
 <label class="formrow">人工人数<input type="number" min="0" step="1" id="actual"></label><p id="diff" class="teal"></p><p class="warning" id="formHint"></p><div class="row actions">${button("记录核对结果", "ok", "primary")}</div>`,
  );
  const read = () => {
    const n = +$("actual").value;
    if (!$("actual").value || n < 0 || !Number.isInteger(n) || n > 1e6) return null;
    return {
      n,
      diff: n === 0 ? (reg.n === 0 ? "0%" : "参考为零") : ((Math.abs(n - reg.n) * 100) / n).toFixed(1) + "%",
    };
  };
  $("actual").oninput = () => {
    $("diff").textContent = read() ? "相对误差　" + read().diff : "";
  };
  bind(d, {
    ok: () => {
      const a = read();
      if (!a) return hint("请填写非负整数。");
      const e = engine.event({
        kind: "review",
        zone: reg.id,
        label: name,
        t: r.at,
        review: "已核对",
        count: reg.n,
        actual: a.n,
        info: "模型 " + reg.n + " / 人工 " + a.n + " · " + a.diff,
      });
      if (!isLive()) snapshotEv(e, isImage() ? photo : v);
      else window.FrameReview?.registerLive(r, reg, recordNumber, a.n, savedCuts, savedGaps);
      renderEvents();
      d.close();
      window.LocalHistory?.review(e);
      toast("已记录，误差 " + a.diff);
    },
  });
}
function zoom() {
  if (!stillValid) return;
  if (!isLive()) pause();
  const r = engine.latest,
    w = frameSize[0],
    h = frameSize[1],
    max = Math.min(2, 2800 / w, 2300 / h);
  modal(
    "放大核对 · 原帧与标记",
    `<div class="row between"><small>${short(r?.at || 0)} · 已暂停核对画面</small><div class="bar row">${button("适应", "fit")}${button("2 倍", "double")}${button("3 倍", "triple")}<label class="row"><input type="checkbox" id="zoomMarks" checked>显示标记</label></div></div><div class="scroller" id="scroll"><canvas id="zoomview"></canvas></div><p class="dim">滚动查看细节。橙色标出较低分数的候选。放大不改变计数。</p>`,
    true,
  );
  const c = $("zoomview"),
    ctx = c.getContext("2d"),
    saved = el("canvas"),
    marks = el("canvas");
  c.width = saved.width = marks.width = Math.round(w * max);
  c.height = saved.height = marks.height = Math.round(h * max);
  saved.getContext("2d").drawImage(isImage() ? photo : v, 0, 0, c.width, c.height);
  marks.getContext("2d").drawImage(overlay, 0, 0, c.width, c.height);
  const paint = () => {
    ctx.drawImage(saved, 0, 0);
    if ($("zoomMarks").checked) ctx.drawImage(marks, 0, 0);
  };
  function magnify(x) {
    c.style.width = x * 100 + "%";
    const b = $("scroll");
    b.scrollLeft = (b.scrollWidth - b.clientWidth) / 2;
    b.scrollTop = (b.scrollHeight - b.clientHeight) / 2;
  }
  bind(d, { fit: () => magnify(1), double: () => magnify(2), triple: () => magnify(3) });
  $("zoomMarks").onchange = paint;
  paint();
}
function currentReport() {
  const r = engine.latest;
  if (!r) return null;
  const annotations = engine.events.map(({ snap, markersOnly, ...x }) => ({ ...x, t: num(x.t, 3) }));
  return {
    version: "5.1.1",
    evidence: RangeView.meta(r),
    sampling: window.DutyOps?.sampling() || null,
    scan: window.FrameReview?.summary() || null,
    followUps: window.FrameReview?.checks() || [],
    reviewFrames: window.FrameReview?.records() || [],
    duty: ReviewCore.duty(engine, cfg, zId),
    created: new Date().toLocaleString("zh-CN", { hour12: false }),
    input: kindName[media.type],
    model: modes[r.mode] || modes[mode],
    engine: r.engine,
    settings: {
      targetFps: fpsTarget,
      frameEdge: resolution,
      secondsBetweenPhotos: interval,
      dwell: cfg.dwell,
      hold: cfg.hold,
      confirm: cfg.confirm,
      threshold: cfg.threshold || "自动",
      lastThreshold: r.threshold,
      calibration: cfg.cal ? { points: cfg.cal.pts, width: cfg.cal.w, depth: cfg.cal.h } : null,
    },
    span: [num(engine.first, 3), num(engine.last, 3)],
    frames: engine.nframes,
    interruptions: engine.discontinuities,
    cuts: engine.cuts,
    avgMs: stats.length ? num(stats.reduce((s, a) => s + a.ms, 0) / stats.length) : null,
    regions: cfg.zones.map((z) => {
      let st = engine.zones.get(z.id),
        q = st.snapshot;
      return {
        name: z.name,
        polygon: z.poly,
        area: num(q.area, 2),
        source: q.calibrated ? "标定" : z.example ? "示例" : "手填",
        thresholds: z.cuts,
        basis: q.basis || null,
        cameraReference: window.FrameReview?.reference(r.estimate, z.id, r.mode, r.at, q.n) || null,
        n: q.n,
        peak: q.peakAt == null ? null : q.peak,
        peakAt: num(q.peakAt, 2),
        density: q.withheld ? null : num(q.d, 2),
        level: q.withheld ? "候选待核" : levelNames[q.level],
        alert: r.still ? null : levelNames[q.alert],
        clocks: q.clocks || [],
        predict: q.pred?.points || null,
        timeline: st.graph,
      };
    }),
    gates: cfg.lines.map((l) => ({
      name: l.name,
      points: l.points,
      reverse: l.flip,
      zone: cfg.zones.find((z) => z.id === l.zone)?.name || null,
      ...engine.lines.get(l.id),
    })),
    events: annotations,
    eventCount: engine.eventN,
    notes:
      "本机统计，仅供人工复核。图像、文件名、轨迹与人员编号未写入报告。主统计不含跳转前时段。前后复查与逐帧记录单列，跨重算保留至换片，不计入进出。趋势为估计。",
  };
}
function table(labels, rows) {
  return `<table class="dataTable"><thead><tr>${labels.map((k) => "<th>" + esc(k) + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((k) => "<td>" + esc(k) + "</td>").join("") + "</tr>").join("")}</tbody></table>`;
}
function htmlReport(data, long = false) {
  return `<h1>潮尺 · 值班报告</h1><p>${esc(data.created)}　/　${data.input}　/　${data.model}　/　${data.engine}</p>
 <p>本次 ${short(data.span[0])} – ${short(data.span[1])}　·　实际检测 ${data.frames} 帧　·　时序中断 ${data.interruptions} 次 · 画面突变 ${data.cuts} 次　·　${data.avgMs ? "平均处理 " + data.avgMs + " ms" : "重算片段"}</p>
 ${data.evidence ? `<p>${esc(data.evidence.method)}　·　全画面估计 ${data.evidence.total} 人，人体框 ${data.evidence.body} 个${data.evidence.head == null ? "" : "，头部候选 " + data.evidence.head + " 个"}。${esc(data.evidence.note)}${esc(data.evidence.flags.join(" "))}</p>` : ""}
 ${data.sampling?.note ? "<p>" + esc(data.sampling.note) + "</p>" : ""}
 ${data.scan ? "<h2>最近一次区间复算</h2><p>" + esc(data.scan.note) + "</p>" : ""}
 <h2>本次复核依据</h2>${table(
   ["区域", "状态", "观察量", "下一项人工核对"],
   data.duty.map((p) => [p.name, p.status, p.info, p.advice]),
 )}
 <p>近 10 秒的前后各 3 秒取人数中位数。仅统计关联计数线，不以净过线人次代替区域人数。示例面积或默认阈值仅供演示。</p>
 <h2>区域人数与峰值</h2>${table(
   ["区域", "面积 m²", "当前", "峰值", "峰值时刻", "人/百㎡", "即时", "持续"],
   data.regions.map((r) => [
     r.name,
     r.area + " " + r.source,
     r.n,
     r.peak ?? "—",
     r.peakAt == null ? "—" : short(r.peakAt),
     r.density ?? "—",
     r.level,
     r.alert || "—",
   ]),
 )}
 <h2>出入口统计</h2>${
   data.frames < 2
     ? "<p>单帧不提供通行统计。</p>"
     : table(
         ["计数线", "进入", "离开", "净流入", "关联区域"],
         data.gates.map((l) => [l.name, l.plus, l.minus, l.plus - l.minus, l.zone || "独立"]),
       )
 }
 <h2>未来 10 分钟</h2>${data.regions.map((r) => "<p>" + esc(r.name) + "　" + (r.predict ? "约 " + r.predict[9][0] + " 人，参考范围 " + r.predict[9][1] + "–" + r.predict[9][2] + " 人。" : "有效历史不足，不给出估值。") + "</p>").join("")}
 <h2>事件与复核</h2><p>共 ${data.eventCount} 条，列出最近 ${Math.min(data.events.length, long ? 500 : 8)} 条。${data.events.filter((e) => e.review === "待复核").length} 条在存记录待复核。</p>
 ${
   data.events.length
     ? table(
         ["片段时间", "区域或线", "事件", "结论", "备注"],
         data.events
           .slice(0, long ? 500 : 8)
           .map((e) => [short(e.t), e.label, e.info, e.review, e.note || ""]),
       )
     : ""
 }
 <h2>同一区域前后复查</h2>${
   data.followUps.length
     ? table(
         ["分析段与区域", "起止时间", "人数变化", "关联线进 / 出", "现场反馈"],
         data.followUps
           .slice(0, long ? 200 : 8)
           .map((r) => [
             r.segment + " / " + r.zone + (r.demo ? "（演示）" : ""),
             ReviewCore.clock(r.start) + " 至 " + ReviewCore.clock(r.end),
             r.before + " → " + r.after + "（" + ReviewCore.sign(r.change) + "）",
             r.plus == null ? "未关联" : r.plus + " / " + r.minus,
             r.feedback,
           ]),
       )
     : "<p>未保存前后对照。</p>"
 }
 <h2>逐帧研究 · 单独记录</h2>${
   !data.reviewFrames.length
     ? "<p>未保存研究帧。</p>"
     : table(
         ["帧号", "素材时刻", "范围", "模式", "模型", "人工", "误差", "分类"],
         data.reviewFrames
           .slice(0, long ? 500 : 10)
           .map((a) => [
             a.frame,
             a.time,
             a.zone,
             a.method,
             a.count,
             a.actual ?? "—",
             a.error ?? "—",
             a.reason,
           ]),
       )
 }
 <p><small>${esc(data.notes)} 默认门槛用于演示。不同区域可能重叠，不累加人数。报告只截至打开报告时。</small></p>`;
}
function download(name, s, type) {
  const a = el("a");
  a.href = URL.createObjectURL(new Blob([s], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function report() {
  if (!engine.latest) return toast("请先分析一张图片或一段视频。");
  if (!isLive()) pause();
  const data = currentReport(),
    date = new Date().toISOString().replace(/[:.-]/g, "").slice(0, 15),
    name = "潮尺-值班记录-" + date;
  const contents = htmlReport(data, true);
  const styles =
    "body{max-width:1000px;margin:36px auto;padding:0 20px;font:15px/1.65 system-ui;color:#152d3f;overflow-wrap:anywhere}h1{border-bottom:3px solid #137869;padding-bottom:12px}h2{font-size:18px;color:#115c54;margin:24px 0 8px}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #dae3eb;padding:9px 7px;text-align:left;vertical-align:top}th{background:#e8f4f1}tr{break-inside:avoid}small{color:#49636f} @media print{body{font-size:10pt;margin:0}table{font-size:9pt}}";
  modal(
    "本次分析快照",
    `<div class="row actions" style="margin:0 0 16px">${button("下载报告", "html", "primary")}${button("打印 / PDF", "print")}${button("导出 CSV", "csv")}${button("导出 JSON", "json")}</div><div style="overflow-x:auto">${htmlReport(data)}</div>`,
    true,
  );
  bind(d, {
    html: () =>
      download(
        name + ".html",
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>潮尺值班报告</title><style>' +
          styles +
          "</style>" +
          contents,
        "text/html;charset=utf-8",
      ),
    print: () => {
      $("printArea").innerHTML = contents;
      window.print();
    },
    json: () => download(name + ".json", JSON.stringify(data, null, 2), "application/json"),
    csv: () => {
      const rows = [
        ["时间（秒）", "区域", "人数", "密度（人/百平方米）", "即时等级", "面积依据", "持续等级"],
      ];
      for (let z of data.regions)
        for (let a of z.timeline)
          rows.push([
            a.t,
            z.name,
            a.n,
            a.d,
            levelNames[a.level],
            z.source,
            a.confirmed == null ? "—" : levelNames[a.confirmed],
          ]);
      download(
        name + ".csv",
        "\uFEFF" +
          rows
            .map((line) =>
              line
                .map((c) => {
                  let s = String(c);
                  if (/^\s*[=+@-]/.test(s)) s = "'" + s;
                  return '"' + s.replaceAll('"', '""') + '"';
                })
                .join(","),
            )
            .join("\r\n"),
        "text/csv;charset=utf-8",
      );
    },
  });
}

function sampleDialog() {
  modal(
    "切换验证素材",
    `<p class="explain">实拍视频为公开授权街景片段，在本机逐次识别。切换素材将重置统计。</p>
 <div class="choices"><button data-action="crossing"><img src="/samples/crossing.jpg" alt="大型路口">涩谷路口 · 远景<small>密集人流，默认动态估算</small></button>
 <button data-action="walk"><img src="/samples/walk.jpg" alt="过街行人">斑马线 · 行人<small>前景短线，默认动态估算</small></button>
 <button data-action="street" style="grid-column:1/-1"><img src="/samples/street.jpg" alt="夜间人流" style="object-position:center 60%">夜间路口 · 连续机位<small>62.5 秒完整场景，适合看 30 秒后的趋势与聚集变化</small></button><button data-action="rink">冰场 · 单张图<small>Open Images　/　参考 24 人</small></button>
 <button data-action="plaza">广场 · 单张图<small>Open Images　/　参考 22 人</small></button></div>
 <p class="dim">Basile Morin · CC BY-SA 4.0　/　Amada44 与 Gst · CC BY-SA 3.0。视频已静音转码，部分为节选。详见随包素材说明。</p>`,
  );
  function change(name) {
    d.close();
    safeChange(() => {
      if (["walk", "crossing", "street"].includes(name)) {
        sampleClip(name);
      } else {
        openImages(
          ["/samples/" + name + ".jpg"],
          null,
          name === "rink" ? "冰场 · 单图核对" : "远景广场 · 单图核对",
          name === "rink"
            ? "Open Images · Joint Hometown News Service · CC BY 2.0"
            : "Open Images · Vince Alongi · CC BY 2.0",
        );
      }
    });
  }
  bind(
    d,
    Object.fromEntries(["walk", "crossing", "street", "rink", "plaza"].map((s) => [s, () => change(s)])),
  );
}
function inputDialog() {
  if (!ready) return toast("请等待模型加载完成。");
  if (!isLive()) pause();
  modal(
    "导入本机素材",
    `<div class="choices">
 <button data-action="movie">视频文件<small>MP4、MOV、WebM · 可逐帧检查</small></button>
 <button data-action="image">单图 / 连续图片<small>JPG、PNG、WebP · 同机位按文件名排序</small></button>
 <button data-action="folder">持续读取图片目录<small>仅限支持目录授权的桌面浏览器</small></button>
 <button ${$("samples").hidden ? "hidden" : ""} data-action="sample">内置实拍样例<small>三段视频、两张公开测试图</small></button>
 <button data-action="test3" style="grid-column:1/-1" ${isLive() ? "disabled" : ""}>三图独立自测<small>现场换图 · 逐张计时、隐藏结果、独立核数。保留当前任务。</small></button></div>
 <div class="ring">也可将视频或图片拖入画面。只使用获准的现场测试素材，不接真实监控。长视频和手机编码建议使用桌面 Chrome 或 Safari。</div>`,
  );
  bind(d, {
    test3: () => {
      d.close();
      const input = $("trialFiles");
      input.value = "";
      input.onchange = () => StillTrial([...input.files]);
      input.click();
    },
    movie: () => {
      d.close();
      $("files").accept = "video/*,.mp4,.mov,.webm,.m4v,.qt";
      $("files").multiple = false;
      $("files").click();
    },
    image: () => {
      d.close();
      $("files").accept = "image/jpeg,image/png,image/webp,image/bmp";
      $("files").multiple = true;
      $("files").click();
    },
    folder: () => {
      d.close();
      yesNo(
        "请选择专用图片目录",
        "只读取该目录顶层的图片，包含已有图片与后续新增图。不会改写原文件，也不会扫描子目录。切换后将清空本次记录。",
        "选择目录",
        folderStart,
      );
    },
    sample: sampleDialog,
  });
}
function help() {
  if (!isLive()) pause();
  modal(
    "潮尺 5.1 · 现场操作",
    `<div class="help">
 <h3>1　先选素材与机位</h3><p>导入授权视频或同一固定机位的连续照片，或拖入画面。镜头移动、缩放、切换机位都会影响计数。相机必须手动授权，关闭、退出或切到后台即停止。使用摄像头时不读取音频。</p>
 <h3>2　选检测方式</h3><p>导入视频默认“动态估算”，实时计算框和密度。导入单图默认“多尺度精查”，启用头部模型时可见紫色点。点击“计数依据”核对差异。区域人数按位置分配，进出只数有连续轨迹的框。动态模式在判断为近垂直拍摄时会自动使用高位俯拍，也可手动指定。新机位在逐帧研究中保存三次独立核数，后续帧可看校准参考。它并不替换原估计。按“导入素材 → 三图独立自测”逐图核对计数与 1 秒目标。逐帧研究可用“框选放大复算”重新识别局部。</p>
 <p>远景增强会扫描全图和六个重叠局部。全图高速适合快速移动。街景快检用更宽的人体模型，对街景人物遮挡可用作对照。遮挡优先估计头部中心点，密集精查适合慢放。两种目标不混加。橙框为低置信度候选。编号只在本次片段中短暂使用。</p>
 <h3>3　设置地面、区域和方向</h3><p>在区域面板拖出矩形或依次点多边形顶点。可点选四个顺序排列的地面矩形角点，用真实长宽计算地面内的区域面积。人体用脚点估计，头部模式不宜直接用头顶代替地面位置进行精确标定。</p>
 <p>出入口面板可画有方向的线，箭头指向进入。检测框需越过缓冲范围后持续确认。每条线独立计数。改变配置会分段重置；请先导出旧片段。</p>
 <h3>4　播放与核对</h3><p>空格播放或暂停。点击单步按钮到下一检测采样点。F 或左右方向键打开逐帧研究，按原片时间戳前后逐帧，人工点数、试不同模型或逐帧检测一小段。复盘不影响主画面。重播、换片或跳转从新位置重新计数。疑似突变会断开旧轨迹和趋势，保留片段累计过线记录。不同机位请重新标定。实时处理取最新帧，未分析的画面不补算。采样偏低时请用 0.5× 或 0.25×。临时编号和短轨迹可能因遮挡或目标交错而中断。</p>
 <h3>5　值班问答与复查</h3><p>点「值班问答」边看边问。回复引用提问时的本机统计，不读原片。点「标记待核」记录区域与素材时刻，不能写入个人信息。三档分开计时，右上角可同时看到即时与持续等级。视频出现过线长间隔时，请在「逐帧研究」独立复查。</p>
 <h3>6　事件与报告</h3><p>点「查看依据」记下起点，继续播放后用「前后复查」记录变化和人工反馈。跳转、重算、切镜或检测中断后不能跨段比较。单击事件回看原片或当时的标记。只在本机内存保留最近 500 个事件与最近 4 小时的按秒统计。导出文件不含原片、照片或人员编号。请勿把个人信息写入备注。所有提示均需人工复核。</p>
 <h3>离线说明</h3><p>网页将待检测的帧交给这台机器的回环服务。只有你确认兼容转换时，macOS 才会在私有临时目录内写入所选文件，正常结束后清理。关闭程序前请导出本次报告。请仅使用已获授权的素材。</p></div>`,
  );
}
$("explain").onclick = () => {
  let p = engine.zones.get(zId)?.snapshot?.pred;
  modal(
    "十分钟趋势如何计算",
    `<div class="help"><h3>以素材时间为准</h3><p>至少需要 30 秒历史和 6 个有数据的五秒分段。最近 150 秒内按五秒取人数中位数，使用相隔至少十秒的分段计算变化速度的中位数，降低短时抖动影响。</p><h3>保守外推</h3><p>已手动绑定真实出入口并具备流量数据时，人数斜率占 70%，近期净流入速率占 30%。对变化速度按有效历史长度限幅，向近期人数中位数收缩，趋势增量每分钟乘 0.62。虚线是估计，阴影是基于人数波动的情景范围，并非统计置信区间。</p>
 <h3>当前区域 · ${esc(selected().name)}</h3>${
   p
     ? table(
         ["未来", "预计人数", "参考范围"],
         p.points.map(([n, a, b], i) => [i + 1 + " 分钟", n, a + "–" + b]),
       )
     : "<p>当前有效历史不足，暂不估计。</p>"
 }<p>未做真实十分钟预测精度验证。不能用于自动疏导或处置。</p></div>`,
  );
};
$("play").onclick = playPause;
$("restart").onclick = () => seekTo(0, true);
$("stepper").onclick = () => {
  if (playing) pause();
  if (working) return toast("请等待上一帧检测完成");
  if (isSeq() && seqIndex === media.files.length - 1) return toast("已到最后一张");
  seekTo(isSeq() ? seqIndex + 1 : v.currentTime + 1 / fpsTarget, false, true);
};
let resumeSeek = false;
$("seek").oninput = () => {
  if (!seeking) {
    resumeSeek = playing;
    seeking = true;
    pause();
  }
  $("current").textContent = fmt(isSeq() ? media.times[+$("seek").value] : +$("seek").value);
};
$("seek").onchange = () => {
  let t = +$("seek").value;
  seekTo(t, resumeSeek);
  resumeSeek = false;
};
$("speed").onchange = (e) => {
  rate = +e.target.value;
  if (isVid()) v.playbackRate = rate;
  clockReset();
  if (isSeq() && playing) {
    clearTimeout(seqTimer);
    sequencePlay();
  }
};
$("info").onclick = help;
$("open").onclick = $("emptyOpen").onclick = inputDialog;
$("files").onchange = (e) => {
  let files = [...e.target.files];
  e.target.value = "";
  inputList(files);
};
$("camera").onclick = () => {
  if (media.type === "camera") {
    $("stopCam").click();
    return;
  }
  if (!ready) return toast("等待模型加载后再试。");
  if (!isLive()) pause();
  yesNo(
    "打开这台电脑的摄像头？",
    "请只在获准的测试环境使用，并取得画面内人员同意。仅在本机分析，不录制视频或音频。选择继续将清空之前的统计。",
    "允许并打开相机",
    openCamera,
  );
};
$("stopCam").onclick = () => {
  if (media.type === "camera") {
    endDraw(false);
    stopCamera();
    v.pause();
    playing = false;
    v.hidden = true;
    stillValid = false;
    reqToken++;
    controller?.abort();
    working = false;
    media.type = "stopped";
    media.title = "相机已关闭";
    $("sourceType").textContent = "已停止";
    $("source").textContent = media.title;
    g.clearRect(0, 0, overlay.width, overlay.height);
    $("empty").hidden = false;
    $("empty").querySelector("h2").textContent = "相机已关闭，可导出本次报告";
    syncPlayer();
    updateUI();
    notice("已停止摄像头，不再采集画面。只保留统计和事件标记。");
  } else if (media.type === "folder") {
    endDraw(false);
    folderKey++;
    reqToken++;
    controller?.abort();
    working = false;
    clearTimeout(watchTimer);
    media.type = "stopped";
    $("sourceType").textContent = "已停止";
    syncPlayer();
    notice("已停止监听。最终统计可导出。");
  }
};
kindName.stopped = "已停止的实时输入";
$("samples").onclick = () => {
  if (!isLive()) pause();
  sampleDialog();
};
$("clear").onclick = () => safeChange(() => resetSource());
$("dismiss").onclick = () => notice();
$("big").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $("desk").requestFullscreen();
  } catch {
    document.body.classList.toggle("full");
    toast("可用浏览器的全屏命令进入大屏模式。");
  }
};
$("zoom").onclick = zoom;
$("report").onclick = report;
$("manual").onclick = manual;
$("basisOpen").onclick = RangeView.explanation;
$("mode").onclick = () => {
  if (!isLive()) pause();
  modal(
    "检测模式",
    `<div class="help"><p>选择后从当前画面开始新的统计片段。可在右侧“检测”页设置门槛和目标频率。</p></div><div class="choices">${Object.keys(
      modes,
    )
      .map(
        (k, i) =>
          `<button class="${k === mode ? "on" : ""}" data-mode="${k}">${modes[k]}<small>${modeInfo[k]}</small></button>`,
      )
      .join("")}</div>`,
  );
  d.querySelectorAll("[data-mode]").forEach(
    (b) =>
      (b.onclick = () => {
        d.close();
        if (mode !== b.dataset.mode) guardChange(() => changeDetector(b.dataset.mode));
      }),
  );
};
$("tabs")
  .querySelectorAll("button")
  .forEach((b) => (b.onclick = () => tab(b.dataset.panel)));
$("filter").onchange = renderEvents;
const layerNames = ["boxes","trails","pointLayer","ids"];
function updateLayers() {
 const on = layerNames.some(k => $(k).checked);
 $("inspectLayers").textContent = on ? "返回热图" : "逐人核对";
 $("inspectLayers").setAttribute("aria-pressed",String(on));
}
let lastHeatRange="0";
$("inspectLayers").onclick=()=>{
 const enter = !layerNames.some(k => $(k).checked);
 if(enter) lastHeatRange=$("heat").value;
 for (const k of layerNames) $(k).checked=enter && k!=="ids";
 $("heat").value=enter?"-1":lastHeatRange==="-1"?"0":lastHeatRange;
 $("heat").onchange();
};
for (let name of ["boxes", "ids", "zones", "trails", "heat", "pointLayer"])
  $(name).onchange = () => {
    updateLayers();
    heatStamp = null;
    drawOverlay(true);
  };
for (let eventName of ["dragenter", "dragover", "drop"])
  document.addEventListener(eventName, (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    if (d.open) return;
    $("dropHint").hidden = eventName === "drop";
    if (eventName === "drop") inputList([...e.dataTransfer.files]);
  });
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("dropHint").hidden = true;
});
document.addEventListener("keydown", (e) => {
  if (
    d.open ||
    /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) ||
    (e.target.tagName === "BUTTON" && e.code === "Space")
  )
    return;
  if (e.key === "Escape" && drawMode) endDraw();
  if (e.key === "Enter" && drawMode) $("finish").click();
  if (e.code === "Space") {
    e.preventDefault();
    playPause();
  }
  if (
    (e.code === "KeyF" || e.key === "ArrowRight" || e.key === "ArrowLeft") &&
    !drawMode &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !$("review").disabled
  ) {
    e.preventDefault();
    window.FrameReview.open(nowTime(), null, e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0);
  }
});
new ResizeObserver(() => {
  setSize(...frameSize);
  drawChart();
}).observe(stage);
function background() {
  window.LocalHistory?.record();
  window.FrameReview?.suspend();
  if (media.type === "camera") {
    $("stopCam").click();
    if (d.open) d.close();
  } else if (playing) pause();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) background();
});
window.addEventListener("pagehide", () => {
  background();
  stopCamera();
  folderKey++;
  controller?.abort();
});
async function boot() {
  resetSource();
  $("empty").hidden = true;
  loading("准备离线推理…");
  for (let i = 0; i < 280; i++) {
    try {
      const r = await fetch("/api/status", { cache: "no-store" });
      server = await r.json();
      if (server.error) {
        loading(server.error);
        return;
      }
      if (server.ready && !server.enhanced?.done) {
        loading("预热远景与密集人群模型…");
        await sleepTick(250);
        continue;
      }
      if (server.ready) {
        for (const k of ["motion", "still", "height"]) if (!server.enhanced[k]) delete modes[k];
        ready = true;
        $("engineStatus").classList.add("ready");
        $("engineStatus").textContent =
          server.engine +
          (server.enhanced.still ? " · 本机识别" : server.enhanced.motion ? " · 轻量模式" : " · 基础模式");
        const hasSamples = ["crossing.mp4","walk.mp4","street.mp4"].every(name=>server.videos.includes(name));
        $("samples").hidden = !hasSamples;
        if (hasSamples) {
          const query = new URLSearchParams(location.search);
          const clip = query.get("clip"),
            frameNumber = Number(query.get("frame"));
          const study =
            ["walk", "crossing", "street"].includes(clip) &&
            server.videos.includes(clip + ".mp4") &&
            Number.isSafeInteger(frameNumber) &&
            frameNumber >= 1;
          const chatRequested = query.get("panel") === "ask";
          await sampleClip(
            study || (["walk", "street", "crossing"].includes(clip) && server.videos.includes(clip + ".mp4"))
              ? clip
              : "crossing",
          );
          if (server.enhanced.still && !server.scene) notice("背景检查未加载。请核对完整模型文件。");
          if (!server.enhanced.still)
            notice(
              server.enhanced.motion
                ? "头部精查未加载，当前使用动态估算。"
                : "增强模型不可用。当前使用基础检测，请核对本机模型。",
            );
          if (chatRequested && !study && stillValid && !d.open) window.WatchChat.show();
          if (
            study &&
            media.type === "demo" &&
            media.url === "/samples/" + clip + ".mp4" &&
            stillValid &&
            !d.open
          ) {
            await window.FrameReview.open(0, null, frameNumber - 1);
            if ($("rvNo") && +$("rvNo").value === frameNumber && $("rvSave") && !$("rvSave").disabled) {
              if (query.get("compare") === "1") $("rvCompare").click();
              if (query.get("range") === "all" && +$("rvNo").max <= 600) {
                $("rvA").value = 1;
                $("rvB").value = $("rvNo").max;
              }
            }
          }
        } else {
          loading();
          $("empty").hidden = false;
          mode = server.enhanced.motion ? "motion" : server.crowd ? "crowd" : "far";
          syncPlayer();
        }
        return;
      }
    } catch (e) {
      if (i > 6) {
        loading();
        notice("本机服务不可用，请重新启动潮尺后刷新。" + e.message);
        return;
      }
    }
    await sleepTick(400);
  }
  loading();
  notice("推理引擎未完成初始化，请检查完整解压包。");
}
window.addEventListener("DOMContentLoaded", () => {
  pulse();
  boot();
});
