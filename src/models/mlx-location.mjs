import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { LocalizedError, msg } from "../i18n/index.mjs";
import { isMLXASR, isMLXText } from "./mlx.mjs";

// Only an explicit external library can be borrowed. The managed store checks
// its own installation receipts before using, installing or updating a model.
export function borrowedMLXPath(model, storeDir) {
  if (!isMLXASR(model.id) && !isMLXText(model.id)) return null;
  const root = process.env.OHAA_MLX_MODELS;
  if (!root || !isAbsolute(root) || process.platform !== "darwin" || process.arch !== "arm64") return null;
  for (const name of [model.origin.repo, basename(model.origin.repo), model.id]) {
    const dir = join(root, name);
    if (dir === join(storeDir, model.id)) continue;
    try {
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      if (
        Object.values(model.files).every((f) => {
          const key = fingerprint(dir, f);
          return key && rejected.get(join(dir, f.path)) !== key;
        })
      )
        return dir;
    } catch {
      // A detached drive or a declined file permission must not prevent opening settings.
    }
  }
  return null;
}

const verified = new Map();
const rejected = new Map();
function fingerprint(dir, file) {
  const stat = lstatSync(join(dir, file.path), { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== file.size) return null;
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, file.sha256].join("/");
}

// Verify weights once before use and invalidate the cache on file replacement.
export async function verifyMLXFiles(model, dir, signal) {
  const invalid = () => new LocalizedError(msg("plans.mlxMissing"));
  const files = Object.values(model.files);
  const names = new Set(files.map((file) => file.path));
  const extra = readdirSync(dir).some(
    (name) =>
      /\.(?:safetensors|bin|pt|pth|pkl|py|json|model|jinja)$/iu.test(name) && !name.startsWith(".") && !names.has(name),
  );
  if (extra) throw invalid();
  for (const file of files) {
    signal?.throwIfAborted();
    const path = join(dir, file.path);
    const key = fingerprint(dir, file);
    if (!key) throw invalid();
    if (verified.get(path) === key) continue;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) hash.update(chunk);
    if (hash.digest("hex") !== file.sha256 || fingerprint(dir, file) !== key) {
      rejected.set(path, key);
      throw invalid();
    }
    rejected.delete(path);
    verified.set(path, key);
  }
}
