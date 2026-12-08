import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createTranslator, LocalizedError } from "../../src/i18n/index.mjs";
import { CHANNEL, latestPath, versionDir, WINDOWS_ARCHIVE } from "../../src/update/layout.mjs";
import { createRelease, DOWNLOAD_URL, downloadBase, finishDownload, parseChannel } from "../../src/update/release.mjs";
import { compareVersions, parseVersion } from "../../src/update/versions.mjs";

const zh = createTranslator("zh-CN");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ohaa-release-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fixture(data = Buffer.from("更新包内容，续传和校验")) {
  const root = join(dir, "release with spaces");
  const version = "1.2.3";
  const entry = { file: WINDOWS_ARCHIVE, sha256: digest(data), size: data.length };
  const channel = { format: 1, version, electron: "44.0.0", targets: { "win32-x64": entry } };
  const packageDir = join(root, versionDir(version));
  mkdirSync(packageDir, { recursive: true });
  mkdirSync(join(root, latestPath("")), { recursive: true });
  writeFileSync(join(packageDir, entry.file), data);
  writeFileSync(join(root, latestPath(CHANNEL)), JSON.stringify(channel));
  const release = createRelease({ env: { ...process.env, OHAA_INSTALL_BASE: root } });
  return { root, data, version, entry, channel, release, cacheDir: join(dir, "cache") };
}

test("版本号按数比较，预发版比正式版旧", () => {
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.ok(compareVersions("1.0.0", "0.99.99") > 0);
  assert.ok(compareVersions("0.6.0", "0.6.0-rc.1") > 0);
  assert.ok(compareVersions("0.6.0-rc.10", "0.6.0-rc.9") > 0);
  assert.equal(compareVersions("0.6.0", "0.6.0"), 0);
  assert.ok(compareVersions("0.5.9", "0.6.0") < 0);
  assert.equal(parseVersion("v0.10.1"), "0.10.1");
  for (const bad of ["<html>", "", null, undefined, "v1.2", "latest"]) assert.equal(parseVersion(bad), null);
});

test("下载地址支持网址和本机目录，包括空格、中文和 Windows 路径", () => {
  assert.equal(downloadBase({}), DOWNLOAD_URL);
  assert.equal(downloadBase({ OHAA_INSTALL_BASE: "https://example.com/releases/" }), "https://example.com/releases");
  assert.equal(downloadBase({ OHAA_INSTALL_BASE: "C:\\a b\\发布" }), "file:///C:/a%20b/%E5%8F%91%E5%B8%83");
});

test("Windows 重命名遇占用先重试，持续占用则复制并删除部分文件；其他错误直接抛出", async () => {
  const part = join(dir, "file.part");
  const file = join(dir, "file");
  writeFileSync(part, "package");
  let attempts = 0;
  await finishDownload(part, file, {
    platform: "win32",
    rename: () => {
      attempts++;
      if (attempts < 3) throw Object.assign(new Error("busy"), { code: "EPERM" });
      copyFileSync(part, file);
      rmSync(part);
    },
    delay: async () => {},
  });
  assert.equal(attempts, 3);
  assert.equal(readFileSync(file, "utf8"), "package");
  writeFileSync(part, "again");
  attempts = 0;
  await finishDownload(part, file, {
    platform: "win32",
    rename: () => {
      attempts++;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    },
    delay: async () => {},
  });
  assert.equal(attempts, 3);
  assert.equal(readFileSync(file, "utf8"), "again");
  assert.equal(existsSync(part), false);
  writeFileSync(part, "keep");
  await assert.rejects(
    finishDownload(part, file, {
      platform: "win32",
      rename: () => {
        throw Object.assign(new Error("wrong"), { code: "ENOENT" });
      },
      delay: async () => {},
    }),
    /wrong/,
  );
  assert.equal(existsSync(part), true);
  await assert.rejects(
    finishDownload(part, file, {
      platform: "darwin",
      rename: () => {
        throw Object.assign(new Error("busy"), { code: "EPERM" });
      },
      delay: async () => {},
    }),
    /busy/,
  );
});

