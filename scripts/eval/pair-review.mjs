import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeProductReview } from "./product-review.mjs";
import { validate } from "./score.mjs";

const choices = ["usable", "edit", "retry", "term", "numbers", "negation", "meaning", "format"];
const dimensions = ["numbers", "negation", "meaning"];
export const reviewStudy = (dataset, hashes, key) => key(["final-review-v1", dataset, hashes]);
const studyId = (data, runs, key) => reviewStudy(data.dataset, runs.map(key), key);

export function pairSheet(data, runs, secret, key) {
  if (
    runs.length !== 2 ||
    runs[1].stage !== "final" ||
    (runs[0].stage !== "final" && !(data.sampling && runs[0].stage === "history"))
  )
    throw Error("成品盲评要求两版 final 运行，历史探索需提供日常冻结样本");
  const study = studyId(data, runs, key);
  if (
    secret.study !== study ||
    !Array.isArray(secret.sides) ||
    secret.sides.length !== data.cases.length ||
    !secret.sides.every((n) => n === 0 || n === 1)
  )
    throw Error("请使用原始运行对应的盲评密钥");
  const indexed = runs.map((run) => new Map(run.rows.map((r) => [r.id, r])));
  const rows = data.cases
    .map(({ id }, i) => {
      if (!/^\d{3,}$/.test(id)) throw Error("无效的录音编号");
      const side = secret.sides[i];
      const output = (arm) => {
        const { text, error } = indexed[arm].get(id);
        return { text, error };
      };
      const A = output(side),
        B = output(1 - side);
      return {
        id,
        audio: `audio/${id}.webm`,
        A,
        B,
        same: A.text === B.text && A.error === B.error,
        ratingA: null,
        ratingB: null,
      };
    })
    .sort((a, b) => Number(a.same) - Number(b.same));
  return { kind: "final", study, binding: key([secret, rows]), rows };
}

function useReview(value) {
  return {
    status: value === null ? "unknown" : value === "usable" ? "usable" : "needs-edit",
    ...Object.fromEntries(
      dimensions.map((k) => [k, value === k ? "changed" : value === "usable" ? "preserved" : "unknown"]),
    ),
    ...(value && value !== "usable" ? { reason: value } : {}),
  };
}

const keyPath = (dir, study) => join(dir, `paired-${study.slice(0, 16)}`);

export function decodePairs({ dir, data, runs, review, key }) {
  const folder = keyPath(dir, studyId(data, runs, key));
  if (!existsSync(join(folder, "key.json"))) throw Error("缺少这两版原始运行的盲评分组，请核对版本顺序");
  const secret = JSON.parse(readFileSync(join(folder, "key.json"), "utf8"));
  const sheet = pairSheet(data, runs, secret, key);
  const { rows, ...binding } = review;
  if (
    !Array.isArray(rows) ||
    rows.length !== sheet.rows.length ||
    binding.kind !== sheet.kind ||
    binding.study !== sheet.study ||
    binding.binding !== sheet.binding
  )
    throw Error("成品盲评与当前两版不匹配");
  const mapped = [{}, {}];
  const sides = new Map(data.cases.map(({ id }, i) => [id, secret.sides[i]]));
  for (const [i, expected] of sheet.rows.entries()) {
    const { ratingA, ratingB, ...source } = rows[i];
    if (
      key({ ...source, ratingA: null, ratingB: null }) !== key(expected) ||
      ![ratingA, ratingB].every((r) => r === null || choices.includes(r)) ||
      (expected.same && ratingB !== null) ||
      (expected.A.error && ratingA === "usable") ||
      (expected.B.error && ratingB === "usable")
    )
      throw Error(`盲评原文或评分无效 #${expected.id}`);
    const side = sides.get(expected.id);
    mapped[side][expected.id] = useReview(ratingA);
    mapped[1 - side][expected.id] = useReview(expected.same ? ratingA : ratingB);
  }
  return mapped;
}

export function pairReview({ dir, data, runs, key, hash, exploratory = false, nextStep }) {
  if (!exploratory && runs.some((r) => r.stage !== "final")) throw Error("历史成品请用 explore 单独做探索性盲评");
  for (const run of runs) validate(data, run, { dataset: data.dataset, answers: {} });
  for (const { id, digest } of data.cases) {
    if (!/^\d{3,}$/.test(id) || hash(readFileSync(join(dir, "audio", `${id}.webm`))) !== digest)
      throw Error(`录音已变更 #${id}`);
  }
  const study = studyId(data, runs, key);
  const folder = keyPath(dir, study);
  const secretPath = join(folder, "key.json");
  const secret = existsSync(secretPath)
    ? JSON.parse(readFileSync(secretPath, "utf8"))
    : { study, sides: data.cases.map(() => randomInt(2)) };
  const sheet = pairSheet(data, runs, secret, key);
  const file = join(folder, "blind.html");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!existsSync(secretPath)) writeFileSync(secretPath, JSON.stringify(secret), { flag: "wx", mode: 0o600 });
  if (!existsSync(file)) writeProductReview(file, sheet, dir);
  console.log(file);
  console.log(
    `${sheet.rows.length} 条成品，${sheet.rows.filter((r) => !r.same).length} 条两版有差异。${nextStep ?? `导出后用 ${exploratory ? "explore" : "decide"} 的 --pairs 参数评分。`}`,
  );
  return { study, file };
}
