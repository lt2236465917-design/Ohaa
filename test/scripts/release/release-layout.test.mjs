import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { verifyRelease, verifyRemoteAssets } from "../../../scripts/release/release-layout.mjs";
import {
  CHANNEL,
  latestPath,
  packageAssets,
  packageForTarget,
  releaseAssets,
  TARGETS,
  versionDir,
} from "../../../src/update/layout.mjs";

let dir;
let channel;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ohaa-release-layout-"));
  const packages = join(dir, versionDir("1.0.0"));
  const latest = join(dir, latestPath(""));
  mkdirSync(packages, { recursive: true });
  mkdirSync(latest, { recursive: true });
  for (const name of packageAssets()) {
    const bytes = Buffer.from(`asset: ${name}`);
    const hash = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(packages, name), bytes);
    writeFileSync(join(packages, `${name}.sha256`), `${hash}  ${name}\n`);
  }
  const targets = Object.fromEntries(
    TARGETS.map((target) => {
      const file = packageForTarget(target);
      const bytes = Buffer.from(`asset: ${file}`);
      return [target, { file, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }];
    }),
  );
  channel = { format: 1, version: "1.0.0", electron: "44.0.0", targets };
  writeFileSync(join(latest, CHANNEL), JSON.stringify(channel));
  writeFileSync(join(latest, "install.sh"), "shell\n");
  writeFileSync(join(latest, "install.ps1"), "powershell\n");
  writeFileSync(join(dir, "build.json"), "local only\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("完整发布包含五种装法和 19 个资产，校验本地大小与 sha256", async () => {
  const plan = await verifyRelease(dir, "1.0.0");
  assert.equal(plan.version, "1.0.0");
  assert.equal(plan.assets.length, 19);
  assert.deepEqual(
    plan.assets.map((asset) => asset.name),
    releaseAssets(),
  );
  assert.ok(plan.assets.every((asset) => asset.size > 0));
  assert.ok(plan.assets.every((asset) => asset.name !== "build.json"));
});

test("缺目标、错误版本、包或校验值不符不能当成完整发布", async () => {
  await assert.rejects(verifyRelease(dir, "1.0.1"), /不等于/);
  delete channel.targets["win32-x64"];
  writeFileSync(join(dir, latestPath(CHANNEL)), JSON.stringify(channel));
  await assert.rejects(verifyRelease(dir, "1.0.0"), /缺少装法/);
  channel.targets["win32-x64"] = {
    file: "ohaa-win32-x64.zip",
    size: 999,
    sha256: "a".repeat(64),
  };
  writeFileSync(join(dir, latestPath(CHANNEL)), JSON.stringify(channel));
  await assert.rejects(verifyRelease(dir, "1.0.0"), /channel\.json 对不上/);
  writeFileSync(join(dir, versionDir("1.0.0"), "Ohaa-arm64.dmg.sha256"), `${"0".repeat(64)}  Ohaa-arm64.dmg\n`);
  await assert.rejects(verifyRelease(dir, "1.0.0"), /\.sha256 对不上/);
});

test("GitHub 资产必须逐个存在、上传完成且与本地大小一致", async () => {
  const plan = await verifyRelease(dir, "1.0.0");
  const assets = plan.assets.map(({ name, size }) => ({ name, size, state: "uploaded" }));
  assert.doesNotThrow(() => verifyRemoteAssets({ assets }, plan));
  assert.throws(() => verifyRemoteAssets({ assets: assets.slice(1) }, plan), /缺失或大小不符/);
  assert.throws(
    () => verifyRemoteAssets({ assets: [{ ...assets[0], size: 0 }, ...assets.slice(1)] }, plan),
    /缺失或大小不符/,
  );
  assert.throws(
    () => verifyRemoteAssets({ assets: [{ ...assets[0], state: "open" }, ...assets.slice(1)] }, plan),
    /缺失或大小不符/,
  );
});
