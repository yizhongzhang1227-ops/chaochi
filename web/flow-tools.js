/* Timing and selection utilities. No imagery retained or sent to a language model. */
(function (scope) {
  "use strict";
  class Cadence {
    constructor() {
      this.reset();
    }
    reset(origin = -Infinity) {
      this.origin = origin;
      this.period = 0;
      this.next = -Infinity;
      this.last = origin;
      this.behind = 0;
    }
    take(at, period, occupied = false) {
      if (
        !Number.isFinite(at) ||
        !Number.isFinite(period) ||
        period <= 0 ||
        occupied ||
        at <= this.last + 0.0001
      )
        return false;
      if (Math.abs(period - this.period) > 0.000001) {
        this.period = period;
        this.next = Number.isFinite(this.origin) ? this.origin + period : at;
      }
      // Remain anchored to the media timeline across a late callback. Never queue a burst of old frames.
      if (at + Math.min(period * 0.04, 0.0025) < this.next) return false;
      const slots = Math.max(1, Math.floor((at - this.next + Math.min(period * 0.04, 0.0025)) / period) + 1);
      this.next += slots * period;
      this.behind += slots - 1;
      this.last = at;
      return true;
    }
  }
  function evidenceLine(points, w = 192, h = 108) {
    const [[u, v], [r, s]] = points,
      dx = (r - u) * w,
      dy = (s - v) * h;
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) throw Error("请核实计数线长度。");
    const list = [];
    for (let j = 0; j < h; ++j)
      for (let i = 0; i < w; ++i) {
        const x = i + 0.5 - u * w,
          y = j + 0.5 - v * h;
        const t = (dx * x + dy * y) / length;
        if (t >= 0 && t <= length && Math.abs(x * dy - y * dx) <= length * 7) list.push(j * w + i);
      }
    return list;
  }
  function motionMeter(points) {
    const c = document.createElement("canvas");
    c.width = 192;
    c.height = 108;
    const g = c.getContext("2d", { alpha: false, willReadFrequently: true });
    const list = evidenceLine(points);
    let prior = null;
    return (src) => {
      g.drawImage(src, 0, 0, c.width, c.height);
      const a = g.getImageData(0, 0, c.width, c.height).data;
      const row = new Uint8Array(list.length);
      let changed = 0;
      for (let i = 0; i < list.length; i++) {
        const j = list[i] * 4;
        row[i] = (a[j] * 77 + a[j + 1] * 150 + a[j + 2] * 29 + 128) >> 8;
        if (prior && Math.abs(row[i] - prior[i]) > 14) changed++;
      }
      prior = row;
      return changed / Math.max(1, list.length);
    };
  }
  function uniform(n, k) {
    if (k >= n) return Array.from({ length: n }, (_, i) => i);
    if (k < 2) return k === 1 ? [0] : [];
    return Array.from({ length: k }, (_, j) => Math.round((j * (n - 1)) / (k - 1)));
  }
  function secondsGrid(pts, k) {
    const n = pts.length;
    if (k <= 1 || k >= n) return uniform(n, k);
    const result = [0],
      span = pts.at(-1) - pts[0];
    for (let j = 1; j < k - 1; j++) {
      let i = result.at(-1) + 1,
        goal = pts[0] + (span * j) / (k - 1),
        end = n - k + j;
      while (i < end && Math.abs(pts[i + 1] - goal) < Math.abs(pts[i] - goal)) i++;
      result.push(i);
    }
    result.push(n - 1);
    return result;
  }
  function plan(pts, score = [], ratio = 3) {
    const n = pts.length;
    if (!n) return [];
    if (pts.some((p, i) => !Number.isFinite(p) || (i > 0 && p <= pts[i - 1])))
      throw Error("画面时刻未能连续排序。");
    const k = Math.min(n, Math.max(6, Math.ceil(n / Math.max(1, ratio))));
    if (k === n || score.length !== n || !score.some((x) => x > 0.01)) return secondsGrid(pts, k);
    const seed = new Set(secondsGrid(pts, Math.ceil(k / 2)));
    const ranked = pts
      .map((p, i) => {
        let sum = 0;
        for (let j = i; j >= 0 && p - pts[j] <= 0.21; j--)
          sum += Math.max(0, 1 - (p - pts[j]) / 0.22) * score[j];
        for (let j = i + 1; j < n && pts[j] - p <= 0.21; j++)
          sum += Math.max(0, 1 - (pts[j] - p) / 0.22) * score[j];
        return { i, sum };
      })
      .sort((a, b) => b.sum - a.sum || a.i - b.i);
    for (const { i, sum } of ranked) {
      if (seed.size >= k || sum <= 0.01) break;
      seed.add(i);
    }
    // With little motion, fill the largest time gaps first.
    while (seed.size < k) {
      const a = [...seed].sort((x, y) => x - y);
      let best = -1,
        index = -1;
      for (let j = 1; j < a.length; j++) {
        let left = a[j - 1],
          right = a[j];
        if (right - left < 2 || pts[right] - pts[left] <= best) continue;
        best = pts[right] - pts[left];
        const target = (pts[left] + pts[right]) / 2;
        index = left + 1;
        while (index < right - 1 && Math.abs(pts[index + 1] - target) < Math.abs(pts[index] - target))
          index++;
      }
      if (index < 0) break;
      seed.add(index);
    }
    return [...seed].sort((a, b) => a - b);
  }
  function nearby(o, ln, aspect) {
    const [[u, v], [r, s]] = ln.points,
      dx = (r - u) * aspect,
      dy = s - v,
      x = (o.x - u) * aspect,
      y = o.y - v,
      L = Math.hypot(dx, dy);
    if (L < 0.01) return false;
    const projection = (dx * x + dy * y) / L;
    return (
      projection >= -0.025 &&
      projection <= L + 0.025 &&
      Math.abs(dy * x - dx * y) / L < Math.max(0.055, 0.8 * o.w * aspect)
    );
  }
  function gapIssue(last, r, lines, period) {
    if (
      !r ||
      !last ||
      r.still ||
      last.still ||
      r.at <= last.at ||
      r.at - last.at <= Math.max(0.24, period * 1.9) ||
      r.issued.some((e) => e.kind === "cut")
    )
      return null;
    let l = lines.find((l) => [last, r].some((d) => d.objects.some((q) => nearby(q, l, d.width / d.height))));
    if (!l && !r.jump) return null;
    return {
      kind: "quality",
      label: l?.name || "检测间隔",
      line: l?.id || null,
      t: r.at,
      started: last.at,
      info: (l ? "过线待核" : "采样中断") + " · 间隔 " + (r.at - last.at).toFixed(2) + " 秒",
    };
  }
  const api = { Cadence, plan, evidenceLine, motionMeter, secondsGrid, gapIssue };
  if (typeof module !== "undefined") module.exports = api;
  else scope.FlowTools = api;
})(globalThis);
