const test = require("node:test"),
  assert = require("node:assert/strict");
const Tide = require("../web/analytics.js"),
  Core = require("../web/review-core.js");
const square = (l, u, r, b) => [
  [l, u],
  [r, u],
  [r, b],
  [l, b],
];
const eq = (a, b, tol = 0.000001) => assert.ok(Math.abs(a - b) < tol, String(a) + " vs " + String(b));
const ev = () => ({
  total: 100,
  raw: 100,
  width: 2,
  height: 2,
  grid: [1, 2, 3, 4],
  anchors: [],
  points: [],
  fractions: [0, 0, 1],
  review: true,
  flags: ["spread"],
  route: "density",
  head: null,
});
const zone = (poly, id = "a") => ({ name: "区" + id, id, poly, area: 100, cuts: [4, 7, 10] });
const cfg = () => ({
  zones: [zone(null), zone(square(0, 0, 0.5, 1), "b")],
  lines: [
    {
      id: "g",
      name: "入口",
      points: [
        [0.5, 1],
        [0.5, 0],
      ],
    },
  ],
  hold: 1,
  dwell: 10,
  confirm: 2,
  gap: 0.9,
  threshold: 0,
});
const packet = () => ({
  width: 1280,
  height: 720,
  estimate: ev(),
  mode: "motion",
  threshold: 0.35,
  boxes: [],
  single: [],
  ms: 41,
  engine: "test",
});
test("slanted and concave zones integrate partial cells, no renormalizing ROI to full count", () => {
  let e = ev();
  eq(Tide.massIn(e, square(0, 0, 0.25, 0.25)), 2.5);
  eq(
    Tide.massIn(e, [
      [0, 0],
      [0.5, 0],
      [0, 0.5],
    ]),
    5,
  );
  eq(
    Tide.massIn(e, [
      [0, 0],
      [1, 0],
      [1, 0.5],
      [0.5, 0.5],
      [0.5, 1],
      [0, 1],
    ]),
    60,
  );
  eq(Tide.massIn(e, square(0, 0, 1, 1)), 100);
  const p = square(0, 0, 0.5, 0.5);
  assert.equal(Tide.estimateRegion(e, p), 10);
  p[1][0] = 1;
  p[2][0] = 1;
  assert.equal(Tide.estimateRegion(e, p), 30);
});
test("random partitions conserve fractional mass and the heatmap integrates to the unrounded total", () => {
  const e = ev();
  e.raw = 80.4;
  e.total = 80;
  e.fractions = [0.33, 0.12, 0.55];
  e.anchors = [
    [0, 0],
    [0.4, 0.5],
    [0.98, 0.7],
  ];
  e.points = [
    [0.7, 0.5],
    [0.91, 0.86],
    [1, 1],
  ];
  for (let j = 1; j < 50; j++)
    eq(Tide.massIn(e, square(0, 0, j / 50, 1)) + Tide.massIn(e, square(j / 50, 0, 1, 1)), e.raw);
  eq(
    Tide.heatLayer(e).reduce((a, b) => a + b, 0),
    80.4,
    1e-4,
  );
});
test("occupancy with no boxes changes the warning level but never invents a crossing or stay", () => {
  const a = new Tide.Analyzer(cfg());
  for (let i = 0; i < 202; i++) a.push(packet(), i * 0.1);
  assert.equal(a.latest.regions[0].n, 100);
  assert.equal(a.latest.regions[1].n, 40);
  assert.equal(a.latest.regions[1].alert, 3);
  assert.equal(a.events.filter((q) => q.kind === "flow" || q.kind === "stay").length, 0);
  assert.deepEqual(a.lines.get("g"), { plus: 0, minus: 0 });
  assert.equal(a.latest.objects.length, 0);
});
test("frame inspector, scan and duty window use the same mixed evidence, at different thresholds", () => {
  const a = new Tide.Analyzer(cfg()),
    p = packet();
  p.boxes = p.single = [[0.1, 0.1, 0.29, 0.3, 0.41]];
  p.estimate = { ...ev(), fractions: [0.5, 0, 0.5], anchors: [[0.195, 0.124]] };
  const z = cfg().zones[1];
  const r = a.push(p, 0, { still: true }).regions[1];
  assert.equal(Core.observe(p, z, 0.8).n, 70);
  assert.equal(r.n, 70);
  assert.equal(r.basis.body, 1);
  assert.equal(a.latest.objects.length, 1);
  assert.equal(Core.duty(a, cfg(), "b").find((q) => q.id === "b").n, 70);
  assert.equal(a.movements.length, 0);
});
test("heat memory limited and cleared across cuts", () => {
  const a = new Tide.Analyzer(cfg());
  for (let j = 0; j < 500; j++) a.push(packet(), j * 0.25);
  assert.ok(a.heat.length <= 241);
  assert.equal(a.heat[0].pts, undefined);
  a.push(packet(), 125, { cut: true });
  assert.equal(a.heat.length, 1);
});
const ctx = { zone: "z", segment: 1, cuts: 0, gaps: 0, method: "m", stamp: [1, 2, 3], count: 80, time: 4 };
const row = (pts, count = 80, actual = 100) => ({
  frame: pts * 5 + 1,
  pts,
  count,
  actual,
  segment: 1,
  method: "m",
  local: { cuts: 0, gaps: 0, zone: "z", stamp: [1, 2, 3] },
});
test("three independent checks help only later frames without altering original counts", () => {
  const list = [row(1), row(2), row(3), row(4, 80, 20), row(5, 80, 1)];
  assert.equal(Core.cameraReference(list, { ...ctx, time: 3 }).active, false);
  const r = Core.cameraReference(list, ctx);
  assert.deepEqual(r, { active: true, count: 100, frames: [6, 11, 16], bounded: false, gain: 1.25, n: 3 });
  assert.equal(ctx.count, 80);
  assert.equal(Core.cameraReference([row(1), row(1), row(1)], ctx).active, false);
});
test("a change in camera, scene, mode, settings or scale invalidates the reference", () => {
  const list = [row(1), row(2), row(3)];
  for (let q of [
    { zone: "other" },
    { segment: 2 },
    { method: "q" },
    { cuts: 1 },
    { gaps: 1 },
    { time: 310 },
    { count: 3 },
    { count: 180 },
    { stamp: [73, 84, 225] },
  ]) {
    assert.equal(Core.cameraReference(list, { ...ctx, ...q }).active, false);
  }
  assert.equal(Core.cameraReference([row(1, 80, 50), row(2, 80, 90), row(3, 80, 140)], ctx).active, false);
  const clamp = Core.cameraReference(
    [1, 2, 3].map((j) => row(j, 80, 148)),
    ctx,
  );
  assert.equal(clamp.count, 120);
  assert.equal(clamp.bounded, true);
});

