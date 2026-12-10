import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TRANSCRIBER, findModel } from "../../src/models/catalog.mjs";
import { ECHO_ONLY_RETRY } from "../../src/server/asr/candidates.mjs";
import { loadTranscriber } from "../../src/server/asr/engines/index.mjs";
import { toSpeech } from "../../src/server/audio/transcode.mjs";
import { normalizeAlias } from "../../src/vocabulary/aliases.mjs";
import { studyAliases, verifyTimeline } from "./alias-study.mjs";
import { captureEdges } from "./capture.mjs";
import { selectHoldout } from "./holdout.mjs";
import { replayRecording } from "./replay.mjs";
import { sampleHistory, validateSamplingOptions } from "./sampling.mjs";

const {
  positionals: [action, name, other],
  values: opts,
} = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", default: ".ohaa-eval/v1" },
    home: { type: "string", default: join(homedir(), ".ohaa") },
    model: { type: "string", default: DEFAULT_TRANSCRIBER },
    "no-vocab": { type: "boolean" },
    retry: { type: "boolean" },
    "retry-echo-only": { type: "boolean" },
    "dynamic-vocab": { type: "boolean" },
    aliases: { type: "string" },
    labels: { type: "string" },
    reference: { type: "string" },
    first: { type: "string" },
    "holdout-from": { type: "string", multiple: true },
    blind: { type: "boolean" },
    restore: { type: "string" },
    gate: { type: "boolean" },
    strict: { type: "boolean" },
    judgments: { type: "string" },
    "report-dir": { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    seed: { type: "string" },
    events: { type: "string" },
    limit: { type: "string" },
    "slow-ms": { type: "string" },
    "trained-from": { type: "string" },
    "recorded-times": { type: "string" },
    synthetic: { type: "boolean" },
    "polish-vendor": { type: "string" },
    "polish-model": { type: "string" },
    "private-dir": { type: "string" },
    app: { type: "string" },
    "expected-build": { type: "string" },
    evidence: { type: "string" },
    models: { type: "string" },
    provenance: { type: "string" },
    "audio-id": { type: "string" },
    "original-run": { type: "string" },
    "original-build": { type: "string" },
    failure: { type: "string" },
    fix: { type: "string" },
    "failure-build": { type: "string" },
    "fix-build": { type: "string" },
    "config-change": { type: "string" },
    snapshot: { type: "string" },
    reason: { type: "string" },
    "confirm-delete": { type: "string" },
  },
});
const dir = resolve(opts.dir),
  home = resolve(opts.home);
const path = (file) => join(dir, file);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const save = (file, data) =>
  fs.writeFileSync(path(file), `${JSON.stringify(data, null, 2)}\n`, { flag: "wx", mode: 0o600 });
const hash = (data) => createHash("sha256").update(data).digest("hex");
const key = (x) => hash(JSON.stringify(x));
function runPath(id) {
  if (/^(dataset|review|answers)$/i.test(id) || /-vs-/i.test(id)) throw Error("运行名与保留文件名冲突");
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(id ?? "")) throw Error("请指定运行名，只用英文字母、数字、下划线或短横线");
  return `runs/${id}.json`;
}

