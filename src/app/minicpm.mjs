import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { msg } from "../i18n/index.mjs";
import { downloadSize } from "../models/catalog.mjs";
import { createLocalModels } from "../models/library.mjs";
import { OMNI_AUDIO as audioModel, LOCAL_EDITORS, miniComponents, miniModel, OMNI_POLISH } from "../models/minicpm.mjs";
import { isMLXText } from "../models/mlx.mjs";
import { verifyMLXFiles } from "../models/mlx-location.mjs";
import { decodeWav, SPEECH_SAMPLE_RATE } from "../server/audio/pcm.mjs";
import { localInference } from "../server/mlx/queue.mjs";
import { createMLXWorker, resolveMLXPython } from "../server/mlx/runtime.mjs";
import { ModelError } from "../server/providers/errors.mjs";
import { localAudioPrompt, TASK_REMINDER } from "../server/tasks/dictate/prompt.mjs";

const idleMs = 5 * 60_000;
const pair = new Set([audioModel, OMNI_POLISH]);
const probe = (id) => ({
  system: "",
  user: "1",
  samples: new Float32Array(id === audioModel ? SPEECH_SAMPLE_RATE / 10 : 0),
  limit: 1,
});
const failure = (id) =>
  new ModelError({
    provider: id === audioModel ? "minicpm-o" : "minicpm",
    kind: "unavailable",
    detail: "Local inference did not complete",
    problem: msg("minicpm.failed", { model: miniModel(id)?.name ?? id }),
  });

// One in-flight request per process. Framing keeps prompts and audio out of argv,
// temporary files, inherited environment and localhost HTTP listeners.
function exchange(child, { system, user, samples, limit, assistant = "" }, signal) {
  // Use the existing silence probe to prepare the public instructions before
  // the first recording. No vocabulary or window text is part of this prompt.
  if (limit === 1 && samples.length) {
    system = localAudioPrompt([], 0);
    user = TASK_REMINDER;
    assistant = "听写结果：";
  }
  const prefix = Buffer.from(system);
  const suffix = Buffer.from(user);
  const lead = Buffer.from(assistant);
  const header = Buffer.from(
    new Uint32Array([prefix.length, suffix.length, samples.length, limit, lead.length]).buffer,
  );
  const input = Buffer.concat([
    header,
    prefix,
    suffix,
    lead,
    Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength),
  ]);
  return new Promise((resolve, reject) => {
    let output = Buffer.alloc(0);
    function finish(error, result) {
      child.stdout.off("data", read);
      child.off("close", closed);
      child.off("error", closed);
      child.stdin.off("error", closed);
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else resolve(result);
    }
    const closed = () => finish(new Error("MiniCPM helper stopped"));
    const aborted = () => finish(signal.reason);
    function read(chunk) {
      output = Buffer.concat([output, chunk]);
      if (output.length < 16) return;
      const bytes = output.readUInt32LE(0);
      if (bytes > 1024 * 1024 || output.length > bytes + 16) return closed();
      if (output.length < bytes + 16) return;
      finish(null, {
        choices: [{ finish_reason: "stop", message: { content: output.toString("utf8", 16) } }],
        usage: {
          prompt_tokens: output.readUInt32LE(4),
          completion_tokens: output.readUInt32LE(8),
          prompt_tokens_details: { audio_tokens: output.readUInt32LE(12) },
        },
      });
    }
    child.once("close", closed);
    child.once("error", closed);
    child.stdin.once("error", closed);
    child.stdout.on("data", read);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) return aborted();
    child.stdin.write(input);
  });
}

function requestOf(body) {
  const system = body.messages.find((m) => m.role === "system")?.content ?? "";
  const content = body.messages.find((m) => m.role === "user")?.content;
  if (typeof content === "string") {
    return { system, user: content, samples: new Float32Array(), limit: !system && content === "1" ? 1 : 4096 };
  }
  const audio = content.find((item) => item.type === "input_audio").input_audio;
  const { samples, sampleRate } = decodeWav(Buffer.from(audio.data, "base64"));
  if (sampleRate !== SPEECH_SAMPLE_RATE || samples.length === 0) throw failure(body.model);
  return {
    system,
    assistant: body.messages.find((m) => m.role === "assistant")?.content,
    user: content.find((item) => item.type === "text")?.text ?? "",
    samples,
    limit: body.max_completion_tokens === 1 ? 1 : 4096,
  };
}

