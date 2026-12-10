import { stageReport } from "./evidence.mjs";
import { STRICT_RULE } from "./strict-labels.mjs";
import { strictChanges, strictPending, strictRow, strictStats } from "./strict-score.mjs";

const labelsOf = (answer, stage) => (stage === "asr" ? answer : answer?.intended);
const itemsOf = (rows) => new Map(rows.map((row) => [row.id, row]));
const title = {
  exact: "标准命中",
  alias: "批准别名",
  variant: "拼写变体",
  wrong: "错误替代",
  omission: "漏识别",
  pending: "待核",
  failed: "运行失败",
  inserted: "插词",
  ignored: "人工确认无需计为术语",
  spellingRepair: "标准拼写修复",
  spellingRegression: "标准拼写退步",
  repair: "不可接受 → 可接受",
  regression: "可接受 → 不可接受",
};

export function strictReport({ data, runs, ids, labels, judgments, key, regressions, sets }) {
  if (judgments && (judgments.dataset !== data.dataset || !judgments.runs || Array.isArray(judgments.runs)))
    throw Error("裁决文件不匹配评测集");
  const runHashes = Object.fromEntries(runs.map((run, i) => [ids[i], key(run)]));
  const perRun = runs.map((run, i) => {
    const byId = itemsOf(run.rows);
    return data.cases.map(({ id, sources }) => {
      const raw = byId.get(id);
      const answer = labelsOf(labels.answers[id], run.stage);
      const rated = strictRow(answer, raw, judgments?.runs[runHashes[ids[i]]]?.[id]);
      return { id, sources: sources ?? [], error: raw.error, text: raw.text, ...rated };
    });
  });
  const byVersion = perRun.map((rows, i) => {
    const sourceGroups = [...new Set(rows.flatMap((row) => row.sources))];
    return {
      run: ids[i],
      stats: strictStats(rows),
      sources: Object.fromEntries(
        sourceGroups.map((source) => [source, strictStats(rows.filter((row) => row.sources.includes(source)))]),
      ),
      rows,
      stages: stageReport(runs[i], labels, runs[i].useReview, judgments?.runs[runHashes[ids[i]]]),
    };
  });
  const comparison = data.cases.flatMap(({ id }, i) => {
    if (runs.length < 2) return [];
    const [a, b] = perRun.map((rows) => rows[i]);
    const changes = strictChanges(a, b);
    const inserts = (row) => row.insertions.fragments.filter((part) => part.status === "inserted");
    const signature = (fragment) => fragment.text;
    const oldInsertions = inserts(a).map(signature);
    const remaining = inserts(b).filter((item) => {
      const index = oldInsertions.indexOf(signature(item));
      if (index < 0) return true;
      oldInsertions.splice(index, 1);
      return false;
    });
    const newInsertions = a.insertions.status === "judged" && b.insertions.status === "judged" ? remaining : [];
    if (!changes.length && !newInsertions.length) return [];
    return [{ id, changes, newInsertions }];
  });
  const stageRegressions = [];
  if (byVersion.length > 1) {
    const before = itemsOf(byVersion[0].stages.rows);
    for (const row of byVersion[1].stages.rows) {
      for (const [step, items] of Object.entries(row.protection)) {
        const former = before.get(row.id).protection[step] ?? [];
        for (const item of items.filter((item) => item.status === "changed")) {
          const prior = former.find((prior) => prior.start === item.start && prior.end === item.end);
          if (prior?.status === "kept") stageRegressions.push({ id: row.id, step, before: prior, after: item });
        }
      }
    }
  }
  const outputRegressions = comparison
    .filter(
      (row) =>
        row.newInsertions.length || row.changes.some((item) => item.labels.some((label) => /regression$/i.test(label))),
    )
    .map((row) => row.id);
  const strictRegressions = [...new Set([...outputRegressions, ...stageRegressions.map((row) => row.id)])];
  const required = data.cases.flatMap(({ id }, i) => {
    const [a, b] = perRun.map((rows) => rows[i]);
    const stagePending = byVersion.some((version) => {
      const evidence = version.stages.rows.find((row) => row.id === id);
      return [
        ["asr", evidence.observed.polisherRaw ? "polisherRaw" : "polished", "polishing"],
        ["polisherRaw", "polished", "cleaning"],
        ["polished", "delivered", "personalCorrection"],
        ["delivered", "pasted", "paste"],
      ].some(
        ([from, to, step]) =>
          evidence.observed[from] &&
          evidence.observed[to] &&
          evidence.protection[step]?.some((item) => item.status === "pending"),
      );
    });
    if (!strictPending(a) && (!b || !strictPending(b)) && !stagePending) return [];
    const legacyAnswer = labels.answers[id];
    const hasLegacy = Boolean(legacyAnswer && legacyAnswer.v2?.coverage !== "unclear");
    const material = Boolean(b && (a.text !== b.text || a.error !== b.error));
    const reason = stagePending
      ? "阶段保护片段待裁决"
      : a.coverage === "unconfirmed"
        ? hasLegacy
          ? "现有答案未确认逐次术语"
          : "缺少人工答案"
        : a.coverage === "unclear"
          ? "听不清"
          : "标注覆盖或对齐待核";
    return [{ id, reason, material, hasLegacy, legacyConfirmed: sets[0][i].correct !== undefined }];
  });
  return {
    rule: STRICT_RULE,
    dataset: data.dataset,
    stage: runs[0].stage,
    labelsHash: key(labels),
    adjudicationHash: judgments ? key(judgments) : null,
    runHashes,
    sampleSources: data.sampling ?? (data.holdout ? { holdout: data.holdout } : { strategy: "legacy-or-imported" }),
    byVersion,
    comparison,
    required,
    strictRegressions,
    stageRegressions,
    regressions: [...new Set([...regressions, ...strictRegressions])],
  };
}