async function sample() {
  if (fs.existsSync(dir)) throw Error("评测集目录已存在，请使用新的目录");
  const config = validateSamplingOptions(opts);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "data/history.db"), { readOnly: true });
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT id, audio_local_path AS file, duration, created_at, refined_text AS text, status
       FROM history WHERE kind='dictate' AND rerun_of IS NULL AND julianday(created_at) >= julianday(?)
       AND julianday(created_at) < julianday(?)`,
      )
      .all(config.from, config.to);
  } finally {
    db.close();
  }
  const result = await sampleHistory({
    opts,
    rows,
    sources: opts["holdout-from"] ?? [],
    audio: (row) => join(home, "data/Recordings", row.file),
    read,
    key,
    hash,
    events: opts.events ? read(opts.events) : [],
  });
  const vocabFile = join(home, "vocabulary.json");
  const vocabulary = result.priorVocabulary ?? (fs.existsSync(vocabFile) ? read(vocabFile).terms : []);
  if (!result.chosen.length) {
    console.log(JSON.stringify(result.sampling, null, 2));
    throw Error("窗口内没有可用的独立录音");
  }
  freezeDataset(result.chosen, vocabulary, null, result.sampling);
}
async function init() {
  if (fs.existsSync(dir)) throw Error("评测集目录已存在，请使用新的目录");
  const sources = opts["holdout-from"] ?? [];
  const historyFields = sources.length ? "" : ", refined_text AS text, status";
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "data/history.db"), { readOnly: true });
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT id, audio_local_path AS file, duration, created_at${historyFields} FROM history WHERE kind='dictate' AND rerun_of IS NULL AND duration>0 AND duration<=45 AND audio_local_path IS NOT NULL ORDER BY created_at DESC,id`,
      )
      .all();
  } finally {
    db.close();
  }
  const audio = (r) => join(home, "data/Recordings", r.file);
  rows = rows.filter(
    (r) =>
      basename(r.file) === r.file &&
      r.file.endsWith(".webm") &&
      fs.existsSync(audio(r)) &&
      fs.lstatSync(audio(r)).isFile(),
  );
  if (sources.length > 0) {
    const holdout = await selectHoldout({ sources, rows, audio, read, key, hash });
    return freezeDataset(holdout.chosen, holdout.vocabulary, holdout.excluded);
  }
  const chosen = [],
    seen = new Set();
  async function take(group, n, match) {
    for (const row of rows) {
      if (n === 0) break;
      if (!match(row)) continue;
      const bytes = fs.readFileSync(audio(row)),
        digest = hash(bytes);
      if (seen.has(digest)) continue;
      seen.add(digest);
      try {
        await toSpeech(bytes, "audio/webm");
      } catch {
        console.warn("已跳过不可解码录音");
        continue;
      }
      chosen.push({ group, digest, bytes, row });
      n--;
    }
  }
  const en = (r) => /[a-z]/i.test(r.text),
    zh = (r) => /\p{Script=Han}/u.test(r.text);
  await take("异常", 10, (r) => r.status === "failed" || !r.text.trim() || r.text.length > 25 * r.duration);
  rows = rows.filter((r) => r.status === "completed" && r.text.trim());
  await take("英文", 15, (r) => en(r) && !zh(r));
  await take("长句", 10, (r) => r.duration >= 15);
  await take("中英混说", 30, (r) => en(r) && zh(r));
  await take("短句", 15, (r) => r.duration < 1.5);
  await take("中文", 100 - chosen.length, (r) => zh(r) && !en(r));
  await take("补充", 100 - chosen.length, () => true);
  if (!chosen.length) throw Error("没有可用的听写录音");
  const vocabFile = join(home, "vocabulary.json");
  const vocabulary = fs.existsSync(vocabFile) ? read(vocabFile).terms : [];
  freezeDataset(chosen, vocabulary);
}

function freezeDataset(chosen, vocabulary, excluded = null, sampling = null) {
  if (!Array.isArray(vocabulary)) throw Error("词典格式有误");
  fs.mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  fs.mkdirSync(dir, { mode: 0o700 });
  for (const folder of ["audio", "runs"]) fs.mkdirSync(path(folder), { mode: 0o700 });
  const cases = chosen.map(({ group, digest, bytes, row, sources, pcmDigest }, i) => {
    const id = String(i + 1).padStart(3, "0");
    fs.writeFileSync(path(`audio/${id}.webm`), bytes, { mode: 0o600, flag: "wx" });
    return { id, group, digest, duration: row.duration, ...(sampling ? { sources, pcmDigest } : {}) };
  });
  const dataset = key(cases);
  const created = new Date().toISOString();
  if (excluded) {
    save("dataset.json", { dataset, cases, vocabulary, holdout: { created, excluded } });
    save("holdout-selection.json", {
      dataset,
      created,
      rows: chosen.map(({ row }, i) => ({ id: cases[i].id, recordedAt: row.created_at })),
    });
  } else {
    save("dataset.json", { dataset, cases, vocabulary, ...(sampling ? { sampling } : {}) });
    if (sampling)
      save("sampling-selection.json", {
        dataset,
        sampling,
        rows: chosen.map(({ row, reasons, events }, i) => ({
          id: cases[i].id,
          audioId: row.id,
          recordedAt: row.created_at,
          reasons,
          events,
        })),
      });
    save(runPath("history"), {
      dataset,
      stage: "history",
      created,
      rows: chosen.map(({ row }, i) => ({ id: cases[i].id, text: row.text, error: row.status === "failed" })),
    });
  }
  console.log(
    "已冻结",
    cases.length,
    "条",
    Object.fromEntries(
      [...new Set(cases.map((c) => c.group))].map((g) => [g, cases.filter((c) => c.group === g).length]),
    ),
  );
}

async function checkedModel() {
  const model = findModel(opts.model);
  if (!model) throw Error("未知本机模型");
  const modelDir = join(home, "models", model.id);
  for (const f of Object.values(model.files)) {
    const h = createHash("sha256");
    for await (const part of fs.createReadStream(join(modelDir, f.path))) h.update(part);
    if (h.digest("hex") !== f.sha256) throw Error("本地模型校验失败");
  }
  return { model, modelDir };
}

