import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TRANSCRIBER, findModel } from "../../src/models/catalog.mjs";
import { ECHO_ONLY_RETRY } from "../../src/server/asr/candidates.mjs";
import { toSpeech } from "../../src/server/audio/transcode.mjs";
import { resolvePaths } from "../../src/storage/paths.mjs";
import { normalizeAlias } from "../../src/vocabulary/aliases.mjs";
import { studyAliases, verifyTimeline } from "./alias-study.mjs";
import { captureEdges } from "./capture.mjs";
import { selectHoldout } from "./holdout.mjs";
import { measure, pasteProblem } from "./measurement.mjs";
import { sampleHistory, validateSamplingOptions } from "./sampling.mjs";

const {
  positionals: [action, name, other, ...extra],
  values: opts,
} = parseArgs({
  // Model benchmarks have their own commands and mutually exclusive options.
  args: process.argv[2] === "bench" ? ["bench"] : process.argv.slice(2),
  allowPositionals: true,
  options: {
    help: { type: "boolean", short: "h" },
    dir: { type: "string" },
    home: { type: "string" },
    model: { type: "string" },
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
    "with-logs": { type: "boolean" },
    "test-field": { type: "boolean" },
    pairs: { type: "string" },
    plan: { type: "string" },
    metric: { type: "string" },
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
    probe: { type: "boolean" },
    "add-term": { type: "string", multiple: true },
    device: { type: "boolean" },
    reason: { type: "string" },
    "confirm-delete": { type: "string" },
  },
});
const dir = resolve(
    opts.dir ??
      (["checkup", "learned-check"].includes(action)
        ? `.ohaa-eval/${action === "checkup" ? "daily" : "learned"}-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`
        : ".ohaa-eval/v1"),
  ),
  home = resolve(opts.home ?? join(homedir(), ".ohaa"));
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

async function sample({ allowEmpty = false, fixedVocabulary } = {}) {
  if (fs.existsSync(dir)) throw Error("评测集目录已存在，请使用新的目录");
  const config = validateSamplingOptions(opts);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "data/history.db"), { readOnly: true });
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT id, audio_local_path AS file, duration, created_at, refined_text AS text, status
       , id IN (SELECT rerun_of FROM history WHERE rerun_of IS NOT NULL AND julianday(created_at)<julianday(?)) AS rerun
       FROM history WHERE kind='dictate' AND rerun_of IS NULL AND julianday(created_at) >= julianday(?)
       AND julianday(created_at) < julianday(?)`,
      )
      .all(config.to, config.from, config.to);
  } finally {
    db.close();
  }
  const telemetry = opts["with-logs"] ? await (await import("./pulse.mjs")).observations(home, rows) : null;
  const result = await sampleHistory({
    opts,
    rows,
    sources: opts["holdout-from"] ?? [],
    audio: (row) => join(home, "data/Recordings", row.file),
    read,
    key,
    hash,
    events: opts.events ? read(opts.events) : [],
    telemetry,
  });
  const vocabFile = join(home, "vocabulary.json");
  const vocabulary =
    fixedVocabulary ?? result.priorVocabulary ?? (fs.existsSync(vocabFile) ? read(vocabFile).terms : []);
  if (!result.chosen.length) {
    console.log(JSON.stringify(result.sampling, null, 2));
    if (allowEmpty) return false;
    throw Error("窗口内没有可用的独立录音");
  }
  freezeDataset(result.chosen, vocabulary, null, result.sampling);
  return true;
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
    const history = {
      dataset,
      stage: "history",
      created,
      rows: chosen.map(({ row }, i) => ({ id: cases[i].id, text: row.text, error: row.status === "failed" })),
    };
    if (sampling) {
      const rows = chosen.map(({ row, reasons, events }, i) => ({
        id: cases[i].id,
        audioId: row.id,
        recordedAt: row.created_at,
        reasons,
        events,
      }));
      sampling = { ...sampling, selectionHash: key(rows), historyHash: key(history) };
      save("sampling-selection.json", { dataset, sampling, rows });
    }
    save("dataset.json", { dataset, cases, vocabulary, ...(sampling ? { sampling } : {}) });
    save(runPath("history"), history);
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
  const model = findModel(opts.model ?? DEFAULT_TRANSCRIBER);
  if (!model) throw Error("未知本机模型");
  const modelDir = join(opts.home ? join(home, "models") : resolvePaths().modelsDir, model.id);
  for (const f of Object.values(model.files)) {
    const h = createHash("sha256");
    for await (const part of fs.createReadStream(join(modelDir, f.path))) h.update(part);
    if (h.digest("hex") !== f.sha256) throw Error("本地模型校验失败");
  }
  return { model, modelDir };
}

async function replay(data, runName = name, options = opts) {
  if (options.retry && options["retry-echo-only"]) throw Error("请选择一种复听策略");
  const file = runPath(runName);
  if (fs.existsSync(path(file))) throw Error("运行名已使用，请换一个名字");
  const { model, modelDir } = await checkedModel();
  const vocabulary = options["no-vocab"] ? [] : data.vocabulary;
  const aliases = options.aliases
    ? read(options.aliases).map((entry) => {
        const pair = normalizeAlias(entry?.from, entry?.to);
        if (!pair) throw Error("纠错映射无效");
        return { ...pair, enabled: entry.enabled !== false };
      })
    : undefined;
  const testField = Boolean(options["test-field"]);
  const strategy = {
    retry: options["retry-echo-only"] ? ECHO_ONLY_RETRY : Boolean(options.retry),
    dynamic: Boolean(options["dynamic-vocab"]),
  };
  const [run] = await measure({
    data,
    dir,
    arms: [{ strategy, vocabulary, aliases }],
    model,
    modelDir,
    testField,
    deviceDefaults: Boolean(options.device),
    key,
    hash,
  });
  save(file, run);
  if (run.rows.some((r) => r.error)) process.exitCode = 1;
  else if (run.rows.some(pasteProblem)) process.exitCode = 2;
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

function usage() {
  console.log(`Ohaa 本机评测　npm run eval -- <命令> [--dir 评测目录]

