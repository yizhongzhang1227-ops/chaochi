/* Review and duty view are kept out of the live Analyzer. Only confirmed, non-image notes enter the report. */
(function () {
  "use strict";
  const core = ReviewCore,
    clock = core.clock;
  let reader = null,
    s = null,
    book = [],
    batch = null,
    sourceEpoch = 0,
    segment = 0;
  let checks = [],
    anchors = new Map();
  function snapshot(z, t) {
    const a = engine.zones.get(z.id).snapshot;
    const lines = cfg.lines.filter((l) => l.zone === z.id).map((l) => engine.lines.get(l.id));
    return {
      t: +t.toFixed(6),
      segment,
      zone: z.name,
      cut: engine.cuts,
      gap: engine.discontinuities,
      count: a.n,
      level: levelNames[a.level],
      area: +a.area.toFixed(2),
      demo: (!a.calibrated && z.example) || z.cuts.every((v, i) => v === [4, 7, 10][i]),
      plus: lines.length ? lines.reduce((sum, c) => sum + c.plus, 0) : null,
      minus: lines.length ? lines.reduce((sum, c) => sum + c.minus, 0) : null,
    };
  }
  const sameView = (a, b) =>
    a && a.segment === b.segment && a.cut === b.cut && a.gap === b.gap && a.zone === b.zone;
  function evidence(rows, at) {
    if (engine.latest.still) return;
    const snap = new Map(cfg.zones.map((z) => [z.id, snapshot(z, at)]));
    const slot = $("dutyFollow");
    slot.innerHTML = `<div class="row between"><b>同一区域前后复查</b><select id="checkZone" aria-label="前后复查范围">${rows.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></div>
 <p id="followExplain"></p>
 <div class="row between" id="checkForm"><label for="fieldChoice">现场反馈</label><select id="fieldChoice">${["尚未核实", "通行正常", "排队仍在", "通行改善", "画面不清", "需继续观察"].map((k) => `<option>${k}</option>`).join("")}</select></div>
 <div class="row actions"><button class="mini" id="markStart">记为起点</button><button class="primary mini" id="markEnd">保存复查</button></div>
 <small id="checkHint" role="status"></small>`;
    $("checkZone").value = anchors.has(zId) ? zId : rows.find((p) => anchors.has(p.id))?.id || rows[0].id;
    const explain = () => {
      const id = $("checkZone").value,
        b = snap.get(id),
        a = anchors.get(id);
      const valid = sameView(a, b),
        advanced = valid && b.t > a.t;
      $("checkForm").hidden = !advanced;
      $("markEnd").disabled = !advanced;
      $("markStart").textContent = valid ? "重设起点" : "记为起点";
      $("markStart").disabled = valid && !advanced;
      $("fieldChoice").selectedIndex = 0;
      const net =
        b.plus == null
          ? "没有关联进出线"
          : "关联线进 " + (b.plus - (a?.plus || 0)) + "、出 " + (b.minus - (a?.minus || 0));
      $("followExplain").textContent = advanced
        ? clock(a.t) +
          " → " +
          clock(b.t) +
          "　" +
          a.count +
          " → " +
          b.count +
          " 人（" +
          core.sign(b.count - a.count) +
          "） · " +
          net +
          "。" +
          (b.demo ? "示例分档。" : "") +
          "人数变化不说明原因。"
        : valid
          ? "已记下 " + clock(a.t) + " 的 " + a.count + " 人。关闭本窗并继续播放，再点「前后复查」。"
          : a
            ? "画面或检测连续性已改变，请重新记录起点。"
            : "当前 " + clock(b.t) + "，" + b.count + " 人。记下这个时刻，继续播放后再回到此处对照。";
      $("checkHint").textContent = "本次素材已保存 " + checks.length + " 组。换片前可从值班报告导出。";
    };
    $("checkZone").onchange = explain;
    $("markStart").onclick = () => {
      const id = $("checkZone").value;
      anchors.set(id, snap.get(id));
      explain();
      refresh();
    };
    $("markEnd").onclick = () => {
      const id = $("checkZone").value,
        a = anchors.get(id),
        b = snap.get(id);
      if (!sameView(a, b) || b.t <= a.t) return;
      if (checks.length >= 200) {
        $("checkHint").textContent = "已达 200 组，请先导出值班报告。";
        return;
      }
      checks.unshift({
        segment: a.segment,
        zone: b.zone,
        area: b.area,
        demo: b.demo,
        start: a.t,
        end: b.t,
        before: a.count,
        after: b.count,
        change: b.count - a.count,
        levelBefore: a.level,
        levelAfter: b.level,
        plus: b.plus === null ? null : b.plus - a.plus,
        minus: b.minus === null ? null : b.minus - a.minus,
        feedback: $("fieldChoice").value,
      });
      anchors.delete(id);
      explain();
      refresh();
      $("checkHint").textContent = "已保存第 " + checks.length + " 组，结果会写入值班报告。";
    };
    explain();
  }
  function refresh() {
    const rows = core.duty(engine, cfg, zId),
      p = rows[0];
    $("watch").disabled = !p;
    $("watch").textContent = anchors.size ? "前后复查" : "查看依据";
    $("duty").dataset.tone = p && !p.demo ? p.level : "demo";
    $("dutyFlag").textContent = !p ? "值守提示" : p.demo ? "演示参考" : p.local ? "优先复核" : "当前观察";
    $("dutyTitle").textContent = !p
      ? "等待分析"
      : p.name + "　" + p.n + " 人　·　" + p.status.replace("演示 · ", "");
    $("dutyText").textContent = !p
      ? "先圈定拍照区、通行口等需要分别观察的范围。"
      : (p.delta ? "近 10 秒 " + p.delta.start + " → " + p.delta.end + " 人　" : "") +
        (p.net == null ? "" : "关联线净 " + core.sign(p.net) + "　") +
        p.advice;
  }
  function dutyWindow() {
    if (!engine.latest) return;
    if (!isLive()) pause();
    const rows = core.duty(engine, cfg, zId),
      t = engine.last;
    modal(
      "值守摘要 · " + clock(t),
      `<div class="inspectLead">先核对哪一处，为什么</div>
 <p class="explain">这是打开窗口时的快照。优先展示已填面积或已标定，且修改过示例阈值的区域，再按当前与持续等级中的较高者、局部区域、近期增量排列。顺序只辅助查看，不代表现场处置等级。</p>
 <div class="watchRows">${rows
   .map(
     (p) => `<article>
 <div class="row between"><b>${esc(p.name)}　${p.n} 人</b><span style="color:${p.demo ? "var(--sub)" : levelColors[p.level]}">${p.status}　/　即时${levelNames[p.level]}</span></div>
 <p>${esc(p.info)}</p><div class="row between"><small>${esc(p.advice)}</small><div class="row"><button class="mini" data-zone="${p.id}">定位区域</button>${isVid() || (isImage() && !isLive()) ? `<button class="mini primary" data-study="${p.id}">逐帧核对</button>` : ""}</div></div></article>`,
   )
   .join("")}</div>
 <div id="dutyFollow" class="checkCard" ${engine.latest.still ? "hidden" : ""}></div>
 <p class="explain">人数变化比较最近 10 秒首尾各 3 秒的中位数。仅汇总已关联的进出线。人数与通行人次可能不同，区域重叠也不能相加。中断和切镜后重新积累。</p>
 <div class="row actions">${button("设置区域和面积", "areas") + button("核对关联线", "lines") + button("核对预警阈值", "alerts")}</div>`,
    );
    evidence(rows, t);
    d.querySelectorAll("[data-zone],[data-study]").forEach(
      (b) =>
        (b.onclick = () => {
          zId = b.dataset.zone || b.dataset.study;
          d.close();
          tab("zone");
          updateUI();
          drawOverlay(true);
          drawChart();
          if (b.dataset.study) open(t);
        }),
    );
    bind(d, {
      areas: () => {
        d.close();
        tab("zone");
      },
      lines: () => {
        d.close();
        tab("line");
      },
      alerts: () => {
        d.close();
        tab("alarm");
      },
    });
  }
  function release() {
    if (!s) return;
    s.detailJob?.abort();
    s.startup.abort();
    s.job?.abort();
    s.batchJob?.abort();
    s.observer?.disconnect();
    if (s.autoplay) clearTimeout(s.autoplay);
    s = null;
  }
  function reset() {
    sourceEpoch++;
    segment = 0;
    release();
    reader?.dispose();
    reader = null;
    book = [];
    cameraChecks.length = 0;
    batch = null;
    checks = [];
    anchors.clear();
    if (d.open && d.classList.contains("research")) d.close();
  }
  const active = (o) =>
    !!o && o === s && d.open && d.classList.contains("research") && o.epoch === sourceEpoch;
  function state(o, txt, warn = false) {
    if (active(o)) {
      $("rvState").textContent = txt;
      $("rvState").classList.toggle("warning", warn);
    }
  }
  const errorText = (e) =>
    /[一-龥]/.test(e?.message || "")
      ? e.message
      : "当前文件未能精确解码，请使用 H.264 MP4 或同机位连续图片。";
  function layout(origin) {
    return `<div class="rvSub"><span id="rvOrigin">${esc(origin)}</span><span>独立复盘 · 不改变主画面的进出、预警与趋势</span></div>
 <div class="rvLayout">
 <div class="rvView">
   <div id="rvScreen"><div id="rvScroll"><canvas id="rvImage" role="img" aria-label="当前帧，可开启人工点数"></canvas></div>
    <div id="rvBusy">读取帧索引…</div><span id="rvStamp" hidden></span></div>
   <div class="rvNav">
     <button id="rvPrev" class="mini" title="上一帧 [←]">‹ 上一帧</button>
     <button id="rvNext" class="mini primary" title="下一帧 [→]">下一帧 ›</button>
     <span id="rvClock">00:00.000</span>
     <input id="rvSeek" type="range" min="1" max="1" step="1" value="1" aria-label="按原始帧号定位">
     <div class="row rvPos"><label for="rvNo">第</label><input id="rvNo" type="number" min="1" step="1" value="1" aria-label="跳转帧号"><span id="rvTotal">/ — 帧</span><button id="rvGo" class="mini">跳转</button></div>
   </div>
   <div class="rvTools">
     <label><input type="checkbox" id="rvBoxes" checked>检测框与头部点</label><label><input type="checkbox" id="rvZoneShow" checked>范围与线</label>
     <select id="rvZoom" aria-label="放大倍数"><option value="1">适应窗口</option><option value="2">放大 2×</option><option value="3">放大 3×</option><option value="5">放大 5×</option></select>
     <button class="mini" id="rvPin">固定此帧对照</button><button class="mini" id="rvPinClear" hidden>清除对照</button>
     <span class="dim" id="rvStep"></span>
   </div>
   <div id="rvBaseline" hidden><canvas id="rvRef" aria-label="已固定的对照帧"></canvas><div id="rvCompareInfo"></div><button id="rvBack" class="mini">回到此帧</button></div>
   <div id="rvState" aria-live="polite">正在读取原文件的显示时间戳</div>
   <div class="rvKeys"><span>← → 前后 1 帧</span><span>Shift + ← → 前后 10 帧</span><span>Home / End 首尾帧</span><span>Esc 返回</span></div>
 </div>
 <aside class="rvSide">
  <div class="rvTabs"><button data-rtab="frame" class="chosen">本帧核数</button><button data-rtab="scan">逐帧扫描</button><button data-rtab="notes" id="rvBook">记录 0</button></div>
  <div class="rvSetup">
    <div class="row between"><label for="rvZone">观察范围</label><select id="rvZone">${cfg.zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join("")}</select></div>
    <div class="row between"><label for="rvMode">检测模式</label><select id="rvMode">${Object.entries(modes)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select></div>
  </div>
  <div id="rvPanel-frame" class="rvPanel">
   <div class="rvMetrics"><div><small>模型 / 人</small><b id="rvCount">—</b></div><div><label for="rvActual">人工 / 人</label><input type="number" min="0" max="1000000" step="1" id="rvActual" placeholder="填写"></div><div><small>相对误差</small><b id="rvDiff">—</b></div></div>
   <button id="rvCrop" class="mini wide" hidden>框选放大复算</button>
   <div id="rvFocus" hidden><div class="row between"><strong id="rvFocusValue"></strong><button id="rvClearFocus" class="link">清除</button></div><button class="cropImage" id="rvOpenFocus" aria-label="查看局部复算大图"><canvas id="rvFocusCanvas" aria-label="局部复算预览"></canvas><span>查看大图 ↗</span></button>
   <div id="rvLarge" hidden role="region" aria-label="局部复算大图"><div class="row between"><b id="rvLargeTitle"></b><button id="rvLargeClose" class="mini">返回原帧 ×</button></div><canvas id="rvLargeImage"></canvas><p>黄线是实际计数范围，外围暗区只为模型提供画面上下文。按 Esc 返回整帧。</p></div>
   <small id="rvFocusStatus"></small><p id="rvFocusWhy"></p></div>
   <div id="rvDetail">等待解码</div>
   <details id="rvCal" hidden><summary id="rvCalState">三帧校准</summary><p id="rvCalHint"></p></details>
   <div class="rvButtons"><button id="rvBlind" class="mini">隐藏结果点数</button><button id="rvMark" class="mini" aria-pressed="false">画面点数</button><button class="mini" id="rvUndo">撤回</button></div>
   <p id="rvHelp">可直接填人数，或逐个点人。人工值单列，不覆盖模型。先隐藏结果可减少干扰。</p>
   <div class="row between"><label for="rvReason">复核结论</label><select id="rvReason">${["待复核", "核对一致", "远处漏检", "遮挡漏检", "重复框", "误检背景", "区域边界", "切镜或模糊", "过线存疑", "其他"].map((x) => `<option>${x}</option>`).join("")}</select></div>
   <button id="rvSave" class="primary wide">保存本帧记录</button>
   <button id="rvSpeedy" class="wide mini" hidden>用多尺度精查复核此帧</button>
   <button id="rvCompare" class="wide mini">同一帧对比 ${Object.keys(modes).length} 种模式</button>
   <div id="rvMatrix"></div>
   <details id="rvLab"><summary>试调检测门槛</summary>
    <div class="row between"><label for="rvTest">只试算这一帧</label><output id="rvTestValue"></output></div>
    <input id="rvTest" type="range" min=".1" max=".90" step=".01" value=".22">
    <div id="rvTestResult"></div><button id="rvDefault" class="link">恢复原门槛</button>
    <p>虚线框表示试算后会改变的候选。降低门槛可能多算背景，提高门槛也可能漏掉远处的人。试算不改主窗口和已存结果。</p>
   </details>
  </div>
  <div id="rvPanel-scan" class="rvPanel" hidden>
    <div class="row between"><label for="rvLine">计数线</label><select id="rvLine">${cfg.lines.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join("")}</select></div>
    <div class="row between scanMode"><label for="rvPlan">复算方式</label><select id="rvPlan"><option value="all">完整逐帧</option><option value="uniform">均匀抽帧</option><option value="motion">过线运动优先</option></select></div>
    <div class="rvPair"><label>起始帧<input id="rvA" type="number" min="1" step="1"></label><label>结束帧（含）<input id="rvB" type="number" min="1" step="1"></label></div>
    <div class="row between"><button id="rvSetA" class="link">当前帧作起点</button><button id="rvSetB" class="link">当前帧作终点</button></div>
    <p id="rvPlanHelp">逐一检测，最多 600 帧。区间内从零计数，边界处可能漏计。复算不改变主统计。</p>
    <button class="primary wide" id="rvRun">开始逐帧扫描</button>
    <progress id="rvProgress" value="0" max="1"></progress>
    <div id="rvSummary"></div>
    <button id="rvCSV" class="wide mini" disabled>导出逐帧表 CSV</button>
    <div id="rvResults" class="rvList"></div>
  </div>
  <div id="rvPanel-notes" class="rvPanel" hidden>
    <p>单独保存模型和人工结果，最多 500 条。本次换片或刷新前请导出。不附图像、点位、原文件名或人员编号。</p>
    <button id="rvNotesCSV" class="mini wide">导出复核记录 CSV</button>
    <div class="rvList" id="rvNotes"></div>
  </div>
 </aside>
 </div>`;
  }
  function showTab(o, key) {
    if (!active(o)) return;
    if (key !== "frame" && (o.selecting || o.detailJob)) resetDetail(o);
    o.tab = key;
    for (const k of ["frame", "scan", "notes"]) $("rvPanel-" + k).hidden = k !== key;
    d.querySelectorAll("[data-rtab]").forEach((b) => b.classList.toggle("chosen", b.dataset.rtab === key));
    d.querySelector(".rvSetup").hidden = key === "notes";
    if (key === "notes") notes(o);
    if (key === "scan") scanList(o);
    paint(o);
  }
  function sync(o) {
    if (!active(o)) return;
    const lock = !!o.batchJob,
      off = !o.r || lock;
    for (const id of [
      "rvSeek",
      "rvNo",
      "rvGo",
      "rvZone",
      "rvMode",
      "rvA",
      "rvB",
      "rvPlan",
      "rvSetA",
      "rvSetB",
      "rvLine",
    ])
      $(id).disabled = off;
    $("rvPrev").disabled = off || o.i <= 0;
    $("rvNext").disabled = off || o.i >= o.r.pts.length - 1;
    $("rvRun").disabled = !o.r || (!lock && (o.r.pts.length < 2 || !o.canvas || o.loading));
    $("rvRun").textContent = lock
      ? "停止并保留已完成帧"
      : $("rvPlan").value === "all"
        ? "开始逐帧扫描"
        : "开始区间复算";
    $("rvCrop").hidden = !modes.still || o.blind || o.tab !== "frame";
    $("rvCrop").disabled = off || !o.result || o.loading || o.comparing;
    $("rvCrop").textContent = o.detailJob
      ? "停止放大复算"
      : o.selecting
        ? "取消框选"
        : zoneOf(o).poly
          ? "放大所选区域复算"
          : "框选放大复算";
    $("rvSpeedy").hidden = !modes.still || ["still", "height"].includes(o.m) || o.blind;
    for (const id of ["rvPin", "rvSave", "rvCompare", "rvSpeedy"])
      $(id).disabled =
        off || !o.result || o.blind || o.comparing || o.loading || o.selecting || !!o.detailJob;
    for (const id of ["rvActual", "rvMark", "rvBlind", "rvReason"])
      $(id).disabled = off || !o.canvas || o.loading;
    if (o.detailJob || o.selecting) $("rvMark").disabled = true;
    $("rvUndo").disabled = off || !o.points?.length;
    $("rvBack").disabled = off;
    $("rvPinClear").disabled = off;
    $("rvBook").textContent = "记录 " + book.length;
    $("rvNotesCSV").disabled = !book.length;
    $("rvCSV").disabled = !batch?.rows.length || lock;
    $("rvBlind").textContent = o.blind ? "显示模型结果" : "隐藏结果点数";
    $("rvMark").textContent = o.mark ? "完成点数" : "画面点数";
    $("rvMark").setAttribute("aria-pressed", String(!!o.mark));
    $("rvHelp").textContent = o.mark
      ? "在观察区内点人。再点同一标记可移除。录入值会随点数更新。"
      : "可直接填人数，或逐个点人。人工值单列，不覆盖模型。先隐藏结果可减少干扰。";
    $("rvImage").classList.toggle("marking", !!o.mark);
  }
  function zoneOf(o) {
    return cfg.zones.find((z) => z.id === o.zone) || selected();
  }
  function lineOf(o) {
    return cfg.lines.find((l) => l.id === o.line) || selectedLine();
  }
  function fit(o) {
    if (!active(o) || !o.canvas) return;
    const c = $("rvImage"),
      b = $("rvScroll");
    const k =
      Math.min(b.clientWidth / o.canvas.width, b.clientHeight / o.canvas.height) * Number($("rvZoom").value);
    c.style.width = Math.max(1, Math.floor(o.canvas.width * k)) + "px";
    c.style.height = Math.max(1, Math.floor(o.canvas.height * k)) + "px";
  }
  function paint(o) {
    if (!active(o) || !o.canvas) return;
    const c = $("rvImage"),
      ct = c.getContext("2d", { alpha: false }),
      w = o.canvas.width,
      h = o.canvas.height,
      scale = Math.max(0.55, Math.max(w, h) / 1350);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      fit(o);
    }
    ct.drawImage(o.canvas, 0, 0, w, h);
    const z = zoneOf(o),
      ln = lineOf(o);
    if ($("rvZoneShow").checked) {
      if (z.poly) {
        ct.save();
        polyPath(ct, z.poly, w, h);
        ct.rect(0, 0, w, h);
        ct.fillStyle = "rgba(3,10,18,.52)";
        ct.fill("evenodd");
        polyPath(ct, z.poly, w, h);
        ct.strokeStyle = "#70fad8";
        ct.lineWidth = 2.5 * scale;
        ct.stroke();
        ct.restore();
      }
      if (ln && o.r.pts.length > 1) {
        const [a, b] = ln.points.map(([x, y]) => [x * w, y * h]);
        ct.save();
        ct.strokeStyle = "#ffdd87";
        ct.lineWidth = 2.8 * scale;
        ct.setLineDash([9 * scale, 5 * scale]);
        ct.beginPath();
        ct.moveTo(...a);
        ct.lineTo(...b);
        ct.stroke();
        ct.setLineDash([]);
        ct.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        ct.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]) + ((ln.flip ? -1 : 1) * Math.PI) / 2);
        ct.scale(scale, scale);
        ct.beginPath();
        ct.moveTo(-12, 0);
        ct.lineTo(26, 0);
        ct.lineTo(15, -7);
        ct.moveTo(26, 0);
        ct.lineTo(15, 7);
        ct.stroke();
        ct.restore();
      }
    }
    if (o.tab === "frame") drawRegion(o, o.previewRect || o.detail?.poly);
    if (o.result && !o.blind && $("rvBoxes").checked) {
      if (o.result.estimate?.points?.length)
        RangeView.markers(ct, o.result.estimate, w, h, scale, zoneOf(o).poly);
      for (const q of o.result.boxes) {
        if (!q.kept || !q.inZone) continue;
        ct.strokeStyle = ct.fillStyle = q.score < (o.result.head ? 0.5 : 0.3) ? "#ffb666" : "#4effce";
        ct.lineWidth = 1.7 * scale;
        ct.strokeRect(q.l * w, q.u * h, (q.r - q.l) * w, (q.b - q.u) * h);
        ct.beginPath();
        ct.arc(q.x * w, q.y * h, 2.65 * scale, 0, Math.PI * 2);
        ct.fill();
      }
    }
    if (o.result && !o.result.estimate && !o.blind && $("rvLab").open && !$("rvPanel-frame").hidden) {
      const v = +$("rvTest").value;
      ct.save();
      ct.setLineDash([6 * scale, 4 * scale]);
      ct.lineWidth = 2.3 * scale;
      ct.strokeStyle = "#f6b5ff";
      for (const q of o.result.boxes)
        if (q.inZone && q.score >= v !== q.kept)
          ct.strokeRect(q.l * w, q.u * h, (q.r - q.l) * w, (q.b - q.u) * h);
      ct.restore();
    }
    for (const [i, [x, y]] of o.points.entries()) {
      ct.beginPath();
      ct.arc(x * w, y * h, 12 * scale, 0, Math.PI * 2);
      ct.fillStyle = "#121844";
      ct.fill();
      ct.strokeStyle = "#f4d1ff";
      ct.lineWidth = 1.6 * scale;
      ct.stroke();
      ct.textAlign = "center";
      ct.textBaseline = "middle";
      ct.font = "bold " + (i < 99 ? 14 : 11) * scale + "px system-ui";
      ct.fillStyle = "white";
      ct.fillText(String(i + 1), x * w, y * h);
    }
  }
  function experiment(o, init = false) {
    const box = $("rvLab"),
      r = o.result,
      slider = $("rvTest");
    box.hidden = !r || o.blind || !!r.estimate;
    if (box.hidden) return;
    if (init) {
      slider.min = r.head ? 0.18 : r.mode === "crowd" ? 0.09 : 0.05;
      slider.value = r.threshold;
    }
    const x = +slider.value,
      trial = r.boxes.filter((z) => z.inZone && z.score >= x).length;
    $("rvTestValue").textContent = x.toFixed(2);
    $("rvTestResult").textContent =
      "实际 " +
      r.threshold +
      " / " +
      r.n +
      " 人　→　试算 " +
      x.toFixed(2) +
      " / " +
      trial +
      " 人（" +
      core.sign(trial - r.n) +
      "）";
  }
  function actual() {
    const n = Number($("rvActual").value);
    return $("rvActual").value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 1e6 ? n : null;
  }
  const cameraChecks = [];
  function registerLive(reading, area, idx, actual, cuts, gaps) {
    if (
      !isLive() ||
      !reading.estimate ||
      reading.estimate.withheld ||
      cuts !== engine.cuts ||
      gaps !== engine.discontinuities
    )
      return;
    const row = {
      pts: reading.at,
      segment,
      method: modes[reading.mode],
      frame: idx,
      count: area.n,
      actual,
      local: {
        stamp: reading.estimate.signature,
        zone: area.id,
        cuts,
        gaps,
        variant: !!reading.estimate.autoHeight,
      },
    };
    const old = cameraChecks.findIndex((q) => q.local.zone === area.id && q.pts === row.pts);
    if (old !== -1) cameraChecks.splice(old, 1);
    cameraChecks.unshift(row);
    if (cameraChecks.length > 120) cameraChecks.pop();
  }
  function reference(ev, zone, m, at, count) {
    if (!ev || ev.withheld) return null;
    return core.cameraReference(isLive() ? cameraChecks : book, {
      stamp: ev.signature,
      variant: !!ev.autoHeight,
      zone,
      method: modes[m],
      segment,
      time: at,
      count,
      cuts: engine.cuts,
      gaps: engine.discontinuities,
    });
  }
  function localRef(o) {
    if (!o?.result?.estimate || o.i == null || o.r?.pts?.length < 4) return null;
    return reference(o.result.estimate, o.zone, o.m, o.r.pts[o.i], o.result.n);
  }
  function showCal(o) {
    const slot = $("rvCal");
    if (!slot) return;
    const p = localRef(o);
    slot.hidden = o.blind || !p;
    if (slot.hidden) return;
    const diff = p.active ? core.relative(p.count, actual()) : null;
    $("rvCalState").textContent = p.active
      ? "校准参考 " + p.count + " 人" + (diff ? " · 误差 " + diff : "")
      : "三帧校准 · " + Math.min(p.n, 3) + "/3";
    $("rvCalHint").textContent = p.active
      ? "按第 " +
        p.frames.join("、") +
        " 帧的偏差中位数 × " +
        p.gain.toFixed(3) +
        (p.bounded ? "（已限幅）" : "") +
        "。保留上方原始估计，校准参考不改变进出和预警。"
      : p.reason +
        "。同一区域及模式下，在三个不同时刻保存独立核数。建议每次相隔至少一秒，人工值至少 5 人。在后续帧查看校准参考。切换机位请重新开始。";
  }
  function metrics(o) {
    if (!active(o)) return;
    const q = o.result;
    showCal(o);
    showDetail(o);
    $("rvCount").textContent = o.blind ? "已隐藏" : (q?.n ?? "—");
    $("rvDiff").textContent = !o.blind && q ? core.relative(q.n, actual()) || "—" : "—";
    $("rvDiff").classList.toggle("verbose", $("rvDiff").textContent.length > 7);
    $("rvDetail").textContent = o.blind
      ? "模型结果已隐藏。请独立核数后再揭晓。"
      : !q
        ? "等待当前帧的检测结果"
        : q.estimate
          ? RangeView.info(q)
          : `去重后 ${q.raw} 个候选 → 过门槛 ${q.total} → 区内 ${q.n}。${q.head ? "头部中心" : "人体脚点"}，门槛 ${q.threshold}，${q.views} 个视图，推理 ${q.ms} ms。${q.views > 1 ? "仅看全图时同门槛区内 " + q.single + " 人。" : ""}`;
    $("rvMatrix").hidden = o.blind;
    experiment(o);
    if (o.pin) {
      $("rvBaseline").hidden = o.blind;
      $("rvCompareInfo").textContent =
        `固定第 ${o.pin.i + 1} 帧 · ${o.pin.zoneName} · ${modes[o.pin.m]}` +
        (o.blind
          ? ""
          : ` · ${o.pin.n} 人` +
            (q && o.zone === o.pin.zone && o.m === o.pin.m && q.threshold === o.pin.threshold
              ? " → 当前 " + q.n + " 人（" + core.sign(q.n - o.pin.n) + "）"
              : " · 范围、门槛和模式一致时显示变化"));
    }
  }
  function rememberDraft(o) {
    if (!active(o) || o.i == null || !o.r) return;
    const key = o.i + "|" + o.zone;
    if ($("rvActual").value || o.points.length || $("rvReason").selectedIndex > 0) {
      o.drafts.set(key, { value: $("rvActual").value, reason: $("rvReason").value, points: o.points });
    } else o.drafts.delete(key);
  }
  function loadDraft(o) {
    const old = o.drafts.get(o.i + "|" + o.zone);
    $("rvActual").value = old?.value ?? "";
    $("rvReason").value = old?.reason || "待复核";
    o.points = old?.points || [];
  }
  function showPosition(o) {
    const i = o.i,
      pts = o.r.pts;
    $("rvClock").textContent = clock(pts[i]);
    $("rvSeek").value = i + 1;
    $("rvNo").value = i + 1;
    $("rvStamp").textContent = "#" + (i + 1) + "　" + clock(pts[i]);
    $("rvStamp").hidden = false;
    $("rvStep").textContent = i
      ? "距上帧 " + num((pts[i] - pts[i - 1]) * 1000, 3) + " ms"
      : pts.length === 1
        ? "单图"
        : "首帧";
  }
  async function analyze(o, c, m, signal, edge = 0) {
    if (!edge && media.type === "photo" && localJPEG(currentFile)) {
      const answer = await beginStill(currentFile, m, { signal }).promise;
      if (answer.error) throw answer.error;
      if (answer.data) return answer.data;
    }
    const blob = await jpegFrom(c, edge);
    if (signal.aborted) throw new DOMException("取消", "AbortError");
    const r = await fetch("/api/detect?mode=" + m, {
      method: "POST",
      headers: { "X-Tide-Local": "1" },
      body: blob,
      signal,
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.error || "未能完成本帧检测。");
    return data;
  }
  const thresholdFor = (o, m) => (m === o.original ? o.threshold : 0);
  function take(o, data, m) {
    return core.observe(data, zoneOf(o), thresholdFor(o, m));
  }
  function cacheData(o, i, m, data) {
    o.cache.set(i + "|" + m, data);
    while (o.cache.size > 30) o.cache.delete(o.cache.keys().next().value);
  }
  async function goto(o, index, options = {}) {
    if (!active(o) || !o.r || o.batchJob) return;
    if (!Number.isInteger(index) || index < 0 || index >= o.r.pts.length) {
      state(o, "帧号应在 1 到 " + o.r.pts.length + " 之间。", true);
      $("rvNo").value = o.i + 1;
      return;
    }
    rememberDraft(o);
    resetDetail(o);
    o.job?.abort();
    o.job = new AbortController();
    const signal = o.job.signal;
    const same = index === o.i && o.zone === (options.zone || o.zone);
    if (options.zone) o.zone = options.zone;
    if (options.m) o.m = options.m;
    $("rvMode").value = o.m;
    $("rvZone").value = o.zone;
    o.i = index;
    o.result = null;
    o.loading = true;
    o.comparing = false;
    o.canvas = null;
    loadDraft(o);
    showPosition(o);
    metrics(o);
    if (!same || !options.keepTable) $("rvMatrix").innerHTML = "";
    $("rvBusy").hidden = false;
    $("rvBusy").textContent = "定位第 " + (index + 1) + " 帧…";
    $("rvImage").style.visibility = "hidden";
    sync(o);
    state(o, "读取精确画面…");
    try {
      const c = await o.r.read(index, signal);
      if (!active(o) || signal.aborted) return;
      o.canvas = c;
      paint(o);
      fit(o);
      $("rvImage").style.visibility = "visible";
      $("rvBusy").hidden = true;
      if (!same && +$("rvZoom").value === 1) {
        $("rvScroll").scrollTop = 0;
        $("rvScroll").scrollLeft = 0;
      }
      state(o, "已定位 · 本机重新检测中…");
      if (Math.abs(c.width / c.height - frameSize[0] / frameSize[1]) > 0.025 && zoneOf(o).poly)
        throw Error("这张图的宽高比与主窗口不同，请改选全画面或单独导入重画区域。");
      const m = o.m,
        packet = o.cache.get(index + "|" + m) || (await analyze(o, c, m, signal));
      if (!active(o) || signal.aborted) return;
      cacheData(o, index, m, packet);
      o.result = take(o, packet, m);
      experiment(o, true);
      metrics(o);
      paint(o);
      state(
        o,
        (o.r.pts.length > 1 ? "已定位第 " + (index + 1) + " 帧　·　" : "") + o.r.info + "　·　当前帧独立检测",
      );
    } catch (e) {
      if (signal.aborted || !active(o)) return;
      if (!o.canvas) {
        $("rvBusy").hidden = false;
        $("rvBusy").textContent = "这一帧未能读取";
      }
      state(o, errorText(e), true);
    } finally {
      if (active(o) && !signal.aborted) {
        o.loading = false;
        sync(o);
      }
    }
  }

  async function compare(o) {
    if (!active(o) || o.batchJob || o.comparing || !o.canvas || o.loading || o.blind) return;
    o.comparing = true;
    sync(o);
    const i = o.i,
      signal = o.job.signal,
      rows = [];
    state(o, "保持同一画面与区域，依次检测各模式。");
    for (const m of Object.keys(modes)) {
      if (!active(o) || signal.aborted) return;
      try {
        const data = o.cache.get(i + "|" + m) || (await analyze(o, o.canvas, m, signal));
        if (!active(o) || signal.aborted) return;
        cacheData(o, i, m, data);
        const q = take(o, data, m);
        rows.push({ m, n: q.n, ms: q.ms, th: q.estimate ? "估计" : q.threshold });
      } catch (e) {
        if (signal.aborted || !active(o)) return;
        rows.push({ m, error: true });
      }
      $("rvMatrix").innerHTML =
        "<small>同帧比较 · 点击行查看依据</small>" +
        rows
          .map(
            (r) =>
              `<button class="rvMR" data-mpick="${r.m}" ${r.error ? "disabled" : ""}><span>${modes[r.m]}</span><small>${r.error ? "不可用" : r.th + " / " + Math.round(r.ms) + " ms"}</small><b>${r.error ? "—" : r.n + " 人"}</b></button>`,
          )
          .join("");
    }
    o.comparing = false;
    sync(o);
    state(o, "同帧对比完成 · 各行显示推理耗时。人体与头部的落点不同，不可相加。");
  }
  function pin(o) {
    if (!o.result || o.blind || o.loading || o.batchJob) return;
    const ref = $("rvRef"),
      image = $("rvImage");
    ref.width = Math.min(880, image.width);
    ref.height = Math.round((ref.width * image.height) / image.width);
    ref.getContext("2d").drawImage(image, 0, 0, ref.width, ref.height);
    o.pin = {
      i: o.i,
      n: o.result.n,
      m: o.m,
      zone: o.zone,
      zoneName: zoneOf(o).name,
      threshold: o.result.threshold,
    };
    $("rvBaseline").hidden = false;
    $("rvPinClear").hidden = false;
    metrics(o);
    state(o, "此帧已固定。移动到另一帧，比较范围内的人数和位置。");
  }
  function toggleMark(o, on) {
    o.mark = on;
    sync(o);
    paint(o);
  }
  function markAt(o, e) {
    if (!o.mark || o.loading || !o.canvas || o.batchJob) return;
    const b = $("rvImage").getBoundingClientRect(),
      p = [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height];
    if (!inside(p, zoneOf(o).poly)) {
      state(o, "点位在区域外，未计入人工人数。", true);
      return;
    }
    let ix = o.points.findIndex(([x, y]) => Math.hypot((p[0] - x) * b.width, (p[1] - y) * b.height) < 8);
    if (ix >= 0) o.points.splice(ix, 1);
    else o.points.push(p);
    $("rvActual").value = o.points.length;
    savePoint(o);
  }
  function savePoint(o) {
    rememberDraft(o);
    metrics(o);
    paint(o);
    sync(o);
  }
  function save(o) {
    if (!active(o) || !o.result || o.loading || o.blind || o.batchJob) return;
    const ref = actual(),
      q = o.result,
      pts = o.r.pts;
    if (ref === null && ($("rvActual").value !== "" || $("rvActual").validity.badInput)) {
      state(o, "请填 0 到 100 万之间的整数，或留空。", true);
      return;
    }
    const row = {
      frame: o.i + 1,
      time: clock(pts[o.i]),
      pts: +pts[o.i].toFixed(6),
      source: o.r.label,
      segment,
      zone: zoneOf(o).name,
      method: modes[o.m],
      basis: q.basis || null,
      calibration: localRef(o),
      localReview: o.detail?.summary || null,
      threshold: q.threshold,
      count: q.n,
      actual: ref,
      error: core.relative(q.n, ref),
      reason: $("rvReason").value,
      ms: q.ms,
    };
    Object.defineProperty(row, "local", {
      value: {
        zone: o.zone,
        stamp: q.estimate?.signature,
        variant: !!q.estimate?.autoHeight,
        cuts: engine.cuts,
        gaps: engine.discontinuities,
      },
      enumerable: false,
    });
    const old = book.findIndex(
      (r) => r.segment === segment && r.frame === row.frame && r.zone === row.zone && r.method === row.method,
    );
    if (old >= 0) book.splice(old, 1);
    else if (book.length >= 500) {
      state(o, "已达 500 条，请先导出并整理记录。", true);
      return;
    }
    book.unshift(row);
    window.LocalHistory?.check(row);
    showCal(o);
    rememberDraft(o);
    sync(o);
    state(
      o,
      (old >= 0 ? "已更新" : "已保存") +
        "第 " +
        row.frame +
        " 帧 · " +
        (row.actual == null ? "尚未填人工值" : "人工 " + row.actual + " 人 · " + row.error) +
        "　/　复核记录 " +
        book.length +
        " 条",
    );
  }
  function notes(o) {
    $("rvNotes").innerHTML =
      book
        .map(
          (q, j) =>
            `<div class="rvNote"><button data-noterow="${j}"><strong>#${q.frame}　${q.time} · ${esc(q.zone)}</strong><span>${q.method} ${q.count} 人　人工 ${q.actual ?? "—"}　${q.error || "未核数"}</span><small>${q.reason}${q.segment !== segment ? "　·　来自较早的设置，重看沿用当前区域" : ""}</small></button><button class="mini" aria-label="移除记录 ${j + 1}" data-note-remove="${j}">×</button></div>`,
        )
        .join("") || "<p>还没有研究记录。在「本帧核数」保存值得复查的一帧。</p>";
    sync(o);
  }
  function exportNotes() {
    if (!book.length) return;
    const rows = [
      [
        "帧号",
        "素材时刻",
        "显示时间戳（秒）",
        "来源",
        "分析段",
        "范围",
        "模式",
        "门槛",
        "模型人数",
        "人工人数",
        "相对误差",
        "结论",
        "推理毫秒",
        "校准参考人数",
        "校准参考误差",
        "校准使用的帧",
        "局部原值",
        "局部复算",
        "局部复算方式",
        "复算耗时毫秒",
        "局部待核",
      ],
      ...book.map((q) => [
        q.frame,
        q.time,
        q.pts,
        q.source,
        q.segment,
        q.zone,
        q.method,
        q.threshold,
        q.count,
        q.actual,
        q.error,
        q.reason,
        q.ms,
        q.calibration?.count ?? "",
        q.calibration?.active ? core.relative(q.calibration.count, q.actual) : "",
        q.calibration?.frames?.join("、") || "",
        q.localReview?.base ?? "",
        q.localReview?.n ?? "",
        q.localReview ? modes[q.localReview.mode] : "",
        q.localReview?.ms ?? "",
        q.localReview ? (q.localReview.withheld ? "是" : "否") : "",
      ]),
    ];
    download("潮尺-人工逐帧复核.csv", core.csv(rows), "text/csv;charset=utf-8");
  }
  function scanList(o) {
    if (!active(o)) return;
    const target = $("rvResults");
    if (!batch) {
      $("rvSummary").textContent = "结果可逐行回看。新扫描会替换上一份扫描表。";
      target.innerHTML = "";
      return;
    }
    const last = batch.rows.at(-1);
    $("rvSummary").textContent =
      `${batch.status} · ${batch.rows.length}/${batch.target} 帧　${batch.planName} · ${batch.zone} / ${batch.mode}` +
      (last ? "　" + batch.line + " 进 " + last.plus + " 出 " + last.minus : "");
    $("rvProgress").max = batch.target;
    $("rvProgress").value = batch.rows.length;
    if (!o.batchJob) {
      target.innerHTML = batch.rows
        .map(
          (q) =>
            `<button data-goto="${q.i}"><b>#${q.i + 1}</b><span>${clock(q.t)}</span><span>${q.n} 人</span><small>${q.flag || "·"}</small></button>`,
        )
        .join("");
    }
    sync(o);
  }
  function exportBatch() {
    if (!batch?.rows.length) return;
    const rows = [
      [
        "素材",
        "帧号",
        "时刻",
        "显示时间戳（秒）",
        "分析段",
        "范围",
        "模型",
        "门槛",
        "人数",
        "画线",
        "累计进",
        "累计出",
        "当前帧记录",
        "推理毫秒",
        "任务状态",
        "复算方式",
        "区间原帧数",
        "即时等级",
        "持续等级",
        "校准参考人数",
        "校准使用的帧",
      ],
      ...batch.rows.map((q) => [
        batch.source,
        q.i + 1,
        clock(q.t),
        +q.t.toFixed(6),
        batch.segment,
        batch.zone,
        batch.mode,
        q.threshold,
        q.n,
        batch.line,
        q.plus,
        q.minus,
        q.flag,
        q.ms,
        batch.status,
        batch.planName,
        batch.end - batch.start + 1,
        q.withheld ? "候选待核" : levelNames[q.level],
        q.withheld ? "暂停" : levelNames[q.confirmed],
        q.calibration?.count ?? "",
        q.calibration?.frames?.join("、") || "",
      ]),
    ];
    download(
      "潮尺-逐帧扫描-" + batch.start + "-" + (batch.rows.at(-1).i + 1) + ".csv",
      core.csv(rows),
      "text/csv;charset=utf-8",
    );
  }
  function changeTest() {
    const c = document.createElement("canvas");
    c.width = 36;
    c.height = 24;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    let prev = null;
    return (src, t) => {
      ctx.drawImage(src, 0, 0, 36, 24);
      const a = ctx.getImageData(0, 0, 36, 24).data;
      let old = prev;
      prev = { t, a };
      if (!old || t - old.t > 1) return false;
      let changed = 0,
        strong = 0,
        total = 0;
      for (let i = 0; i < a.length; i += 4) {
        let diff =
          (Math.abs(a[i] - old.a[i]) +
            Math.abs(a[i + 1] - old.a[i + 1]) +
            Math.abs(a[i + 2] - old.a[i + 2])) /
          3;
        changed += diff > 28;
        strong += diff > 48;
        total += diff;
      }
      return changed > 864 * 0.52 && strong > 864 * 0.28 && total > 864 * 37;
    };
  }
  async function scan(o) {
    resetDetail(o);
    if (!active(o) || !o.r) return;
    if (o.batchJob) {
      o.batchJob.abort();
      return;
    }
    const a = Number($("rvA").value),
      b = Number($("rvB").value);
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      a < 1 ||
      a > b ||
      b > o.r.pts.length ||
      b - a + 1 > 600
    ) {
      state(o, "请输入正确的起止帧，包含首尾，限 1–600 帧。", true);
      return;
    }
    if (o.r.pts.length < 2 || o.loading) return;
    rememberDraft(o);
    resetDetail(o);
    o.job?.abort();
    o.job = null;
    o.loading = false;
    o.comparing = false;
    toggleMark(o, false);
    o.blind = false;
    $("rvBusy").hidden = true;
    $("rvImage").style.visibility = "visible";
    $("rvMatrix").innerHTML = "";
    const z = zoneOf(o),
      line = lineOf(o),
      m = o.m;
    const calc = new Analyzer({ ...cfg, zones: [z], lines: [line], threshold: thresholdFor(o, m) });
    const change = changeTest(),
      run = {
        source: o.r.label,
        plan: $("rvPlan").value,
        planName: $("rvPlan").selectedOptions[0].textContent,
        target: b - a + 1,
        start: a,
        end: b,
        mode: modes[m],
        zone: z.name,
        line: line.name,
        method: m,
        zoneId: z.id,
        lineId: line.id,
        segment,
        rows: [],
        status: "扫描中",
      };
    batch = run;
    o.batchJob = new AbortController();
    const signal = o.batchJob.signal;
    $("rvResults").innerHTML = "";
    scanList(o);
    sync(o);
    state(o, "独立顺序处理 · 主窗口的轨迹、预警与人次保持不变。");
    let error = null;
    try {
      let retained = null,
        skippedCut = false;
      if (run.plan !== "all") {
        const times = o.r.pts.slice(a - 1, b),
          levels = [];
        if (run.plan === "motion") {
          const meter = FlowTools.motionMeter(line.points);
          for await (const { i, c } of o.r.range(a - 1, b - 1, signal)) {
            if (signal.aborted || !active(o)) throw new DOMException("停止", "AbortError");
            levels.push(meter(c));
            if (levels.length % 5 === 0 || levels.length === times.length) {
              state(
                o,
                "第一步 · 读取计数线附近的画面变化，已检查 " + levels.length + " / " + times.length + " 帧",
              );
              $("rvProgress").value = levels.length;
            }
          }
        }
        retained = new Set(FlowTools.plan(times, levels).map((i) => i + a - 1));
        run.target = retained.size;
        state(o, "第二步 · 已选 " + run.target + " / " + times.length + " 帧。区间复算不写回主窗口。");
        scanList(o);
      }
      for await (const { i, c } of o.r.range(a - 1, b - 1, signal)) {
        if (signal.aborted || !active(o)) break;
        if (Math.abs(c.width / c.height - frameSize[0] / frameSize[1]) > 0.025)
          throw Error("画面比例变化，已暂停在上一有效帧。请分段研究。");
        const t = o.r.pts[i];
        const foundCut = change(c, t);
        if (retained && !retained.has(i)) {
          skippedCut = skippedCut || foundCut;
          continue;
        }
        const packet = o.cache.get(i + "|" + m) || (await analyze(o, c, m, signal));
        if (signal.aborted || !active(o)) break;
        cacheData(o, i, m, packet);
        const measured = calc.push(packet, t, { cut: foundCut || skippedCut, photoSeries: isSeq() });
        skippedCut = false;
        if (!measured || measured.at !== t) throw Error("本帧时序异常，扫描已停止。");
        const r = measured.regions[0],
          total = calc.lines.get(line.id);
        const flag = measured.issued
          .filter((q) => q.kind === "flow" || q.kind === "cut")
          .map((q) => (q.kind === "cut" ? "切镜" : q.dir > 0 ? "进 +1" : "出 +1"))
          .join(" ");
        run.rows.push({
          i,
          t,
          n: r.n,
          withheld: !!r.withheld,
          calibration: calc.cuts ? null : reference(packet.estimate, o.zone, m, t, r.n),
          level: r.level,
          confirmed: r.alert,
          threshold: measured.threshold,
          plus: total.plus,
          minus: total.minus,
          ms: packet.ms,
          flag: r.withheld ? "候选待核" : flag,
        });
        o.i = i;
        o.canvas = c;
        o.result = take(o, packet, m);
        experiment(o, true);
        loadDraft(o);
        showPosition(o);
        metrics(o);
        paint(o);
        scanList(o);
        if (i % 10 === 0) await sleepTick(0);
      }
    } catch (e) {
      if (e.name !== "AbortError") error = e;
    } finally {
      run.status = run.rows.length === run.target ? "完成" : error ? "中断" : "已停止";
      if (active(o)) {
        o.batchJob = null;
        o.job = new AbortController();
        sync(o);
        scanList(o);
        fit(o);
        state(
          o,
          error
            ? errorText(error)
            : run.status + " · 已处理 " + run.rows.length + " 帧，结果可导出或逐行回看。",
          !!error,
        );
      }
    }
  }
  function move(o, delta) {
    if (!o.r || o.batchJob) return;
    const i = clamp(o.i + delta, 0, o.r.pts.length - 1);
    if (i !== o.i) goto(o, i);
    else state(o, i ? "已是最后一帧。" : "已是第一帧。");
  }
  // Crop inspection is independent of the live engine and never adds counts.
  function resetDetail(o) {
    o.detailJob?.abort();
    if ($("rvLarge")) {
      $("rvLarge").hidden = true;
      $("rvLargeImage").width = 1;
    }
    o.detailJob = null;
    o.detail = null;
    o.selecting = false;
    o.rectStart = null;
    o.previewRect = null;
    $("rvFocus")?.setAttribute("hidden", "");
    $("rvImage")?.classList.remove("selectingArea");
    if ($("rvFocusCanvas")) $("rvFocusCanvas").width = 1;
  }
  function drawRegion(o, poly) {
    if (!o.canvas || o.blind || !poly) return;
    const c = $("rvImage"),
      g = c.getContext("2d"),
      w = c.width,
      h = c.height;
    g.save();
    g.fillStyle = "#ffd17115";
    g.strokeStyle = "#ffd171";
    g.lineWidth = Math.max(2, w / 600);
    g.setLineDash([w / 120, w / 230]);
    polyPath(g, poly, w, h);
    g.stroke();
    g.fill();
    g.restore();
  }
  function showDetail(o) {
    const activeRow = o.detail;
    const panel = $("rvFocus");
    if (!panel) return;
    panel.hidden = o.blind || !activeRow;
    if (panel.hidden) return;
    const r = activeRow.summary;
    $("rvFocusValue").textContent = "同区 " + r.base + " 人 → 放大复算 " + r.n + " 人";
    $("rvFocusStatus").textContent =
      modes[r.mode] + "　·　" + r.pixels + "　·　" + r.ms + " ms" + (r.withheld ? "　·　仅候选，待核" : "");
    $("rvFocusWhy").textContent =
      (r.single ? "原图局部" : "解码帧局部") +
      "独立分析，边缘可能截断人群。两次结果不能相加。保存本帧可附带这组数。";
    const c = $("rvFocusCanvas");
    const ctx = c.getContext("2d"),
      { canvas, obs, localPoly } = activeRow;
    const k = Math.min(2, 1800 / Math.max(canvas.width, canvas.height));
    c.width = Math.round(canvas.width * k);
    c.height = Math.round(canvas.height * k);
    ctx.drawImage(canvas, 0, 0, c.width, c.height);
    ctx.save();
    polyPath(ctx, localPoly, c.width, c.height);
    ctx.rect(0, 0, c.width, c.height);
    ctx.fillStyle = "#06101acc";
    ctx.fill("evenodd");
    ctx.strokeStyle = "#ffe28c";
    ctx.lineWidth = Math.max(1.5, c.width / 420);
    polyPath(ctx, localPoly, c.width, c.height);
    ctx.stroke();
    ctx.restore();
    if ($("rvBoxes").checked) {
      for (const a of obs.boxes) {
        if (!a.kept || !a.inZone) continue;
        ctx.strokeStyle = "#5bfdd2";
        ctx.lineWidth = Math.max(1.1, c.width / 580);
        ctx.strokeRect(a.l * c.width, a.u * c.height, (a.r - a.l) * c.width, (a.b - a.u) * c.height);
      }
      RangeView.markers(ctx, obs.estimate, c.width, c.height, Math.max(0.9, c.width / 720), localPoly);
    }
  }
  async function focusRegion(o, poly) {
    if (!active(o) || !o.canvas || o.loading || o.blind || o.batchJob || o.comparing) return;
    resetDetail(o);
    const job = (o.detailJob = new AbortController());
    const signal = job.signal,
      index = o.i,
      clockStart = performance.now();
    let url;
    try {
      if (!Tide.validPolygon(poly)) throw Error("选区太小，请重新框选更大的范围。");
      const m = (o.m === "height" || o.result.estimate?.autoHeight) && modes.height ? "height" : "still";
      state(o, "正在读取选区原像素并独立复算…");
      o.selecting = false;
      o.previewRect = poly;
      sync(o);
      paint(o);
      const still = !!media.files?.[index];
      let source = o.canvas;
      if (still) {
        const f = media.files[index],
          pic = new Image();
        url = typeof f === "string" ? null : URL.createObjectURL(f);
        pic.src = url || f;
        await pic.decode();
        if (signal.aborted || !active(o)) return;
        source = pic;
      }
      const w = source.naturalWidth || source.width,
        h = source.naturalHeight || source.height;
      if (!w || !h || w * h > 64000000) throw Error("选区源画面尺寸不支持。");
      const crop = core.cropGeometry(poly, w, h);
      if (!crop) throw Error("请放大选区，至少需要 24 × 24 个原始像素。");
      const c = document.createElement("canvas");
      const scale = Math.min(1, 2200 / Math.max(crop.w, crop.h));
      c.width = Math.round(crop.w * scale);
      c.height = Math.round(crop.h * scale);
      c.getContext("2d", { alpha: false }).drawImage(
        source,
        crop.x,
        crop.y,
        crop.w,
        crop.h,
        0,
        0,
        c.width,
        c.height,
      );
      const baseline = core.observe(o.cache.get(index + "|" + o.m), { poly }, thresholdFor(o, o.m));
      const data = await analyze(o, c, m, signal, 2200);
      if (signal.aborted || !active(o) || o.i !== index) return;
      const obs = core.observe(data, { poly: crop.poly });
      o.detail = {
        summary: {
          base: baseline.n,
          n: obs.n,
          mode: m,
          withheld: !!obs.estimate?.withheld,
          single: still,
          pixels: crop.w + "×" + crop.h,
          ms: Math.round(performance.now() - clockStart),
          shape: poly.map((p) => p.map((t) => +t.toFixed(5))),
        },
        canvas: c,
        poly,
        localPoly: crop.poly,
        obs,
      };
      $("rvFocus").hidden = false;
      showDetail(o);
      state(o, "放大复算完成 · 黄框内为同一比较范围，主统计不变。");
      $("rvFocus").scrollIntoView({ block: "nearest" });
    } catch (e) {
      if (!active(o) || signal.aborted) return;
      state(o, e.message || "本次选区复查失败，请换帧重试。", true);
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (o.detailJob === job) {
        o.detailJob = null;
        o.previewRect = null;
        if (active(o)) {
          sync(o);
          paint(o);
        }
      }
    }
  }
  function registerFocus(o) {
    const c = $("rvImage");
    function point(e) {
      const box = c.getBoundingClientRect();
      return [
        Tide.clamp((e.clientX - box.x) / box.width, 0, 1),
        Tide.clamp((e.clientY - box.y) / box.height, 0, 1),
      ];
    }
    function rect(e) {
      const [x, y] = o.rectStart,
        [a, b] = point(e);
      return [
        [x, y],
        [a, y],
        [a, b],
        [x, b],
      ];
    }
    $("rvOpenFocus").onclick = () => {
      if (!active(o) || !o.detail || o.blind) return;
      const src = $("rvFocusCanvas"),
        screen = $("rvLargeImage");
      screen.width = src.width;
      screen.height = src.height;
      screen.getContext("2d").drawImage(src, 0, 0);
      $("rvLargeTitle").textContent = "第 " + (o.i + 1) + " 帧　·　" + $("rvFocusValue").textContent;
      $("rvLarge").hidden = false;
      $("rvLargeClose").focus();
    };
    $("rvLargeClose").onclick = () => {
      $("rvLarge").hidden = true;
      $("rvLargeImage").width = 1;
      $("rvOpenFocus").focus();
    };
    $("rvCrop").onclick = () => {
      if (o.selecting || o.detailJob) {
        resetDetail(o);
        sync(o);
        paint(o);
        state(o, "已取消选区。");
        return;
      }
      if (zoneOf(o).poly) return focusRegion(o, zoneOf(o).poly);
      resetDetail(o);
      o.mark = false;
      o.selecting = true;
      state(o, "在左侧画面按住鼠标拖出一个矩形，松开后独立复算。");
      c.classList.add("selectingArea");
      sync(o);
      paint(o);
    };
    $("rvClearFocus").onclick = () => {
      resetDetail(o);
      sync(o);
      paint(o);
      state(o, "已清除本次局部对照。");
    };
    c.onpointerdown = (e) => {
      if (!o.selecting || o.blind || o.loading || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      o.rectStart = point(e);
      c.setPointerCapture(e.pointerId);
    };
    c.onpointermove = (e) => {
      if (!o.selecting || !o.rectStart) return;
      o.previewRect = rect(e);
      paint(o);
    };
    c.onpointerup = (e) => {
      if (!o.selecting || !o.rectStart) return;
      const p = rect(e);
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      focusRegion(o, p);
    };
    c.onpointercancel = () => {
      if (o.selecting) {
        resetDetail(o);
        sync(o);
        paint(o);
      }
    };
  }

  function listeners(o) {
    registerFocus(o);
    const click = (id, fn) => {
      $(id).onclick = fn;
    };
    d.querySelectorAll("[data-rtab]").forEach((b) => (b.onclick = () => showTab(o, b.dataset.rtab)));
    click("rvPrev", () => move(o, -1));
    click("rvNext", () => move(o, 1));
    click("rvGo", () => goto(o, Number($("rvNo").value) - 1));
    $("rvNo").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("rvGo").click();
        $("rvGo").focus();
      }
    };
    $("rvSeek").oninput = () => {
      if (!o.r || o.batchJob) return;
      const i = +$("rvSeek").value - 1;
      $("rvNo").value = i + 1;
      state(o, "松开定位到 #" + (i + 1) + " · " + clock(o.r.pts[i]));
    };
    $("rvSeek").onchange = () => goto(o, Number($("rvSeek").value) - 1);
    $("rvMode").onchange = (e) => goto(o, o.i, { m: e.target.value });
    $("rvZone").onchange = (e) => goto(o, o.i, { zone: e.target.value });
    $("rvLine").onchange = (e) => {
      o.line = e.target.value;
      paint(o);
    };
    $("rvZoom").onchange = () => {
      fit(o);
      const b = $("rvScroll");
      b.scrollLeft = (b.scrollWidth - b.clientWidth) / 2;
      b.scrollTop = (b.scrollHeight - b.clientHeight) / 2;
    };
    for (const id of ["rvBoxes", "rvZoneShow"])
      $(id).onchange = () => {
        paint(o);
        showDetail(o);
      };
    $("rvActual").oninput = () => {
      o.points = [];
      savePoint(o);
    };
    $("rvReason").onchange = () => rememberDraft(o);
    click("rvImage", (e) => markAt(o, e));
    click("rvBlind", () => {
      if (o.detailJob || o.selecting) resetDetail(o);
      o.blind = !o.blind;
      toggleMark(o, o.blind);
      metrics(o);
    });
    click("rvMark", () => toggleMark(o, !o.mark));
    click("rvUndo", () => {
      o.points.pop();
      $("rvActual").value = o.points.length || "";
      savePoint(o);
    });
    $("rvTest").oninput = () => {
      experiment(o);
      paint(o);
    };
    $("rvLab").ontoggle = () => {
      if (active(o)) {
        experiment(o);
        paint(o);
      }
    };
    click("rvDefault", () => {
      experiment(o, true);
      paint(o);
    });
    click("rvSave", () => save(o));
    click("rvSpeedy", () => goto(o, o.i, { m: "still" }));
    click("rvCompare", () => compare(o));
    click("rvMatrix", (e) => {
      const b = e.target.closest("[data-mpick]");
      if (b && !o.batchJob) goto(o, o.i, { m: b.dataset.mpick, keepTable: true });
    });
    click("rvPin", () => pin(o));
    click("rvBack", () => {
      if (o.pin) goto(o, o.pin.i, { m: o.pin.m, zone: o.pin.zone });
    });
    click("rvPinClear", () => {
      o.pin = null;
      $("rvRef").width = 1;
      $("rvBaseline").hidden = true;
      $("rvPinClear").hidden = true;
    });
    click("rvSetA", () => {
      $("rvA").value = o.i + 1;
    });
    click("rvSetB", () => {
      $("rvB").value = o.i + 1;
    });
    $("rvPlan").onchange = () => {
      const kind = $("rvPlan").value;
      $("rvPlanHelp").textContent =
        kind === "all"
          ? "逐一检测，最多 600 帧。区间内从零计数，边界处可能漏计。复算不改变主统计。"
          : kind === "uniform"
            ? "在最多 600 个原帧内依时间均匀选约三分之一检测。区间内从零计数。"
            : "先读取计数线附近变化，保留均匀采样，再为变化大的时段多选画面。共检测约三分之一。遮挡、晃动和光照突变时用完整逐帧核实。";
      sync(o);
    };
    click("rvRun", () => scan(o));
    click("rvCSV", exportBatch);
    click("rvNotesCSV", exportNotes);
    click("rvResults", (e) => {
      let b = e.target.closest("[data-goto]");
      if (!b || o.batchJob || !batch) return;
      const unchanged = batch.segment === segment;
      if (unchanged) {
        o.line = batch.lineId;
        $("rvLine").value = o.line;
      }
      goto(o, +b.dataset.goto, { m: batch.method, zone: unchanged ? batch.zoneId : o.zone });
      if (!unchanged) $("rvSummary").textContent = "原表来自较早的设置。画面用当前区域复查。";
    });
    click("rvNotes", (e) => {
      const b = e.target.closest("[data-noterow]"),
        x = e.target.closest("[data-note-remove]");
      if (x) {
        book.splice(+x.dataset.noteRemove, 1);
        notes(o);
        return;
      }
      if (!b || o.batchJob || !o.r) return;
      const q = book[+b.dataset.noterow];
      const z = cfg.zones.find((z) => z.name === q.zone)?.id || o.zone;
      const m = Object.keys(modes).find((k) => modes[k] === q.method) || o.m;
      const i = q.frame - 1;
      if (q.segment === segment && !o.drafts.has(i + "|" + z))
        o.drafts.set(i + "|" + z, { value: q.actual ?? "", reason: q.reason, points: [] });
      showTab(o, "frame");
      goto(o, i, { m, zone: z });
    });
    o.observer = new ResizeObserver(() => fit(o));
    o.observer.observe($("rvScreen"));
    d.onkeydown = (e) => {
      if ($("rvLarge") && !$("rvLarge").hidden) {
        e.stopPropagation();
        e.preventDefault();
        if (["Escape", "Enter", " "].includes(e.key)) $("rvLargeClose").click();
        return;
      }
      if (e.key === "Escape" && (o.selecting || o.detailJob)) {
        e.stopPropagation();
        e.preventDefault();
        resetDetail(o);
        sync(o);
        paint(o);
        state(o, "取消局部复算");
        return;
      }
      if (
        !active(o) ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.id !== "rvSeek")
      )
        return;
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!o.r || o.batchJob) return;
      if (e.key === "Home" || e.key === "End") goto(o, e.key === "Home" ? 0 : o.r.pts.length - 1);
      else move(o, (e.shiftKey ? 10 : 1) * (e.key === "ArrowRight" ? 1 : -1));
    };
  }
  async function open(t = nowTime(), event = null, offset = 0) {
    if (!stillValid || isLive() || (!isVid() && !isSeq() && media.type !== "photo") || drawMode) return;
    pause();
    release();
    const o = {
      epoch: sourceEpoch,
      m: engine.latest?.mode || mode,
      original: engine.latest?.mode || mode,
      threshold: cfg.threshold,
      zone: cfg.zones.find((z) => z.id === event?.zone)?.id || zId,
      line: cfg.lines.find((l) => l.name === event?.label)?.id || lId,
      startup: new AbortController(),
      drafts: new Map(),
      cache: new Map(),
      i: null,
      r: null,
      points: [],
      tab: "frame",
      event,
    };
    s = o;
    const intro = event
      ? "来自事件 · " + event.label + " / " + clock(t)
      : media.compat
        ? "兼容转换副本 · 帧号仅对应副本"
        : isVid()
          ? "原片显示顺序 · 按帧号定位"
          : isSeq()
            ? "连续图片 · 按导入顺序"
            : "单张图片 · 核对模型";
    modal("逐帧研究", layout(intro), true);
    d.classList.add("research");
    $("closeDlg").textContent = event ? "返回事件" : "返回主画面　×";
    if (event)
      $("closeDlg").onclick = () => {
        release();
        d.onkeydown = null;
        reviewEvent(event.i);
        if ($("reviewChoice")) {
          $("reviewChoice").value = event.review;
          $("note").value = event.note || "";
        }
      };
    $("rvMode").value = o.m;
    $("rvZone").value = o.zone;
    $("rvLine").value = o.line;
    listeners(o);
    sync(o);
    try {
      if (!reader) {
        const { openSource } = await import("/reader.js");
        if (!active(o)) return;
        const r = await openSource(media, o.startup.signal, (n) => {
          if (active(o)) $("rvBusy").textContent = "正在索引 " + n.toLocaleString() + " 帧…";
        });
        if (!active(o)) {
          r.dispose();
          return;
        }
        reader = r;
      }
      o.r = reader;
      const n = o.r.pts.length;
      const i = clamp(o.r.locate(t) + offset, 0, n - 1);
      for (const name of ["rvSeek", "rvNo", "rvA", "rvB"]) $(name).max = n;
      $("rvTotal").textContent = "/ " + n + " 帧";
      $("rvA").value = event ? Math.max(i - 299, o.r.locate(t - 1.5)) + 1 : i + 1;
      $("rvB").value = event ? Math.min(i + 300, o.r.locate(t + 1.5) + 1) : Math.min(n, i + 30);
      $("rvOrigin").textContent = intro + "　·　" + o.r.label;
      if (n === 1) {
        d.querySelector('[data-rtab="scan"]').hidden = true;
        $("rvPin").hidden = true;
        d.querySelector(".rvKeys").hidden = true;
      }
      await goto(o, i);
      if (active(o) && event?.kind === "quality" && n > 1) {
        $("rvPlan").value = "motion";
        $("rvPlan").onchange();
        showTab(o, "scan");
      }
    } catch (e) {
      if (!active(o)) return;
      $("rvBusy").textContent = "无法建立可靠帧序";
      state(o, errorText(e), true);
      sync(o);
    }
  }
  d.addEventListener("close", () => {
    if (!d.open) {
      release();
      d.onkeydown = null;
    }
  });
  $("watch").onclick = dutyWindow;
  $("review").onclick = () => open();
  $("guide").onclick = () => {
    if (!isLive()) pause();
    window.open("/guide.html", "_blank", "noopener,noreferrer");
  };
  window.FrameReview = {
    open,
    reference,
    refresh,
    registerLive,
    reset,
    records: () => book.map((q) => ({ ...q })),
    checks: () => checks.map((q) => ({ ...q })),
    summary: () => {
      const r = batch?.rows.at(-1);
      if (!r) return null;
      return {
        segment: batch.segment,
        start: batch.start,
        end: batch.end,
        frames: batch.rows.length,
        mode: batch.planName,
        plus: r.plus,
        minus: r.minus,
        status: batch.status,
        note:
          batch.planName +
          " · " +
          batch.status +
          " · 第 " +
          batch.start +
          " 至 " +
          batch.end +
          " 帧，已检测 " +
          batch.rows.length +
          " 帧，" +
          batch.line +
          " 进 " +
          r.plus +
          " 出 " +
          r.minus +
          "。独立复算，不累计进主统计。",
      };
    },
    segment() {
      segment++;
      cameraChecks.length = 0;
      anchors.clear();
    },
    suspend() {
      s?.batchJob?.abort();
    },
    hasRecords: () => !!(book.length || batch?.rows.length || anchors.size || checks.length),
  };
})();