test("background suppression neither escalates nor releases an existing warning and breaks pending timers", () => {
  const a = new Tide.Analyzer(cfg());
  const suppressed = () => ({
    ...packet(),
    estimate: {
      ...ev(),
      withheld: true,
      raw: 0,
      total: 0,
      fractions: [0, 0, 0],
      grid: [],
      route: "background",
      flags: ["background"],
    },
  });
  for (let j = 0; j < 9; j++) a.push(packet(), j * 0.1);
  a.push(suppressed(), 0.9);
  a.push(packet(), 1.0);
  assert.equal(a.latest.regions[0].alert, 0);
  for (let j = 11; j <= 23; j++) a.push(packet(), j * 0.1);
  assert.equal(a.latest.regions[0].alert, 3);
  for (let j = 24; j <= 65; j++) a.push(suppressed(), j * 0.1);
  assert.equal(a.latest.regions[0].alert, 3);
  assert.equal(a.latest.regions[0].withheld, true);
  assert.equal(a.zones.get("a").samples.length, 0);
  assert.equal(a.latest.live.length, 0);
  assert.equal(a.latest.regions[0].pred, null);
  assert.match(Core.duty(a, cfg(), "a")[0].status, /候选待核/);
  const wording = require("../web/questions.js").respond(
    "现在有多少人",
    { available: true, zone: { basis: { withheld: true } }, at: 6.5 },
    { topics: ["count"] },
  );
  assert.match(wording.chunks[0], /人工|原图/);
});

test("the inspector remaps a concave area back to the exact pixels, including at the image edge", () => {
  const shapes = [
    square(0, 0, 0.14, 0.16),
    square(0.6, 0.7, 1, 1),
    [
      [0.01, 0.1],
      [0.7, 0.1],
      [0.7, 0.2],
      [0.4, 0.2],
      [0.4, 0.5],
      [0.01, 0.5],
    ],
  ];
  for (const poly of shapes) {
    const v = Core.cropGeometry(poly, 3680, 2000);
    assert(v.w <= 3680 && v.h <= 2000 && v.x >= 0 && v.y >= 0);
    v.poly.forEach(([x, y], j) => {
      eq(x * v.w + v.x, poly[j][0] * 3680);
      eq(y * v.h + v.y, poly[j][1] * 2000);
    });
  }
  assert.equal(Core.cropGeometry(square(0, 0, 0.01, 0.12), 400, 500), null);
});
test("withheld estimates stay inspectable without writing peaks, alerts or timeline", () => {
  const a = new Tide.Analyzer(cfg());
  const p = packet();
  p.estimate = { ...p.estimate, total: 1100, raw: 1100, withheld: true };
  p.boxes = p.single = [[0.1, 0.1, 0.2, 0.4, 0.98]];
  for (let i = 0; i < 30; i++) a.push(p, i / 8);
  assert.equal(a.latest.regions[0].n, 1100);
  assert.equal(a.latest.regions[0].peakAt, null);
  assert.equal(a.latest.regions[0].alert, 0);
  assert.equal(a.latest.live.length, 0);
  assert.equal(a.zones.get("a").graph.length, 0);
  assert.equal(a.heat.length, 0);
  assert.equal(a.events.length, 0);
});
test("a change between automatic top-down and ordinary estimates invalidates the ratio", () => {
  const items = [row(1), row(2), row(3)];
  assert.equal(Core.cameraReference(items, { ...ctx, variant: true }).active, false);
});