export function createMiniCPM({ dir, binary, source, log, onChange = () => {}, asr, onWorker }) {
  const library = createLocalModels({ dir, catalog: LOCAL_EDITORS, source, log, onChange });
  const home = dirname(dirname(dir));
  const python = process.platform === "darwin" && process.arch === "arm64" ? resolveMLXPython({ home }) : null;
  const available = Boolean(binary && existsSync(binary));
  const supported = (id) => (isMLXText(id) ? Boolean(python) : available);
  const external = (id) =>
    !isMLXText(id) && Boolean(id === audioModel ? process.env.OHAA_MINICPM_O_URL : process.env.OHAA_MINICPM_URL);
  const manages = (id) =>
    !stopped && supported(id) && Boolean(miniModel(id)) && !external(id) && library.isInstalled(id);
  const active = new Map();
  let last = Promise.resolve();
  let stopped = false;
  let job = null;
  const inUse = new Map();

  function unload(id) {
    const worker = active.get(id);
    if (!worker) return;
    active.delete(id);
    clearTimeout(worker.idle);
    if (worker.mlx) return worker.mlx.close();
    worker.child.kill();
    return worker.closed;
  }

  // Serialize GPU work. Only the two partners may stay resident together,
  // avoiding a full model reload at each handoff without also pinning the 15B.
  function run(id, request, signal) {
    inUse.set(id, (inUse.get(id) ?? 0) + 1);
    const work = localInference(async () => {
      signal.throwIfAborted();
      if (!manages(id)) throw failure(id);
      let worker = active.get(id);
      if (!worker) {
        for (const other of active.keys()) {
          if (!pair.has(id) || !pair.has(other)) await unload(other);
        }
        signal.throwIfAborted();
        if (isMLXText(id)) {
          const path = library.dirOf(id);
          const model = miniModel(id);
          await verifyMLXFiles(model, path, signal);
          if (stopped) throw failure(id);
          worker = { mlx: createMLXWorker({ runtime: model.runtime, path, python, onWorker }) };
          active.set(id, worker);
        } else {
          const paths = Object.values(miniModel(id).files).map((file) => join(dir, id, file.path));
          const child = spawn(binary, paths, {
            env: {
              PATH: process.env.PATH,
              HOME: process.env.HOME,
              TMPDIR: process.env.TMPDIR,
              SystemRoot: process.env.SystemRoot,
            },
            stdio: ["pipe", "pipe", "ignore"],
            windowsHide: true,
          });
          child.stdin.on("error", () => {});
          child.on("close", () => {
            if (active.get(id)?.child === child) {
              clearTimeout(worker.idle);
              active.delete(id);
            }
          });
          worker = { child, idle: null, closed: new Promise((done) => child.once("close", done)) };
          active.set(id, worker);
          if (child.pid && onWorker) {
            const released = onWorker(child.pid);
            if (typeof released === "function") child.once("close", released);
          }
        }
      }
      clearTimeout(worker.idle);
      try {
        const reply = worker.mlx
          ? await worker.mlx.complete(request, signal)
          : await exchange(worker.child, request, signal);
        if (request.messages?.length > 1 && reply.choices[0].finish_reason === "length") throw failure(id);
        worker.idle = setTimeout(() => void localInference(() => active.get(id) === worker && unload(id)), idleMs);
        worker.idle.unref();
        return reply;
      } catch {
        await unload(id);
        signal.throwIfAborted();
        throw failure(id);
      }
    });
    last = work
      .catch(() => {})
      .finally(() => {
        if (inUse.get(id) === 1) inUse.delete(id);
        else inUse.set(id, inUse.get(id) - 1);
      });
    return work;
  }

  function status() {
    return {
      available,
      mlxAvailable: Boolean(python),
      preparing: job && { id: job.id, asr: job.transcriber, testing: job.testing },
      models: LOCAL_EDITORS.map((model) => ({
        ...library.status(model.id),
        name: model.name,
        bytes: downloadSize(model),
        external: external(model.id),
      })),
    };
  }

  // Only catalog identifiers cross IPC. A failed or cancelled preparation
  // leaves the working route and both sets of credentials untouched.
  async function prepare(id, transcriber) {
    if (job) return { ok: false, problem: msg("minicpm.busy") };
    const parts = miniComponents(id);
    if (parts.some((part) => !supported(part) || !miniModel(part) || external(part)))
      return { ok: false, problem: msg("minicpm.unsupported") };
    const abort = new AbortController();
    job = { id: parts[0], parts, transcriber, testing: false, abort };
    onChange();
    try {
      if (transcriber) {
        const result = await asr.ensure(transcriber, abort.signal);
        if (!result.ok) return result;
      }
      for (const part of parts) {
        abort.signal.throwIfAborted();
        job.id = part;
        onChange();
        const result = await library.ensure(part, abort.signal);
        if (!result.ok) return result;
      }
      for (const part of parts) {
        abort.signal.throwIfAborted();
        job.id = part;
        job.testing = true;
        onChange();
        const check = isMLXText(part) ? { messages: [{ role: "user", content: "1" }] } : probe(part);
        await run(part, check, AbortSignal.any([abort.signal, AbortSignal.timeout(90_000)]));
      }
      abort.signal.throwIfAborted();
      return { ok: true };
    } catch (error) {
      return { ok: false, problem: abort.signal.aborted ? null : (error.problem ?? failure(job.id).problem) };
    } finally {
      job = null;
      onChange();
    }
  }

  function cancel() {
    if (!job) return;
    job.abort.abort();
  }

  return {
    status,
    prepare,
    cancel,
    manages,
    releaseEditors(keep) {
      return localInference(async () => {
        for (const id of active.keys()) {
          if (isMLXText(id) && id !== keep) await unload(id);
        }
      });
    },
    // After idle eviction, load the audio model while the user is speaking.
    // The real request queues behind the probe and still owns its own signal.
    warmAudio() {
      if (stopped || job || inUse.size || !manages(audioModel)) return;
      const worker = active.get(audioModel);
      if (worker) {
        worker.idle?.refresh();
        return;
      }
      void run(audioModel, probe(audioModel), AbortSignal.timeout(90_000)).catch(() => {
        if (!stopped) log.warn("local_preload_failed", { model: audioModel });
      });
    },
    setSource: library.setSource,
    remove(id) {
      if (!miniModel(id) || job?.parts.includes(id) || inUse.has(id))
        return { ok: false, problem: msg("minicpm.busy") };
      if (library.status(id).borrowed) return library.remove(id);
      unload(id);
      return library.remove(id);
    },
    // Manual loopback services keep working unless a managed copy is installed.
    complete(body, signal) {
      const id = body.model;
      if (!manages(id)) return null;
      return run(id, isMLXText(id) ? body : requestOf(body), signal ?? AbortSignal.timeout(90_000));
    },
    close() {
      stopped = true;
      cancel();
      library.close();
      const closing = [...active.keys()].map(unload);
      return Promise.allSettled([last, ...closing]);
    },
  };
}
