import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findChatVendor } from "../../../src/server/chat/vendors.mjs";
import { digestSpeech, priorAudio } from "../holdout.mjs";
import { addTrialTerms, verifySnapshot, vocabularyFor } from "../vocabulary-snapshot.mjs";
import { catalog } from "./models.mjs";
import { validateReferences } from "./quality.mjs";
import { benchmarkPolicy } from "./ranking.mjs";

export function read(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw Error(`无法读取 JSON，请检查文件和格式 ${path}`);
  }
}

export function dataset(dir, key, labelsPath) {
  const data = read(join(dir, "dataset.json"));
  if (
    !Array.isArray(data.cases) ||
    !data.cases.length ||
    key(data.cases) !== data.dataset ||
    new Set(data.cases.map((c) => c.id)).size !== data.cases.length ||
    data.cases.some(
      (c) =>
        typeof c.id !== "string" ||
        !/^\d{3,}$/.test(c.id) ||
        !/^[a-f0-9]{64}$/.test(c.digest) ||
        !Number.isFinite(c.duration) ||
        c.duration <= 0,
    )
  )
    throw Error("冻结样本清单无效或已变更");
  const available = readdirSync(dir).filter((f) => /^(labels|人工答案-[a-f0-9]+)\.json$/u.test(f));
  if (!labelsPath && available.length > 1) throw Error("找到多份人工答案，请用 --labels 选择");
  const file = labelsPath ?? (available.length ? join(dir, available[0]) : null);
  const labels = file ? read(file) : { dataset: data.dataset, answers: {} };
  const coverage = validateReferences(data, labels);
  return { data, labels, coverage };
}

export async function verifyAudio({ dir, data, previous = [], hash, key, decode = true }) {
  const { fileDigests, pcmDigests, prior } = await priorAudio({ sources: previous, read, key, hash });
  const original = new Set(),
    decoded = new Set();
  for (const c of data.cases) {
    const path = join(dir, "audio", `${c.id}.webm`);
    if (!existsSync(path)) throw Error(`缺少录音 #${c.id}`);
    const bytes = readFileSync(path);
    if (hash(bytes) !== c.digest) throw Error(`原始录音已变更 #${c.id}`);
    if (fileDigests.has(c.digest)) throw Error(`录音 #${c.id} 与已用集合重叠`);
    original.add(c.digest);
    if (decode) {
      const digest = await digestSpeech(bytes, hash);
      if (pcmDigests.has(digest)) throw Error(`录音 #${c.id} 与已用音频解码后相同`);
      if (c.pcmDigest && c.pcmDigest !== digest) throw Error(`解码录音已变更 #${c.id}`);
      decoded.add(digest);
    }
  }
  if (original.size !== data.cases.length || (decode && decoded.size !== data.cases.length))
    throw Error("集合含有重复录音，请先去重");
  return prior.map((item) => item.data.dataset);
}

const asList = (value) => (typeof value === "string" ? value.split(",").map((s) => s.trim()) : value);
function choices(input, allowed, label) {
  const list = asList(input);
  if (
    !Array.isArray(list) ||
    !list.length ||
    new Set(list).size !== list.length ||
    list.some((v) => !allowed.includes(v))
  )
    throw Error(`${label} 缺失、含重复项或不在清单内`);
  return list;
}
function ids(input, kind) {
  const entries = catalog.filter((m) => m.kind === kind);
  if (input === "all") return entries.filter((m) => !m.optional).map((m) => m.id);
  if (input === "mlx") return entries.filter((m) => m.format === "mlx" && !m.optional).map((m) => m.id);
  return choices(
    input,
    entries.map((m) => m.id),
    kind,
  );
}
const integer = (n, min, max, name) => {
  if (typeof n === "string" && /^\d+$/.test(n)) n = Number(n);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error(`${name} 需在 ${min} 到 ${max} 之间`);
  return n;
};
const fields = [
  "modes",
  "asr",
  "editors",
  "vocab",
  "rounds",
  "coldRounds",
  "idleMs",
  "maxTokens",
  "seed",
  "timeoutMs",
  "recipe",
  "digits",
  "testField",
  "deepseek",
  "handoff",
  "role",
  "policy",
];

