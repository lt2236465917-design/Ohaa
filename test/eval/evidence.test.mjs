import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stageReport, validEvidence } from "../../scripts/eval/evidence.mjs";
import { validate } from "../../scripts/eval/score.mjs";
import { deliveryFixture } from "../fixtures/eval/delivery.mjs";

test("模拟整理和受控输入框验证错误、修复、失败与复制，分开计时", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { data, run, labels } = await deliveryFixture(dir);
  validate(data, run, labels);
  const report = stageReport(run, labels, run.useReview);
  assert.deepEqual(
    report.rows.map((row) => row.delivery),
    ["pasted", "pasted", "failed", "copied"],
  );
  assert.deepEqual(
    report.rows.map((row) => row.observed.pasted?.text ?? null),
    ["不要删除3个Claude服务", "不要删除3个Cloud服务", null, null],
  );
  assert.equal(report.protection.polishing.changed.numerator, 1);
  assert.equal(report.protection.polishing.changed.denominator, 1);
  assert.deepEqual(report.rows[1].termPaths[0].recoveries, ["polisherRaw"]);
  assert.equal(report.rows[1].termPaths[0].firstError, "asr");
  assert.equal(report.rows[1].termPaths[0].trace[1].source, "simulated");
  assert.equal(report.metrics.pasted.exact.rate, 1);
  assert.equal(report.usable["needs-edit"], 1);
  assert.equal(report.usable.usable, 1);
  assert.equal(report.pasteTextUnknown, 2);
  assert.deepEqual(report.percentiles.shortcutEstimate, { count: 4, p50: 31, p95: 33 });
  assert.deepEqual(report.percentiles.serverProcessing, { count: 4, p50: 11, p95: 13 });
  assert.equal(report.percentiles.stopToDelivery.count, 4);
  const unknown = { ...run, rows: run.rows.map(({ evidence, ...row }) => row) };
  const history = stageReport({ ...unknown, stage: "history" }, labels);
  assert.equal(history.rows[0].observed.delivered.source, "historical");
  assert.equal(history.rows[0].observed.pasted, undefined);
  assert.equal(history.protection.polishing.changed.rate, null);
  assert.equal(validEvidence({ texts: run.rows[0].evidence.texts, delivery: "pasted" }, run.rows[0], "final"), false);
});
