import { replayRow } from "./pipeline.mjs";
import { qualityMetrics, validateReferences } from "./quality.mjs";
import { rankBenchmarks } from "./ranking.mjs";

function distribution(input) {
  const values = input.filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (q) => values[Math.ceil(values.length * q) - 1] ?? null;
  return { count: values.length, p50: percentile(0.5), p95: percentile(0.95) };
}
const maximum = (values) => {
  const known = values.filter(Number.isFinite);
  return known.length ? Math.max(...known) : null;
};
const counters = (values) =>
  Object.fromEntries([...new Set(values)].map((k) => [k, values.filter((v) => v === k).length]));
// Paste verification only proves the field received the returned string.
// Keep model-added prompt markup visible, even without intended references.
function addedPromptMarker(row) {
  if (!row.hasFinal || row.error) return false;
  const tags = /<\/?(?:原文|think)>|<\|(?:im_start|im_end|endoftext)\|>/giu;
  const before = new Set((row.editorInput ?? row.asr ?? "").toLowerCase().match(tags) ?? []);
  return ((row.text ?? "").toLowerCase().match(tags) ?? []).some((tag) => !before.has(tag));
}
const allPeak = (values) => (values.every(Number.isFinite) ? maximum(values) : null);

function resourceTotals(cycles, attempts) {
  const samples = cycles.map((c) => c.resources);
  const peak = (field) => allPeak(samples.map((r) => r[field]));
  const at = (label) => allPeak(samples.map((r) => r.marks.find((m) => m.label === label)?.rssBytes));
  const pressure = ["critical", "warning", "normal"];
  const peakPressure = samples.every((r) => pressure.includes(r.peakPressure))
    ? pressure.find((p) => samples.some((r) => r.peakPressure === p))
    : null;
  const asrMLX = [
    ...cycles.map((c) => c.asr.loadPeakBytes),
    ...attempts.flatMap((a) => a.asrCalls.map((call) => call.peakBytes)),
  ];
  const editorMLX = [...cycles.map((c) => c.editor?.loadPeakBytes), ...attempts.map((a) => a.editorMetrics?.peakBytes)];
  // Both workers are resident after a sequential editor call. Keep the last
  // ASR active allocation and the editor's live allocation, never add two peaks.
  const pairedActive = attempts.map((a) => {
    const asr = a.asrCalls.at(-1)?.activeBytes;
    const editor = a.editorMetrics?.activeBytes;
    return !a.retryDrainMs && Number.isFinite(asr) && Number.isFinite(editor) ? asr + editor : null;
  });
  return {
    peakRssBytes: peak("peakRssBytes"),
    peakCpuPercent: peak("peakCpuPercent"),
    swapDeltaBytes: peak("swapDeltaBytes"),
    peakSwapDeltaBytes: peak("peakSwapDeltaBytes"),
    peakPressure,
    incompleteSamples: samples.reduce((n, r) => n + r.incompleteSamples, 0),
    idleBytes: at("idle"),
    asrLoadedBytes: at("asrLoaded"),
    bothLoadedBytes: at("bothLoaded"),
    warmBytes: at("warm"),
    asrMlxPeakBytes: maximum(asrMLX),
    editorMlxPeakBytes: maximum(editorMLX),
    pairedMlxActiveBytes: maximum(pairedActive),
    // MLX allocation peaks are per worker. They overlap process RSS; never add them to RSS.
    mlxPeakBytes: maximum([...asrMLX, ...editorMLX]),
  };
}

function timing(cycles, warm) {
  const ok = warm.filter((row) => !row.error);
  const sample = (fn) => distribution(ok.map(fn));
  const startup = cycles.filter((c) => !c.cold.error);
  return {
    ...sample((r) => r.ms),
    asr: sample((r) => r.asrMs),
    decode: sample((r) => r.decodeMs),
    edit: sample((r) => r.editMs),
    server: sample((r) => r.serverMs),
    paste: sample((r) => (r.pasteCount ? r.ms - r.serverMs : null)),
    ttft: sample((r) => r.editorMetrics?.ttftMs),
    firstText: sample((r) => r.editorMetrics?.firstTextMs),
    tokensPerSecond: sample((r) => {
      const m = r.editorMetrics;
      return m?.generationMs > 0 ? (1000 * m.tokens) / m.generationMs : null;
    }),
    rtf: sample((r) => r.rtf),
    fullRtf: sample((r) => (r.seconds > 0 ? r.ms / (r.seconds * 1000) : null)),
    cold: distribution(startup.map((c) => c.cold.totalMs)),
    coldFirst: distribution(startup.map((c) => c.cold.ms)),
    asrLoad: distribution(cycles.map((c) => c.asrLoadMs)),
    editorLoad: distribution(cycles.filter((c) => c.editor).map((c) => c.editorLoadMs)),
    afterIdle: distribution(cycles.map((c) => (c.afterIdle?.error ? null : c.afterIdle?.ms))),
    duration: Object.fromEntries(
      [
        ["short", (s) => s <= 3],
        ["medium", (s) => s > 3 && s < 15],
        ["long", (s) => s >= 15],
      ].map(([group, includes]) => [group, sample((r) => (includes(r.seconds) ? r.ms : null))]),
    ),
  };
}

