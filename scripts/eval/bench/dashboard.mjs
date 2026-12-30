import { createHash } from "node:crypto";
import { escapeHtml as html, ms, percent, table } from "../dashboard.mjs";
import { GROUPS } from "../labels.mjs";

const modes = { hybrid: "混合识别", offline: "纯本地识别", asr: "ASR 初筛" };
const tiers = { light: "轻量版", pro: "高性能版" };
const vocabularies = {
  none: "无词典",
  ohaa: "模拟词典（仅 Ohaa）",
  dataset: "评测集词典",
  snapshot: "冻结词典",
  "without-learned": "排除学习词",
};
const criteria = { asr: "原声", final: "成品", speed: "速度", memory: "内存", stability: "稳定性" };
const pressure = { normal: "正常", warning: "警告", critical: "严重" };
const routes = {
  asr: "仅转写",
  hybrid: "云端整理",
  offline: "本机整理",
  handoff: "本机接管",
  "recovered-asr": "回退转写",
  literal: "直接采用原文",
  empty: "空输出",
  failed: "失败",
};

const finite = Number.isFinite;
const number = (n, digits = 0) => (finite(n) ? n.toFixed(digits) : "—");
const score = (n) => number(n, 2);
const memory = (n) =>
  !finite(n) ? "—" : Math.abs(n) < 2 ** 30 ? `${number(n / 2 ** 20, 1)} MiB` : `${score(n / 2 ** 30)} GiB`;
const fraction = (n, d) => (finite(n) && finite(d) && d > 0 ? `${n} / ${d}` : "—");
const metric = (m, fallback) =>
  finite(m?.denominator) && m.denominator > 0 && finite(m.numerator)
    ? `${percent(m.numerator / m.denominator)} · ${m.numerator}/${m.denominator}`
    : percent(fallback);
const safeId = (id) => (typeof id === "string" && /^[\w.-]+$/.test(id) ? id : "—");
const words = (list) => html([...new Set(list.filter((s) => typeof s === "string" && s.trim()))].join(" · "));
const key = (value) => (finite(value) ? value : "");
const modelName = (id, models) => {
  const { repo, quantization } = models.get(id) ?? {};
  const name = typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo.split("/")[1] : safeId(id);
  const bits = quantization?.bits;
  const quant = finite(bits) ? `${bits}bit` : safeId(quantization?.format);
  return quant === "—" || name.toLowerCase().includes(quant.toLowerCase()) ? name : `${name} · ${quant}`;
};

function qualityTable(quality, asrOnly) {
  const stages = asrOnly ? [quality.asr] : [quality.asr, quality.final];
  const measures = [
    ["参考答案", (q) => fraction(q.confirmed, q.total)],
    ["中文 CER", (q) => metric(q.counts?.cer, q.cer)],
    ["英文 WER", (q) => metric(q.counts?.wer, q.wer)],
    ["中英混说 MER", (q) => metric(q.counts?.mer, q.mer)],
    ["原字形 CER / MER", (q) => [percent(q.original?.cer), percent(q.original?.mer)].join(" / ")],
    ["整句字词匹配", (q) => metric(q.details?.exact, q.exact)],
    ["有声空白", (q) => metric(q.details?.missing, q.missing)],
    ["无内容误输出", (q) => metric(q.details?.falseSpeech, q.falseSpeech)],
    ["术语召回", (q) => metric(q.details?.terms)],
    ...["Ohaa", "Orca", "Ohaa + Orca", "Antigravity", "agent harness"].map((name) => [
      name,
      (q) => {
        const target = q.details?.names?.[name];
        return q.confirmed && target ? `${metric(target.hit)} · 多出 ${number(target.added)} 句` : "—";
      },
    ]),
    ["严格拼写命中", (q) => metric(q.strict?.exact)],
    ["含英文且大小写匹配", (q) => metric(q.details?.caseSensitiveExact)],
    [
      "仅大小写有误的句数",
      (q) => (q.details?.caseSensitiveExact?.denominator ? number(q.details.caseOnlyMismatch) : "—"),
    ],
    ["数字与型号匹配", (q) => metric(q.details?.numbersAndModels)],
    ["凭空增加数字的句数", (q) => (q.confirmed ? number(q.details?.unexpectedNumbers) : "—")],
  ];
  const c = quality.changes;
  return (
    table(
      ["质量指标", "原声", ...(asrOnly ? [] : ["成品"])],
      measures.map(([label, get]) => [label, ...stages.map((q) => get(q ?? {}))]),
    ) +
    (asrOnly || !c?.paired
      ? ""
      : `<p>同一内容的 ${number(c.comparable)} 对中，修复 ${metric(c.repair)}，新增错误 ${metric(c.newError)}，保留正确 ${metric(c.kept)}。</p>
         <p>${number(c.paired)} 对成品与参考文字的可见编辑数，从整理前的 ${number(c.visibleEdits?.before)} 变为 ${number(c.visibleEdits?.after)}。受保护术语改动率 ${metric(c.protection?.changed)}。</p>`)
  );
}

