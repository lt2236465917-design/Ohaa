import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CHANNEL, latestPath, packageForTarget, versionDir } from "../../src/update/layout.mjs";

/** 在临时目录里摆一个整包发布，测试用的树很小 */
export async function publishTrees(root, version, trees) {
  const packages = join(root, versionDir(version));
  const latest = join(root, latestPath(""));
  mkdirSync(packages, { recursive: true });
  mkdirSync(latest, { recursive: true });
  const targets = {};
  for (const [target, tree] of Object.entries(trees)) {
    const file = packageForTarget(target);
    if (!file) throw new Error(`不认识的装法：${target}`);
    const archive = join(packages, file);
    if (target === "win32-x64") {
      if (process.platform === "win32") {
        execFileSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:SOURCE, $env:ARCHIVE)",
          ],
          { env: { ...process.env, SOURCE: tree, ARCHIVE: archive } },
        );
      } else {
        execFileSync("zip", ["-qr", archive, "app", "runtime"], { cwd: tree });
      }
    } else if (target.endsWith("-app")) {
      execFileSync("tar", ["-cJf", archive, "-C", dirname(tree), basename(tree)]);
    } else {
      execFileSync("tar", ["-cJf", archive, "-C", tree, "app", "runtime"]);
    }
    targets[target] = {
      file,
      sha256: createHash("sha256").update(readFileSync(archive)).digest("hex"),
      size: statSync(archive).size,
    };
  }
  const channel = { format: 1, version, electron: "44.0.0", targets };
  writeFileSync(join(latest, CHANNEL), JSON.stringify(channel));
  return channel;
}
