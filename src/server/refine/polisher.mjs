import { LocalizedError } from "../../i18n/index.mjs";
import { isMLXASR, MLX_TEXT_LIGHT, MLX_TEXT_PRO } from "../../models/mlx.mjs";
import { fitTerms, PROMPT_VOCABULARY } from "../../vocabulary/support.mjs";
import { localSpellings } from "../asr/name-evidence.mjs";
import { createChatClient } from "../chat/client.mjs";
import { managedMiniCPM, managedOnlyFetch } from "../minicpm.mjs";
import { toModelError } from "../providers/errors.mjs";
import { createMeter } from "./meter.mjs";

// 整理：转出来的原文 → 成品。混合方式的第二步，交给哪一家的哪个纯文字模型由用户选（chat/vendors.mjs）。
// 让模型做什么（系统提示词、用户消息、成品怎么收）由每次交进来的任务定（../tasks，用它的 polish 那一副），
// 这里只管怎么交、怎么记账、出错怎么认。和直出的 refiner.mjs 是兄弟，记账（meter.mjs）共用。

/** 一次请求最多等多久。实测 DeepSeek 关掉思考后一两句话 0.7 秒，长段落几秒，留足余量 */
const DEFAULT_TIMEOUT_MS = 30_000;
const HANDOFF_MS = 2_000;
const handoffModel = (asr) => (isMLXASR(asr) ? MLX_TEXT_LIGHT : "minicpm5-2b");
export const canHandoff = (asr) => managedMiniCPM(handoffModel(asr));

// 仅包住听写的第二步。混合路线只取消本次云端请求，纯本地路线绝不请求云端。
// 单换本机 ASR 时不会重建整理器，每次开始整理再读取当前的转写模型。
export function withLocalHandoff(primary, { log, onCall, startup, getTranscriber, localModel }) {
  async function local(text, options, model, reason, waitMs, cause) {
    const { task, signal, audioId } = options;
    signal?.throwIfAborted();
    if (model && managedMiniCPM(model)) {
      log.info("polish_handoff", {
        audio_id: audioId,
        model,
        reason,
        ...(cause && { cause }),
        wait_ms: waitMs,
      });
      try {
        const editor = await createChatPolisher({
          choice: { vendor: "minicpm", model },
          fetch: managedOnlyFetch,
          log,
          onCall,
        });
        signal?.throwIfAborted();
        const result = await editor.polish(text, options);
        signal?.throwIfAborted();
        return result;
      } catch (error) {
        signal?.throwIfAborted();
        log.warn("polish_handoff_failed", { audio_id: audioId, cause: error.kind ?? error.name });
      }
    }
    log.info("polish_use_transcript", { audio_id: audioId, reason, wait_ms: waitMs });
    // 整理器无法工作时仍保留有实义的转写。纯语气词只能由用户主动找回。
    return task.polish.hasContent?.(text) === false ? task.polish.finish("", text) : task.transcribe.finish(text);
  }

  return {
    ...primary,
    // 后台探测也沿用听写的两秒上限，避免网络恢复后仍被一次悬挂的探测留在本机。
    ...(startup && { warmUp: () => primary.warmUp(HANDOFF_MS) }),
    async polish(text, options) {
      const { task, signal } = options;
      if (task.id !== "dictate" || !text.trim()) return primary.polish(text, options);
      signal?.throwIfAborted();
      const startedAt = performance.now();
      const elapsed = () => Math.round(performance.now() - startedAt);
      if (localModel) {
        // 15B 的请求结束并释放工作进程后才尝试 2B。2B 自身失败不能递归接管。
        try {
          const result = await primary.polish(text, options);
          signal?.throwIfAborted();
          return result;
        } catch (error) {
          signal?.throwIfAborted();
          const next = localModel === MLX_TEXT_PRO ? MLX_TEXT_LIGHT : null;
          return local(text, options, next, "local_error", elapsed(), error?.kind ?? "other");
        }
      }
      const model = handoffModel(getTranscriber?.());
      // 新档位允许直接交付转写。已有 GGUF 配置未装接管模型时沿用原来的等待和错误处理。
      const canRecover = () => model === MLX_TEXT_LIGHT || managedMiniCPM(model);
      // 在转写完成后才判断。说话时自检已通过，就直接走正常的云端路径。
      const reason = startup?.localReason();
      if (reason) return local(text, options, model, reason, 0);
      const cloud = new AbortController();
      let request;
      let timer;
      let failure;
      try {
        request = primary.polish(text, {
          ...options,
          signal: signal ? AbortSignal.any([signal, cloud.signal]) : cloud.signal,
          // 仅在 HTTP 状态码已表明失败时检查本机模型。正常响应不读盘。
          skipErrorBody: canRecover,
        });
        const timeout = new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), HANDOFF_MS);
        });
        const result = await Promise.race([request, timeout]);
        if (result) {
          signal?.throwIfAborted();
          startup?.restored();
          return result;
        }
      } catch (error) {
        // 取消听写、切换路线和「用原文」都要停止整次任务。只有云端自身失败才接管。
        signal?.throwIfAborted();
        if (!canRecover()) throw error;
        failure = error?.kind ?? "other";
      } finally {
        clearTimeout(timer);
      }
      signal?.throwIfAborted();
      if (!failure) {
        if (!canRecover()) return request;
        cloud.abort(new DOMException("Local handoff", "TimeoutError"));
      }
      return local(text, options, model, failure ? "error" : "timeout", elapsed(), failure);
    },
  };
}

