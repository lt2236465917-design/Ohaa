import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { stageReport } from "./evidence.mjs";
import { answerIssue } from "./labels.mjs";
import { strictRow } from "./strict-score.mjs";

export const digestOf = (value) => createHash("sha256").update(value).digest("hex");
export const fingerprint = (value) => digestOf(JSON.stringify(value));

const activeConfig = ["model", "backend", "threads", "vocabularyHash", "strategy", "route", "outputScript"];
export function configOf(run) {
  return Object.fromEntries(
    activeConfig.flatMap((key) => {
      const value =
        key === "strategy" && run.stage === "asr"
          ? {
              retry: run.strategy?.retry ?? false,
              dynamic: run.strategy?.dynamic ?? false,
              ...(run.strategy?.aliasHash ? { aliasHash: run.strategy.aliasHash } : {}),
            }
          : run[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
}

export function incidentStore(dir, create = false) {
  const file = join(dir, "incidents.sqlite");
  if (!create && !existsSync(file)) throw Error("私有回归集未加载，候选验收未完成");
  if (create) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      closeSync(openSync(file, "wx", 0o600));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  if (create)
    db.exec(`
    CREATE TABLE IF NOT EXISTS audio (digest TEXT PRIMARY KEY, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, digest TEXT NOT NULL REFERENCES audio(digest), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, clip TEXT NOT NULL REFERENCES clips(id), archived INTEGER NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS versions (id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), stamp TEXT NOT NULL, value TEXT NOT NULL);
  `);
  db.exec(`CREATE TABLE IF NOT EXISTS verified_builds (
    case_id TEXT NOT NULL REFERENCES cases(id), version TEXT NOT NULL, at TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (case_id, version)
  )`);
  return db;
}

function transaction(db, callback) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function entry(db, id, history = false) {
  const row = db
    .prepare(
      "SELECT cases.value, clips.value AS clip, cases.archived FROM cases JOIN clips ON clips.id=cases.clip WHERE cases.id=?",
    )
    .get(id);
  if (!row) throw Error("回归案例不存在");
  const versions = db
    .prepare("SELECT value FROM versions WHERE case_id=? ORDER BY rowid")
    .all(id)
    .map((row) => JSON.parse(row.value));
  return {
    ...JSON.parse(row.value),
    clip: JSON.parse(row.clip),
    archived: Boolean(row.archived),
    versions: history ? versions : versions.slice(-1),
  };
}

export function logFeedback(db, clip, bytes, feedback) {
  if (digestOf(bytes) !== clip.digest || !clip.audioId || !feedback.said?.trim() || !feedback.problem?.trim())
    throw Error("反馈需关联原录音 ID、校验音频、填写原话和问题编号");
  if (feedback.wrong !== undefined && typeof feedback.wrong !== "string") throw Error("错词必须是文字");
  const clipId = fingerprint([clip.audioId, clip.digest]).slice(0, 24);
  const id = `case-${fingerprint([clipId, feedback.problem.trim()]).slice(0, 16)}`;
  return transaction(db, () => {
    db.prepare("INSERT OR IGNORE INTO audio VALUES (?,?)").run(clip.digest, bytes);
    db.prepare("INSERT OR IGNORE INTO clips VALUES (?,?,?)").run(clipId, clip.digest, JSON.stringify(clip));
    const current = db.prepare("SELECT value FROM cases WHERE id=?").get(id);
    const collected = current ? JSON.parse(current.value) : { id, problem: feedback.problem.trim(), feedback: [] };
    const note = { said: feedback.said.trim(), wrong: feedback.wrong ?? "", symptom: feedback.symptom ?? "" };
    const evidence = { ...note, ...(clip.original ? { original: clip.original } : {}) };
    if (!collected.feedback.some(({ at, ...saved }) => fingerprint(saved) === fingerprint(evidence))) {
      collected.feedback.push({ ...evidence, at: new Date().toISOString() });
      if (current) db.prepare("UPDATE cases SET value=? WHERE id=?").run(JSON.stringify(collected), id);
      else db.prepare("INSERT INTO cases VALUES (?,?,0,?)").run(id, clipId, JSON.stringify(collected));
    }
    return id;
  });
}

export function caseAudio(db, item) {
  const row = db.prepare("SELECT bytes FROM audio WHERE digest=?").get(item.clip.digest);
  if (!row || digestOf(row.bytes) !== item.clip.digest) throw Error("冻结录音缺失或 SHA-256 不符");
  return row.bytes;
}

function verifyAssertion(assertion, reference) {
  if (!assertion || !["asr", "polisherRaw", "polished", "delivered", "pasted", "capture"].includes(assertion.phase))
    throw Error("断言阶段无效");
  if (!["replay", "controlled-field", "controlled-capture"].includes(assertion.method))
    throw Error("须声明断言的复测方式");
  if (assertion.source !== undefined && !["observed", "simulated", "user", "replay"].includes(assertion.source))
    throw Error("断言要求的证据来源无效");
  if (assertion.phase === "capture") {
    if (assertion.method !== "controlled-capture" || assertion.type !== "tail-preserved")
      throw Error("采集断言需受控重新采集的尾词证据");
    return;
  }
  if (assertion.phase === "pasted" && assertion.method !== "controlled-field")
    throw Error("粘贴断言须由受控输入框验证");
  if (assertion.type === "paste-count") {
    if (assertion.phase !== "pasted" || !Number.isInteger(assertion.count) || assertion.count < 0)
      throw Error("粘贴次数断言无效");
  } else if (assertion.type === "terms-exact") {
    const items = reference?.v2?.occurrences ?? [];
    if (
      !items.length ||
      items.some((item) => item.status !== "confirmed") ||
      (assertion.positions !== undefined &&
        (!Array.isArray(assertion.positions) ||
          !assertion.positions.length ||
          !assertion.positions.every((position) => items.some((item) => item.start === position))))
    )
      throw Error("断言需绑定已确认的术语位置");
  } else if (assertion.type !== "text-equals" || typeof assertion.text !== "string") throw Error("断言格式无效");
}

export function checkAssertion(assertion, reference, observation) {
  if (!observation) return { status: "unverified", reason: "缺少候选运行或阶段证据" };
  const { row, stage } = observation;
  if (row.error) return { status: "executionFailed", reason: "候选运行失败" };
  if (assertion.phase === "capture") {
    const capture = row.evidence?.capture;
    if (capture?.source !== "controlled-capture")
      return { status: "unverified", reason: "需重新驱动采集，原音频重放无法验证录音器" };
    return { status: capture.tailPreserved ? "pass" : "recurred", capture };
  }
  if (assertion.type === "paste-count") {
    const count = row.evidence?.pasteCount;
    if (row.evidence?.verifiedBy !== "test-field" || !Number.isInteger(count))
      return { status: "unverified", reason: "缺少受控输入框次数" };
    return { status: count === assertion.count ? "pass" : "recurred", count };
  }
  if (assertion.phase === "pasted" && row.evidence?.verifiedBy !== "test-field")
    return { status: "unverified", reason: "缺少受控输入框读回" };
  const text =
    row.evidence?.texts?.[assertion.phase] ??
    ((assertion.phase === "asr" && stage === "asr") ||
    (assertion.phase === "delivered" && ["final", "history"].includes(stage))
      ? row
      : null);
  if (!text) return { status: "unverified", reason: "候选覆盖不到此阶段" };
  if (text.error) return { status: "executionFailed", reason: "阶段执行失败", text: text.text };
  if (assertion.source && text.source !== assertion.source)
    return { status: "unverified", reason: "阶段结果来源不符合冻结断言", source: text.source };

  if (assertion.type === "text-equals")
    return { status: text.text === assertion.text ? "pass" : "recurred", text: text.text };
  const checked = strictRow(reference, text).terms.filter(
    (item) => assertion.positions === undefined || assertion.positions.includes(item.start),
  );
  return {
    status: checked.some(
      (item) =>
        item.status === "pending" &&
        (!item.alternatives?.length || item.alternatives.some((alternative) => alternative.status === "exact")),
    )
      ? "unverified"
      : checked.every((item) => item.status === "exact")
        ? "pass"
        : "recurred",
    text: text.text,
    checked,
  };
}

export function observation(run, dataset, sampleId, build, provenance = "replay") {
  if (run.dataset !== dataset) throw Error("运行与反馈的原始评测集不匹配");
  const row = run.rows.find((row) => row.id === sampleId);
  if (!row) throw Error("这一版未记录该样本");
  return {
    id: fingerprint(run),
    build,
    provenance,
    stage: run.stage,
    created: run.created ?? null,
    config: configOf(run),
    row,
  };
}

export function reviewIncident(db, id, answer, observed) {
  const item = entry(db, id, true);
  const base = { ...item, audioVerified: Boolean(caseAudio(db, item)) };
  if (!observed) return { ...base, localization: { status: "insufficient", missing: ["缺少当次前后文本"] } };
  if (answerIssue(answer) || (answer.intended && answerIssue(answer.intended))) throw Error("人工答案无效");
  const dataset = item.clip.dataset;
  const stage = stageReport(
    { rows: [observed.row], stage: observed.stage },
    { dataset, answers: { [observed.row.id]: answer } },
  ).rows[0];
  const causes = Object.entries(stage.protection).flatMap(([step, items]) =>
    items
      .filter((term) => term.status === "changed")
      .map((term) => ({ step, standard: term.standard, before: term.before, after: term.after })),
  );
  const paired = stage.termPaths.filter((term) => term.firstError && term.firstError !== "asr");
  const status =
    observed.provenance === "historical"
      ? "insufficient"
      : causes.length || paired.length
        ? "located"
        : observed.row.candidate?.risk || stage.termPaths.some((term) => term.firstObservedError)
          ? "possible"
          : "insufficient";
  return {
    ...base,
    run: observed,
    stage,
    localization: {
      status,
      scope: observed.provenance === "observed" ? "original" : observed.provenance,
      originalStatus: observed.provenance === "observed" ? status : "insufficient",
      causes,
      termPaths: stage.termPaths,
      missing: ["asr", "polished", "delivered", "pasted"].filter((step) => !stage.observed[step]),
    },
  };
}

export function archiveIncident(db, id, packet) {
  const item = entry(db, id, true);
  caseAudio(db, item);
  const { reference, assertion, failure, fix, configChange, reason, configSnapshot } = packet;
  if (answerIssue(reference) || reference.v2?.coverage === "unclear") throw Error("须冻结有效人工答案");
  verifyAssertion(assertion, reference);
  if (
    ![failure, fix].every((result) => result?.build && result.id && result.row.id === item.clip.sampleId) ||
    failure.id === fix.id
  )
    throw Error("需提供同一录音的独立失败和首次通过运行及构建");
  const configDifferences = activeConfig.filter(
    (key) => fingerprint(failure.config[key] ?? null) !== fingerprint(fix.config[key] ?? null),
  );
  if (configDifferences.some((key) => key !== configChange)) throw Error("故障版与修复版配置有未声明的差异");
  const actualFailure = checkAssertion(assertion, reference, failure);
  const actualFix = checkAssertion(assertion, reference, fix);
  if (actualFailure.status !== "recurred" || actualFix.status !== "pass")
    throw Error(`尚未冻结可复现失败与修复通过（${actualFailure.status} / ${actualFix.status}）`);
  const value = {
    rule: "incident-v1",
    reference,
    referenceHash: fingerprint(reference),
    assertion,
    failure,
    fix,
    configChange,
    configSnapshot,
    expectedConfig: fix.config,
    actualFailure,
    actualFix,
    reason: reason ?? null,
  };
  const version = fingerprint(value);
  const versionId = fingerprint([id, version]);
  return transaction(db, () => {
    if (db.prepare("SELECT 1 FROM versions WHERE id=? AND case_id=?").get(versionId, id)) {
      db.prepare("UPDATE cases SET archived=1 WHERE id=?").run(id);
      return version;
    }
    if (db.prepare("SELECT 1 FROM versions WHERE case_id=?").get(id) && !reason?.trim())
      throw Error("新答案或断言版本须说明原因");
    // Same source clip can have several independent cases.
    db.prepare("INSERT INTO versions VALUES (?,?,?,?)").run(
      versionId,
      id,
      new Date().toISOString(),
      JSON.stringify({ ...value, version }),
    );
    db.prepare("UPDATE cases SET archived=1 WHERE id=?").run(id);
    return version;
  });
}

export function listIncidents(db, archived = false) {
  return db
    .prepare(archived ? "SELECT id FROM cases WHERE archived=1 ORDER BY id" : "SELECT id FROM cases ORDER BY id")
    .all()
    .map(({ id }) => entry(db, id));
}

export function deleteIncident(db, id) {
  return transaction(db, () => {
    const item = entry(db, id);
    const { clip } = db.prepare("SELECT clip FROM cases WHERE id=?").get(id);
    db.exec("PRAGMA secure_delete=ON");
    db.prepare("DELETE FROM verified_builds WHERE case_id=?").run(id);
    db.prepare("DELETE FROM versions WHERE case_id=?").run(id);
    db.prepare("DELETE FROM cases WHERE id=?").run(id);
    db.prepare("DELETE FROM clips WHERE id=? AND NOT EXISTS (SELECT 1 FROM cases WHERE clip=?)").run(clip, clip);
    db.prepare("DELETE FROM audio WHERE digest=? AND NOT EXISTS (SELECT 1 FROM clips WHERE digest=?)").run(
      item.clip.digest,
      item.clip.digest,
    );
  });
}

export function retireIncident(db, id, reason) {
  if (!reason?.trim()) throw Error("移出固定集须说明原因");
  return transaction(db, () => {
    const current = entry(db, id);
    if (!current.archived) return;
    const { clip, archived, versions, ...value } = current;
    value.retired = [...(value.retired ?? []), { at: new Date().toISOString(), reason }];
    db.prepare("UPDATE cases SET archived=0, value=? WHERE id=?").run(JSON.stringify(value), id);
  });
}

export async function regressIncidents({ db, build, openRunner, received, synthetic = false }) {
  const incidents = listIncidents(db, true);
  const byAudio = new Map();
  let runner;
  const rows = [];
  try {
    for (const item of incidents) {
      const version = item.versions[0];
      const data = {
        id: item.id,
        sampleId: item.clip.sampleId,
        audioHash: item.clip.digest,
        version: version.version,
        phase: version.assertion.phase,
        failedBuild: version.failure.build,
        firstPassingBuild: version.fix.build,
        former: version.actualFailure,
      };
      let observation;
      let outcome;
      try {
        const bytes = caseAudio(db, item);
        const supplied = received?.cases?.[item.id];
        if (supplied) {
          if (
            supplied.build !== build.id ||
            supplied.row.id !== item.clip.sampleId ||
            supplied.audioHash !== item.clip.digest ||
            !isDeepStrictEqual(supplied.config, version.expectedConfig)
          )
            throw Error("受控复现的音频或配置不匹配");
          observation = supplied;
        } else if (version.assertion.phase === "asr" && openRunner) {
          runner ??= await openRunner();
          const key = fingerprint([item.clip.digest, version.expectedConfig, version.configSnapshot]);
          if (!byAudio.has(key)) byAudio.set(key, await runner.replay(bytes, version, item.clip.sampleId));
          observation = byAudio.get(key);
        }
        outcome = checkAssertion(version.assertion, version.reference, observation);
      } catch (error) {
        outcome = { status: "executionFailed", reason: error.message };
      }
      if (outcome.status === "pass" && !synthetic) {
        db.prepare("INSERT OR IGNORE INTO verified_builds VALUES (?,?,?,?)").run(
          item.id,
          version.version,
          new Date().toISOString(),
          JSON.stringify({ build: build.id, version: build.version, observation, outcome }),
        );
      }
      const first = db
        .prepare("SELECT at,value FROM verified_builds WHERE case_id=? AND version=?")
        .get(item.id, version.version);
      rows.push({
        ...data,
        outcome,
        candidate: observation ?? null,
        ...(first ? { firstVerifiedBuild: { at: first.at, ...JSON.parse(first.value) } } : {}),
      });
    }
  } finally {
    runner?.dispose();
  }
  const counts = Object.fromEntries(
    ["pass", "recurred", "executionFailed", "unverified"].map((status) => [
      status,
      rows.filter((row) => row.outcome.status === status).length,
    ]),
  );
  const exitCode = !rows.length || counts.executionFailed || counts.unverified ? 1 : counts.recurred ? 2 : 0;
  return { rule: "incident-v1", build, synthetic, total: rows.length, counts, exitCode, rows };
}
