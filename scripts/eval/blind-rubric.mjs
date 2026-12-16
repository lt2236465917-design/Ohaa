// Shared verbatim with the offline page. Null always means no judgment or no confirmed revision.
export function blindRubric() {
  const outcomes = { usable: "可直接用", edit: "需要改字", retry: "需要重说" };
  const reasons = {
    term: "专名",
    numbers: "数字 / 金额 / 单位",
    negation: "否定",
    meaning: "原意",
    correction: "口头更正",
    tail: "漏句尾",
    echo: "复述词表",
    insertion: "无内容出字",
    format: "格式",
    missing: "漏字",
    extra: "多字",
    other: "其他",
  };
  const notes = {
    unclear: "听不清",
    unknown: "无法判断",
    later: "稍后再评",
    ineligible: "练习、重复或测试录音",
    silent: "确认无输入内容",
  };
  const blank = (sheet) =>
    sheet.rows.map(({ id, choices }) => ({
      id,
      heard: false,
      note: null,
      terms: "",
      choices: choices.map(({ ref }) => ({ ref, outcome: null, reasons: [], revision: null })),
    }));
  const fields = (o, sample) => o && Object.keys(o).sort().join(",") === Object.keys(sample).sort().join(",");
  function validate(sheet, rows) {
    const empty = blank(sheet);
    if (!Array.isArray(rows) || rows.length !== empty.length) throw Error("样本数量不符");
    for (const [i, row] of rows.entries()) {
      const expected = empty[i];
      const invalid = () => {
        throw Error(`评分、顺序或成品摘要不符 #${expected.id}`);
      };
      if (
        !fields(row, expected) ||
        row.id !== expected.id ||
        typeof row.heard !== "boolean" ||
        (row.note !== null && (typeof row.note !== "string" || !Object.hasOwn(notes, row.note))) ||
        typeof row.terms !== "string" ||
        row.terms.length > 500 ||
        !Array.isArray(row.choices) ||
        row.choices.length !== expected.choices.length ||
        (row.terms && (!row.heard || row.note === "ineligible" || row.note === "silent")) ||
        (row.note === "silent" && !row.heard)
      )
        invalid();
      for (const [j, c] of row.choices.entries()) {
        const result = sheet.rows[i].choices[j];
        if (
          !fields(c, expected.choices[j]) ||
          c.ref !== result.ref ||
          (c.outcome !== null &&
            (typeof c.outcome !== "string" ||
              !Object.hasOwn(outcomes, c.outcome) ||
              !row.heard ||
              row.note === "ineligible")) ||
          (result.error && c.outcome !== null && c.outcome !== "retry") ||
          (c.outcome === "usable" && row.note === "silent" && result.text !== "") ||
          !Array.isArray(c.reasons) ||
          new Set(c.reasons).size !== c.reasons.length ||
          c.reasons.some((k) => typeof k !== "string" || !Object.hasOwn(reasons, k)) ||
          (c.reasons.length && !["edit", "retry"].includes(c.outcome)) ||
          (c.revision !== null &&
            (c.outcome !== "edit" ||
              typeof c.revision !== "string" ||
              c.revision === result.text ||
              (!c.revision.trim() && row.note !== "silent")))
        )
          invalid();
      }
    }
  }
  // A later partial export can add evidence but cannot silently change a confirmed judgment.
  function merge(sheet, prior, incoming) {
    validate(sheet, prior);
    validate(sheet, incoming);
    const rows = structuredClone(prior);
    for (const [i, r] of rows.entries()) {
      const next = incoming[i];
      const conflict = () => {
        throw Error(`已有判断冲突，保留原进度 #${r.id}`);
      };
      r.heard ||= next.heard;
      if (r.terms && next.terms && r.terms !== next.terms) conflict();
      if (r.note && next.note && r.note !== next.note && r.note !== "later" && next.note !== "later") conflict();
      r.terms ||= next.terms;
      if (next.note && (!r.note || r.note === "later")) r.note = next.note;
      for (const [j, c] of r.choices.entries()) {
        const add = next.choices[j];
        if (!add.outcome) continue;
        if (!c.outcome) {
          r.choices[j] = structuredClone(add);
          continue;
        }
        if (
          c.outcome !== add.outcome ||
          (c.revision !== null && add.revision !== null && c.revision !== add.revision) ||
          (c.reasons.length && add.reasons.length && [...c.reasons].sort().join() !== [...add.reasons].sort().join())
        )
          conflict();
        c.revision ??= add.revision;
        if (!c.reasons.length) c.reasons = [...add.reasons];
      }
      for (const c of r.choices) c.reasons.sort();
      if (r.choices.every((c) => c.outcome) && !["silent", "ineligible"].includes(r.note)) r.note = null;
    }
    validate(sheet, rows);
    return rows;
  }
  // The prior review must be an explicitly bound subset. New choices stay unrated.
  function expand(sheet, rows) {
    const prior = {
      rows: sheet.rows.map(({ id, choices }, i) => ({
        id,
        choices: sheet.parent.refs[i].map((ref) => choices.find((c) => c.ref === ref)),
      })),
    };
    validate(prior, rows);
    return blank(sheet).map((r, i) => ({
      ...rows[i],
      choices: r.choices.map((c) => rows[i].choices.find((item) => c.ref === item.ref) ?? c),
    }));
  }
  return { outcomes, reasons, notes, blank, validate, merge, expand };
}
