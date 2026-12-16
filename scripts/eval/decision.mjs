import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { findModel } from "../../src/models/catalog.mjs";
import { fitTerms } from "../../src/vocabulary/support.mjs";
import { batchRatings, batchStudy } from "./blind-batch.mjs";
import { saveDashboard } from "./dashboard.mjs";
import { assessSet, metrics } from "./decision-score.mjs";
import { renderDecision } from "./decision-view.mjs";
import { digestSpeech } from "./holdout.mjs";
import { measure, verifyAttempts } from "./measurement.mjs";
import { decodePairs, pairReview } from "./pair-review.mjs";
import { verifySelection } from "./sampling.mjs";
import { validate } from "./score.mjs";
import { verifySnapshot, vocabularyFor } from "./vocabulary-snapshot.mjs";

const roles = ["validation", "development", "challenge"];
const factors = ["retry", "dynamic", "aliases", "vocabulary", "model", "code", "route", "echoProbe", "dictationDigits"];
const withoutExtras = (obj, fields) => {
  const extra = Object.keys(obj).filter((k) => !fields.includes(k));
  if (extra.length) throw Error(`未识别的实验字段 ${extra.join("、")}`);
};

function protocol(plan, stage) {
  withoutExtras(plan, [
    "hypothesis",
    "metric",
    "strict",
    "baseline",
    "candidate",
    "sets",
    "minPairs",
    "minGain",
    "maxP95IncreaseMs",
    "factor",
    "replay",
  ]);
  const {
    metric = stage === "final" ? "usable" : "exact",
    strict = false,
    minPairs = 10,
    minGain = 0,
    maxP95IncreaseMs = null,
    factor = null,
  } = plan;
  if (
    !Object.hasOwn(metrics, metric) ||
    (metric === "usable" && stage !== "final") ||
    !Number.isSafeInteger(minPairs) ||
    minPairs < 1 ||
    typeof strict !== "boolean" ||
    !Number.isFinite(minGain) ||
    minGain < 0 ||
    (metric !== "latency" && minGain > 1) ||
    (maxP95IncreaseMs !== null && (!Number.isFinite(maxP95IncreaseMs) || maxP95IncreaseMs < 0)) ||
    (factor !== null && !factors.includes(factor))
  )
    throw Error("请检查主指标、改变因素、最低配对数、收益或时延门槛");
  return { metric, strict: strict || metric === "terms", minPairs, minGain, maxP95IncreaseMs, factor, alpha: 0.05 };
}

function configuration(run, key) {
  // Retain only comparison fields. Do not print imported route URLs or user text.
  return {
    model: run.model ?? null,
    modelHash: run.modelHash ?? null,
    code: run.codeHash ?? run.build ?? run.revision ?? null,
    route: run.route ? key(run.route) : null,
    field: run.field ?? null,
    vocabulary: run.vocabularyHash ?? null,
    aliases: run.strategy?.aliasHash ?? null,
    retry: run.strategy?.retry ?? false,
    dynamic: run.strategy?.dynamic ?? false,
    echoProbe: run.strategy?.echoProbe ?? false,
    dictationDigits: run.strategy?.dictationDigits ?? false,
    engine: run.engine ?? null,
    runtime: run.runtime ?? null,
    host: run.hostHash ?? null,
    backend: run.backend ?? null,
    threads: run.threads ?? null,
    deviceDefaults: run.deviceDefaults ?? false,
    node: run.node ?? null,
    outputScript: run.outputScript ?? "simplified",
  };
}

