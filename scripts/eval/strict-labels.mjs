export const STRICT_RULE = "terms-v2.0.0";
export const coverages = ["complete", "partial", "unclear"];
export const roles = ["target", "protect"];

// Only fold ASCII width, canonical composition and horizontal spacing. Keep case and name punctuation.
export const strictText = (text) =>
  text
    .replace(/[！-～]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .normalize("NFC")
    .replace(/[\t \u00a0\u3000]+/g, " ");
export const latin = (text) => /\p{Script=Latin}/u.test(text);
const lexical =
  /[\p{Script=Latin}\p{N}０-９Ａ-Ｚａ-ｚ][\p{Script=Latin}\p{N}\p{M}０-９Ａ-Ｚａ-ｚ]*[+#＃＋_＿]*(?:[.．_＿\-－][\p{Script=Latin}\p{N}０-９Ａ-Ｚａ-ｚ]+[\p{M}]*[+#＃＋_＿]*)*|[\p{L}\p{N}]\p{M}*/gu;
export function atoms(text) {
  return [...text.matchAll(lexical)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    value: strictText(m[0]),
  }));
}

export const spanKey = ({ start, end }) => `${start}:${end}`;
export function validSpan(span, text) {
  return (
    Number.isInteger(span?.start) &&
    Number.isInteger(span?.end) &&
    span.start >= 0 &&
    span.end > span.start &&
    span.end <= text.length
  );
}

export function termSpan(span, text) {
  if (!validSpan(span, text)) return false;
  const words = atoms(text).filter((word) => word.end > span.start && word.start < span.end);
  return (
    words[0]?.start === span.start &&
    words.at(-1)?.end === span.end &&
    words.every((word) => latin(word.value) || /^\d+$/u.test(word.value)) &&
    words.some((word) => latin(word.value)) &&
    words.slice(1).every((word, i) => strictText(text.slice(words[i].end, word.start)) === " ")
  );
}

export function v2Issue(answer) {
  const { v2, text, silent } = answer;
  if (v2 === undefined) return null;
  if (!coverages.includes(v2?.coverage) || !Array.isArray(v2.occurrences)) return "strict";
  if (v2.revisions !== undefined && (!Array.isArray(v2.revisions) || !v2.revisions.every(validRevision)))
    return "strict";
  if (v2.coverage === "unclear" && (silent || v2.occurrences.length)) return "strict";
  if (silent && v2.occurrences.length) return "strict";
  let end = 0;
  for (const item of v2.occurrences) {
    if (
      !termSpan(item, text) ||
      item.start < end ||
      typeof item.standard !== "string" ||
      strictText(text.slice(item.start, item.end)) !== strictText(item.standard) ||
      !roles.includes(item.role) ||
      !["draft", "confirmed"].includes(item.status) ||
      !Array.isArray(item.aliases) ||
      new Set(item.aliases.map((alias) => typeof alias === "string" && strictText(alias))).size !==
        item.aliases.length ||
      item.aliases.some(
        (alias) =>
          typeof alias !== "string" ||
          !termSpan({ start: 0, end: alias.length }, alias) ||
          strictText(alias) === strictText(item.standard),
      )
    )
      return "strict";
    end = item.end;
  }
  return null;
}

function validRevision(entry) {
  return typeof entry?.reason === "string" && Boolean(entry.reason.trim()) && /^[a-f0-9]{64}$/.test(entry.previous);
}

export function prefillTerms(text, terms) {
  const words = atoms(text);
  const result = [];
  for (const term of terms) {
    const hits = [];
    const collided = words.some(
      (word) => /[+#]/.test(word.value) && word.value.replace(/[+#]/g, "") === strictText(term),
    );
    for (let i = 0; i < words.length; i++) {
      const start = words[i].start;
      for (let j = i; j < words.length; j++) {
        const end = words[j].end;
        const standard = text.slice(start, end);
        if (strictText(standard).length > strictText(term).length) break;
        if (strictText(standard).toLowerCase() === strictText(term).toLowerCase() && termSpan({ start, end }, text)) {
          hits.push({ start, end, standard, role: "target", status: "draft", aliases: [] });
        }
      }
    }
    if (
      hits.length === 1 &&
      hits[0].standard === term &&
      !collided &&
      !result.some((item) => item.start < hits[0].end && hits[0].start < item.end) &&
      !/[+#.-]/.test(term)
    )
      result.push(hits[0]);
  }
  return result.sort((a, b) => a.start - b.start);
}

// Only the fields used to resolve a position, shared by CLI and the local review page.
export function decisionBasis(answer, item) {
  return JSON.stringify([answer.text, item.standard, item.role, item.aliases]);
}
