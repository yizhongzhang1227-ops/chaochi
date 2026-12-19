/* No media, file names, notes, feature vectors, or track IDs leave this page for history. */
(() => {
  "use strict";
  const trigger = $("historyOpen");
  let session = null,
    activeProfile = "",
    activeGeometry = "",
    writes = Promise.resolve(),
    busy = 0,
    failures = [],
    overflow = false;
  const call = async (action, body) => {
    const r = await fetch("/api/history/" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Tide-Local": "1" },
      body: JSON.stringify(body),
      keepalive: action === "append" && JSON.stringify(body).length < 14000,
    });
    const result = await r.json();
    if (!r.ok) throw Error(result.error || "历史库不可用");
    return result;
  };
  const status = () => {
    const bad = failures.length || overflow;
    trigger.classList.toggle("storageError", !!bad);
    trigger.textContent = bad ? "保存异常" : "本机历史";
    trigger.title = bad
      ? "有数据尚未写入 SQLite，点击查看"
      : busy
        ? "正在保存本机统计"
        : "SQLite · 查看历史和机位配置";
  };
  function submit(payload) {
    busy++;
    status();
    writes = writes.then(async () => {
      try {
        if (failures.length) throw Error("前序记录待重试");
        await call("append", payload);
      } catch (e) {
        if (failures.length < 100) failures.push(payload);
        else overflow = true;
        if (failures.length === 1) notice("历史写入失败，实时检测继续。请打开「保存异常」重试。");
      } finally {
        busy--;
        status();
      }
    });
  }
  const settings = () => ({
    zones: cfg.zones.map((z) => ({ area: z.area, poly: z.poly, cuts: [...z.cuts], example: !!z.example })),
    lines: cfg.lines.map((l) => ({ points: l.points, flip: !!l.flip, zone: idx(cfg.zones, l.zone) })),
    cal: cfg.cal ? { pts: cfg.cal.pts, w: cfg.cal.w, h: cfg.cal.h } : null,
    hold: cfg.hold,
    dwell: cfg.dwell,
    confirm: cfg.confirm,
  });
  function idx(items, id) {
    const i = items.findIndex((x) => x.id === id);
    return i < 0 ? null : i;
  }
  const cleanEvent = (e) => ({
    id: e.i,
    at: e.t,
    kind: e.kind,
    zone: idx(cfg.zones, e.zone),
    line: idx(cfg.lines, e.line),
    dir: e.dir ?? 0,
    level: e.level ?? null,
    n: e.count ?? null,
    actual: e.actual ?? null,
    review: e.review,
    topic: e.topic ?? "",
  });
  function capture({ force = false, event = null, check = null } = {}) {
    const r = engine.latest;
    if (!r || (!kindName[media.type] && session?.owner !== engine) || media.type === "empty") return;
    if (media.type === "demo" && engine.nframes === 1 && !force) return;
    if (session?.owner !== engine) {
      const snap = structuredClone(settings());
      if (activeGeometry !== JSON.stringify(snap)) activeProfile = "";
      session = {
        owner: engine,
        id: crypto.randomUUID(),
        rev: 0,
        second: -1,
        last: 0,
        settings: snap,
        kind: media.type,
        mode: r.mode,
        profile: activeProfile,
      };
    }
    const s = session;
    if (!force && s.second === Math.floor(r.at) && s.last === engine.eventN) return;
    const events = engine.events.filter((e) => e.i > s.last || event === e).map(cleanEvent);
    s.last = engine.eventN;
    s.second = Math.floor(r.at);
    const checks = check
      ? [
          {
            frame: check.frame,
            at: check.pts,
            zone: idx(cfg.zones, check.local.zone) ?? 0,
            mode: Object.keys(modes).find((k) => modes[k] === check.method) || r.mode,
            n: check.count,
            actual: check.actual,
            reference: check.calibration?.active ? check.calibration.count : null,
            reason: check.reason,
          },
        ]
      : [];
    const line = engine.lines.get(cfg.lines[0].id);
    submit({
      id: s.id,
      rev: ++s.rev,
      kind: s.kind,
      mode: s.mode,
      profile: s.profile,
      settings: s.settings,
      at: r.at,
      counts: r.regions.map((q) => ({ n: q.n, d: +q.d.toFixed(4), level: q.level, held: !!q.withheld })),
      in: line.plus,
      out: line.minus,
      events,
      checks,
    });
  }
  function record(arg) {
    try {
      capture(arg);
    } catch (_) {
      overflow = true;
      status();
    }
  }
  window.LocalHistory = {
    record,
    source() {
      session = null;
      activeGeometry = "";
      activeProfile = "";
    },
    review(event) {
      record({ force: true, event });
    },
    check(check) {
      record({ force: true, check });
    },
    flush() {
      return writes;
    },
  };
  const fmtDate = (ms) => new Date(ms).toLocaleString("zh-CN", { hour12: false });
  const describeZone = (n) => (n === null ? "—" : n === 0 ? "全画面" : "区域 " + n);
  const types = {
    flow: "进出",
    level: "分级变化",
    stay: "停留",
    review: "人工核数",
    quality: "采样间隔",
    flag: "人工标记",
    cut: "镜头变化",
  };
  const table = (headers, rows) =>
    `<div class="historyScroll"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${esc(String(v ?? "—"))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const listState = { day: "", kind: "", offset: 0 };
  const localDay = () => {
    const x = new Date();
    return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  let generation = 0;
  const on = (id, fn) => {
    if ($(id)) $(id).onclick = () => Promise.resolve().then(fn).catch(fail);
  };
  function fail(e) {
    if ($("historyMsg")) $("historyMsg").textContent = e.message;
    else toast(e.message);
  }
  function page(html) {
    modal("本机历史", `<section class="archive">${html}<p role="alert" id="historyMsg"></p></section>`, true);
  }
  const profilePanel = (profiles) => `<div class="arcProfiles">
  <div class="arcBar"><b>机位配置</b>
  <input id="presetName" aria-label="新机位名称" placeholder="如 东门一号 · 勿填个人信息" maxlength="24">
  <button class="mini" id="presetSave" ${!stillValid || drawMode ? "disabled" : ""}>保存当前配置</button>
  ${
    profiles.length
      ? `<select id="presetList" aria-label="已存机位">${profiles.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join("")}</select>
  <button class="mini primary" id="presetApply" ${!stillValid || drawMode ? "disabled" : ""}>套用机位</button><button class="mini" id="presetRemove">移除机位</button>`
      : ""
  }
  </div><small>保存机位别名、区域、面积标定、计数线、阈值和确认时间。自动使用区域与线的序号，不保存自定义文字。切换素材后请手动套用。</small>
  </div>`;
  function profileButtons(profiles) {
    const chosen = () => profiles[Number($("presetList").value)];
    on("presetSave", async () => {
      const name = $("presetName").value.trim();
      if (!/^[\p{L}\p{N} _·（）()\-]{1,24}$/u.test(name))
        throw Error("请输入 1 至 24 个字的机位别名，请勿填写个人信息。");
      const params = settings();
      $("presetSave").disabled = true;
      try {
        await call("profile", { name, settings: params });
        toast("已保存机位 " + name);
        await list();
      } finally {
        if ($("presetSave")) $("presetSave").disabled = !stillValid;
      }
    });
    on("presetRemove", () => {
      const { name } = chosen();
      yesNo(
        "移除机位配置？",
        "将删除机位「" + name + "」的预设，不影响原有统计。",
        "移除预设",
        async () => {
          try {
            await call("remove-profile", { name });
            await list();
          } catch (e) {
            fail(e);
          }
        },
        () => list().catch(fail),
      );
    });
    on("presetApply", () => {
      const { name, settings: s } = chosen(),
        key = videoKey;
      const cal = s.cal ? solveQuad(s.cal.pts, s.cal.w, s.cal.h) : null;
      if ((s.cal && !cal) || s.zones.some((z) => z.poly && !validPolygon(z.poly)))
        throw Error("机位形状无效，请重新标定。");
      yesNo(
        "核对镜头后套用机位",
        `请确认当前镜头与「${name}」的角度、裁切和地面尺度一致。将恢复 ${s.zones.length} 个区域、${s.lines.length} 条线，全图分档起点为 ${s.zones[0].cuts.join(" / ")} 人每百平方米。从当前时刻重新统计，旧段保留在历史中。`,
        "确认并重算",
        () => {
          if (!stillValid || key !== videoKey || drawMode) return toast("素材已改变，请重新核对");
          const zones = s.zones.map((z, i) => ({
            ...zone(i ? "区域 " + i : "全画面"),
            ...z,
            color: zoneColors[i],
          }));
          const lines = s.lines.map((l, i) => ({
            ...gate("入口 " + (i + 1), l.points),
            flip: l.flip,
            zone: l.zone === null ? null : zones[l.zone].id,
          }));
          changeConfig(() => {
            cfg = { ...cfg, zones, lines, cal, hold: s.hold, dwell: s.dwell, confirm: s.confirm };
            zId = zones[0].id;
            lId = lines[0].id;
            activeProfile = name;
            activeGeometry = JSON.stringify(settings());
          });
          record({ force: true });
          toast("已套用 " + name + "，请复核画面与区域边界");
        },
        () => list().catch(fail),
      );
    });
  }
  async function list() {
    const turn = ++generation;
    page("<p>正在读取本机记录…</p>");
    await writes;
    const data = await call("list", listState);
    if (turn !== generation || !d.open || !$("historyMsg")) return;
    const rows = data.rows;
    page(`<div class="arcBar"><b>SQLite · 仅本机</b>
 <label>日期 <input type="date" id="historyDay" value="${listState.day}"></label>
 <button class="mini" id="todayHistory">今天</button>
 <select id="historyType" aria-label="素材类型"><option value="">全部类型</option>${Object.entries(kindName)
   .filter(([k]) => k !== "empty")
   .map(([k, v]) => `<option value="${k}" ${k === listState.kind ? "selected" : ""}>${esc(v)}</option>`)
   .join("")}</select>
 <button class="mini" id="allHistory">全部日期和类型</button><button id="refreshHistory" class="mini">刷新</button></div>
 <p>按本机分析日期查找。每秒保留各区一条统计，另存事件、复核状态和人工核数。切换素材、跳转或重算会分段。未播放的默认样例不会自动建档。</p>
 ${failures.length || overflow ? `<div class="arcWarn">${failures.length} 批记录写入失败。${overflow ? "部分统计未保存，请及时导出值班报告。" : ""}<button class="mini" id="retryHistory">重试写入</button></div>` : ""}
 ${profilePanel(data.profiles)}
 <div class="arcList">${rows.map((r, i) => `<button data-session="${i}" class="arcSession"><span><strong>${esc(r.profile || kindName[r.kind])}</strong> · ${esc(modes[r.mode] || r.mode)}<small>${fmtDate(r.created)} · 至素材 ${short(r.duration)}</small></span><span>全图峰值 <b>${r.peak ?? "待核"}</b></span><span>首条线　进 ${r.incoming}　出 ${r.outgoing}</span><span>事件 ${r.events} · 研究帧 ${r.checks}</span><span>详情 ›</span></button>`).join("") || "<p>此范围暂无记录。请导入文件或播放样例后刷新。</p>"}</div>
 <div class="arcBar"><button id="olderBack" class="mini" ${!listState.offset ? "disabled" : ""}>上一页</button><span>第 ${listState.offset / 20 + 1} 页</span><button id="olderMore" class="mini" ${!data.more ? "disabled" : ""}>下一页</button></div>
 <small>仅在当前系统账户的本机数据库保存，直至手动移除。不存视频、截图、素材名、轨迹、个人标识、问答或自由备注。历史不能还原原片。</small>`);
    const change = () => {
      listState.offset = 0;
      list().catch(fail);
    };
    $("historyDay").onchange = (e) => {
      listState.day = e.target.value;
      change();
    };
    $("historyType").onchange = (e) => {
      listState.kind = e.target.value;
      change();
    };
    on("todayHistory", () => {
      listState.day = localDay();
      change();
    });
    on("allHistory", () => {
      listState.day = listState.kind = "";
      change();
    });
    on("olderBack", () => {
      listState.offset -= 20;
      return list();
    });
    on("olderMore", () => {
      listState.offset += 20;
      return list();
    });
    on("refreshHistory", list);
    on("retryHistory", () => {
      const batch = failures.splice(0);
      for (const p of batch) submit(p);
      return list();
    });
    profileButtons(data.profiles);
    for (const el of d.querySelectorAll("[data-session]"))
      el.onclick = () => detail(rows[+el.dataset.session].id).catch(fail);
  }
  async function detail(id, offset = 0) {
    const turn = ++generation;
    const data = await call("detail", { id, offset });
    if (turn !== generation || !d.open || !$("historyMsg")) return;
    const r = data.run,
      more = [data.events, data.samples, data.checks].some((a) => a.length > 100);
    const active = session?.id === r.id;
    const first100 = (arr) => arr.slice(0, 100);
    page(`<div class="arcBar"><button class="mini" id="backHistory">‹ 返回列表</button><b>${esc(r.profile || kindName[r.kind])}</b><span>${fmtDate(r.created)} · ${esc(modes[r.mode] || r.mode)}</span><span>${active ? "当前片段" : "历史片段"}</span></div>
 <div class="arcStats"><span>全图峰值 <b>${r.peak ?? "待核"}</b> 人</span><span>首条线累计进 <b>${r.incoming}</b> 出 <b>${r.outgoing}</b></span><span>区域 ${r.settings.zones.length} · 计数线 ${r.settings.lines.length}</span></div>
 <small>按素材时刻倒序显示，各表每页最多 100 条。待核人数是候选值，不参与峰值统计。复算帧与实时核数单独记录。</small>
 <h3>事件与人工复核</h3>${table(
   ["时刻", "类型", "位置", "等级 / 方向", "估计", "人工", "状态"],
   first100(data.events).map((e) => [
     short(e.at),
     e.topic || types[e.kind],
     e.line == null ? describeZone(e.zone) : "线 " + (e.line + 1),
     e.direction ? (e.direction > 0 ? "进" : "出") : levelNames[e.level],
     e.people,
     e.actual,
     e.review,
   ]),
 )}
 <h3>研究帧核数</h3>${table(
   ["帧号", "时刻", "区域", "方法", "估计", "人工", "校准参考", "结论"],
   first100(data.checks).map((c) => [
     c.frame,
     short(c.at),
     describeZone(c.zone),
     modes[c.mode] || c.mode,
     c.people,
     c.actual,
     c.reference,
     c.reason,
   ]),
 )}
 <h3>区域统计</h3>${table(
   ["时刻", "区域", "人数", "人 / 100 m²", "即时等级"],
   first100(data.samples).map((q) => [
     short(q.at),
     describeZone(q.zone),
     q.people,
     q.held ? "—" : q.density,
     q.held ? "待核" : levelNames[q.level],
   ]),
 )}
 <div class="arcBar"><button id="prevDetail" class="mini" ${offset ? "" : "disabled"}>上一页</button>第 ${offset / 100 + 1} 页<button id="nextDetail" class="mini" ${more ? "" : "disabled"}>下一页</button>${active ? '<button id="reloadDetail" class="mini">刷新</button>' : '<button id="forgetRun" class="mini">移除本段历史</button>'}</div>`);
    on("backHistory", list);
    on("reloadDetail", () => detail(id, offset));
    on("prevDetail", () => detail(id, offset - 100));
    on("nextDetail", () => detail(id, offset + 100));
    on("forgetRun", () =>
      yesNo(
        "移除这段历史？",
        "本段的统计、预警和人工核数将永久删除。原始视频和机位配置不受影响。",
        "永久删除",
        async () => {
          try {
            const result = await call("forget", { id, revision: r.revision });
            if (!result.deleted) toast("记录已更新，请重新检查");
            listState.offset = 0;
            await list();
          } catch (e) {
            fail(e);
          }
        },
        () => detail(id, offset).catch(fail),
      ),
    );
  }
  trigger.onclick = () => {
    if (!isLive()) pause();
    if (engine.latest && (media.type !== "demo" || engine.nframes > 1 || session?.owner === engine))
      record({ force: true });
    listState.offset = 0;
    list().catch(fail);
  };
})();
