import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { DEFAULT_TRANSCRIBER, findModel } from "../../../src/models/catalog.mjs";
import { MINICPM } from "../../../src/models/minicpm.mjs";
import { MLX_EDITORS, MLX_RECOGNIZERS } from "../../../src/models/mlx-models.mjs";
import { createModelStore } from "../../../src/models/store.mjs";
import { resolvePaths } from "../../../src/storage/paths.mjs";

export function modelPaths({ home, models } = {}) {
  const base = home ? resolve(home) : resolvePaths().home;
  return { home: base, models: models ? resolve(models) : join(base, "models") };
}

export const helper = resolve(
  import.meta.dirname,
  "../../../build",
  process.platform === "win32" ? "minicpm-helper.exe" : "minicpm-helper",
);
const qwen = findModel(DEFAULT_TRANSCRIBER);
const gguf = (model, kind, tier) => ({
  id: model.id,
  kind,
  tier,
  repo: model.origin.repo,
  runtime: kind === "asr" ? model.engine : "minicpm-helper",
  format: "gguf",
  vocabulary: model.vocabulary,
  model,
});
const recognizer = (id, repo, type, bits, bytes, runtime = "mlx-audio", terms = true, optional = false) => ({
  id,
  repo,
  type,
  bits,
  bytes,
  runtime,
  kind: "asr",
  tier: "both",
  format: "mlx",
  optional,
  vocabulary: terms ? qwen.vocabulary : undefined,
});
const editor = (id, repo, tier, bits, bytes, optional = false) => ({
  id,
  repo,
  bits,
  bytes,
  tier,
  kind: "text",
  format: "mlx",
  optional,
  runtime: tier === "light" ? "mlx-lm" : "mlx-vlm",
  type: tier === "light" ? "llama" : "minicpm5_moe",
  modelId: tier === "light" ? "minicpm5-2b" : "minicpm5-15b-a2.5b",
});

// Sizes refer to safetensors only, not to the repository size or runtime memory.
// Cross-check them before starting a run so a half-downloaded shard cannot pass as a model.
function qwenVariants(size, sizes) {
  return [4, 5, 6, 8, null].map((bits, index) =>
    recognizer(
      `q${size === "0.6" ? "06" : "17"}-${bits ?? "bf16"}`,
      `mlx-community/Qwen3-ASR-${size}B-${bits ? `${bits}bit` : "bf16"}`,
      "qwen3_asr",
      bits,
      sizes[index],
      "mlx-audio",
      true,
      !bits,
    ),
  );
}

export const catalog = [
  gguf(qwen, "asr", "both"),
  ...MINICPM.map((model) => gguf(model, "text", model.id === "minicpm5-2b" ? "light" : "pro")),
  ...qwenVariants("0.6", [708236945, 782735089, 857233233, 1006229426, 1564921888]),
  ...qwenVariants("1.7", [1603081617, 1818138127, 2033194557, 2463307541, 4076186653]),
  recognizer("tw06-8", "Maxkuo/Qwen3-ASR-0.6B-zh-TW-mlx-q8", "qwen3_asr", 8, 835619431, "mlx-qwen3-asr"),
  recognizer("tw17-8", "Maxkuo/Qwen3-ASR-1.7B-zh-TW-mlx-q8", "qwen3_asr", 8, 2169903389, "mlx-qwen3-asr"),
  recognizer("fun-4", "mlx-community/Fun-ASR-Nano-2512-4bit", "funasr", 4, 1319780726, "mlx-audio-plus"),
  recognizer("fun-8", "mlx-community/Fun-ASR-Nano-2512-8bit", "funasr", 8, 1546273485, "mlx-audio-plus"),
  recognizer("fun-bf16", "mlx-community/Fun-ASR-Nano-2512", "fun_asr_nano", null, 1659734710),
  recognizer("sense-4", "vanch007/SenseVoiceSmall-4bit", "sensevoice", 4, 152343225, "mlx-audio", false),
  recognizer("sense-f32", "mlx-community/SenseVoiceSmall", "sensevoice", null, 936100124, "mlx-audio", false),
  recognizer(
    "fire-f32",
    "mlx-community/FireRedASR2-AED-mlx",
    "fireredasr2",
    null,
    4565783672,
    "mlx-audio",
    false,
    true,
  ),
  editor("mini2-4", "openbmb/MiniCPM5-2B-MLX", "light", 4, 1416035216),
  editor("mini2-6", "abenzerps/MiniCPM5-2B-MLX-6bit", "light", 6, 2045180779),
  editor("mini2-8", "mlx-community/MiniCPM5-2B-8bit", "light", 8, 2674327290),
  editor("mini15-4", "openbmb/MiniCPM5-15B-A2.5B-MLX", "pro", 4, 9220689496),
  editor("mini15-8", "Xylolabs/MiniCPM5-15B-A2.5B-MLX-8bit", "pro", 8, 15480211542),
  editor("mini2-bf16", "mlx-community/MiniCPM5-2B-bf16", "light", null, 5033557048, true),
  editor("mini15-5d", "gpustack/MiniCPM5-15B-A2.5B-MLX-5bit-dynamic", "pro", 5, 11354017664, true),
];

const regular = (file) => {
  const stat = statSync(file, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0;
};
function json(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw Error(`缺失或损坏 ${basename(path)}`);
  }
}

