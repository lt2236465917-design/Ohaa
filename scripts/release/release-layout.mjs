import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANNEL, latestPath, packageAssets, releaseAssets, TARGETS, versionDir } from "../../src/update/layout.mjs";
import { parseChannel } from "../../src/update/release.mjs";

/** 发布包很大，校验时不整个读进内存 */
export async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * 上传前核对完整发布；打包中断留下的目录不能当成已经打好的发布。
 * @returns {Promise<{ version: string, assets: { name: string, path: string, size: number }[] }>}
 */
export async function verifyRelease(dir, expectedVersion) {
  const latest = join(dir, latestPath(""));
  const channel = parseChannel(readFileSync(join(latest, CHANNEL), "utf8"));
  if (channel.version !== expectedVersion) throw new Error(`发布版本 ${channel.version} 不等于 ${expectedVersion}`);
  const missing = TARGETS.filter((target) => !channel.targets[target]);
  if (missing.length) throw new Error(`${CHANNEL} 缺少装法：${missing.join("、")}`);
  const packages = join(dir, versionDir(channel.version));
  for (const name of packageAssets()) {
    const path = join(packages, name);
    const size = statSync(path).size;
    if (size <= 0 || size > 2 * 1024 ** 3) throw new Error(`${name} 的大小不能上传到 GitHub：${size}`);
    const digest = await sha256(path);
    const [expected, named] = readFileSync(`${path}.sha256`, "utf8").trim().split(/\s+/);
    if (expected !== digest || named !== name) throw new Error(`${name} 和它的 .sha256 对不上`);
    const target = Object.values(channel.targets).find((entry) => entry.file === name);
    if (target && (target.sha256 !== digest || target.size !== size)) throw new Error(`${name} 和 ${CHANNEL} 对不上`);
  }
  const assets = releaseAssets().map((name) => {
    const path = join(["channel.json", "install.sh", "install.ps1"].includes(name) ? latest : packages, name);
    const size = statSync(path).size;
    if (size <= 0) throw new Error(`${name} 是空的`);
    return { name, path, size };
  });
  return { version: channel.version, assets };
}

/** gh 返回的资产必须包含每个本地文件，且大小相同 */
export function verifyRemoteAssets(remote, plan) {
  if (!Array.isArray(remote?.assets)) throw new Error("GitHub 没有返回资产列表");
  for (const local of plan.assets) {
    const matches = remote.assets.filter((asset) => asset.name === local.name);
    if (
      matches.length !== 1 ||
      matches[0].size !== local.size ||
      (matches[0].state && matches[0].state !== "uploaded")
    ) {
      throw new Error(`GitHub 上的 ${local.name} 缺失或大小不符（本地 ${local.size} 字节）`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [mode, path, version] = process.argv.slice(2);
    if (mode === "plan" && path && version) {
      console.log(JSON.stringify(await verifyRelease(path, version)));
    } else if (mode === "remote" && path) {
      verifyRemoteAssets(JSON.parse(readFileSync(0, "utf8")), JSON.parse(readFileSync(path, "utf8")));
    } else {
      throw new Error("用法：release-layout.mjs plan <发布目录> <版本> | remote <计划文件>");
    }
  } catch (error) {
    console.error(`release-layout：${error.message}`);
    process.exitCode = 1;
  }
}