function timingTable(t) {
  const measures = [
    ["整体热启动", t],
    ["冷启动", t.cold],
    ["冷启动首句处理", t.coldFirst],
    ["闲置后首次", t.afterIdle],
    ["转写模型加载", t.asrLoad],
    ["整理模型加载", t.editorLoad],
    ["音频解码", t.decode],
    ["语音转写", t.asr],
    ["文本整理", t.edit],
    ["整理首个 token", t.ttft],
    ["首次文字", t.firstText],
    ["服务处理", t.server],
    ["粘贴", t.paste],
    ["转写实时率 RTF", t.rtf ?? t.asrRtf, score],
    ["整体实时率 RTF", t.fullRtf, score],
    ["生成速度（token/s）", t.tokensPerSecond, score],
    ["短句 ≤ 3 秒", t.duration?.short],
    ["中句 3–15 秒", t.duration?.medium],
    ["长句 ≥ 15 秒", t.duration?.long],
  ];
  return table(
    ["时延与吞吐", "次数", "P50", "P95"],
    measures.map(([label, value, format = ms]) => [
      label,
      number(value?.count),
      format(value?.p50),
      format(value?.p95),
    ]),
  );
}

function resourcesTable(entry, models) {
  const r = entry.resources ?? {};
  const localText = entry.mode === "offline" ? entry.editor : entry.handoff;
  const sizes = [entry.asr, ...(localText ? [localText] : [])].map((id) => models.get(id)?.bytes);
  const files = sizes.every(finite) ? `${score(sizes.reduce((a, b) => a + b, 0) / 1e9)} GB` : "—";
  return table(
    ["资源与稳定性", "数值"],
    [
      ["本机模型文件", files],
      ["加载前 RSS", memory(r.idleBytes)],
      ["加载 ASR 后", memory(r.asrLoadedBytes)],
      ["双模型加载后", memory(r.bothLoadedBytes)],
      ["合计 RSS 峰值", memory(r.peakRssBytes)],
      ["热跑后 RSS", memory(r.warmBytes)],
      ["单进程 MLX 峰值", memory(r.mlxPeakBytes)],
      ["双模型 MLX 活跃量估计", memory(r.pairedMlxActiveBytes)],
      ["转写 MLX 峰值", memory(r.asrMlxPeakBytes)],
      ["整理 MLX 峰值", memory(r.editorMlxPeakBytes)],
      ["系统交换区最大增量", memory(r.peakSwapDeltaBytes)],
      ["系统内存压力", pressure[r.peakPressure] ?? "—"],
      ["CPU 峰值", finite(r.peakCpuPercent) ? `${number(r.peakCpuPercent, 1)}%` : "—"],
      ["热跑失败 / 总次数", fraction(entry.failures, entry.attempts)],
      ["冷启动失败", number(entry.coldFailures)],
      ["闲置恢复失败", entry.latency?.afterIdle?.count || entry.idleFailures ? number(entry.idleFailures) : "—"],
      ["复听次数", number(entry.extraListens)],
      ["复听超时", number(entry.retries?.timeout ?? 0)],
      [
        "转写热词支持",
        models.get(entry.asr)?.hotwords == null ? "—" : models.get(entry.asr).hotwords ? "支持" : "不支持",
      ],
      ...(entry.mode === "hybrid"
        ? [
            ["云端返回用量 / 请求数", fraction(entry.cloud?.completed, entry.cloud?.attempted)],
            [
              "已知费用（美元）",
              entry.cloud?.completed > 0 && entry.cloud?.unpriced < entry.cloud?.attempted
                ? number(entry.cloud.knownCostUsd, 6)
                : "—",
            ],
            ["未知费用次数", number(entry.cloud?.unpriced)],
          ]
        : []),
      ["输出不一致 / 录音", fraction(entry.unstable, entry.count)],
      ...(entry.mode !== "asr" && entry.promptMarkers
        ? [
            ["成品新增提示词标签 / 热跑次数", fraction(entry.promptMarkers.warmAttempts, entry.attempts)],
            ["含新增标签的录音编号", entry.promptMarkers.warmIds.map((id) => `#${id}`).join("、") || "—"],
            ["新增标签次数（含冷启及恢复）", number(entry.promptMarkers.allAttempts)],
          ]
        : []),
      ...(entry.inputComparison
        ? [
            [
              "同一 ASR 各组整理输入有差异 / 热跑次数",
              fraction(entry.inputComparison.differences, entry.inputComparison.count),
            ],
          ]
        : []),
    ],
  );
}

