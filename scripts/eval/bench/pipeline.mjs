import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { createDelivery } from "../../../src/app/delivery.mjs";
import { createMiniCPM } from "../../../src/app/minicpm.mjs";
import { findEngine, loadTranscriber } from "../../../src/server/asr/engines/index.mjs";
import { joinTexts, planWindows } from "../../../src/server/asr/segment.mjs";
import { SPEECH_SAMPLE_RATE } from "../../../src/server/audio/pcm.mjs";
import { toSpeech } from "../../../src/server/audio/transcode.mjs";
import { createChatClient } from "../../../src/server/chat/client.mjs";
import { useMiniCPM } from "../../../src/server/minicpm.mjs";
import { createLocalRefiner } from "../../../src/server/refine/local.mjs";
import { createPolisher, withLocalHandoff } from "../../../src/server/refine/polisher.mjs";
import { dictate } from "../../../src/server/tasks/dictate/index.mjs";
import { fitTerms } from "../../../src/vocabulary/support.mjs";
import { helper } from "./models.mjs";

const quiet = { info() {}, warn() {}, error() {} };
const ms = (start) => Math.round((performance.now() - start) * 10) / 10;
const phase = (text) => ({ text, error: false, source: "replay" });

export async function openRecognizer(spec, onSpawn) {
  if (spec.format === "gguf") {
    const engine = await loadTranscriber({ model: spec.model, dir: spec.dir });
    return { ...engine, version: await (await findEngine(spec.runtime).load()).version() };
  }
  const { openMLX } = await import("./mlx.mjs");
  const worker = await openMLX({ ...spec, modelId: spec.repo, onSpawn });
  return {
    backend: worker.backend,
    version: worker.version,
    mlxVersion: worker.mlxVersion,
    loadPeakBytes: worker.peakBytes,
    get alive() {
      return worker.alive;
    },
    dispose: () => worker.dispose(),
    async transcribe(samples, { signal, vocabulary }) {
      const chunks = [];
      const metrics = {};
      for (const [i, j] of planWindows(samples, SPEECH_SAMPLE_RATE, spec.maxSeconds)) {
        signal?.throwIfAborted();
        const result = await worker.transcribe(samples.subarray(i, j), { vocabulary, signal });
        chunks.push(result.text);
        if (Number.isFinite(result.peakBytes)) metrics.peakBytes = Math.max(metrics.peakBytes ?? 0, result.peakBytes);
        metrics.activeBytes = result.activeBytes;
      }
      return { text: joinTexts(chunks), ...metrics, windows: chunks.length };
    },
  };
}

export async function openEditor(spec, onSpawn) {
  if (spec.format === "gguf") {
    // The native helper exits asynchronously after close(). Wait for its actual
    // exit before allowing the next combination to allocate unified memory.
    const children = new Set();
    function onWorker(pid) {
      const release = onSpawn?.(pid);
      const { promise, resolve } = Promise.withResolvers();
      children.add(promise);
      return () => {
        children.delete(promise);
        resolve();
        if (typeof release === "function") release();
      };
    }
    const engine = createMiniCPM({ dir: dirname(spec.dir), binary: helper, log: quiet, onWorker });
    if (!engine.manages(spec.id)) {
      engine.close();
      throw Error("GGUF 仅允许使用已安装的本机整理器");
    }
    return {
      backend: "minicpm-helper",
      complete: (body, signal) => engine.complete(body, signal),
      async dispose() {
        engine.close();
        await Promise.all(children);
      },
    };
  }
  const { openMLX } = await import("./mlx.mjs");
  const editor = await openMLX({ ...spec, modelId: spec.repo, onSpawn });
  return {
    backend: editor.backend,
    version: editor.version,
    mlxVersion: editor.mlxVersion,
    loadPeakBytes: editor.peakBytes,
    get alive() {
      return editor.alive;
    },
    dispose: () => editor.dispose(),
    async complete(body, signal, maxTokens) {
      const { text, ...metrics } = await editor.generate({ messages: body.messages, signal, maxTokens });
      return {
        choices: [{ finish_reason: metrics.truncated ? "length" : "stop", message: { content: text } }],
        usage: { completion_tokens: metrics.tokens },
        metrics,
      };
    },
  };
}

