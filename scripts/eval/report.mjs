import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReview } from "./review.mjs";
import { prepareReviewAudio } from "./review-audio.mjs";
import { change, score, stats, validate } from "./score.mjs";
import { renderStrict, strictReport } from "./strict-report.mjs";

const htmlEscape = (x) => String(x).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const names = {
  count: "样本",
  confirmed: "已确认",
  failed: "运行失败",
  blank: "空白输出",
  cer: "字符错误率 ↓",
  exact: "整句匹配率 ↑",
  terms: "术语数",
  recall: "术语召回率 ↑",
  missing: "有声漏识别率 ↓",
  falseSpeech: "无内容误输出率 ↓",
  p50: "P50 毫秒",
  p95: "P95 毫秒",
};
const fmt = (k, v) =>
  v === null ? "—" : ["cer", "exact", "recall", "missing", "falseSpeech"].includes(k) ? `${(v * 100).toFixed(1)}%` : v;
const table = (head, rows) =>
  `<div><table><thead><tr>${head.map((x) => `<th>${htmlEscape(x)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((x) => `<td>${htmlEscape(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const display = (r) => (r.error ? "（失败）" : r.text || "（空白）");
export function evaluateRuns({ data, runs, ids, labels, judgments, key, strict = true }) {
  if (!runs.length || runs.some((r) => r.stage !== runs[0].stage)) throw Error("请只比较相同阶段的结果");
  const legacyLabels =
    strict && runs[0].stage !== "asr"
      ? {
          ...labels,
          answers: Object.fromEntries(
            Object.entries(labels.answers).flatMap(([id, answer]) => (answer.intended ? [[id, answer.intended]] : [])),
          ),
        }
      : labels;
  if (legacyLabels !== labels) validate(data, runs[0], labels);
  const sets = runs.map((r) => score(data, r, legacyLabels));
  const regressions = sets[1]
    ? sets[0].filter((r, i) => ["退步", "新增失败"].includes(change(r, sets[1][i]))).map((r) => r.id)
    : [];
  return {
    legacyLabels,
    sets,
    regressions,
    strict: strict ? strictReport({ data, runs, ids, labels, judgments, key, regressions, sets }) : null,
  };
}
export async function present({ action, name, other, opts, data, read, save, key, path, runPath }) {
  const write = (file, html) => {
    if (opts["report-dir"]) mkdirSync(opts["report-dir"], { recursive: true, mode: 0o700 });
    const target = opts["report-dir"] ? join(opts["report-dir"], file) : path(file);
    writeFileSync(target, html, { mode: 0o600 });
    console.log(target);
  };
  const load = (id) => read(path(runPath(id)));
  const empty = { dataset: data.dataset, answers: {} };
  if (action === "review" || action === "init" || action === "workbench") {
    const playback = await prepareReviewAudio(data, path);
    const view = {
      data,
      load,
      key,
      playback,
      baseline: name,
      candidate: other,
      ...opts,
      judgments: opts.judgments ? read(opts.judgments) : null,
      blind: Boolean(opts.blind || ((data.holdout || data.sampling) && !name && !other)),
    };
    if (action !== "workbench") return write("review.html", buildReview(view));
    const { startWorkbench } = await import("./workbench.mjs");
    const { url } = await startWorkbench({
      data,
      playback,
      path,
      view,
      restore: opts.restore ? read(opts.restore) : null,
    });
    console.log(url);
    return;
  }
  if (action === "import") {
    const run = read(other);
    if (!["asr", "final"].includes(run.stage)) throw Error("stage 须为 asr 或 final");
    validate(data, run, empty);
    return save(runPath(name), run);
  }
  const labels = opts.labels ? read(opts.labels) : empty;
  const ids = action === "compare" ? [name, other] : [name];
  const runs = ids.map(load);
  if (opts.judgments && !opts.strict) throw Error("裁决文件须配合 --strict");
  const { legacyLabels, sets, regressions, strict } = evaluateRuns({
    data,
    runs,
    ids,
    labels,
    key,
    strict: Boolean(opts.strict),
    judgments: opts.judgments ? read(opts.judgments) : null,
  });
  const a = sets[0],
    b = sets[1],
    groups = ["全部", ...new Set(a.map((r) => r.group))];
  const summary = groups.flatMap((group) =>
    sets.map((rows, i) => ({
      group,
      run: ids[i],
      ...stats(group === "全部" ? rows : rows.filter((r) => r.group === group)),
    })),
  );
  const details = a.map((r, i) => [
    r.id,
    r.group,
    b ? change(r, b[i]) : r.correct === undefined ? "未标注" : r.correct ? "匹配" : "不匹配",
    legacyLabels.answers[r.id]?.silent ? "（无内容）" : (legacyLabels.answers[r.id]?.text ?? "—"),
    ...sets.map((rows) => display(rows[i])),
    (b ?? a)[i].missed?.join(", ") ?? "—",
  ]);
  const changed = details.filter((row) => row[2] !== "一致");
  const confirmed = summary[0].confirmed;
  const title = ids.join(" → "),
    stem =
      ids.join("-vs-") +
      (strict
        ? `-${strict.rule}-${strict.labelsHash.slice(0, 10)}${strict.adjudicationHash ? `-${strict.adjudicationHash.slice(0, 10)}` : ""}`
        : confirmed
          ? `-${key(labels).slice(0, 10)}`
          : "");
  const stages = { asr: "本机转写", final: "最终输出", history: "历史输出（多次使用记录）" };
  const note =
    confirmed === a.length
      ? "全部已确认"
      : `已确认 ${confirmed} / ${a.length}，未确认样本不计入准确性指标。当前结果不能用于发布判断。`;
  const meta = runs.map(({ rows, ...rest }) => rest);
  const candidates = runs.map(({ rows }, index) => ({
    run: ids[index],
    flagged: rows.flatMap(({ id, candidate }) => (candidate ? [{ id, ...candidate }] : [])),
  }));
  const result = {
    summary,
    regressions,
    changed: b ? changed.map((row) => [row[0], row[2]]) : undefined,
    labelsHash: key(labels),
    meta,
    candidates,
    ...(strict ? { strict } : {}),
  };
  write(`${stem}.json`, JSON.stringify(result, null, 2));
  write(
    `${stem}.html`,
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Ohaa · ${title}</title><style>body{margin:4% auto;width:93%;max-width:1450px;font:15px/1.6 system-ui;color:#193631;background:#f6f6f1}h1{font-size:30px;margin:0}h2{font-size:19px;margin:32px 0 10px}small{color:#176859;font-weight:700}div{overflow:auto;border-radius:12px;border:1px solid #daddd7}table{border-collapse:collapse;width:100%;background:white;text-align:left}th,td{padding:10px;border-bottom:1px solid #e7ebe7;white-space:nowrap}th{background:#164f46;color:white}tr:nth-child(even){background:#f1f5f2}section td:nth-child(n+4){min-width:130px;white-space:pre-wrap;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<small>OHAA　/　${stages[runs[0].stage]}</small><h1>${title}</h1><p>${note}</p>
<p>空白输出包含可能的静音，不能直接视为漏识别。破折号表示缺少数据。各组按历史记录初筛，可人工校正，异常样本经过特意抽取，比例不代表日常使用。</p>
<h2>总体与分类表现</h2>${table(
      ["分组", "运行", ...Object.values(names)],
      summary.map((r) => [r.group, r.run, ...Object.keys(names).map((k) => fmt(k, r[k]))]),
    )}
<section><h2>${b ? `需关注的差异 · ${changed.length} 条` : "逐条结果"}</h2>${table(["编号", "分组", "判断", "人工答案", ...ids, "末次遗漏术语"], b ? changed : details)}</section>
${
  candidates.some(({ flagged }) => flagged.length)
    ? `<h2>复听记录</h2>${table(
        ["运行", "编号", "原因", "有复听", "状态", "选择", "额外毫秒"],
        candidates.flatMap(({ run, flagged }) =>
          flagged.map((row) => [
            run,
            row.id,
            row.risk,
            row.attempted ? "是" : "否",
            row.status,
            row.selection,
            row.extraMs,
          ]),
        ),
      )}`
    : ""
}
<p>结果不同不代表改进。字符比较忽略大小写、空格与标点，术语按完整词匹配。耗时为成功样本的本地解码与转写时间或导入的同口径耗时。</p>
${strict ? `${renderStrict(strict, table, htmlEscape)}\n` : ""}<details><summary>运行信息</summary><pre>${htmlEscape(JSON.stringify(meta, null, 2))}</pre></details></html>`,
  );
  console.table(summary.slice(0, ids.length));
  if (b) {
    console.log("差异", changed.length, "已确认样本中的退步或新增运行失败", regressions.length);
    if (confirmed < a.length) console.log("准确性仍需人工确认");
  }
  if (opts.gate) {
    if (!b || !a.length || confirmed !== a.length) throw Error("回归检查需要两份非空结果及全量确认的答案");
    if (strict?.required.length) throw Error(`严格回归检查仍有 ${strict.required.length} 条待核`);
    if (regressions.length || strict?.strictRegressions.length || b.some((r) => r.error)) process.exitCode = 2;
  }
}