function auditConfig(runs, configs, policy) {
  const [a, b] = configs;
  const diff = Object.keys(a).filter((k) => !isDeepStrictEqual(a[k], b[k]));
  const changed = diff.filter((k) => factors.includes(k));
  const notes = [];
  if (changed.length !== 1 || (policy.factor && changed[0] !== policy.factor))
    notes.push(changed.length ? `未隔离预期因素，变化项为 ${changed.join("、")}` : "未识别到单一实验因素");
  const uncontrolled = diff.filter(
    (k) => !factors.includes(k) && !(changed[0] === "model" && ["modelHash", "engine", "runtime"].includes(k)),
  );
  if (uncontrolled.length) notes.push(`运行条件不一致 ${uncontrolled.join("、")}`);
  if (
    runs.some(
      (run) =>
        !(run.build || run.codeHash) ||
        !run.model ||
        !run.vocabularyHash ||
        !run.strategy ||
        typeof run.strategy !== "object" ||
        Array.isArray(run.strategy),
    )
  )
    notes.push("运行缺少构建或代码、模型、词典或策略指纹");
  if (
    runs.some(
      (run) =>
        Object.keys(run.strategy ?? {}).some(
          (k) => !["retry", "dynamic", "aliasHash", "aliases", "echoProbe", "dictationDigits"].includes(k),
        ) ||
        ![true, false, "echo-only"].includes(run.strategy?.retry ?? false) ||
        typeof (run.strategy?.dynamic ?? false) !== "boolean" ||
        typeof (run.strategy?.echoProbe ?? false) !== "boolean" ||
        (run.strategy?.dictationDigits !== undefined &&
          (typeof run.strategy.dictationDigits !== "boolean" || run.stage !== "final")) ||
        (run.strategy?.aliases && !run.strategy?.aliasHash),
    )
  )
    notes.push("有未记录或不可比较的策略参数");
  if (configs.some((c) => c.echoProbe))
    notes.push("词典复述复听只在评测中试算，未改变应用策略。请在真实候选实现中另行验证");
  if (
    (policy.metric === "latency" || policy.maxP95IncreaseMs !== null) &&
    configs.some(
      (c) =>
        !c.host || !c.backend || !Number.isInteger(c.threads) || (c.deviceDefaults ? c.threads !== 0 : c.threads < 1),
    )
  )
    notes.push("时延比较缺少设备、后端或线程记录");
  return { changed, notes };
}

async function checkAudio({ data, dir, hash, seen, label }) {
  const issues = [];
  let verified = 0;
  const duplicates = [];
  if (
    !Array.isArray(data.cases) ||
    !data.cases.length ||
    new Set(data.cases.map((c) => c.id)).size !== data.cases.length
  )
    throw Error("冻结样本为空或有重复编号");
  for (const { id, digest, pcmDigest } of data.cases) {
    if (!/^\d{3,}$/.test(id)) throw Error("无效的录音编号");
    const file = join(dir, "audio", `${id}.webm`);
    if (!digest || !existsSync(file)) {
      issues.push(id);
      continue;
    }
    const bytes = readFileSync(file);
    if (hash(bytes) !== digest) throw Error(`${label} 录音摘要不符 #${id}`);
    let pcm;
    try {
      pcm = await digestSpeech(bytes, hash);
    } catch {
      issues.push(id);
      continue;
    }
    if (pcmDigest && pcmDigest !== pcm) throw Error(`${label} 解码摘要不符 #${id}`);
    const prior = seen.get(pcm);
    if (prior) duplicates.push({ id, prior });
    else seen.set(pcm, `${label} #${id}`);
    verified++;
  }
  return { verified, issues, duplicates };
}

