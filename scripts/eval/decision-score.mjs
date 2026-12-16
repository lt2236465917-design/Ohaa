import { blindRubric } from "./blind-rubric.mjs";
import { distribution } from "./dashboard.mjs";
import { reviewEvidence, summarizeBurden } from "./edit-burden.mjs";
import { evaluateRuns } from "./report.mjs";
import { change, stats } from "./score.mjs";
import { orderedEcho } from "./vocabulary-echo.mjs";

export const metrics = {
  exact: "整句匹配率",
  terms: "目标词全部拼对的句子占比",
  usable: "成品可直接用率",
  latency: "配对耗时 P95",
};
const semantic = { numbers: "数字", negation: "否定", meaning: "原意" };
const { reasons } = blindRubric();
const count = (rows, fn) => rows.filter(fn).length;

// Two-sided exact sign test. The unit is an utterance, even if a term occurs several times.
export function signTest(wins, losses) {
  const n = wins + losses;
  if (!n) return null;
  const small = Math.min(wins, losses);
  let logMass = -n * Math.LN2,
    sum = 0;
  for (let i = 0; i <= small; i++) {
    sum += Math.exp(logMass);
    logMass += Math.log((n - i) / (i + 1));
  }
  return Math.min(1, 2 * sum);
}

// Resample complete utterance pairs together. A sign test concerns direction, not the size of a tail change.
function tailGainRange(rows) {
  const timed = rows.filter((r) => r.times.every(Number.isFinite));
  if (timed.length < 2) return null;
  const n = timed.length;
  const gains = [];
  let state = 0x0aa5eedd;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const k = Math.ceil(0.95 * n) - 1;
  const a = new Float64Array(n),
    b = new Float64Array(n);
  for (let i = 0; i < 2000; i++) {
    for (let j = 0; j < n; j++) {
      const { times } = timed[Math.floor(next() * n)];
      a[j] = times[0];
      b[j] = times[1];
    }
    gains.push(a.sort()[k] - b.sort()[k]);
  }
  gains.sort((x, y) => x - y);
  return { low: gains[49], high: gains[1949], resamples: gains.length };
}

function latencyOf(rows) {
  const pairs = rows.filter((r) => r.times.every(Number.isFinite));
  const [before, after] = [0, 1].map((i) => distribution(pairs.map((r) => r.times[i])));
  return {
    count: pairs.length,
    before,
    after,
    deltaP95: pairs.length ? after.p95 - before.p95 : null,
    pairedDelta: distribution(pairs.map((r) => r.times[1] - r.times[0])),
  };
}

export function pairedStats(rows, metric) {
  const latency = latencyOf(rows);
  const eligible = rows.filter((r) => r.eligible);
  const judged = eligible.filter((r) => r.values.every(Number.isFinite));
  const wins = count(judged, (r) => r.direction > 0);
  const losses = count(judged, (r) => r.direction < 0);
  const total = judged.length;
  const score = (index) => (total ? judged.reduce((acc, r) => acc + r.values[index], 0) / total : null);
  const timing = metric === "latency";
  const before = timing ? latency.before.p95 : score(0);
  const after = timing ? latency.after.p95 : score(1);
  return {
    total: rows.length,
    eligible: eligible.length,
    paired: total,
    pending: eligible.length - total,
    wins,
    losses,
    ties: total - wins - losses,
    bothCorrect: timing ? null : count(judged, (r) => r.values.every(Boolean)),
    bothWrong: timing ? null : count(judged, (r) => r.values.every((v) => v === 0)),
    before,
    after,
    gain: total ? (timing ? before - after : (wins - losses) / total) : null,
    signP: signTest(wins, losses),
    latency,
    changed: count(rows, (r) => r.changed),
    blocked: count(rows, (r) => r.harms.length),
    unresolved: count(rows, (r) => r.pending.length),
    retried: [0, 1].map((i) => rows.reduce((n, r) => n + r.retried[i], 0)),
    retryMs: [0, 1].map((i) => rows.reduce((sum, r) => sum + r.retryMs[i], 0)),
    readBack: [0, 1].map((i) => count(rows, (r) => r.paste[i] === "verified")),
    echo: [0, 1].map((i) => ({
      checked: count(rows, (r) => r.echo?.[i] !== undefined),
      detected: count(rows, (r) => r.echo?.[i]),
    })),
    silence: {
      confirmed: count(rows, (r) => r.silent),
      outputs: [0, 1].map((i) => count(rows, (r) => r.silent && r.emitted[i])),
    },
  };
}

