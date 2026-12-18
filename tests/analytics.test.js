const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Analyzer,
  solveQuad,
  zoneArea,
  validPolygon,
  forecast,
  colorLevel,
} = require("../web/analytics.js");

function session() {
  return new Analyzer({
    zones: [{ id: "floor", name: "Floor", poly: null, area: 100, cuts: [1, 3, 5] }],
    lines: [
      {
        id: "gate",
        name: "Gate",
        points: [
          [0.5, 1],
          [0.5, 0],
        ],
        flip: false,
        zone: null,
      },
    ],
    hold: 0.4,
    dwell: 10,
    confirm: 2,
    gap: 0.9,
    threshold: 0,
  });
}
function packet(xs) {
  const boxes = xs.map((x) => [x - 0.0325, 0.35, x + 0.0325, 0.55, 0.96]);
  return { boxes, single: boxes, threshold: 0.22, width: 1000, height: 1000, mode: "fast" };
}
function replay(samples) {
  const a = session();
  samples.forEach((xs, i) => a.push(packet(xs), i / 12));
  const { plus, minus } = a.lines.get("gate");
  return [plus, minus];
}
const flow = Array.from({ length: 41 }, (_, i) => 0.24 + (0.52 * i) / 40);
test("a passage and a return count once in each direction", () => {
  assert.deepEqual(replay(flow.map((x) => [x])), [1, 0]);
  assert.deepEqual(replay([...flow, ...flow.slice().reverse()].map((x) => [x])), [1, 1]);
});
test("a missed frame on the line does not lose the passage", () => {
  assert.deepEqual(replay(flow.map((x, i) => (i === 20 ? [] : [x]))), [1, 0]);
});
test("small oscillations while straddling the gate do not inflate counts", () => {
  const samples = Array.from({ length: 80 }, (_, i) => [i % 2 ? 0.51 : 0.49]);
  assert.deepEqual(replay(samples), [0, 0]);
});
test("a shot change discards earlier track associations and trend samples", () => {
  const a = session();
  flow.slice(0, 20).forEach((x, i) => a.push(packet([x]), i / 12));
  a.push(packet([0.55]), 2, { cut: true });
  a.push(packet([0.6]), 2.1);
  assert.equal(a.cuts, 1);
  assert.equal(a.lines.get("gate").plus, 0);
  assert.equal(a.zones.get("floor").samples.length, 1);
});
test("time reversal is ignored and a long gap breaks the previous track", () => {
  const a = session();
  const start = a.push(packet([0.4]), 1);
  assert.equal(a.push(packet([0.6]), 0.1), start);
  assert.equal(a.push(packet([0.6]), 5).jump, true);
  assert.equal(a.lines.get("gate").plus, 0);
});
test("four ground corners define a metric area only inside the calibration", () => {
  const poly = [
    [0.2, 0.3],
    [0.8, 0.3],
    [1, 1],
    [0, 1],
  ];
  const cal = solveQuad(poly, 12, 8);
  assert.ok(Math.abs(zoneArea(poly, cal) - 96) < 1e-6);
  assert.equal(
    zoneArea(
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
      cal,
    ),
    null,
  );
  assert.equal(
    validPolygon([
      [0, 0],
      [1, 1],
      [0, 1],
      [1, 0],
    ]),
    false,
  );
});
test("density thresholds are inclusive and alerts require persistence", () => {
  assert.deepEqual(
    [0, 1, 3, 5].map((n) => colorLevel(n, [1, 3, 5])),
    [0, 1, 2, 3],
  );
  const a = session();
  assert.equal(a.push(packet([0.2]), 0).issued.length, 0);
  assert.equal(a.push(packet([0.2]), 0.25).issued.length, 0);
  const events = a.push(packet([0.2]), 0.5).issued;
  assert.equal(events.filter((e) => e.kind === "level").length, 1);
});
test("short observations produce no forecast and constant counts stay level", () => {
  assert.equal(
    forecast(
      [
        { n: 1, t: 0 },
        { n: 2, t: 1 },
        { n: 3, t: 2 },
      ],
      [],
      false,
    ),
    null,
  );
  const samples = Array.from({ length: 61 }, (_, t) => ({ n: 10, t }));
  assert.deepEqual(
    forecast(samples, [], false).points.map((p) => p[0]),
    Array(10).fill(10),
  );
});
