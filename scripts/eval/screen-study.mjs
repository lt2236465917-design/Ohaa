import { randomInt, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDelivery } from "../../src/app/delivery.mjs";
import { loadTranscriber } from "../../src/server/asr/engines/index.mjs";
import { MODES } from "../../src/server/modes.mjs";
import { dictate } from "../../src/server/tasks/dictate/index.mjs";
import { writeProductReview } from "./product-review.mjs";
import { openTestField } from "./test-field.mjs";

const scenarios = ["正确专名", "无关文字", "近音误导"];
const write = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx", mode: 0o600 });

export function validateScreenPlan(plan, data) {
  if (plan.dataset !== data.dataset || !Array.isArray(plan.rows)) throw Error("看屏方案与冻结样本不一致");
  const used = new Set();
  for (const { id, scenario, windowText, reference } of plan.rows) {
    const pair = JSON.stringify([id, scenario]);
    if (
      !/^\d{3,}$/u.test(id) ||
      !data.cases.some((c) => c.id === id) ||
      !scenarios.includes(scenario) ||
      used.has(pair) ||
      typeof reference !== "string" ||
      !reference.trim() ||
      typeof windowText !== "string" ||
      !windowText.trim() ||
      windowText.length > 2400
    )
      throw Error("请检查样本编号、场景、参考答案和预设窗口文字");
    used.add(pair);
  }
  if (!scenarios.every((s) => plan.rows.some((r) => r.scenario === s)))
    throw Error("请覆盖正确专名、无关文字、近音误导三种场景");
}

export function screenScore(keyFile, review, key) {
  if (review.study !== keyFile.study || review.rows.length !== keyFile.pairs.length) throw Error("盲评表不匹配");
  const counts = () => ({ total: 0, reviewed: 0, improved: 0, worsened: 0, bothCorrect: 0, bothWrong: 0 });
  const overall = counts(),
    byScenario = Object.fromEntries(scenarios.map((s) => [s, counts()]));
  for (const [index, pair] of keyFile.pairs.entries()) {
    const { correctA, correctB, ...shown } = review.rows[index];
    if (key(shown) !== pair.shownHash || ![correctA, correctB].every((v) => v === null || typeof v === "boolean"))
      throw Error("盲评原文已改动或评分无效");
    for (const tally of [overall, byScenario[pair.scenario]]) {
      tally.total++;
      if (correctA === null || correctB === null) continue;
      tally.reviewed++;
      const [on, off] = pair.on === "A" ? [correctA, correctB] : [correctB, correctA];
      tally[on ? (off ? "bothCorrect" : "improved") : off ? "worsened" : "bothWrong"]++;
    }
  }
  return { study: review.study, config: keyFile.config, overall, byScenario };
}

export async function screen({ action, data, path, name, opts, read, key, hash, checkedModel }) {
  const out = resolve(opts["report-dir"] ?? path("screen-study"));
  if (action === "screen-score") {
    const saved = read(join(out, "key.json"));
    if (saved.dataset !== data.dataset) throw Error("盲评与冻结样本不一致");
    const result = screenScore(saved, read(opts.judgments ?? join(out, "blind.json")), key);
    write(join(out, `report-${randomUUID()}.json`), result);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const plan = read(name);
  validateScreenPlan(plan, data);
  const vendor = opts["polish-vendor"],
    polishModel = opts["polish-model"];
  if ((vendor || polishModel) && !(vendor && polishModel && process.env.OHAA_EVAL_POLISH_KEY))
    throw Error("云端润色需要明确指定厂商、模型及 OHAA_EVAL_POLISH_KEY");
  const { model, modelDir } = await checkedModel();
  const route = vendor
    ? { mode: "local", transcriber: model.id, polish: { vendor, model: polishModel } }
    : { mode: "private", transcriber: model.id };
  const vocabulary = data.vocabulary;
  mkdirSync(out, { mode: 0o700 });
  let field, engine, temp;
  try {
    temp = mkdtempSync(join(tmpdir(), "ohaa-paired-"));
    field = await openTestField();
    engine = await loadTranscriber({ model, dir: modelDir, options: { backend: "cpu", threads: 4 } });
    const log = { info() {}, warn() {}, error() {} };
    const refiner = await MODES.find((mode) => mode.id === route.mode).create({
      route,
      keys: vendor ? { [vendor]: process.env.OHAA_EVAL_POLISH_KEY } : {},
      transcriber: engine,
      log,
      asrPolicy: { retry: false, dynamic: false },
    });
    const delivery = createDelivery({
      recordingsDir: temp,
      history: { add() {} },
      paste: field.paste,
      writeClipboard() {},
      log,
    });
    const config = {
      route,
      vocabularyHash: key(vocabulary),
      backend: engine.backend,
      threads: 4,
      retry: false,
      dynamic: false,
      outputScript: "simplified",
    };
    const study = randomUUID(),
      pairs = [],
      rows = [];
    for (const { id, scenario, windowText, reference } of plan.rows) {
      const sample = data.cases.find((c) => c.id === id);
      const bytes = readFileSync(path(`audio/${id}.webm`));
      if (hash(bytes) !== sample.digest) throw Error(`录音已变更 ${id}`);
      const outputs = {};
      for (const arm of randomInt(2) ? ["on", "off"] : ["off", "on"]) {
        const audioId = randomUUID();
        const task = dictate.bind({ window_context: arm === "on" ? windowText : "" });
        const result = await refiner.refine(bytes, { audioId, mimeType: "audio/webm", task, vocabulary });
        await field.clear();
        const receipt = await delivery.completed({
          audioId,
          audio: bytes,
          durationSeconds: sample.duration,
          text: result.text,
          reason: result.reason,
        });
        if (result.text && receipt.notice) throw Error("测试粘贴失败");
        outputs[arm] = await field.read();
        rmSync(join(temp, `${audioId}.webm`));
      }
      const on = randomInt(2) ? "A" : "B";
      const shown = {
        pair: rows.length + 1,
        audio: `audio/${id}.webm`,
        reference,
        A: on === "A" ? outputs.on : outputs.off,
        B: on === "B" ? outputs.on : outputs.off,
      };
      pairs.push({ id, digest: sample.digest, scenario, windowText, on, shownHash: key(shown) });
      rows.push({ ...shown, correctA: null, correctB: null });
    }
    write(join(out, "key.json"), { study, dataset: data.dataset, config, pairs });
    write(join(out, "blind.json"), { study, rows });
    writeProductReview(join(out, "blind.html"), { study, rows }, path("."));
    console.log(join(out, "blind.html"));
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
    engine?.dispose();
    await field?.close();
  }
}
