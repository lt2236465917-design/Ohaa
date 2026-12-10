import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decisionBasis, prefillTerms, spanKey } from "../../scripts/eval/strict-labels.mjs";
import { protectionFor, protectionStats, strictRow, strictStats } from "../../scripts/eval/strict-score.mjs";
import { answer, fixture, hash } from "../fixtures/eval/terms.mjs";

test("文档验收句逐条手算、分别归类，分子分母一致", () => {
  const { data, runs, labels } = fixture();
  const rows = runs[1].rows.map((row) => ({ ...row, ...strictRow(labels.answers[row.id], row) }));
  assert.deepEqual(
    rows.map(({ terms }) => terms.map(({ status }) => status)),
    [
      ["wrong", "wrong"],
      ["variant"],
      ["variant"],
      ["alias"],
      ["exact", "omission"],
      ["wrong"],
      ["omission"],
      ["exact", "wrong"],
      ["wrong", "exact"],
      [],
      [],
      ["omission"],
      ["failed"],
      [],
      ["pending", "pending"],
      ["exact", "variant"],
      [],
    ],
  );
  assert.deepEqual(rows[9].insertions.fragments, [{ start: 7, end: 12, text: "Codex", status: "inserted" }]);
  assert.equal(rows[10].insertions.fragments[0].status, "pending");
  const stats = strictStats(rows);
  assert.equal(stats.samples.total, data.cases.length);
  assert.equal(stats.samples.pending, 2);
  assert.equal(stats.samples.failed, 1);
  assert.equal(stats.targetOpportunities, 18);
  assert.equal(stats.targetJudged, 15);
  assert.deepEqual(stats.targetCounts, {
    exact: 4,
    alias: 1,
    variant: 3,
    wrong: 4,
    omission: 3,
    pending: 2,
    failed: 1,
  });
  assert.deepEqual(stats.exact, { numerator: 4, denominator: 15, rate: 4 / 15 });
  assert.deepEqual(stats.acceptable, { numerator: 5, denominator: 15, rate: 5 / 15 });
  assert.deepEqual(stats.omission, { numerator: 3, denominator: 15, rate: 3 / 15 });
  assert.equal(stats.insertions.occurrences, 1);
  assert.equal(stats.insertions.affectedSamples, 1);
  assert.equal(strictStats([rows[13]]).exact.rate, null);
  const item = labels.answers["008"];
  const changed = protectionFor(item, runs[0].rows[7], runs[1].rows[7]);
  assert.deepEqual(
    changed.map(({ status, before, after }) => [status, before.text, after.text]),
    [["changed", "Cloud", "Claude"]],
  );
  assert.deepEqual(protectionStats([changed]), {
    opportunities: 1,
    total: 1,
    changed: { numerator: 1, denominator: 1, rate: 1 },
    affectedSamples: 1,
    pending: 0,
    failed: 0,
    ineligible: 0,
  });
  assert.equal(protectionStats([protectionFor(item, undefined, runs[1].rows[7])]).changed.rate, null);
});

test("宽度、NFC、复合边界、紧贴中文和逐处人工裁决", () => {
  const one = (expected, text) =>
    strictRow(answer(`用${expected}修改`, [expected]), { text, error: false }).terms[0].status;
  assert.equal(one("C++", "用Ｃ＋＋修改"), "exact");
  assert.equal(one("C#", "用Ｃ＃修改"), "exact");
  assert.equal(one("Café", "用Cafe\u0301修改"), "exact");
  assert.equal(one("Office", "用Oﬃce修改"), "wrong");
  assert.equal(one("Claude Code", "用Claude\tCode修改"), "exact");
  assert.equal(one("Codex", "用Codex.plugin修改"), "wrong");
  assert.equal(one("API", "用API-Kit修改"), "wrong");
  assert.equal(one("Node.js", "用Node.js.修改"), "exact");
  assert.equal(one("Codex", "用扣得修改"), "pending");
  assert.deepEqual(
    prefillTerms("Codex Codex C++ C# GitHub", ["Codex", "C++", "C", "GitHub"]).map((item) => [
      item.standard,
      item.status,
    ]),
    [["GitHub", "draft"]],
  );
  const a = answer("Codex Codex", ["Codex", "Codex"]);
  const row = { text: "Codex", error: false };
  const decision = Object.fromEntries(
    a.v2.occurrences.map((item, i) => [
      spanKey(item),
      { basis: decisionBasis(a, item), span: i ? null : { start: 0, end: 5 } },
    ]),
  );
  assert.deepEqual(
    strictRow(a, row, decision).terms.map(({ status }) => status),
    ["exact", "omission"],
  );
  assert.deepEqual(
    strictRow(a, row, {}).terms.map(({ status }) => status),
    ["pending", "pending"],
  );
});

