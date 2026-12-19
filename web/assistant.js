(function () {
  "use strict";
  const Q = WatchQuestions,
    panel = $("askPanel");
  document.querySelector(".workspace").appendChild(panel);
  panel.className = "card askWindow";
  const examples = [
    "现在有多少人？",
    "为什么是这个等级？",
    "近 10 秒进出了多少人？",
    "过去 10 秒有何变化？",
    "有没有漏计风险？",
    "还有哪些待核？",
    "生成交接摘要",
    "未来十分钟趋势",
  ];
  panel.innerHTML = `<div class="askHeading"><div><h2>值班问答</h2><span class="askWhen" id="askWhen"></span></div><button type="button" class="bare" id="clearQA" title="清空本次问答">清空</button><button type="button" id="closeQA" aria-label="关闭问答" title="返回设置和事件">×</button></div>
<div class="askEngine"><span class="dot"></span><select id="askMode" aria-label="问答方式"><option value="saig">SAIG · DeepSeek 1214</option><option value="local">仅本机 · 规则查询</option></select><button id="askPrivacy" class="link" title="查看发送内容与隐私边界">数据说明</button></div>
<div id="qaPrivacy" hidden>模型只用于理解提问和解释规则。发送前替换自定义区域名、线名和当前素材名。只传处理后的问题及上一主题代码，不传对话全文、图像、人数或备注。请勿在问题里写入真实姓名、地点、号码或其他敏感内容。切到“仅本机”可断网使用。</div>
<div id="qaHistory" role="log" aria-label="本次问答" aria-live="polite"></div>
<div class="qaBottom"><div id="qaQuick">${examples.map((x, j) => `<button type="button" data-example="${j}">${x}</button>`).join("")}</div>
<form id="qaForm"><textarea id="qaInput" maxlength="180" rows="2" aria-label="输入值班问题" placeholder="例如：上一次预警是什么时候？"></textarea>
<div class="qaNote"><span id="qaPolicy"></span><button id="sendQA" type="submit" class="primary">发送给 1214</button></div></form></div>`;
  let pending = null,
    previous = "unknown",
    lastView = null,
    choice = false,
    epoch = 0;
  const $chat = $("qaHistory"),
    input = $("qaInput");
  function status() {
    const ai = $("askMode").value === "saig";
    const blocked = !!pending;
    $("sendQA").textContent = blocked ? "取消本次提问" : ai ? "发送给 1214" : "本机查询";
    $("sendQA").classList.toggle("cancelled", blocked);
    $("askMode").disabled = blocked;
    $("qaPolicy").textContent = ai ? "仅发送问题和上个话题，勿填敏感信息" : "仅查本机数据，不访问网络";
    panel.classList.toggle("localMode", !ai);
  }
  function tick() {
    if (!panel.hidden)
      $("askWhen").textContent = engine.latest
        ? selected().name +
          " · " +
          Q.time(engine.last) +
          (playing ? " · 播放中" : isLive() ? " · 接收中" : " · 当前片段")
        : "尚未选择素材";
  }
  function show() {
    if (drawMode) return toast("请先完成区域或画线操作。");
    if (!choice) $("askMode").value = server?.qa?.configured ? "saig" : "local";
    $("askMode").querySelector('[value="saig"]').disabled = !server?.qa?.configured;
    $("askMode").querySelector('[value="saig"]').textContent = server?.qa?.configured
      ? "SAIG · DeepSeek 1214"
      : "SAIG · 未配置";
    panel.hidden = false;
    $("desk").classList.add("asking");
    $("ask").setAttribute("aria-expanded", "true");
    tick();
    status();
    if (matchMedia("(max-width:960px)").matches) panel.scrollIntoView({ block: "start", behavior: "smooth" });
    else {
      input.focus({ preventScroll: true });
      if (panel.getBoundingClientRect().bottom > innerHeight)
        panel.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }
  function close() {
    panel.hidden = true;
    $("desk").classList.remove("asking");
    $("ask").setAttribute("aria-expanded", "false");
  }
  function welcome() {
    const node = el("div", "qaEmpty");
    node.innerHTML =
      '<div class="qaGlyph"><svg viewBox="0 0 24 24"><path d="M21 11a9 8 0 0 1-9 8H8l-5 3 1-6a8 8 0 0 1-1-5 9 8 0 1 1 18 0ZM8 11h.1m3.9 0h.1m3.9 0h.1" stroke-linecap="round" stroke-width="2"/></svg></div><b>边看画面，边问现场数据</b><p>每次提问固定当时的统计。可以继续追问，也可以从回答回看原帧。</p><small>仅查询客流，不识别个人。换素材或重算后清空本次问答。</small>';
    $chat.append(node);
  }
  function cancel() {
    if (pending) {
      pending.abort();
      pending = null;
    }
    status();
  }
  function reset() {
    epoch++;
    cancel();
    previous = "unknown";
    lastView = null;
    input.value = "";
    $chat.replaceChildren();
    $("qaPrivacy").hidden = true;
    welcome();
    tick();
  }
  function text(parent, tag, value, cls) {
    const x = el(tag, cls);
    x.textContent = value;
    parent.append(x);
    return x;
  }
  function followTail() {
    requestAnimationFrame(() => {
      $chat.scrollTop = $chat.scrollHeight;
    });
  }
  function appendQuestion(q, t) {
    $chat.querySelector(".qaEmpty")?.remove();
    const group = el("article", "qaPair");
    text(group, "div", q, "qaQuestion");
    const a = el("div", "qaAnswer");
    group.append(a);
    $chat.append(group);
    while ($chat.children.length > 20) $chat.firstElementChild.remove();
    text(a, "small", t, "qaRef");
    followTail();
    return a;
  }
  function explain(a, label, content, ai = "", actions = [], snap = null) {
    const ref = a.firstChild;
    a.replaceChildren(ref);
    text(a, "b", label, "qaLabel");
    for (const line of content) text(a, "p", line);
    if (ai) text(a, "p", ai, "qaGuide");
    if (actions.length) {
      const row = el("div", "qaLinks");
      for (const item of actions) {
        let b = text(row, "button", item.label, "mini");
        b.onclick = () => go(item, snap);
      }
      a.append(row);
    }
    followTail();
  }
  function go(item, snap) {
    if (!snap || snap.token !== reqToken) return toast("分析段已变化，请重新提问。");
    if (item.type === "frame" && snap.seekable) {
      if (cfg.zones.some((z) => z.id === snap.zone.id)) {
        zId = snap.zone.id;
        showSettings();
        updateUI();
      }
      FrameReview.open(item.at);
      return;
    }
    if (item.type === "event") {
      if (!engine.events.find((e) => e.i === item.i)) return toast("这条记录已不在当前的事件列表中。");
      reviewEvent(item.i);
      return;
    }
    if (item.type === "todo") {
      close();
      $("filter").value = "open";
      renderEvents();
      document.querySelector(".events").scrollIntoView({ block: "nearest" });
      return;
    }
    if (item.type === "report") return report();
    if (item.type === "basis") {
      if (cfg.zones.some((z) => z.id === snap.zone.id)) zId = snap.zone.id;
      showSettings();
      updateUI();
      return $("explain").click();
    }
    if (item.type === "watch") {
      close();
      return $("watch").click();
    }
    if (["zones", "alarm"].includes(item.type)) {
      close();
      tab(item.type === "zones" ? "zone" : "alarm");
      return;
    }
  }
  function snapshot(q) {
    const result = engine.latest;
    if (!result) return { available: false };
    const flow = cfg.lines.find((x) => q.includes(x.name)) || selectedLine();
    const zn = cfg.zones.find((x) => q.includes(x.name)) || selected();
    const zones = ReviewCore.duty(engine, cfg, zn.id).map((x) => {
      const member = cfg.zones.find((z) => z.id === x.id),
        st = engine.zones.get(x.id),
        r = st.snapshot;
      return {
        ...x,
        n: r.n,
        weak: r.weak,
        basis: r.basis ? { ...r.basis } : null,
        area: r.area,
        d: r.d,
        areaLabel: r.calibrated ? "标定面积" : member.example ? "示例面积" : "手填面积",
        level: r.level,
        cuts: [...member.cuts],
        alert: r.alert,
        pendingLevel: r.pendingLevel,
        pending: r.pending,
        pendingDelay: r.pendingDelay,
        peak: r.peak,
        peakAt: r.peakAt,
        pred: r.pred?.points || null,
        history: st.graph.slice(),
      };
    });
    const events = engine.events.map(({ t, kind, review, i, zone, label, info, started, dir, level }) => ({
      t,
      kind,
      review,
      i,
      zone,
      label,
      info,
      started,
      dir,
      level,
    }));
    const s = {
      available: true,
      token: reqToken,
      at: engine.last,
      first: engine.first,
      frames: engine.nframes,
      still: result.still,
      cuts: engine.cuts,
      since: engine.sinceSegment ?? engine.first,
      seekable: !!(isVid() || isSeq() || media.type === "photo"),
      zones,
      zone: zones.find((x) => x.id === zn.id),
      line: flow ? { name: flow.name, ...engine.lines.get(flow.id) } : null,
      events,
      truncated: engine.eventN > engine.events.length,
      sampling: DutyOps.sampling(),
      manual: events.find((e) => e.kind === "review"),
      reviews: FrameReview.records(),
      scan: FrameReview.summary(),
    };
    return s;
  }
  async function ask(q) {
    if (pending) {
      cancel();
      return;
    }
    q = q.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!q) return input.focus();
    input.value = "";
    const classify = Q.privacy(q);
    if (classify) {
      const item = appendQuestion("已拦截本次提问", "仅本机处理");
      explain(item, "未发送到模型", [
        classify === "restricted"
          ? "本工具只统计客流，无法核实人员身份或背景。需要复查时，可标记具体区域和时刻。"
          : "请删去姓名、联系方式、文件名、网址或其他敏感内容后再提问。",
      ]);
      return;
    }
    const snap = snapshot(q),
      out = appendQuestion(
        q,
        snap.available ? "素材 " + Q.time(snap.at) + " · " + snap.zone.name : "未取得画面",
      );
    if (!snap.available) {
      explain(out, "本机提示", ["请先导入获准素材并等待第一帧检测完成。"]);
      return;
    }
    const online = $("askMode").value === "saig" && server?.qa?.configured;
    const sent = Q.mask(q, cfg.zones, cfg.lines, media.title);
    const token = epoch,
      ctl = new AbortController();
    pending = ctl;
    status();
    let reply = null,
      err = "",
      timer;
    try {
      if (online) {
        text(out, "div", "正在请 DeepSeek 1214 理解问题…", "qaThinking");
        let timedOut = false;
        timer = setTimeout(() => {
          timedOut = true;
          ctl.abort();
        }, 23000);
        try {
          const a = await fetch("/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Tide-Ask": "explicit", "X-Tide-Local": "1" },
            body: JSON.stringify({ question: sent, previous }),
            signal: ctl.signal,
          });
          if (!a.ok) throw Error("gateway");
          const response = await a.json();
          if (response.mode === "saig") reply = response;
          else if (
            response.mode === "restricted" ||
            response.mode === "private" ||
            response.mode === "invalid"
          ) {
            if (token === epoch)
              explain(out, "仅本机处理", [
                "此问题不在可发送的客流查询范围内。请改用简短、不涉及个人的信息查询。",
              ]);
            return;
          } else
            err = response.mode === "busy" ? "通道忙" : response.mode === "offline" ? "未配置" : "请求未完成";
        } catch (e) {
          if (!timedOut && ctl.signal.aborted) {
            if (epoch === token) explain(out, "已取消", ["已停止等待本次回复。"]);
            return;
          }
          err = timedOut ? "请求超时" : "连接中断";
        }
      }
      if (epoch !== token || snap.token !== reqToken) return;
      const plan = Q.choose(q, previous, reply);
      const answer = Q.respond(q, snap, plan);
      if (lastView && lastView.id === snap.zone.id && /上次提问|上个回答|刚才问|上次问|上一问/.test(q)) {
        const difference = snap.zone.n - lastView.count;
        answer.chunks.unshift(
          "上一次提问时为 " +
            lastView.count +
            " 人（" +
            Q.time(lastView.at) +
            "），当前 " +
            snap.zone.n +
            " 人，变化 " +
            ReviewCore.sign(difference) +
            " 人。",
        );
      }
      previous = plan.topics[0] || "unknown";
      lastView = { id: snap.zone.id, count: snap.zone.n, at: snap.at };
      const label = reply ? "DeepSeek 1214 · 本机数据" : err ? "本机查询 · " + err : "仅本机 · 规则查询";
      explain(out, label, answer.chunks, reply?.guide || "", answer.actions, snap);
    } finally {
      clearTimeout(timer);
      if (pending === ctl) pending = null;
      status();
    }
  }
  $("ask").onclick = () => (panel.hidden ? show() : close());
  $("closeQA").onclick = close;
  $("clearQA").onclick = reset;
  $("askMode").onchange = () => {
    choice = true;
    status();
  };
  $("askPrivacy").onclick = () => {
    $("qaPrivacy").hidden = !$("qaPrivacy").hidden;
  };
  $("qaQuick").onclick = (e) => {
    const b = e.target.closest("[data-example]");
    if (!b) return;
    input.value = examples[+b.dataset.example];
    input.focus();
  };
  $("qaForm").onsubmit = (e) => {
    e.preventDefault();
    ask(input.value);
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && !e.shiftKey && e.keyCode !== 229) {
      e.preventDefault();
      if (!pending) ask(input.value);
    }
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", (e) => {
    if (
      d.open ||
      e.isComposing ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)
    )
      return;
    if (e.key === "/" && !drawMode) {
      e.preventDefault();
      show();
      input.focus();
    }
    if (e.key === "Escape" && !panel.hidden) close();
  });
  window.WatchChat = { reset, close, show, tick };
  reset();
})();
