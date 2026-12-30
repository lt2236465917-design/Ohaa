import { Converter } from "opencc-js/t2cn";
import { visibleEdits } from "../edit-burden.mjs";
import { containsTerm } from "../labels.mjs";
import { distance, validate } from "../score.mjs";
import { atoms, latin } from "../strict-labels.mjs";
import { protectionFor, protectionStats, strictRow, strictStats } from "../strict-score.mjs";

const toSimplified = Converter({ from: "t", to: "cn" });
const count = (rows, test) => rows.filter(test).length;
const sum = (rows, get) => rows.reduce((n, row) => n + get(row), 0);
const ratio = (n, d) => (d ? n / d : null);
const metric = (numerator, denominator) => ({ numerator, denominator, rate: ratio(numerator, denominator) });
const confirmed = (answer) => Boolean(answer && answer.v2?.coverage !== "unclear");
const emptyLabels = (data) => ({ dataset: data.dataset, answers: {} });
const focusTerms = ["Ohaa", "Orca", "Antigravity", "agent harness"];

function nameChecks(reference, output) {
  const expected = focusTerms.filter((term) => containsTerm(reference, term));
  const heard = focusTerms.filter((term) => containsTerm(output, term));
  const both = (list) => list.includes("Ohaa") && list.includes("Orca");
  if (both(expected)) expected.push("Ohaa + Orca");
  if (both(heard)) heard.push("Ohaa + Orca");
  return { expected, heard };
}

// Use the same answer, term span and spokenStart validation as "eval report".
export function validateReferences(data, labels = emptyLabels(data)) {
  if (!data?.dataset || typeof data.dataset !== "string" || !Array.isArray(data.cases) || !data.cases.length)
    throw Error("缺少有效的评测集");
  if (!labels || data.cases.some(({ id }) => typeof id !== "string" || !/^\d{3,}$/.test(id)))
    throw Error("请检查评测集编号和人工答案");
  const rows = data.cases.map(({ id }) => ({ id, text: "", error: false }));
  validate(data, { dataset: data.dataset, rows }, labels);
  const answers = Object.values(labels.answers);
  const asrCount = count(answers, confirmed);
  const finalCount = count(answers, (a) => confirmed(a) && confirmed(a.intended));
  return {
    total: rows.length,
    asrCount,
    finalCount,
    missingAsr: rows.length - asrCount,
    missingFinal: rows.length - finalCount,
    unclear: count(answers, (a) => !confirmed(a)),
  };
}

// The language slice belongs to the reference. Count the entire hypothesis, including
// insertions in the wrong language. Roman tokens retain internal symbols (C++, Node.js, M2).
function unitErrors(reference, output) {
  const units = (text) => atoms(text).map((word) => word.value);
  const a = units(reference);
  const b = units(output);
  const han = /\p{Script=Han}/u.test(reference);
  const language = latin(reference) ? (han ? "mer" : "wer") : han ? "cer" : "other";
  const fold = (words) => words.map((word) => word.toLowerCase());
  const chars = (words) => Array.from(words.join("").toLowerCase());
  const expected = language === "cer" ? chars(a) : fold(a);
  const actual = language === "cer" ? chars(b) : fold(b);
  const numeric = (words) => words.filter((word) => /\p{N}/u.test(word));
  return {
    language,
    units: expected.length,
    edits: distance(expected, actual),
    caseEdits: distance(a, b),
    caseUnits: a.length,
    numbers: numeric(a).length,
    numberEdits: distance(numeric(a), numeric(b)),
  };
}