function entryDetails(entry, row, models) {
  const q = entry.quality ?? {};
  const asrOnly = entry.mode === "asr";
  const parts = Object.entries(criteria)
    .filter(([k]) => !asrOnly || k !== "final")
    .map(([k, label]) => `<span>${label} <b>${score(row.components?.[k])}</b></span>`)
    .join("");
  const paths = Object.entries(routes)
    .filter(([k]) => finite(entry.routes?.[k]))
    .map(([k, label]) => `${label} ${entry.routes[k]}`);
  const reasons = words([...(row.reasons ?? []), ...(entry.evidenceGaps ?? [])]);
  const names = [entry.asr, entry.editor, entry.handoff].filter(Boolean).map((id) => {
    const model = models.get(id);
    const runtime = model?.runtime;
    const name = modelName(id, models);
    return `${entry.handoff === id ? "接管备选 " : ""}${safeId(id)}${name === id ? "" : ` · ${name}`}${runtime ? ` · ${safeId(runtime)}` : ""}`;
  });
  const groups = GROUPS.filter((name) => q.groups?.[name]).map((name) => {
    const group = q.groups[name];
    return [name, number(group.count), score(group.asr?.score), score(group.final?.score), percent(group.asr?.exact)];
  });
  return `<div class="inside">${reasons ? `<p class="warning">${reasons}</p>` : ""}
    <p class="names">${html(names.join("　→　"))}</p><div class="components">${parts}</div>
    <div class="columns"><section>${qualityTable(q, asrOnly)}</section><section>${timingTable(entry.latency ?? {})}</section>
    <section>${resourcesTable(entry, models)}${paths.length ? `<p>实际路径　${html(paths.join(" · "))}</p>` : ""}</section></div>
    ${groups.length ? `<details class="slices"><summary>分组质量</summary>${table(["分组", "录音", "原声分", "成品分", "原声整句匹配"], groups)}</details>` : ""}
    </div>`;
}

