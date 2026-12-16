import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { writeAtomic } from "./atomic-file.mjs";

export { replaceFile } from "./atomic-file.mjs";

import { LocalizedError, msg } from "../i18n/index.mjs";
import { normalizeAlias } from "../vocabulary/aliases.mjs";
import {
  decodeImport,
  MAX_IMPORT_BYTES,
  MAX_TERM_LENGTH,
  MAX_TERMS,
  normalizeTerm,
  parseTermList,
  termKey,
  termProblem,
} from "../vocabulary/terms.mjs";

// 用户的词典：只存在本机数据目录的 vocabulary.json 里，不上传到任何地方。每次听写时读出来，
// 按路线上每个模型的收法送过去（vocabulary/support.mjs）。后台应用和命令行用的是同一份文件和同一份代码。
//
//   { "terms": ["Claude Code", "埋点", …] }
//
// 先后就是词典页上的先后，也是送词的优先顺序（各家收的个数有上限）：新加的、导入的放在最前面。
// 手改文件也认：读的时候照样规整、去重，空的丢掉，开头带 BOM 也认。
//
// 写是原子的（先写临时文件再换上去）：听写时读不到写了一半的词典，写到一半断电也不会把它弄坏。
// 两个进程（后台应用和命令行）同时改的话后写的会盖掉先写的；不加跨进程的锁：改之前都重新读一遍，
// 撞上的窗口只有几毫秒，一个人用的词典碰不上。

const dismissedId = (key) => createHash("sha256").update(key).digest("hex");

// 来源只附着在仍由学习维护、写法没被人改过的词上。旧数据缺来源时保留原来的自动标记。
function learningSources(learned, sources) {
  if (!sources || typeof sources !== "object") return {};
  const known = {};
  for (const term of learned) {
    const id = dismissedId(termKey(term));
    if (["repeated", "corrected"].includes(sources[id])) known[id] = sources[id];
  }
  return known;
}

/** 读写文件出错时给人看的原因：常见的几种照这种语言说，别的给错误代码 */
const fileReason = (error) =>
  ["ENOENT", "EACCES", "EPERM", "EISDIR"].includes(error?.code)
    ? msg(`vocabulary.fileErrors.${error.code}`)
    : (error?.code ?? String(error?.message ?? error));

function writeVocabularyFile(file, data) {
  try {
    writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
  } catch (error) {
    throw new LocalizedError(msg("vocabulary.unwritable", { file, reason: fileReason(error) }), { cause: error });
  }
}

/** 独立于普通词典，旧版修改普通词时不会抹掉纠错设置。 */
export function openCorrections(file, { vocabulary, defaultEnabled = false }) {
  let cached = null;
  const noAliases = Object.freeze([]);
  function settingsOf(stored) {
    const aliases = [];
    if (Array.isArray(stored?.aliases)) {
      for (const entry of stored.aliases.slice(0, MAX_TERMS)) {
        const alias = normalizeAlias(entry?.from, entry?.to);
        if (alias) aliases.push(Object.freeze({ ...alias, enabled: entry.enabled !== false }));
      }
    }
    return Object.freeze({
      aliases: aliases.length ? Object.freeze(aliases) : noAliases,
      enabled: typeof stored?.enabled === "boolean" ? stored.enabled : defaultEnabled,
    });
  }

  const defaults = settingsOf(null);
  function read() {
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat) return defaults;
    const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    if (cached?.version === version) return cached.settings;
    let stored;
    try {
      stored = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      throw new LocalizedError(msg("vocabulary.malformed", { file }));
    }
    if (!Array.isArray(stored?.aliases) || typeof stored.enabled !== "boolean") {
      throw new LocalizedError(msg("vocabulary.malformed", { file }));
    }
    cached = { version, settings: settingsOf(stored) };
    return cached.settings;
  }

  function migrate() {
    const legacy = vocabulary.legacyCorrections();
    if (!legacy) return;
    if (!existsSync(file)) writeVocabularyFile(file, settingsOf(legacy));
    read();
    vocabulary.removeLegacyCorrections();
  }

  return {
    migrate,
    settings: read,
    enable(enabled) {
      migrate();
      const state = read();
      if ((enabled === true) !== state.enabled) writeVocabularyFile(file, { ...state, enabled: enabled === true });
    },
    save(from, to) {
      const alias = normalizeAlias(from, to);
      if (!alias) throw new LocalizedError(msg("vocabulary.aliases.invalid"));
      migrate();
      const state = read();
      if (state.aliases.some((entry) => entry.from === alias.from && entry.to === alias.to)) return;
      if (state.aliases.length >= MAX_TERMS) throw new LocalizedError(msg("vocabulary.full", { max: MAX_TERMS }));
      writeVocabularyFile(file, { ...state, aliases: [...state.aliases, { ...alias, enabled: true }] });
    },
    change(from, to, enabled) {
      migrate();
      const state = read();
      const match = (entry) => entry.from === from && entry.to === to;
      if (!state.aliases.some(match)) return;
      const aliases =
        enabled === null
          ? state.aliases.filter((entry) => !match(entry))
          : state.aliases.map((entry) => (match(entry) ? { ...entry, enabled: enabled === true } : entry));
      writeVocabularyFile(file, { ...state, aliases });
    },
  };
}

