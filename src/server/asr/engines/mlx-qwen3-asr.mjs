import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { verifyMLXFiles } from "../../../models/mlx-location.mjs";
import { createMLXWorker, resolveMLXPython } from "../../mlx/runtime.mjs";

export async function version() {
  const python = resolveMLXPython({ home: process.env.OHAA_HOME });
  if (!python) throw new Error("MLX runtime not installed");
  const lib = join(dirname(python), "..", "lib");
  for (const name of readdirSync(lib).filter((name) => /^python3\.\d+$/.test(name))) {
    const entries = readdirSync(join(lib, name, "site-packages"));
    const pkg = entries.find((name) => /^mlx_qwen3_asr-[\w.]+\.dist-info$/.test(name));
    if (pkg) return pkg.slice("mlx_qwen3_asr-".length, -".dist-info".length);
  }
  throw new Error("mlx-qwen3-asr is unavailable");
}

export const FAMILIES = Object.freeze({
  "qwen3-asr": Object.freeze({
    config: (file) => dirname(file("config.json")),
    vocabulary: Object.freeze({ hotwords: (terms) => ({ vocabulary: terms }) }),
  }),
});

export async function load({ model, file, options = {} }) {
  const family = FAMILIES[model.family];
  const path = family.config(file);
  const { signal, home, onWorker } = options;
  await verifyMLXFiles(model, path, signal);
  const worker = createMLXWorker({ runtime: model.runtime, path, cpu: options.backend === "cpu", home, onWorker });
  try {
    const { backend } = await worker.load({ signal });
    return {
      backend,
      async transcribe(samples, { vocabulary = [], signal } = {}) {
        return worker.transcribe(samples, { ...family.vocabulary.hotwords(vocabulary), signal });
      },
      dispose: () => worker.close(),
    };
  } catch (error) {
    await worker.close();
    throw error;
  }
}