function rankedRow(row, group, entries, models) {
  const entry = entries.get(row.id);
  if (!entry) return "";
  const q = entry.quality ?? {};
  const p95 = entry.latency?.p95;
  const rss = entry.resources?.peakRssBytes;
  const chosen = row.eligible === true && row.id === group.recommendedId;
  const state = chosen ? "recommended" : row.eligible ? "passed" : "pending";
  const label = chosen ? "本轮优选" : row.eligible ? "通过" : group.mode === "asr" ? "初筛" : "待核";
  const model = modelName(entry.asr, models);
  const editor = entry.editor ? modelName(entry.editor, models) : group.mode === "asr" ? "仅语音转写" : "—";
  const query = html([model, editor, safeId(entry.asr), safeId(entry.editor), safeId(row.id)].join(" ").toLowerCase());
  return `<details class="candidate" data-query="${query}" data-state="${state}" data-score="${key(row.score)}"
      data-delay="${key(p95)}" data-ram="${key(rss)}" data-final="${key(q.finalScore)}">
    <summary class="line">
      <span class="rank">${number(row.rank)}</span><span class="model"><small class="id">${safeId(row.id)}</small> ${html(model)}<small>${html(editor)}</small></span>
      <span class="badge ${state}">${label}</span>
      <span data-label="原声">${score(q.asrScore)}</span><span data-label="成品">${score(q.finalScore)}</span>
      <span data-label="热跑 P95">${ms(p95)}</span><span data-label="峰值 RSS">${memory(rss)}</span>
      <strong data-label="综合">${score(row.score)}${finite(row.score) ? `<meter min="0" max="100" value="${row.score}"></meter>` : ""}</strong>
    </summary>${entryDetails(entry, row, models)}</details>`;
}

function groupBlock(group, vocab, entries, models) {
  const { mode, tier, rows = [], recommendedId } = group;
  const top = rows.find((r) => r.id === recommendedId && r.eligible);
  const chosen = top && entries.get(top.id);
  const note = chosen
    ? html([modelName(chosen.asr, models), modelName(chosen.editor, models)].join(" + "))
    : words(group.reasons ?? []) || "暂无推荐";
  return `<details open class="group" data-mode="${html(mode)}" data-tier="${html(tier)}" data-vocab="${html(vocab)}">
    <summary class="group-head"><b>${html(modes[mode])} · ${html(tiers[tier])}</b><small>${html(vocabularies[vocab])}</small>
      <span class="${chosen ? "good" : "muted"}">${chosen ? "本轮优选　" : ""}${note}</span></summary>
    <div class="line headings"><span>排名</span><span>语音转写 / 整理模型</span><span>检查</span>
      <span>原声</span><span>成品</span><span>热跑 P95</span><span>峰值 RSS</span><span>综合</span></div>
    <div class="candidates">${rows.map((row) => rankedRow(row, group, entries, models)).join("")}</div></details>`;
}

function policyTable(rankings) {
  const rows = rankings.flatMap(({ vocab, policy }) =>
    Object.entries(tiers).flatMap(([tier, label]) => {
      const p = policy?.[tier];
      if (!p) return [];
      const weights = Object.keys(criteria)
        .map((k) => number(p.weights?.[k], 1))
        .join(" / ");
      return [
        [
          vocabularies[vocab],
          label,
          weights,
          p.maxMemoryBytes === p.minMemoryBytes
            ? memory(p.minMemoryBytes)
            : `${memory(p.minMemoryBytes)} 至 ${p.maxMemoryBytes === null ? "不限" : memory(p.maxMemoryBytes)}`,
          number(p.minCount),
          number(p.minRounds),
          ms(p.maxP95Ms),
          memory(p.maxRssBytes),
          percent(p.maxMemoryFraction),
          memory(p.maxSwapBytes),
        ],
      ];
    }),
  );
  return `<details class="policy"><summary>评分口径与本轮预算</summary><p>各条录音等权。统一简繁后，原声按区分大小写的字词，成品按含空格和标点的可见字符，计算与人工参考的编辑相似度。每条最低 0 分、最高 100 分。缺少参考不计分，失败计 0 分。相似度不能代替人工可用率。</p>
    <p>中文 CER、英文 WER 和中英混说 MER 按参考文本的语言分开统计。错误率和整句字词匹配忽略大小写。错误率越低越好。RTF 是相应步骤用时除以录音时长，生成速度包含预填充。</p>
    <p>权重依次对应原声、成品、速度、内存、稳定性，单位为 %。只测 ASR 时去掉成品权重再归一。速度按 P50 与 P95 均值、内存按合计 RSS 峰值、单进程 MLX 峰值与双模型 MLX 活跃量三者中的最大值计算剩余预算比例。稳定性按热跑成功率乘以输出一致率计分。待核分数仅供排查。</p>
    ${table(["词典", "档位", "五项权重", "验证设备内存", "最少录音", "最少轮次", "P95 上限", "RSS 上限", "最大内存占比", "交换区上限"], rows)}
    <p>冷启动包括新进程加载模型及首句处理，系统缓存未清空。热跑时延取全部成功尝试，转写质量每条录音只计一次。RSS 为各进程同一采样时刻的驻留内存之和，可能重复计算共享页。交换区和内存压力来自整机。缺失值显示为「—」。</p></details>`;
}

