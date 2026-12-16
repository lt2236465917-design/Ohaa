import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { findEngine, loadTranscriber } from "../../src/server/asr/engines/index.mjs";
import { replayRecording } from "./replay.mjs";
import { replayEchoProbe } from "./vocabulary-echo.mjs";

function sourceHash(delivery, key, hash) {
  const root = resolve(import.meta.dirname, "../..");
  const files = [
    "src/server/asr",
    "src/server/audio",
    "src/server/tasks/dictate",
    "src/vocabulary",
    "src/models/catalog.mjs",
    "package-lock.json",
    "scripts/eval/measurement.mjs",
    ...(delivery
      ? [
          "src/app/delivery.mjs",
          "src/server/refine/local.mjs",
          "scripts/eval/test-field.mjs",
          "scripts/eval/delivery-replay.mjs",
        ]
      : ["scripts/eval/replay.mjs", "scripts/eval/vocabulary-echo.mjs", "scripts/eval/labels.mjs"]),
  ];
  const entries = files.flatMap((file) =>
    statSync(join(root, file)).isDirectory()
      ? readdirSync(join(root, file), { recursive: true })
          .filter((x) => x.endsWith(".mjs"))
          .map((x) => join(file, x))
      : [file],
  );
  return key(entries.sort().map((file) => [file, hash(readFileSync(join(root, file)))]));
}

export const pasteProblem = ({ text, evidence: e }) =>
  Boolean(
    e && (e.pasteCount !== Number(Boolean(text)) || (e.texts?.pasted?.text ?? "") !== text || (text && e.notice)),
  );

const orderOf = (cases, seed, key) =>
  cases
    .map((c) => [key([seed, c.digest]), c])
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([, c]) => c);

const pick = (items, badPaste) =>
  items.find((s) => s.error) ??
  items.find(badPaste) ??
  items.toSorted((a, b) => a.ms - b.ms)[Math.floor(items.length / 2)];

// Reconstruct the order and the chosen measurement when rescoring a recorded trial.
export function verifyAttempts(data, run, key) {
  const { seed, rounds, arm } = run.trial;
  const order = orderOf(data.cases, seed, key);
  if (run.rows.length !== order.length) throw Error("重放明细的录音数量不符");
  const duration = (n) => Number.isFinite(n) && n >= 0;
  for (const [i, row] of run.rows.entries()) {
    const attempts = row.attempts;
    if (
      row.id !== order[i].id ||
      !Array.isArray(attempts) ||
      attempts.length !== rounds ||
      attempts.some(
        (a, j) =>
          !a ||
          a.first !== ((i + j) % 2 === arm) ||
          !duration(a.ms) ||
          !duration(a.extraMs) ||
          typeof a.error !== "boolean" ||
          typeof a.pasteProblem !== "boolean" ||
          typeof a.retried !== "boolean" ||
          (!a.retried && a.extraMs !== 0) ||
          !/^[a-f0-9]{64}$/.test(a.textHash) ||
          (a.error && a.textHash !== key("")),
      )
    )
      throw Error("配对重放的顺序、轮次或计时明细不符");
    const selected = pick(attempts, (a) => a.pasteProblem);
    if (
      selected.ms !== row.ms ||
      selected.error !== row.error ||
      selected.textHash !== key(row.text) ||
      selected.pasteProblem !== pasteProblem(row) ||
      selected.retried !== (row.candidate?.attempted === true) ||
      selected.extraMs !== (row.candidate?.extraMs ?? 0) ||
      (run.stage === "final" &&
        !row.error &&
        (row.evidence?.verifiedBy !== "test-field" || row.evidence?.latency?.stopToDelivery !== row.ms)) ||
      row.unstable !== new Set(attempts.map((a) => a.textHash)).size > 1
    )
      throw Error("重放代表结果与各轮明细不符");
  }
}

function collapse(samples, key) {
  // An unsuccessful attempt or bad paste is never hidden by the median.
  const representative = pick(samples, pasteProblem);
  const attempts = samples.map(({ ms, text, error, first, candidate, ...rest }) => ({
    ms,
    first,
    error,
    textHash: key(text),
    pasteProblem: pasteProblem({ text, ...rest }),
    retried: candidate?.attempted === true,
    extraMs: candidate?.extraMs ?? 0,
  }));
  const { first, ...row } = representative;
  return { ...row, attempts, unstable: new Set(attempts.map((a) => a.textHash)).size > 1 };
}

