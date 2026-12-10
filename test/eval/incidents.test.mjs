import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { incidentStore } from "../../scripts/eval/incidents.mjs";
import { incidentFixture } from "../fixtures/eval/incidents.mjs";

test("报错 → 定位个人纠错 → 固定回归 → 下一构建复发，区分证据不足和工具失败", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ohaa-incidents-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "source");
  const fixture = incidentFixture(dir);
  const privateDir = join(root, "private");
  const reports = join(root, "reports");
  const cli = (...args) =>
    spawnSync(
      process.execPath,
      [
        "scripts/eval/cli.mjs",
        "--dir",
        dir,
        "--synthetic",
        "--private-dir",
        privateDir,
        "--report-dir",
        reports,
        ...args,
      ],
      { encoding: "utf8" },
    );
  const checked = (result, code = 0) => {
    assert.equal(result.status, code, result.stderr || result.stdout);
    return result.stdout.trim().split("\n").at(-1);
  };
  const latest = (prefix) =>
    JSON.parse(
      readFileSync(
        join(
          reports,
          readdirSync(reports)
            .filter((n) => n.startsWith(prefix))
            .sort()
            .at(-1),
        ),
        "utf8",
      ),
    );
  for (const [name, file] of [
    ["old", "bad"],
    ["fix", "fixed"],
    ["original", "original"],
  ])
    checked(cli("import", name, join(dir, `${file}.json`)));
  const pending = ["feedback", join(dir, "feedback.json"), "--original-run", "original"];
  const id = checked(cli(...pending));
  assert.equal(checked(cli(...pending)), id);
  const second = checked(cli("feedback", join(dir, "second-feedback.json")));
  assert.notEqual(id, second);
  checked(cli("incident-diagnose", id, "original", "--labels", join(dir, "labels.json"), "--provenance", "historical"));
  assert.equal(latest(id).localization.originalStatus, "insufficient");
  checked(cli("incident-diagnose", id, "old", "--labels", join(dir, "labels.json")));
  const diagnosis = latest(id);
  assert.equal(diagnosis.localization.status, "located");
  assert.equal(diagnosis.localization.scope, "synthetic");
  assert.equal(diagnosis.localization.causes[0].step, "personalCorrection");
  const archive = (id, assertion) => [
    "incident-archive",
    id,
    join(dir, assertion),
    "--labels",
    join(dir, "labels.json"),
    "--failure",
    "old",
    "--fix",
    "fix",
    "--failure-build",
    "before",
    "--fix-build",
    "first-fix",
  ];
  const version = checked(cli(...archive(id, "assertion.json")));
  assert.equal(checked(cli(...archive(id, "assertion.json"))), version);
  checked(cli(...archive(second, "second-assertion.json")));
  const db = incidentStore(privateDir);
  try {
    assert.equal(db.prepare("SELECT COUNT(*) n FROM audio").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM versions").get().n, 2);
  } finally {
    db.close();
  }
  // Replay depends on the private frozen bytes even after the source recording has been removed.
  rmSync(join(dir, "audio", "001.webm"));
  const run = (name, version, code) => {
    const observation = fixture.candidate(name, version);
    fixture.json("candidate.json", { build: name, cases: { [id]: observation, [second]: observation } });
    checked(cli("regress", "--expected-build", name, "--evidence", join(dir, "candidate.json")), code);
    return latest("regression-");
  };
  assert.deepEqual(run("second-build", fixture.fix, 0).counts, {
    pass: 2,
    recurred: 0,
    executionFailed: 0,
    unverified: 0,
  });
  const regressed = run("third-build", fixture.old, 2);
  assert.equal(regressed.counts.recurred, 2);
  assert.ok(regressed.rows.some((row) => row.id === id && row.outcome.text.includes("Claude")));
  checked(cli("regress", "--expected-build", "wrong", "--evidence", join(dir, "candidate.json")), 1);
  assert.match(latest("regression-").reason, /构建不符/);
  checked(
    cli(
      "regress",
      "--expected-build",
      "third-build",
      "--evidence",
      join(dir, "candidate.json"),
      "--private-dir",
      join(root, "absent"),
    ),
    1,
  );
  assert.match(latest("regression-").reason, /未加载/);
  const corrupt = incidentStore(privateDir);
  corrupt.exec("UPDATE audio SET bytes=X'00'");
  corrupt.close();
  assert.equal(run("after-damage", fixture.fix, 1).counts.executionFailed, 2);
  checked(cli("incident-retire", second, "--reason", "保留历史，停止复测"));
});
