const test = require("node:test"),
  assert = require("node:assert/strict");
const { Analyzer } = require("../web/analytics.js"),
  F = require("../web/flow-tools.js"),
  Q = require("../web/questions.js");
const cfg = {
  hold: 2,
  dwell: 100,
  confirm: 2,
  gap: 0.9,
  threshold: 0,
  lines: [],
  zones: [{ name: "全场", id: "A", area: 100, cuts: [4, 7, 10], poly: null }],
};
function packet(n) {
  const boxes = Array.from({ length: n }, (_, i) => [0.03 + 0.065 * i, 0.2, 0.06 + 0.065 * i, 0.5, 0.97]);
  return { width: 1000, height: 1000, mode: "fast", threshold: 0.25, boxes, single: boxes };
}
function check(func, options = () => ({}), config = cfg) {
  const engine = new Analyzer(config);
  for (let k = 0; k <= 40; k++) engine.push(packet(func(k / 4)), k / 4, options(k / 4));
  return engine.events
    .filter((e) => e.kind === "level")
    .reverse()
    .map((e) => [e.t, e.level, e.started, e.instantaneous]);
}
test("yellow timing survives cycling between yellow and orange", () => {
  assert.deepEqual(
    check((t) => (Math.floor(t) % 2 ? 8 : 6)),
    [[2, 1, 0, 1]],
  );
});
test("separate timers confirm the highest mature band and retain current higher readings", () => {
  assert.deepEqual(
    check((t) => (t < 1 ? 5 : t < 2 ? 8 : 12)),
    [
      [2, 1, 0, 3],
      [3, 2, 1, 3],
      [4, 3, 2, 3],
    ],
  );
});
test("simultaneous maturation is a single event, with independent release", () => {
  assert.deepEqual(
    check((t) => (t < 4 ? 11 : t < 7 ? 7 : 2)),
    [
      [2, 3, 0, 3],
      [7, 2, 4, 0],
      [10, 0, 7, 0],
    ],
  );
  assert.deepEqual(
    check((t) => (t < 4 ? 10 : 1)),
    [
      [2, 3, 0, 3],
      [7, 0, 4, 0],
    ],
  );
});
test("temporary spike, return to blue, still and zero hold", () => {
  assert.deepEqual(
    check((t) => (t > 3 && t < 4 ? 12 : 2)),
    [],
  );
  assert.deepEqual(
    check((t) => (Math.floor(t) % 2 ? 1 : 5)),
    [],
  );
  assert.deepEqual(
    check(
      () => 11,
      () => ({ still: true }),
    ),
    [],
  );
  assert.deepEqual(
    check(
      () => 7,
      () => ({}),
      { ...cfg, hold: 0 },
    ),
    [[0, 2, 0, 2]],
  );
});
test("cuts and long gaps start timing again", () => {
  assert.deepEqual(
    check(
      () => 8,
      (t) => ({ cut: t === 1.25 }),
    ),
    [[3.25, 2, 1.25, 2]],
  );
  const e = new Analyzer(cfg);
  [0, 0.9, 1.8, 4, 4.9, 5.8].forEach((t) => e.push(packet(10), t));
  assert.equal(e.events.length, 0);
  const r = e.push(packet(10), 6);
  assert.equal(r.issued[0].started, 4);
});
test("normal playback cadence skips busy slots without replaying obsolete work", () => {
  let c = new F.Cadence();
  c.reset(0);
  const times = Array.from({ length: 300 }, (_, i) => ((i + 1) * 1001) / 30000).filter((t) => c.take(t, 0.1));
  assert.equal(times.length, 100);
  assert.equal(c.take(times.at(-1), 0.1), false);
  c.reset(0);
  assert.equal(c.take(0.1, 0.1, true), false);
  assert.equal(c.take(0.42, 0.1), true);
  assert.equal(c.take(0.46, 0.1), false);
  assert(c.behind >= 2);
});
test("equal-budget plans are unique, ordered and include interval boundaries", () => {
  const pts = Array.from({ length: 459 }, (_, i) => 0.03336667 * i);
  const even = F.plan(pts),
    guided = F.plan(
      pts,
      pts.map((t, i) => (i >= 260 && i <= 320 ? 0.12 : 0)),
    );
  for (const a of [even, guided]) {
    assert.equal(a.length, 153);
    assert.equal(a[0], 0);
    assert.equal(a.at(-1), 458);
    assert(a.every((x, i) => i === 0 || a[i - 1] < x));
  }
  assert(guided.filter((x) => x >= 260 && x <= 320).length > even.filter((x) => x >= 260 && x <= 320).length);
  assert.deepEqual(
    F.plan(
      pts,
      pts.map(() => 0),
    ),
    even,
  );
  assert.throws(() => F.plan([0, 1, 0]));
  assert.deepEqual(F.plan([0, 0.1, 0.3]), [0, 1, 2]);
});
test("non-uniform time grids and sloped lines", () => {
  const p = [0, 0.1, 0.2, 0.3, 0.4, 1, 2, 3, 4, 7, 9, 12];
  const a = F.secondsGrid(p, 6);
  assert.equal(a.length, 6);
  assert.equal(a.at(-1), 11);
  assert.equal(new Set(a).size, 6);
  assert(
    F.evidenceLine([
      [0.14, 0.45],
      [0.89, 0.8],
    ]).length > 100,
  );
  assert.throws(() =>
    F.evidenceLine([
      [0.5, 0.5],
      [0.5, 0.5],
    ]),
  );
});
test("a gap near a gate creates a review cue; a cut does not", () => {
  const q = { objects: [{ x: 0.51, y: 0.84, w: 0.1 }], width: 1920, height: 1080, at: 1, issued: [] };
  const r = { ...q, at: 1.5 },
    l = [
      {
        name: "门",
        id: "l",
        points: [
          [0.5, 1],
          [0.5, 0.7],
        ],
      },
    ];
  assert.equal(F.gapIssue(q, r, l, 0.1).kind, "quality");
  assert.equal(F.gapIssue(q, { ...r, issued: [{ kind: "cut" }] }, l, 0.1), null);
  assert.equal(F.gapIssue(q, { ...r, at: 1.1 }, l, 0.1), null);
});
test("question redaction keeps operational labels and personal requests out of the gateway", () => {
  assert.equal(
    Q.mask("南门的入口甲最近进出情况", [{ name: "南门" }], [{ name: "入口甲" }]),
    "区域1的计数线1最近进出情况",
  );
  assert.equal(Q.privacy("询问在逃状态"), "restricted");
  assert.equal(Q.privacy("有前 科吗"), "restricted");
  assert.equal(Q.privacy("号码 123456789"), "private");
  assert.equal(Q.privacy("上一次预警是什么时候？"), "");
});
test("intent selection distinguishes alert levels from cross-zone comparisons and tracks the last topic", () => {
  assert.deepEqual(
    Q.choose("当前是哪个等级？为什么颜色会和持续提示不一样？", "unknown", {
      topics: ["level", "compare", "density"],
    }).topics,
    ["level"],
  );
  assert.equal(Q.local("哪个区域最挤").topics[0], "compare");
  assert.equal(Q.local("那之前呢？", "level").topics[0], "level");
  assert.equal(Q.seconds("过去2分钟有几个人进入"), 120);
  assert.equal(Q.exactAt("第 5 秒有多少人"), 5);
  assert.equal(Q.exactAt("00:01:04.091"), 64.091);
});
test("the language model cannot supply fake counts or arbitrary actions", () => {
  const s = { zone: { n: 19, name: "通道", weak: 0 }, available: true, still: true, seekable: true, at: 3 };
  const reply = Q.respond(
    "有几人",
    s,
    Q.choose("有几人", "unknown", { topics: ["count", "bad"], facts: [725], action: "run" }),
  );
  assert.match(reply.chunks[0], /19 人/);
  assert.equal(reply.actions[0].type, "frame");
  assert(!JSON.stringify(reply).includes("725"));
  assert.match(Q.respond("进出？", s, { topics: ["flow"] }).chunks.join(""), /单张图片/);
});
test("short history and uncalibrated comparisons stay explicitly qualified", () => {
  const z = { name: "小区", n: 12, d: 4, local: true, measured: false, history: [{ t: 1, n: 12 }] },
    s = {
      zone: z,
      available: true,
      zones: [z, { ...z, n: 14, name: "前场" }],
      events: [],
      first: 0,
      since: 0,
      at: 1,
      frames: 3,
    };
  assert.match(Q.respond("未来预测", s, { topics: ["forecast"] }).chunks[0], /不足/);
  assert.match(Q.respond("过去30秒变化", s, { topics: ["change"], seconds: 30 }).chunks[0], /不足/);
  assert.match(Q.respond("哪处最挤", s, { topics: ["compare"] }).chunks[0], /示例面积/);
  assert.match(Q.respond("第 10 秒", s, { topics: ["history"] }).chunks[0], /已分析/);
});
