// 和服务端之间的那条 WebSocket。
// 只依赖标准的 WebSocket，所以浏览器和 Node 里都能跑，测试直接连真的服务端模块。
// 出错时抛的是 LocalizedError：给人看的那句话（problem）由悬浮条按界面语言翻。

import { LocalizedError, msg } from "../../i18n/index.mjs";
import { MAX_CHUNK_BYTES } from "../../server/protocol/protocol.mjs";

/** 原版听写等成品的超时：VOICE_TRANSCRIPT_REFINE_TIMEOUT_MS */
export const REFINE_TIMEOUT_MS = 20_000;
const CONNECT_TIMEOUT_MS = 5_000;
const CHUNK_SECONDS = 3;

export class VoiceSocket {
  #url;
  #socket = null;
  #connecting = null;
  /** 当前这次录音：{ audioId, nextIndex, sending, failure, settle } */
  #current = null;

  constructor(url) {
    this.#url = url;
  }

  /** 用的时候才连，连着就复用。原版也是这样：空闲被断开后，下次按键再连 */
  async #connected() {
    if (this.#socket?.readyState === WebSocket.OPEN) return this.#socket;
    if (this.#connecting) return this.#connecting.ready;
    // 自定义地址可能在路径或查询参数里带凭据，失败记录只标出服务来源。
    let socket;
    let origin = "OHAA_SERVER_URL";
    try {
      origin = new URL(this.#url).origin;
      socket = new WebSocket(this.#url);
    } catch {
      throw new LocalizedError(msg("voice.unreachable", { url: origin }));
    }
    socket.binaryType = "arraybuffer";
    const connecting = { socket, ready: null };
    this.#connecting = connecting;
    connecting.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close();
        reject(new LocalizedError(msg("voice.connectTimeout")));
      }, CONNECT_TIMEOUT_MS);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        if (this.#connecting !== connecting) {
          socket.close();
          reject(new DOMException("Recording cancelled", "AbortError"));
          return;
        }
        this.#socket = socket;
        resolve(socket);
      });
      const failed = () => {
        clearTimeout(timer);
        reject(new LocalizedError(msg("voice.unreachable", { url: origin })));
      };
      socket.addEventListener("error", failed, { once: true });
      socket.addEventListener("close", failed, { once: true });
    }).finally(() => {
      if (this.#connecting === connecting) this.#connecting = null;
    });
    socket.addEventListener("message", (event) => {
      if (this.#socket === socket) this.#onMessage(event.data);
    });
    socket.addEventListener("close", () => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#fail(new LocalizedError(msg("voice.disconnected")));
    });
    return connecting.ready;
  }

  /**
   * 开始一次录音。连不上会在这里抛出。
   * 模式照原版：start_audio 写内部名（mode），要参数的紧跟一条 set_mode_config（configMode 和参数）
   * @param {string} audioId
   * @param {{ mode?: string, configMode?: string, parameters?: object | null, onPartial?: ((text: string) => void) | null }} [options]
   *   不写是语音输入；onPartial 是录音时的暂定文字（本机识别才有），每次来一整条，取代上一条
   */
  async begin(audioId, { mode = "voice_transcript", configMode, parameters = null, onPartial = null, signal } = {}) {
    signal?.throwIfAborted();
    const socket = await this.#connected();
    signal?.throwIfAborted();
    if (this.#current) this.abandon();
    this.#current = { audioId, nextIndex: 1, sending: Promise.resolve(), failure: null, settle: null, onPartial };
    socket.send(
      JSON.stringify({
        type: "start_audio",
        audio_id: audioId,
        audio_chunk_time: CHUNK_SECONDS,
        audio_metadata: { audio_format: "webm", audio_codec: "opus", audio_channels: 1, need_merge: true },
        mode,
      }),
    );
    if (parameters !== null) this.configure({ configMode, parameters });
  }

  /**
   * 换这一次的模式或参数（set_mode_config），说完之前都能换，以最后一条为准：说着话升级成语音翻译、
   * 悬浮条上临时换了目标语言时用。要在 begin 之后
   * @param {{ configMode: string, parameters?: object }} options
   */
  configure({ configMode, parameters = {} }) {
    const current = this.#current;
    if (!current) throw new Error("还没有开始录音就换模式");
    this.#socket.send(
      JSON.stringify({ type: "set_mode_config", audio_id: current.audioId, mode: configMode, parameters }),
    );
  }

  /**
   * 发一块音频。录音器每 3 秒吐一块，这里排队按序发：
   * 取字节数是异步的，不排队的话后一块可能抢到前一块前面。
   * @param {Blob} blob
   */
  sendChunk(blob, { final = false } = {}) {
    const current = this.#current;
    if (!current || current.finishing) throw new Error("没有可接收音频块的录音");
    current.sending = current.sending.then(async () => {
      const bytes = await blob.arrayBuffer();
      if (this.#current !== current || current.failure) return;
      // 系统忙碌时 dataavailable 会把多个周期合为大块。按协议顺序拆帧，仍属于同一次录音。
      for (let offset = 0; offset < bytes.byteLength; offset += MAX_CHUNK_BYTES) {
        const size = Math.min(MAX_CHUNK_BYTES, bytes.byteLength - offset);
        this.#socket.send(
          JSON.stringify({
            type: "set_audio_chunk_info",
            audio_id: current.audioId,
            index: current.nextIndex++,
            size,
            ...(final ? { final: true } : {}),
          }),
        );
        this.#socket.send(size === bytes.byteLength ? bytes : new Uint8Array(bytes, offset, size));
      }
    });
    // 发送失败记在这次录音上，finish 时一并报出来，不让它变成没人接的拒绝
    current.sending = current.sending.catch((error) => {
      if (this.#current === current) this.#fail(error);
    });
  }

  /**
   * 结束录音，等成品。
   * @returns {Promise<{ text: string, source: string | null }>} text 是要贴的字，没有人声时是空字符串；
   *   source 是翻译的原文（服务端的 source_text），不是翻译的是 null
   */
  async finish({ durationSeconds, timeoutMs = REFINE_TIMEOUT_MS, onFallback, onOriginalReady }) {
    const current = this.#current;
    if (!current || current.finishing) throw new Error("没有待结束的录音");
    current.finishing = true;
    await current.sending;
    if (current.failure) {
      if (this.#current === current) this.#current = null;
      throw current.failure;
    }
    if (this.#current !== current) throw new DOMException("Recording cancelled", "AbortError");
    const result = new Promise((resolve, reject) => {
      current.settle = { resolve, reject, recover: typeof onFallback === "function", onOriginalReady };
    });
    let timer;
    try {
      this.#socket.send(
        JSON.stringify({
          type: "end_audio",
          audio_id: current.audioId,
          total_duration: durationSeconds,
          ...(current.settle.recover ? { recover_transcript: true } : {}),
          mode: "voice_transcript",
        }),
      );
      timer = setTimeout(() => {
        if (this.#current !== current) return;
        this.#fail(new LocalizedError(msg("voice.timeout", { seconds: timeoutMs / 1000 })));
        this.close();
      }, timeoutMs);
      return await result;
    } catch (error) {
      // 客户端的截止时间可能早于整理服务。不要把口述原文挂在错误上，避免进入控制台和日志。
      if (current.transcript && error.name !== "AbortError") onFallback(current.transcript);
      throw error;
    } finally {
      current.transcript = null;
      clearTimeout(timer);
      if (this.#current === current) this.#current = null;
    }
  }

  /** 仅用户主动选择本次听写的原文。先取得交付权，再断开整理请求，迟到的成品不再接收。 */
  useOriginal(audioId) {
    const current = this.#current;
    if (!current?.settle?.recover || current.failure || !current.transcript || current.audioId !== audioId) return;
    current.settle.resolve({ text: current.transcript, source: null, verbatim: true });
    this.#current = null;
    this.close();
  }

  /** 丢弃当前这次录音。服务端在下一个 start_audio 或断开时清掉它那边的状态 */
  abandon() {
    this.#fail(new DOMException("Recording cancelled", "AbortError"));
    this.#current = null;
  }

  close() {
    this.#fail(new DOMException("Recording cancelled", "AbortError"));
    this.#current = null;
    this.#connecting?.socket.close();
    this.#connecting = null;
    this.#socket?.close();
    this.#socket = null;
  }

  #fail(error) {
    const current = this.#current;
    if (!current || current.failure) return;
    current.failure = error;
    current.settle?.reject(error);
  }

  #onMessage(data) {
    const current = this.#current;
    if (!current || current.failure) return;
    const invalid = () => this.#fail(new LocalizedError(msg("voice.invalidReply")));
    let frame;
    try {
      frame = JSON.parse(data);
    } catch {
      return invalid();
    }
    if (typeof frame?.K !== "string" || !frame.V || typeof frame.V !== "object") return invalid();
    const { K: kind, V: value } = frame;
    // 部分进度消息没有编号；任何成品、原文或暂定文字必须明确属于这一次。
    if (value.audio_id != null && value.audio_id !== current.audioId) return;
    if (kind.startsWith("audio_") && value.audio_id !== current.audioId) return;
    switch (kind) {
      // 录音时的暂定文字：后一条整个取代前一条；空的不当一回事，条上留着上一次的比清空好
      case "audio_transcript_partial":
        if (!current.finishing && typeof value.text === "string" && value.text.length > 0)
          current.onPartial?.(value.text);
        break;
      case "audio_transcript_ready":
        if (current.settle?.recover && value.audio_id === current.audioId && typeof value.text === "string") {
          current.transcript = value.text.trim();
          if (current.transcript) current.settle.onOriginalReady?.();
        }
        break;
      case "audio_processing_completed":
        if (
          typeof value.refined_text !== "string" ||
          value.status === false ||
          (value.source_text != null && typeof value.source_text !== "string")
        )
          return invalid();
        current.settle?.resolve({
          text: value.refined_text,
          source: value.source_text ?? null,
          ...(typeof value.result_reason === "string" ? { reason: value.result_reason } : {}),
          ...(typeof value.recovery_text === "string" ? { recovery: value.recovery_text } : {}),
        });
        break;
      case "audio_processing_error":
      case "error":
        // 服务端说得清的（模型那边的原因）带着 problem；协议层面的毛病只有 code 和 detail
        this.#fail(
          new LocalizedError(value.problem ?? msg("voice.serverError", { code: value.code, detail: value.detail })),
        );
        break;
      // audio_session_started、received_audio_chunk_count、audio_session_ending 只是进度，用不到
    }
  }
}