引擎选型
  bench check / plan / references / run / score / pair     详见 npm run eval -- bench --help
      检查本机 MLX 和 GGUF，校对原声与成品，比较转写、离线整理和混合整理。默认不联网。

日常使用
  checkup [--from 时间 --to 时间] [--seed 种子] [--limit 10] [--holdout-from 已用目录] [--test-field [--device]]
      一次生成相邻两期观察、随机及问题样本、日常评分页和总览。默认最近 24 小时，写新目录。
      加 --test-field 时另用本地模型和隔离的 Chrome 输入框重放，生成历史成品对照盲评，不调用在线服务。
  pulse [--slow-ms 2000] [--report-dir 目录]    只读观察，不复制录音
      支持新版诊断的应用以 OHAA_CAPTURE_DIAGNOSTICS=1 启动后，可补充停止至交付、润色是否改字和输入框核对信号。
  vocabulary-snapshot [--report-dir 目录]    冻结生效词和已学习标记，不带入候选词
  learned-check --snapshot 词典快照 [--holdout-from 已用目录] [--device] [--gate]
      只抽快照之后的新录音，生成有无学习词的本机成品盲评。默认每组最多 30 条，主验证至少 30 对。
      可多次指定 --holdout-from 排除已用录音。完成后用 decide --plan 实验文件 --pairs 导出评分 --gate。
  sample --from 时间 --to 时间 --seed 种子 [--with-logs] [--events 事件文件]
  daily-review [原始观测运行] / daily-score [原始观测运行] [--judgments 导出评分]
  explore 本机成品运行 [--pairs 导出盲评]    历史成品与本机重放只作探索
  board --dir 目录    汇总本级和下一级评测集的报告，保留旧快照

