import { readFileSync } from "node:fs";
import { join } from "node:path";

export function betaVersionOf(appDir) {
  const version = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).ohaaBetaVersion;
  return typeof version === "string" && /^\d+\.\d+\.\d+-beta\.\d+$/.test(version) ? version : null;
}
