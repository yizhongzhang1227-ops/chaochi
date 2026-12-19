/* Tide 5. Geometry, single-view short tracks and aggregates. All media times are seconds.
   Inspired by Kestrel (MIT) and Supervision's LineZone. Original browser implementation.
   There is no appearance embedding and no cross-session tracking. */
(function (scope) {
  "use strict";
  const clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
    norm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const med = (a) => {
    if (!a.length) return 0;
    const b = [...a].sort((x, y) => x - y);
    return (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2;
  };
  const inside = ([x, y], poly) => {
    if (poly == null) return true;
    let ok = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [a, b] = poly[i],
        [c, d] = poly[j];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) ok = !ok;
    }
    return ok;
  };
  const area = (pts) =>
    Math.abs(
      pts.reduce((s, [x, y], i) => {
        let [a, b] = pts[(i + 1) % pts.length];
        return s + x * b - y * a;
      }, 0),
    ) / 2;
  const cross = (p, a, b) => (a[0] - p[0]) * (b[1] - p[1]) - (a[1] - p[1]) * (b[0] - p[0]);
  function validPolygon(p) {
    if (p.length < 3 || area(p) < 0.0008) return false;
    for (let i = 0; i < p.length; i++) {
      let a = p[i],
        b = p[(i + 1) % p.length];
      if (norm(a, b) < 0.007) return false;
      for (let j = i + 2; j < p.length; j++) {
        if (i === 0 && j === p.length - 1) continue;
        let c = p[j],
          d = p[(j + 1) % p.length];
        if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) return false;
      }
    }
    return true;
  }
  // Homography from an ordered ground rectangle to metres.
  function solveQuad(pts, w, h) {
    if (pts.length !== 4 || !validPolygon(pts) || !(w > 0 && h > 0)) return null;
    let signs = pts.map((a, i) => Math.sign(cross(a, pts[(i + 1) % 4], pts[(i + 2) % 4])));
    if (signs.some((s) => s !== signs[0] || !s)) return null;
    let m = [];
    pts.forEach(([x, y], i) => {
      let [u, v] = [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ][i];
      m.push([x, y, 1, 0, 0, 0, -x * u, -y * u, u], [0, 0, 0, x, y, 1, -x * v, -y * v, v]);
    });
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let i = c + 1; i < 8; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
      [m[c], m[p]] = [m[p], m[c]];
      let div = m[c][c];
      if (Math.abs(div) < 1e-8) return null;
      for (let j = 0; j < 9; j++) m[c][j] /= div;
      for (let i = 0; i < 8; i++)
        if (i !== c) {
          let f = m[i][c];
          for (let j = 0; j < 9; j++) m[i][j] -= f * m[c][j];
        }
    }
    return { pts, w, h, mat: m.map((row) => row[8]) };
  }
  function mapGround([x, y], cal) {
    let [a, b, c, d, e, f, g, h] = cal.mat,
      den = x * g + y * h + 1;
    if (Math.abs(den) < 1e-7) return null;
    let u = (a * x + b * y + c) / den,
      v = (d * x + e * y + f) / den;
    return u < -0.0001 || u > cal.w + 0.0001 || v < -0.0001 || v > cal.h + 0.0001 ? null : [u, v];
  }
  function zoneArea(poly, cal) {
    if (!cal || !poly) return null;
    const xy = poly.map((p) => mapGround(p, cal));
    if (xy.some((p) => !p)) return null;
    const a = area(xy);
    return Number.isFinite(a) && a > 0.09 ? a : null;
  }
  function box(t, head) {
    const [x1, y1, x2, y2, s] = t;
    return {
      l: x1,
      r: x2,
      u: y1,
      b: y2,
      x: (x1 + x2) / 2,
      y: head ? (y1 + y2) / 2 : y2,
      w: x2 - x1,
      h: y2 - y1,
      score: s,
      head,
    };
  }
  function sim(a, b, dt, aspect) {
    let dx = a.vx * dt,
      dy = a.vy * dt,
      p = a.o;
    let rx = b.w / (p.w + 1e-6),
      ry = b.h / (p.h + 1e-6);
    if (rx < 0.38 || rx > 2.65 || ry < 0.38 || ry > 2.65) return -1;
    const iw = Math.max(0, Math.min(p.r + dx, b.r) - Math.max(p.l + dx, b.l));
    const ih = Math.max(0, Math.min(p.b + dy, b.b) - Math.max(p.u + dy, b.u));
    const iou = (iw * ih) / (p.w * p.h + b.w * b.h - iw * ih + 1e-7);
    let size = Math.hypot((p.w + b.w) * 0.5 * aspect, (p.h + b.h) * 0.5);
    let dist = Math.hypot((b.x - p.x - dx) * aspect, b.y - p.y - dy);
    let gate = size * (p.head ? 1.35 : 0.83) + Math.min(0.045, dt * 0.065);
    if (iou < 0.08 && dist > gate) return -1;
    let shape = Math.exp(-0.7 * (Math.abs(Math.log(rx)) + Math.abs(Math.log(ry))));
    return 0.44 * iou + 0.42 * Math.max(0, 1 - dist / gate) + 0.14 * shape;
  }
  class Tracks {
    constructor() {
      this.items = [];
      this.serial = 0;
    }
    update(obs, at, threshold, aspect, retain) {
      this.items = this.items.filter((t) => at - t.seen <= retain);
      const strong = [],
        weak = [];
      for (let b of obs) {
        if (b.score >= threshold) strong.push(b);
        else if (b.score >= Math.max(0.08, threshold * 0.58)) weak.push(b);
      }
      const matched = new Set(),
        matchedBoxes = new Set();
      function assign(items, boxes, isWeak) {
        let cand = [];
        for (let a of items)
          if (!matched.has(a) && (!isWeak || a.hits >= 2)) {
            for (let b of boxes) {
              let f = sim(a, b, at - a.seen, aspect);
              if (f > (isWeak ? 0.34 : 0.16)) cand.push([f, a, b]);
            }
          }
        cand.sort((a, b) => b[0] - a[0]);
        for (let [, t, b] of cand) {
          if (matched.has(t) || matchedBoxes.has(b)) continue;
          matched.add(t);
          matchedBoxes.add(b);
          let dt = Math.max(0.008, at - t.seen),
            alpha = t.hits < 2 ? 0.84 : 0.57;
          t.vx = (1 - alpha) * t.vx + (alpha * (b.x - t.o.x)) / dt;
          t.vy = (1 - alpha) * t.vy + (alpha * (b.y - t.o.y)) / dt;
          t.hits++;
          t.seen = at;
          t.o = b;
          t.low = isWeak;
          t.path.push([b.x, b.y, at]);
          t.path = t.path.filter((p) => at - p[2] <= 1.9).slice(-25);
          b.key = t.id;
        }
      }
      assign(this.items, strong, false);
      assign(this.items, weak, true);
      for (let b of strong)
        if (!matchedBoxes.has(b)) {
          let id = ++this.serial;
          b.key = id;
          this.items.push({
            id,
            o: b,
            seen: at,
            hits: 1,
            vx: 0,
            vy: 0,
            low: false,
            path: [[b.x, b.y, at]],
            sides: {},
            stays: {},
          });
        }
      const live = this.items.filter((t) => t.seen === at && !t.low);
      const rescued = this.items.filter((t) => t.seen === at && t.low);
      return { live, rescued };
    }
  }
  // Direction is positive on the right-hand side in image coordinates when the line goes up.
  function stepLine(t, line, at, confirm, aspect) {
    let p = t.o,
      [a, b] = line.points,
      dx = (b[0] - a[0]) * aspect,
      dy = b[1] - a[1],
      len = Math.hypot(dx, dy);
    if (len < 0.01) return 0;
    let x = (p.x - a[0]) * aspect,
      y = p.y - a[1],
      dist = (dx * y - dy * x) / len,
      proj = (dx * x + dy * y) / len / len;
    let pad = Math.abs(dy / len) * p.w * aspect * 0.5 + Math.abs(dx / len) * p.h * (p.head ? 0.45 : 0.065);
    pad = Math.max(0.003, pad);
    let q =
      t.sides[line.id] || (t.sides[line.id] = { base: 0, run: 0, side: 0, last: -Infinity, valid: false });
    if (proj < -0.01 || proj > 1.01) {
      q.base = 0;
      q.run = 0;
      q.valid = false;
      return 0;
    }
    // Standing on the counting band for a long time invalidates the old side.
    if (q.base && at - q.lastClear > 2) {
      q.base = 0;
      q.run = 0;
      q.valid = false;
    }
    if (Math.abs(dist) <= pad) {
      q.run = 0;
      return 0;
    }
    q.lastClear = at;
    let side = dist > 0 ? 1 : -1;
    if (!q.base) {
      q.base = side;
      q.start = at;
      q.valid = false;
      q.run = 1;
      q.side = side;
      return 0;
    }
    if (side !== q.side) {
      q.side = side;
      q.run = 1;
      q.start = at;
    } else q.run++;
    if (side === q.base) {
      if (q.run >= 2) q.valid = true;
      return 0;
    }
    if (q.run < confirm || t.hits < 3) return 0;
    let rested = at - q.last > 0.42;
    let eligible = q.valid && rested;
    q.last = at;
    q.base = side;
    q.valid = true;
    return eligible ? side * (line.flip ? -1 : 1) : 0;
  }
  const colorLevel = (d, cuts) => cuts.reduce((s, x) => s + (d >= x ? 1 : 0), 0);
  function resetWarning(z) {
    z.alert = 0;
    z.changeAt = null;
    z.since = null;
    z.pending = 0;
    z.gates = [1, 2, 3].map((level) => ({ level, above: null, below: null, active: false }));
  }
  // A red observation satisfies all three lower bounds. Rising above one
  // threshold must not erase time already accumulated at another.
  function updateWarning(z, r, t, hold) {
    if (!z.gates) resetWarning(z);
    const old = z.alert;
    const release = Math.max(1.5, 1.5 * hold);
    for (const g of z.gates) {
      if (r.level >= g.level) {
        g.above ??= t;
        g.below = null;
        if (t - g.above + 0.00001 >= hold) g.active = true;
      } else {
        g.above = null;
        if (g.active) {
          g.below ??= t;
          if (t - g.below + 0.00001 >= release) g.active = false;
        } else g.below = null;
      }
    }
    const level = z.gates.reduce((max, g) => (g.active ? g.level : max), 0);
    z.alert = level;
    const waiting = level < r.level ? z.gates[level] : level > r.level ? z.gates[level - 1] : null;
    z.pending = waiting?.level ?? 0;
    z.since = waiting ? (waiting.above ?? waiting.below) : null;
    r.pendingLevel = waiting?.level ?? null;
    r.pendingDelay = level < r.level ? hold : level > r.level ? release : 0;
    r.clocks = z.gates.map((g) => ({
      level: g.level,
      active: g.active,
      up: g.above === null ? null : Math.max(0, t - g.above),
      down: g.active && g.below != null ? Math.max(0, t - g.below) : null,
    }));
    if (old === level) return null;
    const started = level > old ? z.gates[level - 1].above : z.gates[level].below;
    z.changeAt = t;
    return { old, level, started: started ?? t, reason: level > old ? "rise" : "fall" };
  }
  function forecast(samples, entries, link) {
    if (samples.length < 3) return null;
    const now = samples.at(-1).t,
      seq = samples.filter((p) => now - p.t <= 150);
    if (now - seq[0].t < 29.9) return null;
    let blocks = new Map();
    for (let p of seq) {
      let k = Math.floor((now - p.t) / 5);
      if (!blocks.has(k)) blocks.set(k, []);
      blocks.get(k).push(p.n);
    }
    let values = [...blocks.entries()].map(([k, a]) => [-5 * k, med(a)]).sort((a, b) => a[0] - b[0]);
    if (values.length < 6) return null;
    let all = [];
    for (let i = 0; i < values.length; i++)
      for (let j = i + 1; j < values.length; j++) {
        let tt = values[j][0] - values[i][0];
        if (tt >= 10) all.push(((values[j][1] - values[i][1]) * 60) / tt);
      }
    let current = values.at(-1)[1],
      slope = med(all);
    const flow = entries.filter((p) => now - p.t <= 60),
      span = Math.min(60, now - seq[0].t);
    let net = (flow.reduce((s, p) => s + p.dir, 0) * 60) / span;
    if (link && flow.length >= 2) slope = 0.7 * slope + 0.3 * net;
    let spread = med(values.map((o) => Math.abs(o[1] - med(values.map((t) => t[1])))));
    let scale = Math.max(1, Math.sqrt(current + 1), spread);
    const seconds = now - seq[0].t,
      center = med(values.map((x) => x[1]));
    let shrink = clamp(seconds / 150, 0.15, 1);
    let bounded = clamp(slope * shrink, -scale * 0.75, scale * 0.75);
    let deviation = Math.max(1.5, center * 0.22, Math.sqrt(center + 1));
    let points = [];
    for (let j = 1; j <= 10; j++) {
      let baseline = current + (center - current) * 0.35 * (1 - 0.7 ** j);
      let n = Math.max(0, baseline + clamp((bounded * (1 - 0.62 ** j)) / 0.38, -deviation, deviation)),
        margin = (scale * 0.55 + Math.abs(bounded) * 0.12) * Math.sqrt(j);
      points.push([Math.round(n), Math.max(0, Math.floor(n - margin)), Math.ceil(n + margin)]);
    }
    return { points, span: Math.round(now - seq[0].t), slope, net, linked: link && flow.length >= 2 };
  }
  // Keep object detections and estimated mass separate. Cell boundaries are
  // integrated polygon by polygon once, including slanted and concave areas.
  const footprintCache = new WeakMap();
  function clippedArea(poly, l, u, r, b) {
    let pts = poly;
    for (const [axis, limit, dir] of [
      [0, l, 1],
      [0, r, -1],
      [1, u, 1],
      [1, b, -1],
    ]) {
      if (pts.length < 3) return 0;
      const next = [];
      let a = pts[pts.length - 1],
        was = dir * (a[axis] - limit) >= 0;
      for (const z of pts) {
        let yes = dir * (z[axis] - limit) >= 0;
        if (yes !== was) {
          const fraction = (limit - a[axis]) / (z[axis] - a[axis]);
          next.push([a[0] + fraction * (z[0] - a[0]), a[1] + fraction * (z[1] - a[1])]);
        }
        if (yes) next.push(z);
        a = z;
        was = yes;
      }
      pts = next;
    }
    return pts.length >= 3 ? area(pts) : 0;
  }
  function weightsFor(poly, w, h) {
    const key = w + "x" + h + "|" + JSON.stringify(poly);
    let saved = footprintCache.get(poly);
    if (saved?.key === key) return saved.weights;
    let weights = new Float64Array(w * h);
    const x = poly.map((p) => p[0]),
      y = poly.map((p) => p[1]);
    let left = Math.max(0, Math.floor(Math.min(...x) * w)),
      right = Math.min(w, Math.ceil(Math.max(...x) * w));
    let top = Math.max(0, Math.floor(Math.min(...y) * h)),
      bottom = Math.min(h, Math.ceil(Math.max(...y) * h));
    for (let j = top; j < bottom; j++)
      for (let i = left; i < right; i++) {
        const fraction = clippedArea(poly, i / w, j / h, (i + 1) / w, (j + 1) / h) * w * h;
        weights[j * w + i] = Math.min(1, Math.max(0, fraction));
      }
    footprintCache.set(poly, { key, weights });
    return weights;
  }
  const hitCount = (positions, poly) =>
    !poly
      ? positions.length
      : positions.reduce(
          (n, p) => n + Number(inside([Math.min(1 - 1e-9, p[0]), Math.min(1 - 1e-9, p[1])], poly)),
          0,
        );
  function massIn(ev, poly) {
    if (!poly || !ev.raw) return ev.raw;
    let portion = 0;
    for (const [i, v] of [ev.anchors, ev.points].entries()) {
      if (ev.fractions[i] && v.length) portion += (ev.fractions[i] * hitCount(v, poly)) / v.length;
    }
    if (ev.grid.length && ev.fractions[2]) {
      const mask = weightsFor(poly, ev.width, ev.height);
      let all = 0,
        selected = 0;
      for (let k = 0; k < ev.grid.length; k++) {
        all += ev.grid[k];
        selected += ev.grid[k] * mask[k];
      }
      if (all) portion += (ev.fractions[2] * selected) / all;
    }
    return ev.raw * clamp(portion, 0, 1);
  }
  function estimateRegion(ev, poly) {
    if (!poly) return ev.total;
    return Math.min(ev.total, Math.max(0, Math.round(massIn(ev, poly) + 1e-8)));
  }
  function heatLayer(ev) {
    const w = ev.width,
      h = ev.height;
    const layer = new Float32Array(w * h);
    if (!ev.total) return layer;
    const sum = ev.grid.reduce((s, n) => s + n, 0);
    if (sum)
      for (let j = 0; j < ev.grid.length; j++) layer[j] = (ev.raw * ev.fractions[2] * ev.grid[j]) / sum;
    for (const [i, v] of [ev.anchors, ev.points].entries()) {
      if (!ev.fractions[i] || !v.length) continue;
      const mass = (ev.raw * ev.fractions[i]) / v.length;
      for (let [x, y] of v)
        layer[Math.min(h - 1, Math.floor(y * h)) * w + Math.min(w - 1, Math.floor(x * w))] += mass;
    }
    return layer;
  }
  function regionSummary(ev, poly) {
    return {
      body: hitCount(ev.anchors, poly),
      head: ev.head == null ? null : hitCount(ev.points, poly),
      route: ev.route,
      withheld: !!ev.withheld,
      localViews: ev.localViews || 0,
      localSupport: ev.localSupport || 0,
      native: !!ev.native,
      review: ev.review,
      flags: ev.flags.slice(),
    };
  }

  class Analyzer {
    constructor(config) {
      this.cfg = config;
      this.reset();
    }
    reset() {
      this.tracks = new Tracks();
      this.last = -Infinity;
      this.first = null;
      this.nframes = 0;
      this.events = [];
      this.eventN = 0;
      this.movements = [];
      this.lines = new Map(this.cfg.lines.map((l) => [l.id, { plus: 0, minus: 0 }]));
      this.zones = new Map(
        this.cfg.zones.map((z) => [
          z.id,
          {
            alert: 0,
            pending: 0,
            since: null,
            peak: 0,
            peakAt: null,
            samples: [],
            lastLogged: -Infinity,
            graph: [],
            snapshot: null,
          },
        ]),
      );
      this.heat = [];
      this.lastHeat = -Infinity;
      this.latest = null;
      this.discontinuities = 0;
      this.cuts = 0;
      this.lastCut = -Infinity;
      this.sinceSegment = null;
    }
    event(e) {
      let r = { i: ++this.eventN, review: "待复核", ...e };
      this.events.unshift(r);
      if (this.events.length > 500) this.events.pop();
      return r;
    }
    push(input, at, options = {}) {
      const cfg = this.cfg,
        { still = false } = options;
      if (!Number.isFinite(at) || at <= this.last + 0.0001) return this.latest;
      if (this.first === null) this.first = at;
      let jump = at - this.last > Math.max(1, cfg.gap || 0.85) && Number.isFinite(this.last);
      if (jump) {
        this.tracks = new Tracks();
        this.discontinuities++;
        this.movements = [];
        this.heat = [];
        this.lastHeat = -Infinity;
        // Sparse photos may support an aggregate trend, never continuity of a track or warning.
        for (let z of this.zones.values()) {
          z.since = null;
          if (!options.photoSeries || at - this.last > 12) z.samples = [];
          resetWarning(z);
        }
      }
      let cut = !!options.cut;
      if (cut) {
        this.lastCut = at;
        this.cuts++;
        this.tracks = new Tracks();
        this.heat = [];
        this.lastHeat = -Infinity;
        this.movements = [];
        for (let z of this.zones.values()) {
          z.samples = [];
          z.changeAt = null;
          z.pending = 0;
          z.since = null;
          resetWarning(z);
        }
      }
      if (this.sinceSegment === null || cut || jump) this.sinceSegment = at;
      this.last = at;
      this.nframes++;
      const threshold = input.estimate ? input.threshold : cfg.threshold || input.threshold,
        head = input.mode.startsWith("head"),
        aspect = input.width / input.height;
      const suppressed = !!input.estimate?.withheld;
      if (suppressed) {
        this.tracks = new Tracks();
        this.heat = [];
        this.lastHeat = -Infinity;
        this.movements = [];
      }
      let raw = input.boxes.map((a) => box(a, head)),
        objects = raw.filter((o) => o.score >= threshold);
      let { live, rescued } = suppressed
        ? { live: [], rescued: 0 }
        : this.tracks.update(raw, at, threshold, aspect, Math.min(1.25, cfg.gap || 0.9));
      let issued = [];
      if (cut)
        issued.push(
          this.event({
            kind: "cut",
            t: at,
            label: "画面突变",
            info: "已断开轨迹，重建热图与趋势，请核对机位",
          }),
        );
      if (!still)
        for (let t of live) {
          for (let l of cfg.lines) {
            let dir = stepLine(t, l, at, cfg.confirm, aspect);
            if (dir) {
              const c = this.lines.get(l.id);
              if (dir > 0) c.plus++;
              else c.minus++;
              this.movements.push({ t: at, line: l.id, dir });
              issued.push(
                this.event({
                  kind: "flow",
                  line: l.id,
                  t: at,
                  label: l.name,
                  dir,
                  info: dir > 0 ? "进入 +1" : "离开 +1",
                }),
              );
            }
          }
          for (let z of cfg.zones) {
            let point = [t.o.x, t.o.y];
            if (!inside(point, z.poly)) {
              delete t.stays[z.id];
              continue;
            }
            let stay = t.stays[z.id];
            const motion = stay ? Math.hypot((point[0] - stay.p[0]) * aspect, point[1] - stay.p[1]) : 0;
            if (!stay || motion > Math.max(0.025, Math.min(0.09, t.o.h * 0.4))) {
              t.stays[z.id] = { p: point, start: at, notified: false };
              continue;
            }
            if (!stay.notified && at - stay.start >= cfg.dwell && t.hits >= 4) {
              stay.notified = true;
              issued.push(
                this.event({
                  kind: "stay",
                  t: at,
                  label: z.name,
                  zone: z.id,
                  info: "位置变化较小，持续 " + Math.floor(at - stay.start) + " 秒",
                }),
              );
            }
          }
        }
      this.movements = this.movements.filter((m) => at - m.t <= 180);
      let regions = [];
      for (let z of cfg.zones) {
        let state = this.zones.get(z.id);
        let obs = objects.filter((o) => inside([o.x, o.y], z.poly));
        let calibrated = zoneArea(z.poly, cfg.cal);
        let m2 = calibrated || z.area;
        let count = input.estimate ? estimateRegion(input.estimate, z.poly) : obs.length,
          density = (count * 100) / m2;
        let rec = {
          id: z.id,
          n: count,
          ...(input.estimate ? { basis: regionSummary(input.estimate, z.poly) } : {}),
          d: density,
          level: colorLevel(density, z.cuts),
          area: m2,
          calibrated: !!calibrated,
          weak: obs.filter((o) => o.score < (head ? 0.5 : 0.3)).length,
        };
        if (!suppressed && (state.peakAt === null || count > state.peak)) {
          state.peak = count;
          state.peakAt = at;
        }
        if (suppressed) {
          // Break pending timers without silently clearing a confirmed event.
          state.since = null;
          state.pending = 0;
          for (const g of state.gates || []) {
            g.above = null;
            g.below = null;
          }
          state.samples = [];
          rec.pendingDelay = 0;
          rec.pendingLevel = null;
          rec.clocks = [];
          rec.withheld = true;
        } else if (!still) {
          let alarm = updateWarning(state, rec, at, cfg.hold);
          if (alarm)
            issued.push(
              this.event({
                kind: "level",
                label: z.name,
                t: at,
                zone: z.id,
                level: alarm.level,
                instantaneous: rec.level,
                before: alarm.old,
                kindOfChange: alarm.reason,
                count,
                started: alarm.started,
                density: +density.toFixed(3),
                area: +m2.toFixed(2),
                demo: (!calibrated && z.example) || z.cuts.every((v, i) => v === [4, 7, 10][i]),
                info:
                  ((!calibrated && z.example) || z.cuts.every((v, i) => v === [4, 7, 10][i])
                    ? "演示 · "
                    : "") +
                  (alarm.level > alarm.old ? "持续超限" : "等级回落") +
                  " · " +
                  ["蓝", "黄", "橙", "红"][alarm.level] +
                  "色，" +
                  count +
                  " 人",
              }),
            );
        }
        let ps = state.samples;
        if (!suppressed && (!ps.length || at - ps.at(-1).t >= 0.45)) ps.push({ n: count, t: at });
        while (ps.length && at - ps[0].t > 182) ps.shift();
        if (!suppressed && at - state.lastLogged >= 0.97) {
          state.lastLogged = at;
          state.graph.push({
            t: +at.toFixed(2),
            n: count,
            d: +density.toFixed(2),
            level: rec.level,
            confirmed: still || suppressed ? null : state.alert,
            ...(suppressed ? { withheld: true } : {}),
          });
          if (state.graph.length > 14400) state.graph.shift();
        }
        rec.peak = state.peak;
        rec.peakAt = state.peakAt;
        rec.alert = state.alert;
        rec.pending = state.since == null ? 0 : at - state.since;
        if (still) rec.clocks = [];
        rec.flow = cfg.lines.filter((l) => l.zone === z.id).map((l) => l.id);
        rec.pred =
          still || suppressed
            ? null
            : forecast(
                ps,
                this.movements.filter((e) => rec.flow.includes(e.line)),
                rec.flow.length > 0,
              );
        state.snapshot = rec;
        regions.push(rec);
      }
      const layer = input.estimate ? heatLayer(input.estimate) : null;
      if (!suppressed && (at - this.lastHeat >= 0.24 || !this.heat.length)) {
        this.lastHeat = at;
        this.heat.push(layer ? { t: at, layer } : { t: at, pts: objects.map((b) => [b.x, b.y]) });
      }
      while (this.heat.length && at - this.heat[0].t > 60) this.heat.shift();
      this.latest = {
        at,
        mode: input.mode,
        estimate: input.estimate || null,
        layer,
        objects,
        live,
        rescued,
        regions,
        threshold,
        issued,
        still,
        jump,
        head,
        width: input.width,
        height: input.height,
        ms: input.ms,
        views: input.views,
        engine: input.engine,
        full: input.single.filter((o) => o[4] >= threshold).length,
      };
      return this.latest;
    }
  }
  const api = {
    Analyzer,
    Tracks,
    inside,
    area,
    solveQuad,
    mapGround,
    zoneArea,
    validPolygon,
    massIn,
    estimateRegion,
    hitCount,
    regionSummary,
    heatLayer,
    weightsFor,
    forecast,
    colorLevel,
    updateWarning,
    resetWarning,
    clamp,
    med,
  };
  if (typeof module !== "undefined") module.exports = api;
  else scope.Tide = api;
})(globalThis);
