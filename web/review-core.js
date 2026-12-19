/* Pure calculations shared by the duty strip and the independent frame reader. */
(function (scope) {
  "use strict";
  const { med, inside, estimateRegion, regionSummary } =
    typeof module !== "undefined" ? require("./analytics.js") : scope.Tide;
  const sign = (n) => (n > 0 ? "+" + n : String(n));
  const colors = ["蓝", "黄", "橙", "红"];
  const pad = (n, k = 2) => String(n).padStart(k, "0");
  function clock(s) {
    if (!Number.isFinite(s)) return "—";
    const ms = Math.round(Math.max(0, s) * 1000),
      t = Math.floor(ms / 1000);
    return (
      (t >= 3600 ? pad(Math.floor(t / 3600)) + ":" : "") +
      pad(Math.floor(t / 60) % 60) +
      ":" +
      pad(t % 60) +
      "." +
      pad(ms % 1000, 3)
    );
  }
  // An index is keyed by actual presentation times, never the chosen analysis rate.
  function indexTimes(values) {
    const pts = Array.from(values)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (!pts.length || pts.length !== values.length) throw Error("找不到有效画面时间戳。");
    for (let i = 1; i < pts.length; i++)
      if (Math.round(pts[i] * 1e6) <= Math.round(pts[i - 1] * 1e6))
        throw Error("时间戳重复或过近，无法逐一核实帧序。");
    return pts;
  }
  function atTime(pts, s) {
    let lo = 0,
      hi = pts.length;
    while (lo < hi) {
      let mid = (lo + hi) >>> 1;
      if (pts[mid] <= s + 0.000001) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }
  function relative(model, actual) {
    if (!Number.isInteger(actual) || actual < 0 || !Number.isFinite(model)) return null;
    if (!actual) return model === 0 ? "均为 0" : "参考为 0，误检 " + model + " 人";
    return ((Math.abs(model - actual) * 100) / actual).toFixed(1) + "%";
  }
  // Two short windows make a single jittery detection less persuasive. Require continuity.
  function change(samples, now) {
    const rows = samples.filter((p) => now - p.t <= 10.35 && now >= p.t);
    if (!rows.length || now - rows[0].t < 9.5 || now - rows.at(-1).t > 1.05) return null;
    if (rows.some((p, i) => i && p.t - rows[i - 1].t > 1.1)) return null;
    const old = rows.filter((p) => now - p.t >= 7).map((p) => p.n),
      recent = rows.filter((p) => now - p.t <= 3).map((p) => p.n);
    if (old.length < 3 || recent.length < 3) return null;
    const start = med(old),
      end = med(recent);
    return { start, end, delta: end - start };
  }
  function duty(analyzer, cfg, selectedId) {
    if (!analyzer.latest) return [];
    const t = analyzer.latest.at,
      still = analyzer.latest.still;
    return cfg.zones
      .map((z) => {
        let state = analyzer.zones.get(z.id),
          r = state.snapshot,
          delta = still ? null : change(state.samples, t);
        const measured = r.calibrated || !z.example;
        const configured = z.cuts.some((v, i) => v !== [4, 7, 10][i]);
        const demo = !measured || !configured;
        const connected = r.flow || [];
        const flows =
          connected.length && delta
            ? analyzer.movements.filter((e) => connected.includes(e.line) && e.t > t - 10 && e.t <= t)
            : null;
        const plus = flows?.filter((e) => e.dir === 1).length,
          minus = flows?.filter((e) => e.dir === -1).length;
        const net = flows ? plus - minus : null;
        const pending = r.level !== r.alert,
          up = r.level > r.alert;
        const changeText = delta
          ? "近 10 秒 " + delta.start + " → " + delta.end + " 人（" + sign(delta.delta) + "）"
          : still
            ? "单图不推断变化"
            : "积累 10 秒连续记录";
        const source =
          (!measured ? "示例面积" : r.calibrated ? "已标定" : "手填面积") +
          (!configured ? " · 示例阈值" : " · 自定阈值");
        const duration = Math.max(0, t - (state.changeAt ?? t));
        let status = still
          ? "单帧参考"
          : pending
            ? up
              ? "升档确认中"
              : "回落确认中"
            : r.alert > 0
              ? "已达" + colors[r.alert] + "档"
              : "持续观察";
        if (!still && pending)
          status =
            (r.alert ? "已确认" + colors[r.alert] + "档 · " : "") +
            (up ? colors[r.pendingLevel ?? r.level] + "档确认中" : "回落确认中") +
            " " +
            r.pending.toFixed(1) +
            " / " +
            r.pendingDelay +
            " 秒";
        if (!still && !pending && r.alert > 0) status += " " + duration.toFixed(1) + " 秒";
        if (demo) status = "演示 · " + status;
        if (r.withheld) status = "候选待核 · 计时暂停";
        const text = [
          changeText,
          flows
            ? "关联线进 " + plus + " / 出 " + minus + "，净 " + sign(net)
            : still
              ? "单图不计进出"
              : !connected.length
                ? "未关联出入口"
                : "连续时长不足，暂不计算净过线",
          source,
        ];
        if (r.basis)
          text.push(
            "区内估计 " +
              r.n +
              " 人，人体框定位 " +
              r.basis.body +
              " 处" +
              (r.basis.head != null ? "，头部候选 " + r.basis.head + " 处" : "") +
              (r.basis.review ? "，需复核" : ""),
          );
        if (delta && r.weak > 0) text.push(r.weak + " 个低分框");
        const advice = still
          ? "核对区域边界与遮挡"
          : !measured
            ? "填写实际面积后再判断密度"
            : !configured
              ? "与现场人员核对阈值"
              : pending
                ? "查看变化前后的连续帧"
                : delta?.delta > 0
                  ? "核对局部增量和通行空间"
                  : r.weak > 0
                    ? "检查低分框是否重复"
                    : "核实画面与入口方向";
        return {
          id: z.id,
          name: z.name,
          local: !!z.poly,
          measured,
          configured,
          demo,
          level: r.level,
          confirmed: r.alert,
          n: r.n,
          info: text.join("　·　"),
          status,
          advice: r.basis?.review ? "对照原帧，核对远处与遮挡位置" : advice,
          delta,
          net,
          plus: plus ?? null,
          minus: minus ?? null,
          selected: z.id === selectedId,
        };
      })
      .sort(
        (a, b) =>
          Number(a.demo) - Number(b.demo) ||
          Math.max(b.confirmed, b.level) - Math.max(a.confirmed, a.level) ||
          Number(b.local) - Number(a.local) ||
          (b.delta?.delta ?? 0) - (a.delta?.delta ?? 0) ||
          Number(b.selected) - Number(a.selected),
      );
  }
  // Results refer to this exact still. No contributions to live tracking, events or trend.
  function observe(packet, zone, manualThreshold = 0) {
    const head = packet.mode.startsWith("head"),
      threshold = packet.estimate ? packet.threshold : manualThreshold || packet.threshold;
    let boxes = packet.boxes.map(([l, u, r, b, score]) => {
      const x = (l + r) * 0.5,
        y = head ? (u + b) * 0.5 : packet.estimate ? u * 0.88 + b * 0.12 : b;
      return { l, u, r, b, x, y, score, inZone: inside([x, y], zone.poly), kept: score >= threshold };
    });
    const valid = boxes.filter((o) => o.kept);
    const region = valid.filter((o) => o.inZone);
    const single = packet.single?.filter(
      ([l, u, r, b, s]) => s >= threshold && inside([(l + r) * 0.5, head ? (u + b) * 0.5 : b], zone.poly),
    ).length;
    return {
      boxes,
      n: packet.estimate ? estimateRegion(packet.estimate, zone.poly) : region.length,
      ...(packet.estimate
        ? { estimate: packet.estimate, basis: regionSummary(packet.estimate, zone.poly) }
        : {}),
      low: region.filter((o) => o.score < (head ? 0.5 : 0.3)).length,
      total: packet.estimate?.total ?? valid.length,
      raw: boxes.length,
      threshold,
      head,
      mode: packet.mode,
      views: packet.views,
      single,
      ms: packet.ms,
      engine: packet.engine,
    };
  }
  function csv(rows) {
    return (
      "\uFEFF" +
      rows
        .map((row) =>
          row
            .map((x) => {
              let s = String(x ?? "");
              if (typeof x === "string" && /^\s*[=+@-]/.test(s)) s = "'" + s;
              return '"' + s.replaceAll('"', '""') + '"';
            })
            .join(","),
        )
        .join("\r\n")
    );
  }
  // A separate, causal comparison. A future or current annotation can never
  // influence the displayed reference for an earlier frame. No changes to events.
  function similarScene(a, b) {
    if (!a?.length || a.length !== b?.length) return false;
    let delta = 0,
      large = 0;
    for (let i = 0; i < a.length; i++) {
      const diff = Math.abs(a[i] - b[i]);
      delta += diff;
      if (diff >= 44) large++;
    }
    return delta / a.length < 21 && large / a.length < 0.2;
  }
  function cameraReference(rows, ctx) {
    const used = [];
    if (!ctx?.stamp || !Number.isFinite(ctx.time)) return null;
    let cutoff = ctx.time - 0.0001;
    let seenEarlier = false,
      invalid = false;
    const sorted = rows
      .filter(
        (q) =>
          q.pts <= cutoff &&
          q.segment === ctx.segment &&
          q.method === ctx.method &&
          q.local?.zone === ctx.zone,
      )
      .sort((a, b) => b.pts - a.pts);
    for (const r of sorted) {
      if (r.pts > cutoff || ctx.time - r.pts > 300) continue;
      seenEarlier = true;
      if (
        !similarScene(r.local.stamp, ctx.stamp) ||
        !!r.local.variant !== !!ctx.variant ||
        r.local.cuts !== ctx.cuts ||
        r.local.gaps !== ctx.gaps
      ) {
        invalid = true;
        break;
      }
      if (!Number.isInteger(r.actual) || !Number.isInteger(r.count) || r.actual < 5 || r.count < 3) continue;
      used.push(r);
      cutoff = r.pts - 0.24999;
      if (used.length >= 5) break;
    }
    const n = used.length;
    if (n < 3)
      return {
        active: false,
        n,
        reason: invalid
          ? "画面或连续性已变化"
          : seenEarlier
            ? "还需同一机位的有效记录"
            : "等待之前三帧的人工核数",
      };
    if (ctx.count < 3) return { active: false, n, reason: "人数过少，比例不稳定" };
    const ratios = used.map((q) => q.actual / q.count);
    const factor = med(ratios),
      variability = med(ratios.map((x) => Math.abs(x / factor - 1)));
    if (
      !(factor >= 0.5 && factor <= 2) ||
      variability > 0.15 ||
      ratios.filter((v) => Math.abs(v / factor - 1) <= 0.22).length < Math.ceil(n * 0.66)
    )
      return { active: false, n, reason: "人工与模型的偏差不稳定，请重新核数" };
    const mid = med(used.map((v) => v.count));
    if (ctx.count > mid * 2 || ctx.count < mid * 0.5)
      return { active: false, n, reason: "人数规模变化较大，需补充核对" };
    const bounded = Math.max(0.67, Math.min(1.5, factor));
    return {
      active: true,
      n,
      count: Math.round(ctx.count * bounded),
      gain: +bounded.toFixed(5),
      bounded: factor !== bounded,
      frames: used.map((q) => q.frame).reverse(),
    };
  }

  // Keep a margin for the detector, but score only the original polygon.
  function cropGeometry(poly, w, h) {
    if (!poly?.length || w < 24 || h < 24) return null;
    const xs = poly.map((p) => p[0] * w),
      ys = poly.map((p) => p[1] * h);
    const u = Math.min(...xs),
      v = Math.min(...ys),
      a = Math.max(...xs),
      b = Math.max(...ys);
    const dx = a - u,
      dy = b - v;
    if (dx < 24 || dy < 24) return null;
    const adjust = (m, n, span, bound) => {
      const size = Math.min(bound, Math.ceil(span));
      const origin = Math.max(0, Math.min(bound - size, Math.round(0.5 * (m + n - size))));
      return [origin, size];
    };
    const [x, width] = adjust(u, a, Math.max(dx * 1.28, dy * 0.8, 80), w);
    const [y, height] = adjust(v, b, Math.max(dy * 1.28, dx * 0.66, 80), h);
    if (Math.max(width / height, height / width) > 8) return null;
    return {
      x,
      y,
      w: width,
      h: height,
      poly: poly.map(([p, q]) => [(p * w - x) / width, (q * h - y) / height]),
    };
  }

  const api = {
    cropGeometry,
    similarScene,
    cameraReference,
    clock,
    atTime,
    indexTimes,
    relative,
    change,
    duty,
    observe,
    csv,
    sign,
  };
  if (typeof module !== "undefined") module.exports = api;
  else scope.ReviewCore = api;
})(globalThis);
