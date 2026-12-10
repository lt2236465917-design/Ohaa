import { atoms, decisionBasis, spanKey, validSpan } from "./strict-labels.mjs";
import { alignTerms, insertionGroups } from "./term-alignment.mjs";

const metric = (numerator, denominator) => ({
  numerator,
  denominator,
  rate: denominator ? numerator / denominator : null,
});
const count = (rows, status) => rows.filter((row) => row.status === status).length;
const successful = new Set(["exact", "alias"]);
const outcomes = ["exact", "alias", "variant", "wrong", "omission", "pending", "failed"];

function decisionsFor(answer, text, adjudications) {
  const decisions = {};
  const words = atoms(text);
  for (const item of answer.v2.occurrences) {
    const key = spanKey(item);
    const decision = adjudications?.[key];
    if (!decision || decision.basis !== decisionBasis(answer, item)) continue;
    if (
      decision.span !== null &&
      (!validSpan(decision.span, text) ||
        !words.some((word) => word.start === decision.span.start) ||
        !words.some((word) => word.end === decision.span.end))
    )
      throw Error("人工裁决须选择完整输出片段或标记漏识别");
    decisions[key] = decision;
  }
  return decisions;
}

export function strictRow(answer, row, adjudications) {
  const coverage = answer?.v2?.coverage ?? "unconfirmed";
  const occurrences = answer?.v2?.occurrences ?? [];
  const confirmed = occurrences.filter((item) => item.status === "confirmed");
  const ready = ["complete", "partial"].includes(coverage) && typeof answer.text === "string";
  const result =
    ready && !row.error
      ? alignTerms(answer.text, row.text, occurrences, decisionsFor(answer, row.text, adjudications))
      : { terms: [], extra: [] };
  const aligned = new Map(result.terms.map((item) => [spanKey(item), item]));
  const insertionVerdicts = adjudications?.$insertions;
  const eligible = coverage === "complete" && confirmed.length === occurrences.length;
  const extra = insertionGroups(
    row.text,
    result.extra,
    eligible && insertionVerdicts?.basis === answer?.text ? (insertionVerdicts?.choices ?? {}) : {},
  );

  return {
    coverage,
    terms: occurrences.map((item) => ({
      ...(aligned.get(spanKey(item)) ?? item),
      status: item.status === "draft" ? "pending" : row.error ? "failed" : aligned.get(spanKey(item)).status,
    })),
    insertions: {
      status: row.error
        ? "failed"
        : eligible
          ? extra.some((item) => item.status === "pending")
            ? "pending"
            : "judged"
          : "pending",
      fragments: extra.map((item) => (eligible ? item : { ...item, status: "pending" })),
    },
  };
}

export function protectionFor(answer, before, after) {
  const protectedItems = answer?.v2?.occurrences.filter((item) => item.role === "protect") ?? [];
  if (!protectedItems.length) return [];
  if (!before || !after || before.error || after.error)
    return protectedItems.map((item) => ({ ...item, status: before?.error || after?.error ? "failed" : "pending" }));
  const initial = alignTerms(answer.text, before.text, answer.v2.occurrences);
  const opportunities = initial.terms.filter((item) => item.role === "protect");
  const correctlyEntered = opportunities.filter(
    (item, i) => item.status === "exact" && protectedItems[i].status === "confirmed",
  );
  const spans = correctlyEntered.map((item) => ({
    ...item,
    start: item.fragment.start,
    end: item.fragment.end,
    aliases: [],
  }));
  const output = alignTerms(before.text, after.text, spans).terms;
  const byPosition = new Map(correctlyEntered.map((item, i) => [spanKey(item), output[i]]));
  return opportunities.map((item, i) => {
    const next = byPosition.get(spanKey(item));
    return {
      ...protectedItems[i],
      before: item.fragment,
      after: next?.fragment,
      ...(next?.alternatives ? { alternatives: next.alternatives } : {}),
      status:
        protectedItems[i].status === "draft" || item.status === "pending" || next?.status === "pending"
          ? "pending"
          : !next
            ? "ineligible"
            : next.status === "exact"
              ? "kept"
              : "changed",
    };
  });
}

export function strictStats(rows) {
  const targets = rows.flatMap((row) => row.terms.filter((item) => item.role === "target"));
  const counts = Object.fromEntries(outcomes.map((status) => [status, count(targets, status)]));
  const judged = targets.length - counts.failed - counts.pending;
  const eligibleInsertions = rows.filter((row) => row.insertions.status === "judged");
  const insertionCount = (row) => count(row.insertions.fragments, "inserted");
  const relevant = rows.filter((row) => ["complete", "partial"].includes(row.coverage));
  return {
    samples: {
      total: rows.length,
      complete: rows.filter((row) => row.coverage === "complete").length,
      partial: rows.filter((row) => row.coverage === "partial").length,
      pending: rows.length - relevant.length,
      failed: rows.filter((row) => row.error).length,
    },
    targetOpportunities: targets.length,
    targetJudged: judged,
    targetCounts: counts,
    exact: metric(counts.exact, judged),
    acceptable: metric(counts.exact + counts.alias, judged),
    omission: metric(counts.omission, judged),
    insertions: {
      judgedSamples: eligibleInsertions.length,
      pendingSamples: rows.filter((row) => row.insertions.status === "pending").length,
      failedSamples: rows.filter((row) => row.insertions.status === "failed").length,
      occurrences: rows.reduce((sum, row) => sum + insertionCount(row), 0),
      affectedSamples: rows.filter((row) => insertionCount(row) > 0).length,
    },
  };
}

export function protectionStats(rows) {
  const items = rows.flat();
  const changed = count(items, "changed");
  const kept = count(items, "kept");
  return {
    opportunities: changed + kept,
    total: items.length,
    changed: metric(changed, changed + kept),
    affectedSamples: rows.filter((items) => count(items, "changed")).length,
    pending: count(items, "pending"),
    failed: count(items, "failed"),
    ineligible: count(items, "ineligible"),
  };
}

export function strictChanges(before, after) {
  const olds = new Map(before.terms.map((item) => [spanKey(item), item]));
  return after.terms.flatMap((item) => {
    const old = olds.get(spanKey(item));
    if (!old || [old.status, item.status].some((status) => ["pending", "failed"].includes(status))) return [];
    const labels = [];
    if (item.status === "exact" && old.status !== "exact") labels.push("spellingRepair");
    if (old.status === "exact" && item.status !== "exact") labels.push("spellingRegression");
    if (successful.has(item.status) && !successful.has(old.status)) labels.push("repair");
    if (successful.has(old.status) && !successful.has(item.status)) labels.push("regression");
    if (!labels.length) return [];
    return [
      { start: item.start, end: item.end, standard: item.standard, role: item.role, before: old, after: item, labels },
    ];
  });
}

export function strictPending(row) {
  return (
    row.coverage !== "complete" ||
    row.terms.some((item) => item.status === "pending") ||
    row.insertions.status === "pending"
  );
}
