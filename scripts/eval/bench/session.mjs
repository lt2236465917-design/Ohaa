import { fork } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { decodePairs, pairReview } from "../pair-review.mjs";
import { probeMLX } from "./mlx.mjs";
import { fingerprint, helper } from "./models.mjs";
import { cloudPermission, read, verifyAudio } from "./plan.mjs";
import { hardware, waitForMemory } from "./resources.mjs";
import { buildSummary, comparisonRun, summarize } from "./summary.mjs";

const save = (path, value) =>
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600, flag: "wx" });
export function folder(dir, name) {
  if (!name || !/^[a-zA-Z0-9_-]{1,60}$/.test(name)) throw Error("请指定实验名，只用英文、数字、短横线和下划线");
  return join(dir, `bench-${name}`);
}

function codeHash({ key, hash }, useHelper) {
  const root = resolve(import.meta.dirname, "../../..");
  const tracked = [
    "scripts/eval",
    "src/server/asr",
    "src/server/audio",
    "src/server/chat",
    "src/server/refine",
    "src/server/tasks/dictate",
    "src/app/delivery.mjs",
    "src/app/minicpm.mjs",
    "src/server/minicpm.mjs",
    "src/models",
    "src/vocabulary",
    "package-lock.json",
  ];
  const names = tracked.flatMap((p) =>
    statSync(join(root, p)).isDirectory()
      ? readdirSync(join(root, p), { recursive: true })
          .filter((f) => /\.(mjs|py)$/.test(f))
          .map((f) => join(p, f))
      : [p],
  );
  return key([
    names.sort().map((n) => [n, hash(readFileSync(join(root, n)))]),
    useHelper ? hash(readFileSync(helper)) : null,
  ]);
}

export async function probe(entries) {
  const results = {};
  for (const runtime of new Set(entries.filter((m) => m.format === "mlx").map((m) => m.runtime)))
    results[runtime] = await probeMLX({ runtime });
  return results;
}

function isolated(job) {
  return new Promise((accept, reject) => {
    const { PATH, HOME, TMPDIR, SystemRoot } = process.env;
    const child = fork(new URL("./worker.mjs", import.meta.url), [], {
      env: { PATH, HOME, TMPDIR, SystemRoot },
      execArgv: [],
      silent: true,
      serialization: "advanced",
    });
    // A worker may emit native diagnostics. Its only output channel is the typed IPC response.
    child.stdout.resume();
    child.stderr.resume();
    let response;
    child.once("message", (value) => {
      response = value;
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (response?.result && code === 0) accept(response.result);
      else reject(Error(response?.failure ?? "评测子进程提前结束，该轮不计分"));
    });
    child.send(job);
  });
}

const fileFor = (root, id, cycle) => join(root, `${id}-${cycle}.json`);
function readCycles(root, manifest, entry, key) {
  const result = [];
  for (let i = 0; i < manifest.settings.coldRounds; i++) {
    const { payload, digest } = read(fileFor(root, entry.id, i));
    if (
      !payload ||
      digest !== key(payload) ||
      payload.experiment !== key(manifest) ||
      payload.id !== entry.id ||
      payload.cycle.cycle !== i
    )
      throw Error(`组合 ${entry.id} 明细已变动或实验不匹配`);
    result.push(payload.cycle);
  }
  return result;
}

export async function execute(ctx, plan, selected, run = isolated) {
  cloudPermission(plan, ctx.opts);
  // A different dataset, worktree or terminal must not start a second local
  // benchmark on this Mac. SQLite holds an OS lock and stores no trial data.
  const { DatabaseSync } = await import("node:sqlite");
  const lock = new DatabaseSync(join(tmpdir(), `ohaa-bench-${process.getuid?.() ?? "user"}.sqlite`));
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if (error.errcode === 5 || error.errcode === 6)
        throw Error("本机已有评测在运行，请等上一批结束后再启动。本次没有加载模型或发出请求。");
      throw error;
    }
    return await runExperiment(ctx, plan, selected, run);
  } finally {
    lock.close();
  }
}