function stageRow(answer, text, error, final = false) {
  const blank = !error && !text.trim();
  if (!confirmed(answer)) return { error, blank };
  const ref = answer.text.normalize("NFKC");
  const output = error ? "" : text.normalize("NFKC");
  const normalized = toSimplified(ref);
  const value = toSimplified(output);
  const original = unitErrors(ref, output);
  const units = ref === normalized && output === value ? original : unitErrors(normalized, value);
  const edits = final ? visibleEdits(value, normalized) : null;
  const correct = !error && (answer.silent ? blank : units.edits === 0);
  // One recording gets one vote. Final references include punctuation, spaces and case.
  const referenceSize = final ? visibleEdits("", normalized).total : units.caseUnits;
  const difference = final ? edits.total : units.caseEdits;
  const similarity =
    error || answer.silent || !referenceSize ? Number(correct) : Math.max(0, 1 - difference / referenceSize);
  return {
    blank,
    error,
    correct,
    silent: answer.silent,
    similarity,
    units,
    original,
    edits,
    terms: answer.terms.length,
    hits: count(answer.terms, (term) => !error && containsTerm(text, term)),
    names: nameChecks(ref, output),
    strict: { error, ...strictRow(answer, { text: error ? "" : text, error }) },
  };
}

function errorRates(rows, field) {
  const parts = rows.filter((r) => !r.silent).map((r) => r[field]);
  const counts = {};
  const rate = (key) => {
    const applicable = parts.filter((part) => part.language === key);
    const result = metric(
      sum(applicable, (p) => p.edits),
      sum(applicable, (p) => p.units),
    );
    counts[key] = { ...result, samples: applicable.length };
    return result.rate;
  };
  return { cer: rate("cer"), wer: rate("wer"), mer: rate("mer"), counts };
}

function summarize(rows, full = false) {
  const labeled = rows.filter((row) => row.units);
  const speech = labeled.filter((r) => !r.silent);
  const silence = labeled.filter((r) => r.silent);
  const exact = metric(
    count(labeled, (r) => r.correct),
    labeled.length,
  );
  const missing = metric(
    count(speech, (r) => r.blank),
    speech.length,
  );
  const falseSpeech = metric(
    count(silence, (r) => !r.error && !r.blank),
    silence.length,
  );
  const base = {
    total: rows.length,
    confirmed: labeled.length,
    failed: count(rows, (r) => r.error),
    blank: count(rows, (r) => r.blank),
    score: ratio(100 * sum(labeled, (r) => r.similarity), labeled.length),
    ...errorRates(labeled, "units"),
    original: errorRates(labeled, "original"),
    exact: exact.rate,
    missing: missing.rate,
    falseSpeech: falseSpeech.rate,
  };
  if (!full) return base;
  const digits = speech.filter((r) => r.units.numbers);
  const latinRows = speech.filter((r) => ["wer", "mer"].includes(r.units.language));
  const details = {
    names: Object.fromEntries(
      [...focusTerms, "Ohaa + Orca"].map((term) => {
        const expected = labeled.filter((row) => row.names.expected.includes(term));
        return [
          term,
          {
            hit: metric(
              count(expected, (row) => row.names.heard.includes(term)),
              expected.length,
            ),
            added: count(labeled, (row) => !row.names.expected.includes(term) && row.names.heard.includes(term)),
          },
        ];
      }),
    ),
    exact,
    missing,
    falseSpeech,
    terms: metric(
      sum(speech, (r) => r.hits),
      sum(speech, (r) => r.terms),
    ),
    caseSensitiveExact: metric(
      count(latinRows, (r) => r.units.caseEdits === 0),
      latinRows.length,
    ),
    caseOnlyMismatch: count(latinRows, (r) => r.correct && r.units.caseEdits > 0),
    numbersAndModels: metric(
      count(digits, (r) => r.units.numberEdits === 0),
      digits.length,
    ),
    unexpectedNumbers: count(labeled, (r) => !r.units.numbers && r.units.numberEdits > 0),
  };
  return { ...base, details, strict: strictStats(labeled.map((r) => r.strict)) };
}

