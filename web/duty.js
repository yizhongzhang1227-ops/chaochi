(function () {
  "use strict";
  const openSteps = new Set(["待复核", "复核中", "需跟进"]);
  function panel() {
    const settings = $("settings");
    if (settingsTab === "alarm" && !$("zoneTimers")) {
      const section = el("div", "timerBoard");
      section.id = "zoneTimers";
      settings.append(section);
    }
    refresh(engine.zones.get(zId)?.snapshot, engine.latest);
  }
  function refresh(reg, r) {
    $("markIssue").disabled = !reg || !stillValid || !!drawMode;
    const plate = $("alarmState"),
      bar = $("timerStrip");
    if (reg?.withheld) {
      plate.textContent = "候选待核";
      plate.title = "本帧证据有分歧，不计入持续时间";
      bar.hidden = false;
      bar.textContent = "本帧不升降档 · 请核对原图";
      const slot = $("zoneTimers");
      if (slot) slot.innerHTML = "<small>本帧需人工核数，已中断持续计时。</small>";
      return;
    }
    const demo =
      reg &&
      ((!reg.calibrated && selected().example) || selected().cuts.every((c, i) => c === [4, 7, 10][i]));
    if (!reg || !r || r.still) {
      bar.hidden = true;
      bar.innerHTML = "";
    } else {
      bar.hidden = false;
      const tag = reg.alert > 0 ? "已确认" + levelNames[reg.alert] : reg.level === 0 ? "蓝档观察" : "确认中";
      plate.textContent = (demo ? "示例 · " : "") + tag;
      plate.title = plate.textContent;
      const up = reg.level > reg.alert;
      bar.textContent = reg.pendingLevel
        ? (up ? levelNames[reg.pendingLevel][0] + "档持续" : "回落确认") +
          " " +
          reg.pending.toFixed(1) +
          " / " +
          reg.pendingDelay +
          " 秒"
        : reg.alert
          ? "已达到持续门槛 · 待人工核实"
          : "持续门槛未触发";
    }
    const box = $("zoneTimers");
    if (!box) return;
    if (!reg || !r || r.still) {
      box.innerHTML = "<small>单张照片仅显示即时分档。连续画面可查看每档计时。</small>";
      return;
    }
    box.innerHTML =
      "<h3>各档持续时间</h3>" +
      reg.clocks
        .map((x) => {
          const down = x.down != null;
          const total = down ? Math.max(1.5, 1.5 * cfg.hold) : cfg.hold;
          const duration = down ? x.down : x.up;
          const pct = duration == null ? 0 : total === 0 ? 100 : Math.min(100, (100 * duration) / total);
          return `<div class="tRow" style="--ink:${levelColors[x.level]}"><b>${levelNames[x.level][0]}</b><div><i style="width:${pct.toFixed(1)}%"></i></div><small>${down ? "回落 " : x.active ? "已达 " : x.up == null ? "未达到" : "确认中 "}${duration == null ? "" : num(duration, 1) + " 秒"}</small></div>`;
        })
        .join("");
  }
  function sampling() {
    if (!engine.latest || engine.latest.still || engine.nframes < 2) return null;
    const length = engine.last - engine.first;
    const gaps = stats.map((x, i) => (i ? x.at - stats[i - 1].at : 0));
    const effective = length > 0 ? (engine.nframes - 1) / length : 0;
    const reviews = engine.events.filter((q) => q.kind === "quality").length;
    return {
      duration: num(length, 3),
      effective: num(effective, 1),
      maxGap: num(Math.max(0, ...gaps), 3),
      reviews,
      note:
        "每素材秒检测约 " +
        num(effective, 1) +
        " 次，最近 " +
        stats.length +
        " 次记录中最大间隔 " +
        num(Math.max(0, ...gaps), 3) +
        " 秒。现存采样复核提示 " +
        reviews +
        " 条。时间间隔只说明可能漏过画面。",
    };
  }
  function flag() {
    if (!engine.latest || drawMode || !stillValid) return;
    if (!isLive()) pause();
    const current = engine,
      at = current.last,
      zone = selected(),
      r = current.zones.get(zone.id).snapshot;
    const choices = ["通行空间", "密度变化", "画面遮挡", "进出计数", "现场反馈", "其他客流情况"];
    modal(
      "标记这个时刻",
      `<div class="flagFrame"><b>${esc(zone.name)}</b><time>${ReviewCore.clock(at)}</time><small>取自打开窗口时的画面</small></div><p class="explain">记录区域、时刻和待核事项。不会保存照片或添加个人标签。</p>
  <label class="formrow">待核事项<select id="issueType">${choices.map((v) => "<option>" + v + "</option>").join("")}</select></label>
  <div class="row actions">${button("取消", "cancelFlag") + button("加入待核", "recordFlag", "primary")}</div>`,
    );
    bind(d, {
      cancelFlag: () => d.close(),
      recordFlag: () => {
        if (engine !== current) {
          d.close();
          return toast("已切换分析片段，请重新标记。");
        }
        const topic = choices[$("issueType").selectedIndex] || choices[0];
        if (
          !engine.events.some(
            (e) => e.kind === "flag" && e.t === at && e.zone === zone.id && e.topic === topic,
          )
        ) {
          engine.event({
            kind: "flag",
            t: at,
            zone: zone.id,
            label: zone.name,
            topic,
            info: "人工标记 · " + topic,
            review: "待复核",
          });
        }
        d.close();
        window.LocalHistory?.record({force:true});
        $("filter").value = "open";
        eventSignature = "";
        renderEvents();
        window.WatchChat?.close();
        toast("已加入事件复核 · 不影响原计数");
      },
    });
  }
  $("markIssue").onclick = flag;
  $("todo").onclick = () => {
    $("filter").value = $("filter").value === "open" ? "all" : "open";
    renderEvents();
  };
  window.DutyOps = { panel, refresh, sampling };
})();
