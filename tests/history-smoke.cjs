// Use an isolated CHAOCHI_DB and an authorized MP4. Test numbers are synthetic.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const [movie, port = "18151", tag = "1", phase = "write"] = process.argv.slice(2);
const base = "http://127.0.0.1:" + Number(port);
const run = (async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await b.newPage({ viewport: { width: 1480, height: 1010 }, locale: "zh-CN" });
  const issues = [],
    c = (s) => p.locator(s).first().click(),
    w = (f) => p.waitForFunction(f, null, { timeout: 15000 }),
    snap = async (label) => {
      if (process.env.CHAOCHI_TEST_DIR)
        await p.screenshot({ path: path.join(process.env.CHAOCHI_TEST_DIR, label + "-" + tag + ".png") });
    };
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => issues.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(base + "/")) issues.push("non-local");
  });
  p.on("response", (r) => {
    if (!r.ok() && r.url().includes("/api/history/")) issues.push([r.url(), r.status()]);
  });
  const close = async () => {
    await c("#closeDlg");
    await w(() => !d.open);
  };
  const history = async () => {
    await c("#historyOpen");
    await w(() => $("historyDay") && !$("historyMsg").textContent);
  };
  const ref = 100 + Number(tag);
  try {
    await p.goto(base);
    await w(() => ready && !working && server.history && window.LocalHistory);
    if (phase === "write") {
      await p.locator("#files").setInputFiles(path.resolve(movie));
      await w(() => media.type === "video" && engine.latest && stillValid && !working);
      await c('[data-panel="alarm"]');
      await p.fill("#cut0", "3.5");
      await c('[data-action="applyAlarm"]');
      assert.equal(await p.evaluate(() => cfg.zones[0].cuts[0]), 3.5);
      await c("#play");
      await w(() => v.currentTime > 3.2);
      await c("#play");
      await w(() => !working && !playing);
      await c("#manual");
      await p.fill("#actual", String(ref));
      await c('[data-action="ok"]');
      await w(() => !d.open);
      await c("#markIssue");
      await c('[data-action="recordFlag"]');
      await w(() => !d.open);
      await c(".evt");
      await p.selectOption("#reviewChoice", { label: "复核中" });
      await c('[data-action="ok"]');
      await w(() => !d.open);
      await c("#review");
      await w(() => $("rvSave") && !$("rvSave").disabled);
      await p.fill("#rvActual", String(ref + 10));
      await p.selectOption("#rvReason", { label: "遮挡漏检" });
      await c("#rvSave");
      await w(() => FrameReview.records().length === 1);
      await close();
      await p.evaluate(() => LocalHistory.flush());
      assert.equal(await p.locator("#historyOpen").innerText(), "本机历史");
    }
    await history();
    const alias = "测试机位 " + tag;
    if (phase === "write") {
      await p.fill("#presetName", alias);
      await c("#presetSave");
      await p.waitForFunction((a) => $("presetList")?.selectedOptions[0]?.textContent === a, alias);
    } else {
      await p.selectOption("#presetList", { label: alias });
    }
    await snap("list");
    await c('[data-session="0"]');
    await w(() => $("backHistory"));
    const body = await p.locator(".archive").innerText();
    assert(body.includes("复核中"));
    assert(body.includes(String(ref)));
    assert(body.includes(String(ref + 10)));
    assert(body.includes("遮挡漏检"));
    assert(!body.includes(path.basename(movie)));
    await snap("detail");
    await c("#backHistory");
    await w(() => $("historyType"));
    await p.selectOption("#historyType", "camera");
    await w(() => document.body.innerText.includes("此范围暂无记录"));
    await c("#allHistory");
    await w(() => document.querySelector("[data-session]"));
    if (phase === "read") {
      await close();
      await p.locator("#files").setInputFiles(path.resolve(movie));
      await w(() => media.type === "video" && engine.latest && stillValid && !working);
      assert.equal(await p.evaluate(() => cfg.zones[0].cuts[0]), 4);
      await history();
      await p.selectOption("#presetList", { label: alias });
      await c("#presetApply");
      await c('[data-action="yes"]');
      await w(() => !d.open && cfg.zones[0].cuts[0] === 3.5);
      await p.evaluate(() => LocalHistory.flush());
      await history();
      assert((await p.locator(".arcSession").first().innerText()).includes(alias));
    }
    assert.deepEqual(issues, []);
    console.log("PASS", tag, phase, await p.locator(".arcSession").count());
  } catch (e) {
    console.log(
      issues,
      await p
        .locator("dialog")
        .innerText()
        .catch(() => ""),
    );
    await snap("failure");
    throw e;
  } finally {
    await b.close();
  }
})();
run.catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