/**
 * @param {string} file 词典文件（storage/paths.mjs 的 vocabularyFile）
 */
export function openVocabulary(file) {
  // 这次运行内，已纠正的旧拼法不再靠听写重复自动加入。旧拼法只留摘要，
  // 关掉学习或移除新词即失效。主动加词、再次手改不受影响。
  const correctedSpellings = new Map();
  function rememberCorrection(stale, replacement) {
    if (!stale || stale === replacement) return;
    correctedSpellings.set(dismissedId(stale), replacement);
    if (correctedSpellings.size > 128) correctedSpellings.delete(correctedSpellings.keys().next().value);
  }
  /** 上次读到的：文件没变（修改时间和大小都一样）就不再读。自己写过之后记下写进去的 */
  let cached = null;
  const defaultLearning = { enabled: true, learned: [], dismissed: [], pending: [] };
  const empty = { terms: Object.freeze([]), legacy: null, learning: defaultLearning };

  /** @param {{ fresh?: boolean }} [options] fresh：不看缓存，改词典之前用，免得基于旧的内容写回去 */
  function read({ fresh = false } = {}) {
    if (!existsSync(file)) {
      cached = null;
      return empty;
    }
    const { ino, mtimeMs, size } = statSync(file);
    const version = `${ino}:${mtimeMs}:${size}`;
    if (!fresh && cached?.version === version) return cached;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      throw new LocalizedError(msg("vocabulary.unreadable", { file, reason: fileReason(error) }), { cause: error });
    }
    let stored;
    try {
      stored = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
    } catch (error) {
      // 不带 JSON 的报错原文：那里面有词典的内容，这句话会进日志
      throw new LocalizedError(msg("vocabulary.malformed", { file }), { cause: error });
    }
    if (!Array.isArray(stored?.terms) || stored.terms.some((term) => typeof term !== "string")) {
      throw new LocalizedError(msg("vocabulary.malformed", { file }));
    }
    const seen = new Set();
    const terms = [];
    for (const raw of stored.terms) {
      const term = normalizeTerm(raw);
      if (term === "" || seen.has(termKey(term))) continue;
      seen.add(termKey(term));
      terms.push(term);
    }
    const legacy =
      Object.hasOwn(stored, "aliases") || Object.hasOwn(stored, "aliasEnabled")
        ? { aliases: stored.aliases, enabled: stored.aliasEnabled === true }
        : null;
    const state = stored.learning;
    const strings = (values) => (Array.isArray(values) ? values.filter((v) => typeof v === "string") : []);
    const present = new Set(terms);
    const learned = [...new Set(strings(state?.learned).filter((term) => present.has(term)))];
    const learning = state
      ? {
          enabled: state.enabled !== false,
          learned,
          sources: learningSources(learned, state.sources),
          dismissed: strings(state.dismissed),
          pending: Array.isArray(state.pending)
            ? state.pending.filter((item) => typeof item?.term === "string" && [1, 2].includes(item.score)).slice(-128)
            : [],
        }
      : defaultLearning;
    cached = { version, terms: Object.freeze(terms), legacy, learning };
    return cached;
  }

  function write(terms, legacy = cached?.legacy ?? null, learning = cached?.learning ?? defaultLearning) {
    if (learning !== defaultLearning) {
      const present = new Set(terms.map(termKey));
      learning = {
        ...learning,
        sources: learningSources(learning.learned, learning.sources),
        pending: learning.pending.filter((item) => !present.has(termKey(item.term))),
      };
    }
    writeVocabularyFile(file, {
      terms,
      ...(learning !== defaultLearning && { learning }),
      ...(legacy && { aliases: legacy.aliases, aliasEnabled: legacy.enabled }),
    });
    if (correctedSpellings.size) {
      const present = new Set(terms.map(termKey));
      for (const [id, replacement] of correctedSpellings) {
        if (!present.has(replacement)) correctedSpellings.delete(id);
      }
    }
    cached = null;
  }

  /** 规整并检查一个要加进来的词：有问题照实说 */
  function checked(raw) {
    const term = normalizeTerm(raw);
    const problem = termProblem(term);
    if (problem) throw new LocalizedError(msg(`vocabulary.problems.${problem}`, { max: MAX_TERM_LENGTH }));
    return term;
  }

  const indexOf = (terms, term) => terms.findIndex((existing) => termKey(existing) === termKey(term));
  /** 还能加几个。手改文件可能超过上限：那就是 0，不是负数 */
  const roomOf = (terms) => Math.max(0, MAX_TERMS - terms.length);

  // 撤销时只恢复此次被删的词。期间新加入、改写的词和学习开关都以当前文件为准。
  function restoreRemoved(entries) {
    const { terms, legacy, learning } = read({ fresh: true });
    const ordered = [...terms];
    const learned = new Set(learning.learned.map(termKey));
    const sources = { ...learning.sources };
    const dismissed = new Set(learning.dismissed);
    const present = new Set(terms.map(termKey));
    const fresh = entries.filter(({ term }) => !present.has(termKey(term)));
    if (fresh.length > roomOf(terms)) {
      throw new LocalizedError(msg("vocabulary.tooMany", { max: MAX_TERMS, room: roomOf(terms), count: fresh.length }));
    }
    // 从后向前恢复，连续删掉的词也能以原来紧随其后的词为锚点。
    for (const { term, next, automatic, suppressed, source } of fresh.toReversed()) {
      const key = termKey(term);
      const at = next === undefined ? -1 : indexOf(ordered, next);
      ordered.splice(at === -1 ? ordered.length : at, 0, term);
      if (automatic) learned.add(key);
      if (source) sources[dismissedId(key)] = source;
      if (!suppressed) dismissed.delete(dismissedId(key));
    }
    if (fresh.length)
      write(ordered, legacy, {
        ...learning,
        sources,
        learned: ordered.filter((term) => learned.has(termKey(term))),
        dismissed: [...dismissed],
      });
    return fresh.length;
  }

  return {
    /** 词典里的词，按先后。文件坏了抛 LocalizedError，不当成空词典 */
    terms: () => read().terms,
    isDismissed: (term) => read().learning.dismissed.includes(dismissedId(termKey(term))),
    learning({ sources = false } = {}) {
      const { enabled, learned, sources: stored } = read().learning;
      const state = { enabled, learned: [...learned] };
      if (sources) {
        state.sources = Object.fromEntries(
          learned.map((term) => [term, stored?.[dismissedId(termKey(term))]]).filter(([, source]) => source),
        );
      }
      return state;
    },
    enableLearning(enabled) {
      if (typeof enabled !== "boolean") throw new TypeError("Expected boolean");
      const { terms, legacy, learning } = read({ fresh: true });
      write(terms, legacy, { ...learning, enabled, pending: enabled ? learning.pending : [] });
      if (!enabled) correctedSpellings.clear();
    },
    // 三次独立听写，或两次中文更正，或一次可信专名更正。普通听写不补足更正次数。
    observe(list, score = 1, correctedFrom = null) {
      if (!list.length || ![1, 2, 3].includes(score)) return 0;
      const { terms, legacy, learning } = read({ fresh: true });
      if (!learning.enabled) return 0;
      const sources = { ...learning.sources };
      const stale = score === 3 && list.length === 1 && correctedFrom ? termKey(correctedFrom) : null;
      if (score === 3 && list.length === 1) {
        const term = checked(list[0]);
        const previous = learning.learned.find((item) => termKey(item) === termKey(term));
        if (previous && term !== previous && terms.includes(previous)) {
          const respell = (items) => items.map((item) => (item === previous ? term : item));
          sources[dismissedId(termKey(term))] = "corrected";
          write(respell(terms), legacy, { ...learning, sources, learned: respell(learning.learned) });
          rememberCorrection(stale, termKey(term));
          return 1;
        }
      }
      if (roomOf(terms) === 0) return 0;
      const present = new Set(terms.map(termKey));
      const skip = new Set();
      const dismissed = new Set(learning.dismissed);
      const pending = new Map(learning.pending.map((item) => [termKey(item.term), item]));
      const added = [];
      // 已核实的专名纠正使旧拼法的被动累计失效。手动词、已学会的词和其他更正证据不动。
      let changed = Boolean(stale && !pending.get(stale)?.corrected && pending.delete(stale));
      for (const raw of list) {
        const term = checked(raw);
        const key = termKey(term);
        const id = dismissedId(key);
        if (present.has(key) || skip.has(key) || dismissed.has(id)) continue;
        if (score === 1 && present.has(correctedSpellings.get(id))) continue;
        skip.add(key);
        const previous = pending.get(key);
        if (score === 1 && previous?.corrected) continue;
        changed = true;
        pending.delete(key);
        if (score === 2 && !previous?.corrected) pending.set(key, { term, score, corrected: true });
        else if (score === 1 && previous?.score !== 2) pending.set(key, { term, score: previous ? 2 : 1 });
        else {
          added.push(term);
          sources[id] = score === 1 ? "repeated" : "corrected";
        }
        if (added.length === roomOf(terms)) break;
      }
      if (changed)
        write([...terms, ...added], legacy, {
          ...learning,
          sources,
          learned: [...learning.learned, ...added],
          pending: [...pending.values()].slice(-128),
        });
      if (stale) {
        const replacement = termKey(checked(list[0]));
        if (present.has(replacement) || added.length) rememberCorrection(stale, replacement);
      }
      return added.length;
    },
    legacyCorrections: () => read().legacy,
    removeLegacyCorrections() {
      const { legacy, terms } = read({ fresh: true });
      if (legacy) write(terms, null);
    },

    /**
     * 加一个词。手写和导入放在最前面（先送进模型的是这些）；
     * 从听写里确认来的放在最后，不挤掉人手排好的词。
     * @param {string} raw
     * @param {"start" | "end"} [position]
     * @returns {string} 规整后的写法
     */
    add(raw, position = "start") {
      const { terms } = read({ fresh: true });
      const term = checked(raw);
      const existing = indexOf(terms, term);
      if (existing !== -1) throw new LocalizedError(msg("vocabulary.duplicate", { term: terms[existing] }));
      if (roomOf(terms) === 0) throw new LocalizedError(msg("vocabulary.full", { max: MAX_TERMS }));
      write(position === "end" ? [...terms, term] : [term, ...terms]);
      return term;
    },

    /** 改一个词，位置不变。只改大小写也算改。@returns 规整后的写法 */
    update(previous, raw, { exact = false } = {}) {
      const { terms } = read({ fresh: true });
      const at = indexOf(terms, previous);
      if (at === -1) throw new LocalizedError(msg("vocabulary.notFound", { term: previous }));
      if (exact && terms[at] !== previous) throw new LocalizedError(msg("vocabulary.unchanged"));
      const term = checked(raw);
      const clash = indexOf(terms, term);
      if (clash !== -1 && clash !== at) throw new LocalizedError(msg("vocabulary.duplicate", { term: terms[clash] }));
      const { learning, legacy } = cached;
      const oldKey = termKey(terms[at]);
      const next = terms.map((existing, i) => (i === at ? term : existing));
      write(next, legacy, {
        ...learning,
        learned: learning.learned.filter((item) => termKey(item) !== oldKey),
        dismissed:
          oldKey === termKey(term) ? learning.dismissed : [...new Set([...learning.dismissed, dismissedId(oldKey)])],
      });
      return term;
    },

    /**
     * 删掉这几个词（大小写不论）
     * @returns {{ removed: number, missing: string[], undo?: () => number }} 页面可额外保留短时撤销动作
     */
    remove(list, { undoable = false } = {}) {
      const { terms, learning, legacy } = read({ fresh: true });
      const present = new Set(terms.map(termKey));
      const missing = list.filter((term) => !present.has(termKey(normalizeTerm(term))));
      const gone = new Set(list.map((term) => termKey(normalizeTerm(term))));
      const kept = terms.filter((term) => !gone.has(termKey(term)));
      let undo;
      if (kept.length !== terms.length) {
        if (undoable) {
          const learned = new Set(learning.learned.map(termKey));
          const suppressed = new Set(learning.dismissed);
          const entries = [];
          for (const [index, term] of terms.entries()) {
            const key = termKey(term);
            if (gone.has(key))
              entries.push({
                term,
                next: terms[index + 1],
                automatic: learned.has(key),
                source: learning.sources?.[dismissedId(key)],
                suppressed: suppressed.has(dismissedId(key)),
              });
          }
          undo = () => restoreRemoved(entries);
        }
        write(kept, legacy, {
          ...learning,
          learned: learning.learned.filter((item) => !gone.has(termKey(item))),
          dismissed: [
            ...new Set([
              ...learning.dismissed,
              ...terms
                .map(termKey)
                .filter((key) => gone.has(key))
                .map(dismissedId),
            ]),
          ],
          pending: learning.pending.filter((item) => !gone.has(termKey(item.term))),
        });
      }
      return { removed: terms.length - kept.length, missing, ...(undo && { undo }) };
    },

    /**
     * 导入前先看看：文件里有哪些词能加，已在词典里的、文件里自己重复的、无效的各几个，词典还能放几个
     * @param {string} text 导入的文件内容（一列的 CSV，或一行一个词）
     */
    preview(text) {
      const { terms } = read();
      const parsed = parseTermList(text);
      const fresh = parsed.terms.filter((term) => indexOf(terms, term) === -1);
      return {
        terms: fresh,
        existing: parsed.terms.length - fresh.length,
        duplicates: parsed.duplicates,
        invalid: parsed.invalid,
        room: roomOf(terms),
      };
    },

    /**
     * 导入预览过的词，按给的先后加在最前面。这期间又有了的跳过；放不下就整批不导，说清还能加几个
     * @param {readonly string[]} list
     * @returns {number} 加了几个
     */
    importTerms(list) {
      const { terms } = read({ fresh: true });
      const seen = new Set(terms.map(termKey));
      const fresh = [];
      for (const raw of list) {
        const term = checked(raw);
        if (seen.has(termKey(term))) continue;
        seen.add(termKey(term));
        fresh.push(term);
      }
      if (fresh.length > roomOf(terms)) {
        throw new LocalizedError(
          msg("vocabulary.tooMany", { max: MAX_TERMS, room: roomOf(terms), count: fresh.length }),
        );
      }
      if (fresh.length > 0) write([...fresh, ...terms]);
      return fresh.length;
    },
  };
}

/**
 * 读要导入的文件：最多读 MAX_IMPORT_BYTES，多了就停（管道、命名管道没有大小，不能只看 stat），按编码解成文字。
 * 读不出、太大、不是文本都抛 LocalizedError，说清是哪个文件
 * @param {string} path
 * @returns {Promise<string>}
 */
export async function readImportFile(path) {
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) {
      total += chunk.length;
      if (total > MAX_IMPORT_BYTES) {
        throw new LocalizedError(msg("vocabulary.fileTooLarge", { max: MAX_IMPORT_BYTES / 1024 / 1024 }));
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof LocalizedError) throw error;
    throw new LocalizedError(msg("vocabulary.importUnreadable", { file: path, reason: fileReason(error) }), {
      cause: error,
    });
  }
  const text = decodeImport(Buffer.concat(chunks));
  if (text === null) throw new LocalizedError(msg("vocabulary.notText", { file: path }));
  return text;
}
