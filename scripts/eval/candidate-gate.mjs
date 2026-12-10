import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { identifyBuild } from "./candidate-build.mjs";

export async function checkCandidate(app, version) {
  const build = await identifyBuild(app);
  if (version && build.version !== version) throw Error("包内版本与发布计划不符");
  console.log("固定错例回归", build.version, build.id);
  execFileSync(
    process.execPath,
    [
      resolve(import.meta.dirname, "cli.mjs"),
      "regress",
      "--app",
      app,
      "--expected-build",
      build.id,
      ...(process.env.OHAA_EVAL_PRIVATE_DIR ? ["--private-dir", process.env.OHAA_EVAL_PRIVATE_DIR] : []),
      ...(process.env.OHAA_EVAL_DELIVERY_EVIDENCE ? ["--evidence", process.env.OHAA_EVAL_DELIVERY_EVIDENCE] : []),
    ],
    { stdio: "inherit" },
  );
}
