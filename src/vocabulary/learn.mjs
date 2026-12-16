// 听写贴进去之后，只从「刚贴上的那一段」里学词。
// 整框内容不上传、不进日志。读不到这段、这段出现不止一次、改动不是很短的一处替换，都不产生候选。
// 候选由调用方拿去给人确认；这里不写词典。

import { normalizeAlias } from "./aliases.mjs";
import { correctedChinese, correctedName } from "./discover.mjs";
import { normalizeTerm, termKey, termProblem } from "./terms.mjs";

/** 贴进去的文字超过这么长就不跟踪：一段口述用不上更长的，也避免拿整篇文档做对比 */
export const MAX_INSERTED = 2_000;
/** 输入框交回来的文字超过这么长就当没读到：截断后的片段会对错位置 */
export const MAX_FIELD = 8_000;
/** 替换掉的、换上去的，各自最多几个字。再长就是改句子，不是改一个词 */
const MAX_EDIT = 12;
/** 含汉字的候选最多几个字 */
const MAX_CJK_TERM = 8;
/** 纯英文候选最多几个字、最多几个单词（人名中间可以有一个空格） */
const MAX_LATIN_TERM = 24;
const MAX_LATIN_WORDS = 3;
/** 候选至少两个字：一个字分不清是改词还是改错字 */
const MIN_TERM = 2;

const charsOf = (text) => [...text];
const HAN = /\p{Script=Han}/u;
const LATIN = /[A-Za-z0-9]/;
const HAS_WORD = /[\p{L}\p{N}]/u;

/**
 * 整框里贴进去的那句出现了几次。
 * one：只一次，带上它前面和后面的原文（用来以后只盯这一段）。
 * missing：这次还没看见。ambiguous：不止一次，分不清改的是哪次。reject：这段本身不能跟踪。
 * @param {string} field
 * @param {string} inserted
 * @returns {{ status: "one", before: string, after: string } | { status: "missing" | "ambiguous" | "reject" }}
 */
export function locateSpan(field, inserted) {
  if (typeof field !== "string" || typeof inserted !== "string") return { status: "reject" };
  if (inserted === "" || charsOf(inserted).length > MAX_INSERTED || charsOf(field).length > MAX_FIELD) {
    return { status: "reject" };
  }
  let from = 0;
  let at = -1;
  let count = 0;
  while (from <= field.length) {
    const found = field.indexOf(inserted, from);
    if (found < 0) break;
    count += 1;
    at = found;
    if (count > 1) return { status: "ambiguous" };
    from = found + 1;
  }
  if (count === 0) return { status: "missing" };
  return { status: "one", before: field.slice(0, at), after: field.slice(at + inserted.length) };
}

/**
 * 贴进去的原文和现在这一段之间，是不是刚好一处很短的替换。是的话返回要给人确认的词。
 * 两边都要还留着原文：只在末尾接着打、整句重写，都不是。
 * 英文会把改动扩到相邻的单词（Grok 后面补上 Bot，候选是 Grok Bot）；汉字不往两边扩，避免没有分词时把整句收进来。
 * @param {string} original
 * @param {string} edited
 * @returns {string | null}
 */
export function substitutionCandidate(original, edited) {
  if (typeof original !== "string" || typeof edited !== "string" || original === edited) return null;
  const before = charsOf(original);
  const after = charsOf(edited);
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  if (prefix === 0 || suffix === 0) return null;
  const removed = before.slice(prefix, before.length - suffix).join("");
  const added = after.slice(prefix, after.length - suffix).join("");
  const removedLen = charsOf(removed).length;
  const addedLen = charsOf(added).length;
  if (addedLen === 0 || addedLen > MAX_EDIT || removedLen > MAX_EDIT) return null;
  const cjk = charsOf(added).some((char) => HAN.test(char));
  // 汉字没有空格。最长公共后缀会把词里没改的那个字算到两边，只改「买点」的「买」时差集只剩「埋」。
  // 差集不满两个字时，只向后借一个汉字，凑成「埋点」。不再往前借，也不借整句。
  const raw = cjk ? cjkTerm(after, prefix, added) : expandLatin(after, prefix, addedLen);
  const term = normalizeTerm(raw);
  const length = charsOf(term).length;
  if (termProblem(term) || length < MIN_TERM || length > (cjk ? MAX_CJK_TERM : MAX_LATIN_TERM)) return null;
  if (!HAS_WORD.test(term)) return null;
  if (!cjk && term.split(" ").length > MAX_LATIN_WORDS) return null;
  if (termKey(term) === termKey(normalizeTerm(removed))) return null;
  return term;
}

