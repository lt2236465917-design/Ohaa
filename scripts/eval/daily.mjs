import { readFileSync } from "node:fs";
import { cards, escapeHtml, fraction, ms, page, percent, saveDashboard, shellPath, table } from "./dashboard.mjs";
import { writeProductReview } from "./product-review.mjs";
import { verifySelection } from "./sampling.mjs";
import { validate } from "./score.mjs";

const outcomes = ["可直接用", "需要改字", "需要重说"];
const reasons = ["专名", "数字", "否定", "原意", "格式", "漏字", "多字", "交付", "其他"];
const rate = (count, total) => (total ? count / total : null);

export function dailyReport(review, template) {
  if (
    review.dataset !== template.dataset ||
    review.binding !== template.binding ||
    review.rows.length !== template.rows.length
  )
    throw Error("日常评审表与随机样本或证据不一致");
  const counts = Object.fromEntries(outcomes.map((value) => [value, 0]));
  const times = [];
  const pending = [];
  const cases = template.rows.map((row, index) => {
    const answer = review.rows[index];
    const { outcome, stopToPasteMs, reason = null, ...frozen } = answer;
    const { outcome: _label, stopToPasteMs: originalTime, ...expected } = row;
    if (JSON.stringify(frozen) !== JSON.stringify(expected)) throw Error("原始证据已改动，请只填写结果及实测耗时");
    if (outcome === null) pending.push(row.id);
    else if (outcomes.includes(outcome)) counts[outcome]++;
    else throw Error("判断须为可直接用、需要改字、需要重说或 null");
    if (reason !== null && (!reasons.includes(reason) || !["需要改字", "需要重说"].includes(outcome)))
      throw Error("只有需要修改或重说的样本可标记问题类型");
    if (row.failed && outcome === "可直接用") throw Error("运行失败不能计为可直接用");
    if (originalTime !== null && originalTime !== stopToPasteMs) throw Error("已观测的耗时不能修改");
    if (stopToPasteMs !== null) {
      if (
        !Number.isFinite(stopToPasteMs) ||
        stopToPasteMs < 0 ||
        row.failed ||
        ["failed", "copied", "cancelled"].includes(row.delivery)
      )
        throw Error("停说到贴出耗时无效");
      times.push(stopToPasteMs);
    }
    return {
      id: row.id,
      audioId: row.audioId,
      history: row.history,
      failed: row.failed,
      outcome,
      reason,
      stopToPasteMs,
      latencySource: stopToPasteMs === null ? null : originalTime === null ? "user" : "observed",
      stages: row.stages,
      delivery: row.delivery,
    };
  });
  times.sort((a, b) => a - b);
  const reviewed = cases.length - pending.length;
  const problems = cases.filter((r) => r.outcome && r.outcome !== "可直接用");
  return {
    dataset: template.dataset,
    binding: template.binding,
    total: cases.length,
    reviewed,
    pending,
    counts,
    readyRate: rate(counts.可直接用, reviewed),
    readyBounds: [rate(counts.可直接用, cases.length), rate(counts.可直接用 + pending.length, cases.length)],
    problems: Object.fromEntries(
      [...reasons, "未归类"]
        .map((reason) => [reason, problems.filter((r) => (r.reason ?? "未归类") === reason).map((r) => r.id)])
        .filter(([, ids]) => ids.length),
    ),
    reviewCoverage: rate(reviewed, cases.length),
    latencyMs: {
      measured: times.length,
      p50: times[Math.ceil(times.length * 0.5) - 1] ?? null,
      p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
    },
    cases,
  };
}

