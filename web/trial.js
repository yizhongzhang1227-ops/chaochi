/* Independent public stills. References stay in the browser. No live time series. */
(() => {
  "use strict";
  const frame = () => new Promise((fn) => requestAnimationFrame(fn));
  const act = () => d.open && !!$("trialPane");
  function trial(files) {
    if (files.length !== 3 || !files.every((f) => /\.(jpg|jpeg|png|webp|bmp)$/i.test(f.name)))
      return notice("请一次选择 3 张 JPG、PNG、WebP 或 BMP 图片。");
    if (isLive()) return toast("请先停止相机或目录接收，再开始独立自测。");
    pause();
    const chosen = server.enhanced?.still
      ? "still"
      : server.enhanced?.motion
        ? "motion"
        : server.crowd
          ? "crowd"
          : "far";
    const rows = [],
      cancel = new AbortController();
    modal(
      "三图独立自测",
      `<section id="trialPane">
     <p>每张图独立识别，统一使用「${esc(modes[chosen])}」。先填写参考人数，再揭晓估计。参考值留在浏览器中，不参与识别或校准。</p>
     <div class="trialShots">${files
       .map(
         (f, j) => `<article>
      <div class="trialPic"><canvas id="testImage${j}"></canvas></div>
      <div class="row between"><b>图片 ${j + 1}</b><small id="timeTest${j}">待测</small></div>
      <p class="trialName" title="${esc(f.name)}">${esc(f.name)}</p>
      <label>独立参考人数<input type="number" min="0" max="1000000" step="1" id="truth${j}" placeholder="填入标注人数" disabled></label>
      <div class="testReveal" id="answer${j}">估计值已隐藏</div>
     </article>`,
       )
       .join("")}</div>
     <div id="trialState" role="status">正在读取第 1 张图片</div>
     <div class="row actions"><button class="mini" id="downloadTest" hidden>导出匿名结果 CSV</button><button id="revealTest" class="primary mini" disabled>核对两项目标</button></div>
     <p class="dim">从读取已选文件到页面完成首轮绘制。包含解码、缩放、推理与结果准备，不含选文件、预热与人工核数。单图 ≤ 1 秒且误差 ≤ 10% 才计作同时达标。零人图只判断是否误报。被暂缓的候选不算通过。关闭后本次自测清空，原视频分析保留。</p>
   </section>`,
      true,
    );
    const viewer = $("trialPane");
    // A queued close event from the file picker can arrive after this dialog reopens.
    function finishTrial() {
      if (d.open && $("trialPane") === viewer) return;
      d.removeEventListener("close", finishTrial);
      cancel.abort();
    }
    d.addEventListener("close", finishTrial);
    const alive = () => act() && viewer === $("trialPane") && !cancel.signal.aborted;
    const read = async (j) => {
      const t = performance.now();
      const sent = localJPEG(files[j]) ? beginStill(files[j], chosen, cancel) : null;
      let canvas = await decodeStill(files[j]);
      if (!alive()) return;
      const view = $("testImage" + j);
      view.width = canvas.width;
      view.height = canvas.height;
      view.getContext("2d").drawImage(canvas, 0, 0);
      let data;
      if (sent) {
        const response = await sent.promise;
        if (response.error) throw response.error;
        data = response.data;
      }
      if (!data) {
        const blob = await jpegFrom(canvas, 2560);
        if (!alive()) return;
        const r = await fetch("/api/detect?mode=" + chosen, {
          method: "POST",
          headers: { "X-Tide-Local": "1" },
          body: blob,
          signal: cancel.signal,
        });
        data = await r.json();
        if (!r.ok) throw Error(data.error || "未完成检测");
      }
      if (!alive()) return;
      const ref = ReviewCore.observe(data, { poly: null });
      rows[j] = { n: ref.n, ms: 0, engine: data.ms, withheld: !!data.estimate?.withheld };
      $("answer" + j).textContent = "已识别 · 待核对";
      await frame();
      await frame();
      if (!alive()) return;
      rows[j].ms = +(performance.now() - t).toFixed(2);
      $("timeTest" + j).textContent = rows[j].ms.toFixed(1) + " ms";
      $("truth" + j).disabled = false;
    };
    const run = async () => {
      let failure = 0;
      for (let j = 0; j < 3; j++) {
        if (!alive()) return;
        $("trialState").textContent = "正在独立识别第 " + (j + 1) + " 张图…";
        try {
          await read(j);
        } catch (e) {
          if (!alive()) return;
          failure++;
          $("answer" + j).textContent = "未完成 · " + e.message;
          $("timeTest" + j).textContent = "失败";
        }
      }
      if (!alive()) return;
      $("trialState").textContent = failure
        ? "有 " + failure + " 张未完成，请检查文件后重新自测。本轮不计达标率。"
        : "检测完成。填写三张图的参考人数后核对。";
      $("revealTest").disabled = failure !== 0;
    };
    $("revealTest").onclick = () => {
      if (!alive() || rows.length !== 3) return;
      const values = rows.map((q, j) => $("truth" + j).valueAsNumber);
      if (!values.every((v) => Number.isInteger(v) && v >= 0 && v <= 1e6)) {
        $("trialState").textContent = "请为每张图填入 0 至 100 万之间的整数。";
        return;
      }
      let ok = 0;
      const exportRows = [
        [
          "图片序号",
          "检测模式",
          "模型人数",
          "参考人数",
          "绝对误差",
          "相对误差",
          "处理毫秒",
          "推理服务毫秒",
          "同时达标",
        ],
      ];
      rows.forEach((q, j) => {
        const actual = values[j],
          diff = Math.abs(q.n - actual);
        const good = !q.withheld && (actual === 0 ? diff === 0 : diff * 10 <= actual) && q.ms <= 1000;
        ok += +good;
        const rel = ReviewCore.relative(q.n, actual);
        $("truth" + j).disabled = true;
        $("answer" + j).textContent =
          "估计 " +
          q.n +
          " 人 · " +
          (actual === 0 ? rel : "误差 " + rel) +
          " · " +
          (good ? "达标" : "待改进") +
          (q.withheld ? " · 候选待核" : "");
        $("answer" + j).classList.add(good ? "trialYes" : "trialNo");
        exportRows.push([
          j + 1,
          modes[chosen],
          q.n,
          actual,
          diff,
          actual === 0 ? "不适用" : rel,
          q.ms,
          q.engine,
          good ? "是" : "否",
        ]);
      });
      $("trialState").textContent = ok + " / 3 张同时达到 1 秒与误差目标。仅代表本次所选图片。";
      $("revealTest").disabled = true;
      $("downloadTest").hidden = false;
      $("downloadTest").onclick = () =>
        download("潮尺-三图自测.csv", ReviewCore.csv(exportRows), "text/csv;charset=utf-8");
    };
    run().catch(() => {
      if (alive()) $("trialState").textContent = "本次自测未能完成，请重新导入。";
    });
  }
  window.StillTrial = trial;
})();
