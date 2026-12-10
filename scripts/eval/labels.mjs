import { v2Issue } from "./strict-labels.mjs";

export const GROUPS = ["异常", "英文", "长句", "中英混说", "短句", "中文", "补充"];
export const validDraft = (draft) =>
  draft &&
  typeof draft.text === "string" &&
  typeof draft.termInput === "string" &&
  typeof draft.silent === "boolean" &&
  GROUPS.includes(draft.group) &&
  (draft.occurrences === undefined || Array.isArray(draft.occurrences)) &&
  (draft.intended === undefined ||
    (draft.intended && typeof draft.intended.text === "string" && Array.isArray(draft.intended.occurrences))) &&
  (draft.previous === undefined || !answerIssue(draft.previous));
export const tokens = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[a-z]+|[0-9]+|[\p{L}\p{N}]/gu) ?? [];

export function containsTerm(text, term) {
  const target = tokens(term);
  const words = tokens(text);
  return target.length > 0 && words.some((_, i) => target.every((word, j) => word === words[i + j]));
}

export function answerIssue(answer) {
  if (
    !answer ||
    typeof answer.text !== "string" ||
    typeof answer.silent !== "boolean" ||
    !Array.isArray(answer.terms) ||
    (answer.group !== undefined && !GROUPS.includes(answer.group))
  )
    return "format";
  if (v2Issue(answer)) return "strict";
  if (answer.v2?.coverage === "unclear" && answer.text === "" && answer.terms.length === 0) return null;
  if (answer.silent) return answer.text === "" && answer.terms.length === 0 ? null : "format";
  if (!tokens(answer.text).length) return "text";
  if (answer.terms.some((term) => typeof term !== "string" || !containsTerm(answer.text, term))) return "terms";
  if (new Set(answer.terms.map((term) => tokens(term).join(" "))).size !== answer.terms.length) return "terms";
  return null;
}
