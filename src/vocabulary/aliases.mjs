import { normalizeTerm } from "./terms.mjs";

const NAME = /^[A-Za-z0-9][A-Za-z0-9.+#_-]*(?: [A-Za-z0-9][A-Za-z0-9.+#_-]*){0,2}$/;
const PRODUCT_SUFFIX = / (?:Code|CLI|SDK|API|Studio|Desktop|Framework)$/i;
const CODE_LIKE = /[0-9_+#]|[a-z][A-Z]/;
const WORD_EDGE = "[\\p{Script=Latin}\\p{N}_+#-]";

export const aliasKey = (term) => normalizeTerm(term).toLowerCase();

export function normalizeAlias(from, to) {
  const source = normalizeTerm(from);
  const target = normalizeTerm(to);
  if (
    source === target ||
    ![source, target].every((word) => word.length >= 2 && word.length <= 32 && /[A-Za-z]/.test(word) && NAME.test(word))
  ) {
    return null;
  }
  return { from: source, to: target };
}

function safeToApply({ from, to }) {
  if (aliasKey(from) === aliasKey(to)) return CODE_LIKE.test(to) || PRODUCT_SUFFIX.test(to);
  const suffix = from.match(PRODUCT_SUFFIX)?.[0];
  return (suffix && to.toLowerCase().endsWith(suffix.toLowerCase())) || CODE_LIKE.test(from);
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
  const candidates = [...grouped.values()].filter((group) => group.length === 1 && safeToApply(group[0]));
  if (!candidates.length) return text;
  const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ \\t]+");
  const alternatives = candidates
    .sort((a, b) => b[0].from.length - a[0].from.length)
    .map(([alias]) => escapePattern(alias.from));
  const pattern = new RegExp(
    `(?<!${WORD_EDGE})(?<!${WORD_EDGE}\\.)(?:${alternatives.join("|")})(?!${WORD_EDGE}|\\.${WORD_EDGE})`,
    "giu",
  );
  return text.replace(pattern, (part) => grouped.get(aliasKey(part.replace(/[ \t]+/g, " ")))?.[0]?.to ?? part);
}
