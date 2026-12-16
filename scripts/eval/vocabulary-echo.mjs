import { chooseCandidate } from "../../src/server/asr/candidates.mjs";
import { SPEECH_SAMPLE_RATE } from "../../src/server/audio/pcm.mjs";
import { toSpeech } from "../../src/server/audio/transcode.mjs";
import { fitTerms } from "../../src/vocabulary/support.mjs";
import { tokens } from "./labels.mjs";
import { replayRecording } from "./replay.mjs";

// Look for a contiguous run in dictionary order, even after a short preamble.
// The signal alone does not prove that the speaker did not read the words aloud.
export function orderedEcho(text, terms) {
  if (!text || !terms || terms.length < 5) return null;
  const words = tokens(text);
  const entries = terms.map(tokens).filter((t) => t.length);
  const minimum = Math.max(5, Math.ceil(entries.length * 0.7));
  if (words.length < minimum) return null;
  const coverage = Math.ceil(words.length * 0.85);
  let best = null;
  for (let start = 0; start <= entries.length - minimum; start++) {
    for (let offset = 0; offset <= words.length - coverage; offset++) {
      let cursor = offset,
        matched = 0;
      for (let i = start; i < entries.length; i++) {
        if (!entries[i].every((word, j) => word === words[cursor + j])) break;
        cursor += entries[i].length;
        matched++;
      }
      if (matched >= minimum && cursor - offset >= coverage && matched > (best?.matched ?? 0))
        best = { matched, total: entries.length, offset, covered: cursor - offset, length: words.length };
    }
  }
  return best;
}

// Offline sensitivity experiment only. The app's retry policy and all normal replays stay unchanged.
export async function replayEchoProbe(engine, bytes, options) {
  const samples = await toSpeech(bytes, "audio/webm");
  const replay = (settings) => replayRecording(engine, bytes, settings, () => samples);
  const first = await replay(options);
  if (first.candidate || !first.text) return first;
  const terms = fitTerms(options.vocabulary, options.support);
  const match = orderedEcho(first.text, terms);
  if (!match || match.length <= (samples.length / SPEECH_SAMPLE_RATE) * 8) return first;
  const start = performance.now();
  const second = await replay({ ...options, vocabulary: [], retry: false });
  const selection = chooseCandidate(samples, first.text, second.text, terms, "ordered_vocabulary_echo");
  return {
    text: selection === "second" ? second.text : "",
    candidate: {
      risk: "probe_vocabulary_echo",
      match,
      attempted: true,
      selection,
      status: "completed",
      extraMs: Math.round(performance.now() - start),
    },
  };
}
