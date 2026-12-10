// 贴字成功之后看一小会儿用户改了什么，只把很短的一处替换交给界面确认。
// 读到的输入框内容不进日志。新的一次听写会停掉上一次还没看完的，避免把上一句的修改算到这一句上。

import { beginWatch, MAX_INSERTED, watchStep } from "../vocabulary/learn.mjs";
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
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log,
}) {
  let generation = 0;

  return {
    /** 这一次贴进去的原文。空的、没有字的、长过上限的不跟踪 */
    pasted(text, anchor = null) {
      if (typeof readField !== "function") return;
      if (typeof text !== "string" || !HAS_WORD.test(text) || [...text].length > MAX_INSERTED) return;
      const id = ++generation;
      watch(id, text, anchor).catch((error) => {
        log.error("vocabulary_watch_failed", { reason: error?.name });
      });
    },
    stop() {
      generation += 1;
    },
  };

  async function watch(id, text, anchor) {
    if (secure()) {
      log.info("vocabulary_watch", { result: "skipped", reason: "secure" });
      return;
    }
    let state = beginWatch(text, anchor);
    let waited = 0;
    while (!state.done && waited <= LIMIT_MS && id === generation) {
      if (secure()) {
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
      state = watchStep(state, normalizeSample(sample), waited === 0 ? 0 : POLL_MS);
      if (state.done || id !== generation) break;
      await sleep(POLL_MS);
      waited += POLL_MS;
    }
    if (id !== generation || secure()) return;
    if (state.alias) {
      log.info("vocabulary_watch", { result: "alias_offered", length: state.alias.to.length });
      offerAlias(state.alias);
      return;
    }
    const candidate = state.candidate;
    if (!candidate || known(candidate)) {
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