/**
 * @param {object} options
 * @param {{ id: string, name: string }} options.endpoint 是哪一家（记账用 id，报错时称呼 name）
 * @param {string} [options.model] 整理模型，实机和评测使用同一套短句处理
 * @param {{ ping(o: { signal: AbortSignal }): Promise<{ usage: object }>, complete(request: object): Promise<{ text: string | null, problem: object | null, usage: object }> }} options.client
 *   协议客户端（chat/openai-chat.mjs 的 createClient）
 * @param {(error: unknown, detail: string) => object | null} [options.classify] 这个协议的报错怎么认
 * @param {string} [options.apiKey] 只用来从报错里抹掉它
 * @param {(record: object) => void} [options.onCall] 记账，见 meter.mjs
 * @returns {{ warmUp(): Promise<void>,
 *   polish(transcript: string, o: { task: object, signal?: AbortSignal, audioId?: string, vocabulary?: readonly string[] }): Promise<{ text: string, source: string | null }> }}
 *   task 是定下了这一次做法的任务（../tasks 的 bind 回的）。出错时抛的都是 ModelError
 */
export function createPolisher({
  endpoint,
  model,
  client,
  classify,
  apiKey,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  log,
  onCall = () => {},
}) {
  const described = (error) => toModelError(error, { provider: endpoint, apiKey, classify });
  const metered = createMeter({ provider: endpoint, log, onCall });
  const withTimeout = (signal, deadline) => {
    signal?.throwIfAborted();
    // 沿用这段录音的剩余时间，给失败通知和找回原文留出回程。过期时不再发起计费请求。
    const remaining =
      deadline == null ? timeoutMs : Math.min(timeoutMs, Math.floor(deadline - performance.now() - 150));
    if (remaining <= 0) throw new DOMException("Deadline exceeded", "TimeoutError");
    const timeout = AbortSignal.timeout(remaining);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  };

  return {
    /** 启动、换 key 时发一个最小的请求：key、地址、模型名不对在这里就暴露，也让之后的第一次润色不慢 */
    async warmUp(checkTimeoutMs = timeoutMs) {
      try {
        await metered("check", null, () => client.ping({ signal: AbortSignal.timeout(checkTimeoutMs) }));
      } catch (error) {
        throw described(error);
      }
    },

    /**
     * @param {string} transcript 转出来的原文
     * @param {{ task: object, signal?: AbortSignal, audioId?: string, vocabulary?: readonly string[], deadline?: number }} options
     *   task：这一次的任务；vocabulary：用户词典，按先后（按大模型提示词的上限挑好，交给任务写进系统提示词）
     * @returns {Promise<{ text: string, source: string | null }>} 任务收好的成品；原文是空的、
     *   或者模型判断没有要输入的内容时 text 是空字符串
     */
    async polish(
      transcript,
      { task, signal, audioId = null, vocabulary = [], deadline, pronunciation, skipErrorBody },
    ) {
      // 没转出字（静音、只有噪声）就不必花这一次请求
      if (transcript.trim() === "") return { text: "", source: null };
      const terms = fitTerms(vocabulary, PROMPT_VOCABULARY);
      if (vocabulary.length > 0) {
        log.info("vocabulary_fitted", { audio_id: audioId, hop: "polish", sent: terms.length, of: vocabulary.length });
      }
      try {
        const requestSignal = withTimeout(signal, deadline);
        const local = endpoint.id === "minicpm" && task.polish.localSystem && !pronunciation;
        const compact = local && transcript.length <= 180;
        // 15B 在短提示中常把有意义的短答、请求也判成无声。先由听写规则判空，模型只管整理。
        const short15B = compact && task.id === "dictate" && (model === MLX_TEXT_PRO || model === "minicpm5-15b-a2.5b");
        const input = short15B ? task.polish.localShortInput(transcript) : transcript;
        if (input === null) {
          requestSignal.throwIfAborted();
          return task.polish.finish(task.polish.noSpeech, transcript, terms);
        }
        const spelling = compact && localSpellings(input, terms);
        const system = compact
          ? task.polish.localSystem(spelling, { contentVerified: short15B })
          : task.polish.system(terms, pronunciation);
        const reply = await metered("dictation", audioId, () =>
          client.complete({
            system,
            user: task.polish.input(input),
            signal: requestSignal,
            skipErrorBody,
          }),
        );
        requestSignal.throwIfAborted();
        if (reply.problem) throw new LocalizedError(reply.problem);
        const output = reply.text ?? "";
        return task.polish.finish(local ? task.polish.localOutput(output, transcript) : output, transcript, terms);
      } catch (error) {
        throw described(error);
      }
    },
  };
}

/**
 * 按用户选的厂商和模型装出一个润色器：客户端由 ../chat/client.mjs 装（地址、参数、价），这里接上整理的那一套。
 * @param {object} options
 * @param {{ vendor: string, model: string }} options.choice
 * @param {string | null} [options.customUrl] 自定义服务的地址（设置里的 customUrl）
 * @param {Record<string, unknown> | null} [options.customParams] 自定义服务的额外参数（设置里的 customParams）
 * @param {string} options.apiKey
 * @param {typeof fetch} [options.fetch] 测试时换成假的
 */
export async function createChatPolisher({
  choice,
  customUrl = null,
  customParams = null,
  apiKey,
  timeoutMs,
  log,
  onCall,
  fetch,
}) {
  const { endpoint, client, classify } = await createChatClient({ choice, customUrl, customParams, apiKey, fetch });
  return createPolisher({ endpoint, model: choice.model, client, classify, apiKey, timeoutMs, log, onCall });
}