function filterPage() {
  const controls = document.getElementById("filters");
  const groups = Array.from(document.querySelectorAll(".group"));
  const views = groups.map((group) => ({
    group,
    candidates: group.querySelector(".candidates"),
    rows: Array.from(group.querySelectorAll(".candidate")),
  }));
  const update = () => {
    const { mode, tier, vocab, state, search, sort } = Object.fromEntries(new FormData(controls));
    const query = search.trim().toLowerCase().split(/\s+/);
    let results = 0;
    for (const { group, candidates, rows } of views) {
      group.hidden = Boolean(
        (mode && group.dataset.mode !== mode) ||
          (tier && group.dataset.tier !== tier) ||
          (vocab && group.dataset.vocab !== vocab),
      );
      if (group.hidden) continue;
      let showing = 0;
      const order = rows.slice();
      if (sort) {
        const descending = sort === "score" || sort === "final";
        const value = (row) =>
          row.dataset[sort] === "" ? Infinity : Number(row.dataset[sort]) * (descending ? -1 : 1);
        order.sort((a, b) => value(a) - value(b));
      }
      for (const row of order) {
        row.hidden = Boolean(
          (state && row.dataset.state !== state) || query.some((token) => !row.dataset.query.includes(token)),
        );
        if (!row.hidden) showing++;
      }
      if (group.dataset.sort !== sort) {
        candidates.replaceChildren(...order);
        group.dataset.sort = sort;
      }
      group.hidden = !showing;
      results += showing;
    }
    document.getElementById("empty").hidden = Boolean(results);
    document.getElementById("matches").textContent = `显示 ${results} 项档位对照`;
  };
  controls.onsubmit = (e) => e.preventDefault();
  controls.oninput = update;
  controls.onreset = () => requestAnimationFrame(update);
  update();
}