验证一个改动
  trial --plan 实验.json [--gate]    同机交替重放，自动出报告，成品同时生成盲评页
  decide --plan 实验.json [--pairs 单组盲评] [--gate]    只复算，不重新跑模型
  decide 基线 候选 [--labels 答案] [--pairs 盲评] [--metric exact|terms|usable|latency] [--strict] [--gate]
  pair-review 基线 候选    随机盲评两版 final 成品
  blind-review 计划文件… --dir 评测集 [--restore 原批次目录]    同一录音的相同成品只评一次，可选修订
  blind-score --dir 评测集 --judgments 导出评分 [--restore 原批次目录]    校验并冻结增量答卷，再将输出路径用于 decide --pairs
  --gate    0 进入下一轮验证，1 缺证据或输入异常，2 质量拦截，3 未达到收益。通过不等于可发布。

实验文件示例（评测集相对实验文件，答案和导出盲评相对评测集）
  {"hypothesis":"扩大复听是否减少改字？","metric":"usable","factor":"retry","minPairs":10,
   "baseline":"echo","candidate":"more","replay":{"stage":"final","rounds":1,"seed":"trial01",
   "baseline":{"retry":"echo-only"},"candidate":{"retry":true}},
   "sets":[{"dir":"daily","role":"validation"}]}
  完成盲评后在对应的集合项加入 "pairs":"pair-judgments.json" 并重跑 decide。
  转写用 stage=asr、metric=exact 和 labels。时延用 metric=latency、3 或 5 轮和毫秒门槛 minGain。
  主验证集只设一组，开发集 development 和专项集 challenge 用于排查与拦截。
  评测自动学习时，replay.snapshot 填快照相对路径，两侧 vocabulary 分别设为 without-learned 和 snapshot。
  可给某侧加 "addTerms":["示例专名"] 做隔离试验，实际词典不变。
  默认词表取 dataset。允许用 none 关闭词典。快照之前的录音仅用于排查，无法证明学习收益。
  默认锁定 CPU 四线程。replay.device 设为 true 时两侧使用应用默认后端及线程并记录实际后端。
  asr 固定词表且两边均用 echo-only 时，可单独启用候选 echoProbe 试算疑似词典复述的复听效果。仅用于排查。