/** 英文别名保留替换前后的完整名称。纯追加、删除和长句重写不进入确认。 */
export function substitutionPair(original, edited) {
  if (!edited || !original || edited.includes(original) || original.includes(edited)) return null;
  let start = 0;
  while (start < original.length && original[start] === edited[start]) start++;
  let suffix = 0;
  while (
    suffix < Math.min(original.length, edited.length) - start &&
    original.at(-1 - suffix) === edited.at(-1 - suffix)
  )
    suffix++;
  const nameAt = (text) =>
    [...text.matchAll(/[A-Za-z0-9][A-Za-z0-9.+#_-]*(?:[ \t]+[A-Za-z0-9][A-Za-z0-9.+#_-]*)*/g)].find(
      (name) => name.index <= start && name.index + name[0].length >= text.length - suffix,
    );
  const from = nameAt(original);
  const to = nameAt(edited);
  if (
    !from ||
    !to ||
    from.index !== to.index ||
    original.slice(from.index + from[0].length) !== edited.slice(to.index + to[0].length)
  )
    return null;
  const pair = normalizeAlias(from[0].trimEnd().replace(/\.$/, ""), to[0].trimEnd().replace(/\.$/, ""));
  if (!pair) return null;
  const wordsBefore = termKey(pair.from).split(" ");
  const wordsAfter = termKey(pair.to).split(" ");
  if (wordsBefore.length > 1 && wordsAfter.length > 1 && !wordsBefore.some((word) => wordsAfter.includes(word))) {
    return null;
  }
  return pair;
}

/** 粘贴前来自 AX 的选区与粘贴后整框必须精确吻合，才能学习首尾或整词替换。 */
export function pasteAnchor(sample) {
  const { text, reason, truncated, fieldId, selection } = sample ?? {};
  if (reason || truncated || !fieldId || typeof text !== "string" || !selection) return null;
  const { start, length } = selection;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(length) ||
    start < 0 ||
    length < 0 ||
    start + length > text.length
  ) {
    return null;
  }
  return { before: text.slice(0, start), after: text.slice(start + length), fieldId };
}

/** 差集太短时向后借一个汉字。edited 是整段的字，prefix 是差集起点 */
function cjkTerm(edited, prefix, added) {
  let term = added.trim();
  if (charsOf(term).length >= MIN_TERM) return term;
  const next = edited[prefix + charsOf(added).length];
  if (next && HAN.test(next)) term += next;
  return term;
}

/** 英文改动扩到左右紧挨着的单词。中间只隔一个空格时算同一个名字，不越过汉字 */
function expandLatin(edited, prefix, addedLen) {
  let start = prefix;
  let end = prefix + addedLen;
  while (start < end && edited[start] === " ") start += 1;
  while (end > start && edited[end - 1] === " ") end -= 1;
  while (start > 0 && LATIN.test(edited[start - 1])) start -= 1;
  while (end < edited.length && LATIN.test(edited[end])) end += 1;
  if (start > 0 && edited[start - 1] === " ") {
    let previous = start - 1;
    while (previous > 0 && LATIN.test(edited[previous - 1])) previous -= 1;
    if (previous < start - 1) start = previous;
  }
  return edited.slice(start, end).join("");
}

/**
 * 一次跟踪的起点。inserted 是贴进去的原文。
 * before / after 还没定位到时是 null。
 */
export function beginWatch(inserted, anchor = null) {
  return {
    inserted,
    before: null,
    after: null,
    middle: null,
    stableFor: 0,
    elapsed: 0,
    done: false,
    candidate: null,
    alias: null,
    anchor,
    reason: null,
  };
}

/** 这些原因出现就立刻停，不再读输入框 */
const STOP = new Set(["secure", "skipped", "not_trusted", "unsupported", "gone", "changed", "focus_changed"]);

/**
 * 看一次输入框之后的新状态。dt 是距上次采样过了多久（毫秒）。
 * sample：{ text, reason, truncated }。reason 有值表示这次没拿到可用的正文。
 * 输入框被清空时，用上一次还含着这段的文字收尾（聊天软件发送后框是空的）。
 * 换了一框、或者这段对不上了，不拿最后一次的半截去猜。
 * @param {ReturnType<typeof beginWatch>} state
 * @param {{ text?: string, reason?: string | null, truncated?: boolean }} sample
 * @param {number} dt
 */
export function watchStep(state, sample, dt) {
  if (state.done) return state;
  const elapsed = state.elapsed + (Number.isFinite(dt) ? dt : 0);
  const base = { ...state, elapsed };
  const finish = (reason, candidate = null) => ({ ...base, done: true, reason, candidate });
  const reason = sample?.reason ?? null;
  if (STOP.has(reason)) return finish(reason);
  if (sample?.truncated) return finish("truncated");
  if (base.verified && reason !== null) return finish(reason);
  const fieldId = sample?.fieldId;
  const expectedField = base.fieldId ?? base.anchor?.fieldId;
  if (reason === null && expectedField && fieldId !== expectedField) {
    return finish("focus_changed");
  }
  const limit = 15_000;
  const idle = 1_200;

  if (base.before === null) {
    if (reason === null && typeof sample?.text === "string") {
      const span = locateSpan(sample.text, base.inserted);
      if (span.status === "one") {
        const anchor = base.anchor;
        const verified = Boolean(
          anchor && anchor.fieldId === fieldId && anchor.before === span.before && anchor.after === span.after,
        );
        return {
          ...base,
          anchor: null,
          fieldId,
          verified,
          before: span.before,
          after: span.after,
          middle: base.inserted,
          stableFor: 0,
        };
      }
      if (span.status === "ambiguous" || span.status === "reject") return finish(span.status);
    }
    return elapsed >= limit ? finish(reason ?? "unlocated") : base;
  }

  if (reason !== null || typeof sample?.text !== "string") {
    return elapsed >= limit ? finish(reason ?? "timeout") : base;
  }

  const { before, after } = base;
  const field = sample.text;
  // 空框是清空（聊天里发出去了）。前后文本来就是空时，空串仍然 startsWith("")，不能把它当成这段还在
  if (field === "") {
    const edited = base.middle ?? "";
    const candidate = substitutionCandidate(base.inserted, edited);
    return {
      ...finish("cleared", candidate),
      chinese: base.verified ? correctedChinese(base.inserted, edited) : null,
      name: base.verified ? correctedName(base.inserted, edited) : null,
    };
  }
  const holds =
    field.length >= before.length + after.length && field.startsWith(before) && (after === "" || field.endsWith(after));
  if (!holds) {
    return finish("lost");
  }
  const middle = field.slice(before.length, field.length - after.length);
  const stableFor = middle === base.middle ? base.stableFor + (Number.isFinite(dt) ? dt : 0) : 0;
  const candidate = substitutionCandidate(base.inserted, middle);
  const alias = base.verified && fieldId === base.fieldId ? substitutionPair(base.inserted, middle) : null;
  const name = base.verified && stableFor >= idle ? correctedName(base.inserted, middle) : null;
  const chinese = base.verified && stableFor >= idle ? correctedChinese(base.inserted, middle) : null;
  if ((candidate || alias || name || chinese) && stableFor >= idle)
    return { ...base, middle, stableFor, done: true, candidate, alias, name, chinese, reason: "idle" };
  if (elapsed >= limit) return { ...base, middle, stableFor, done: true, candidate: null, reason: "timeout" };
  return { ...base, middle, stableFor };
}
