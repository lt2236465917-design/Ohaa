import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertCleanBuild, buildInfo, verifyBuild } from "../../../scripts/release/build-info.mjs";

test("构建信息只记录版本、提交、签名身份和真实公证状态", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-build-info-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const signing = { identity: "developer", notaryProfile: "profile" };
  assert.doesNotThrow(() => assertCleanBuild(signing, ""));
  assert.doesNotThrow(() => assertCleanBuild(null, " M app.mjs"));
  assert.throws(() => assertCleanBuild(signing, " M app.mjs"), /干净的工作区/);
  const signed = buildInfo("1.0.0", "commit", signing, true);
  assert.deepEqual(signed, { version: "1.0.0", commit: "commit", signingIdentity: "developer", notarized: true });
  assert.deepEqual(buildInfo("1.0.0", "commit", null, true), {
    version: "1.0.0",
    commit: "commit",
    signingIdentity: null,
    notarized: false,
  });
  assert.equal(buildInfo("1.0.0", "commit", signing, false).notarized, false);
  assert.throws(() => verifyBuild(dir, "1.0.0", "commit", signing), /ENOENT/);
  writeFileSync(join(dir, "build.json"), JSON.stringify(signed));
  assert.doesNotThrow(() => verifyBuild(dir, "1.0.0", "commit", signing));
  assert.throws(() => verifyBuild(dir, "1.0.1", "commit", signing), /版本不符/);
  assert.throws(() => verifyBuild(dir, "1.0.0", "other", signing), /提交不符/);
  assert.throws(() => verifyBuild(dir, "1.0.0", "commit", { ...signing, identity: "other" }), /身份不符/);
  assert.throws(() => verifyBuild(dir, "1.0.0", "commit", { ...signing, notaryProfile: null }), /未公证/);
  writeFileSync(join(dir, "build.json"), JSON.stringify({ ...signed, notarized: false }));
  assert.throws(() => verifyBuild(dir, "1.0.0", "commit", signing), /未公证/);
});