// Keep intentional rewrites (filler removal, number formatting) out of ASR repair counts.
// Compute visible edits against the same intended reference, even for intentional rewrites.
function changes(rows) {
  const paired = rows.filter((r) => r.change);
  const same = paired.filter((r) => r.change.comparable);
  const correct = same.filter((r) => r.change.before);
  const wrong = same.filter((r) => !r.change.before);
  const repaired = count(wrong, (r) => r.change.after);
  const introduced = count(correct, (r) => !r.change.after);
  const before = sum(paired, (r) => r.change.editsBefore);
  const after = sum(paired, (r) => r.final.edits.total);
  return {
    paired: paired.length,
    comparable: same.length,
    excluded: rows.length - paired.length,
    repair: metric(repaired, wrong.length),
    newError: metric(introduced, correct.length),
    kept: metric(correct.length - introduced, correct.length),
    stillWrong: wrong.length - repaired,
    visibleEdits: {
      before,
      after,
      reduction: before - after,
      improved: count(paired, (r) => r.change.editsBefore > r.final.edits.total),
      worsened: count(paired, (r) => r.change.editsBefore < r.final.edits.total),
    },
    protection: protectionStats(paired.map((r) => r.change.protectedTerms)),
  };
}

function measureRow(item, answer, row, hasFinal) {
  const { id, error } = row;
  const asrError = row.asrError ?? error;
  const raw = row.raw ?? row.asr;
  const input = row.asr ?? raw;
  if (
    typeof asrError !== "boolean" ||
    typeof error !== "boolean" ||
    (!asrError && (typeof raw !== "string" || typeof input !== "string")) ||
    (hasFinal && !error && typeof row.text !== "string")
  )
    throw Error(`录音 #${id} 缺少模型输出或状态`);
  const intended = confirmed(answer) ? answer.intended : undefined;
  const asr = stageRow(answer, raw, asrError);
  const final = hasFinal ? stageRow(intended, row.text, error, true) : null;
  const group = answer?.group ?? item.group ?? "补充";
  if (!final?.units || error || asrError) return { id, group, asr, final };
  const normalize = (text) => toSimplified(text.normalize("NFKC"));
  const ref = normalize(intended.text);
  const text = normalize(input);
  const change = {
    comparable: answer.silent === intended.silent && unitErrors(ref, normalize(answer.text)).caseEdits === 0,
    before: intended.silent ? !text.trim() : unitErrors(ref, text).caseEdits === 0,
    after: intended.silent ? final.blank : final.units.caseEdits === 0,
    editsBefore: visibleEdits(text, ref).total,
    protectedTerms: protectionFor(intended, { text: input, error: false }, { text: row.text, error: false }),
  };
  return { id, group, asr, final, change };
}

export function qualityMetrics({
  data,
  labels = emptyLabels(data),
  rows,
  hasFinal = rows.some((r) => r.text != null),
}) {
  const coverage = validateReferences(data, labels);
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (rows.length !== data.cases.length || byId.size !== rows.length || data.cases.some((c) => !byId.has(c.id)))
    throw Error("评测记录与样本编号不匹配，失败样本也要保留");
  const measured = data.cases.map((c) => measureRow(c, labels.answers[c.id], byId.get(c.id), hasFinal));
  const asr = summarize(
    measured.map((r) => r.asr),
    true,
  );
  const final = summarize(
    measured.flatMap((r) => (r.final ? [r.final] : [])),
    true,
  );
  const groups = Object.fromEntries(
    [...new Set(measured.map((r) => r.group))].map((group) => {
      const items = measured.filter((r) => r.group === group);
      return [
        group,
        {
          count: items.length,
          asr: summarize(items.map((r) => r.asr)),
          final: hasFinal ? summarize(items.map((r) => r.final)) : null,
        },
      ];
    }),
  );
  return {
    rule: "ohaa-zh-en-v1",
    scoring:
      "按录音等权。简繁统一后，原声按区分大小写的字词计算，成品按可见字符计算。每条取 100 × max(0, 1 − 编辑距离 / 参考长度)，失败计 0，无内容按是否空白计分。仅度量参考相似度。",
    asrScore: asr.score,
    finalScore: final.score,
    asrCount: asr.confirmed,
    finalCount: final.confirmed,
    coverage,
    asr,
    final,
    changes: changes(measured),
    groups,
  };
}
