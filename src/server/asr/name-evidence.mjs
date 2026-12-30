import { readFile } from "node:fs/promises";
import { pinyin } from "pinyin-pro";

// 只比较独立的英文名称。文件名、网址、参数、型号和缩写都有自己的拼写依据。
const WORD = /(?<![\p{Script=Latin}\d_./@+#-])[a-z]{3,24}(?![\p{Script=Latin}\d_/@+#-]|\.\w)/giu;
// 润色阶段还要留住短词和缩写的原始拼写，不把缩写当成连读名称送去复听。
const WRITTEN = /(?<![\p{Script=Latin}\d_./@+#-])[a-z]{2,}(?![\p{Script=Latin}\d_/@+#-]|\.\w)/giu;
const isName = (s) => /^[a-z]{3,24}$/i.test(s) && /[a-z]/.test(s);
const han = (s) => /^\p{Script=Han}{2,6}$/u.test(s);

const phoneticLetters = (latin) =>
  latin
    .replace(/ph/g, "f")
    .replace(/ck|c(?=[aou]|$)/g, "k")
    .replace(/([a-z])\1+/g, "$1");

// 音译只用来核对候选，不用来改写普通中文。略去重复字母、元音后的弱 r 和常见同音拼写。
function sound(word) {
  // 直接查汉字读音，避免不同系统的排序规则把相邻音节错分到同一区间。
  const latin = han(word)
    ? pinyin(word, { toneType: "none", v: true }).replace(/ou\b/g, "o").replace(/uo\b/g, "o").replaceAll(" ", "")
    : word;
  return phoneticLetters(latin.toLowerCase().replace(/([aeiou])r(?=[bcdfghjklmnpqrstvwxyz])/g, "$1"));
}

// 省略或替换一个音；很短的词至少要两端吻合，不能仅靠一个相同的首字母。
function neighbors(a, b) {
  if (a === b || Math.min(a.length, b.length) < 3 || Math.abs(a.length - b.length) > 1) return false;
  if (Math.min(a.length, b.length) < 5 && (a[0] !== b[0] || a.at(-1) !== b.at(-1))) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

// 复合名称可能只有后一段不同。两个位置不同只用于筛查；替换仍要求独立解码
// 给出相同的词首、词尾和分段，或在两个候选之间互相印证。
function closeSpelling(a, b) {
  if (a.length < 5 || a.length !== b.length || a[0] !== b[0] || a.at(-1) !== b.at(-1)) return false;
  let count = 0;
  for (let j = 1; j < a.length - 1; j++) if (a[j] !== b[j] && ++count > 2) return false;
  return count > 0;
}
const compound = (s) => s.match(/^[A-Z]?[a-z]{2,}(?=[A-Z][a-z]+$)/)?.[0]?.toLowerCase();
function independentSpelling(a, b) {
  // 两边都有独立英文拼写时，首音或尾音的差别也有意义。
  // 音译和残缺的缩写仍按更严格的读音条件核对。
  if (isName(a) && isName(b) && a.length === b.length && a.length >= 4) {
    const x = a.toLowerCase(),
      y = b.toLowerCase();
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    if (i < x.length && x.slice(i + 1) === y.slice(i + 1) && sound(a) !== sound(b)) return true;
  }
  return (
    neighbors(sound(a), sound(b)) ||
    (Boolean(compound(a)) && compound(a) === compound(b) && closeSpelling(a.toLowerCase(), b.toLowerCase()))
  );
}

// 系统词表只用于核对已有读音，不能把它喂给语音识别或润色模型。
// 按首字母延迟建索引。多个拼法共用同一读音、系统没有词表时都不猜。绝不回填个人词典。
let lexicon;
const initials = new Map();
async function systemSpelling(key) {
  if (process.platform !== "darwin" || !/^[a-z]{3,14}$/.test(key)) return null;
  const first = key[0];
  if (!initials.has(first)) {
    lexicon ??= readFile("/usr/share/dict/words", "utf8").catch(() => "");
    const words = await lexicon;
    const index = new Map();
    const letters = { k: "kc", f: "fp" }[first] ?? first;
    for (const [word] of words.matchAll(new RegExp(`^[${letters}${letters.toUpperCase()}][a-z]{3,15}$`, "gm"))) {
      const k = sound(word);
      if (!index.has(k)) index.set(k, word);
      else if (index.get(k)?.toLowerCase() !== word.toLowerCase()) index.set(k, null);
    }
    initials.set(first, index);
  }
  return initials.get(first).get(key) ?? null;
}

function bySound(key, terms) {
  const matches = terms.filter((t) => isName(t) && sound(t) === key);
  // 有多个同音写法时不能借系统词表替用户二选一。
  return matches.length > 1 ? null : matches[0];
}

async function spelling(key, terms) {
  const known = bySound(key, terms);
  return known === undefined ? systemSpelling(key) : known;
}

// 复听时不能为了纠正一处专名连带接受别处的修改。只取左右能对齐的那个词。
export async function nameConflict(text, terms) {
  // 只对成对的、近似词典名称的音译做核对。普通中文叠词不能直接按拼音改成英文。
  const repeated = text.match(/^(\p{Script=Han}{2,5})[，、,\s]?\1[。.]?$/u);
  if (repeated) {
    const key = sound(repeated[1]);
    const candidates = terms.filter((t) => isName(t) && neighbors(key, sound(t)));
    return candidates.length === 1 ? { repeated: key, term: candidates[0] } : null;
  }
  if (!/[a-z]{3}/i.test(text)) return null;
  const names = terms.filter(isName);
  if (!names.length) return null;
  const standalone = /^[a-z]{3,24}[。.]?$/i.test(text);
  const mentions = mentionsOf(text);
  if (mentions && sound(mentions[0][1]) === sound(mentions[1][1]) && bySound(sound(mentions[0][1]), names))
    return { mentions };
  let found;
  for (const m of text.matchAll(WORD)) {
    const word = m[0],
      key = word.toLowerCase();
    const exact = names.find((t) => t.toLowerCase() === key);
    const upper = /^[A-Z]+$/.test(word);
    const abbreviated = !exact && upper && !terms.some((t) => t.toLowerCase() === key) && bySound(sound(word), names);
    const near =
      !exact && !abbreviated && standalone && !upper ? names.filter((t) => closeSpelling(key, t.toLowerCase())) : [];
    const term = exact || abbreviated || (near.length === 1 && near[0]);
    if (!term) continue;
    const irregular = !exact || (word !== term && /^[A-Z]{2,}[a-z]+$/.test(word));
    const rival = names.some((t) => t !== term && independentSpelling(t, term));
    // 完整句中词典与通用英文拼写一致，且没有其他冲突，省去复听。
    if (!irregular && !rival && !compound(term)) {
      const lower = /^[a-z]+$/.test(term);
      if (!standalone && lower && word === term) continue;
      if ((!standalone || lower) && (await systemSpelling(sound(term)))?.toLowerCase() === key) continue;
    }
    if (found) return null;
    found = { word, index: m.index, term, irregular, partial: near.length === 1 };
  }
  if (
    found &&
    [...text.matchAll(WORD)].filter(([w]) => terms.some((t) => t.toLowerCase() === w.toLowerCase())).length >= 3
  )
    return null;
  return found;
}

const aligned = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

// 只核对两边都有中文定位的英文实词。已命中的词条、短缩写、标识符和网址不参与。
const EMBEDDED = /(\p{Script=Han}{2,4})\s*([A-Za-z]{6,24})(?=\s*的?(\p{Script=Han}{2,4}))/gu;
const consonants = (word) =>
  phoneticLetters(word.toLowerCase())
    .replace(/[aeiouy]/g, "")
    .replace(/d/g, "t");
export function mixedName(text, terms) {
  if (!/[a-z]{6}/i.test(text)) return null;
  let found;
  for (const m of text.matchAll(EMBEDDED)) {
    const [, left, word, right] = m;
    const syllabic = /^[A-Z]+$/.test(word) && /[AEIOU][^AEIOU]+[AEIOU]/.test(word);
    if ((!syllabic && !/^[A-Z]?[a-z]+$/.test(word)) || consonants(word).length < 4) continue;
    const key = word.toLowerCase();
    const matchesTerm = (term) =>
      term
        .toLowerCase()
        .split(/[^a-z]+/)
        .includes(key);
    if (terms.some(matchesTerm)) continue;
    if (found) return null;
    found = { left, word, right, position: (m.index + m[0].length - word.length / 2) / text.length };
  }
  return found;
}

function similarPronunciation(word, next) {
  const a = consonants(word);
  const b = consonants(next);
  // 大写连读也可能是逐字母念的缩写。要求起音相同，原辅音全部按顺序出现。
  if (/^[A-Z]+$/.test(word)) {
    if (!sound(next).startsWith(sound(word).slice(0, 3)) || b.length > a.length + 2) return false;
    let i = 0;
    for (const letter of b) if (letter === a[i]) i++;
    return i === a.length;
  }
  // 起始辅音一致，至少四处辅音顺序相同，每边至多漏一个。
  if (a.slice(0, 2) !== b.slice(0, 2)) return false;
  const omissions = (key) => [key, ...Array.from(key, (_, i) => key.slice(0, i) + key.slice(i + 1))];
  const keys = omissions(a);
  return omissions(b).some((s) => s.length >= 4 && keys.includes(s));
}

// 两边必须定位到同一处，复听给出明确的专名写法。只移植这个词，不采用复听的其余改写。
export function restoreMixedName(text, second, { left, word, right }) {
  const matches = (line) => [...line.matchAll(EMBEDDED)].filter((m) => m[1] === left && m[3] === right);
  const source = matches(text);
  const target = matches(second);
  if (source.length !== 1 || target.length !== 1 || source[0][2] !== word) return text;
  const next = target[0][2];
  if (!/^[A-Z][a-z]/.test(next)) return text;
  const a = word.toLowerCase(),
    b = next.toLowerCase();
  if (a.startsWith(b) || b.startsWith(a)) return text;
  if (!similarPronunciation(word, next)) return text;
  const end = source[0].index + source[0][0].length;
  return text.slice(0, end - word.length) + next + text.slice(end);
}

// 复听只给出了音译或连读的字母。保留原片段作退路，近似音标仅供已有的
// 整理请求尝试拼写。不能用它生成本地替换，更不能把推测写回个人词典。
function pronunciation(token, alone) {
  if (!han(token) && !/^[A-Z]{3,}$/.test(token)) return null;
  const key = sound(token);
  if (!/^[a-z]{3,24}$/.test(key) || !/[aeiou][^aeiou]+[aeiou]/.test(key)) return null;
  const vowels = { a: "ɑː", e: "ɛ", i: "iː", o: "ɔː", u: "uː", ai: "aɪ", ei: "eɪ", ao: "aʊ", ou: "oʊ" };
  const phones = key
    .replace(/ch/g, "tʃ")
    .replace(/sh/g, "ʃ")
    .replace(/ng/g, "ŋ")
    .replace(/a$/, "ə")
    .replace(/ai|ei|ao|ou|[aeiou]/, (vowel) => vowels[vowel]);
  return { token, key, phones: `ˈ${phones}`, alone };
}

export async function checkedName(first, second, conflict, terms) {
  const { word, index, term, partial, repeated, mentions } = conflict;
  if (mentions) {
    const neutral = mentionsOf(second);
    if (!neutral?.some((m) => sound(m[1]) === sound(mentions[0][1]))) return null;
    const corrected = await distinctNames(first, terms, neutral);
    return corrected.text === first ? null : corrected;
  }
  if (repeated) {
    const word = second.match(/^([a-z]{4,20})[，、,\s]+\1[。.]?$/i)?.[1];
    return word && independentSpelling(word, term) && neighbors(sound(word), repeated) ? { text: second } : null;
  }
  const before = first.slice(0, index),
    after = first.slice(index + word.length);
  const left = aligned(before),
    right = aligned(after).slice(0, 6);
  const positions = [...second.matchAll(WORD)].filter(
    (m) =>
      aligned(second.slice(0, m.index)) === left &&
      (right
        ? aligned(second.slice(m.index + m[0].length)).startsWith(right)
        : !aligned(second.slice(m.index + m[0].length))),
  );
  let actual = positions.length === 1 ? positions[0][0] : null;
  if (!actual && !left && !right) actual = second.match(/^(\p{Script=Han}{2,6})[。.?!！？]?$/u)?.[1];
  if (!actual && left.length + right.length >= 3) {
    // 句中连续的中文没有词界，只有前后全文对齐时才能定位那一小段音译。
    const line = aligned(second);
    const suffix = aligned(after);
    if (line.startsWith(left) && line.endsWith(suffix)) {
      const middle = line.slice(left.length, line.length - suffix.length);
      if (han(middle)) actual = middle;
    }
    // 复听会把专名拆成几个字母和紧随的音译。另一处英文也在变化时，不能
    // 要求整句相同。只认左右对齐、读音唯一命中词典、且首轮已存疑的那一处。
    if (!actual && conflict.irregular && left.length >= 2 && right.length >= 3 && line.startsWith(left)) {
      const tail = line.slice(left.length);
      const end = tail.indexOf(right);
      if (end > 0 && end === tail.lastIndexOf(right)) {
        const match = tail.slice(0, end).match(/^([a-z]{1,3})(\p{Script=Han}{1,3})$/u);
        if (match) {
          const letters = match[1] + pinyin(match[2], { toneType: "none", v: true }).replaceAll(" ", "");
          actual = bySound(sound(letters), terms);
        }
      }
    }
  }
  if (!actual || actual.toLowerCase() === word.toLowerCase()) return null;
  if (!independentSpelling(actual, term) || (partial && !independentSpelling(word, actual))) return null;
  const key = sound(actual);
  const exact = terms.find((t) => t.toLowerCase() === actual.toLowerCase());
  let next = exact;
  if (!next && (han(actual) || /^[A-Z]{3,}$/.test(actual))) next = await spelling(key, terms);
  const hint = !next && pronunciation(actual, !left && !right);
  if (!next && !hint && !conflict.irregular && (han(actual) || /^[A-Z]+$/.test(actual))) return null;
  return { text: before + (next ?? actual) + after, ...(hint && { pronunciation: hint }) };
}

export async function spokenName(text, term, terms) {
  const m = text.match(/^(\p{Script=Han}{2,6})[。.]?$/u);
  if (!m || !terms.some((t) => isName(t) && t.toLowerCase() === term.toLowerCase())) return { text };
  const k = sound(m[1]);
  if (!neighbors(k, sound(term))) return { text };
  const known = await spelling(k, terms);
  return known ? { text: known } : { text, pronunciation: pronunciation(m[1], true) };
}

// 明确在比较两种读法时才处理句中的音译。两处都要有界，必须有一处完整对应已有名称，
// 另一处查不到时保留它自己的读音。两处之外的文字、改口和标点原样保留。
const MENTION =
  /(?:读作?|念作?|叫做?|说的是|输入的是|听成|写成|变成|打成|识别[成为]|转[录写]成|拼成|认[成为])\s*[“‘「"]?(\p{Script=Han}{2,6}?|[A-Za-z]{3,24})(?=的?(?:[”’」"。，、,！？?!\s]|$))/gu;
function mentionsOf(text) {
  if (!/成|为/u.test(text)) return null;
  const pair = [...text.matchAll(MENTION)];
  return pair.length === 2 ? pair : null;
}
function withNames(text, pair, names) {
  for (let i = 1; i >= 0; i--) {
    if (pair[i][1] === names[i]) continue;
    const m = pair[i],
      end = m.index + m[0].length;
    const prefix = text.slice(0, end - m[1].length),
      suffix = text.slice(end);
    text =
      prefix +
      (!han(names[i]) && /\p{Script=Han}$/u.test(prefix) ? " " : "") +
      names[i] +
      (!han(names[i]) && /^\p{Script=Han}/u.test(suffix) ? " " : "") +
      suffix;
  }
  return text;
}

export async function distinctNames(text, terms, neutral) {
  const pair = mentionsOf(text);
  if (!pair || (!neutral && !pair.some((m) => han(m[1])))) return { text };
  const tokens = (neutral ?? pair).map(([, token]) => token);
  const keys = tokens.map(sound);
  if (!neighbors(...keys)) return { text };
  const names = keys.map((k) => bySound(k, terms));
  if (!names.some(Boolean) || names.includes(null)) return { text };
  const index = names.indexOf(undefined);
  if (index < 0) return { text: withNames(text, pair, names) };
  const token = tokens[index];
  const known = isName(token) ? token : await systemSpelling(keys[index]);
  names[index] = known ?? token;
  const result = { text: withNames(text, pair, names) };
  // 对比句中已有依据的名字留在本地。另一处独立求拼写，防止两个读音互相干扰。
  const hint = !known && pronunciation(token, true);
  if (hint) result.pronunciation = { ...hint, index };
  return result;
}

export function fillMention(text, hint, word) {
  const pair = mentionsOf(text);
  if (pair?.[hint.index]?.[1] !== hint.token) return text;
  const names = pair.map((m) => m[1]);
  names[hint.index] = word.trim().replace(/[。.]$/u, "");
  return withNames(text, pair, names);
}

// 单纯漏字母仍让词典补全。无提示复听已明确推翻的热词另行排除。
function distinctSpelling(word, term) {
  if (word.length === term.length && word.length <= 4 && /^[A-Z]{2,4}$/.test(word)) return sound(word) !== sound(term);
  if (word.length === 2 && term.length === 2)
    return /^[A-Z]/.test(word) && /^[A-Z]/.test(term) && sound(word) !== sound(term);
  if (word.length + 1 === term.length) {
    const key = word.toLowerCase(),
      full = term.toLowerCase();
    if ([...full].some((_, i) => full.slice(0, i) + full.slice(i + 1) === key)) return false;
  }
  return independentSpelling(word, term);
}

// 只从当前请求撤掉与录音里清楚拼出的英文相冲突的提示。两词都出现时仍允许各自纠正大小写。
export function polishVocabulary(text, terms, rejected, hint) {
  if (!terms.length) return terms;
  // 未定拼写没有相应的词典项。只在这一句撤掉没有原文依据的提示，
  // 对比句只送独立的未知片段，已知名字不进入这次请求。
  if (hint) {
    if (hint.alone) return [];
    const line = aligned(text);
    return terms.filter((term) => line.includes(aligned(term)));
  }
  const tokens = [...text.matchAll(WORD)].map(([w]) => w);
  const clear = tokens.filter((word) => isName(word) && (word.length >= 4 || /[A-Z]/.test(word)));
  if (!rejected && !clear.length) return terms;
  return terms.filter((term) => {
    if (tokens.some((w) => w.toLowerCase() === term.toLowerCase())) return true;
    if (term.toLowerCase() === rejected?.toLowerCase()) return false;
    if (!isName(term)) return true;
    return !clear.some((x) => distinctSpelling(x, term));
  });
}

// 近似音标是给整理器的线索。返回的拼写还要独立对照原始音节。
// 单词不能扩成句子，两个不同的词也不能被合并、互换或只留下一个。
export function preservesPronunciation(text, hint) {
  const accepts = (word) => Boolean(word && /^[a-z]{3,24}$/i.test(word) && sound(word) === hint.key);
  if (hint.alone) return accepts(text.trim().replace(/[。.]$/u, ""));
  return [...text.matchAll(WORD)].some(([word]) => accepts(word));
}

// 词典或窗口词把另一个已说清的英文名称覆盖掉时，守住原来的词。不要还原口头改口。
export function lostDistinctName(original, polished, terms) {
  if (!terms.length || !/[a-z]{2}/i.test(polished)) return false;
  const single = original.match(/^(\p{Script=Han}{2,6})[。.]?$/u);
  if (single && isName(polished) && terms.some((t) => t.toLowerCase() === polished.toLowerCase()))
    return neighbors(sound(single[1]), sound(polished));
  if (!/[a-z]{2}/i.test(original)) return false;
  const names = new Set(terms.filter((t) => /^[a-z]{2,}$/i.test(t)).map((t) => t.toLowerCase()));
  const first = [...original.matchAll(WRITTEN)].map(([w]) => w);
  const final = [...polished.matchAll(WRITTEN)].map(([w]) => w);
  // 删除语气词、重复和改口可能改变英文词数。只有原词消失且词典词新出现
  // 才算替换，不能因为同句确实出现过两个名字就把它们合并。
  if (first.length !== final.length) {
    if (/不对|说错|更正|改[成为]|应该是|我是说|不是|\b(?:i mean|sorry|rather)\b/iu.test(original)) return false;
    const was = new Set(first.map((w) => w.toLowerCase()));
    const now = new Set(final.map((w) => w.toLowerCase()));
    const added = final.filter((w) => names.has(w.toLowerCase()) && !was.has(w.toLowerCase()));
    return (
      added.length > 0 &&
      first.some((w) => isName(w) && !now.has(w.toLowerCase()) && added.some((v) => distinctSpelling(w, v)))
    );
  }
  return first.some(
    (w, i) =>
      (w.length >= 4 || /^[A-Z]/.test(w)) &&
      !final.some((t) => t.toLowerCase() === w.toLowerCase()) &&
      names.has(final[i].toLowerCase()) &&
      distinctSpelling(w, final[i]),
  );
}

// 只在本机小模型上使用。先从不含词表的原句取证，再让同一模型复核
// 少量候选。即使复核改了主语、数字或整句，也只能采纳原位置的拼写。
export function localSpellings(text, terms) {
  const byKey = new Map();
  const byWord = new Map();
  function add(map, key, term) {
    map.set(key, map.has(key) && map.get(key) !== term ? null : term);
  }
  for (const term of terms) {
    if (/^[a-z]{2,24}$/i.test(term)) add(byWord, term.toLowerCase(), term);
    if (isName(term) || han(term)) add(byKey, sound(term), term);
  }

  const matches = [];
  function consider(word, index, key) {
    const literal = byWord.get(word.toLowerCase());
    if (literal !== undefined) {
      if (literal && literal !== word) matches.push({ index, word, term: literal, literal: true });
      return;
    }
    // 拼出来的英文、网址、程序标识符不做近音替换。仅音译或全大写连读可能需要复核。
    if (key.length < 3 || (!han(word) && !/^[A-Z]{3,}$/.test(word))) return;
    let term = byKey.get(key);
    const before = text.slice(Math.max(0, index - 10), index).trimEnd();
    const after = text.slice(index + word.length, index + word.length + 14).trimStart();
    if (
      term === undefined &&
      han(word) &&
      (/(?:读作?|叫做?|识别[成为]|听成|写成|转[录写]成|名为)[“"「]?$/u.test(before) ||
        /^(?:这个|那个|这款|那款)(?:项目|产品|应用|软件|模型|平台|工具|品牌)/u.test(after))
    ) {
      // 音译可能多出一个介音或韵尾。只有专名语境且辅音完全一致才能复核。
      const choices = new Set();
      for (let i = 1; i < key.length; i++) {
        if (!/[iuy]/.test(key[i])) continue;
        const other = byKey.get(key.slice(0, i) + key.slice(i + 1));
        if (other !== undefined) choices.add(other);
      }
      if (choices.size === 1) term = [...choices][0];
    }
    if (term && term !== word && (han(word) || isName(term))) matches.push({ index, word, term });
  }
  if (byKey.size || byWord.size) {
    for (const m of text.matchAll(WRITTEN)) consider(m[0], m.index, sound(m[0]));
    for (const m of text.matchAll(/\p{Script=Han}{2,}/gu)) {
      const chars = Array.from(m[0]);
      const syllables = pinyin(m[0], { type: "array", toneType: "none", v: true }).map((s) =>
        s.replace(/(?:ou|uo)$/, "o"),
      );
      let index = m.index;
      for (let i = 0; i < chars.length; i++) {
        for (let j = i + 2; j <= Math.min(chars.length, i + 6); j++) {
          const key = sound(syllables.slice(i, j).join(""));
          consider(chars.slice(i, j).join(""), index, key);
        }
        index += chars[i].length;
      }
    }
  }
  const candidates = [...new Set(matches.filter((m) => !m.literal).map((m) => m.term))];
  return {
    candidates,
    pairs: matches,
    apply(confirmation = "") {
      const second = aligned(confirmation);
      let result = text,
        previous = text.length;
      for (const { word, index, term, literal } of matches.sort((a, b) => b.index - a.index)) {
        const end = index + word.length;
        if (end > previous) continue;
        if (!literal) {
          const prefix = aligned(text.slice(0, index)).slice(-2);
          const suffix = aligned(text.slice(end)).slice(0, 2);
          const target = prefix + aligned(term) + suffix;
          if (!second.includes(target) || (!prefix && !suffix && second !== target)) continue;
        }
        const left = result.slice(0, index),
          right = result.slice(end);
        const gap = isName(term) && /\p{Script=Han}$/u.test(left) ? " " : "";
        const trailing = isName(term) && /^\p{Script=Han}/u.test(right) ? " " : "";
        result = left + gap + term + trailing + right;
        previous = index;
      }
      return result;
    },
  };
}
