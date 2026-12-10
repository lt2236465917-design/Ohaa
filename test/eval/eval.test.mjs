import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { change, distance, score, stats } from "../../scripts/eval/score.mjs";

const cases = ["001", "002", "003"].map((id) => ({ id, group: "中文" }));
const dataset = createHash("sha256").update(JSON.stringify(cases)).digest("hex");
const data = { dataset, cases };
const labels = {
  dataset,
  answers: {
    "001": { text: "打开 Codex", terms: ["Codex"], silent: false, group: "中英混说" },
    "002": { text: "", terms: [], silent: true },
    "003": { text: "你好", terms: [], silent: false },
  },
};
const run = (...texts) => ({
  dataset,
  stage: "asr",
  rows: texts.map((text, i) => ({ id: cases[i].id, text, error: false, ms: (i + 1) * 10 })),
});
const good = run("打开codex。", "", "你好");
test("未确认不计分，失败和空白分开", () => {
  const x = run("", "", "x");
  x.rows[0].error = true;
  const s = stats(score(data, x, { dataset, answers: {} }));
  assert.equal(s.failed, 1);
  assert.equal(s.blank, 1);
  assert.equal(s.cer, null);
  assert.equal(s.exact, null);
  assert.equal(s.recall, null);
});
test("校正分组，统计静音、漏识别、术语边界和延迟", () => {
  const a = score(data, good, labels);
  assert.equal(a[0].group, "中英混说");
  assert.equal(stats(a).exact, 1);
  assert.equal(stats(a).p95, 30);
  const b = score(data, run("打开Codexx", "嗯", ""), labels);
  const s = stats(b);
  assert.equal(s.recall, 0);
  assert.equal(s.falseSpeech, 1);
  assert.equal(s.missing, 0.5);
  assert.equal(s.cer, 3 / 9);
  assert.equal(change(a[0], b[0]), "退步");
  assert.equal(change(b[0], a[0]), "修复");
  assert.equal(distance("中文", "中英混说"), 3);
});
test("拒绝错集、重复 ID、无效术语和空答案", () => {
  assert.throws(() => score(data, good, { ...labels, dataset: "bad" }));
  const dup = structuredClone(good);
  dup.rows[0].id = "002";
  assert.throws(() => score(data, dup, labels));
  for (const text of ["", "Coded"])
    assert.throws(() => score(data, good, { dataset, answers: { "001": { text, terms: ["Code"], silent: false } } }));
});
test("命令行按 ID 对齐、转义内容、阻止不完整或退步的发布判断", () => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-eval-"));
  mkdirSync(join(dir, "runs"));
  const save = (name, x) => writeFileSync(join(dir, name), JSON.stringify(x));
  save("dataset.json", data);
  save("labels.json", labels);
  const call = (...args) =>
    spawnSync(process.execPath, ["scripts/eval/cli.mjs", ...args, "--dir", dir], { encoding: "utf8" });
  const conflictingRetry = call("run", "trial", "--retry", "--retry-echo-only");
  assert.equal(conflictingRetry.status, 1);
  assert.match(conflictingRetry.stderr, /请选择一种复听策略/);
  const bad = run("打开 <script>", "", "你好");
  bad.rows.reverse();
  for (const [name, x] of Object.entries({ good, bad, final: { ...good, stage: "final" } })) {
    save("run.json", x);
    const result = call("import", name, join(dir, "run.json"));
    assert.equal(result.status, 0, result.stderr);
  }
  const args = ["--labels", join(dir, "labels.json"), "--gate"];
  assert.equal(call("compare", "good", "final").status, 1);
  assert.equal(call("compare", "good", "bad", "--gate").status, 1);
  const read = (file) => readFileSync(join(dir, file), "utf8");
  assert.deepEqual(JSON.parse(read("good-vs-bad.json")).changed, [["001", "待核对"]]);
  assert.ok(read("good-vs-bad.html").includes("&lt;script&gt;"));
  assert.equal(call("compare", "good", "bad", ...args).status, 2);
  assert.equal(call("compare", "bad", "good", ...args).status, 0);
});

test("人工工作台按编号对齐各版，按指定顺序优先安排差异和空白，不混合评分阶段", (t) => {
  const fixture = mkdtempSync(join(tmpdir(), "ohaa-review-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, "runs"));
  mkdirSync(join(fixture, "audio"));
  copyFileSync(new URL("../fixtures/audio/tone-1s.webm", import.meta.url), join(fixture, "audio", "003.webm"));
  const items = ["001", "003", "009", "010", "016", "025", "030"].map((id) => ({ id, group: "英文", duration: 1 }));
  const fingerprint = createHash("sha256").update(JSON.stringify(items)).digest("hex");
  writeFileSync(join(fixture, "dataset.json"), JSON.stringify({ dataset: fingerprint, cases: items }));
  const add = (name, stage, edits) => {
    const rows = items.map(({ id }) => ({ id, text: edits[id] ?? "相同", error: false })).reverse();
    writeFileSync(join(fixture, "runs", `${name}.json`), JSON.stringify({ dataset: fingerprint, stage, rows }));
  };
  add("baseline", "asr", { "009": "", "010": "", "003": "<script>旧版</script>" });
  add("candidate", "asr", { "009": "", "010": "", "003": "新版" });
  add("reference", "asr", { "009": "", "010": "", "016": "另一结果" });
  add("history", "history", {});
  const cli = (...args) =>
    spawnSync(process.execPath, ["scripts/eval/cli.mjs", "review", ...args, "--dir", fixture], { encoding: "utf8" });
  const result = cli("baseline", "candidate", "--reference", "reference", "--first", "003,009,010,016,025");
  assert.equal(result.status, 0, result.stderr);
  const html = readFileSync(join(fixture, "review.html"), "utf8");
  const dataSource = html.match(/id="review-data">([^<]+)<\/script>/)[1];
  const payload = JSON.parse(dataSource);
  assert.deepEqual(payload.priority, ["003", "009", "010", "016", "025"]);
  assert.equal(payload.cases.length, items.length);
  assert.deepEqual(
    payload.cases
      .find((item) => item.id === "003")
      .results.slice(0, 2)
      .map((r) => r.text),
    ["<script>旧版</script>", "新版"],
  );
  assert.ok(!html.includes("<script>旧版</script>"));
  const audio = payload.cases.find(({ id }) => id === "003").playback;
  assert.match(audio, /^preview-audio\/003-[a-f0-9]+\.wav$/);
  const wav = readFileSync(join(fixture, audio));
  assert.equal(wav.subarray(0, 4).toString(), "RIFF");
  assert.ok(wav.readUInt32LE(40) > 0);
  assert.match(html, /<details id="results">/);
  assert.equal(cli("baseline", "history").status, 1);
  assert.equal(cli("baseline").status, 1);
  assert.equal(cli("baseline", "candidate", "--blind").status, 1);
  assert.equal(cli("--blind", "--first", "016,003,009").status, 0);
  const blindHtml = readFileSync(join(fixture, "review.html"), "utf8");
  const blind = JSON.parse(blindHtml.match(/id="review-data">([^<]+)<\/script>/)[1]);
  assert.equal(blind.blind, true);
  assert.deepEqual(blind.priority, ["016", "003", "009"]);
  assert.deepEqual(blind.versions, []);
  assert.ok(blind.cases.every(({ results }) => results.length === 0));
  assert.equal(cli().status, 0);
});