async function runExperiment(ctx, plan, selected, run) {
  const { name, dir, data, labels, opts, key, hash } = ctx;
  const root = folder(dir, name);
  if (existsSync(root) !== !!opts.resume)
    throw Error(opts.resume ? "没有可恢复的同名实验" : "实验目录已存在，请换名或使用 --resume");
  const missing = selected.filter((m) => m.error);
  if (missing.length) throw Error(`尚未加载权重。请先补齐 ${missing.map((m) => m.id).join("、")}`);
  await waitForMemory();
  const previous = await verifyAudio({ dir, data, key, hash, previous: opts["holdout-from"] });
  const probes = await probe(selected);
  for (const [runtime, check] of Object.entries(probes))
    if (!check.ok) throw Error(`${runtime} 未就绪，${check.error}`);
  const nativeEditor = selected.some((m) => m.runtime === "minicpm-helper");
  const source = codeHash(ctx, nativeEditor);
  console.log("核对本地模型及分片摘要");
  const models = [];
  for (const m of selected) models.push(await fingerprint(m, key));
  const find = (id) => selected.find((m) => m.id === id);
  const { settings, entries } = plan;
  const stamp = {
    version: 1,
    name,
    dataset: data.dataset,
    labelsHash: key(labels),
    previous,
    hardware: hardware(),
    node: process.version,
    settings,
    entries,
    models,
    probes,
    codeHash: source,
  };
  const path = join(root, "manifest.json");
  if (!opts.resume) {
    mkdirSync(root, { mode: 0o700 });
    save(path, stamp);
  } else if (key(read(path)) !== key(stamp)) throw Error("已保存的模型、数据、硬件、代码或计划发生变更，不能续跑");
  const manifest = read(path);
  const experiment = key(manifest);
  // One live model pair at a time. Shuffle the first sweep and reverse the next to reduce order bias.
  const order = entries.toSorted((a, b) => key([settings.seed, a.id]).localeCompare(key([settings.seed, b.id]), "en"));
  for (let cycle = 0; cycle < settings.coldRounds; cycle++) {
    for (const entry of cycle % 2 ? order.toReversed() : order) {
      const file = fileFor(root, entry.id, cycle);
      if (existsSync(file)) {
        const { payload, digest } = read(file);
        if (
          !payload ||
          key(payload) !== digest ||
          payload.experiment !== experiment ||
          payload.id !== entry.id ||
          payload.cycle.cycle !== cycle
        )
          throw Error("已保存记录不匹配");
        continue;
      }
      if (source !== codeHash(ctx, nativeEditor)) throw Error("评测期间源码变化，请重新建实验");
      const editor = entry.mode === "hybrid" ? find(settings.handoff) : find(entry.editor);
      const spec = {
        asr: find(entry.asr),
        editor,
        mode: entry.mode,
        deepseek: settings.deepseek,
        vocabulary: plan.vocabulary[entry.vocab],
        testField: settings.testField && entry.mode !== "asr",
        recipe: entry.mode === "asr" ? "single" : settings.recipe,
        digits: settings.digits,
        timeoutMs: settings.timeoutMs,
        maxTokens: settings.maxTokens,
      };
      const rounds = cycle === 0 ? settings.rounds : 0;
      const idleMs = cycle === 0 ? settings.idleMs : 0;
      const job = { dir, cases: data.cases, seed: settings.seed, cycle, spec, rounds, idleMs };
      if (entry.mode === "hybrid") {
        // Do not auto-repeat requests after an interruption with an unknown billing outcome.
        const fence = `${file}.started`;
        if (existsSync(fence)) throw Error(`${entry.id} 存在结果不明的云端调用，已暂停重复发送`);
        save(fence, { experiment, id: entry.id, cycle });
        job.callLimit = data.cases.length * rounds + 1 + Number(idleMs > 0);
        job.apiKey = process.env.OHAA_EVAL_POLISH_KEY;
      }
      console.log(
        `${entry.id}/${entries.length} · ${entry.asr} · ${entry.editor ?? "ASR"} · ${entry.vocab} · 启动 ${cycle + 1}/${settings.coldRounds}`,
      );
      const output = await run(job);
      if (source !== codeHash(ctx, nativeEditor)) throw Error("评测期间源码变化，本轮未计分");
      const payload = { id: entry.id, experiment, cycle: output };
      save(file, { digest: key(payload), payload });
      await waitForMemory(output.resources);
    }
  }
  return scoreSession(ctx);
}

