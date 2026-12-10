#!/usr/bin/env node
// 把 Ohaa 打成一个可以双击的 macOS 应用：dist/Ohaa-darwin-<架构>/Ohaa.app
// 用法：npm run dist
//
// 平时用 ohaa 命令启动就够了。打成应用的区别是：三项系统权限记在"Ohaa"自己名下
// （而不是启动它的终端名下），并且可以设成登录时自动启动。
// 应用里装的是 src、编好的小帮手和运行时依赖；测试、脚本、命令行入口都不进去。怎么打、怎么签名在 mac-app.mjs。

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { buildHelper } from "../../src/cli/native-helper.mjs";
import { identifyBuild } from "../eval/candidate-build.mjs";
import { packageMacApp } from "./mac-app.mjs";
import { signingConfig } from "./signing.mjs";

const packageDir = resolve(import.meta.dirname, "../..");
// 先读：配错了在编译、打包之前就说
const signing = signingConfig(packageDir);
const betaVersion = process.argv.includes("--beta") ? "1.0.2-beta.1" : null;
if (betaVersion && !signing?.notaryProfile) {
  throw new Error("Beta 需要 Developer ID 和钥匙串公证档案。请配置 MAC_SIGNING_IDENTITY 和 MAC_NOTARY_PROFILE。");
}
const out = betaVersion ? join(packageDir, "dist", betaVersion, "notarized") : join(packageDir, "dist");

buildHelper(packageDir);
const appPath = await packageMacApp({ packageDir, arch: process.arch, out, signing, betaVersion });
if (betaVersion) {
  execFileSync("syspolicy_check", ["distribution", appPath], { stdio: "inherit" });
  const archive = join(out, `Ohaa-${betaVersion}-mac-${process.arch}.zip`);
  execFileSync("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", appPath, archive]);
  const checksum = execFileSync("shasum", ["-a", "256", basename(archive)], { cwd: out });
  writeFileSync(`${archive}.sha256`, checksum);
}
const how = signing === null ? "本机签名" : `${signing.identity}${signing.notaryProfile ? "，已公证" : "，没公证"}`;
console.log(`\n打好了（${how}）：${appPath}`);

// 本机候选包验收。用包内代码复测私有案例，退出码随回归结果传回 npm。
const candidate = await identifyBuild(appPath);
execFileSync(
  process.execPath,
  [
    join(packageDir, "scripts/eval/cli.mjs"),
    "regress",
    "--app",
    appPath,
    "--expected-build",
    candidate.id,
    ...(process.env.OHAA_EVAL_PRIVATE_DIR ? ["--private-dir", process.env.OHAA_EVAL_PRIVATE_DIR] : []),
    ...(process.env.OHAA_EVAL_DELIVERY_EVIDENCE ? ["--evidence", process.env.OHAA_EVAL_DELIVERY_EVIDENCE] : []),
  ],
  { cwd: packageDir, stdio: "inherit" },
);
