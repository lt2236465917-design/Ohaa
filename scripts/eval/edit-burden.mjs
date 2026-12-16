import { termKey } from "../../src/vocabulary/terms.mjs";

const segmenter = new Intl.Segmenter("zh-CN", { granularity: "grapheme" });
const characters = (text) => Array.from(segmenter.segment(text), (part) => part.segment);

// Retain punctuation, case, whitespace, and symbol sequences. Carry a substitution count
// along the minimum-cost path (prefer the diagonal on ties). Space is linear in target length.
export function visibleEdits(original, revision) {
  const a = characters(original),
    b = characters(revision);
  let start = 0,
    m = a.length,
    n = b.length;
  while (start < m && start < n && a[start] === b[start]) start++;
  while (m > start && n > start && a[m - 1] === b[n - 1]) {
    m--;
    n--;
  }
  const costs = Uint32Array.from({ length: n - start + 1 }, (_, i) => i),
    subs = new Uint32Array(costs.length);
  for (let i = start; i < m; i++) {
    let diagonal = costs[0],
      prior = 0;
    costs[0]++;
    for (let j = 1; j < costs.length; j++) {
      const up = costs[j],
        above = subs[j],
        changed = Number(a[i] !== b[j + start - 1]);
      let best = diagonal + changed,
        count = prior + changed;
      if (up + 1 < best) {
        best = up + 1;
        count = above;
      }
      if (costs[j - 1] + 1 < best) {
        best = costs[j - 1] + 1;
        count = subs[j - 1];
      }
      costs[j] = best;
      subs[j] = count;
      diagonal = up;
      prior = above;
    }
  }
  const total = costs.at(-1),
    substitutions = subs.at(-1);
  return {
    total,
    insertions: (total - substitutions + n - m) / 2,
    deletions: (total - substitutions + m - n) / 2,
    substitutions,
  };
}

const count = (rows, test) => rows.filter(test).length;
const rate = (n, total) => (total ? n / total : null);
const tally = (items) => Object.fromEntries([...new Set(items)].map((k) => [k, count(items, (v) => v === k)]));
const outcomes = ["usable", "edit", "retry"];

// Each discordant direction is a binomial proportion. Simultaneous Clopper–Pearson
// bounds (Bonferroni, four tails) stay non-degenerate even with no discordant pairs.
function upper(k, n) {
  if (k === n) return 1;
  let lo = 0,
    hi = 1;
  for (let t = 0; t < 48; t++) {
    const p = (lo + hi) / 2;
    let term = n * Math.log1p(-p),
      cdf = 0;
    for (let j = 0; j <= k; j++) {
      cdf += Math.exp(term);
      term += Math.log((n - j) / (j + 1)) + Math.log(p) - Math.log1p(-p);
    }
    if (cdf > 0.05 / 4) lo = p;
    else hi = p;
  }
  return hi;
}
export function pairedInterval(wins, losses, n) {
  if (!n) return null;
  return { low: 1 - upper(n - wins, n) - upper(losses, n), high: upper(wins, n) + upper(n - losses, n) - 1 };
}

export function reviewEvidence(reviews, versions, terms) {
  const { note, heard, terms: spoken } = reviews[0].blind;
  const confirmed = new Set(
    spoken
      .split(/[，,、\n]/u)
      .map((v) => termKey(v.trim()))
      .filter(Boolean),
  );
  return {
    note,
    heard,
    exposure: terms?.some((word) => confirmed.has(termKey(word))) ?? null,
    sides: reviews.map(({ blind: { outcome, reasons, revision } }, i) => {
      const { text, error } = versions[i];
      const final = outcome === "usable" ? text : revision;
      return {
        outcome,
        reasons,
        confirmed: revision !== null,
        error,
        changes: !error && final !== null ? visibleEdits(text, final) : null,
      };
    }),
  };
}