function mlxFiles(entry, dir) {
  const config = json(join(dir, "config.json"));
  if (config.model_type !== entry.type) throw Error("模型架构不符");
  const required = ["config.json"];
  let quant = config.quantization ?? config.quantization_config;
  if (entry.runtime === "mlx-qwen3-asr") {
    required.push("quantization_config.json");
    quant = json(join(dir, "quantization_config.json"));
  }
  const bits = quant?.bits ?? quant?.quantization?.bits ?? quant?.q_bits ?? null;
  if (bits !== entry.bits) throw Error("量化精度不符");
  const files = readdirSync(dir);
  if (entry.kind === "text")
    required.push("tokenizer.json", "tokenizer_config.json", "chat_template.jinja", "generation_config.json");
  else if (entry.type === "sensevoice") required.push("am.mvn", "chn_jpn_yue_eng_ko_spectok.bpe.model");
  else if (entry.type === "fireredasr2") required.push("cmvn.json", "dict.txt", "train_bpe1000.model");
  else if (entry.type === "fun_asr_nano") {
    for (const f of [
      "config.json",
      "tokenizer.json",
      "tokenizer_config.json",
      "vocab.json",
      "merges.txt",
      "generation_config.json",
    ])
      required.push(join("Qwen3-0.6B", f));
  } else {
    required.push("vocab.json", "merges.txt", "tokenizer_config.json");
    if (entry.type === "funasr") required.push("tokenizer.json");
    if (entry.runtime === "mlx-audio")
      required.push("preprocessor_config.json", "chat_template.json", "generation_config.json");
  }
  const shards = files.filter((f) => f.endsWith(".safetensors")).sort();
  if (!shards.length) throw Error("缺少权重");
  if (files.includes("model.safetensors.index.json")) {
    const index = json(join(dir, "model.safetensors.index.json"));
    const wanted = new Set(Object.values(index.weight_map ?? {}));
    if (!wanted.size || shards.length !== wanted.size || !shards.every((name) => wanted.has(name)))
      throw Error("权重与分片索引不符");
  } else if (shards.length > 1 && entry.id !== "sense-4") throw Error("缺少权重索引");
  for (const rel of [...required, ...shards]) if (!regular(join(dir, rel))) throw Error(`缺少 ${rel}`);
  if (shards.reduce((n, f) => n + statSync(join(dir, f)).size, 0) !== entry.bytes)
    throw Error("权重体积不符，请核对版本或缺失分片");
  const paths = new Set([
    ...required,
    ...shards,
    ...files.filter((name) => /\.(json|jinja|model|txt)$/i.test(name) && !name.startsWith(".")),
  ]);
  return {
    files: [...paths].sort(),
    quantization: bits
      ? {
          bits,
          groupSize: quant?.group_size,
          mode: quant?.mode,
          overrides: Object.values(quant).filter((v) => v?.bits).length,
        }
      : null,
  };
}

// Purely local discovery. Never call the app's ensure/prepare/download methods here.
export function locate(entry, { home, models = join(home, "models") } = modelPaths()) {
  const library = join(home, "models");
  const root = entry.kind === "text" ? join(library, "openbmb") : library;
  const candidates =
    entry.format === "gguf"
      ? [join(root, entry.id)]
      : [join(models, entry.repo), join(models, basename(entry.repo)), join(models, entry.id)];
  if (models === library && entry.format === "mlx") {
    const releases = entry.kind === "text" ? MLX_EDITORS : MLX_RECOGNIZERS;
    const model = releases.find((item) => item.origin.repo === entry.repo);
    if (model) {
      const store = createModelStore({ dir: root });
      if (store.isInstalled(model) && !store.isBorrowed(model)) candidates.unshift(store.dirOf(model));
    }
  }
  const dir = candidates.find(existsSync);
  if (!dir) return { ...entry, error: "未找到目录" };
  try {
    let info;
    if (entry.format === "gguf") {
      if (entry.kind === "text") {
        if (!regular(helper)) throw Error("缺少 minicpm-helper");
        if (!createModelStore({ dir: root }).isInstalled(entry.model)) throw Error("本机安装记录不符");
        if (process.env.OHAA_MINICPM_URL) throw Error("基线仅使用内置 helper，请移除进程的 OHAA_MINICPM_URL");
      }
      const files = Object.values(entry.model.files);
      if (files.some((file) => statSync(join(dir, file.path), { throwIfNoEntry: false })?.size !== file.size))
        throw Error("GGUF 大小不符");
      info = { files: files.map((f) => f.path), quantization: { format: entry.kind === "asr" ? "Q8_0" : "Q4_K_M" } };
    } else info = mlxFiles(entry, dir);
    const bytes = info.files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
    return { ...entry, ...info, dir, bytes };
  } catch (e) {
    return { ...entry, error: e.message };
  }
}

export async function fingerprint(entry, key) {
  const files = [];
  for (const f of entry.files) {
    const stream = createReadStream(join(entry.dir, f));
    const hash = createHash("sha256");
    for await (const chunk of stream) hash.update(chunk);
    const digest = hash.digest("hex");
    if (entry.model && !Object.values(entry.model.files).some((x) => x.path === f && x.sha256 === digest))
      throw Error(`本机模型校验失败 ${entry.id}`);
    files.push([f, digest]);
  }
  const { id, repo, bytes, runtime, quantization } = entry;
  return {
    id,
    repo,
    bytes,
    runtime,
    quantization,
    hotwords: entry.kind === "asr" ? Boolean(entry.vocabulary) : undefined,
    hash: key(files),
    files,
  };
}