已有工具
  init [--holdout-from 已用样本目录] / review 或 workbench [基线 候选] [--blind] [--first 编号列表]
  run 名称 [--test-field] [--device] [--no-vocab] [--retry 或 --retry-echo-only] [--dynamic-vocab] [--aliases 文件]
  report 名称 / compare 基线 候选 [--labels 文件] [--strict] [--gate]    旧回归检查沿用原口径
  import 名称 文件 / capture 名称 / aliases-study / screen-pair / screen-score
  feedback / incident-diagnose / incident-archive / incident-list / build-id / regress
  regress-vocabulary --app 应用 --expected-build SHA256 --snapshot 词典快照 [--probe] [--add-term 实验词] [--device]
      在同一候选包复测归档、排除学习词、完整快照三种配置。可选 --probe 逐个排除新增词定位敏感项。
  详见 docs/evaluation.md。评测目录内可能有私人录音、听写原文与判断，请留在本机。`);
}

function checkOptions() {
  if (extra.length && action !== "blind-review") throw Error("多余的位置参数，请用 --help 检查调用方式");
  if (opts.gate && !["compare", "decide", "trial", "learned-check"].includes(action))
    throw Error("--gate 只适用于 compare、decide、trial 或 learned-check");
  if (opts.plan && !["trial", "decide"].includes(action)) throw Error("--plan 只适用于 trial 或 decide");
  if (opts.pairs && !["explore", "decide"].includes(action)) throw Error("盲评答卷请传给 explore 或 decide");
  if (opts.metric && action !== "decide") throw Error("直接指定 --metric 只适用于 decide");
  if (
    opts.device &&
    !["run", "regress-vocabulary", "learned-check"].includes(action) &&
    !(action === "checkup" && opts["test-field"])
  )
    throw Error(
      "请用 run、checkup --test-field、learned-check 或 regress-vocabulary 指定 --device，配对实验使用 replay.device",
    );
  if ((opts.probe || opts["add-term"]) && action !== "regress-vocabulary")
    throw Error("词典敏感性参数只适用于 regress-vocabulary");
  const window = ["from", "to", "slow-ms", "home"];
  const rules = {
    pulse: [0, [...window, "report-dir"]],
    "vocabulary-snapshot": [0, ["home", "report-dir"]],
    "learned-check": [0, ["dir", "snapshot", "to", "limit", "home", "seed", "holdout-from", "device", "gate"]],
    "regress-vocabulary": [
      0,
      [
        "home",
        "models",
        "private-dir",
        "snapshot",
        "app",
        "expected-build",
        "report-dir",
        "probe",
        "add-term",
        "device",
      ],
    ],
    checkup: [0, [...window, "dir", "seed", "limit", "holdout-from", "events", "test-field", "device"]],
    board: [0, ["dir", "report-dir"]],
    explore: [1, ["dir", "pairs", "report-dir"]],
    "pair-review": [2, ["dir"]],
    "blind-review": [other === undefined ? 1 : 2, ["dir", "restore"]],
    "blind-score": [0, ["dir", "judgments", "restore"]],
    trial: [0, ["plan", "gate", "report-dir", "model", "home"]],
    decide: opts.plan
      ? [0, ["plan", "pairs", "gate", "report-dir"]]
      : [2, ["dir", "labels", "judgments", "metric", "strict", "pairs", "gate", "report-dir"]],
  };
  if (!Object.hasOwn(rules, action)) return;
  const [arity, fields] = rules[action];
  if ([name, other].filter((x) => x !== undefined).length !== arity)
    throw Error(`${action} 需要 ${arity} 个位置参数，详见 --help`);
  const unused = Object.keys(opts).filter((k) => !fields.includes(k));
  if (unused.length) throw Error(`${action} 不接受这些参数 ${unused.map((x) => `--${x}`).join("、")}`);
  if (action === "board" && !opts.dir) throw Error("请用 --dir 指定需要汇总的评测目录");
}

async function learnedCheck() {
  const { verifySnapshot } = await import("./vocabulary-snapshot.mjs");
  const { trial } = await import("./decision.mjs");
  const { board } = await import("./board.mjs");
  if (!opts.snapshot) throw Error("请指定已冻结的 --snapshot 词典快照");
  const source = read(opts.snapshot);
  const snapshot = verifySnapshot(source, key);
  if (snapshot.terms.length === snapshot.withoutLearned.length) throw Error("快照中没有标记为自动学习的有效词");
  opts.from = new Date(Date.parse(snapshot.created) + 1).toISOString();
  opts.to ??= new Date().toISOString();
  if (Date.parse(opts.to) <= Date.parse(opts.from)) throw Error("请在冻结后录入新听写，再验证学习效果");
  opts.limit ??= "30";
  opts.seed ??= key([snapshot.digest, "learned-check"]).slice(0, 12);
  opts["with-logs"] = true;
  if (!(await sample({ allowEmpty: true, fixedVocabulary: snapshot.terms })))
    throw Error("快照后暂无可用的独立录音，未创建实验");
  const data = read(path("dataset.json"));
  save("snapshot.json", source);
  save("learned-plan.json", {
    hypothesis: "保持其他词和复听策略不变，已学习词能否提高后录样本的成品可直接用率？",
    metric: "usable",
    factor: "vocabulary",
    minPairs: 30,
    baseline: "without-learned",
    candidate: "with-learned",
    replay: {
      stage: "final",
      rounds: 1,
      seed: opts.seed,
      device: !!opts.device,
      snapshot: "snapshot.json",
      baseline: { retry: "echo-only", vocabulary: "without-learned" },
      candidate: { retry: "echo-only", vocabulary: "snapshot" },
    },
    sets: [{ dir: ".", name: "冻结后听写", dataset: data.dataset, role: "validation" }],
  });
  const plan = path("learned-plan.json");
  console.log(plan);
  await trial({ opts: { plan, gate: opts.gate }, dir, read, runPath, key, hash, checkedModel });
  board({ dir, opts, read, key });
}

async function checkup() {
  const { pulse } = await import("./pulse.mjs");
  const { daily } = await import("./daily.mjs");
  const { board } = await import("./board.mjs");
  if (Boolean(opts.from) !== Boolean(opts.to)) throw Error("请同时提供 --from 和 --to，或默认观察最近 24 小时");
  const end = Date.now();
  opts.from ??= new Date(end - 86400000).toISOString();
  opts.to ??= new Date(end).toISOString();
  opts.seed ??= key([opts.from, opts.to]).slice(0, 12);
  opts["with-logs"] = true;
  const available = await sample({ allowEmpty: true });
  await pulse({ home, opts: { ...opts, "report-dir": dir }, key });
  if (available) {
    const data = read(path("dataset.json"));
    for (const action of ["daily-review", "daily-score"])
      daily({ action, data, path, runPath, opts, read, save, key, hash });
    if (opts["test-field"]) {
      try {
        const { explore } = await import("./explore.mjs");
        const name = "local-echo";
        await replay(data, name, { ...opts, "retry-echo-only": true });
        explore({ dir, data, name, runPath, read, key, hash, opts });
      } finally {
        board({ dir, opts, read, key });
      }
      return;
    }
  } else console.log("本期没有可用的独立录音，保留日常观察，未计算评分");
  board({ dir, opts, read, key });
}

async function main() {
  if (action === "bench") {
    const { benchmark } = await import("./bench/cli.mjs");
    return benchmark(process.argv.slice(3), { key, hash });
  }
  if (opts.help || !action || action === "help") return usage();
  checkOptions();
  if (action === "checkup") return checkup();
  if (action === "learned-check") return learnedCheck();
  if (action === "blind-review" || action === "blind-score") {
    if (!opts.dir) throw Error("请指定 --dir 评测集目录");
    const { blindReview, blindScore } = await import("./blind-batch.mjs");
    const args = { dir, read, key, hash, runPath };
    return action === "blind-review"
      ? blindReview(args, [name, other, ...extra].filter(Boolean), opts.restore ? resolve(opts.restore) : null)
      : blindScore(args, opts.judgments, opts.restore ? resolve(opts.restore) : null);
  }
  if (action === "vocabulary-snapshot") {
    const { vocabularySnapshot } = await import("./vocabulary-snapshot.mjs");
    return vocabularySnapshot({ home, opts, read, key });
  }
  if (action === "board") {
    const { board } = await import("./board.mjs");
    return board({ dir, opts, read, key });
  }
  if (action === "decide" || action === "trial") {
    const { decide, trial } = await import("./decision.mjs");
    const args = { opts, dir, name, other, read, runPath, key, hash, checkedModel };
    return action === "trial" ? trial(args) : decide(args);
  }
  if (action === "pair-review" || action === "explore") {
    const data = read(path("dataset.json"));
    if (key(data.cases) !== data.dataset) throw Error("冻结样本清单已变动");
    if (action === "explore") {
      const { explore } = await import("./explore.mjs");
      return explore({ dir, data, name, read, runPath, key, hash, opts });
    }
    const { pairReview } = await import("./pair-review.mjs");
    return pairReview({ dir, data, runs: [name, other].map((id) => read(path(runPath(id)))), key, hash });
  }
  if (action === "pulse") {
    const { pulse } = await import("./pulse.mjs");
    return pulse({ home, opts, key });
  }
  if (action && /^(feedback|incident-|build-id|regress)/u.test(action)) {
    const { incidentActions, incidentCli } = await import("./incident-cli.mjs");
    if (incidentActions.includes(action)) return incidentCli({ action, name, other, opts, home, path, runPath });
  }
  if (["screen-pair", "screen-score", "daily-review", "daily-score"].includes(action)) {
    const data = read(path("dataset.json"));
    if (key(data.cases) !== data.dataset) throw Error("冻结样本清单已变动");
    if (action.startsWith("daily")) {
      const { daily } = await import("./daily.mjs");
      return daily({ action, data, path, runPath, name, opts, read, save, key, hash });
    }
    const { screen } = await import("./screen-study.mjs");
    return screen({ action, data, path, name, opts, read, key, hash, checkedModel });
  }
  if (action === "sample") return sample();
  if (action === "init") await init();
  else if (
    !["run", "review", "workbench", "report", "compare", "import", "capture", "aliases-study"].includes(action)
  ) {
    usage();
    process.exitCode = 1;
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
