import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { toSpeech } from "../../src/server/audio/transcode.mjs";
import { candidateRunner, identifyBuild } from "./candidate-build.mjs";
import { captureEdges } from "./capture.mjs";
import { validEvidence } from "./evidence.mjs";
import {
  archiveIncident,
  caseAudio,
  deleteIncident,
  digestOf,
  fingerprint,
  incidentStore,
  listIncidents,
  logFeedback,
  observation,
  regressIncidents,
  retireIncident,
  reviewIncident,
} from "./incidents.mjs";
import { validate } from "./score.mjs";

export const incidentActions = [
  "feedback",
  "incident-diagnose",
  "incident-archive",
  "incident-list",
  "incident-audio",
  "incident-retire",
  "incident-delete",
  "build-id",
  "regress",
  "regress-vocabulary",
];
const load = (file) => JSON.parse(readFileSync(file, "utf8"));
const evidenceSources = ["observed", "synthetic", "historical", "replay"];
const write = (file, data) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
  console.log(file);
};

function evidenceFile(raw, build) {
  if (!raw || raw.build !== build || !raw.cases || typeof raw.cases !== "object" || Array.isArray(raw.cases))
    throw Error("受控测试结果与候选构建不符");
  for (const evidence of Object.values(raw.cases)) {
    if (
      !["asr", "final"].includes(evidence?.stage) ||
      !evidence.row ||
      !evidence.config ||
      typeof evidence.row.text !== "string" ||
      typeof evidence.row.error !== "boolean" ||
      (evidence.row.evidence && !validEvidence(evidence.row.evidence, evidence.row, evidence.stage))
    )
      throw Error("受控测试结果无效");
  }
  return raw;
}

async function readHistory({ home, path, data, item, bytes, synthetic, audioId }) {
  if (synthetic) return { audioId: audioId ?? `fixture-${data.dataset}-${item.id}`, recordedAt: null };
  const { DatabaseSync } = await import("node:sqlite");
  const history = new DatabaseSync(join(home, "data", "history.db"), { readOnly: true });
  let rows;
  try {
    rows = history
      .prepare(
        "SELECT id, audio_local_path AS file, created_at AS recordedAt, refined_text AS text, status FROM history WHERE kind='dictate' AND rerun_of IS NULL AND audio_local_path IS NOT NULL",
      )
      .all();
  } finally {
    history.close();
  }
  const { existsSync } = await import("node:fs");
  const selectionPath = path(data.sampling ? "sampling-selection.json" : "holdout-selection.json");
  const mapped = existsSync(selectionPath) ? load(selectionPath).rows.find((row) => row.id === item.id)?.audioId : null;
  const possible = rows.filter(
    (row) => row.file === `${row.id}.webm` && (!audioId || audioId === row.id) && (!mapped || row.id === mapped),
  );
  const matches = [];
  for (const row of possible) {
    const file = join(home, "data", "Recordings", row.file);
    if (existsSync(file) && readFileSync(file).equals(bytes)) matches.push(row);
  }
  if (matches.length === 1) return matches[0];
  if (!matches.length && mapped && (!audioId || audioId === mapped)) {
    const stored = load(selectionPath);
    if (stored.dataset === data.dataset) {
      const row = stored.rows.find((row) => row.id === item.id && row.audioId === mapped);
      return { audioId: mapped, recordedAt: row.recordedAt };
    }
  }
  throw Error(matches.length ? "同一音频对应多条记录，请通过 --audio-id 确认" : "找不到可验证的原始听写 ID");
}

async function runRegress({ opts, home, privateDir }) {
  let report;
  const build = {};
  let db;
  try {
    if (opts.synthetic) {
      if (!opts.evidence || !opts["expected-build"]) throw Error("合成验收需指定证据和测试构建 ID");
      Object.assign(build, { id: opts["expected-build"], version: "synthetic" });
    } else {
      if (!opts.app || !opts["expected-build"]) throw Error("需指定候选 --app 与预期 --expected-build");
      Object.assign(build, await identifyBuild(opts.app));
      if (build.id !== opts["expected-build"]) throw Error("实际构建 SHA-256 与预期不符");
    }
    const received = opts.evidence ? evidenceFile(load(opts.evidence), build.id) : null;
    db = incidentStore(privateDir);
    if (Boolean(loadMode(db)) !== Boolean(opts.synthetic)) throw Error("合成回归集与真实回归集必须独立");
    report = await regressIncidents({
      db,
      build,
      received,
      synthetic: opts.synthetic,
      openRunner: opts.synthetic ? undefined : () => candidateRunner(build, opts.models ?? join(home, "models")),
    });
  } catch (error) {
    report = {
      build,
      synthetic: Boolean(opts.synthetic),
      total: 0,
      counts: { pass: 0, recurred: 0, executionFailed: 0, unverified: 0 },
      exitCode: 1,
      reason: error.message,
      rows: [],
    };
  } finally {
    db?.close();
  }
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const file = join(opts["report-dir"] ?? join(privateDir, "reports"), `regression-${stamp}-${process.pid}.json`);
  write(file, report);
  console.log(
    JSON.stringify({ ...report.counts, total: report.total, exitCode: report.exitCode, reason: report.reason }),
  );
  process.exitCode = report.exitCode;
}

function loadMode(db) {
  const modes = new Set(listIncidents(db).map((item) => Boolean(item.clip.synthetic)));
  if (modes.size > 1) throw Error("私有目录混合了真实与合成数据");
  return modes.values().next().value;
}

