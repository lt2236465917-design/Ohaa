import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actionOf } from "../hotkeys/actions.mjs";
import { msg } from "../i18n/index.mjs";
import { findLanguage } from "../languages.mjs";
import { emptyNoticeKey } from "../storage/history-filter.mjs";

// 一次听写结束后主进程要做的事：存录音、记历史、把文字贴出去。
// 默认保留录音，失败的也存。关闭保留后只写历史行，不创建录音文件或目录。

/** audio_id 会拼进文件名，只接受页面用 crypto.randomUUID() 生成的那种格式 */
const AUDIO_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const validAudioId = (id) => typeof id === "string" && AUDIO_ID.test(id);

export function emptyNotice(reason) {
  return msg(emptyNoticeKey(reason) ?? "delivery.silent");
}

function checkRecording({ audioId, durationSeconds, audio }) {
  if (!validAudioId(audioId)) throw new TypeError("audioId 不是 UUID");
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) throw new TypeError("durationSeconds 不是有效的时长");
  if (!(audio instanceof ArrayBuffer) && !ArrayBuffer.isView(audio)) throw new TypeError("audio 不是二进制数据");
}

/**
 * 这一次是哪个功能、翻译的原文和目标语言（存进历史）。页面不写功能的是语音输入；
 * 功能要是录音会话的动作（语音输入、语音翻译），语言要是语言表里的
 */
function featureOf({ kind = "dictate", sourceText = null, outputLanguage = null }) {
  if (actionOf(kind)?.handler !== "session") throw new TypeError(`kind 不是说话的功能：${JSON.stringify(kind)}`);
  if (sourceText !== null && typeof sourceText !== "string") throw new TypeError("sourceText 不是文字");
  if (outputLanguage !== null && findLanguage(outputLanguage)?.id !== outputLanguage) {
    throw new TypeError(`outputLanguage 不是能译成的语言：${JSON.stringify(outputLanguage)}`);
  }
  return { kind, sourceText, outputLanguage };
}

/**
 * @param {object} deps
 * @param {string} deps.recordingsDir
 * @param {{ add: Function }} deps.history
 * @param {(text: string, audioId: string) => Promise<{ ok: boolean, reason?: string }>} deps.paste
 * @param {(text: string) => void} [deps.writeClipboard] 旧客户端可显式提供剪贴板兜底。桌面端只允许用户主动复制。
 * @param {() => boolean} [deps.saveRecordings] 由主进程决定是否保存，页面不能替用户覆盖
 * @param {{ warn: Function, error: Function }} deps.log
 */
export function createDelivery({
  recordingsDir,
  history,
  paste,
  writeClipboard,
  saveRecordings = () => true,
  log,
  now = () => new Date(),
}) {
  function removeIncomplete(path, audioId) {
    try {
      rmSync(path, { force: true });
    } catch (error) {
      log.warn("recording_cleanup_failed", { audio_id: audioId, code: error.code });
    }
  }

  const record = (payload, fields) => {
    checkRecording(payload);
    const entry = {
      id: payload.audioId,
      ...featureOf(payload),
      duration: payload.durationSeconds,
      createdAt: now().toISOString(),
      ...fields,
    };
    if (!saveRecordings()) {
      history.add({ ...entry, audioFile: null });
      return true;
    }

    // 附件与文字独立。目录不可写时，仍把成品交给用户；同名文件则可能是重复交付，必须拒绝。
    const audioFile = `${payload.audioId}.webm`;
    const path = join(recordingsDir, audioFile);
    const { audio } = payload;
    const bytes = ArrayBuffer.isView(audio)
      ? new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)
      : new Uint8Array(audio);
    let created = false;
    try {
      mkdirSync(recordingsDir, { recursive: true });
      const fd = openSync(path, "wx", 0o600);
      created = true;
      try {
        writeFileSync(fd, bytes);
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (created) removeIncomplete(path, payload.audioId);
      if (!error.syscall || (error.code === "EEXIST" && error.syscall !== "mkdir")) throw error;
      log.warn("recording_not_saved", { audio_id: payload.audioId, code: error.code });
      history.add({ ...entry, audioFile: null });
      return false;
    }
    try {
      history.add({ ...entry, audioFile });
    } catch (error) {
      removeIncomplete(path, payload.audioId);
      throw error;
    }
    return true;
  };

  return {
    /**
     * 成品回来了：先落盘，再贴。目标已变或回执不明时保留成品，绝不重发粘贴键。
     * 语音翻译贴的是译文（text），原文（sourceText）和目标语言（outputLanguage）只进历史
     * @returns {Promise<{ notice: object | null }>} notice 是要在悬浮条上告诉用户的话（msg，悬浮条按界面语言翻）
     */
    async completed(payload) {
      if (typeof payload.text !== "string") throw new TypeError("text 不是字符串");
      const text = payload.text.trim() ? payload.text : "";
      const stored = record(payload, {
        status: "completed",
        refinedText: text,
        error: null,
        ...(!text && emptyNoticeKey(payload.reason) ? { emptyReason: payload.reason } : {}),
        ...(text && history.confirmDelivery ? { pendingDelivery: true } : {}),
      });
      if (!text) return { notice: emptyNotice(payload.reason) };
      const retained = (reason) => {
        let key = "unconfirmed";
        if (reason === "changed") key = "targetChanged";
        if (reason === "target_unavailable") key = "targetUnavailable";
        if (reason === "restricted") key = "manualPaste";
        if (reason === "clipboard_changed") key = "clipboardChanged";
        return { notice: msg(`delivery.${key}`), undelivered: true };
      };
      let result;
      try {
        result = await paste(text, payload.audioId);
      } catch (error) {
        log.error("paste_failed", { audio_id: payload.audioId, code: error?.code ?? error?.name });
        result = { ok: false, reason: "clipboard" };
      }
      if (result?.ok === true) {
        try {
          history.confirmDelivery?.(payload.audioId);
        } catch (error) {
          log.warn("delivery_receipt_not_saved", { audio_id: payload.audioId, code: error?.code });
        }
        return { notice: stored ? null : msg("delivery.audioNotSaved") };
      }
      const reason = result?.reason;
      // 系统已收到粘贴请求，但应用没有可供核对的光标。正常收起悬浮条，
      // 在历史中保留未确认标记，避免重复粘贴或错误学习。
      if (reason === "paste_requested") {
        return { notice: stored ? null : msg("delivery.audioNotSaved"), unconfirmed: true };
      }
      log.warn("paste_not_permitted", { audio_id: payload.audioId, reason, cause: result?.cause });
      if (!writeClipboard) return retained(reason);
      // 仅兼容显式提供兜底的旧客户端。绑定目标的桌面端只显示找回操作。
      if (reason === "not_trusted") return { notice: msg("delivery.noAccessibility") };
      if (reason === "elevated") return { notice: msg("delivery.elevated") };
      if (reason === "clipboard") {
        try {
          await writeClipboard(text);
        } catch {
          return retained();
        }
      } else if (reason !== "send_input") {
        return retained(reason);
      }
      return { notice: msg("delivery.pasteFailed") };
    },

    /** 这次听写失败了：录音和原因记进历史 */
    failed(payload) {
      if (typeof payload.error !== "string") throw new TypeError("error 不是字符串");
      record(payload, { status: "failed", refinedText: "", error: payload.error });
    },
  };
}