function readStudy({ opts, dir, name, other, read, runPath, key, hash }, preparing = false) {
  const file = opts.plan ? resolve(opts.plan) : null;
  if (file && [name, other, opts.labels, opts.judgments, opts.strict, opts.metric].some(Boolean))
    throw Error("使用 --plan 时请在实验文件中统一指定版本、指标和答卷");
  const plan = file
    ? read(file)
    : {
        baseline: name,
        candidate: other,
        metric: opts.metric,
        strict: Boolean(opts.strict),
        sets: [
          {
            dir,
            labels: opts.labels ? resolve(opts.labels) : undefined,
            judgments: opts.judgments ? resolve(opts.judgments) : undefined,
            pairs: opts.pairs ? resolve(opts.pairs) : undefined,
          },
        ],
      };
  if (
    !Array.isArray(plan.sets) ||
    !plan.sets.length ||
    (plan.hypothesis !== undefined && (typeof plan.hypothesis !== "string" || !plan.hypothesis.trim()))
  )
    throw Error("实验至少需要一个样本集及有效的实验说明");
  if (file && opts.pairs && (plan.sets.length !== 1 || plan.sets[0].pairs))
    throw Error("只有单组且未填 pairs 的实验可从命令行指定 --pairs。多组实验请逐组绑定答卷");
  const seen = new Set();
  const snapshot = plan.replay?.snapshot
    ? verifySnapshot(read(resolve(dirname(file), plan.replay.snapshot)), key)
    : null;
  const inputs = plan.sets.map((set) => {
    withoutExtras(set, ["dir", "role", "labels", "judgments", "pairs", "baseline", "candidate", "name", "dataset"]);
    if (typeof set.dir !== "string" || !set.dir) throw Error("请指定实验样本目录");
    const root = resolve(file ? dirname(file) : dir, set.dir);
    const data = read(join(root, "dataset.json"));
    if (key(data.cases) !== data.dataset || (set.dataset !== undefined && set.dataset !== data.dataset))
      throw Error("冻结样本清单或实验集摘要不符");
    const role = set.role ?? (data.holdout || data.sampling ? "validation" : "development");
    const sourceNotes = [];
    let origin;
    if (data.sampling) {
      origin = read(join(root, "sampling-selection.json"));
      verifySelection(data, origin, key, read(join(root, runPath("history"))));
    } else if (role === "validation") {
      const file = join(root, "holdout-selection.json");
      const provenance = existsSync(file) ? read(file) : null;
      origin = provenance;
      if (!data.holdout?.excluded?.length || !provenance)
        sourceNotes.push("缺少留出来源，请用 sample 或 init --holdout-from 冻结样本");
      else if (
        provenance.dataset !== data.dataset ||
        provenance.created !== data.holdout.created ||
        provenance.rows?.length !== data.cases.length ||
        provenance.rows.some((row, i) => row.id !== data.cases[i].id || !Number.isFinite(Date.parse(row.recordedAt)))
      )
        throw Error("留出清单和样本来源不符");
    }
    if (
      snapshot &&
      role === "validation" &&
      (!origin?.rows?.length || origin.rows.some((row) => !(Date.parse(row.recordedAt) > Date.parse(snapshot.created))))
    )
      sourceNotes.push("含词典快照之前的录音，只能回顾性排查。请用冻结后的独立录音验证收益");
    const label = set.name ?? basename(root);
    if (!roles.includes(role) || typeof label !== "string" || !label.trim() || seen.has(label))
      throw Error("样本集名称必须唯一且用途有效");
    seen.add(label);
    const ids = [set.baseline ?? plan.baseline, set.candidate ?? plan.candidate];
    if (ids.some((id) => typeof id !== "string") || ids[0].toLowerCase() === ids[1].toLowerCase())
      throw Error("请指定不同的基线和候选运行");
    const files = ids.map((id) => join(root, runPath(id)));
    const runs = preparing ? [] : files.map(read);
    if (runs.some((r) => !["final", "asr"].includes(r.stage)))
      throw Error("只支持 asr 或 final 配对，历史快照不能当对照组");
    const optional = (path) => (path ? read(resolve(root, path)) : null);
    const labels = optional(set.labels) ?? { dataset: data.dataset, answers: {} };
    const judgments = optional(set.judgments);
    const pairs = file && opts.pairs ? read(resolve(opts.pairs)) : optional(set.pairs);
    if (preparing && (judgments || pairs)) throw Error("新实验请先重放两版，再导入与运行摘要绑定的裁决或盲评");
    if (pairs && runs.some((r) => r.useReview && Object.keys(r.useReview).length))
      throw Error("已有人工验收，不能同时使用另一份盲评覆盖");
    const context = { dir: root, read, runPath, key, hash };
    const batch =
      !preparing && (!pairs || pairs.kind === "blind-ledger-v1") ? batchStudy(context, file, runs, plan) : null;
    const ratings =
      pairs?.kind === "blind-ledger-v1"
        ? batchRatings(context, pairs, runs, batch)
        : pairs
          ? decodePairs({ dir: root, data, runs, review: pairs, key })
          : runs.map((r) => r.useReview);
    return {
      dir: root,
      files,
      label,
      role,
      sourceNotes,
      originHash: origin ? key(origin) : null,
      planPairs: Boolean(file && set.pairs),
      pairsPath: opts.pairs ? resolve(opts.pairs) : null,
      labelsPath: set.labels ? resolve(root, set.labels) : null,
      planPath: file,
      singleSet: plan.sets.length === 1,
      judgmentsPath: set.judgments ? resolve(root, set.judgments) : null,
      data,
      runs,
      ids,
      labels,
      judgments,
      ratings,
      ...(batch ? { blindPage: batch.page } : {}),
      reviewHash: pairs ? key(pairs) : null,
    };
  });
  const stage = preparing ? (plan.replay?.stage ?? "asr") : inputs[0].runs[0].stage;
  if (inputs.some((s) => s.runs.some((r) => r.stage !== stage))) throw Error("同一实验不能混合不同阶段");
  if (inputs.filter((s) => s.role === "validation").length > 1)
    throw Error("一次实验只用一组独立样本作主判断，其他组用于开发或专项复测");
  const policy = protocol(plan, stage);
  const design = key({
    stage,
    policy,
    hypothesis: plan.hypothesis,
    replay: plan.replay,
    ...(snapshot ? { snapshot: snapshot.digest } : {}),
    sets: inputs.map(({ role, data, ids }) => ({
      role,
      dataset: data.dataset,
      vocabulary: key(data.vocabulary ?? []),
      ids,
    })),
  });
  return { inputs, stage, policy, plan, design, snapshot };
}