function renderDaily(result, dir, name) {
  const { reviewed, total, readyRate, readyBounds, pending, counts, problems, latencyMs } = result;
  const caution = pending.length
    ? `还有 ${pending.length} 条待评。将待评分别按全部不可用和全部可用计算，整批可直接用率范围为 ${readyBounds.map(percent).join(" 至 ")}。`
    : "已覆盖全部随机样本。可直接用率反映这批录音的实际使用体验。";
  return page({
    title: "日常听写能否直接用",
    eyebrow: "随机组 · 使用结果",
    takeaway: caution,
    tone: pending.length ? "review" : "ok",
    body: `${cards([
      ["可直接用", percent(readyRate), `可用 ${counts.可直接用} 条 · 已评 ${reviewed} 条`],
      ["需要改字 / 重说", `${counts.需要改字} / ${counts.需要重说}`, "仅统计人工判断"],
      ["评审覆盖", fraction(reviewed, total), "问题组单独评估"],
      ["停说到贴出 P95", ms(latencyMs.p95), `实测 ${latencyMs.measured} 条 · 中位数 ${ms(latencyMs.p50)}`],
    ])}
    <h2>优先复核</h2>${table(
      ["问题类型", "受影响条数", "录音编号"],
      Object.entries(problems)
        .sort((a, b) => b[1].length - a[1].length)
        .map(([label, ids]) => [label, ids.length, ids.join("、")]),
    )}
    <p>待评编号　${escapeHtml(pending.join("、") || "无")}</p>
    <details><summary>导出日常评分后复算</summary><pre>${escapeHtml(`npm run eval -- daily-score${name ? ` ${name}` : ""} --dir ${shellPath(dir)} --judgments /path/to/daily-judgments.json`)}</pre></details>
    <h2>逐条核对</h2>${table(
      ["编号", "实际使用", "主要问题", "停说到贴出", "计时来源", "交付"],
      result.cases.map((r) => [r.id, r.outcome ?? "待评", r.reason, ms(r.stopToPasteMs), r.latencySource, r.delivery]),
    )}`,
  });
}

export function daily({ action, data, path, runPath, name, opts, read, save, key, hash }) {
  if (!data.sampling) throw Error("日常评测需要通过 sample 冻结的随机组");
  const history = read(path(runPath("history")));
  validate(data, history, { dataset: data.dataset, answers: {} });
  const run = name ? read(path(runPath(name))) : history;
  validate(data, run, { dataset: data.dataset, answers: {} });
  if (!["final", "history"].includes(run.stage)) throw Error("请使用原始听写的交付证据");
  const selection = verifySelection(data, read(path("sampling-selection.json")), key, history);
  const selected = data.cases.filter((c) => c.sources.includes("random"));
  if (!selected.length) throw Error("随机组没有样本");
  const rows = selected.map(({ id, digest }) => {
    if (!/^\d{3,}$/.test(id) || hash(readFileSync(path(`audio/${id}.webm`))) !== digest)
      throw Error(`日常评审录音已改变 #${id}`);
    const original = history.rows.find((row) => row.id === id);
    const { audioId, events } = selection.get(id);
    if (!audioId) throw Error("缺少原始听写编号");
    const recorded = run.rows.find((row) => row.id === id);
    const evidence = recorded.evidence;
    if (
      run.stage === "final" &&
      evidence &&
      (recorded.audioId !== audioId ||
        recorded.text !== original.text ||
        recorded.error !== original.error ||
        !Object.keys(evidence.texts ?? {}).length ||
        Object.values(evidence.texts).some((value) => !["observed", "historical", "user"].includes(value.source)))
    )
      throw Error("补充运行仅接受原始听写的观测证据");
    const pasted = evidence?.texts?.pasted;
    const eventTime = events?.stopToDeliveryMs;
    const fieldVerified = events?.fieldVerified === true && !events.pasteIssue && !original.error && !!original.text;
    const delivery = evidence?.delivery ?? (fieldVerified ? "pasted" : "unknown");
    const timing = pasted || fieldVerified ? (evidence?.latency?.stopToDelivery ?? eventTime ?? null) : null;
    return {
      id,
      audioId,
      audio: `audio/${id}.webm`,
      history: original.text,
      failed: original.error,
      stages: evidence?.texts ?? {},
      delivery,
      outcome: null,
      stopToPasteMs: ["failed", "copied", "cancelled"].includes(delivery) ? null : timing,
    };
  });
  const template = { dataset: data.dataset, binding: key([data.dataset, rows]), rows };
  if (action === "daily-review") {
    save("daily-review.json", template);
    writeProductReview(path("daily-review.html"), template, path("."));
    console.log(path("daily-review.html"));
  } else {
    const result = {
      rule: "daily-v1",
      ...dailyReport(read(opts.judgments ?? path("daily-review.json")), template),
      window: { from: data.sampling.from, to: data.sampling.to },
    };
    saveDashboard(opts["report-dir"] ?? path("."), "daily-report", result, renderDaily(result, path("."), name), key);
    const { cases, ...summary } = result;
    console.log(JSON.stringify(summary, null, 2));
  }
}
