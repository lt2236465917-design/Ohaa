import { validEvidence, validIntended } from "./evidence.mjs";
import { answerIssue, containsTerm, tokens } from "./labels.mjs";

const chars = (text) => Array.from(tokens(text).join(""));
export function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const x of a) {
    const row = [prev[0] + 1];
    for (let j = 0; j < b.length; j++) row.push(Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + Number(x !== b[j])));
    prev = row;
  }
  return prev[b.length];
}
export function validate(data, run, labels) {
  if (run.dataset !== data.dataset || labels.dataset !== data.dataset) throw Error("样本集不一致");
  if (!Array.isArray(run.rows) || run.rows.length !== data.cases.length) throw Error("样本数不一致");
  if (!labels.answers || Array.isArray(labels.answers) || typeof labels.answers !== "object")
    throw Error("答案格式无效");
  const ids = new Set(data.cases.map((c) => c.id));
  for (const row of run.rows) {
    if (
      !ids.delete(row.id) ||
      typeof row.text !== "string" ||
      typeof row.error !== "boolean" ||
      (row.ms != null && (!Number.isFinite(row.ms) || row.ms < 0)) ||
      (row.evidence !== undefined && !validEvidence(row.evidence, row, run.stage))
    )
      throw Error("运行结果无效或 ID 重复");
  }
  for (const [id, a] of Object.entries(labels.answers)) {
    if (
      !data.cases.some((c) => c.id === id) ||
      answerIssue(a) ||
      (a.intended !== undefined && (answerIssue(a.intended) || !validIntendedLinks(a)))
    )
      throw Error(`请检查答案及术语 #${id}`);
  }
  if (
    run.useReview !== undefined &&
    (!run.useReview ||
      Array.isArray(run.useReview) ||
      typeof run.useReview !== "object" ||
      !Object.entries(run.useReview).every(
        ([id, review]) => data.cases.some((c) => c.id === id) && validIntended(review),
      ))
  )
    throw Error("成品人工验收无效");
}

function validIntendedLinks(answer) {
  const links = new Set();
  return (answer.intended.v2?.occurrences ?? []).every((item) => {
    if (item.spokenStart === undefined) return true;
    const match = answer.v2?.occurrences.some(
      (other) =>
        other.start === item.spokenStart &&
        other.standard === item.standard &&
        other.role === item.role &&
        other.status === "confirmed",
    );
    if (!match || links.has(item.spokenStart)) return false;
    links.add(item.spokenStart);
    return true;
  });
}
export function score(data, run, labels) {
  validate(data, run, labels);
  const byId = new Map(run.rows.map((r) => [r.id, r]));
  const rows = data.cases.map((c) => {
    const r = byId.get(c.id),
      a = labels.answers[c.id];
    const empty = !r.error && !r.text.trim();
    const row = { id: r.id, text: r.text, ms: r.ms, error: r.error, group: a?.group ?? c.group, empty };
    if (!a || a.v2?.coverage === "unclear") return row;
    const ref = chars(a.text),
      out = r.error ? [] : chars(r.text);
    return {
      ...row,
      silent: a.silent,
      size: ref.length,
      edits: distance(ref, out),
      correct: !r.error && (a.silent ? empty : tokens(a.text).join(" ") === tokens(r.text).join(" ")),
      terms: a.terms.length,
      missed: a.terms.filter((t) => r.error || !containsTerm(r.text, t)),
    };
  });
  return rows;
}
const ratio = (a, b) => (b ? a / b : null);
export function stats(rows) {
  const labeled = rows.filter((r) => r.correct !== undefined);
  const speech = labeled.filter((r) => !r.silent);
  const silent = labeled.filter((r) => r.silent);
  const times = rows
    .filter((r) => !r.error && Number.isFinite(r.ms))
    .map((r) => r.ms)
    .sort((a, b) => a - b);
  const sum = (list, f) => list.reduce((total, r) => total + f(r), 0);
  const terms = sum(speech, (r) => r.terms);
  return {
    count: rows.length,
    confirmed: labeled.length,
    failed: rows.filter((r) => r.error).length,
    blank: rows.filter((r) => r.empty).length,
    cer: ratio(
      sum(speech, (r) => r.edits),
      sum(speech, (r) => r.size),
    ),
    exact: ratio(labeled.filter((r) => r.correct).length, labeled.length),
    terms,
    recall: ratio(terms - sum(speech, (r) => r.missed.length), terms),
    missing: ratio(speech.filter((r) => r.empty).length, speech.length),
    falseSpeech: ratio(silent.filter((r) => !r.error && !r.empty).length, silent.length),
    p50: times[Math.ceil(times.length * 0.5) - 1] ?? null,
    p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
  };
}
export function change(a, b) {
  if (a.error !== b.error) return b.error ? "新增失败" : "恢复运行";
  if (a.correct !== undefined) {
    if (!a.silent && !a.empty && b.empty) return "退步";
    if (a.correct !== b.correct) return b.correct ? "修复" : "退步";
    if (b.missed.some((t) => !a.missed.includes(t)) || b.edits > a.edits) return "退步";
    if (b.edits < a.edits || b.missed.length < a.missed.length) return "改善";
  }
  return a.text === b.text ? "一致" : "待核对";
}
