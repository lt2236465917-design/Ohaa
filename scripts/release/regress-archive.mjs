// ship 已在生成上传计划时核对所有资产与 channel 中的校验和。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appArchiveName } from "../../src/update/layout.mjs";
import { checkCandidate } from "../eval/candidate-gate.mjs";

const [file, version] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(file, "utf8"));
const archive = plan.assets.find((item) => item.name === appArchiveName(process.arch));
if (process.platform !== "darwin" || !archive || plan.version !== version) throw Error("发布计划缺少本机 macOS 候选包");
const temp = mkdtempSync(join(tmpdir(), "ohaa-release-regress-"));
try {
  execFileSync("tar", ["-xJf", archive.path, "-C", temp]);
  await checkCandidate(join(temp, "Ohaa.app"), version);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
