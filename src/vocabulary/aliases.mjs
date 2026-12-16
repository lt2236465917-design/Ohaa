import { numberedLabel, numberedName, numberedNameContext } from "./discover.mjs";
import { normalizeTerm } from "./terms.mjs";

const NAME = /^[A-Za-z0-9][A-Za-z0-9.+#_-]*(?: [A-Za-z0-9][A-Za-z0-9.+#_-]*){0,2}$/;
const PRODUCT_SUFFIX = / (?:Code|CLI|SDK|API|Studio|Desktop|Framework)$/i;
const CODE_LIKE = /[0-9_+#]|[a-z][A-Z]/;
const WORD_EDGE = "[\\p{Script=Latin}\\p{N}_+#-]";

export const aliasKey = (term) => normalizeTerm(term).toLowerCase();

export function normalizeAlias(from, to) {
  const source = normalizeTerm(from);
  const target = normalizeTerm(to);
  if (numberedName(source, target)) return { from: source, to: target };
  if (
    source === target ||
    ![source, target].every((word) => word.length >= 2 && word.length <= 32 && /[A-Za-z]/.test(word) && NAME.test(word))
  ) {
    return null;
  }
  return { from: source, to: target };
}

function safeToApply({ from, to }) {
  if (numberedLabel(from) || numberedLabel(to)) return false;
  if (/\p{Script=Han}/u.test(from)) return numberedName(from, to);
  if (aliasKey(from) === aliasKey(to)) return CODE_LIKE.test(to) || PRODUCT_SUFFIX.test(to);
  const suffix = from.match(PRODUCT_SUFFIX)?.[0];
  return (suffix && to.toLowerCase().endsWith(suffix.toLowerCase())) || CODE_LIKE.test(from);
}

// 只合并本人确认过的名称断词或缩写，例如 Git Hub → GitHub、P D F → PDF。
// 词典里的词本身不触发纠错。
const INITIALS = /^(?:[A-Z] ){1,2}[A-Z]$/;
const joinedName = ({ from, to }) =>
  (/^[A-Z][a-z]+ [A-Z][A-Za-z]+$/.test(from) || INITIALS.test(from)) && from.replaceAll(" ", "") === to;
const NAME_EDGE = /[\p{Script=Han}\s，。、？！：；（）“”‘’「」《》,.!?;()]/u;

// A P P L E 按字母拼读时，即便确认过 APP 也不能只合并前三个字母。
function adjacentLetter(text, index, step) {
  let i = index;
  while (/[ \t]/.test(text[i])) i += step;
  return i !== index && /[A-Za-z]/.test(text[i] ?? "") && !/[A-Za-z0-9]/.test(text[i + step] ?? "");
}

export function applyAliases(text, aliases) {
  if (!text || !aliases.length) return text;
  const grouped = new Map();
  for (const alias of aliases) {
    // 禁用的映射不应用，也不造成歧义。启用的一对多保留原文。
    if (alias.enabled === false) continue;
    const key = aliasKey(alias.from);
    const group = grouped.get(key) ?? [];
    group.push(alias);
    grouped.set(key, group);
  }
  const candidates = [...grouped.values()].filter(
    (group) => group.length === 1 && (safeToApply(group[0]) || joinedName(group[0])),
  );
  if (!candidates.length) return text;
  const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ \\t]+");
  const alternatives = candidates
    .sort((a, b) => b[0].from.length - a[0].from.length)
    .map(([alias]) => escapePattern(alias.from));
  const pattern = new RegExp(
    `(?<!${WORD_EDGE})(?<!${WORD_EDGE}\\.)(?:${alternatives.join("|")})(?!${WORD_EDGE}|\\.${WORD_EDGE})`,
    "giu",
  );
  return text.replace(pattern, (part, index) => {
    const alias = grouped.get(aliasKey(part))?.[0];
    if (!alias) return part;
    // 只改本人确认的那种拼法和空格，不能把相同的读音推广到数量或版本号。
    if (numberedName(alias.from, alias.to)) {
      if (part !== alias.from || !numberedNameContext(text, index, part.length)) return part;
    }
    // 大小写和空格必须完全吻合，路径、代码中的片段与连续拼读保留原文。
    if (joinedName(alias)) {
      const end = index + part.length;
      if (
        part !== alias.from ||
        (index && !NAME_EDGE.test(text[index - 1])) ||
        (end < text.length && !NAME_EDGE.test(text[end])) ||
        (INITIALS.test(part) && (adjacentLetter(text, index - 1, -1) || adjacentLetter(text, end, 1)))
      )
        return part;
    }
    return alias.to;
  });
}

// 带数字的名称在提取时已经单独核对了两侧空格。只允许应用一次，避免误改同句中的另一次提及。
export function replaysCorrection(text, edited, alias) {
  const mapped = applyAliases(text, [alias]);
  if (mapped === text) return false;
  if (mapped === edited) return true;
  if (!numberedName(alias.from, alias.to) || mapped !== text.replace(alias.from, alias.to)) return false;
  const at = text.indexOf(alias.from);
  const left = text.slice(0, at).replace(/[ \t]+$/u, "");
  const right = text.slice(at + alias.from.length).replace(/^[ \t]+/u, "");
  return (
    edited.startsWith(left) &&
    edited.endsWith(right) &&
    edited.slice(left.length, edited.length - right.length).replace(/^[ \t]+|[ \t]+$/gu, "") === alias.to
  );
}
