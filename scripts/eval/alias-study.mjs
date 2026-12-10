import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aliasKey, applyAliases, normalizeAlias } from "../../src/vocabulary/aliases.mjs";
import { digestSpeech } from "./holdout.mjs";
import { validate } from "./score.mjs";
import { spanKey } from "./strict-labels.mjs";
import { strictRow } from "./strict-score.mjs";

const time = (value) => (typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/u.test(value) ? Date.parse(value) : NaN);

export async function verifyTimeline({
  data,
  learn,
  training,
  heldOut,
  trainingPath,
  testPath,
  key,
  hash,
  decodeDigest = digestSpeech,
}) {
  const freeze = time(learn.learnedAt);
  if (
    !Number.isFinite(freeze) ||
    training.dataset !== learn.trainingDataset ||
    training.dataset !== key(training.cases) ||
    !Array.isArray(learn.training) ||
    !learn.training.length ||
    heldOut.dataset !== data.dataset ||
    training.dataset === data.dataset
  )
    throw Error("需冻结学习时间、学习录音及独立后录清单");
  const audio = async (item, path) => {
    if (!/^\d{3,}$/u.test(item.id)) throw Error("录音编号无效");
    const bytes = readFileSync(join(path, "audio", `${item.id}.webm`));
    if (hash(bytes) !== item.digest) throw Error(`录音摘要不符 #${item.id}`);
    return decodeDigest(bytes, hash);
  };
  const oldDigests = new Set();
  for (const entry of learn.training) {
    const item = training.cases.find((item) => item.id === entry.id);
    if (!item || !(time(entry.recordedAt) < freeze) || item.digest !== entry.digest)
      throw Error("学习录音须早于冻结时间");
    oldDigests.add(await audio(item, trainingPath));
  }
  for (const item of data.cases) {
    const source = heldOut.rows.find((row) => row.id === item.id);
    if (!source || !(time(source.recordedAt) > freeze) || oldDigests.has(await audio(item, testPath)))
      throw Error(`须为独立的冻结后录音 #${item.id}`);
  }
}

export function studyAliases({ data, base, labels, learn, key, synthetic = false }) {
  validate(data, base, labels);
  if (
    !["asr", "final"].includes(base.stage) ||
    !Array.isArray(learn.mappings) ||
    (!synthetic && (base.strategy?.aliasHash || learn.vocabularyHash !== base.vocabularyHash))
  )
    throw Error("须用未应用别名且词典一致的运行");
  const mappings = learn.mappings.map((entry) => {
    const pair = normalizeAlias(entry?.from, entry?.to);
    if (
      !pair ||
      entry.confirmed !== true ||
      !Array.isArray(entry.learnedFrom) ||
      !entry.learnedFrom.length ||
      !entry.learnedFrom.every((id) => learn.training?.some((row) => row.id === id))
    )
      throw Error("映射需有用户确认和对应的早期学习样本");
    return { ...pair, enabled: entry.enabled !== false };
  });
  const groups = new Map();
  for (const entry of mappings) {
    const id = aliasKey(entry.from);
    groups.set(id, [...(groups.get(id) ?? []), entry]);
  }
  const results = base.rows.map((row) => {
    const answer = base.stage === "asr" ? labels.answers[row.id] : labels.answers[row.id]?.intended;
    const before = base.stage === "asr" ? row : row.evidence?.texts?.polished;
    if (!before || before.error) return { id: row.id, status: before?.error ? "failed" : "pending", opportunities: [] };
    const text = applyAliases(before.text, mappings);
    const skip = Array.from(groups.values()).flatMap((entries) => {
      if (!entries.some((entry) => applyAliases(before.text, [{ ...entry, enabled: true }]) !== before.text)) return [];
      const enabled = entries.filter((entry) => entry.enabled);
      return enabled.length > 1 ? ["ambiguous"] : enabled.length === 0 ? ["disabled"] : [];
    });
    const off = strictRow(answer, before);
    const on = strictRow(answer, { text, error: false });
    const prior = new Map(off.terms.map((term) => [spanKey(term), term]));
    const opportunities = on.terms.map((after) => {
      const before = prior.get(spanKey(after));
      const good = (term) => ["exact", "alias"].includes(term.status);
      const spelling = (term) => term.status === "exact";
      const pair = (test) =>
        test(before) ? (test(after) ? "bothCorrect" : "worsened") : test(after) ? "improved" : "bothWrong";
      const pending = [before, after].some((term) => ["pending", "failed"].includes(term.status));
      return {
        before,
        after,
        outcome: pending ? "pending" : pair(good),
        spelling: pending ? "pending" : pair(spelling),
      };
    });
    return {
      id: row.id,
      status: ["complete", "partial"].includes(off.coverage) ? "observed" : "pending",
      before: before.text,
      after: text,
      skip,
      opportunities,
    };
  });
  const opportunities = results.flatMap((row) => row.opportunities);
  const totals = (key) =>
    Object.fromEntries(
      ["improved", "worsened", "bothWrong", "bothCorrect", "pending"].map((status) => [
        status,
        opportunities.filter((item) => item[key] === status).length,
      ]),
    );
  return {
    rule: "alias-study-v1",
    synthetic,
    dataset: data.dataset,
    learnedAt: learn.learnedAt,
    trainingDataset: learn.trainingDataset,
    mappingHash: key(mappings),
    labelsHash: key(labels),
    inputHash: key(base),
    model: base.model,
    strategy: base.strategy,
    vocabularyHash: base.vocabularyHash,
    total: opportunities.length,
    applicable: opportunities.filter((item) => item.outcome !== "pending").length,
    outcomes: totals("outcome"),
    spelling: totals("spelling"),
    sampleFailures: results.filter((row) => row.status === "failed").length,
    samplePending: results.filter((row) => row.status === "pending").length,
    results,
  };
}
