import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTranslator, LocalizedError } from "../../src/i18n/index.mjs";
import { createBundles } from "../../src/update/bundle.mjs";
import { appTarget } from "../../src/update/layout.mjs";
import { createRelease } from "../../src/update/release.mjs";
import { publishTrees } from "../helpers/release.mjs";

const macOnly = { skip: process.platform !== "darwin" && "macOS 的 Ohaa.app", timeout: 60_000 };
const zh = createTranslator("zh-CN");

/** 带临时签名的最小应用包 */
function app(parent, version) {
  const path = join(parent, "Ohaa.app");
  mkdirSync(join(path, "Contents", "MacOS"), { recursive: true });
  copyFileSync("/bin/sleep", join(path, "Contents", "MacOS", "Ohaa"));
  writeFileSync(
    join(path, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.lt2236465917-design.ohaa</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleExecutable</key><string>Ohaa</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`,
  );
  execFileSync("/usr/bin/codesign", ["--sign", "-", "--force", "--deep", path], { stdio: "ignore" });
  return path;
}

test("签名完好的 App 若开发者不同，仍不能替换已安装的版本", macOnly, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-team-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const applications = join(dir, "applications");
  const incoming = join(dir, "incoming");
  const shims = join(dir, "shims");
  for (const path of [applications, incoming, shims]) mkdirSync(path);
  const installed = app(applications, "1.0.0");
  const newer = app(incoming, "1.0.1");
  const base = join(dir, "release");
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const channel = await publishTrees(base, "1.0.1", { [appTarget(arch)]: newer });

  // 真正验签；只替换开发者编号，才能单独触发开发者不一致的分支。
  writeFileSync(
    join(shims, "codesign"),
    `#!/bin/sh
if [ "$1" = "-dv" ]; then
  case "$2" in *.new) echo 'TeamIdentifier=INCOMING' >&2 ;; *) echo 'TeamIdentifier=INSTALLED' >&2 ;; esac
  exit 0
fi
exec /usr/bin/codesign "$@"
`,
    { mode: 0o755 },
  );
  const originalPath = process.env.PATH;
  process.env.PATH = `${shims}:${originalPath ?? ""}`;
  t.after(() => {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  });
  const env = { ...process.env, OHAA_INSTALL_BASE: base };
  const bundles = createBundles({ env, release: createRelease({ env }), arch });
  await assert.rejects(bundles.stage(channel, installed, { cacheDir: join(dir, "cache") }), (error) => {
    assert.ok(error instanceof LocalizedError);
    assert.match(zh.text(error.problem), /不是同一开发者签名（INCOMING，已安装的是 INSTALLED）/);
    return true;
  });
  assert.deepEqual(readdirSync(applications), ["Ohaa.app"]);
});
