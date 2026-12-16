import { randomUUID } from "node:crypto";
import { createDelivery } from "../../src/app/delivery.mjs";
import { createLocalRefiner } from "../../src/server/refine/local.mjs";
import { dictate } from "../../src/server/tasks/dictate/index.mjs";
import { openTestField } from "./test-field.mjs";

// Measure the private route only. The real history store, desktop paste helper and network are never connected.
export async function openDeliveryReplay({ engine, model, strategy, aliases, vocabulary }) {
  const field = await openTestField();
  let candidate;
  const log = {
    info(event, data) {
      if (event === "local_candidate_review") {
        const { audio_id, ...diagnostic } = data;
        candidate = diagnostic;
      }
    },
    warn() {},
    error() {},
  };
  const refiner = createLocalRefiner({
    transcriber: engine,
    polisher: null,
    model: model.id,
    log,
    ...strategy,
    aliases: () => aliases ?? [],
  });
  const delivery = createDelivery({
    history: { add() {} },
    saveRecordings: () => false,
    paste: field.paste,
    writeClipboard() {},
    log,
  });
  const bound = dictate.bind({ dictation_digits: strategy?.dictationDigits ?? false });
  return {
    async run(bytes, duration) {
      await field.clear();
      candidate = undefined;
      const audioId = randomUUID();
      const output = (text) => ({ text, error: false, source: "replay" });
      const texts = {};
      const task = {
        ...bound,
        transcribe: {
          finish(raw) {
            const result = bound.transcribe.finish(raw);
            texts.asr = output(result.text);
            return result;
          },
        },
      };
      const start = performance.now();
      const { text, reason } = await refiner.refine(bytes, {
        task,
        audioId,
        mimeType: "audio/webm",
        vocabulary,
        deadline: start + 20_000,
      });
      const refined = performance.now();
      texts.delivered = output(text);
      const receipt = await delivery.completed({ audioId, audio: bytes, durationSeconds: duration, text, reason });
      const elapsed = Math.round(performance.now() - start);
      const value = await field.read();
      const pasteCount = await field.pasteCount();
      if (pasteCount) texts.pasted = output(value);
      const status = pasteCount ? "pasted" : text ? "failed" : "unknown";
      return {
        text,
        ms: elapsed,
        ...(candidate ? { candidate } : {}),
        ...(reason ? { reason } : {}),
        evidence: {
          texts,
          delivery: status,
          verifiedBy: "test-field",
          pasteCount,
          latency: { serverProcessing: Math.round(refined - start), stopToDelivery: elapsed },
          ...(receipt.notice ? { notice: receipt.notice.key } : {}),
        },
      };
    },
    close: field.close,
  };
}