function replaySpec(replay, policy) {
  if (!replay?.baseline || !replay?.candidate)
    throw Error("trial 需要在 --plan 中填写 replay.baseline 和 replay.candidate");
  withoutExtras(replay, ["baseline", "candidate", "stage", "rounds", "seed", "snapshot", "device"]);
  const { stage = "asr", rounds = 1, seed = "ohaa", device = false } = replay;
  if (typeof device !== "boolean") throw Error("replay.device 需要布尔值");
  if (!["asr", "final"].includes(stage) || ![1, 3, 5].includes(rounds) || typeof seed !== "string" || !seed.trim())
    throw Error("实验需指定 asr 或 final、1/3/5 轮、非空种子");
  const arms = [replay.baseline, replay.candidate].map((arm) => {
    if (typeof arm !== "object" || Array.isArray(arm)) throw Error("请指定两版策略");
    withoutExtras(arm, ["retry", "dynamic", "noVocab", "vocabulary", "addTerms", "echoProbe", "dictationDigits"]);
    const { retry = false, dynamic = false, noVocab = false } = arm;
    if (![true, false, "echo-only"].includes(retry) || typeof dynamic !== "boolean" || typeof noVocab !== "boolean")
      throw Error("复听策略须为 true、false 或 echo-only，其他开关须为布尔值");
    if (arm.vocabulary !== undefined && arm.noVocab !== undefined) throw Error("词典来源只允许指定一种");
    const { addTerms = [] } = arm;
    if (!Array.isArray(addTerms)) throw Error("addTerms 需要词条数组");
    const { echoProbe = false, dictationDigits = false } = arm;
    if (typeof dictationDigits !== "boolean" || (arm.dictationDigits !== undefined && stage !== "final"))
      throw Error("dictationDigits 只用于 final 成品对照，须为布尔值");
    if (typeof echoProbe !== "boolean" || (echoProbe && (stage !== "asr" || dynamic || retry !== "echo-only")))
      throw Error("echoProbe 仅用于 asr、固定词表、echo-only 复听的离线排查");
    return {
      retry,
      dynamic,
      vocabulary: arm.vocabulary ?? (noVocab ? "none" : "dataset"),
      addTerms,
      ...(echoProbe ? { echoProbe } : {}),
      ...(dictationDigits ? { dictationDigits } : {}),
    };
  });
  if (Boolean(replay.snapshot) !== arms.some((a) => ["snapshot", "without-learned"].includes(a.vocabulary)))
    throw Error("使用个人词典快照时须指定 replay.snapshot 和对应的词典来源");
  const changed = [
    ...new Set(
      [...new Set(arms.flatMap(Object.keys))]
        .filter((k) => !isDeepStrictEqual(arms[0][k], arms[1][k]))
        .map((k) => (k === "addTerms" ? "vocabulary" : k)),
    ),
  ];
  if (changed.length !== 1 || (policy.factor && changed[0] !== policy.factor))
    throw Error("配对实验每轮只改变一个预设因素");
  return { arms, rounds, seed, device, factor: changed[0] };
}