function reopen(ctx) {
  const root = folder(ctx.dir, ctx.name);
  const manifest = read(join(root, "manifest.json"));
  if (
    manifest.version !== 1 ||
    manifest.name !== ctx.name ||
    manifest.dataset !== ctx.data.dataset ||
    !Array.isArray(manifest.entries) ||
    !manifest.entries.every((e, i) => e.id === `c${String(i + 1).padStart(3, "0")}`)
  )
    throw Error("实验记录与评测集不符");
  return { root, manifest };
}

export async function scoreSession(ctx) {
  const { data, labels, key } = ctx;
  const { root, manifest } = reopen(ctx);
  const pending = [];
  const entries = [];
  const inputs = new Map();
  for (const entry of manifest.entries) {
    const ready = Array.from({ length: manifest.settings.coldRounds }, (_, i) =>
      existsSync(fileFor(root, entry.id, i)),
    );
    if (!ready.every(Boolean)) {
      if (ctx.command !== "score") throw Error(`${entry.id} 的评测记录尚不完整`);
      pending.push(entry.id);
      continue;
    }
    const cycles = readCycles(root, manifest, entry, key);
    const result = summarize(data, labels, manifest, entry, cycles);
    entries.push(result);
    if (entry.mode === "asr") continue;
    // Compare editor inputs at identical recording/round positions. Different
    // transcripts still count for end-to-end quality, but cannot isolate an editor.
    const family = key([entry.vocab, entry.asr]);
    const rows = cycles.flatMap((c) => c.warm);
    if (!inputs.has(family)) inputs.set(family, { results: [], rows: new Map() });
    const group = inputs.get(family);
    group.results.push(result);
    for (const row of rows) {
      const id = `${row.id}-${row.round}`;
      if (!group.rows.has(id)) group.rows.set(id, new Set());
      group.rows.get(id).add(key([row.asrError, row.asr, row.editorInput]));
    }
  }
  if (!entries.length) throw Error("还没有跑完所有轮次的组合");
  for (const { results, rows } of inputs.values()) {
    if (results.length < 2) continue;
    const differences = [...rows.values()].filter((values) => values.size !== 1).length;
    for (const result of results)
      result.inputComparison = { count: rows.size, differences, combinations: results.length };
  }
  if (pending.length) {
    for (const result of entries) result.evidenceGaps.push("实验尚未完成，临时报告不做推荐");
    console.log(`临时报告，已完成 ${entries.length} 组，尚有 ${pending.length} 组待跑`);
  }
  const report = buildSummary(data, labels, manifest, entries, key);
  report.pending = pending;
  const { benchmarkPage } = await import("./dashboard.mjs");
  const html = benchmarkPage(report);
  const prefix = join(root, `report-${key([report, ctx.hash(html)]).slice(0, 12)}`);
  for (const [suffix, value] of [
    ["json", JSON.stringify(report)],
    ["html", html],
  ]) {
    const file = `${prefix}.${suffix}`;
    if (!existsSync(file)) save(file, value);
    if (readFileSync(file, "utf8") !== value) throw Error(`现有 ${suffix} 报告与本次结果不符`);
  }
  console.table(
    entries.map((e) => ({
      编号: e.id,
      转写: e.asr,
      整理: e.editor,
      原声分: e.quality.asrScore?.toFixed(2) ?? "待评",
      成品分: e.quality.finalScore?.toFixed(2) ?? "待评",
      P95: e.latency.p95,
      失败: e.failures + e.coldFailures + e.idleFailures,
    })),
  );
  console.log(`${prefix}.html`);
  if (entries.some((e) => e.failures || e.coldFailures || e.idleFailures)) process.exitCode = 1;
  return report;
}

