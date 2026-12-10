import { randomUUID } from "node:crypto";
import { writeProductReview } from "./product-review.mjs";
import { validate } from "./score.mjs";

const outcomes = ["可直接用", "需要改字", "需要重说"];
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
    const { outcome, stopToPasteMs, ...frozen } = answer;
    const { outcome: _label, stopToPasteMs: originalTime, ...expected } = row;
    if (JSON.stringify(frozen) !== JSON.stringify(expected)) throw Error("原始证据已改动，请只填写结果及实测耗时");
    if (outcome === null) pending.push(row.id);
    else if (outcomes.includes(outcome)) counts[outcome]++;
    else throw Error("判断须为可直接用、需要改字、需要重说或 null");
    if (originalTime !== null && originalTime !== stopToPasteMs) throw Error("已观测的耗时不能修改");
    if (stopToPasteMs !== null) {
      if (
        !Number.isFinite(stopToPasteMs) ||
        stopToPasteMs < 0 ||
        ["failed", "copied", "cancelled"].includes(row.delivery)
      )
        throw Error("停说到贴出耗时无效");
      times.push(stopToPasteMs);
    }
    return {
      id: row.id,
      audioId: row.audioId,
      history: row.history,
      outcome,
      stopToPasteMs,
      latencySource: stopToPasteMs === null ? null : originalTime === null ? "user" : "observed",
      stages: row.stages,
      delivery: row.delivery,
    };
  });
  times.sort((a, b) => a - b);
  const reviewed = cases.length - pending.length;
  return {
    total: cases.length,
    reviewed,
    pending,
    counts,
    readyRate: rate(counts.可直接用, reviewed),
    reviewCoverage: rate(reviewed, cases.length),
    latencyMs: {
      measured: times.length,
      p50: times[Math.ceil(times.length * 0.5) - 1] ?? null,
      p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
    },
    cases,
  };
}

export function daily({ action, data, path, runPath, name, opts, read, save, key }) {
  if (!data.sampling) throw Error("日常评测需要通过 sample 冻结的随机组");
  const history = read(path(runPath("history")));
  validate(data, history, { dataset: data.dataset, answers: {} });
  const run = name ? read(path(runPath(name))) : history;
  validate(data, run, { dataset: data.dataset, answers: {} });
  if (!["final", "history"].includes(run.stage)) throw Error("请使用原始听写的交付证据");
  const selection = read(path("sampling-selection.json"));
  if (selection.dataset !== data.dataset) throw Error("抽样来源与评测集不符");
  const selected = data.cases.filter((c) => c.sources.includes("random"));
  if (!selected.length) throw Error("随机组没有样本");
  const rows = selected.map(({ id }) => {
    const original = history.rows.find((row) => row.id === id);
    const audioId = selection.rows.find((row) => row.id === id)?.audioId;
    if (!audioId) throw Error("缺少原始听写编号");
    const recorded = run.rows.find((row) => row.id === id);
    const evidence = recorded.evidence;
    if (
      name &&
      evidence &&
      (recorded.audioId !== audioId ||
        !Object.keys(evidence.texts ?? {}).length ||
        Object.values(evidence.texts).some((value) => !["observed", "historical", "user"].includes(value.source)))
    )
      throw Error("补充运行仅接受原始听写的观测证据");
    const pasted = evidence?.texts?.pasted;
    const eventTime = selection.rows.find((row) => row.id === id)?.events?.stopToDeliveryMs;
    return {
      id,
      audioId,
      audio: `audio/${id}.webm`,
      history: original.text,
      failed: original.error,
      stages: evidence?.texts ?? {},
      delivery: evidence?.delivery ?? "unknown",
      outcome: null,
      stopToPasteMs: pasted ? (evidence.latency?.stopToDelivery ?? eventTime ?? null) : null,
    };
  });
  const template = { dataset: data.dataset, binding: key([data.dataset, rows]), rows };
  if (action === "daily-review") {
    save("daily-review.json", template);
    writeProductReview(path("daily-review.html"), template, path("."));
    console.log(path("daily-review.html"));
  } else {
    const result = dailyReport(read(opts.judgments ?? path("daily-review.json")), template);
    save(`daily-report-${randomUUID()}.json`, result);
    const { cases, ...summary } = result;
    console.log(JSON.stringify(summary, null, 2));
  }
}
