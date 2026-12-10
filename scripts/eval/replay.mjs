import { recognizeCandidates } from "../../src/server/asr/candidates.mjs";
import { toSpeech } from "../../src/server/audio/transcode.mjs";
import { dictate } from "../../src/server/tasks/dictate/index.mjs";
import { applyAliases } from "../../src/vocabulary/aliases.mjs";

const finish = dictate.bind().transcribe.finish;

/** Run one recording through the product's final ASR candidate selection. */
export async function replayRecording(engine, bytes, options, decode = toSpeech) {
  const samples = await decode(bytes, "audio/webm");
  const result = await recognizeCandidates(engine, samples, options);
  const text = applyAliases(finish(result.text).text, options.aliases ?? []);
  return { text, ...(result.diagnostic ? { candidate: result.diagnostic } : {}) };
}
