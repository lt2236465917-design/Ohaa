import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyReport } from "../../scripts/eval/daily.mjs";
import { screenScore, validateScreenPlan } from "../../scripts/eval/screen-study.mjs";

test("盲评分别统计收益和退化，忽略仅评了一侧的对照", () => {
  const scenario = "近音误导";
  const rows = [
    [true, false],
    [true, false],
    [null, false],
  ].map(([correctA, correctB], i) => ({ pair: i, correctA, correctB }));
  const pairs = rows.map(({ pair }, i) => ({ scenario, on: i === 0 ? "A" : "B", shownHash: JSON.stringify({ pair }) }));
  const score = () => screenScore({ study: "s", pairs }, { study: "s", rows }, JSON.stringify);
  assert.deepEqual(score().overall, { total: 3, reviewed: 2, improved: 1, worsened: 1, bothCorrect: 0, bothWrong: 0 });
  assert.deepEqual(score().byScenario[scenario], score().overall);
  rows[0].pair = 9;
  assert.throws(score, /原文/);
  assert.throws(() => validateScreenPlan({ dataset: "d", rows: [] }, { dataset: "d", cases: [] }), /覆盖/);
});

test("日常使用率与耗时各用自己的分母，缺测保持未知", () => {
  const template = {
    dataset: "d",
    binding: "b",
    rows: ["1", "2", "3", "4"].map((id) => ({ id, outcome: null, stopToPasteMs: null })),
  };
  assert.equal(dailyReport(template, template).readyRate, null);
  const review = structuredClone(template);
  ["可直接用", "需要改字", "需要重说"].forEach((v, i) => {
    review.rows[i].outcome = v;
  });
  review.rows[0].stopToPasteMs = 200;
  const report = dailyReport(review, template);
  assert.equal(report.readyRate, 1 / 3);
  assert.deepEqual(report.pending, ["4"]);
  assert.deepEqual(report.latencyMs, { measured: 1, p50: 200, p95: 200 });
  review.rows[0].id = "changed";
  assert.throws(() => dailyReport(review, template), /原始证据/);
});