// Bind both arms, including the non-median attempts and the actual backend, before any grading.
function pairHash(runs, key) {
  return key(
    runs.map((run) => {
      const { pairHash: _hash, ...trial } = run.trial;
      return { ...run, trial };
    }),
  );
}

export async function trial(args) {
  const { opts, key, hash, checkedModel } = args;
  if (!opts.plan) throw Error("请用 trial --plan 指定本机配对实验");
  if (
    opts.retry ||
    opts["retry-echo-only"] ||
    opts["dynamic-vocab"] ||
    opts["no-vocab"] ||
    opts["test-field"] ||
    opts.aliases
  )
    throw Error("两版重放策略请统一写入实验文件的 replay 字段");
  const { inputs, stage, design, plan, policy, snapshot } = readStudy(args, true);
  const { arms, seed, rounds, device, factor } = replaySpec(plan.replay, policy);
  const allFiles = inputs.flatMap((s) => s.files);
  if (new Set(allFiles.map((f) => f.toLowerCase())).size !== allFiles.length || allFiles.some(existsSync))
    throw Error("已有同名运行或运行名冲突，请给新实验单独命名。已有结果使用 decide --plan 复算");
  const seen = new Map();
  for (const { data, dir, label, labels } of inputs) {
    if (!Array.isArray(data.vocabulary)) throw Error("实验需要冻结词典");
    const [first, second] = arms.map((arm) => vocabularyFor(arm.vocabulary, data, snapshot, arm.addTerms));
    if (factor === "vocabulary" && isDeepStrictEqual(first, second)) throw Error("两侧生效的词典相同，无法比较该因素");
    validate(
      data,
      { dataset: data.dataset, stage, rows: data.cases.map(({ id }) => ({ id, text: "", error: false })) },
      labels,
    );
    const audio = await checkAudio({ data, dir, label, hash, seen });
    if (audio.issues.length || audio.duplicates.length)
      throw Error(`${label} 有缺失、不可解码或重复的录音，请重新冻结`);
  }
  const { model, modelDir } = await checkedModel();
  if (factor === "vocabulary") {
    for (const { data, label } of inputs) {
      const [first, second] = arms.map((arm) =>
        fitTerms(vocabularyFor(arm.vocabulary, data, snapshot, arm.addTerms), model.vocabulary),
      );
      if (isDeepStrictEqual(first, second))
        throw Error(`${label} 两侧词表经过模型筛选后相同，请检查模型支持和词数上限`);
    }
  }
  const results = [];
  for (const { dir, data, labels, label, originHash } of inputs) {
    console.log(`${label} · ${rounds} 轮配对 · ${stage}`);
    const trial = {
      design,
      seed,
      rounds,
      sourceHash: key(data),
      originHash,
      labelsHash: Object.keys(labels.answers).length ? key(labels) : null,
    };
    const runs = await measure({
      data,
      dir,
      arms: arms.map(({ vocabulary, addTerms, ...strategy }) => ({
        strategy,
        vocabulary: vocabularyFor(vocabulary, data, snapshot, addTerms),
      })),
      testField: stage === "final",
      deviceDefaults: device,
      trial,
      model,
      modelDir,
      key,
      hash,
    });
    const paired = pairHash(runs, key);
    for (const run of runs) {
      run.trial.pairHash = paired;
      validate(data, run, labels);
      verifyAttempts(data, run, key);
    }
    results.push(runs);
  }
  if (key(args.read(opts.plan)) !== key(plan)) throw Error("重放期间实验文件改变，结果未保存");
  const reloaded = readStudy(args, true);
  if (
    reloaded.design !== design ||
    inputs.some(
      ({ data, labels, originHash }, i) =>
        originHash !== reloaded.inputs[i].originHash ||
        key([data, labels]) !== key([reloaded.inputs[i].data, reloaded.inputs[i].labels]),
    )
  )
    throw Error("重放期间样本或答案发生改变，结果未保存");
  for (const [i, input] of inputs.entries()) {
    for (const [arm, run] of results[i].entries())
      writeFileSync(input.files[arm], `${JSON.stringify(run, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    if (stage === "final") pairReview({ ...input, runs: results[i], key, hash });
  }
  return decide(args);
}

export function verdict({ sets, policy }) {
  const validation = sets.find((s) => s.role === "validation");
  const evidence = [];
  const blockers = [];
  const summary = validation?.summary;
  if (!validation) evidence.push("缺独立留出集或日常随机样本");
  for (const set of sets) {
    const { label, rows, audio, summary: s } = set;
    const harms = rows.filter((r) => r.harms.length);
    if (harms.length) blockers.push(`${label} 有 ${harms.length} 条质量问题需拦截`);
    const pending = rows.filter(
      (r) =>
        r.pending.length &&
        (r.changed ||
          r.unstable ||
          r.deliveryChanged ||
          policy.strict ||
          (set.role === "validation" && (!set.sampling || r.sources.includes("random")))),
    );
    if (pending.length) {
      const other = set.sampling ? pending.filter((r) => !r.sources.includes("random")).length : 0;
      evidence.push(`${label} 有 ${pending.length} 条影响判断的待核样本${other ? `，其中 ${other} 条仅属问题组` : ""}`);
    }
    for (const note of set.notes) evidence.push(`${label} · ${note}`);
    if (audio.issues.length) evidence.push(`${label} 缺少 ${audio.issues.length} 份可核验录音`);
    if (audio.duplicates.length) evidence.push(`${label} 有 ${audio.duplicates.length} 条重复录音，需重抽`);
    if (policy.maxP95IncreaseMs !== null) {
      if (s.latency.count < s.total || !s.total) evidence.push(`${label} 的配对计时不全`);
      else if (s.latency.deltaP95 > policy.maxP95IncreaseMs)
        blockers.push(`${label} 的 P95 上升 ${s.latency.deltaP95} ms，超过 ${policy.maxP95IncreaseMs} ms`);
    }
  }
  if (validation && summary.paired < policy.minPairs)
    evidence.push(`有效配对 ${summary.paired} / 最低 ${policy.minPairs} 条`);
  if (sets.some((s) => !isDeepStrictEqual(s.configs, sets[0].configs))) evidence.push("各样本集的两组配置未保持一致");
  const positive = summary?.gain > 0 && summary.gain >= policy.minGain;
  if (positive && (summary.signP === null || summary.signP > policy.alpha || summary.wins <= summary.losses))
    evidence.push("收益方向的配对证据不足，需独立样本复测");
  if (positive && policy.metric === "latency" && !(summary.latency.gainRange?.low > 0))
    evidence.push("P95 降幅的配对重抽区间未完全高于零，需更多独立录音");
  const status = blockers.length ? "stop" : evidence.length ? "incomplete" : positive ? "advance" : "flat";
  return { status, exitCode: { stop: 2, incomplete: 1, flat: 3, advance: 0 }[status], blockers, evidence };
}

async function suggestGuards(input, result) {
  const { data, runs, labels } = input;
  if (
    runs[0].stage !== "asr" ||
    runs.some(
      (r) =>
        r.strategy?.aliasHash || r.deviceDefaults || r.backend?.toLowerCase() !== "cpu" || !Number.isInteger(r.threads),
    )
  )
    return;
  const { checkAssertion, configOf, fingerprint } = await import("./incidents.mjs");
  const [a, b] = runs.map(configOf);
  const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !isDeepStrictEqual(a[k], b[k]));
  if (diff.length > 1) return;
  for (const r of result.rows) {
    const ref = labels.answers[r.id];
    if (!r.changed || (!r.harms.length && !r.gains.length) || r.unstable || !ref || ref.v2?.coverage === "unclear")
      continue;
    const versions = runs.map((run) => ({ row: run.rows.find((x) => x.id === r.id), stage: "asr" }));
    if (versions.some((v) => v.row.error)) continue;
    for (const winner of [0, 1]) {
      if (![fingerprint(data.vocabulary ?? []), fingerprint([])].includes(runs[winner].vocabularyHash)) continue;
      const items = ref.v2?.occurrences ?? [];
      const positions = items.every((o) => o.status === "confirmed")
        ? r.termChanges
            .filter(
              (t) =>
                (winner === 1 ? t.to : t.from) === "exact" &&
                !["pending", "failed", "exact"].includes(winner === 1 ? t.from : t.to),
            )
            .map((t) => t.start)
        : [];
      const assertion = {
        phase: "asr",
        method: "replay",
        ...(positions.length ? { type: "terms-exact", positions } : { type: "text-equals", text: ref.text }),
      };
      if (
        checkAssertion(assertion, ref, versions[winner]).status !== "pass" ||
        checkAssertion(assertion, ref, versions[1 - winner]).status !== "recurred"
      )
        continue;
      // Only draft the checks. Never write to the user's private regression store during scoring.
      r.guard = { winner, positions, configChange: diff[0] ?? null };
      break;
    }
  }
}

export async function decide(args) {
  const { opts, key, hash } = args;
  const { inputs, stage, policy, plan, design, snapshot } = readStudy(args);
  const spec = plan.replay ? replaySpec(plan.replay, policy) : null;
  const sets = [];
  const seen = new Map();
  for (const input of inputs) {
    const { data, runs, dir, label, role, ids, reviewHash } = input;
    const audio = await checkAudio({ data, dir, hash, seen, label });
    const configs = runs.map((r) => configuration(r, key));
    const { changed, notes } = auditConfig(runs, configs, policy);
    if (!Array.isArray(data.vocabulary) || (!snapshot && !configs.some((c) => c.vocabulary === key(data.vocabulary))))
      notes.push("两版均未使用可核验的冻结词典");
    if (
      input.judgments?.runs &&
      Object.keys(input.judgments.runs).length &&
      !runs.some((run) => Object.hasOwn(input.judgments.runs, key(run)))
    )
      throw Error("裁决文件未绑定本次的任一运行");
    if (spec) {
      for (const [i, run] of runs.entries()) {
        const { vocabulary, addTerms, ...strategy } = spec.arms[i];
        if (
          run.trial?.design !== design ||
          run.trial.arm !== i ||
          run.trial.rounds !== spec.rounds ||
          run.trial.seed !== spec.seed ||
          (run.deviceDefaults ?? false) !== spec.device ||
          run.threads !== (spec.device ? 0 : 4) ||
          (!spec.device && run.backend?.toLowerCase() !== "cpu") ||
          (run.trial.sourceHash && run.trial.sourceHash !== key(data)) ||
          (Object.hasOwn(run.trial, "originHash") && run.trial.originHash !== input.originHash) ||
          !isDeepStrictEqual(run.strategy, strategy) ||
          run.vocabularyHash !== key(vocabularyFor(vocabulary, data, snapshot, addTerms))
        )
          throw Error("实验设计、版本顺序、策略或词典与原始配对重放不符");
        if (run.trial.labelsHash && run.trial.labelsHash !== key(input.labels))
          throw Error("已冻结的人工答案发生改变，请在新实验中使用修订版");
        verifyAttempts(data, run, key);
      }
      if (runs.some((r) => Object.hasOwn(r.trial, "originHash") || Object.hasOwn(r.trial, "pairHash"))) {
        const paired = pairHash(runs, key);
        if (runs.some((r) => r.trial.pairHash !== paired))
          throw Error("两侧的配对重放明细或配置已改变，不能混用不同轮次");
      }
    } else if (runs.some((r) => r.trial)) {
      notes.push("请使用原实验文件复算，核对预设指标和对照顺序");
    }
    if ((policy.metric === "latency" || policy.maxP95IncreaseMs !== null) && (!spec || spec.rounds < 3))
      notes.push("以时延作判断时请交替重放至少三轮");
    notes.push(...input.sourceNotes);
    if (data.sampling) {
      const count = (source) => data.cases.filter((c) => c.sources?.includes(source)).length;
      if (
        !count("random") ||
        data.sampling.random !== count("random") ||
        data.sampling.issue !== count("issue") ||
        data.sampling.overlap !== count("random") + count("issue") - data.cases.length ||
        data.cases.some(
          (c) =>
            !Array.isArray(c.sources) ||
            !c.sources.length ||
            new Set(c.sources).size !== c.sources.length ||
            c.sources.some((s) => !["random", "issue"].includes(s)),
        )
      )
        throw Error("随机组与问题组标记不一致");
    }
    if (
      data.holdout?.synthetic ||
      data.synthetic ||
      runs.some(
        (r) =>
          r.synthetic ||
          r.model === "synthetic" ||
          r.rows.some((row) => Object.values(row.evidence?.texts ?? {}).some((t) => t.source === "simulated")),
      )
    )
      notes.push("含模拟证据，仅用于验证评测工具");
    const dictionaries = runs.map((run, index) => {
      const model = findModel(run.model);
      if (!model?.vocabulary || run.modelHash !== key(model.files)) return null;
      const arm = spec?.arms[index];
      const words = arm ? vocabularyFor(arm.vocabulary, data, snapshot, arm.addTerms) : data.vocabulary;
      if (run.vocabularyHash === key([])) return [];
      return Array.isArray(words) && run.vocabularyHash === key(words) ? fitTerms(words, model.vocabulary) : null;
    });
    if (
      changed.includes("vocabulary") &&
      dictionaries.every(Array.isArray) &&
      isDeepStrictEqual(dictionaries[0], dictionaries[1])
    )
      notes.push("模型实际能接收的词表相同，无法比较词典变化");
    const learnedTerms =
      snapshot && spec?.arms.some((a) => a.vocabulary === "without-learned")
        ? snapshot.terms.filter((term) => !snapshot.withoutLearned.includes(term))
        : null;
    const result = assessSet({ ...input, policy, key, dictionaries, learnedTerms });
    if (role === "validation" && result.summary.burden?.exposure?.paired === 0)
      notes.push("有效配对中还没有真人确认说过已学习词，无法判断学习词命中收益");
    if (!notes.length && !audio.issues.length && !audio.duplicates.length) await suggestGuards(input, result);
    sets.push({
      label,
      role,
      dataset: data.dataset,
      ids,
      configs,
      changed,
      notes,
      reviewHash,
      ...(input.blindPage ? { blindPage: input.blindPage } : {}),
      trial: runs[0].trial ?? null,
      audio,
      sampling: data.sampling ?? null,
      holdout: data.holdout ?? null,
      ...result,
    });
  }
  const decision = verdict({ sets, policy });
  const report = {
    rule: "decision-v1",
    hypothesis: plan.hypothesis ?? `${inputs[0].ids.join(" → ")}`,
    planHash: key(plan),
    stage,
    policy,
    ...(snapshot
      ? {
          vocabularySnapshot: {
            digest: snapshot.digest,
            created: snapshot.created,
            total: snapshot.terms.length,
            learned: snapshot.terms.length - snapshot.withoutLearned.length,
          },
        }
      : {}),
    decision,
    sets,
  };
  const dir = resolve(
    opts["report-dir"] ?? (opts.plan ? join(dirname(opts.plan), "decisions") : join(args.dir, "decisions")),
  );
  saveDashboard(dir, "decision", report, renderDecision(report, inputs, dir), key);
  console.log(`${decision.status} · ${metrics[policy.metric]}`);
  console.table(
    sets.map(({ label, summary: s }) => ({
      样本集: label,
      配对: s.paired,
      改善: s.wins,
      退步: s.losses,
      持平: s.ties,
      待评: s.pending,
      拦截: s.blocked,
    })),
  );
  for (const reason of [...decision.blockers, ...decision.evidence]) console.log(reason);
  if (opts.gate) process.exitCode = decision.exitCode;
}