const styles = `
:root{color-scheme:light dark;--bg:#f6f5ef;--ink:#19352f;--sub:#526560;--line:#d7e0da;--card:#fffefa;
  --accent:#155e4e;--tint:#e6efe9;--warm:#8c4e0a;--warn:#fbf1df;--fade:#f1f3ee}
@media(prefers-color-scheme:dark){:root{--bg:#141c19;--ink:#e8f2ee;--sub:#afc1bb;--line:#394942;--card:#1c2925;
  --accent:#95ddc8;--warm:#f6bc70;--tint:#233e35;--warn:#44311e;--fade:#202f2b}}
*{box-sizing:border-box} [hidden]{display:none!important}
body{max-width:1320px;margin:auto;padding:30px clamp(14px,3vw,42px);background:var(--bg);color:var(--ink);
  font:14px/1.6 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
header,footer,.title,.filters,.components,.group-head,.cards{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}
header,footer,.title{justify-content:space-between}header{border-bottom:1px solid var(--line);padding-bottom:12px}
header b,.good,strong,.rank{color:var(--accent)}h1{font-size:clamp(24px,3vw,34px);line-height:1.25;letter-spacing:-.03em;margin:0}
.title{margin:26px 0 15px}small,header,footer,.muted,p{font-size:13px;color:var(--sub)}
.cards article,.group,details.policy{background:var(--card);border:1px solid var(--line);border-radius:14px}
.cards article{flex:1 1 140px;padding:12px 16px}.cards strong{display:block;font-size:21px}
details.policy{margin:16px 0;padding:11px 16px}.policy summary,.slices summary{font-weight:620;color:var(--accent)}
summary,select,button{cursor:pointer}summary:focus-visible,select:focus-visible,input:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.filters{position:sticky;top:0;z-index:2;background:var(--bg);padding:12px 0;gap:7px}
button,select,input{min-height:37px;min-width:0;padding:6px 9px;font:inherit;color:inherit;border-radius:8px;border:1px solid var(--line);background:var(--card)}
input{flex:1 1 170px}button{background:var(--tint);color:var(--accent)}
.group{overflow:hidden;margin:12px 0 20px}.group-head{padding:14px 18px}.group-head b{font-size:17px;letter-spacing:-.02em}
.group-head span{margin-left:auto;font-size:13px}.group-head small{background:var(--fade);padding:2px 8px;border-radius:5px}
.line{display:grid;align-items:center;grid-template-columns:42px minmax(170px,1fr) 70px 65px 65px 84px 90px 70px;
  gap:11px;padding:13px 18px;text-align:right}.line>:nth-child(-n+2){text-align:left}
.headings{background:var(--fade);font-size:12px;color:var(--sub);padding-block:8px}
.candidate{border-top:1px solid var(--line)}.candidate[open]>.line,summary.line:hover{background:var(--fade)}
.group-head::-webkit-details-marker,.line::-webkit-details-marker{display:none}
.rank:before,.group-head:before{content:"›";display:inline-block;margin-right:6px;font-weight:700}
.candidate[open] .rank:before,.group[open]>.group-head:before{transform:rotate(90deg)}
.model{font-weight:600;line-height:1.45}.model small{display:block;font-weight:400}
.model .id{display:inline-block;padding:1px 5px;background:var(--tint);font:12px ui-monospace,monospace;border-radius:5px}
.badge{justify-self:end;border-radius:7px;font-size:12px;padding:3px 7px;color:var(--accent);background:var(--tint)}
.pending,.warning{color:var(--warm);background:var(--warn)}.recommended{background:var(--accent);color:var(--card)}
meter{display:block;margin:1px 0 0 auto;width:55px;height:7px;accent-color:var(--accent)}
.inside{padding:4px 18px 16px}.components{gap:6px 18px;margin-bottom:12px}.warning{border-radius:8px;padding:8px 12px}
.columns{display:grid;grid-template-columns:1.5fr 1fr 1fr;gap:12px}.columns section{min-width:0}
.grid{overflow:auto;border-radius:9px;border:1px solid var(--line)}table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:6px 10px;white-space:nowrap;text-align:right}th:first-child,td:first-child{text-align:left}
th{background:var(--fade);font-weight:600}td{border-top:1px solid var(--line)}.slices summary{margin:8px 0}
footer{padding-top:12px;border-top:1px solid var(--line);margin-top:25px}
@media(max-width:1050px){.columns{grid-template-columns:repeat(2,minmax(0,1fr))}.columns section:first-child{grid-column:1/-1}.filters{position:static}}
@media(max-width:850px){.line{grid-template-columns:repeat(5,minmax(0,1fr));gap:12px 5px;padding:12px;text-align:left;font-size:13px}
  .headings{display:none}.rank{grid-column:1}.model{grid-column:2/5}.line [data-label]:before{content:attr(data-label);display:block;color:var(--sub);font-size:11px;font-weight:400}
  meter{margin-left:0;width:80%}.group-head span{width:100%}.filters select{flex:1 0 26%}.group-head{padding:12px}}
@media(max-width:570px){.columns{grid-template-columns:minmax(0,1fr)}.inside{padding:0 10px 12px}.cards article{flex-basis:40%;padding:10px}
  .filters input{flex-basis:100%}.filters select{flex-basis:40%}.cards{gap:7px}.filters button{flex:1}.line{font-size:12px}
  .group-head{gap:5px}.group-head b{font-size:15px}.line .rank{grid-column:1}.model{font-size:13px}.badge{padding:3px}}
`;

