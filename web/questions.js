/* Read-only answers. All measurements and frame references come from a local snapshot.
   The text model can select topics, not set a fact, name a person or initiate an action. */
(function (scope) {
  "use strict";
  const topics = [
    "overview",
    "count",
    "density",
    "level",
    "events",
    "peak",
    "flow",
    "change",
    "compare",
    "forecast",
    "quality",
    "todo",
    "brief",
    "review",
    "setup",
    "history",
    "scan",
    "unknown",
  ];
  const prohibited =
    /人脸|身份|面部|脸部|人像|外貌|相貌|长什么样|个人特征|比对名单|逃犯|坏人|惯犯|个人资料|住址|长相|是谁|认人|在逃|通缉|罪犯|案底|逃犯|涉案|前科|嫌疑|犯罪|可疑人员|重点人员|危险人物|犯罪记录|黑名单|查人|查档|锁定.{0,5}人|跟踪.{0,6}人|追踪.{0,6}人|姓名|地址|手机号码|车牌|性别|年龄|种族|民族|抓捕|拘留|盘查|警务库|户籍|嫌犯|身份比对|个人轨迹|找人|刑事记录|违法记录|identify|identity|facial|face\s*recog|criminal|suspect|fugitive|wanted|watchlist|biometric|arrest|convict/i;
  const privateData =
    /@|\b(?:sk-|ak-|bearer\s)|证件|密钥|密码|微信|邮箱|电话|姓名|我叫|https?:|[\\/]{2}|(?:[0-9][\s._-]*){7,}|\b[a-z0-9_-]{32,}\b|\/users\/|\/home\/|[.](?:jpe?g|png|mov|mp4|webp|webm)\b/i;
  const names = ["蓝", "黄", "橙", "红"];
  const elapsed = (n, d = 1) => (Number.isFinite(n) ? Number(n.toFixed(d)) : "—");
  const sign = (n) => (n > 0 ? "+" + n : String(n));
  const pad = (n) => String(n).padStart(2, "0");
  function time(raw) {
    const x = Math.round(raw * 1000),
      s = Math.floor(x / 1000);
    return (
      (s >= 3600 ? pad(Math.floor(s / 3600)) + ":" : "") +
      pad(Math.floor(s / 60) % 60) +
      ":" +
      pad(s % 60) +
      "." +
      String(x % 1000).padStart(3, "0")
    );
  }
  function privacy(txt) {
    const q = txt.normalize("NFKC");
    if (prohibited.test(q) || prohibited.test(q.replace(/[\s\p{P}\p{S}]/gu, ""))) return "restricted";
    if (privateData.test(q)) return "private";
    return "";
  }
  function mask(text, zones, lines, source = "") {
    let q = text.normalize("NFKC").trim().replace(/\s+/g, " ");
    const parts = [
      ...zones.map((z, i) => [z.name, "区域" + (i + 1)]),
      ...lines.map((z, i) => [z.name, "计数线" + (i + 1)]),
    ];
    if (source) parts.push([source, "素材"]);
    parts.sort((a, b) => b[0].length - a[0].length);
    for (const [key, val] of parts) if (key) q = q.replaceAll(key.normalize("NFKC"), val);
    return q;
  }
  function seconds(q) {
    const m = q.match(/(?:过去|近|最近|前|刚才|这)\s*(\d{1,4}|一|两|三|五|十|半)\s*(秒|分钟|分)/);
    if (!m) return 0;
    const n = Number(m[1]) || { 一: 1, 两: 2, 三: 3, 五: 5, 十: 10, 半: 0.5 }[m[1]];
    return Math.round((m[2] === "秒" ? 1 : 60) * n);
  }
  function exactAt(q) {
    const colon = q.match(/(?:^|[^\d])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?/);
    if (colon && Number(colon[2]) < 60 && Number(colon[3]) < 60)
      return +(colon[1] || 0) * 3600 + +colon[2] * 60 + +colon[3] + Number("." + (colon[4] || 0));
    const mt = q.match(/第\s*(\d{1,4}(?:\.\d+)?)\s*(秒|分)/);
    return mt ? Number(mt[1]) * (mt[2] === "秒" ? 1 : 60) : null;
  }
  function local(q, previous = "unknown") {
    const id = [];
    const add = (k) => {
      if (!id.includes(k)) id.push(k);
    };
    if (exactAt(q) != null && !/预测|未来|后|之后/.test(q)) add("history");
    if (/交接|交班|摘要|汇报|简报|小结|总结|概括/.test(q)) add("brief");
    if (/怎么设置|怎么调|在哪里设置|怎么用|如何画|怎样画|怎么画|如何标|怎么标|帮助|操作步骤|如何导出/.test(q))
      add("setup");
    if (/待核|待复核|未核|没复核|没处理|需跟进|待办|未完成|标记了/.test(q)) add("todo");
    if (/复算|扫描结果|补帧/.test(q)) add("scan");
    if (/峰值|最高点|最多时|最高多少|最高峰|什么时候最多|什么时候人最多|高峰|最大人数/.test(q)) add("peak");
    if (/未来|预测|预估|接下来|之后|走向|十分钟后|分钟以后|将来|还会增加/.test(q)) add("forecast");
    if (
      !/上次提问|上次问|上个回答|上一问/.test(q) &&
      /对比|相比|比较|哪(?:个区|个地方|个点|里|块|片|一区|一处|处|边|个路口|个入口|段路|个位置)|各区|所有区|最挤|最密|排第一|谁最多|分区域/.test(
        q,
      )
    )
      add("compare");
    if (
      /预警|超限|警报|报警|等级|级别|哪一档|哪个档|档位|阈值|变色|颜色|橙色|橙档|红档|红色|黄色|黄档|蓝档|变红|变橙|持续多久|为什么亮|开始提示|警戒|警示/.test(
        q,
      )
    )
      add("level");
    if (/出入|进出|进入|离开|来了几|走了几|流入|流出|入场|出场|入口|出口|过线|通行人次|进了|出了/.test(q))
      add("flow");
    if (
      /误差|漏检|漏人|误检|漏计|清晰|丢帧|帧率|采样|卡顿|可信|可靠|准确|准不准|延迟|遮挡|算错|跟得上|精度|重复计/.test(
        q,
      )
    )
      add("quality");
    if (/事件|记录了什么|发生了什么|最近一次|上一次提示|最近的提示/.test(q)) add("events");
    if (/人工|手动|核数|复核结果/.test(q)) add("review");
    if (
      !id.includes("forecast") &&
      !id.includes("history") &&
      (/增加|增减|下降|减少|变化|多了|少了|增长|上涨|涨了|变多|趋势|变少|拥挤了/.test(q) ||
        (seconds(q) && !id.length))
    )
      add("change");
    if (!id.length && /密度|热力|热图|面积|每百平|平米/.test(q)) add("density");
    if (
      !id.length &&
      /那|之前|刚才|这个|继续|为什么|还有呢|再讲|原因|详细|上面|怎么会|然后/.test(q) &&
      topics.includes(previous) &&
      previous !== "unknown"
    )
      add(previous);
    if (!id.length && /多少人|几人|人数|有多少|客流量|人多|人少/.test(q)) add("count");
    if (
      !id.length &&
      /你好|情况|现状|当前|态势|概览|注意|怎么样|在吗|忙吗|哪里需要|大厅|有风险|危险吗/.test(q)
    )
      add("overview");
    if (!id.length) id.push("unknown");
    return { topics: id.slice(0, 3), seconds: seconds(q) };
  }
  function choose(q, prev, server) {
    let fromLocal = local(q, prev),
      extra = server?.topics?.filter((k) => topics.includes(k) && k !== "unknown") || [];
    let ids = fromLocal.topics.filter((x) => x !== "unknown");
    if (extra.length) {
      if (!ids.length || (ids.length === 1 && ids[0] === "overview")) ids = extra;
      else if (!["history", "brief", "setup"].includes(ids[0])) {
        if (ids.includes("level") && !/哪个区|比较|哪处|哪里|哪个地方|不同区域/.test(q))
          extra = extra.filter((k) => !["compare", "count", "density", "overview"].includes(k));
        if (ids.includes("forecast")) extra = extra.filter((k) => k !== "change");
        ids = [...new Set([...ids, ...extra])].slice(0, 3);
      }
    }
    return { topics: ids.length ? ids : ["unknown"], seconds: fromLocal.seconds || server?.seconds || 0 };
  }
  function median(values) {
    let v = [...values].sort((a, b) => a - b);
    return (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2;
  }
  function changed(z, now, span, since) {
    if (span === 10 && z.delta) return z.delta;
    const pts = z.history.filter(
      (x) => x.t >= since - 0.0001 && x.t >= now - span - 0.7 && x.t <= now + 0.01,
    );
    if (pts.length < 3 || pts[0].t > now - span + Math.min(0.7, 0.12 * span) || now - pts.at(-1).t > 1.2)
      return null;
    if (pts.some((x, i) => i && x.t - pts[i - 1].t > 1.5)) return null;
    const edge = Math.min(3, span / 3);
    let a = pts.filter((x) => x.t <= now - span + edge).map((x) => x.n),
      b = pts.filter((x) => x.t >= now - edge).map((x) => x.n);
    if (!a.length || !b.length) return null;
    const start = median(a),
      end = median(b);
    return { start, end, delta: end - start };
  }
  function respond(q, s, plan) {
    const chunks = [],
      actions = [];
    const add = (x) => {
      if (x && !chunks.includes(x)) chunks.push(x);
    };
    function action(type, label, data = {}) {
      if (!actions.some((a) => a.type === type)) actions.push({ type, label, ...data });
    }
    if (!s.available)
      return { chunks: ["还没有可用的检测结果。请先导入获准的图片、连续照片或视频。"], actions: [] };
    const z = s.zone,
      g = s.line,
      windowSec = plan.seconds || 10,
      ts = s.at;
    if (/是否安全|安全吗|会不会出事|危险吗|怎么处置|怎么疏散|是否危险/.test(q)) {
      add("仅凭客流画面无法判断现场是否安全。请核实机位、实际可用面积与现场反馈。");
    }
    const lev = (k) => names[k] + "档";
    if (z.basis?.withheld && plan.topics.some((t) => ["count", "density", "level"].includes(t))) {
      return {
        chunks: [
          "本帧各项证据不足或相互矛盾。区内候选估计为 " +
            z.n +
            " 人，请查看原图并人工核数。该帧不参与持续等级确认。",
        ],
        actions: [],
      };
    }
    const example = z.demo ? "目前使用示例面积或示例阈值，分档仅供演示。" : "分档只作复核提示。";
    const atFrame = (t, label) => {
      if (s.seekable) action("frame", label, { at: t });
    };
    const motionOnly = () => {
      if (s.still) {
        add("单张图片没有时间过程，无法判断实际进出、持续状态或未来趋势。");
        return true;
      }
      return false;
    };
    function count() {
      add(
        z.basis
          ? `${z.name}当前估计 ${z.n} 人。区内有 ${z.basis.body} 个人体框${z.basis.head != null ? "、" + z.basis.head + " 个头部候选" : ""}，这些数字不能相加。${z.basis.review ? "建议返回本帧核数。" : ""}`
          : `${z.name}当前检测到 ${z.n} 人。${z.weak ? "其中 " + z.weak + " 个候选分数较低，建议放大核对。" : ""}`,
      );
      atFrame(ts, "核对当前帧");
    }
    function explain() {
      const temp = `${z.name}${z.basis ? "估计有" : "检测到"} ${z.n} 人，按${z.areaLabel} ${elapsed(z.area, 2)} m² 计算，每百平方米 ${elapsed(z.d, 2)} 人，即时为${lev(z.level)}。`;
      add(temp);
      add("黄、橙、红起点分别为 " + z.cuts.join("、") + " 人/百平方米。");
      if (s.still) {
        add("单图只显示即时等级，没有持续预警。");
      } else {
        const e = s.events.find((x) => x.kind === "level" && x.zone === z.id && x.t >= s.since);
        const c =
          z.alert > 0
            ? "已确认" + lev(z.alert) + (e ? "，确认时刻 " + time(e.t) : "") + "。"
            : "当前没有持续超限确认。";
        add(
          c +
            (z.pendingLevel
              ? (z.level > z.alert ? lev(z.pendingLevel) + "已持续 " : "回落已持续 ") +
                elapsed(z.pending) +
                " 秒，需 " +
                z.pendingDelay +
                " 秒。"
              : ""),
        );
        if (e && e.started != null) {
          add("最近一次变化从 " + time(e.started) + " 开始计时。");
          atFrame(e.started, "回看开始时刻");
        }
      }
      add(example);
      action("alarm", "查看各档计时");
    }
    function recent() {
      if (motionOnly()) return;
      const chosen = s.events.find(
        (e) =>
          ["level", "cut", "quality", "flag", "flow"].includes(e.kind) &&
          (!plan.seconds || e.t >= ts - plan.seconds),
      );
      if (!chosen) return add("当前可查记录里没有匹配的事件。");
      add(
        "最近一条相关记录在 " +
          time(chosen.t) +
          "，" +
          chosen.label +
          "，" +
          chosen.info +
          "，状态为" +
          chosen.review +
          "。",
      );
      action("event", "查看该事件", { i: chosen.i });
    }
    function flow() {
      if (motionOnly()) return;
      if (!g || s.frames < 2) return add("只有一帧有效数据，暂不能统计通行人次。");
      let plus = g.plus,
        minus = g.minus,
        label = "本段累计";
      if (plan.seconds) {
        if (ts - s.since < windowSec - 0.001)
          return add("连续历史不足 " + windowSec + " 秒，无法给出这个区间的进出。");
        if (s.truncated && s.events.at(-1)?.t > ts - windowSec)
          return add("事件只保留最近 500 条，无法完整覆盖所问时段。");
        const ev = s.events.filter(
          (e) => e.kind === "flow" && e.label === g.name && e.t > ts - windowSec && e.t <= ts,
        );
        plus = ev.filter((e) => e.dir === 1).length;
        minus = ev.filter((e) => e.dir === -1).length;
        label = "近 " + windowSec + " 秒";
      }
      add(
        g.name +
          "，" +
          label +
          "进入 " +
          plus +
          " 人次、离开 " +
          minus +
          " 人次，净过线 " +
          sign(plus - minus) +
          " 人次。",
      );
      add(
        "过线按通行次数统计，折返可以各记一次。" +
          (s.cuts && !plan.seconds ? "本段含切镜，不能视为同一入口的可靠合计。" : ""),
      );
      const eg = s.events.find(
        (e) => e.kind === "flow" && e.label === g.name && (!plan.seconds || e.t > ts - windowSec),
      );
      if (eg) action("event", "复核最近过线", { i: eg.i });
    }
    function trend() {
      if (motionOnly()) return;
      const delta = changed(z, ts, windowSec, s.since);
      if (!delta)
        return add("连续样本不足以核实过去 " + windowSec + " 秒的变化。切镜、跳转或长间隔后要重新积累。");
      add(
        z.name +
          "近 " +
          windowSec +
          " 秒首尾人数中位数为 " +
          delta.start +
          " 和 " +
          delta.end +
          " 人，变化 " +
          sign(delta.delta) +
          " 人。",
      );
    }
    function peak() {
      if (z.peakAt == null && !z.timeline?.length) {
        add("尚无可计入峰值的有效记录。");
        return;
      }
      if (s.still) return add("仅有一张图，不能推断峰值时段。");
      let t = z.peakAt,
        n = z.peak;
      if (plan.seconds) {
        const rows = z.history.filter((y) => y.t > ts - windowSec && y.t >= s.since);
        if (ts - s.since < windowSec || !rows.length || rows[0].t > ts - windowSec + 1.5)
          return add("现有历史没有覆盖所问时段。");
        let p = rows.reduce((a, b) => (a.n >= b.n ? a : b));
        t = p.t;
        n = p.n;
      }
      add(
        z.name +
          (plan.seconds ? "近 " + windowSec + " 秒的采样峰值" : "本分析段峰值") +
          "为 " +
          n +
          " 人，首次出现在 " +
          time(t) +
          "。" +
          (s.cuts && !plan.seconds ? "本段含切镜，请先核实机位。" : ""),
      );
      atFrame(t, "回看峰值");
    }
    function todo() {
      const all = s.events.filter((e) => ["待复核", "复核中", "需跟进"].includes(e.review));
      add(
        "当前保存的事件中，" +
          all.length +
          " 条未完成复核，其中人工标记 " +
          all.filter((x) => x.kind === "flag").length +
          " 条，采样间隔提示 " +
          all.filter((x) => x.kind === "quality").length +
          " 条。" +
          (s.truncated ? "仅统计最近 500 条。" : ""),
      );
      if (all.length) {
        const e = all[0];
        add("最近一条在 " + time(e.t) + "，" + e.label + " · " + e.info + "。");
        action("todo", "打开待核列表");
      }
    }
    function quality() {
      add(
        "模型结果需要独立清点才能判断误差。" +
          (z.weak ? "当前有 " + z.weak + " 个低分候选，低分不等于误检。" : ""),
      );
      if (s.sampling) add(s.sampling.note);
      if (s.sampling && s.sampling.effective < 5) add("采样较疏，可能漏过快速通过。可慢放或按完整原帧复算。");
      const e = s.events.find((e) => e.kind === "quality");
      if (e) action("event", "核对间隔", { i: e.i });
      else atFrame(ts, "放大核对");
    }
    for (const topic of plan.topics) {
      switch (topic) {
        case "count":
          count();
          break;
        case "density":
          add(
            `${z.name}为 ${z.n} 人，${z.areaLabel} ${elapsed(z.area, 2)} m²，每百平方米约 ${elapsed(z.d, 2)} 人。热图表示相对集中程度。`,
          );
          add(example);
          break;
        case "level":
          explain();
          break;
        case "events":
          recent();
          break;
        case "flow":
          flow();
          break;
        case "peak":
          peak();
          break;
        case "history": {
          if (motionOnly()) break;
          const t = exactAt(q);
          if (t == null || t < s.first || t > ts + 0.001) {
            add("请指定本段已分析的素材时刻，例如“第 5 秒多少人”。");
            break;
          }
          const nearest = z.history.reduce(
            (a, b) => (!a || Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a),
            null,
          );
          if (!nearest || Math.abs(nearest.t - t) > 1.1) {
            add("该时刻没有足够接近的有效记录。");
            break;
          }
          add(
            "最接近的按秒记录在 " +
              time(nearest.t) +
              "，" +
              z.name +
              "为 " +
              nearest.n +
              " 人，即时" +
              lev(nearest.level) +
              "。这是采样记录。",
          );
          atFrame(t, "逐帧核实");
          break;
        }
        case "compare": {
          const zones = s.zones.filter((z) => z.local);
          if (zones.length < 2) {
            add("至少需要两个已划定的局部区域才能比较。目前有 " + zones.length + " 个。全画面与局部不相加。");
            count();
            action("zones", "打开区域设置");
            break;
          }
          let key = /涨|增加|增量|下降|变化|累积/.test(q)
            ? "delta"
            : /密|挤|拥堵|风险|热/.test(q)
              ? "d"
              : "n";
          let ordered = zones
            .map((a) => ({ ...a, v: key === "delta" ? changed(a, ts, windowSec, s.since)?.delta : a[key] }))
            .filter((a) => Number.isFinite(a.v))
            .sort((a, b) => b.v - a.v);
          if (ordered.length < zones.length) {
            add("部分区域缺少所问时段的连续历史，暂不能完整排序。");
            break;
          }
          if (key === "d" && zones.some((a) => !a.measured)) {
            add("有区域仍是示例面积，不能据此判断哪处更挤。");
            key = "n";
            ordered = zones.map((a) => ({ ...a, v: a.n })).sort((a, b) => b.v - a.v);
          }
          add(
            (key === "d" ? "每百平方米人数" : key === "delta" ? "近 " + windowSec + " 秒增量" : "当前人数") +
              "从高到低为 " +
              ordered.map((x) => x.name + " " + (key === "delta" ? sign(x.v) : elapsed(x.v, 2))).join("、") +
              "。各区域可能重叠，不求和。",
          );
          action("zones", "核查区域");
          break;
        }
        case "change":
          trend();
          break;
        case "forecast": {
          if (motionOnly()) break;
          const horizon = q.match(/(?:未来|预测|接下来|以后|后)?\s*(\d+)\s*分钟/);
          if (horizon && +horizon[1] > 10) {
            add("目前只给未来十分钟的参考，不能推算更远时段。");
            break;
          }
          if (!z.pred) {
            add("有效历史不足，暂不给出未来人数。至少需要 30 秒连续观察，且覆盖 6 个有效的五秒段。");
            break;
          }
          const match = q.match(/([1-9]|10)\s*分钟/),
            minute = match ? +match[1] : 10;
          const [n, lo, hi] = z.pred[minute - 1];
          add(
            z.name +
              "按最近变化外推，" +
              minute +
              " 分钟后约 " +
              n +
              " 人，参考范围 " +
              lo +
              " 至 " +
              hi +
              " 人。该范围不是统计置信区间，不能当作现场结论。",
          );
          action("basis", "查看预测依据");
          break;
        }
        case "quality":
          quality();
          break;
        case "todo":
          todo();
          break;
        case "scan":
          add(s.scan?.note || "还没有区间复算结果。打开逐帧研究，可选择完整、均匀或过线运动优先。");
          atFrame(ts, "进入复算");
          break;
        case "review": {
          const a = s.manual;
          if (a) {
            add(a.label + "在 " + time(a.t) + " 的人工核数记录为 " + a.info + "，模型原值已保留。");
            action("event", "查看人工记录", { i: a.i });
          } else if (s.reviews.length)
            add("研究窗口已单独保存 " + s.reviews.length + " 条核数记录，可在逐帧研究的记录页查看。");
          else {
            add("还没有人工核数记录。先独立点数，再对比模型并填写原因。");
            atFrame(ts, "进入逐帧核数");
          }
          break;
        }
        case "brief":
        case "overview":
          add(
            z.name +
              "当前 " +
              z.n +
              " 人，即时" +
              lev(z.level) +
              (s.still
                ? "，仅单图参考。"
                : z.alert
                  ? "，持续确认到" + lev(z.alert) + "。"
                  : "，未确认持续超限。"),
          );
          if (!s.still && s.frames > 1) {
            trend();
            flow();
          }
          if (topic === "brief") todo();
          add(example);
          action("watch", "查看依据");
          break;
        case "setup":
          if (/阈值|报警|预警|颜色/.test(q)) {
            add("在“预警”设置黄、橙、红三个起点，必须依次升高。改变设置会重算当前段，先导出记录。");
            action("alarm", "查看预警");
          } else if (/扫描|逐帧|漏计|补帧/.test(q)) {
            add(
              "进入逐帧研究，选择逐帧扫描，指定计数线和起止帧。运动优先适合快速复查，重要结论请用完整逐帧核实。",
            );
            atFrame(ts, "打开逐帧研究");
          } else if (/导出|报告/.test(q)) {
            add("值班报告可导出 HTML、CSV 和 JSON，也能打印。逐帧明细在研究窗口单独导出。");
            action("report", "打开报告");
          } else {
            add("先固定机位、划定区域并核实面积，再画出入口线、校验方向和阈值。可点击“工作原理”查看示例。");
            action("zones", "查看区域设置");
          }
          break;
        default:
          add("我能查询人数、密度、进出、预警、峰值、趋势和复核记录。暂不能从现有统计回答这个问题。");
      }
    }
    return { chunks: [...new Set(chunks)], actions: actions.slice(0, 3) };
  }
  const api = { privacy, mask, seconds, exactAt, local, choose, respond, time };
  if (typeof module !== "undefined") module.exports = api;
  else scope.WatchQuestions = api;
})(globalThis);
