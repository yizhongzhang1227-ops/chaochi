const test = require("node:test");
const assert = require("node:assert/strict");
const { Analyzer } = require("../web/analytics.js");
const { indexTimes, atTime, clock, relative, change, duty, observe, csv } = require("../web/review-core.js");

const entry = (n = 1, mode = "far") => {
  const boxes = Array.from({ length: n }, (_, i) => [
    0.11 + i * 0.04,
    0.1,
    0.14 + i * 0.04,
    0.79,
    i ? 0.24 : 0.61,
  ]);
  return {
    width: 1440,
    height: 810,
    mode,
    boxes,
    single: boxes.slice(0, 1),
    threshold: 0.22,
    ms: 40,
    views: 7,
  };
};
function cfg() {
  const a = {
    id: "A",
    name: "路口",
    poly: [
      [0, 0.55],
      [0.8, 0.55],
      [0.8, 1],
      [0, 1],
    ],
    area: 100,
    example: false,
    cuts: [1, 3, 6],
  };
  return {
    zones: [{ ...a, id: "X", name: "全图", poly: null, example: true, cuts: [4, 7, 10] }, a],
    lines: [
      {
        id: "g",
        name: "入口",
        zone: "A",
        points: [
          [0.5, 1],
          [0.5, 0],
        ],
        flip: false,
      },
    ],
    hold: 2,
    dwell: 40,
    confirm: 2,
    gap: 0.9,
    threshold: 0,
  };
}
test("variable-rate and reordered PTS are indexed in display order; no average FPS inferred", () => {
  const pts = indexTimes([0, 0.204, 0.076, 0.024, 0.112]);
  assert.deepEqual(pts, [0, 0.024, 0.076, 0.112, 0.204]);
  assert.equal(atTime(pts, 0.199), 3);
  assert.equal(atTime(pts, 0.204), 4);
  assert.equal(atTime(pts, -0.1), 0);
  assert.equal(atTime(pts, 99), 4);
  assert.equal(clock(3599.9998), "01:00:00.000");
  assert.throws(() => indexTimes([0, 0.05, 0.05]));
  assert.throws(() => indexTimes([NaN]));
  assert.throws(() => indexTimes([]));
});
test("zero manual truth cannot silently turn a false positive into 0% error", () => {
  assert.equal(relative(4, 0), "参考为 0，误检 4 人");
  assert.equal(relative(0, 0), "均为 0");
  assert.equal(relative(18, 20), "10.0%");
  assert.equal(relative(1, null), null);
  assert.equal(relative(1, 1.2), null);
});
test("independent frame observations respect different head/foot anchors and custom thresholds", () => {
  const a = cfg().zones[1];
  const d = entry(2);
  assert.equal(observe(d, a).n, 2);
  assert.equal(observe(d, a, 0.25).n, 1);
  assert.equal(observe({ ...d, mode: "head" }, a).n, 0);
  assert.equal(observe(d, a).single, 1);
  assert.equal(d.threshold, 0.22);
});
test("ten-second comparison ignores a single spike and is withheld across a gap", () => {
  let series = Array.from({ length: 21 }, (_, i) => ({ t: i / 2, n: i === 0 ? 100 : i < 13 ? 10 : 14 }));
  assert.deepEqual(change(series, 10), { start: 10, end: 14, delta: 4 });
  assert.equal(
    change(
      series.filter((x) => x.t < 4 || x.t > 6),
      10,
    ),
    null,
  );
  assert.equal(change(series.slice(12), 10), null);
});
test("duty view keeps non-overlapping linked flow separate, no flow assumed from an unlinked line", () => {
  const config = cfg(),
    a = new Analyzer(config);
  for (let i = 0; i <= 20; i++) a.push(entry(i < 12 ? 1 : 4), i / 2);
  a.movements.push({ t: 8, line: "g", dir: 1 }, { t: 9, line: "other", dir: -1 });
  const r = duty(a, config, "X");
  assert.equal(r[0].id, "A");
  assert.equal(r[0].net, 1);
  assert.equal(r[1].net, null);
  assert.equal(r[0].delta.delta, 3);
  assert.equal(r[1].demo, true);
  assert.equal(r[0].demo, false);
});
test("event includes the first observed exceedance; drop and shot change clear the observation interval", () => {
  const config = cfg(),
    a = new Analyzer(config);
  for (let k = 0; k <= 6; k++) a.push(entry(2), k / 2);
  let e = a.events.find((x) => x.kind === "level" && x.zone === "A");
  assert.equal(e.started, 0);
  assert.equal(e.t, 2);
  a.push(entry(0), 3.5);
  a.push(entry(0), 4);
  assert.equal(a.zones.get("A").alert, 1);
  a.push(entry(4), 4.5, { cut: true });
  assert.equal(a.zones.get("A").alert, 0);
  assert.equal(duty(a, config, "A")[0].delta, null);
  a.push(entry(2), 8);
  assert.equal(a.discontinuities, 1);
  assert.equal(a.zones.get("A").samples.length, 1);
});
test("single photos never create crossing totals, forecasts or confirmed level events", () => {
  const config = cfg(),
    a = new Analyzer(config);
  a.push(entry(8), 0, { still: true });
  assert.equal(a.events.length, 0);
  assert.equal(a.latest.regions[1].pred, null);
  assert.equal(duty(a, config, "X")[0].status, "单帧参考");
});
test("image sequence with a declared 5s interval supports a trend without joining distant tracks", () => {
  const config = cfg(),
    a = new Analyzer(config);
  for (let i = 0; i <= 6; i++) a.push(entry(5), i * 5, { photoSeries: true });
  assert.equal(a.latest.regions[1].pred.points.length, 10);
  assert.equal(
    a.tracks.items.every((t) => t.hits === 1),
    true,
  );
  assert.equal(
    a.events.some((e) => e.kind === "level"),
    false,
  );
  assert.equal(duty(a, config, "A")[0].delta, null);
  a.push(entry(1), 60, { photoSeries: true });
  assert.equal(a.latest.regions[1].pred, null);
});
test("CSV labels stay in a single field and do not become formulas", () => {
  const data = csv([
    [" 测试,字段", "+1", '"A"', -2],
    ["=1+1", "plain"],
  ]);
  assert.match(data, /" 测试,字段","'\+1","""A""","-2"/);
  assert.match(data, /"'=1\+1"/);
});