const ratioLabel = ({ numerator, denominator, rate }) =>
  denominator ? `${numerator}/${denominator}（${(rate * 100).toFixed(1)}%）` : `${numerator}/0（暂无可评样本）`;

export function renderStrict(strict, table, htmlEscape) {
  const totals = (run, group, s) => [
    run,
    group,
    s.samples.total,
    s.samples.complete,
    s.samples.partial,
    s.samples.pending,
    s.samples.failed,
    s.targetOpportunities,
    s.targetJudged,
    ratioLabel(s.exact),
    ratioLabel(s.acceptable),
    ratioLabel(s.omission),
    s.targetCounts.alias,
    s.targetCounts.variant,
    s.targetCounts.wrong,
    s.targetCounts.failed,
    s.targetCounts.pending,
    s.insertions.occurrences,
    s.insertions.affectedSamples,
    s.insertions.judgedSamples,
    s.insertions.pendingSamples,
    s.insertions.failedSamples,
  ];
  const fragment = (part) => (part ? `${part.text} [${part.start},${part.end})` : "—");
  const status = (value) => title[value] ?? value;
  return `<h2>严格术语评测 · ${htmlEscape(strict.rule)}</h2>
<p>评测集 ${htmlEscape(strict.dataset)} · 人工答案 ${htmlEscape(strict.labelsHash)} · 裁决 ${htmlEscape(strict.adjudicationHash ?? "—")}</p>
<p>来源可重合，“全部”只用于查阅合并覆盖。待核 ${strict.required.length} 条，严格术语退步 ${strict.strictRegressions.length} 条，全部回归 ${strict.regressions.length} 条。</p>
${table(
  [
    "运行",
    "来源",
    "样本",
    "已标全",
    "部分标注",
    "答案待核",
    "失败样本",
    "目标机会",
    "已裁决",
    "标准拼写正确率",
    "可接受写法命中率",
    "漏识别率",
    "别名",
    "变体",
    "识错",
    "失败机会",
    "待核机会",
    "插词次数",
    "插词影响句数",
    "插词已裁决句数",
    "插词待核句数",
    "插词失败句数",
  ],
  strict.byVersion.flatMap(({ run, stats, sources }) => [
    totals(run, "全部", stats),
    ...Object.entries(sources).map(([group, value]) => totals(run, group, value)),
  ]),
)}
<h2>逐次术语与插词</h2>
${table(
  ["编号", "运行", "标注覆盖", "类型", "参考片段", "结果", "输出片段或待裁决项"],
  strict.byVersion.flatMap(({ run, rows }) =>
    rows.flatMap((row) => [
      ...row.terms.map((item) => [
        row.id,
        run,
        row.coverage,
        item.role,
        fragment({ ...item, text: item.standard }),
        status(item.status),
        item.alternatives
          ? item.alternatives.map((entry) => `${status(entry.status)} ${fragment(entry.fragment)}`).join(" / ")
          : fragment(item.fragment),
      ]),
      ...row.insertions.fragments.map((item) => [
        row.id,
        run,
        row.coverage,
        "插词",
        "—",
        status(item.status),
        fragment(item),
      ]),
    ]),
  ),
)}
<h2>版本间变化</h2>
${table(
  ["编号", "标准写法", "旧版", "新版", "变化"],
  strict.comparison.flatMap((row) => [
    ...row.changes.map((item) => [
      row.id,
      item.standard,
      `${status(item.before.status)} ${fragment(item.before.fragment)}`,
      `${status(item.after.status)} ${fragment(item.after.fragment)}`,
      item.labels.map(status).join("、"),
    ]),
    ...row.newInsertions.map((item) => [row.id, "—", "—", fragment(item), "新增插词"]),
  ]),
)}
<h2>阶段证据与保护词误改</h2>
${table(
  ["编号", "环节", "保护词", "旧版输出", "新版输出"],
  strict.stageRegressions.map((row) => [
    row.id,
    row.step,
    row.after.standard,
    fragment(row.before.after),
    fragment(row.after.after),
  ]),
)}
${table(
  ["运行", "环节", "误改率", "受影响句数", "待核", "运行失败", "进入时未正确"],
  strict.byVersion.flatMap(({ run, stages }) =>
    Object.entries(stages.protection).map(([step, p]) => [
      run,
      step,
      ratioLabel(p.changed),
      p.affectedSamples,
      p.pending,
      p.failed,
      p.ineligible,
    ]),
  ),
)}
${table(
  ["运行", "计时口径", "有效样本", "P50（毫秒）", "P95（毫秒）"],
  strict.byVersion.flatMap(({ run, stages }) =>
    Object.entries(stages.percentiles).map(([scope, p]) => [run, scope, p.count, p.p50 ?? "—", p.p95 ?? "—"]),
  ),
)}
${table(
  ["运行", "编号", "交付状态", "实际粘贴", "人工可用性", "否定 / 数字 / 意思", "术语首错和修复"],
  strict.byVersion.flatMap(({ run, stages }) =>
    stages.rows.map((row) => [
      run,
      row.id,
      row.delivery,
      row.observed.pasted?.text ?? "未知",
      row.review?.status ?? "未知",
      row.review ? [row.review.negation, row.review.numbers, row.review.meaning].join(" / ") : "未知",
      row.termPaths
        .map(
          (item) =>
            `${item.standard} · ${item.firstError ?? (item.firstObservedError ? `缺前序证据，最早观察到 ${item.firstObservedError}` : "—")} · 修复 ${item.recoveries.join(", ") || "—"}`,
        )
        .join(" / "),
    ]),
  ),
)}
<h2>待核样本</h2>${table(
    ["编号", "原因", "两版有差异"],
    strict.required.map((row) => [row.id, row.reason, row.material ? "是" : "否"]),
  )}`;
}
