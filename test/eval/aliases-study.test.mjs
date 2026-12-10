import assert from "node:assert/strict";
import { test } from "node:test";
import { studyAliases } from "../../scripts/eval/alias-study.mjs";
import { answer, hash } from "../fixtures/eval/terms.mjs";

test("个人纠错用同一输入比较四种结果，保护 Cloud 并记录歧义和停用", () => {
  const expectations = [
    ["请在 Claude Code 中新建项目", ["Claude Code"], "请在 Cloud Code 中新建项目"],
    ["保留 Cloud 服务", [["Cloud", "protect"]], "保留 Cloud 服务"],
    ["用 Claude Code 查询 Cloud 服务", ["Claude Code", ["Cloud", "protect"]], "用 Cloud Code 查询 Cloud 服务"],
    ["使用 Cloud Code 产品", [["Cloud Code", "protect"]], "使用 Cloud Code 产品"],
    ["运行 Zed Studio", ["Zed Studio"], "运行 Zet Studio"],
    ["运行 Pine CLI", ["Pine CLI"], "运行 Peen CLI"],
  ];
  const cases = expectations.map((_, i) => ({ id: String(i + 1).padStart(3, "0"), group: "补充" }));
  const dataset = hash(cases);
  const data = { dataset, cases };
  const labels = {
    dataset,
    answers: Object.fromEntries(expectations.map(([text, terms], i) => [cases[i].id, answer(text, terms)])),
  };
  const base = {
    dataset,
    stage: "asr",
    vocabularyHash: hash([]),
    rows: expectations.map(([, , text], i) => ({ id: cases[i].id, text, error: false })),
  };
  const pair = (from, to, enabled = true) => ({ from, to, enabled, confirmed: true, learnedFrom: ["001"] });
  const learn = {
    learnedAt: "2026-12-01T12:00:00Z",
    trainingDataset: "synthetic-earlier",
    training: [{ id: "001" }],
    mappings: [
      pair("Cloud Code", "Claude Code"),
      pair("Zet Studio", "Zed Studio"),
      pair("Zet Studio", "Zed Pro Studio"),
      pair("Peen CLI", "Pine CLI", false),
    ],
  };
  const result = studyAliases({ data, base, labels, learn, key: hash, synthetic: true });
  assert.deepEqual(result.outcomes, { improved: 2, worsened: 1, bothWrong: 2, bothCorrect: 2, pending: 0 });
  assert.equal(result.applicable, 7);
  assert.deepEqual(result.results[4].skip, ["ambiguous"]);
  assert.deepEqual(result.results[5].skip, ["disabled"]);
  assert.equal(result.results[1].before, result.results[1].after);
  assert.equal(result.results[2].opportunities[1].outcome, "bothCorrect");
});

test("冻结学习时间和音频摘要，拒绝先录的样本和重复音频", async (t) => {
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { digestOf } = await import("../../scripts/eval/incidents.mjs");
  const { verifyTimeline } = await import("../../scripts/eval/alias-study.mjs");
  const dir = mkdtempSync(join(tmpdir(), "ohaa-alias-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const trainingPath = join(dir, "train");
  const testPath = join(dir, "test");
  function set(path, text) {
    mkdirSync(join(path, "audio"), { recursive: true });
    writeFileSync(join(path, "audio", "001.webm"), text);
    const cases = [{ id: "001", digest: digestOf(text) }];
    return { cases, dataset: hash(cases) };
  }
  const training = set(trainingPath, "training");
  const data = set(testPath, "independent");
  const learn = {
    learnedAt: "2026-12-02T12:00:00Z",
    trainingDataset: training.dataset,
    training: [{ ...training.cases[0], recordedAt: "2026-12-01T12:00:00Z" }],
  };
  const heldOut = { dataset: data.dataset, rows: [{ id: "001", recordedAt: "2026-12-03T12:00:00Z" }] };
  const opts = {
    training,
    data,
    learn,
    heldOut,
    trainingPath,
    testPath,
    key: hash,
    hash: digestOf,
    decodeDigest: async (bytes) => digestOf(bytes),
  };
  await verifyTimeline(opts);
  heldOut.rows[0].recordedAt = "2026-12-01T12:30:00Z";
  await assert.rejects(verifyTimeline(opts), /冻结后录音/);
  heldOut.rows[0].recordedAt = "2026-12-03T12:00:00Z";
  await assert.rejects(verifyTimeline({ ...opts, decodeDigest: async () => "identical-pcm" }), /冻结后录音/);
});
