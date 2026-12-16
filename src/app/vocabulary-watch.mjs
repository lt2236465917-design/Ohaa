// 粘贴后观察短改字，按次累计听写中出现的专名。
// 读到的输入框内容不进日志。新的一次听写会停掉上一次还没看完的，避免把上一句的修改算到这一句上。

import { replaysCorrection } from "../vocabulary/aliases.mjs";
import { discoverTerms, sensitiveText } from "../vocabulary/discover.mjs";
import { beginWatch, MAX_INSERTED, substitutionPair, watchStep } from "../vocabulary/learn.mjs";
import { termKey } from "../vocabulary/terms.mjs";

/** 隔多久再读一次输入框 */
const POLL_MS = 800;
/** 最多看多久。和 learn.mjs 里 watchStep 的上限一致：到点它自己停 */
const LIMIT_MS = 15_000;

const HAS_WORD = /[\p{L}\p{N}]/u;

/**
 * @param {object} options
 * @param {() => Promise<{ text?: string, reason?: string | null, truncated?: boolean }>} options.readField
 * @param {() => boolean} options.secure 安全输入开着就不读
 * @param {(term: string) => boolean} options.known 已经在词典里的不再问
 * @param {(term: string) => void} options.offer 交给界面确认。这里还不写词典
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {{ info: Function, warn: Function, error: Function }} options.log
 */
export function createVocabularyWatch({
  readField,
  secure,
  known,
  offer,
  offerAlias = () => {},
  observe = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log,
}) {
  let generation = 0;
  let unchanged = null;
  // 同一个交付回执即使重发也只能计一次。只保留编号，不记文本，也不影响用户下次说同一个词。
  const recent = new Set();
  function learnUnchanged() {
    const text = unchanged;
    unchanged = null;
    if (text && !secure()) observe(discoverTerms(text), 1);
  }

  return {
    /** 这一次贴进去的原文。空的、没有字的、长过上限的不跟踪 */
    pasted(text, anchor = null, { learn = true, audioId = null, diagnosticId = null } = {}) {
      if (typeof readField !== "function") return;
      if (typeof text !== "string" || !HAS_WORD.test(text) || [...text].length > MAX_INSERTED || sensitiveText(text))
        return;
      if (audioId) {
        if (recent.has(audioId)) return;
        recent.add(audioId);
        if (recent.size > 128) recent.delete(recent.values().next().value);
      }
      unchanged = null;
      const id = ++generation;
      watch(id, text, anchor, learn, diagnosticId).catch((error) => {
        log.error("vocabulary_watch_failed", { reason: error?.name });
      });
    },
    nextSession() {
      generation += 1;
      learnUnchanged();
    },
    stop() {
      unchanged = null;
      generation += 1;
    },
  };

  async function watch(id, text, anchor, learn, diagnosticId) {
    if (secure()) {
      log.info("vocabulary_watch", { result: "skipped", reason: "secure" });
      return;
    }
    let state = beginWatch(text, anchor);
    let waited = 0;
    while (!state.done && waited <= LIMIT_MS && id === generation) {
      if (secure()) {
        unchanged = null;
        state = watchStep(state, { reason: "secure" }, 0);
        break;
      }
      let sample;
      try {
        sample = await readField();
      } catch (error) {
        log.warn("vocabulary_watch_read_failed", { reason: error?.name });
        sample = { reason: "unread" };
      }
      if (id !== generation) return;
      if (secure() || sensitiveText(sample?.text)) {
        unchanged = null;
        return;
      }
      const previouslyVerified = state.verified;
      state = watchStep(state, normalizeSample(sample), waited === 0 ? 0 : POLL_MS);
      // 只复用已有的选区与回读匹配结果。诊断不额外读取输入框，不记录正文、词和应用名。
      if (diagnosticId && !previouslyVerified && state.verified && !secure())
        log.info("field_verified", { audio_id: diagnosticId });
      // 只累计 Ohaa 自己交付的原文。编辑过的整段、目标应用里的其他文字都不拿来挖词。
      // 只有确定不支持读框的平台才退到“只计已交付的原文”。失去焦点、读取失败或超时未定位均无证据。
      const unsupported = state.reason === "unsupported" && !state.verified && state.middle === null;
      const intact =
        state.verified &&
        state.middle === text &&
        (state.reason === null || state.reason === "cleared" || state.reason === "timeout");
      unchanged = learn && (unsupported || intact) ? text : null;
      if (state.done || id !== generation) break;
      await sleep(POLL_MS);
      waited += POLL_MS;
    }
    if (id !== generation) return;
    if (secure()) {
      unchanged = null;
      return;
    }
    learnUnchanged();
    if (
      diagnosticId &&
      state.verified &&
      ["cleared", "idle"].includes(state.reason) &&
      (state.name || state.chinese || state.alias || state.candidate)
    )
      log.info("field_edit_observed", { audio_id: diagnosticId });
    let learnedCorrection = false;
    if (learn && state.verified && (state.reason === "cleared" || state.reason === "idle")) {
      const term = state.name ?? state.chinese;
      if (term) {
        const pair = state.name && (state.alias ?? substitutionPair(text, state.middle));
        learnedCorrection = observe([term], state.name ? 3 : 2, pair?.to === term ? pair.from : null) === true;
      }
    }
    // 若用户确认后仍不能复现这次改字，就不要把普通换词当成可用的纠错映射。
    if (state.alias && replaysCorrection(text, state.middle, state.alias)) {
      log.info("vocabulary_watch", { result: "alias_offered", length: state.alias.to.length });
      if (offerAlias(state.alias) !== false) return;
    }
    const candidate = state.candidate;
    if (!learn || learnedCorrection || !candidate || known(candidate)) {
      log.info("vocabulary_watch", { result: "skipped", reason: state.reason ?? "none" });
      return;
    }
    log.info("vocabulary_watch", { result: "offered", length: [...candidate].length });
    offer(candidate);
  }
}

/** 小帮手的回执收成 watchStep 认的样子。不把正文抄到别处 */
function normalizeSample(sample) {
  if (!sample || typeof sample !== "object") return { reason: "unread" };
  return {
    text: typeof sample.text === "string" ? sample.text : "",
    reason: sample.reason ?? null,
    truncated: sample.truncated === true,
    fieldId: typeof sample.fieldId === "string" ? sample.fieldId : null,
  };
}

/** 词典里已有这个写法（大小写、全角半角不论）就不用再问 */
export function alreadyKnown(terms, term) {
  const key = termKey(term);
  return terms.some((existing) => termKey(existing) === key);
}