// Each recording has one vote. Any failed attempt remains visible, otherwise
// retain the complete output at the median latency, independent of its score.
export function represent(data, cycles, rounds) {
  const byId = new Map(data.cases.map((c) => [c.id, []]));
  for (const cycle of cycles)
    for (const row of cycle.warm) {
      const group = byId.get(row.id);
      if (
        !group ||
        !Number.isInteger(row.round) ||
        row.round < 1 ||
        row.round > rounds ||
        group.some((x) => x.round === row.round) ||
        typeof row.error !== "boolean" ||
        !Number.isFinite(row.ms) ||
        row.ms < 0
      )
        throw Error("重放明细含有不属于本次实验的样本、轮次或时间");
      group.push(row);
    }
  return [...byId.values()].map((group) => {
    if (group.length !== rounds) throw Error("热跑样本或轮次不全");
    const row = group.find((r) => r.error) ?? group.toSorted((a, b) => a.ms - b.ms)[Math.floor((rounds - 1) / 2)];
    const unstable = new Set(group.map((r) => JSON.stringify([r.raw, r.asr, r.text, r.error, r.route]))).size > 1;
    return { ...row, unstable };
  });
}

export function comparisonRun(data, manifest, entry, cycles) {
  const rows = represent(data, cycles, manifest.settings.rounds);
  const { id, mode, asr, editor, vocab } = entry;
  return {
    dataset: data.dataset,
    model: asr,
    stage: mode === "asr" ? "asr" : "final",
    route: { mode, editor, vocab },
    experiment: manifest.name,
    arm: id,
    rows: rows.map((r) => replayRow(r, mode)),
  };
}

export function summarize(data, labels, manifest, entry, cycles) {
  const { settings } = manifest;
  if (
    cycles.length !== settings.coldRounds ||
    cycles.some((c, i) => c.cycle !== i || !c.cold || Boolean(c.afterIdle) !== Boolean(settings.idleMs && i === 0))
  )
    throw Error("冷启动或空闲恢复记录不完整");
  const warm = cycles.flatMap((c) => c.warm);
  const all = cycles.flatMap((c) => [c.cold, ...c.warm, ...(c.afterIdle ? [c.afterIdle] : [])]);
  const rows = represent(data, cycles, settings.rounds);
  const quality = qualityMetrics({ data, labels, rows, hasFinal: entry.mode !== "asr" });
  const result = {
    ...entry,
    count: data.cases.length,
    attempts: warm.length,
    failures: warm.filter((r) => r.error).length,
    unstable: rows.filter((r) => r.unstable).length,
    promptMarkers: {
      warmIds: [...new Set(warm.filter(addedPromptMarker).map((row) => row.id))],
      warmAttempts: warm.filter(addedPromptMarker).length,
      allAttempts: all.filter(addedPromptMarker).length,
    },
    coldFailures: cycles.filter((c) => c.cold.error).length,
    idleFailures: cycles.filter((c) => c.afterIdle?.error).length,
    quality,
    latency: timing(cycles, warm),
    resources: resourceTotals(cycles, all),
    routes: counters(warm.map((a) => a.route)),
    errors: counters(all.filter((a) => a.error).map((a) => a.failedAt)),
    runtime: { asr: cycles[0].asr, editor: cycles[0].editor },
    coldRoutes: cycles.map((c) => c.cold.route),
    asrTermCounts: counters(warm.map((a) => a.asrCalls[0]?.terms ?? "unknown")),
    extraListens: warm.filter((r) => r.asrCalls.length > 1).length,
    retryDrain: distribution(warm.map((r) => r.retryDrainMs)),
    retries: counters(warm.filter((r) => r.retry).map((r) => r.retry.status)),
    cloud: {
      attempted: all.filter((a) => a.cloudAttempted).length,
      completed: all.filter((a) => a.cloudUsage).length,
      knownCostUsd: all
        .filter((a) => Number.isFinite(a.cloudUsage?.costUsd))
        .reduce((sum, a) => sum + a.cloudUsage.costUsd, 0),
      unpriced: all.filter((a) => a.cloudAttempted && !Number.isFinite(a.cloudUsage?.costUsd)).length,
    },
    evidenceGaps: [],
  };
  const gaps = result.evidenceGaps;
  if (result.promptMarkers.allAttempts) gaps.push("成品新增提示词标签，需复核原文与交付内容");
  if (settings.role !== "validation") gaps.push("当前样本仅供开发或专项排查");
  else if (!manifest.previous?.length) gaps.push("尚未通过 --holdout-from 排除开发集录音");
  if (!settings.testField && entry.mode !== "asr") gaps.push("未验证测试输入框的粘贴交付");
  if (result.idleFailures) gaps.push("空闲恢复失败");
  if (entry.mode !== "asr" && !result.routes[entry.mode]) gaps.push("没有实际经过指定整理器的热跑结果");
  if (all.some((r) => r.handoff || r.handoffFailed)) gaps.push("发生接管或降级，该组合不能代表单独的云端整理质量");
  if (entry.mode === "offline" && cycles.some((c) => !c.cold.editorId)) gaps.push("冷启动样本未经过文字模型");
  if (entry.mode === "offline" && !result.resources.bothLoadedBytes) gaps.push("双模型并驻占用未测得");
  return result;
}

export function buildSummary(data, labels, manifest, entries, key) {
  const { name, hardware, settings, models } = manifest;
  const rankings = Object.keys(settings.vocabulary).map((vocab) => ({
    vocab,
    ...rankBenchmarks(
      entries.filter((e) => e.vocab === vocab),
      hardware,
      settings.policy,
    ),
  }));
  return {
    name,
    dataset: data.dataset,
    hardware,
    models,
    coverage: validateReferences(data, labels),
    labelsHash: key(labels),
    ...settings,
    entries,
    rankings,
    codeHash: manifest.codeHash,
    measurement:
      "单位为 ms 和字节。冷启动为新进程加载两模型与首句合计，系统缓存未清空。热跑 P50/P95 统计全部成功尝试，质量按每条录音选一次，失败优先。RTF 为 ASR 用时除以音频时长。吞吐量包含预填充。RSS 为同时采集的进程合计值，共享页可能重复计算。Swap 为整机变化。",
  };
}
