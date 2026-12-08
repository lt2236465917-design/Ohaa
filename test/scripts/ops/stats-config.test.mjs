import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, ELECTRON_RUN_AS_NODE: "1" };

function run(file, extra = {}) {
  return spawnSync(process.execPath, [resolve(root, file)], { env: { ...env, ...extra }, encoding: "utf8" });
}

test("图片域名为空时不把 GitHub Releases 当成腾讯云 CDN 查询", () => {
  const result = run("scripts/ops/stats.mjs");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GitHub Releases 尚未适配 CDN 流量统计/);
});

test("CDN 封顶必须明确指定有效域名，再检查密钥", () => {
  for (const domain of ["", "example.com/path", "-invalid.example", `${"a".repeat(64)}.example`]) {
    const result = run("scripts/ops/cdn-cap.mjs", { OHAA_CDN_DOMAIN: domain });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /OHAA_CDN_DOMAIN 不是有效的 CDN 域名/);
  }
  const result = run("scripts/ops/cdn-cap.mjs", { OHAA_CDN_DOMAIN: "cdn.example.com" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /环境里没有腾讯云密钥/);
});

test("封顶域名从本机配置传给子进程，环境变量优先", { skip: process.platform === "win32" }, (t) => {
  const fixture = mkdtempSync(join(tmpdir(), "ohaa-cdn-config-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const dir = join(fixture, "scripts", "release");
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "with-cos-key.sh");
  copyFileSync(join(root, "scripts", "release", "with-cos-key.sh"), script);
  writeFileSync(join(fixture, ".machine.env"), "COS_BUCKET=test\nCOS_REGION=test\nOHAA_CDN_DOMAIN=config.example\n");
  const credentials = { TENCENTCLOUD_SECRET_ID: "test", TENCENTCLOUD_SECRET_KEY: "test" };
  const execute = (extra) =>
    spawnSync("bash", [script, process.execPath, "-p", "process.env.OHAA_CDN_DOMAIN"], {
      env: { ...env, ...credentials, ...extra },
      encoding: "utf8",
    });
  const configured = execute({});
  assert.equal(configured.status, 0, configured.stderr);
  assert.equal(configured.stdout.trim(), "config.example");
  const override = execute({ OHAA_CDN_DOMAIN: "env.example" });
  assert.equal(override.status, 0, override.stderr);
  assert.equal(override.stdout.trim(), "env.example");
});