export async function incidentCli({ action, name, other, opts, home, path, runPath }) {
  const privateDir = resolve(opts["private-dir"] ?? ".ohaa-eval/regression");
  const provenance = opts.provenance ?? (opts.synthetic ? "synthetic" : "replay");
  if (!evidenceSources.includes(provenance)) throw Error("未知证据来源");
  if (action === "build-id") {
    console.log(JSON.stringify(await identifyBuild(opts.app), null, 2));
    return;
  }
  if (action === "regress-vocabulary") {
    const { vocabularyRegression } = await import("./vocabulary-regression.mjs");
    return vocabularyRegression({ opts, home, privateDir });
  }
  if (action === "regress") {
    if (opts.snapshot) throw Error("对照词典快照请使用 regress-vocabulary");
    return runRegress({ opts, home, privateDir });
  }
  const db = incidentStore(privateDir, action === "feedback");
  try {
    if (action === "incident-list") {
      console.log(JSON.stringify(listIncidents(db), null, 2));
      return;
    }
    if (action === "incident-retire") return retireIncident(db, name, opts.reason);
    if (action === "incident-delete") {
      if (!name || opts["confirm-delete"] !== name) throw Error("删除需将同一案例编号传给 --confirm-delete");
      return deleteIncident(db, name);
    }
    if (action === "incident-audio") {
      const item = listIncidents(db).find((item) => item.id === name);
      if (!item || !other) throw Error("需指定案例 ID 与本机音频导出路径");
      writeFileSync(other, caseAudio(db, item), { mode: 0o600, flag: "wx" });
      return;
    }
    const item = action === "feedback" ? null : listIncidents(db).find((item) => item.id === name);
    if (action !== "feedback" && !item) throw Error("回归案例不存在");
    const { dataset, cases, vocabulary } = load(path("dataset.json"));
    const data = { dataset, cases };
    if (fingerprint(cases) !== dataset || (item && item.clip.dataset !== dataset)) throw Error("样本集不匹配");
    const runFor = (id) => {
      const run = load(path(runPath(id)));
      validate(data, run, { dataset, answers: {} });
      return run;
    };
    if (action === "feedback") {
      const feedback = load(name);
      if (feedback.dataset !== dataset || !/^\d{3,}$/u.test(feedback.id)) throw Error("反馈与评测集不一致");
      if (listIncidents(db).length && Boolean(loadMode(db)) !== Boolean(opts.synthetic))
        throw Error("合成样本和真实样本须使用不同目录");
      const sample = cases.find((item) => item.id === feedback.id);
      if (!sample) throw Error("评测集没有该样本");
      const bytes = readFileSync(path(`audio/${sample.id}.webm`));
      if (digestOf(bytes) !== sample.digest) throw Error("录音摘要不匹配");
      const history = await readHistory({
        home,
        path,
        data,
        item: sample,
        bytes,
        synthetic: opts.synthetic,
        audioId: opts["audio-id"],
      });
      const original = opts["original-run"]
        ? observation(
            runFor(opts["original-run"]),
            dataset,
            sample.id,
            opts["original-build"] ?? null,
            opts.synthetic ? "synthetic" : "historical",
          )
        : typeof history.text === "string"
          ? {
              stage: "history",
              provenance: "historical",
              config: {},
              created: history.recordedAt,
              row: { id: sample.id, text: history.text, error: history.status === "failed" },
            }
          : null;
      console.log(
        logFeedback(
          db,
          {
            dataset,
            sampleId: sample.id,
            digest: sample.digest,
            audioId: history.audioId ?? history.id,
            recordedAt: history.recordedAt,
            original,
            ...(opts.synthetic ? { synthetic: true } : {}),
          },
          bytes,
          feedback,
        ),
      );
      return;
    }
    const labels = opts.labels ? load(opts.labels) : null;
    const answer = labels?.answers[item.clip.sampleId];
    if (labels && labels.dataset !== dataset) throw Error("人工答案与反馈样本集不一致");
    if (action === "incident-diagnose") {
      const run = other
        ? observation(runFor(other), dataset, item.clip.sampleId, opts["expected-build"], provenance)
        : null;
      const outcome = reviewIncident(db, name, answer, run);
      try {
        outcome.capture = captureEdges(await toSpeech(caseAudio(db, item), "audio/webm"));
      } catch {
        outcome.capture = { status: "audio-unavailable-or-invalid" };
      }
      write(join(opts["report-dir"] ?? join(privateDir, "reports"), `${name}-diagnose-${Date.now()}.json`), outcome);
      return;
    }
    if (action === "incident-archive") {
      const assert = load(other);
      const [failedRun, fixedRun] = [opts.failure, opts.fix].map(runFor);
      if ([failedRun, fixedRun].some((run) => run.strategy?.echoProbe))
        throw Error("离线复听试算不能作为应用的固定回归证据");
      const failure = observation(failedRun, dataset, item.clip.sampleId, opts["failure-build"], provenance);
      const fix = observation(fixedRun, dataset, item.clip.sampleId, opts["fix-build"], provenance);
      const reference = assert.phase === "asr" ? answer : answer?.intended;
      const configSnapshot = opts.snapshot
        ? load(opts.snapshot)
        : fix.config.vocabularyHash === fingerprint(vocabulary)
          ? { vocabulary }
          : fix.config.vocabularyHash === fingerprint([])
            ? { vocabulary: [] }
            : null;
      const version = archiveIncident(db, name, {
        reference,
        assertion: assert,
        failure,
        fix,
        configChange: opts["config-change"],
        configSnapshot,
        reason: opts.reason,
      });
      console.log(version);
    }
  } finally {
    db.close();
  }
}
