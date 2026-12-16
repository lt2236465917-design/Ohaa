// 听写贴进去之后，只从「刚贴上的那一段」里学词。
// 整框内容不上传、不进日志。读不到这段、这段出现不止一次、改动不是很短的一处替换，都不产生候选。
// 候选由调用方拿去给人确认；这里不写词典。

import { normalizeAlias } from "./aliases.mjs";
import { chineseTermCandidate, correctedChinese, correctedName, nonTermEdit, numberedNameEdit } from "./discover.mjs";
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
 * 英文会把改动扩到相邻的单词。中文优先用两侧没改过的动词、助词或引号确定词界。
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
  // 只改了数字时不提示加词。带口述尾数的名称另走核实过的专名纠正流程。
  if (/[\d零〇一二两三四五六七八九十]$/u.test(removed.trim()) && /^\d+$/u.test(added.trim())) return null;
  const cjk = charsOf(added).some((char) => HAN.test(char));
  const raw = cjk ? cjkTerm(after, prefix, added, removed) : expandLatin(after, prefix, addedLen);
  const term = normalizeTerm(raw);
  const length = charsOf(term).length;
  if (termProblem(term) || length < MIN_TERM || length > (cjk ? MAX_CJK_TERM : MAX_LATIN_TERM)) return null;
  if (!HAS_WORD.test(term) || (cjk ? !chineseTermCandidate(term, removed, added) : nonTermEdit(term))) return null;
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
  const numbered = numberedNameEdit(original, edited, suffix);
  if (numbered) return numbered;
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
  if (!pair || nonTermEdit(pair.from) || nonTermEdit(pair.to)) return null;
  // 本次换了金额、编号或型号，不代表今后每次都要换。已有的显式型号映射不受影响。
  const numbers = (term) => term.match(/\d+(?:\.\d+)*/gu)?.join("|");
  if (numbers(pair.from) !== numbers(pair.to)) return null;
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

// “这个”“那份”引出的是下一个宾语，不能连到前面的动词上组成候选。
const DEMONSTRATIVE = /[这這那](?:些|[么麼]多|[一几幾]?[个個份本张張道次件条條段篇页頁项項批组組类類种種])/u;

// 改了词尾时，单看差集会把后一个词的“的”借进来。只在同一对未改动的边界里还原全名。
// 这条路径只负责弹出确认提示，不给自动学习增加证据。
const QUOTES = { "“": "”", "「": "」", "《": "》" };

function boundedCjk(left, right, added, removed) {
  // 先找完整动词，避免把“正在打开”里的“在”当成名称开头。引号要成对，方位词只配“在”。
  const start =
    left.match(
      /([“「《]|查[询詢找看]?|搜(?:索)?|打开|打開|安[装裝]|下[载載]|联系|聯絡|登[录錄]|[访訪][问問]|叫作|叫做|名[为為])(?:一下|了)?[ \t]*([\d\p{Script=Han}]{0,7})$/u,
    ) ??
    left.match(
      /((?<![现現])在|(?<![费費应應作占信调調])用|把|看|(?<![可所])以)(?:一下|了)?[ \t]*([\d\p{Script=Han}]{0,7})$/u,
    );
  if (!start) return null;
  const [, cue, head] = start;
  let end;
  if (QUOTES[cue]) {
    end = right.match(/^([\d\p{Script=Han}]{0,7})[ \t]*([”」》])/u);
    if (end?.[2] !== QUOTES[cue]) return "";
  } else if (cue === "在") {
    end = right.match(/^([\d\p{Script=Han}]{0,7})[ \t]*(?=[里裡上](?!班|午|学|學|课|課)|作[为為]|用作)/u);
  } else if (cue === "以") {
    end = right.match(/^([\d\p{Script=Han}]{0,7}?)[ \t]*(?=的?(?:身份|名[义義]|角色))/u);
  } else {
    end = right.match(
      /^([\d\p{Script=Han}]{0,7}?)[ \t]*(?=的|开会|開會|确认|確認|沟通|溝通|做|改|[来來](?=做|写|寫|整理|查|验证|驗證)|[加放移拉搬带帶][进入進到出回]|发给|發給|整理|同步|记录|記錄|[，。！？,!?])/u,
    );
  }
  if (!end) return "";
  if (!/^[\d\p{Script=Han}]+$/u.test(removed) || !/^[\d\p{Script=Han}]+$/u.test(added)) return "";
  const term = head + added + end[1];
  if (DEMONSTRATIVE.test(term) || /[的了]|一下|然后|然後/u.test(term)) return "";
  // “把…里的文件发给我”中的方位词修饰文件，不属于前面的名称。
  if (
    (cue === "把" || cue === "用") &&
    /[里裡上](?:面)?$/u.test(end[1]) &&
    right.slice(end[0].length).startsWith("的")
  ) {
    if (nonTermEdit(term)) return "";
    return term.replace(/^(.{2,})[里裡上](?:面)?$/u, "$1");
  }
  return term;
}

let wordSegmenter;
function cjkTerm(edited, prefix, added, removed) {
  const term = added.trim();
  if (!removed.trim() || DEMONSTRATIVE.test(term)) return "";
  const end = prefix + charsOf(added).length;
  const left = edited.slice(Math.max(0, prefix - MAX_CJK_TERM - 5), prefix).join("");
  const right = edited.slice(end, end + MAX_CJK_TERM + 2).join("");
  const bounded = boundedCjk(left, right, added, removed);
  if (bounded !== null) return bounded;
  if (charsOf(term).length >= MIN_TERM) return term;
  if (DEMONSTRATIVE.exec(edited.slice(end, end + 3).join(""))?.index === 0) return "";
  // 没有明确词界时，优先用分词结果。不要从后一个完整词组拆出第一个字。
  wordSegmenter ??= new Intl.Segmenter("zh", { granularity: "word" });
  const words = wordSegmenter.segment(left + added + right);
  const current = words.containing(left.length);
  if (current?.isWordLike && charsOf(current.segment).length >= MIN_TERM) return current.segment;
  const next = words.containing(left.length + added.length);
  return next?.isWordLike && charsOf(next.segment).length === 1 && HAN.test(next.segment) ? term + next.segment : "";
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

// 差集和整句两种判断必须指向完全相同的词，才允许累计。手动确认不因此变成自动学习。
function verifiedChinese(state, edited, candidate) {
  if (!state.verified || !candidate) return null;
  return correctedChinese(state.inserted, edited) === candidate ? candidate : null;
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
      chinese: verifiedChinese(base, edited, candidate),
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
  const chinese = stableFor >= idle ? verifiedChinese(base, middle, candidate) : null;
  if ((candidate || alias || name || chinese) && stableFor >= idle)
    return { ...base, middle, stableFor, done: true, candidate, alias, name, chinese, reason: "idle" };
  if (elapsed >= limit) return { ...base, middle, stableFor, done: true, candidate: null, reason: "timeout" };
  return { ...base, middle, stableFor };
}