export function summarizeBurden(rows) {
  const eligible = rows.filter((r) => r.eligible);
  const complete = eligible.filter((r) => r.review.sides.every((c) => c.outcome));
  const pairs = complete.filter((r) => !r.review.sides.some((c) => c.error) && r.values.every(Number.isFinite));
  const n = pairs.length;
  // “改字 → 重说”会让改字比例下降，同时增加了重说。保留每一条去向。
  const transitions = Object.fromEntries(
    outcomes.map((from) => {
      const results = pairs.filter((r) => r.review.sides[0].outcome === from);
      return [
        from,
        Object.fromEntries(outcomes.map((to) => [to, count(results, (r) => r.review.sides[1].outcome === to)])),
      ];
    }),
  );
  const arms = [0, 1].map((i) => {
    const side = pairs.map((r) => r.review.sides[i]);
    const counts = Object.fromEntries(outcomes.map((k) => [k, count(side, (c) => c.outcome === k)]));
    return {
      rated: count(eligible, (r) => r.review.sides[i].outcome),
      counts,
      rates: Object.fromEntries(outcomes.map((k) => [k, rate(counts[k], n)])),
      unconfirmed: count(side, (c) => c.outcome === "edit" && !c.confirmed),
      reasons: tally(side.flatMap((c) => c.reasons)),
    };
  });
  const diff = (kind, good) => {
    const positive = count(
      pairs,
      (r) => r.review.sides[good].outcome === kind && r.review.sides[1 - good].outcome !== kind,
    );
    const negative = count(
      pairs,
      (r) => r.review.sides[1 - good].outcome === kind && r.review.sides[good].outcome !== kind,
    );
    return {
      improved: positive,
      worse: negative,
      tie: n - positive - negative,
      netRate: rate(positive - negative, n),
      interval95: pairedInterval(positive, negative, n),
    };
  };
  const known = pairs.filter((r) => r.review.sides.every((c) => c.changes !== null)),
    k = known.length;
  const components = [0, 1].map((i) =>
    Object.fromEntries(
      ["insertions", "deletions", "substitutions", "total"].map((part) => [
        part,
        k ? known.reduce((sum, r) => sum + r.review.sides[i].changes[part], 0) : null,
      ]),
    ),
  );
  const totals = components.map((c) => c.total);
  const reductions = known.map((r) => r.review.sides[0].changes.total - r.review.sides[1].changes.total);
  const reduction = k ? totals[0] - totals[1] : null;
  return {
    rule: "grapheme-edit-v1",
    sampled: rows.length,
    excluded: rows.length - eligible.length,
    complete: complete.length,
    valid: n,
    missing: eligible.length - complete.length,
    oneSide: count(eligible, (r) => r.review.sides.filter((c) => c.outcome).length === 1),
    failed: count(eligible, (r) => r.review.sides.some((c) => c.error)),
    notes: tally(rows.flatMap((r) => (r.review.note ? [r.review.note] : []))),
    transitions,
    arms,
    usable: diff("usable", 1),
    fewerEditsRequired: diff("edit", 0),
    fewerRetries: diff("retry", 0),
    exposure: rows.some((r) => r.review.exposure !== null)
      ? { confirmed: count(eligible, (r) => r.review.exposure), paired: count(pairs, (r) => r.review.exposure) }
      : null,
    edits: {
      pairs: k,
      coverage: rate(k, n),
      sampleCoverage: rate(k, rows.length),
      components,
      totals,
      means: totals.map((v) => rate(v, k)),
      reduction,
      meanReduction: rate(reduction, k),
      improved: count(reductions, (v) => v > 0),
      worse: count(reductions, (v) => v < 0),
      tie: count(reductions, (v) => v === 0),
      omittedForRetry: count(pairs, (r) => r.review.sides.some((c) => c.outcome === "retry")),
      omittedForUnconfirmed: count(
        pairs,
        (r) => !r.review.sides.some((c) => c.outcome === "retry") && r.review.sides.some((c) => !c.changes),
      ),
    },
  };
}