function checkPaste(row) {
  const e = row.evidence;
  if (!e) return "unknown";
  if (e.pasteCount > 1) return "duplicate";
  if (e.texts?.pasted && e.texts.pasted.text !== row.text) return "mismatch";
  if (["failed", "copied", "cancelled"].includes(e.delivery)) return e.delivery;
  if (row.text && e.pasteCount === 0) return "failed";
  if (!row.text && e.pasteCount > 0) return "mismatch";
  if (e.verifiedBy === "test-field" && e.pasteCount !== 1) return "unknown";
  if (e.texts?.pasted && e.texts.pasted.source !== "simulated") return "verified";
  return "unknown";
}

function signatures(text) {
  const normalized = text.normalize("NFKC").toLowerCase();
  return {
    numbers: (
      normalized.match(
        /(?:百分之|千分之)?[+\-负]?(?:\d+(?:[.,:]\d+)*|[零〇一二两三四五六七八九十百千万亿]+(?:点[零一二三四五六七八九]+)?)(?:%|万|亿|元|年|月|日|倍|小时|分钟|秒)?/gu,
      ) ?? []
    ).join("|"),
    negation: (
      normalized.match(/不要|没有|不用|禁止|不能|不是|别|未|不|无|没|\b(?:not|never|no)\b|n['’]t\b/gu) ?? []
    ).join("|"),
  };
}

function usable(review) {
  if (!review || review.status === "unknown") return null;
  if (review.status === "needs-edit" || Object.keys(semantic).some((k) => review[k] === "changed")) return 0;
  return Object.keys(semantic).some((k) => review[k] === "unknown") ? null : 1;
}

function targets(row) {
  const items = row.terms.filter((item) => item.role === "target");
  return !items.length || items.some((item) => ["pending", "failed"].includes(item.status))
    ? null
    : Number(items.every((item) => item.status === "exact"));
}

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

// Do not classify language from the recognizer's own output. No transcript means no language slice.
function profile(rows, labels) {
  const groups = new Map();
  for (const r of rows) {
    const answer = labels.answers[r.id];
    if (r.edits[1] == null || answer.silent) continue;
    const latin = /\p{Script=Latin}/u.test(answer.text);
    const han = /\p{Script=Han}/u.test(answer.text);
    const language = latin ? (han ? "中英混说" : "含拉丁字母") : han ? "中文" : "其他";
    const duration =
      !Number.isFinite(r.duration) || r.duration < 0
        ? "时长未知"
        : r.duration <= 2
          ? "≤ 2 秒"
          : r.duration < 15
            ? "2–15 秒"
            : "≥ 15 秒";
    for (const name of [duration, language]) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }
  }
  return [...groups.entries()]
    .map(([label, items]) => {
      const errors = items.filter((r) => r.edits[1] > 0).sort((a, b) => b.edits[1] - a.edits[1]);
      return {
        label,
        confirmed: items.length,
        affected: errors.length,
        ids: errors.map((r) => r.id),
        edits: [0, 1].map((i) => items.reduce((n, r) => n + r.edits[i], 0)),
      };
    })
    .sort((a, b) => b.edits[1] - a.edits[1]);
}

export function assessSet({
  data,
  runs,
  ids,
  labels,
  judgments,
  key,
  ratings,
  policy,
  dictionaries = [],
  learnedTerms = null,
}) {
  const { metric, strict: requireStrict } = policy;
  const { sets, legacyLabels, strict, regressions } = evaluateRuns({ data, runs, ids, labels, judgments, key });
  const outputs = runs.map((r) => byId(r.rows));
  const stageScores = strict.byVersion.map((v) => byId(v.stages.rows));
  const comparisons = byId(strict.comparison);
  const required = byId(strict.required);
  const final = runs[0].stage === "final";
  const rows = data.cases.map(({ id, duration, sources }, i) => {
    const [a, b] = sets.map((s) => s[i]);
    const versions = outputs.map((s) => s.get(id));
    const spoken = labels.answers[id];
    const reviews = ratings.map((r) => r?.[id]);
    const review = reviews.every((r) => r?.blind) ? reviewEvidence(reviews, versions, learnedTerms) : null;
    const silent =
      review?.note === "silent" ||
      (spoken?.silent === true && spoken.v2?.coverage !== "unclear" && !spoken.intended?.text);
    const emitted = versions.map((r) => Boolean(r.text.trim() || r.evidence?.pasteCount > 0));
    const rated = strict.byVersion.map((v) => v.rows[i]);
    const [oldReview, newReview] = reviews;
    const paste = versions.map(checkPaste);
    const usability = reviews.map((review, arm) => {
      // Instrumentation and delivery failures must never stand in for a human vote.
      if (review?.blind && (!review.blind.outcome || versions[arm].error)) return null;
      if (versions[arm].error || (silent && emitted[arm]) || !["verified", "unknown"].includes(paste[arm])) return 0;
      return usable(review);
    });
    const reference = legacyLabels.answers[id];
    const changed = a.error !== b.error || a.text !== b.text;
    const legacy = change(a, b);
    const harms = [],
      gains = [],
      pending = [],
      remaining = [];
    const unstable = versions.some((r) => r.unstable);
    const echo = versions.map((version, arm) => {
      const words = dictionaries[arm];
      if (!words || version.error) return undefined;
      if (runs[arm].strategy?.dynamic && duration <= 2) return null;
      const match = orderedEcho(version.text, words);
      if (match && reference && orderedEcho(reference.text, words)) return null;
      return match;
    });
    if (echo[1]) {
      remaining.push("疑似词典复述");
      if (echo[0] === null && a.edits != null && b.edits > a.edits) harms.push("新增有序词典复述");
      else if (!reference && usability[1] !== 1) pending.push("需回听确认是否朗读了词表");
    }
    if (echo[0] && echo[1] === null && b.edits != null && b.edits < a.edits) gains.push("词典复述消失且编辑数下降");
    if (unstable) pending.push("同版重复重放不一致");
    if (versions[1].attempts?.some((a) => a.pasteProblem)) harms.push("重放交付异常");
    if (b.error) harms.push("候选运行失败");
    if (a.error && !b.error) gains.push("恢复运行");
    if (regressions.includes(id) && !b.error) {
      if (!a.silent && b.empty && !a.empty) harms.push("有声输出变空");
      else if (a.silent && !b.empty) harms.push("无内容误输出");
      else if (a.correct) harms.push("原本匹配变错");
      else if (b.edits > a.edits) harms.push("字符编辑数增加");
      if (b.missed.some((t) => !a.missed.includes(t))) harms.push("新增术语遗漏");
    }
    if (["修复", "改善"].includes(legacy)) gains.push(legacy === "修复" ? "整句恢复匹配" : "编辑或术语改善");
    if (b.correct === false && !b.error)
      remaining.push(
        b.silent ? "无内容误输出" : b.empty ? "有声空白" : b.missed.length ? "术语遗漏" : "与参考文本不符",
      );
    const comparison = comparisons.get(id);
    if (strict.strictRegressions.includes(id))
      harms.push(comparison?.newInsertions.length ? "新增插词" : "逐次术语或保护词退步");
    if (comparison?.changes.some((item) => item.labels.some((label) => /repair$/i.test(label))))
      gains.push("逐次术语修复");
    if (required.has(id) && (metric === "terms" || requireStrict || (reference?.v2 && changed)))
      pending.push(required.get(id).reason);
    if (rated[1].terms.some((t) => ["variant", "wrong", "omission"].includes(t.status)))
      remaining.push("严格拼写未通过");
    if (rated[1].insertions.fragments.some((item) => item.status === "inserted")) remaining.push("术语插入");
    if (final) {
      // A verified no-content recording must not insert text, even without a separate polished reference.
      if (silent && emitted[1]) {
        remaining.push("无内容误输出");
        if (!emitted[0]) harms.push(versions[1].evidence?.pasteCount > 0 ? "无内容新增误粘贴" : "无内容新增误输出");
      }
      if (silent && emitted[0] && !emitted[1] && !b.error) gains.push("消除无内容误输出");
      const failures = {
        duplicate: "重复粘贴",
        mismatch: "回读与交付不符",
        failed: "粘贴失败",
        copied: "仅复制",
        cancelled: "取消交付",
      };
      if (failures[paste[1]] && (paste[1] !== paste[0] || ["duplicate", "mismatch", "failed"].includes(paste[1])))
        harms.push(failures[paste[1]]);
      if (metric === "usable" && !["unknown", "verified"].includes(paste[1]) && !harms.includes(failures[paste[1]]))
        pending.push("需确认交付结果");
      if (
        b.text &&
        paste[1] === "unknown" &&
        (paste[0] === "verified" || metric === "usable" || versions[1].evidence?.verifiedBy === "test-field")
      )
        pending.push("缺少候选粘贴回读");
      if (metric === "usable" && a.text && paste[0] === "unknown") pending.push("缺少基线粘贴回读");
      if (review) {
        const [before, after] = review.sides;
        if (after.outcome === "retry" && before.outcome && before.outcome !== "retry") harms.push("新增需要重说");
        for (const key of ["term", "correction", "tail", "echo", "insertion"]) {
          if (!after.reasons.includes(key)) continue;
          remaining.push(reasons[key]);
          if (before.outcome && !before.reasons.includes(key)) harms.push(`候选新增风险 · ${reasons[key]}`);
        }
      }
      if (usability[0] === 1 && usability[1] === 0)
        harms.push(newReview?.blind?.outcome === "retry" ? "可用变为需要重说" : "可用变为需要改字");
      if (usability[0] === 0 && usability[1] === 1) gains.push("恢复直接可用");
      if (usability[1] === 0) remaining.push(newReview?.blind?.outcome === "retry" ? "成品需要重说" : "成品需要修改");
      for (const [k, label] of Object.entries(semantic)) {
        if (newReview?.[k] === "changed") {
          remaining.push(`${label}改变`);
          harms.push(oldReview?.[k] === "preserved" ? `新增${label}错误` : `候选${label}错误`);
        }
      }
    }
    if (changed && !b.error) {
      if (a.correct === undefined && (!final || usability.includes(null))) pending.push("差异缺少配对判断");
      const [prior, next, expected] = [a.text, b.text, reference?.text ?? ""].map(signatures);
      for (const k of ["numbers", "negation"]) {
        if (
          prior[k] !== next[k] &&
          (!reference || next[k] !== expected[k]) &&
          !["changed", "preserved", "not-applicable"].includes(newReview?.[k])
        )
          pending.push(`核对${semantic[k]}变化`);
      }
    }
    const times = versions.map((r) => {
      const value = final ? r.evidence?.latency?.stopToDelivery : r.ms;
      return r.error || !Number.isFinite(value) ? null : value;
    });
    const eligible =
      review?.note !== "ineligible" && (metric !== "terms" || rated[0].terms.some((t) => t.role === "target"));
    const values =
      metric === "usable"
        ? usability
        : metric === "terms"
          ? rated.map(targets)
          : metric === "latency"
            ? times
            : [a, b].map((r) => (r.correct === undefined ? null : Number(r.correct)));
    const direction = values.every(Number.isFinite)
      ? Math.sign(values[1] - values[0]) * (metric === "latency" ? -1 : 1)
      : null;
    if (eligible && direction === null)
      pending.push(
        metric === "usable"
          ? "待评成品"
          : metric === "latency"
            ? "缺配对计时"
            : metric === "terms"
              ? "术语未裁决"
              : "缺人工答案",
      );
    const observed = stageScores[1].get(id);
    return {
      id,
      group: a.group,
      duration,
      sources: sources ?? [],
      changed,
      silent,
      emitted,
      unstable,
      echo,
      deliveryChanged: final && paste[0] !== paste[1],
      legacy,
      eligible,
      values,
      direction,
      times,
      paste,
      usability,
      ...(review ? { review } : {}),
      reason: newReview?.reason ?? null,
      retried: versions.map((r) =>
        r.attempts ? count(r.attempts, (a) => a.retried) : Number(r.candidate?.attempted === true),
      ),
      retryMs: versions.map((r) =>
        r.attempts ? r.attempts.reduce((n, a) => n + a.extraMs, 0) : (r.candidate?.extraMs ?? 0),
      ),
      harms: [...new Set(harms)],
      gains: [...new Set(gains)],
      pending: [...new Set(pending)],
      remaining: [...new Set(remaining)],
      firstErrors: [...new Set(observed.termPaths.map((t) => t.firstError).filter(Boolean))],
      termChanges:
        comparison?.changes.map((t) => ({
          standard: t.standard,
          start: t.start,
          from: t.before.status,
          to: t.after.status,
        })) ?? [],
      edits: [a.edits ?? null, b.edits ?? null],
    };
  });
  const primary = data.sampling ? rows.filter((r) => r.sources.includes("random")) : rows;
  const slices = {};
  const slice = (name, subset) => {
    if (subset.length) slices[name] = pairedStats(subset, metric);
  };
  if (data.sampling)
    slice(
      "问题组（可重合）",
      rows.filter((r) => r.sources.includes("issue")),
    );
  for (const group of new Set(primary.map((r) => r.group)))
    slice(
      group,
      primary.filter((r) => r.group === group),
    );
  const summary = pairedStats(primary, metric);
  if (metric === "usable" && primary.length && primary.every((r) => r.review))
    summary.burden = summarizeBurden(primary);
  if (metric === "latency") summary.latency.gainRange = tailGainRange(primary);
  return {
    summary,
    profile: profile(primary, legacyLabels),
    slices,
    rows,
    legacy: sets.map((set) => stats(set.filter((_, i) => !data.sampling || data.cases[i].sources.includes("random")))),
    strict: {
      rule: strict.rule,
      pending: strict.required.length,
      stats: strict.byVersion.map((v) => (data.sampling ? v.sources.random : v.stats)),
    },
    labelsHash: strict.labelsHash,
    judgmentsHash: strict.adjudicationHash,
    runHashes: strict.runHashes,
  };
}