async function replay(data) {
  if (opts.retry && opts["retry-echo-only"]) throw Error("请选择一种复听策略");
  const file = runPath(name);
  if (fs.existsSync(path(file))) throw Error("运行名已使用，请换一个名字");
  const { model, modelDir } = await checkedModel();
  const vocabulary = opts["no-vocab"] ? [] : data.vocabulary;
  const aliases = opts.aliases
    ? read(opts.aliases).map((entry) => {
        const pair = normalizeAlias(entry?.from, entry?.to);
        if (!pair) throw Error("纠错映射无效");
        return { ...pair, enabled: entry.enabled !== false };
      })
    : [];
  const rows = [];
  const engine = await loadTranscriber({ model, dir: modelDir, options: { backend: "cpu", threads: 4 } });
  const strategy = {
    retry: opts["retry-echo-only"] ? ECHO_ONLY_RETRY : Boolean(opts.retry),
    dynamic: Boolean(opts["dynamic-vocab"]),
  };
  try {
    for (const c of data.cases) {
      const bytes = fs.readFileSync(path(`audio/${c.id}.webm`));
      if (hash(bytes) !== c.digest) throw Error(`录音已变更 ${c.id}`);
      const start = performance.now();
      let result = { text: "" };
      let error = false;
      try {
        result = await replayRecording(engine, bytes, { ...strategy, vocabulary, support: model.vocabulary, aliases });
      } catch (e) {
        error = true;
        console.error(c.id, e.name);
      }
      rows.push({ id: c.id, ...result, error, ms: Math.round(performance.now() - start) });
      if (rows.length % 10 === 0) console.log(rows.length, "/", data.cases.length);
    }
  } finally {
    engine.dispose();
  }
  let revision = "unknown";
  try {
    revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {}
  save(file, {
    dataset: data.dataset,
    stage: "asr",
    model: model.id,
    backend: engine.backend,
    threads: 4,
    vocabularyHash: key(vocabulary),
    terms: vocabulary.length,
    strategy: { ...strategy, ...(opts.aliases ? { aliasHash: key(aliases), aliases: aliases.length } : {}) },
    revision,
    node: process.version,
    created: new Date().toISOString(),
    rows,
  });
  if (rows.some((r) => r.error)) process.exitCode = 1;
}

async function diagnoseCapture(data) {
  const rows = [];
  for (const { id, digest } of data.cases) {
    const bytes = fs.readFileSync(path(`audio/${id}.webm`));
    if (hash(bytes) !== digest) throw Error(`录音已变更 ${id}`);
    rows.push({ id, ...captureEdges(await toSpeech(bytes, "audio/webm")) });
  }
  save(`capture-${runPath(name).slice("runs/".length)}`, { dataset: data.dataset, rows });
  const summary = {
    count: rows.length,
    noActiveFrames: rows.filter((row) => row.firstActiveMs === null).length,
    leadingActiveFrame: rows.filter((row) => row.firstActiveMs === 0).length,
    trailingActiveFrame: rows.filter((row) => row.tailQuietMs === 0).length,
  };
  console.table([summary]);
}

async function main() {
  if (action && /^(feedback|incident-|build-id|regress)/u.test(action)) {
    const { incidentActions, incidentCli } = await import("./incident-cli.mjs");
    if (incidentActions.includes(action)) return incidentCli({ action, name, other, opts, home, path, runPath });
  }
  if (["screen-pair", "screen-score", "daily-review", "daily-score"].includes(action)) {
    const data = read(path("dataset.json"));
    if (key(data.cases) !== data.dataset) throw Error("冻结样本清单已变动");
    if (action.startsWith("daily")) {
      const { daily } = await import("./daily.mjs");
      return daily({ action, data, path, runPath, name, opts, read, save, key });
    }
    const { screen } = await import("./screen-study.mjs");
    return screen({ action, data, path, name, opts, read, key, hash, checkedModel });
  }
  if (action === "sample") return sample();
  if (action === "init") await init();
  else if (
    !["run", "review", "workbench", "report", "compare", "import", "capture", "aliases-study"].includes(action)
  ) {
    console.log(
      "npm run eval -- init [--holdout-from 已用样本目录] | review / workbench [旧运行 新运行] [--blind] [--reference 对照运行] [--first 编号列表] | run 名称 [--no-vocab] [--retry 或 --retry-echo-only] [--dynamic-vocab] [--aliases 文件] | screen-pair / screen-score | daily-review / daily-score | capture 名称 | report 名称 | compare 基线 候选 [--labels 文件] [--gate] | import 名称 文件",
    );
    if (action) process.exitCode = 1;
    return;
  }
  const data = read(path("dataset.json"));
  if (key(data.cases) !== data.dataset) throw Error("评测样本清单变更，请重新建集");
  if (action === "run") return replay(data);
  if (action === "capture") return diagnoseCapture(data);
  if (action === "aliases-study") {
    const learn = read(opts.aliases);
    const trainingPath = resolve(opts["trained-from"]);
    const times =
      opts["recorded-times"] ?? (data.sampling ? path("sampling-selection.json") : path("holdout-selection.json"));
    await verifyTimeline({
      data,
      learn,
      training: read(join(trainingPath, "dataset.json")),
      heldOut: read(times),
      trainingPath,
      testPath: dir,
      key,
      hash,
    });
    const result = studyAliases({ data, base: read(path(runPath(name))), labels: read(opts.labels), learn, key });
    const output = `alias-study-${name}-${key(result).slice(0, 10)}.json`;
    save(output, result);
    console.log(path(output));
    return;
  }
  const { present } = await import("./report.mjs");
  await present({ action, name, other, opts, data, read, save, key, path, runPath });
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