// A one-sided answer must never change the other arm's denominator.
// Resample whole recordings, including ties, in the frozen dataset order.
export function pairedUsability({ data, mapped, selected, seed, key }) {
  const differences = [];
  let bothUsable = 0;
  let bothNeedEdit = 0;
  for (const { id } of data.cases) {
    const values = mapped.map((answers) => answers[id]?.status);
    if (!values.every((v) => v === "usable" || v === "needs-edit")) continue;
    const [before, after] = values.map((v) => Number(v === "usable"));
    differences.push(after - before);
    if (before && after) bothUsable++;
    if (!before && !after) bothNeedEdit++;
  }
  const n = differences.length;
  const onlyBaseline = differences.filter((d) => d < 0).length;
  const onlyCandidate = differences.filter((d) => d > 0).length;
  const rate = (v) => (n ? v / n : null);
  let interval95 = null;
  if (n >= 2) {
    let state = Number.parseInt(key([seed, "paired-usability-v1"]).slice(0, 8), 16);
    const results = Array.from({ length: 10_000 }, () => {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        sum += differences[Math.floor((state / 2 ** 32) * n)];
      }
      return (100 * sum) / n;
    }).sort((a, b) => a - b);
    interval95 = { low: results[249], high: results[9749], resamples: results.length, seed };
  }
  return {
    baseline: selected[0],
    candidate: selected[1],
    paired: n,
    pending: data.cases.length - n,
    bothUsable,
    onlyBaseline,
    onlyCandidate,
    bothNeedEdit,
    baselineUsableRate: rate(bothUsable + onlyBaseline),
    candidateUsableRate: rate(bothUsable + onlyCandidate),
    netPer100: rate(100 * (onlyCandidate - onlyBaseline)),
    interval95,
  };
}

export function reviewPair(ctx, pair) {
  const { dir, data, key, hash, opts } = ctx;
  const { root, manifest } = reopen(ctx);
  const selected = pair?.split(",");
  if (selected?.length !== 2 || selected[0] === selected[1]) throw Error("用 --pairs c001,c002 选择两个不同的成品组");
  const runs = selected.map((id) => {
    const spec = manifest.entries.find((e) => e.id === id);
    if (!spec || spec.mode === "asr") throw Error("只能盲评同次实验的成品组");
    return comparisonRun(data, manifest, spec, readCycles(root, manifest, spec, key));
  });
  if (!opts.judgments)
    return pairReview({
      dir,
      data,
      runs,
      key,
      hash,
      nextStep: "导出评分后，在本次 bench pair 命令后追加 --judgments 答卷文件路径，即可统计直接可用率。",
    });
  const mapped = decodePairs({ dir, data, runs, key, review: read(opts.judgments) });
  const counts = mapped.map((answers, i) => {
    const values = Object.values(answers);
    const usable = values.filter((x) => x.status === "usable").length;
    const reviewed = values.filter((x) => x.status !== "unknown").length;
    return { id: selected[i], usable, reviewed, total: values.length, usableRate: reviewed ? usable / reviewed : null };
  });
  const paired = pairedUsability({ data, mapped, selected, seed: manifest.settings.seed, key });
  const report = { counts, paired, answers: mapped };
  const file = join(root, `blind-${selected.join("-")}-${key(report).slice(0, 12)}.json`);
  if (!existsSync(file)) save(file, report);
  else if (key(read(file)) !== key(report)) throw Error("已保存的盲评统计与当前答卷不符");
  console.log("各组合单独统计，含仅一侧已评分的录音");
  console.table(counts);
  console.log("以下只统计双方均有人评的同一录音，首组为基线，次组为候选");
  console.table([
    {
      有效配对: paired.paired,
      待补: paired.pending,
      都能用: paired.bothUsable,
      都要改: paired.bothNeedEdit,
      仅基线可用: paired.onlyBaseline,
      仅候选可用: paired.onlyCandidate,
      基线可用率: paired.baselineUsableRate,
      候选可用率: paired.candidateUsableRate,
      每百次净收益: paired.netPer100,
      区间下界: paired.interval95?.low ?? null,
      区间上界: paired.interval95?.high ?? null,
    },
  ]);
  console.log(file);
  return report;
}