export function experiment(opts, { data }, key, preview = false) {
  const input = opts.plan ? read(resolve(opts.plan)) : {};
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !fields.includes(k))
  )
    throw Error("计划含有未知选项，请查看 bench --help");
  for (const field of fields) {
    const flag = field.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    if (opts[flag] !== undefined) input[field] = opts[flag];
  }
  const overview = preview && !input.asr && !input.editors && !input.modes;
  const modes = choices(
    input.modes ?? (overview ? "asr,offline,hybrid" : "asr"),
    ["asr", "offline", "hybrid"],
    "modes",
  );
  const recognizers = ids(input.asr ?? (preview ? "all" : undefined), "asr");
  const offline = modes.includes("offline"),
    hybrid = modes.includes("hybrid");
  if (input.editors && !offline) throw Error("请指定 offline 模式后选择本地整理器");
  if ((input.handoff || input.deepseek) && !hybrid) throw Error("DeepSeek 与接管只适用于 hybrid");
  const editors = offline ? ids(input.editors ?? (preview && !input.asr ? "all" : undefined), "text") : [];
  const deepseek = input.deepseek ?? findChatVendor("deepseek").defaultModel;
  if (!findChatVendor("deepseek").models.some((m) => m.id === deepseek)) throw Error("DeepSeek 型号未登记");
  const handoff = input.handoff ?? null;
  if (handoff !== null && !catalog.some((m) => m.kind === "text" && m.tier === "light" && m.id === handoff))
    throw Error("混合接管请指定 MiniCPM5 2B 型号");
  const profiles = choices(input.vocab ?? "none", ["none", "ohaa", "dataset", "snapshot", "without-learned"], "vocab");
  const snapshot = opts.snapshot ? verifySnapshot(read(opts.snapshot), key) : null;
  const vocabulary = {};
  for (const name of profiles) {
    // Fixed shortlist control. Check whether biasing Ohaa changes unlisted Orca.
    const terms = name === "ohaa" ? ["Ohaa"] : vocabularyFor(name, data, snapshot);
    if (!Array.isArray(terms)) throw Error("该集合没有冻结词表，请使用 none 或提供 --snapshot 并选择 snapshot");
    vocabulary[name] = addTrialTerms([], terms);
  }
  const settings = {
    rounds: integer(input.rounds ?? 3, 1, 50, "rounds"),
    coldRounds: integer(input.coldRounds ?? 1, 1, 10, "cold-rounds"),
    idleMs: integer(input.idleMs ?? 0, 0, 3600000, "idle-ms"),
    timeoutMs: integer(input.timeoutMs ?? 180000, 1000, 600000, "timeout-ms"),
    maxTokens: integer(input.maxTokens ?? 4096, 1, 16384, "max-tokens"),
    recipe: input.recipe ?? "product",
    digits: input.digits ?? false,
    testField: input.testField ?? false,
    seed: input.seed ?? "ohaa-1",
    role: input.role ?? "development",
    policy: benchmarkPolicy(input.policy),
    deepseek: hybrid ? deepseek : null,
    handoff,
    vocabulary: Object.fromEntries(profiles.map((v) => [v, { count: vocabulary[v].length, hash: key(vocabulary[v]) }])),
  };
  if (
    typeof settings.digits !== "boolean" ||
    typeof settings.testField !== "boolean" ||
    typeof settings.seed !== "string" ||
    !/^[\w.-]{1,64}$/.test(settings.seed) ||
    !["product", "single"].includes(settings.recipe) ||
    !["development", "validation", "challenge"].includes(settings.role)
  )
    throw Error("请检查策略、种子、数字格式或评测集用途");
  const entries = [];
  function add(vocab, asr, mode, editor, tier) {
    entries.push({ id: `c${String(entries.length + 1).padStart(3, "0")}`, vocab, asr, mode, editor, tier });
  }
  for (const vocab of profiles)
    for (const asr of recognizers) {
      if (modes.includes("asr")) add(vocab, asr, "asr", null, "both");
      if (hybrid) add(vocab, asr, "hybrid", deepseek, "both");
      if (offline) for (const id of editors) add(vocab, asr, "offline", id, catalog.find((m) => m.id === id).tier);
    }
  const selected = [...new Set([...recognizers, ...editors, ...(handoff ? [handoff] : [])])];
  const attemptsPerEntry = settings.coldRounds + settings.rounds * data.cases.length + Number(settings.idleMs > 0);
  const cloudLimit = entries.filter((e) => e.mode === "hybrid").length * attemptsPerEntry;
  return { entries, settings, vocabulary, selected, attemptsPerEntry, cloudLimit };
}

export function cloudPermission(plan, opts) {
  if (!plan.cloudLimit) {
    if (opts["allow-cloud"] || opts["max-cloud-calls"] !== undefined)
      throw Error("当前计划不含云端整理，请移除云端参数");
    return;
  }
  if (
    !opts["allow-cloud"] ||
    !process.env.OHAA_EVAL_POLISH_KEY ||
    integer(opts["max-cloud-calls"] ?? 0, 0, 10000000, "max-cloud-calls") < plan.cloudLimit
  )
    throw Error(
      `未发起请求。混合评测需显式 --allow-cloud、--max-cloud-calls 至少 ${plan.cloudLimit} 和 OHAA_EVAL_POLISH_KEY。转写文字及提示词中的词条将发给 DeepSeek，可能计费。`,
    );
}
