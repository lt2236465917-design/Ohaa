import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configOf, digestOf } from "../../../scripts/eval/incidents.mjs";
import { answer, hash } from "./terms.mjs";

export function incidentFixture(dir) {
  const audio = new URL("../audio/tone-1s.webm", import.meta.url);
  const cases = [{ id: "001", duration: 1, group: "补充", digest: digestOf(readFileSync(audio)) }];
  const dataset = hash(cases);
  const data = { dataset, cases, vocabulary: [], holdout: { synthetic: true } };
  const said = "检查 Cloud 服务、再检查 Cloud 服务";
  const reference = answer(said, [
    ["Cloud", "protect"],
    ["Cloud", "protect"],
  ]);
  const labels = { dataset, answers: { "001": { ...reference, intended: reference } } };
  const point = (text) => ({ text, error: false, source: "simulated" });
  const out = (term) => `检查 ${term} 服务、再检查 Cloud 服务`;
  const run = (term) => ({
    dataset,
    stage: "final",
    route: "fixture",
    model: "mock",
    vocabularyHash: hash([]),
    rows: [
      {
        id: "001",
        text: out(term),
        error: false,
        evidence: {
          texts: { asr: point(said), polished: point(said), delivered: point(out(term)), pasted: point(out(term)) },
          delivery: "pasted",
          verifiedBy: "test-field",
          pasteCount: 1,
        },
      },
    ],
  });
  const old = run("Claude");
  const fix = run("Cloud");
  const json = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2), { mode: 0o600 });
  for (const folder of ["runs", "audio"]) mkdirSync(join(dir, folder), { recursive: true, mode: 0o700 });
  copyFileSync(audio, join(dir, "audio/001.webm"));
  json("dataset.json", data);
  json("labels.json", labels);
  json("original.json", {
    dataset,
    stage: "final",
    rows: old.rows.map(({ id, text, error }) => ({ id, text, error })),
  });
  json("bad.json", old);
  json("fixed.json", fix);
  json("assertion.json", {
    phase: "delivered",
    method: "replay",
    type: "terms-exact",
    positions: [reference.v2.occurrences[0].start],
  });
  json("second-assertion.json", { phase: "pasted", method: "controlled-field", type: "text-equals", text: said });
  json("feedback.json", { dataset, id: "001", problem: "alias-overcorrection", said, wrong: "Claude" });
  json("second-feedback.json", { dataset, id: "001", problem: "pasted-wrong-name", said, wrong: "Claude" });
  const candidate = (build, run) => ({
    build,
    audioHash: cases[0].digest,
    config: configOf(run),
    stage: run.stage,
    row: run.rows[0],
    provenance: "synthetic",
  });
  return { dir, data, said, old, fix, json, candidate };
}
