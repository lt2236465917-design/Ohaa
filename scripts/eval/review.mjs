import { readFileSync } from "node:fs";
import { validate } from "./score.mjs";

export function buildReview({
  data,
  load,
  key,
  judgments,
  baseline,
  candidate,
  reference,
  first = "",
  playback,
  systemPlayback = false,
  progress,
  blind = false,
  references,
}) {
  if (references && (!blind || progress || systemPlayback)) throw Error("双阶段参考答案仅支持本机静态盲听");
  if (blind && (baseline || candidate || reference)) throw Error("盲听工作台不载入版本结果");
  if (Boolean(baseline) !== Boolean(candidate) || (reference && !baseline)) {
    throw Error("请为工作台同时指定旧运行和新运行");
  }
  const labels = { dataset: data.dataset, answers: {} };
  const versions = [];
  const add = (name, title) => {
    const run = load(name);
    validate(data, run, labels);
    const byId = new Map(run.rows.map((row) => [row.id, row]));
    versions.push({ name, title, stage: run.stage, byId, hash: key?.(run) });
  };
  if (baseline) {
    add(baseline, "旧版");
    add(candidate, "新版");
    if (reference) add(reference, "对照");
    if (versions[0].stage === "history" || versions.some(({ stage }) => stage !== versions[0].stage)) {
      throw Error("工作台只比较同一识别阶段的旧版、新版和对照结果");
    }
  }
  if (!blind && !data.holdout) add("history", "历史快照");
  if (judgments && judgments.dataset !== data.dataset) throw Error("裁决文件不匹配评测集");

  const ids = new Set(data.cases.map(({ id }) => id));
  const priority = new Set(
    first
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  for (const id of priority) if (!ids.has(id)) throw Error(`工作台优先编号不存在 #${id}`);
  if (baseline) {
    const comparable = versions.filter(({ stage }) => stage !== "history");
    for (const { id } of data.cases) {
      const [old, ...newer] = comparable.map(({ byId }) => byId.get(id));
      if ([old, ...newer].some((row) => row.error || !row.text.trim()) || newer.some((row) => row.text !== old.text)) {
        priority.add(id);
      }
    }
  }

  const source = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
  const payload = {
    dataset: data.dataset,
    systemPlayback,
    progress,
    blind,
    references,
    judgments,
    priority: [...priority],
    versions: versions.map(({ name, title, stage, hash }) => ({ name, title, stage, hash })),
    cases: data.cases.map(({ id, group, duration }) => ({
      id,
      group,
      duration,
      playback: playback?.get(id),
      results: versions.map(({ byId }) => {
        const { text, error, evidence } = byId.get(id);
        return { text, error, ...(evidence ? { evidence } : {}) };
      }),
    })),
  };
  return source("review.html")
    .replace(
      "__SCRIPT__",
      () =>
        `${["strict-labels.mjs", "labels.mjs", "term-alignment.mjs", "review-ui.js"].map((file) => source(file).replace(/^import .*;\n/gm, "")).join("\n")}`,
    )
    .replace('"__DATA__"', () => JSON.stringify(payload).replaceAll("<", "\\u003c"));
}