export async function measure({
  data,
  dir,
  arms,
  testField,
  trial,
  model,
  modelDir,
  key,
  hash,
  deviceDefaults = false,
}) {
  const codeHash = sourceHash(testField, key, hash);
  const runtime = await (await findEngine(model.engine).load()).version();
  let revision = "unknown";
  try {
    revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {}
  const options = deviceDefaults ? {} : { backend: "cpu", threads: 4 };
  const engine = await loadTranscriber({ model, dir: modelDir, options });
  if (deviceDefaults) console.log(`应用默认后端 · ${engine.backend}`);
  const fields = [];
  const rows = arms.map(() => []);
  try {
    if (testField) {
      const { openDeliveryReplay } = await import("./delivery-replay.mjs");
      for (const arm of arms) fields.push(await openDeliveryReplay({ engine, model, ...arm }));
    }
    const run = async (arm, sample, bytes) => {
      const start = performance.now();
      try {
        const { strategy, vocabulary, aliases } = arms[arm];
        const replay = strategy.echoProbe ? replayEchoProbe : replayRecording;
        const result = testField
          ? await fields[arm].run(bytes, sample.duration)
          : await replay(engine, bytes, { ...strategy, vocabulary, support: model.vocabulary, aliases });
        return { id: sample.id, ...result, error: false, ms: result.ms ?? Math.round(performance.now() - start) };
      } catch (error) {
        console.error(sample.id, error.name);
        return { id: sample.id, text: "", error: true, ms: Math.round(performance.now() - start) };
      }
    };
    const order = trial ? orderOf(data.cases, trial.seed, key) : data.cases;
    for (const [i, c] of order.entries()) {
      if (!/^\d{3,}$/.test(c.id)) throw Error("无效的录音编号");
      const bytes = readFileSync(join(dir, "audio", `${c.id}.webm`));
      if (hash(bytes) !== c.digest) throw Error(`录音已变更 ${c.id}`);
      if (!trial) rows[0].push(await run(0, c, bytes));
      else {
        // Warm each arm once, then balance AB/BA within each round. Never count repeats as new utterances.
        if (!i)
          for (const arm of [0, 1]) {
            const warm = await run(arm, c, bytes);
            if (warm.error || pasteProblem(warm)) throw Error("配对预热未通过");
          }
        const samples = [[], []];
        for (let round = 0; round < trial.rounds; round++) {
          const first = (i + round) % 2;
          for (const arm of [first, 1 - first])
            samples[arm].push({ ...(await run(arm, c, bytes)), first: arm === first });
        }
        for (const arm of [0, 1]) rows[arm].push(collapse(samples[arm], key));
      }
      if ((i + 1) % 10 === 0 || i + 1 === order.length) console.log(i + 1, "/", order.length);
    }
  } finally {
    engine.dispose();
    await Promise.all(fields.map((f) => f.close()));
  }
  if (sourceHash(testField, key, hash) !== codeHash) throw Error("重放期间源码发生改变，请重新运行");
  const common = {
    dataset: data.dataset,
    stage: testField ? "final" : "asr",
    ...(testField ? { route: "private", field: "chrome" } : {}),
    codeHash,
    modelHash: key(model.files),
    hostHash: key([process.platform, process.arch, cpus()[0]?.model, cpus().length]),
    engine: model.engine,
    runtime,
    model: model.id,
    backend: engine.backend,
    threads: options.threads ?? 0,
    ...(deviceDefaults ? { deviceDefaults } : {}),
    revision,
    node: process.version,
    created: new Date().toISOString(),
  };
  return arms.map(({ strategy, vocabulary, aliases }, i) => ({
    ...common,
    vocabularyHash: key(vocabulary),
    terms: vocabulary.length,
    strategy: { ...strategy, ...(aliases ? { aliasHash: key(aliases), aliases: aliases.length } : {}) },
    ...(trial ? { trial: { ...trial, arm: i } } : {}),
    rows: rows[i],
  }));
}
