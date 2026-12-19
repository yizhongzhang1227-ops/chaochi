/* Local explanations consume the analysis that was already displayed. No new request. */
(() => {
  "use strict";
  const routes = {
    detail: "原比例复查",
    density: "密度估算为主",
    points: "头部点位为主",
    mixed: "多种证据结合",
    tiles: "分区核对人体",
    body: "人体框为主",
    blank: "有效证据不足",
    height: "高位俯拍估算",
    background: "候选待核",
  };
  const reasons = {
    weakPatch: "局部画面缺少人体证据。请核对反光、重复纹理或远处小目标，暂缓使用此数。",
    dynamicDetail: "多种估算分歧较大，已对当前帧追加原比例及头部点复核。请检查远处遮挡。",
    background: "背景检查与人数估计不一致，已暂停本帧计时。请人工核对。",
    material: "画面纹理与插画、陈列品、动物或座椅相似，需核对是否有真实人群。",
    local: "放大后部分区域仍有行人迹象。已保留原估计，请打开原帧核数。",
    divergent: "定位结果与密度差异过大，已暂停本帧计时。",
    conflict: "背景和人群特征相似。请先检查重复纹理、招牌、车流和座椅。",
    unchecked: "本机未能执行背景检查，建议核对画面。",
    blank: "画面内容不足，请检查镜头与视频源。",
    flat: "画面几乎没有纹理。零值只表示没找到可用证据。",
    tryHeight: "画面可能接近垂直俯拍。可用高位俯拍模式做独立复查。",
    negative: "背景特征突出，缺少可靠的行人证据。近乎垂直的机位可试用「高位俯拍」。",
    tiny: "远处目标很小，放大原帧检查边缘漏数。",
    spread: "不同方法的估计相差较大，请独立核数。",
    dim: "明暗层次少，请检查遮挡或曝光。",
    occluded: "能逐个框出的人较少，过线统计可能漏计。",
    clutter: "复杂背景可能被误认，请留意重复纹理。",
    extreme: "画面极密，请分区复查。",
    perspective: "仅适合接近垂直的俯拍。请核对地面纹理与尺度。",
  };
  const title = (ev) => routes[ev.route] || routes.mixed;
  const alert = (ev) => ev.flags.map((k) => reasons[k]).filter(Boolean);
  function markers(ctx, ev, w, h, scale, poly = null) {
    if (!ev?.points?.length) return;
    ctx.save();
    ctx.beginPath();
    const radius = scale * (ev.points.length > 1000 ? 1.8 : ev.points.length > 240 ? 2.4 : 3.5);
    for (const [x, y] of ev.points) {
      if (poly && !Tide.inside([x, y], poly)) continue;
      ctx.moveTo(x * w + radius, y * h);
      ctx.arc(x * w, y * h, radius, 0, 2 * Math.PI);
    }
    ctx.strokeStyle = "#261b3a";
    ctx.lineWidth = 1.6 * scale;
    ctx.stroke();
    ctx.fillStyle = "#f1c3ff";
    ctx.fill();
    ctx.restore();
  }
  function shortProof(r, reg) {
    const ev = r?.estimate;
    const evidence = $("basisBar");
    evidence.hidden = !ev;
    $("pointsLabel").hidden = !ev || ev.head == null;
    $("nowLabel").textContent = ev?.withheld ? "候选人数" : ev ? "区域估计" : "区域人数";
    if (!ev) return;
    const calibration = window.FrameReview?.reference(ev, reg.id, r.mode, r.at, reg.n);
    $("basisCal").hidden = !calibration?.active;
    $("basisCal").textContent = calibration?.active ? "校准参考 " + calibration.count + " 人" : "";
    const local = reg.basis;
    evidence.classList.toggle("needs", ev.review);
    $("basisBadge").textContent = ev.withheld
      ? "候选待核"
      : ev.autoHeight
        ? "自动俯拍 · 待核"
        : ev.review
          ? "建议复核"
          : title(ev);
    $("basisBrief").textContent =
      (ev.withheld ? "候选 " : "估计 ") +
      reg.n +
      " 人　·　人体框 " +
      local.body +
      (local.head == null ? "" : "　·　头部候选 " + local.head);
    $("basisBrief").title = "人体框和头部候选可能重叠，不能相加";
    const tip = ev.withheld ? "暂停计入 · 请核数" : ev.flags.includes("dynamicDetail") ? "本帧已精查" : ev.flags.includes("occluded") ? "遮挡较多 · 过线可能漏计" : ev.flags.includes("tiny") ? "远处目标小 · 放大核数" : ev.flags.includes("spread") ? "估计分歧大 · 请复核" : "";
    $("riskTip").hidden=!tip;
    $("riskTip").textContent=tip;
    $("basisBadge").title = alert(ev).join(" ") || "仍需结合现场核实";
    $("basisOpen").title = "查看区域人数的计算过程和限制";
  }
  function explanation() {
    const r = engine.latest;
    if (!r?.estimate) return;
    if (!isLive()) pause();
    const z = selected(),
      q = engine.zones.get(z.id).snapshot,
      ev = r.estimate;
    const remarks = alert(ev);
    if (ev.patch) remarks.push("全图分块初选 " + ev.patch.before + " 个，局部复核后保留 " + ev.total + " 个。该检查只评估目标位置是否有行人迹象。");
    if (ev.autoHeight)
      remarks.unshift("动态模式检测到近垂直视角，已自动选用俯拍模型。若视角有误，请改用多尺度精查。");
    if (ev.withheld)
      remarks.push("全图候选 " + ev.total + " 人。已暂停分级、过线和峰值更新，请核对后再使用。");
    if (ev.localViews)
      remarks.push(
        "额外放大 " + ev.localViews + " 个局部，" + ev.localSupport + " 处有较强的人群迹象。图块存在重叠。",
      );
    if (ev.native) remarks.push("按原比例复查前全图初估 " + ev.before + " 人，再按场景融合。");
    const calibration = window.FrameReview?.reference(ev, q.id, r.mode, r.at, q.n);
    const componentNames = ["人体框", "头部点位", "密度图"];
    const colors = ["#67e8cb", "#e4b6fc", "#85baff"];
    const parts = ev.fractions
      .map((w, i) => (w > 0 ? `<span style="flex:${w};background:${colors[i]}"></span>` : ""))
      .join("");
    const keys = componentNames
      .map((s, i) =>
        ev.fractions[i] > 0
          ? `<span><i style="background:${colors[i]}"></i>${s} ${Math.round(100 * ev.fractions[i])}%</span>`
          : "",
      )
      .join("");
    const branchNames = {
      a: "密集视图",
      b: "街景视图",
      g: "通用视图",
      l: "高分辨率视图",
      q: "大范围视图",
      overhead: "俯拍视图",
      dn: "原比例通用视图",
      dq: "原比例密集视图",
    };
    const compare = Object.entries(ev.branches || {})
      .map(([k, v]) => `<div><span>${branchNames[k] || "分区视图"}</span><b>${num(v, 1)}</b></div>`)
      .join("");
    const ready = ev.head != null;
    modal(
      "计数依据 · " + short(r.at),
      `<div class="methodInfo">
      <div class="methodHeading"><div><small>${esc(z.name)} · 估计人数</small><strong>${q.n}<em> 人</em></strong></div><div><b>${title(ev)}</b><p>${esc(modes[r.mode])}　·　模型 ${Math.round(r.ms)} ms</p></div></div>
      <div class="proofNumbers">
         <div><small>区内人体框</small><b>${q.basis.body}</b><span>检测到的位置</span></div>
         <div><small>区内头部候选</small><b>${q.basis.head ?? "—"}</b><span>${ready ? "紫点用于人工核数" : "当前模式未启用"}</span></div>
         <div><small>全画面估计</small><b>${ev.total}</b><span>选区包含在内</span></div>
      </div>
      <p>同一个人可能既有框又有头部点。框数、点数和密度估计不能相加。只有检测框形成的连续轨迹能计入进出。</p>
      ${
        parts
          ? `<h3>区域人数如何分配</h3><div class="proportions">${parts}</div><div class="proofKey">${keys}</div>
      <p>这些比例表示各类位置证据对空间分布的贡献。${ev.route === "height" ? "俯拍按密度网格分配。" : "人体框取靠近头部的点，密度图按画格与选区重叠面积分配。"}分区最后各自取整。过线另看人体框底点。</p>`
          : ""
      }
      ${
        compare
          ? `<h3>不同视图各自估到多少人</h3><div class="proofList">${compare}</div>
      <p>各行都看全画面。${ev.route === "tiles" ? "人数较少，已用两种人体模型检查全图和重叠分区，再合并重复框。" : ev.route === "height" ? "从高位画面的局部纹理估计人数。" : ev.route === "blank" ? "未通过画面有效性检查，停止使用密度估计。" : "程序参考目标大小、遮挡和各视图分歧自动分配权重。"}各行差异只能提示风险，真实误差需要独立核数。</p>`
          : ""
      }
      ${r.still ? "" : `<h3>三帧校准 ${calibration?.active ? "· 参考 " + calibration.count + " 人" : ""}</h3><p>${calibration?.active ? "依据第 " + calibration.frames.join("、") + (isLive() ? " 次采样，原估计 × " : " 帧，原估计 × ") + calibration.gain.toFixed(3) + "。只提供对照，不改变主统计。" : isLive() ? "在同一区域按人工核数，分三次记录独立参考人数。现场画面不断更新，请对准记录时间。" : "在逐帧研究中用相同模式和区域，保存三个不同时刻的独立核数。在后续帧查看校准参考。更换机位后请重新核数。"}</p>`}
      <p>独立背景检查　·　${ev.scene === "empty" ? "未确认有人" : ev.scene === "present" ? "未触发拦截" : ev.scene === "conflict" ? "证据冲突，建议放大" : "未启用"}</p>
      <div class="proofAlert ${ev.review ? "amber" : ""}"><b>${ev.review ? "建议人工复核" : "下一步核对"}</b>${(remarks.length ? remarks : ["用逐帧研究隐藏模型结果，数一遍后再比较。"]).map((x) => `<p>${esc(x)}</p>`).join("")}</div>
      <div class="row actions"><button class="mini" id="basisManual">人工核数</button>${!$("review").disabled && !$("review").hidden ? '<button id="basisFrame" class="primary mini">逐帧研究</button>' : ""}</div>
    </div>`,
    );
    $("basisFrame")?.addEventListener("click", () => {
      d.close();
      $("review").click();
    });
    $("basisManual").onclick = () => {
      d.close();
      $("manual").click();
    };
  }
  function info(q) {
    const b = q.basis;
    return `${q.estimate.withheld ? "区域候选" : "区域估计"} ${q.n} 人 · 人体框 ${b.body}${b.head == null ? "" : " · 头部候选 " + b.head}。${title(q.estimate)}，不可相加。推理 ${Math.round(q.ms)} ms。${q.estimate.review ? alert(q.estimate)[0] || "建议人工核数。" : ""}`;
  }
  function meta(r) {
    const ev = r?.estimate;
    if (!ev) return null;
    return {
      method: title(ev),
      automaticOverhead: !!ev.autoHeight,
      checked: ev.scene !== "unavailable",
      preCheck: ev.original,
      localViews: ev.localViews || 0,
      localSupport: ev.localSupport || 0,
      native: !!ev.native,
      withheld: !!ev.withheld,
      total: ev.total,
      body: ev.body,
      head: ev.head,
      massShares: ev.fractions,
      flags: alert(ev),
      review: ev.review,
      note: ev.withheld
        ? "本帧候选值待核，未用于确认等级、过线与峰值。"
        : "区域按空间分布估算，人体框与头部点只作核对。过线仅来自短时轨迹。",
    };
  }
  window.RangeView = { shortProof, explanation, info, markers, meta, title };
})();