test("channel 校验格式、版本、每种装法的文件名、sha256 和大小", () => {
  const { channel, entry } = fixture();
  assert.deepEqual(parseChannel(JSON.stringify(channel)), {
    version: channel.version,
    electron: channel.electron,
    targets: channel.targets,
  });
  const bad = [
    { ...channel, format: 0 },
    { ...channel, electron: "" },
    { ...channel, targets: [] },
    { ...channel, targets: { "win32-x64": { ...entry, file: "../../etc/passwd" } } },
    { ...channel, targets: { "win32-x64": { ...entry, file: "Ohaa-Setup-x64.exe" } } },
    { ...channel, targets: { "win32-x64": { ...entry, sha256: "A".repeat(64) } } },
    { ...channel, targets: { "win32-x64": { ...entry, size: 0 } } },
    { ...channel, targets: { "win32-x64": { ...entry, size: 1.5 } } },
    { ...channel, targets: { "win32-x64": { ...entry, size: 2 * 1024 ** 3 + 1 } } },
    { ...channel, targets: { "win32-x64": { ...entry, size: Number.MAX_SAFE_INTEGER + 1 } } },
    { ...channel, targets: { stranger: entry } },
  ];
  for (const item of bad) assert.throws(() => parseChannel(JSON.stringify(item)), LocalizedError);
  assert.throws(() => parseChannel("<html>"), LocalizedError);
  assert.throws(() => parseChannel(JSON.stringify({ ...channel, version: "../bad" })), LocalizedError);
  assert.throws(
    () => parseChannel(JSON.stringify({ ...channel, format: 2, version: "2.0.0" })),
    (error) => {
      assert.match(zh.text(error.problem), /2\.0\.0 需要重新安装才能升级/);
      return true;
    },
  );
});

test("从本机读取 channel 并下载整包，核对后缓存，重跑不访问源文件", async () => {
  const f = fixture();
  assert.deepEqual(await f.release.channel(5), {
    version: f.version,
    electron: f.channel.electron,
    targets: f.channel.targets,
  });
  const progress = [];
  const path = await f.release.fetchPackage(f.version, f.entry, {
    cacheDir: f.cacheDir,
    onProgress: (value) => progress.push(value),
  });
  assert.deepEqual(readFileSync(path), f.data);
  assert.deepEqual(progress.at(-1), { downloadedBytes: f.entry.size, totalBytes: f.entry.size });
  rmSync(join(f.root, versionDir(f.version), f.entry.file));
  assert.equal(await f.release.fetchPackage(f.version, f.entry, { cacheDir: f.cacheDir }), path);
});

test("从 .part 断点续传，恰好下完整但尚未改名的包也可恢复", async () => {
  const f = fixture(Buffer.from("abcdefghijklmnopqrstuvwxyz"));
  mkdirSync(f.cacheDir);
  const part = join(f.cacheDir, `${f.entry.file}.part`);
  writeFileSync(part, f.data.subarray(0, 8));
  const progress = [];
  const path = await f.release.fetchPackage(f.version, f.entry, {
    cacheDir: f.cacheDir,
    onProgress: (value) => progress.push(value),
  });
  assert.equal(progress[0].downloadedBytes, 8);
  assert.deepEqual(readFileSync(path), f.data);
  assert.equal(existsSync(part), false);
  rmSync(path);
  writeFileSync(part, f.data);
  rmSync(join(f.root, versionDir(f.version), f.entry.file));
  assert.deepEqual(readFileSync(await f.release.fetchPackage(f.version, f.entry, { cacheDir: f.cacheDir })), f.data);
});

test("大小或校验值不符时删掉坏包，失效缓存重新下载", async () => {
  const f = fixture();
  const source = join(f.root, versionDir(f.version), f.entry.file);
  for (const entry of [
    { ...f.entry, sha256: "a".repeat(64) },
    { ...f.entry, size: f.entry.size + 1 },
  ]) {
    await assert.rejects(f.release.fetchPackage(f.version, entry, { cacheDir: f.cacheDir }), (error) => {
      assert.match(zh.text(error.problem), /下载的更新数据.*与发布的不符/);
      return true;
    });
    assert.equal(existsSync(join(f.cacheDir, entry.file)), false);
    assert.equal(existsSync(join(f.cacheDir, `${entry.file}.part`)), false);
  }
  writeFileSync(join(f.cacheDir, f.entry.file), Buffer.alloc(f.entry.size));
  assert.deepEqual(readFileSync(await f.release.fetchPackage(f.version, f.entry, { cacheDir: f.cacheDir })), f.data);
  rmSync(source);
});

test("下载地址不可达时说出 URL；非法包名不能写出缓存目录", async () => {
  const f = fixture();
  rmSync(join(f.root, versionDir(f.version), f.entry.file));
  await assert.rejects(f.release.fetchPackage(f.version, f.entry, { cacheDir: f.cacheDir }), (error) => {
    assert.match(zh.text(error.problem), /无法连接.*download\/v1\.2\.3\/ohaa-win32-x64\.zip/);
    return true;
  });
  await assert.rejects(
    f.release.fetchPackage(f.version, { ...f.entry, file: "../escape" }, { cacheDir: f.cacheDir }),
    LocalizedError,
  );
  rmSync(join(f.root, latestPath(CHANNEL)));
  await assert.rejects(f.release.channel(5), (error) => {
    assert.match(zh.text(error.problem), /latest\/download\/channel\.json/);
    return true;
  });
});
