import { lstatSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { digestSpeech, priorAudio } from "./holdout.mjs";

const timestamp = (value) =>
  typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/u.test(value) && Number.isFinite(Date.parse(value));
const reasonsOf = (row, known, threshold) => [
  ...(row.status === "failed" ? ["failed"] : row.text.trim() === "" ? ["blank"] : []),
  ...(known?.retried === true ? ["retry"] : []),
  ...(known?.wrongWord === true ? ["wrong-word"] : []),
  ...(known?.confirmedCorrection === true ? ["confirmed-correction"] : []),
  ...(known?.stopToDeliveryMs >= threshold ? ["slow"] : []),
];

export function validateSamplingOptions(opts) {
  const { from, to, seed, limit = "10", "slow-ms": slow = "2000" } = opts;
  if (!timestamp(from) || !timestamp(to) || Date.parse(from) >= Date.parse(to) || !seed?.trim())
    throw Error("抽样需要带时区的 --from、--to 和非空 --seed");
  if (!/^\d+$/u.test(limit) || Number(limit) < 1 || Number(limit) > 100 || !/^\d+$/u.test(slow) || Number(slow) < 1)
    throw Error("抽样限额须为 1–100，延迟阈值须为正整数毫秒");
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    seed,
    limit: Number(limit),
    slowMs: Number(slow),
  };
}

function eventIndex(events) {
  if (!Array.isArray(events)) throw Error("问题事件需要 JSON 数组");
  const result = new Map();
  for (const event of events) {
    if (
      !event ||
      typeof event.id !== "string" ||
      result.has(event.id) ||
      ["retried", "wrongWord", "confirmedCorrection"].some(
        (key) => event[key] !== undefined && typeof event[key] !== "boolean",
      ) ||
      (event.stopToDeliveryMs !== undefined && (!Number.isFinite(event.stopToDeliveryMs) || event.stopToDeliveryMs < 0))
    )
      throw Error("问题事件格式无效或 ID 重复");
    result.set(event.id, event);
  }
  return result;
}

export async function sampleHistory({
  opts,
  rows,
  sources,
  audio,
  read,
  key,
  hash,
  events = [],
  decodeDigest = digestSpeech,
  loadAudio = loadWebm,
}) {
  const config = validateSamplingOptions(opts);
  const known = eventIndex(events);
  const { prior, fileDigests, pcmDigests, undecodable } = await priorAudio({ sources, read, key, hash });
  const window = rows
    .filter(
      (row) =>
        Date.parse(row.created_at) >= Date.parse(config.from) && Date.parse(row.created_at) < Date.parse(config.to),
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id, "en"));
  const coverage = {
    total: window.length,
    unavailable: 0,
    invalidAudio: 0,
    excluded: 0,
    available: 0,
    eventUnknown: 0,
  };
  const available = [];
  const snapshot = [];
  for (const row of window) {
    const event = known.get(row.id);
    const evidence = {
      id: row.id,
      at: row.created_at,
      status: row.status,
      textHash: key(row.text),
      events: {
        retried: event?.retried ?? null,
        wrongWord: event?.wrongWord ?? null,
        confirmedCorrection: event?.confirmedCorrection ?? null,
        stopToDeliveryMs: event?.stopToDeliveryMs ?? null,
      },
    };
    snapshot.push(evidence);
    if (Object.values(evidence.events).every((item) => item === null)) coverage.eventUnknown++;
    let bytes;
    try {
      bytes = loadAudio(row, audio);
    } catch {
      coverage.unavailable++;
      evidence.audio = "unavailable";
      continue;
    }
    const digest = hash(bytes);
    evidence.digest = digest;
    if (fileDigests.has(digest)) {
      coverage.excluded++;
      evidence.audio = "excluded";
      continue;
    }
    let pcm;
    try {
      pcm = await decodeDigest(bytes, hash);
    } catch {
      coverage.unavailable++;
      coverage.invalidAudio++;
      evidence.audio = "invalid";
      continue;
    }
    fileDigests.add(digest);
    evidence.pcmDigest = pcm;
    if (pcmDigests.has(pcm)) {
      coverage.excluded++;
      evidence.audio = "excluded";
      continue;
    }
    pcmDigests.add(pcm);
    coverage.available++;
    available.push({
      group: "补充",
      row,
      digest,
      pcmDigest: pcm,
      bytes,
      reasons: reasonsOf(row, event, config.slowMs),
      events: evidence.events,
      sources: [],
    });
  }
  const rank = (group, item) => key([config.seed, group, item.row.id, item.pcmDigest]);
  const pick = (group, pool) =>
    pool
      .map((item) => [rank(group, item), item])
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .slice(0, config.limit)
      .map(([, item]) => {
        item.sources.push(group);
        return item;
      });
  const random = pick("random", available);
  const problems = available.filter((item) => item.reasons.length);
  const issue = pick("issue", problems);
  return {
    chosen: [...new Set([...random, ...issue])],
    sampling: {
      rule: "history-sampling-v1",
      ...config,
      ...coverage,
      issuePool: problems.length,
      random: random.length,
      issue: issue.length,
      overlap: random.filter((item) => issue.includes(item)).length,
      snapshotHash: key(snapshot),
      excludedDatasets: prior.map(({ data }) => data.dataset),
      priorUndecodable: undecodable,
    },
    priorVocabulary: prior[0]?.data.vocabulary,
  };
}

function loadWebm(row, audio) {
  if (!row.file || basename(row.file) !== row.file || !row.file.endsWith(".webm")) throw Error("录音不可用");
  const file = audio(row);
  if (!lstatSync(file).isFile()) throw Error("录音不可用");
  return readFileSync(file);
}
