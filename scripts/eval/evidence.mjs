import { protectionFor, protectionStats, strictRow, strictStats } from "./strict-score.mjs";

export const phases = ["asr", "polisherRaw", "polished", "delivered", "pasted"];
export const deliveryStates = ["pasted", "copied", "cancelled", "failed", "unknown"];
export const evidenceSources = ["observed", "historical", "replay", "simulated", "user"];
const latencyKeys = ["stopToDelivery", "shortcutEstimate", "serverProcessing"];
const judgments = ["usable", "needs-edit", "unknown"];
const preservation = ["preserved", "changed", "unknown", "not-applicable"];

export function validEvidence(evidence, row, stage) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return false;
  const { texts = {}, delivery = "unknown", verifiedBy, latency = {} } = evidence;
  if (
    !texts ||
    Array.isArray(texts) ||
    typeof texts !== "object" ||
    !latency ||
    Array.isArray(latency) ||
    typeof latency !== "object" ||
    !deliveryStates.includes(delivery) ||
    !Object.entries(texts).every(
      ([phase, value]) =>
        phases.includes(phase) &&
        value &&
        typeof value.text === "string" &&
        typeof value.error === "boolean" &&
        (!value.error || value.text === "") &&
        (value.source === undefined || evidenceSources.includes(value.source)),
    ) ||
    !Object.entries(latency).every(([key, value]) => latencyKeys.includes(key) && Number.isFinite(value) && value >= 0)
  )
    return false;
  if (texts.pasted && (delivery !== "pasted" || !["test-field", "user"].includes(verifiedBy) || texts.pasted.error))
    return false;
  if (verifiedBy !== undefined && !texts.pasted && !(verifiedBy === "test-field" && evidence.pasteCount === 0))
    return false;
  if (
    evidence.pasteCount !== undefined &&
    (verifiedBy !== "test-field" ||
      !Number.isInteger(evidence.pasteCount) ||
      evidence.pasteCount < 0 ||
      (delivery === "pasted" && evidence.pasteCount === 0) ||
      (delivery !== "pasted" && evidence.pasteCount > 0))
  )
    return false;
  if (
    evidence.capture !== undefined &&
    (evidence.capture?.source !== "controlled-capture" || typeof evidence.capture.tailPreserved !== "boolean")
  )
    return false;
  const own = texts[stage === "final" ? "delivered" : stage];
  return !own || (own.text === row.text && own.error === row.error);
}

export function validIntended(intended) {
  return (
    intended &&
    judgments.includes(intended.status) &&
    ["negation", "numbers", "meaning"].every((key) => preservation.includes(intended[key])) &&
    (intended.reason === undefined || typeof intended.reason === "string")
  );
}

export function stageReport(run, labels, reviewedUse = {}, adjudications = {}) {
  const mainPhase = run.stage === "asr" ? "asr" : "delivered";
  const rows = run.rows.map((row) => {
    const answer = labels.answers[row.id];
    const { texts = {}, delivery = "unknown", verifiedBy, latency = {} } = row.evidence ?? {};
    const observed = { ...texts };
    if (run.stage === "asr") observed.asr ??= { text: row.text, error: row.error };
    if (["final", "history"].includes(run.stage))
      observed.delivered ??= {
        text: row.text,
        error: row.error,
        ...(run.stage === "history" ? { source: "historical" } : {}),
      };
    const scores = Object.fromEntries(
      Object.entries(observed).map(([phase, value]) => [
        phase,
        {
          error: value.error,
          ...strictRow(
            phase === "asr" ? answer : answer?.intended,
            value,
            phase === mainPhase ? adjudications[row.id] : undefined,
          ),
        },
      ]),
    );
    const protection = {
      polishing: protectionFor(answer?.intended, observed.asr, observed.polisherRaw ?? observed.polished),
      ...(observed.polisherRaw
        ? { cleaning: protectionFor(answer?.intended, observed.polisherRaw, observed.polished) }
        : {}),
      personalCorrection: protectionFor(answer?.intended, observed.polished, observed.delivered),
      paste: protectionFor(answer?.intended, observed.delivered, observed.pasted),
    };
    const anchors = answer?.v2?.occurrences.filter((item) => item.status === "confirmed") ?? [];
    // Link the same mention across the two references only with an explicit, validated position.
    const termPaths = anchors.map((item) => {
      const intended = answer.intended?.v2?.occurrences.find((other) => other.spokenStart === item.start);
      const trace = phases
        .filter((phase) => phase !== "polisherRaw" || observed.polisherRaw)
        .map((phase) => {
          const position = phase === "asr" ? item.start : intended?.start;
          const occurrence = scores[phase]?.terms.find((term) => term.start === position);
          return {
            phase,
            status: occurrence?.status ?? "unknown",
            fragment: occurrence?.fragment ?? null,
            source: observed[phase]?.source ?? null,
          };
        });
      const good = (status) => status === "exact" || status === "alias";
      const bad = (status) => ["wrong", "variant", "omission"].includes(status);
      const firstError = trace.findIndex((entry) => bad(entry.status));
      return {
        standard: item.standard,
        start: item.start,
        trace,
        firstObservedError: trace[firstError]?.phase ?? null,
        firstError:
          firstError >= 0 && trace.slice(0, firstError).every((entry) => good(entry.status))
            ? trace[firstError].phase
            : null,
        recoveries: trace
          .filter((entry, i) => i > 0 && bad(trace[i - 1].status) && good(entry.status))
          .map((entry) => entry.phase),
      };
    });
    const review = reviewedUse[row.id] ?? null;
    return { id: row.id, delivery, verifiedBy, observed, scores, protection, termPaths, review, latency };
  });
  const percentiles = Object.fromEntries(
    latencyKeys.map((key) => {
      const values = rows
        .map((row) => row.latency[key])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const p = (q) => values[Math.ceil(q * values.length) - 1] ?? null;
      return [key, { count: values.length, p50: p(0.5), p95: p(0.95) }];
    }),
  );
  return {
    coverage: Object.fromEntries(phases.map((phase) => [phase, rows.filter((row) => row.observed[phase]).length])),
    delivery: Object.fromEntries(
      deliveryStates.map((state) => [state, rows.filter((row) => row.delivery === state).length]),
    ),
    pasteTextUnknown: rows.filter((row) => !row.observed.pasted).length,
    usable: Object.fromEntries(
      judgments.map((value) => [value, rows.filter((row) => (row.review?.status ?? "unknown") === value).length]),
    ),
    metrics: Object.fromEntries(
      phases.map((phase) => [
        phase,
        strictStats(rows.flatMap((row) => (row.scores[phase] ? [row.scores[phase]] : []))),
      ]),
    ),
    protection: Object.fromEntries(
      [...new Set(rows.flatMap((row) => Object.keys(row.protection)))].map((step) => [
        step,
        protectionStats(rows.map((row) => row.protection[step] ?? [])),
      ]),
    ),
    percentiles,
    rows,
  };
}
