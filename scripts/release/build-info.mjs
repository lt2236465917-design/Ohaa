import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signingConfig } from "../build/signing.mjs";

export function assertCleanBuild(signing, status) {
  if (signing?.notaryProfile && status.trim()) throw new Error("签名公证的发布必须从干净的工作区打包");
}

export function buildInfo(version, commit, signing, hasMacApp) {
  return {
    version,
    commit,
    signingIdentity: signing?.identity ?? null,
    notarized: !!signing?.notaryProfile && hasMacApp,
  };
}

export function verifyBuild(dir, version, commit, signing) {
  const build = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
  if (build.version !== version) throw new Error("构建版本不符");
  if (build.commit !== commit) throw new Error("构建提交不符");
  if (!signing?.identity || build.signingIdentity !== signing.identity) throw new Error("构建签名身份不符");
  if (!signing.notaryProfile || build.notarized !== true) throw new Error("构建未公证");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [dir, version] = process.argv.slice(2);
    if (!dir || !version) throw new Error("用法：build-info.mjs <发布目录> <版本>");
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    verifyBuild(dir, version, commit, signingConfig(process.cwd()));
  } catch (error) {
    console.error(`构建信息不匹配：${error.message}`);
    process.exitCode = 1;
  }
}
