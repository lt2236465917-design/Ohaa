// A fresh Node process per model pair and cold start. Neither ASR nor editor
// allocations survive into the next pair. This does not flush macOS file caches.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildReplay, openEditor, openRecognizer } from "./pipeline.mjs";
import { startMonitor } from "./resources.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const time = (start) => Math.round((performance.now() - start) * 10) / 10;
const runtime = (model) =>
  model && {
    backend: model.backend,
    version: model.version,
    mlxVersion: model.mlxVersion,
    warmupMs: model.warmupMs,
    loadPeakBytes: model.loadPeakBytes,
  };
export const caseOrder = (cases, seed, round) =>
  cases
    .map((c) => [hash(JSON.stringify([seed, round, c.digest])), c])
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([, c]) => c);

export async function runCycle(
  job,
  { recognizer = openRecognizer, localEditor = openEditor, replay = buildReplay, monitor = startMonitor } = {},
) {
  const { dir, cases, spec, rounds, seed, cycle, idleMs, apiKey, callLimit } = job;
  const meter = await monitor();
  const tracked = new Map();
  const register = (role) => (pid) => {
    tracked.set(role, { pid, role });
    meter.setPids([...tracked.values()]);
    return () => {
      if (tracked.get(role)?.pid !== pid) return;
      tracked.delete(role);
      meter.setPids([...tracked.values()]);
    };
  };
  let engine, editor, field, runner;
  try {
    if (spec.testField) field = await (await import("../test-field.mjs")).openTestField();
    await meter.mark("idle");
    const start = performance.now();
    engine = await recognizer(spec.asr, register("asr"));
    const asrLoadMs = time(start);
    await meter.mark("asrLoaded");
    meter.checkMemory?.();
    let editorLoadMs = 0;
    if (spec.editor) {
      const editorStart = performance.now();
      editor = await localEditor(spec.editor, register("editor"));
      editorLoadMs = time(editorStart);
    }
    const prepare = performance.now();
    runner = await replay({ spec, engine, editor, field, apiKey, callLimit });
    const prepareMs = time(prepare);
    const run = async (c) => {
      meter.checkMemory?.();
      const bytes = readFileSync(join(dir, "audio", `${c.id}.webm`));
      if (hash(bytes) !== c.digest) throw Error("录音原件摘要变更");
      const result = await runner.attempt(c, bytes);
      meter.checkMemory?.();
      if ([401, 402, 403, 404].includes(result.cloudStatus))
        throw Error(`DeepSeek 返回 HTTP ${result.cloudStatus}，已停止本轮，请检查凭据、余额与服务型号`);
      if (engine.alive === false || editor?.alive === false) throw Error("MLX 工作进程超时或提前退出，本轮未计分");
      return result;
    };
    const ordered = caseOrder(cases, seed, `cold-${cycle}`);
    const probe = ordered.find((c) => c.duration >= 3 && c.duration < 15) ?? ordered[0];
    const cold = await run(probe);
    cold.totalMs = asrLoadMs + editorLoadMs + prepareMs + cold.ms;
    await meter.mark("cold");
    // The built-in GGUF editor spawns lazily. Mark co-residency only after a real call.
    let editorActive = Boolean(spec.editor && (spec.editor.format === "mlx" || cold.editorId === spec.editor.id));
    if (editorActive) await meter.mark("bothLoaded");
    const warm = [];
    for (let r = 0; r < rounds; r++) {
      for (const c of caseOrder(cases, seed, r)) {
        const result = await run(c);
        warm.push({ ...result, round: r + 1 });
        if (spec.editor && !editorActive && result.editorId === spec.editor.id) {
          editorActive = true;
          await meter.mark("bothLoaded");
        }
      }
    }
    if (rounds) await meter.mark("warm");
    let afterIdle = null;
    if (idleMs) {
      await delay(idleMs);
      await meter.mark("idleEnd");
      afterIdle = await run(probe);
      await meter.mark("afterIdle");
    }
    tracked.clear();
    const resources = await meter.stop();
    return {
      cycle,
      asrLoadMs,
      editorLoadMs,
      prepareMs,
      asr: runtime(engine),
      editor: runtime(editor),
      cold,
      warm,
      afterIdle,
      resources,
    };
  } finally {
    tracked.clear();
    await meter.stop();
    runner?.close();
    await Promise.allSettled([engine?.dispose(), editor?.dispose(), field?.close()]);
  }
}

if (process.send) {
  process.once("disconnect", () => process.exit(1));
  process.once("message", async (job) => {
    try {
      const result = await runCycle(job);
      process.send({ result }, () => process.exit(0));
    } catch (error) {
      // Never send Python tracebacks, credentials or raw provider messages to the parent.
      const message = /^(MLX |无法启动 MLX|录音原件|GGUF |未授权混合评测|DeepSeek 返回 HTTP|资源保护：)/.test(
        error.message,
      )
        ? error.message.slice(0, 190)
        : "无法初始化评测，请检查本机运行库、权重或测试输入框";
      process.send({ failure: message }, () => process.exit(1));
    }
  });
}