const options = (name, label, values) =>
  `<select name="${name}" aria-label="${label}"><option value="">${label}</option>${Object.entries(values)
    .map(([value, title]) => `<option value="${value}">${title}</option>`)
    .join("")}</select>`;

// Render an allowlist of aggregate fields. Never serialize the report, sample rows,
// file manifests, raw text, answer sheets or audio URLs into a browser script.
export function benchmarkPage(report) {
  const coverage = report.coverage ?? {},
    hardware = report.hardware ?? {},
    rankings = report.rankings ?? [];
  const entries = new Map(
    (report.entries ?? []).map((e) => [e.id, { ...e, handoff: e.mode === "hybrid" ? report.handoff : null }]),
  );
  const models = new Map((report.models ?? []).map((m) => [m.id, m]));
  const cards = [
    ["评测组合", number(entries.size)],
    ["独立录音", number(coverage.total)],
    ["原声参考", fraction(coverage.asrCount, coverage.total)],
    ["成品参考", fraction(coverage.finalCount, coverage.total)],
    ["热跑 / 冷启动轮数", `${number(report.rounds)} / ${number(report.coldRounds)}`],
  ];
  const sections = rankings
    .map(({ vocab, groups = [] }) => groups.map((group) => groupBlock(group, vocab, entries, models)).join(""))
    .join("");
  const script = `(${filterPage.toString()})();`;
  const scriptHash = createHash("sha256").update(script).digest("base64");
  const scope = { development: "开发集", validation: "验证集", challenge: "专项集" }[report.role];
  const timing =
    report.testField == null ? "计时范围未记录" : report.testField ? "受控输入框交付计时" : "服务端处理计时，不含粘贴";
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ohaa · 听写评测</title><style>${styles}</style></head><body>
    <header><b>Ohaa　/　听写评测</b><span>${html(hardware.chip)}　·　${memory(hardware.memoryBytes)}</span></header>
    <main><div class="title"><h1>${html(report.name ?? "模型组合对比")}</h1><small>${scope ? `${html(scope)} · ` : ""}${timing}</small></div>
    ${report.pending?.length ? `<p class="warning">临时报告，仍有 ${number(report.pending.length)} 个组合未完成。本次不做推荐。</p>` : ""}
    <div class="cards">${cards.map(([name, value]) => `<article><small>${name}</small><strong>${value}</strong></article>`).join("")}</div>
    ${policyTable(rankings)}
    <form class="filters" id="filters"><input name="search" type="search" aria-label="搜索模型" placeholder="搜索模型名或编号" autocomplete="off">
      ${options("mode", "全部引擎", modes)}${options("tier", "全部档位", tiers)}${options("vocab", "全部词典", vocabularies)}
      ${options("state", "全部状态", { recommended: "本轮优选", passed: "通过（其余）", pending: "待核或初筛" })}
      ${options("sort", "按原排名", { score: "综合分优先", final: "成品分优先", delay: "P95 由低到高", ram: "内存由低到高" })}
      <button type="reset">重置</button></form>
    <div class="muted"><span role="status" id="matches"></span>　同一组合可出现在不同档位。展开一行查看指标与待核原因，筛选后保留原排名。</div>
    <p id="empty" ${sections ? "hidden" : ""}>没有匹配的组合，请检查评测范围或重置筛选。</p>${sections}</main>
    <footer><span>本轮结果只适用于当前设备和这批录音。不同设备需另行实测。</span><span>本机汇总 · 不含原文及录音</span></footer>
    <script>${script}</script></body></html>`;
}