// One isolated process owns one route. Even when the app has a custom endpoint,
// local completions use only the child that was loaded for this particular run.
export async function buildReplay({
  spec,
  engine,
  editor,
  field,
  apiKey,
  callLimit = 0,
  decode = toSpeech,
  cloudFetch = globalThis.fetch,
}) {
  const { asr, mode, vocabulary, maxTokens, recipe, timeoutMs } = spec;
  const task = dictate.bind({ dictation_digits: spec.digits });
  let trace;
  let attemptSignal;
  let inflight;
  let calls = 0;
  async function finishRetry() {
    if (!inflight) return;
    const wait = performance.now();
    // The product may already have chosen the first transcript. Discard a late
    // retry, but release its inference slot before starting the next stage.
    await Promise.allSettled([inflight]);
    trace.retryDrainMs = ms(wait);
  }
  const log = {
    ...quiet,
    info(event, fields) {
      if (event === "local_candidate_review") trace.retry = fields;
      if (event === "polish_handoff") trace.handoff = fields.reason;
      if (event === "local_refined" && fields.polish_skipped) trace.skipped = true;
    },
    warn(event) {
      if (event === "polish_handoff_failed") trace.handoffFailed = true;
    },
  };
  const transcriber = {
    vocabularySupport: asr.vocabulary,
    async transcribe(samples, options) {
      const current = trace;
      const terms = fitTerms(options.vocabulary, asr.vocabulary);
      const start = performance.now();
      // The app races an optional second listen against a short deadline. Let MLX
      // finish that work in isolation without killing the warm model on a soft timeout.
      const retry = current.asrCalls.length > 0;
      const signal = retry && asr.format === "mlx" ? attemptSignal : options.signal;
      const call = { terms: terms.length };
      current.asrCalls.push(call);
      try {
        const pending = engine.transcribe(samples, { ...options, signal, vocabulary: terms });
        inflight = pending;
        const result = await pending;
        if (typeof result.text !== "string") throw Error("转写返回值无效");
        current.raw ??= result.text;
        call.windows = result.windows;
        call.peakBytes = result.peakBytes;
        call.activeBytes = result.activeBytes;
        return { text: result.text };
      } finally {
        call.ms = ms(start);
        inflight = null;
      }
    },
  };
  const localId = spec.editor?.modelId ?? spec.editor?.id;
  const managed = {
    manages: (id) => Boolean(editor && id === localId),
    complete: async (body, signal) => {
      if (!editor || body.model !== localId) throw Error("整理器不匹配");
      const current = trace;
      const result = await editor.complete(body, signal, maxTokens);
      current.editorMetrics = result.metrics;
      current.polisherRaw = result.choices[0].message.content;
      current.editorId = spec.editor.id;
      return result;
    },
  };
  let polisher = null;
  if (mode !== "asr") {
    const offline = mode === "offline";
    if (!offline && (!apiKey || !Number.isSafeInteger(callLimit) || callLimit <= 0)) throw Error("未授权混合评测");
    const choice = offline ? { vendor: "minicpm", model: localId } : { vendor: "deepseek", model: spec.deepseek };
    const fetch = offline
      ? async (_url, init) => Response.json(await managed.complete(JSON.parse(init.body), init.signal))
      : async (url, init) => {
          if (new URL(url).origin !== "https://api.deepseek.com" || init.method !== "POST" || calls >= callLimit)
            throw Error("云端请求不在授权范围内");
          calls++;
          const current = trace;
          current.cloudAttempted = true;
          const response = await cloudFetch(url, { ...init, redirect: "error" });
          if (!init.signal?.aborted) current.cloudStatus = response.status;
          return response;
        };
    const { endpoint, client, classify } = await createChatClient({
      choice,
      apiKey: offline ? undefined : apiKey,
      fetch,
    });
    const primary = createPolisher({
      endpoint,
      model: choice.model,
      classify,
      apiKey: offline ? undefined : apiKey,
      log,
      timeoutMs,
      client: {
        async complete(request) {
          const current = trace;
          const reply = await client.complete(request);
          if (!current.handoff && !request.signal.aborted) {
            current.editorId = offline ? spec.editor.id : spec.deepseek;
            current.polisherRaw ??= reply.text;
            current.tokens = reply.usage?.outputTokens;
            if (!offline) current.cloudUsage = reply.usage;
          }
          return reply;
        },
      },
    });
    const delegate = !offline && editor ? withLocalHandoff(primary, { log }) : primary;
    polisher = {
      async polish(input, options) {
        await finishRetry();
        options.signal?.throwIfAborted();
        if (engine.alive === false) throw Error("MLX 复听进程已退出");
        trace.editorInput = input;
        const start = performance.now();
        try {
          const result = await delegate.polish(input, options);
          trace.polished = result.text;
          return result;
        } finally {
          trace.editMs = ms(start);
        }
      },
    };
  }
  const delivery =
    field &&
    createDelivery({
      history: { add() {} },
      saveRecordings: () => false,
      paste: field.paste,
      writeClipboard() {},
      log,
    });
  const refine = createLocalRefiner({
    transcriber,
    polisher,
    log,
    model: asr.id,
    retry: recipe === "product" ? "guarded" : false,
    guardEcho: recipe === "product",
    async decode(bytes, type) {
      const start = performance.now();
      const samples = await decode(bytes, type);
      trace.decodeMs = ms(start);
      trace.seconds = samples.length / SPEECH_SAMPLE_RATE;
      return samples;
    },
  });
  if (mode === "hybrid" && editor) useMiniCPM(managed);
  return {
    close() {
      if (mode === "hybrid" && editor) useMiniCPM(null);
    },
    async attempt(sample, bytes) {
      trace = { id: sample.id, asrCalls: [], hasFinal: mode !== "asr", asrError: true, error: false };
      const audioId = randomUUID();
      const current = trace;
      const bound = {
        ...task,
        transcribe: {
          ...task.transcribe,
          finish(raw) {
            const result = task.transcribe.finish(raw);
            current.asr ??= result.text;
            current.asrError = false;
            return result;
          },
        },
      };
      let stage = "field";
      await field?.clear();
      const start = performance.now();
      const signal = AbortSignal.timeout(timeoutMs);
      attemptSignal = signal;
      try {
        stage = "asr";
        const result = await refine.refine(bytes, {
          task: bound,
          signal,
          deadline: start + timeoutMs,
          mimeType: "audio/webm",
          vocabulary,
          audioId,
          onTranscript(text) {
            current.asr = text;
            current.asrError = false;
          },
        });
        current.serverMs = ms(start);
        current.asrError = false;
        current.asr ??= "";
        current.reason = result.reason;
        current.text = result.text;
        signal.throwIfAborted();
        if (field) {
          stage = "delivery";
          const receipt = await delivery.completed({
            audioId,
            audio: bytes,
            durationSeconds: sample.duration,
            text: result.text,
            reason: result.reason,
          });
          current.ms = ms(start);
          current.pasteCount = await field.pasteCount();
          current.pasted = await field.read();
          if (
            current.pasteCount !== Number(Boolean(result.text)) ||
            current.pasted !== result.text ||
            (result.text && receipt.notice)
          )
            throw Error("交付不符");
        }
      } catch (error) {
        current.error = true;
        current.failedAt = stage === "asr" && !current.asrError ? "editor" : stage;
        current.failure = signal.aborted ? "timeout" : (error.kind ?? error.name);
        current.text = "";
      }
      current.ms ??= current.serverMs ?? ms(start);
      await finishRetry();
      current.asr ??= "";
      current.raw ??= "";
      current.asrMs = current.asrCalls.reduce((sum, c) => sum + c.ms, 0);
      if (current.seconds) current.rtf = current.asrMs / (current.seconds * 1000);
      current.route = current.handoffFailed
        ? "recovered-asr"
        : current.handoff
          ? "handoff"
          : current.skipped
            ? "literal"
            : current.error
              ? "failed"
              : current.editorId
                ? mode
                : mode === "asr"
                  ? "asr"
                  : "empty";
      return current;
    },
  };
}

export function replayRow(row, mode) {
  const asr = mode === "asr";
  const text = asr ? row.raw : row.text;
  const texts = { asr: row.asrError ? { text: "", error: true, source: "replay" } : phase(asr ? row.raw : row.asr) };
  if (!asr) {
    for (const k of ["polisherRaw", "polished"]) if (typeof row[k] === "string") texts[k] = phase(row[k]);
    texts.delivered = row.error ? { text: "", error: true, source: "replay" } : phase(text);
  }
  const evidence = { texts, latency: {} };
  if (row.serverMs != null) evidence.latency.serverProcessing = row.serverMs;
  if (row.pasteCount != null && !row.error && !asr) {
    evidence.latency.stopToDelivery = row.ms;
    evidence.pasteCount = row.pasteCount;
    evidence.verifiedBy = "test-field";
    evidence.delivery = row.pasteCount ? "pasted" : "unknown";
    if (row.pasteCount) texts.pasted = phase(row.pasted);
  }
  return { id: row.id, text: row.error ? "" : text, ms: row.ms, error: row.error, evidence };
}
