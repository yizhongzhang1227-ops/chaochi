"use strict";
const one = (id) => document.getElementById(id),
  put = (id, x) => (one(id).textContent = x);
const thresholdRows = [
  [5, 282, 28],
  [6, 245, 21],
  [7, 217, 20],
  [8, 198, 16],
  [9, 187, 14],
  [10, 176, 13],
  [11, 156, 12],
  [12, 142, 11],
  [13, 130, 10],
  [14, 124, 10],
  [15, 114, 10],
  [16, 110, 9],
  [17, 101, 9],
  [18, 93, 8],
  [19, 90, 7],
  [20, 86, 7],
  [21, 81, 6],
  [22, 73, 5],
  [23, 70, 5],
  [24, 68, 5],
  [25, 67, 5],
  [26, 63, 5],
  [27, 59, 4],
  [28, 54, 4],
  [29, 50, 3],
  [30, 47, 3],
  [31, 43, 3],
  [32, 42, 3],
  [33, 40, 2],
  [34, 37, 2],
  [35, 35, 2],
  [36, 34, 2],
  [37, 31, 2],
  [38, 29, 2],
  [39, 28, 2],
  [40, 27, 2],
  [41, 26, 1],
  [42, 24, 1],
  [43, 20, 1],
  [44, 19, 1],
  [45, 17, 1],
  [46, 17, 1],
  [47, 17, 1],
  [48, 15, 1],
  [49, 14, 1],
  [50, 13, 1],
  [51, 13, 1],
  [52, 12, 1],
  [53, 11, 1],
  [54, 10, 1],
  [55, 9, 1],
  [56, 7, 1],
  [57, 6, 1],
  [58, 6, 1],
  [59, 6, 1],
  [60, 6, 1],
  [61, 6, 1],
  [62, 6, 1],
  [63, 6, 1],
  [64, 5, 1],
  [65, 4, 1],
  [66, 4, 1],
  [67, 3, 1],
  [68, 2, 1],
  [69, 2, 1],
  [70, 1, 0],
  [71, 1, 0],
  [72, 1, 0],
  [73, 1, 0],
  [74, 1, 0],
  [75, 1, 0],
  [76, 1, 0],
  [77, 1, 0],
  [78, 1, 0],
  [79, 1, 0],
  [80, 1, 0],
  [81, 1, 0],
  [82, 1, 0],
  [83, 0, 0],
  [84, 0, 0],
  [85, 0, 0],
  [86, 0, 0],
  [87, 0, 0],
  [88, 0, 0],
  [89, 0, 0],
  [90, 0, 0],
];
function drawPlace(id, n, corner) {
  const colors = corner ? ["#f7ad6f", "#e4905a", "#ffc98c"] : ["#abe1d9", "#5fbeab", "#81d4bc"];
  let dots = "";
  for (let i = 0; i < n; i++) {
    const j = corner ? (i * 17) % 30 : (i * 19) % 70;
    const x = corner ? 137 + (j % 10) * 14 : 18 + (j % 14) * 27.9,
      y = corner ? 45 + Math.floor(j / 10) * 13 : 16 + Math.floor(j / 14) * 21;
    const dx = Math.sin(i * 7) * (corner ? 0.5 : 3.7),
      dy = Math.cos(i * 3) * (corner ? 0.45 : 2.3);
    dots += `<circle cx="${x + dx}" cy="${y + dy}" r="5.75" fill="${colors[i % 3]}"/>`;
  }
  one(id).innerHTML =
    (corner
      ? '<rect width="400" height="116" rx="8" fill="#203f50"/><path d="M0 38H400M0 78H400" stroke="#698b98" stroke-dasharray="7 7"/><rect x="130" y="37" width="140" height="42" rx="3" fill="#0e2330" stroke="#ffc793" stroke-width="1.5"/><path d="M42 58h58l-8 -8m8 8l-8 8 M300 58h58l-8 -8m8 8l-8 8" fill="none" stroke="#7a9aa7" stroke-width="2"/>'
      : '<rect x="1" y="1" width="398" height="114" rx="10" stroke="#76949c" stroke-dasharray="7 7" fill="none"/>') +
    dots;
}
function scene() {
  const n = +one("move").value;
  drawPlace("field1", 70 - n, false);
  drawPlace("field2", 10 + n, true);
  put("wideN", 70 - n + " 人");
  put("narrowN", 10 + n + " 人");
  put("moveOut", n + " 人");
  put("wideInfo", "每百平方米 " + (70 - n) / 4 + " 人");
  put("narrowInfo", "每百平方米 " + (10 + n) * 2 + " 人");
  put(
    "caseResult",
    "总人数仍为 80，转角" +
      (n
        ? "从 10 人增至 " + (10 + n) + " 人。先看转角的通行空间。"
        : "还是 10 人。分开观察，才能看出人往哪里走。"),
  );
}
function trial() {
  const v = +one("score").value,
    [, m, b] = thresholdRows[v - 5];
  put("multi", m);
  put("single", b);
  put("scoreOut", (v / 100).toFixed(2));
  one("barMulti").style.width = (m / 282) * 100 + "%";
  one("barSingle").style.width = (b / 282) * 100 + "%";
  put(
    "thresholdAnswer",
    v === 22
      ? "把门槛从 0.22 调到 0.54，保留的框从 73 个减少到 10 个。"
      : "只改门槛，七视图结果从 73 个变为 " + m + " 个。变化的框应该逐个核实。",
  );
}
function level() {
  const a = +one("area").value,
    d = 2000 / a,
    l = [4, 7, 10].filter((k) => d >= k).length;
  put("areaN", a + " m²");
  put("areaOut", a + " m²");
  put("densityN", Number(d.toFixed(2)));
  document.querySelectorAll(".levels span").forEach((e, i) => e.classList.toggle("on", i === l));
  put(
    "stateAnswer",
    a === 200
      ? "同样 20 人，200 m² 为红档，400 m² 为黄档。面积填错一倍，提示就会不同。"
      : "当前试算为" + ["蓝", "黄", "橙", "红"][l] + "档。请先确认可用面积，示例门槛不能直接用于现场。",
  );
}
function calibrate(){
 const v=+one("adapt").value;
 put("adaptOut",v+" 人");
 put("adaptAnswer",v<40||v>160?"这一帧人数与前三次估计的中位数 80 相差太大，暂停校准。请在新的人流规模下补做核数。":"三个比值的中位数为 1.25。下一帧估到 "+v+" 人，校准参考为 "+Math.round(v*1.25)+" 人。");
}
const tasks = { move: scene, score: trial, area: level,adapt:calibrate };
for (const [id, fn] of Object.entries(tasks)) {
  one(id).oninput = fn;
  fn();
}
document.querySelectorAll("[data-reset]").forEach(
  (btn) =>
    (btn.onclick = () => {
      const k = btn.dataset.reset;
      one(k).value = one(k).defaultValue;
      tasks[k]();
    }),
);
one("print").onclick = () => window.print();
let saved = {};
addEventListener("beforeprint", () => {
  for (let [id, fn] of Object.entries(tasks)) {
    saved[id] = one(id).value;
    one(id).value = one(id).defaultValue;
    fn();
  }
});
addEventListener("afterprint", () => {
  for (let [id, fn] of Object.entries(tasks)) {
    one(id).value = saved[id];
    fn();
  }
});
const nav = Array.from(document.querySelectorAll(".links a"));
function select() {
  let match =
    nav
      .filter((a) => document.querySelector(a.hash).getBoundingClientRect().top < window.innerHeight * 0.34)
      .at(-1) || nav[0];
  nav.forEach((a) => a.classList.toggle("on", a === match));
}
window.addEventListener("scroll", select, { passive: true });
select();

for (const a of document.querySelectorAll("[data-study]")) {
  const origin =
    location.hostname === "127.0.0.1" || location.hostname === "localhost"
      ? location.origin
      : "http://127.0.0.1:18130";
  a.href = origin + "/" + a.dataset.study;
}
