import { createDelivery } from "../../../src/app/delivery.mjs";
import { dictate } from "../../../src/server/tasks/dictate/index.mjs";
import { applyAliases } from "../../../src/vocabulary/aliases.mjs";
import { answer, hash } from "./terms.mjs";

const output = (text) => ({ text, error: false, source: "simulated" });
const pairs = [
  ["Cloud", "Claude", "paste"],
  ["Claude", "Cloud", "paste"],
  ["Cloud", "Cloud", "fail"],
  ["Cloud", "Cloud", "copy"],
];

export async function deliveryFixture(dir, pasteIntoField) {
  const cases = pairs.map((_, i) => ({ id: String(i + 1).padStart(3, "0"), group: "补充", duration: 1 }));
  const dataset = hash(cases);
  const answers = {};
  const useReview = {};
  const rows = [];
  for (const [i, [asr, reply, action]] of pairs.entries()) {
    const id = cases[i].id;
    const field = pasteIntoField
      ? await pasteIntoField(id)
      : {
          value: "",
          count: 0,
          async paste(text) {
            this.value += text;
            this.count++;
          },
        };
    const textFor = (name) => `不要删除3个${name}服务`;
    const asrText = textFor(asr);
    const polished = dictate.bind().polish.finish(textFor(reply), asrText);
    const final = applyAliases(polished.text, []);
    let clipboard;
    const delivery = createDelivery({
      recordingsDir: dir,
      history: { add() {} },
      log: { warn() {}, error() {} },
      paste: async (text) => {
        if (action === "paste") {
          await field.paste(text);
          return { ok: true };
        }
        if (action === "copy") return { ok: false, reason: "clipboard" };
        return { ok: false, reason: "send_input" };
      },
      writeClipboard: (text) => {
        clipboard = text;
      },
    });
    const stop = performance.now();
    await delivery.completed({
      audioId: `00000000-0000-0000-0000-00000000000${i}`,
      audio: new Uint8Array([i]),
      durationSeconds: 1,
      text: final,
    });
    const ms = performance.now() - stop;
    const reference = textFor("Cloud");
    const role = i === 0 ? "protect" : "target";
    answers[id] = {
      ...answer(`嗯${reference}`, [["Cloud", role]]),
      intended: answer(reference, [["Cloud", role, [], 1 + reference.indexOf("Cloud")]]),
    };
    useReview[id] = {
      status: action === "paste" ? (reply === "Cloud" ? "usable" : "needs-edit") : "unknown",
      negation: "preserved",
      numbers: "preserved",
      meaning: reply === "Cloud" ? "preserved" : "changed",
    };
    rows.push({
      id,
      text: final,
      error: false,
      evidence: {
        texts: {
          asr: output(asrText),
          polisherRaw: output(textFor(reply)),
          polished: output(polished.text),
          delivered: output(final),
          ...(field.count ? { pasted: output(field.value) } : {}),
        },
        delivery: field.count ? "pasted" : clipboard === final ? "copied" : "failed",
        ...(field.count ? { verifiedBy: "test-field", pasteCount: field.count } : {}),
        latency: { stopToDelivery: ms, shortcutEstimate: 30 + i, serverProcessing: 10 + i },
      },
    });
  }
  return {
    data: { dataset, cases, vocabulary: [], holdout: { synthetic: true } },
    run: { dataset, stage: "final", route: "simulated-polisher", model: "mock", useReview, rows },
    labels: { dataset, answers },
  };
}
