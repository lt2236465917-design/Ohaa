import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MAX_TERMS, normalizeTerm, termKey, termProblem } from "../../src/vocabulary/terms.mjs";

// Store only the active vocabulary and which entries were learned. Never include pending words or dismissed terms.
export function verifySnapshot({ digest, ...snapshot }, key) {
  const { terms, learned, created, rule } = snapshot;
  if (
    rule !== "vocabulary-v1" ||
    digest !== key(snapshot) ||
    !Number.isFinite(Date.parse(created)) ||
    !Array.isArray(terms) ||
    terms.length > MAX_TERMS ||
    terms.some((t) => typeof t !== "string" || t !== normalizeTerm(t) || termProblem(t)) ||
    new Set(terms.map(termKey)).size !== terms.length ||
    !Array.isArray(learned) ||
    learned.some((i) => !Number.isInteger(i) || i < 0 || i >= terms.length) ||
    new Set(learned).size !== learned.length
  )
    throw Error("词典快照格式或摘要不符");
  const indices = new Set(learned);
  return { digest, created, terms, withoutLearned: terms.filter((_, i) => !indices.has(i)) };
}

export function vocabularySnapshot({ home, opts, read, key }) {
  const { terms, learning } = read(join(home, "vocabulary.json"));
  const keys = new Set((learning?.learned ?? []).map(termKey));
  const learned = terms.flatMap((term, i) => (keys.has(termKey(term)) ? [i] : []));
  const value = { rule: "vocabulary-v1", created: new Date().toISOString(), terms, learned };
  const snapshot = { ...value, digest: key(value) };
  verifySnapshot(snapshot, key);
  const root = resolve(opts["report-dir"] ?? ".ohaa-eval/vocabulary");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, `vocabulary-${snapshot.digest.slice(0, 16)}.json`);
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  console.log(file);
  console.log(
    `已冻结 ${terms.length} 个有效条目，其中 ${learned.length} 个标记为自动学习。验证收益请使用 ${value.created} 之后的独立录音。`,
  );
}

export function addTrialTerms(terms, extra = []) {
  if (!Array.isArray(extra) || extra.some((t) => typeof t !== "string" || t !== normalizeTerm(t) || termProblem(t)))
    throw Error("实验新增词无效");
  if (!extra.length) return terms;
  const value = [...terms, ...extra];
  if (value.length > MAX_TERMS || new Set(value.map(termKey)).size !== value.length)
    throw Error("实验词表超限或含重复词");
  return value;
}

export function vocabularyFor(source, data, snapshot, extra = []) {
  if (extra.length) return addTrialTerms(vocabularyFor(source, data, snapshot), extra);
  if (source === "dataset") return data.vocabulary;
  if (source === "none") return [];
  if (!snapshot || !["snapshot", "without-learned"].includes(source)) throw Error("词典来源无效或缺少 replay.snapshot");
  return source === "snapshot" ? snapshot.terms : snapshot.withoutLearned;
}
