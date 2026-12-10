import { atoms, latin, spanKey, strictText } from "./strict-labels.mjs";

const variant = (text) =>
  strictText(text)
    .toLowerCase()
    .replace(/[ ._-]/g, "");

function referenceUnits(text, occurrences) {
  const units = [];
  let index = 0;
  for (const item of occurrences) {
    units.push(...atoms(text.slice(index, item.start)), { item });
    index = item.end;
  }
  units.push(...atoms(text.slice(index)));
  return units;
}

export function classify(item, fragment) {
  if (!fragment) return "omission";
  const candidate = strictText(fragment);
  if (candidate === strictText(item.standard)) return "exact";
  if (item.aliases.some((alias) => strictText(alias) === candidate)) return "alias";
  return variant(candidate) === variant(item.standard) ? "variant" : "wrong";
}

export function alignTerms(reference, output, occurrences, decisions = {}) {
  const ref = referenceUnits(reference, occurrences);
  const out = atoms(output);
  const length = out.length;
  const names = new Map(
    occurrences.map((item) => [item, atoms(item.standard).map((word) => word.value.toLowerCase())]),
  );
  const allowed = new Map(
    occurrences.map((item) => [
      item,
      Math.max(...[item.standard, ...item.aliases].map((text) => atoms(text).length)) + 1,
    ]),
  );
  const span = (from, to) => {
    const start = out[from].start;
    const end = out[to - 1].end;
    return { start, end, text: output.slice(start, end) };
  };

  // Costs for contextual edit alignment. Follow every optimal path to expose ambiguous positions.
  function edges(i, j, add) {
    const unit = ref[i];
    const item = unit?.item;
    const decision = item && decisions[spanKey(item)];
    if (j < length) add(i, j + 1, 2, "insert");
    if (!unit) return;
    if (!decision?.span) add(i + 1, j, 2, item ? "omission" : "context");
    if (j === length) return;
    if (!item) {
      add(
        i + 1,
        j + 1,
        unit.value.toLowerCase() === out[j].value.toLowerCase() ? 0 : latin(unit.value) === latin(out[j].value) ? 2 : 5,
        "context",
      );
      return;
    }
    if (decision) {
      if (decision.span?.start !== out[j].start) return;
      const index = out.findIndex((word, k) => k >= j && word.end === decision.span.end);
      if (index >= j) add(i + 1, index + 1, 0, classify(item, span(j, index + 1).text));
      return;
    }
    const isLatin = latin(out[j].value);
    const maxWords = isLatin ? allowed.get(item) : 8;
    for (let k = j + 1; k <= Math.min(j + maxWords, length); k++) {
      if (
        k > j + 1 &&
        (isLatin !== latin(out[k - 1].value) ||
          !/^[ \t\u00a0\u3000]*$/u.test(output.slice(out[k - 2].end, out[k - 1].start)))
      )
        break;
      const status = classify(item, span(j, k).text);
      if (status !== "wrong") add(i + 1, k, status === "variant" ? 1 : 0, status);
      else if (!isLatin || k - j <= allowed.get(item) - 1) {
        const words = names.get(item);
        const shared =
          isLatin &&
          k - j === words.length &&
          words.length > 1 &&
          words.some((word, index) => out[j + index].value.toLowerCase() === word);
        add(i + 1, k, 2 * (k - j) - Number(shared), status);
      }
    }
  }

  const costs = Array.from({ length: ref.length + 1 }, () => new Float64Array(length + 1));
  for (let i = ref.length; i >= 0; i--) {
    for (let j = length; j >= 0; j--) {
      if (i === ref.length && j === length) continue;
      let best = Infinity;
      edges(i, j, (ni, nj, cost) => {
        best = Math.min(best, cost + costs[ni][nj]);
      });
      costs[i][j] = best;
    }
  }
  if (!Number.isFinite(costs[0][0])) throw Error("人工裁决片段重叠、顺序冲突或已失效");

  const visited = Array.from({ length: ref.length + 1 }, () => new Uint8Array(length + 1));
  const choices = new Map(occurrences.map((item) => [item, new Map()]));
  const used = new Uint8Array(length);
  const inserted = new Uint8Array(length);
  visited[0][0] = 1;
  for (let i = 0; i <= ref.length; i++) {
    for (let j = 0; j <= length; j++) {
      if (!visited[i][j]) continue;
      edges(i, j, (ni, nj, cost, status) => {
        if (cost + costs[ni][nj] !== costs[i][j]) return;
        visited[ni][nj] = 1;
        if (status === "insert") {
          inserted[j] = 1;
          return;
        }
        for (let k = j; k < nj; k++) used[k] = 1;
        const item = ref[i]?.item;
        if (!item) return;
        const fragment = nj > j ? span(j, nj) : null;
        choices.get(item).set(fragment ? spanKey(fragment) : "omission", { status, fragment });
      });
    }
  }
  return {
    terms: occurrences.map((item) => {
      const alternatives = Array.from(choices.get(item).values());
      const manual = Boolean(decisions[spanKey(item)]);
      const unique = alternatives[0];
      const uncertain = alternatives.length !== 1 || (unique.status === "wrong" && !latin(unique.fragment?.text ?? ""));
      return {
        ...item,
        ...(manual || !uncertain ? unique : { status: "pending", alternatives }),
        ...(manual ? { manual } : {}),
      };
    }),
    extra: out.flatMap((word, j) =>
      inserted[j] && latin(word.value) ? [{ ...span(j, j + 1), status: used[j] ? "pending" : "inserted" }] : [],
    ),
  };
}

export function insertionGroups(output, extra, verdicts = {}) {
  const groups = [];
  for (const atom of extra) {
    const last = groups.at(-1)?.at(-1);
    if (last && /^[ \t\u00a0\u3000]+$/u.test(output.slice(last.end, atom.start))) groups.at(-1).push(atom);
    else groups.push([atom]);
  }
  return groups.flatMap((items) => {
    if (items.length === 1) return items;
    const start = items[0].start;
    const end = items.at(-1).end;
    const text = output.slice(start, end);
    const canDecide = items.every((item) => item.status === "inserted");
    const verdict = canDecide ? verdicts[spanKey({ start, end })] : null;
    if (verdict === "separate") return items;
    if (verdict === "ignore") return [{ start, end, text, status: "ignored", manual: true }];
    if (verdict === "one") return [{ start, end, text, status: "inserted", manual: true }];
    return [{ start, end, text, status: "pending", canDecide }];
  });
}
