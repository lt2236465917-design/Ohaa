import { dirname } from "node:path";
import { LocalizedError, msg } from "../../i18n/index.mjs";
import { DEFAULT_TRANSCRIBER, findModel } from "../../models/catalog.mjs";
import { isMLXASR, MLX_ASR_LIGHT, MLX_ASR_PRO } from "../../models/mlx.mjs";
import { createModelStore } from "../../models/store.mjs";
import { localInference } from "../mlx/queue.mjs";
import { resolveMLXPython } from "../mlx/runtime.mjs";
import { findEngine, loadTranscriber } from "./engines/index.mjs";
import { spawnTranscriber } from "./host.mjs";

// 把一个下载好的本地模型装进转写进程。下载不在这里：下不下、什么时候下由用户点（models/library.mjs），
// 不能一切到 local 模式就悄悄下几百兆。
//
// 用不用显卡看设置里的 acceleration：auto 有显卡就用，在显卡上没装起来（运行库报错，或者驱动把转写进程弄崩了）
// 就换 CPU 再装一次——显卡和驱动五花八门，不能指望每一台都行；cpu 一开始就只用 CPU。

// An installed alternative is eligible for a single local retry. Never start a
// transfer, consult a cloud provider, or retry an empty/silent transcription.
export function fallbackASR(id, installed, home) {
  if (!isMLXASR(id)) return null;
  if (!resolveMLXPython({ home })) return installed(DEFAULT_TRANSCRIBER) ? DEFAULT_TRANSCRIBER : null;
  return id === MLX_ASR_PRO && installed(MLX_ASR_LIGHT) ? MLX_ASR_LIGHT : null;
}

/**
 * @param {object} options
 * @param {string} options.modelId 配置表里的 id（models/catalog.mjs）
 * @param {string} options.modelsDir 模型放在哪（storage/paths.mjs 的 modelsDir）
 * @param {{ info: Function, warn: Function, error: Function }} options.log
 * @param {object} [options.options] 交给运行库的别的参数（threads…）；用不用显卡由 acceleration 定
 * @param {"auto" | "cpu"} [options.acceleration] 设置里的 acceleration
 * @returns {Promise<Awaited<ReturnType<typeof spawnTranscriber>>>}
 */
export async function startTranscriber({
  modelId,
  modelsDir,
  log,
  options = {},
  acceleration = "auto",
  store = createModelStore({ dir: modelsDir }),
  spawn = spawnTranscriber,
  allowFallback = false,
  onFallback,
  signal,
}) {
  const model = findModel(modelId);
  if (!model) throw new Error(`模型清单里没有 ${modelId}`);
  if (isMLXASR(modelId)) {
    const home = dirname(modelsDir);
    const owner = new AbortController();
    const lifetime = signal ? AbortSignal.any([signal, owner.signal]) : owner.signal;
    const alternative = () => allowFallback && fallbackASR(modelId, (id) => store.isInstalled(findModel(id)), home);
    let id = modelId;
    let current;
    async function close() {
      const previous = current;
      current = null;
      await previous?.dispose();
    }
    async function open(active) {
      active.throwIfAborted();
      const target = findModel(id);
      if (!store.isInstalled(target)) throw new LocalizedError(msg("plans.mlxMissing"));
      if (!isMLXASR(id)) {
        current = await startTranscriber({ modelId: id, modelsDir, log, acceleration, options, store, spawn });
      } else {
        if (!resolveMLXPython({ home })) throw new LocalizedError(msg("plans.mlxUnavailable"));
        current = await loadTranscriber({
          model: target,
          dir: store.dirOf(target),
          options: { ...options, home, backend: acceleration, signal: active },
        });
      }
      active.throwIfAborted();
    }
    async function execute(active, fn) {
      active.throwIfAborted();
      const run = async () => {
        if (!current) await open(active);
        const value = await fn();
        active.throwIfAborted();
        return value;
      };
      try {
        return await run();
      } catch (error) {
        await close();
        active.throwIfAborted();
        const next = id === modelId && alternative();
        if (!next) throw error;
        id = next;
        log.warn("transcriber_local_fallback", { from: modelId, to: id });
        try {
          const value = await run();
          onFallback?.(id, current.backend);
          return value;
        } catch (failure) {
          await close();
          active.throwIfAborted();
          throw failure;
        }
      }
    }
    await localInference(() => execute(lifetime, () => {}));
    return {
      modelId,
      get actualModelId() {
        return id;
      },
      get backend() {
        return current?.backend;
      },
      transcribe(samples, opts = {}) {
        const active = opts.signal ? AbortSignal.any([lifetime, opts.signal]) : lifetime;
        return localInference(() => execute(active, () => current.transcribe(samples, { ...opts, signal: active })));
      },
      dispose() {
        owner.abort();
        return localInference(close);
      },
    };
  }
  if (!store.isInstalled(model)) throw new Error(`${model.id} 还没下载`);
  const dir = store.dirOf(model);
  const on = (backend) => spawn({ model, dir, options: { ...options, backend }, log });
  if (acceleration === "cpu" || !findEngine(model.engine)?.gpu) return on(acceleration === "cpu" ? "cpu" : "auto");
  try {
    return await on("auto");
  } catch (error) {
    log.warn("transcriber_gpu_failed", { model: model.id, error: String(error?.message ?? error) });
    return on("cpu");
  }
}