test("CLI 导入、单版、双版、同步 HTML 和严格门槛", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-strict-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "runs"));
  let { data, runs, labels } = fixture();
  const write = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value));
  const read = (file) => readFileSync(join(dir, file), "utf8");
  const cli = (...args) =>
    spawnSync(process.execPath, ["scripts/eval/cli.mjs", ...args, "--dir", dir], { encoding: "utf8" });
  const importRuns = (ids) =>
    runs.forEach((run, i) => {
      write(`input-${ids[i]}.json`, run);
      const result = cli("import", ids[i], join(dir, `input-${ids[i]}.json`));
      assert.equal(result.status, 0, result.stderr);
    });
  write("dataset.json", data);
  write("labels.json", labels);
  importRuns(["old", "new"]);
  const options = ["--strict", "--labels", join(dir, "labels.json")];
  assert.equal(cli("report", "new", ...options).status, 0);
  const gate = cli("compare", "old", "new", ...options, "--gate");
  assert.equal(gate.status, 1);
  const reportName = readdirSync(dir).find((file) => file.startsWith("old-vs-new-terms") && file.endsWith(".json"));
  const strict = JSON.parse(read(reportName)).strict;
  assert.equal(strict.labelsHash, hash(labels));
  assert.equal(strict.byVersion[1].stats.exact.numerator, 4);
  assert.match(read(reportName.replace(".json", ".html")), /4\/15（26.7%）/);
  const mixed = strict.comparison.find((row) => row.id === "016");
  assert.ok(mixed.changes.some((item) => item.labels.includes("spellingRegression")));
  assert.ok(mixed.changes.some((item) => item.labels.includes("repair")));
  // Isolate unchanged legacy normalized text to prove the extra gate catches casing.
  const cases = [data.cases[1]];
  const dataset = hash(cases);
  data = { ...data, dataset, cases };
  labels = { dataset, answers: { "002": labels.answers["002"] } };
  runs = runs.map((run) => ({ ...run, dataset, rows: [run.rows[1]] }));
  write("dataset.json", data);
  write("labels.json", labels);
  importRuns(["case-old", "case-new"]);
  assert.equal(cli("compare", "case-old", "case-new", "--labels", join(dir, "labels.json"), "--gate").status, 0);
  const caseGate = cli("compare", "case-old", "case-new", ...options, "--gate");
  assert.equal(caseGate.status, 2, caseGate.stderr);
});

test("连续多词插入待判，人工裁决后只算一个术语", () => {
  const reference = answer("普通中文句", []);
  const row = { id: "001", text: "普通中文句 Claude Code", error: false };
  const unresolved = strictRow(reference, row);
  assert.equal(unresolved.insertions.status, "pending");
  const key = spanKey(unresolved.insertions.fragments[0]);
  const decisions = { $insertions: { basis: reference.text, choices: { [key]: "one" } } };
  const judged = strictRow(reference, row, decisions);
  assert.equal(judged.insertions.status, "judged");
  assert.equal(judged.insertions.fragments[0].text, "Claude Code");
  assert.equal(strictStats([judged]).insertions.occurrences, 1);
});
