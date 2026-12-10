import { createHash } from "node:crypto";

export const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function answer(text, specs, coverage = "complete") {
  let cursor = 0;
  const occurrences = specs.map((spec) => {
    const [standard, role = "target", aliases = [], spokenStart] = typeof spec === "string" ? [spec] : spec;
    const start = text.indexOf(standard, cursor);
    const end = start + standard.length;
    cursor = end;
    return {
      start,
      end,
      standard,
      role,
      aliases,
      status: "confirmed",
      ...(spokenStart === undefined ? {} : { spokenStart }),
    };
  });
  return { text, silent: false, terms: [], v2: { coverage, occurrences } };
}

export function fixture() {
  const definitions = [
    [answer("C++、C#", ["C++", "C#"]), "C++、C#", "C、C"],
    [answer("GitHub", ["GitHub"]), "GitHub", "github"],
    [answer("Node.js", ["Node.js"]), "Node.js", "Node js"],
    [answer("Node.js", [["Node.js", "target", ["Node js"]]]), "Node.js", "Node js"],
    [
      answer("用 Codex 检查，再用 Codex 修改", ["Codex", "Codex"]),
      "用 Cortex 检查，再用 Codex 修改",
      "用 Codex 检查，再修改",
    ],
    [answer("打开 Codex", ["Codex"]), "打开 Codex", "打开 Cortex"],
    [answer("打开 Codex", ["Codex"]), "打开 Codex", "打开"],
    [
      answer("用 Claude Code 检查 Cloud 服务", ["Claude Code", ["Cloud", "protect"]]),
      "用 Claude Code 检查 Cloud 服务",
      "用 Claude Code 检查 Claude 服务",
    ],
    [answer("更新 API 和 Codex插件", ["API", "Codex"]), "更新 API 和 Codex插件", "更新 APIKit 和 Codex插件"],
    [answer("普通中文句", []), "普通中文句", "平白多出一个 Codex"],
    [answer("普通中文句", [], "partial"), "普通中文句", "平白多出一个 Codex"],
    [answer("打开 Codex", ["Codex"]), "打开 Codex", ""],
    [answer("打开 Codex", ["Codex"]), "打开 Codex", null],
    [answer("", [], "unclear"), "", "Codex"],
    [answer("Codex Codex", ["Codex", "Codex"]), "Codex Codex", "Codex"],
    [answer("用 Codex 和 GitHub", ["Codex", "GitHub"]), "用 Cortex 和 GitHub 然后错误文字", "用 Codex 和 github"],
    [null, "中文", ""],
  ];
  const cases = definitions.map((_, index) => ({ id: String(index + 1).padStart(3, "0"), duration: 1, group: "补充" }));
  const dataset = hash(cases);
  const runs = [1, 2].map((column) => ({
    dataset,
    stage: "asr",
    model: "synthetic",
    vocabularyHash: hash([]),
    rows: definitions.map((definition, i) => ({
      id: cases[i].id,
      text: definition[column] ?? "",
      error: definition[column] === null,
    })),
  }));
  const labels = {
    dataset,
    answers: Object.fromEntries(definitions.flatMap(([label], i) => (label ? [[cases[i].id, label]] : []))),
  };
  return { data: { dataset, cases, vocabulary: [], holdout: { synthetic: true } }, runs, labels };
}
