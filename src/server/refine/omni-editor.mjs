import { LocalizedError, msg } from "../../i18n/index.mjs";
import { OMNI_AUDIO, OMNI_POLISH } from "../../models/minicpm.mjs";
import { managedMiniCPM } from "../minicpm.mjs";
import { createChatPolisher } from "./polisher.mjs";

// The audio model has already produced a usable transcript, including its
// spelling review. Avoid another generation for clean words and short phrases.
const correction = /不对[，,。]|改[成为]|应该是|我是说|说错了|更正|\b(?:i mean|correction)\b/iu;
const disfluency =
  /嗯|呃|就是说|然后呢|[，,]就是|(\p{Script=Han}{2,10}|[我你他她这那就要])[，,、\s]*\1|\b([a-z]+)\s+\2\b/iu;
const unspaced = /\p{Script=Han}[a-zA-Z]{2}|[a-zA-Z]{2}\p{Script=Han}/u;
function needsEdit(text) {
  if (/^[a-zA-Z0-9_.+@/#:-]+[。！？!?]?$/u.test(text)) return false;
  return (
    correction.test(text) || disfluency.test(text) || unspaced.test(text) || /[\p{Script=Han}\p{N}]{28}/u.test(text)
  );
}

// Preserve complete sentences outside the edit, including their punctuation.
// This also avoids generating a long transcript again for one late correction.
function editRange(text) {
  let start;
  let end;
  for (const match of text.matchAll(/[^。！？\n]+/gu)) {
    if (!needsEdit(match[0])) continue;
    start ??= match.index;
    end = match.index + match[0].length;
  }
  return start === undefined ? null : { start, end };
}

// Only an explicit self-correction may discard a superseded name or number.
function reliable(raw, next) {
  if (!next || next === raw) return false;
  const fields = (text) =>
    text.match(/[a-zA-Z0-9]+(?:[._+-][a-zA-Z0-9]+)*|[零〇一二两三四五六七八九十百千万亿]+/gu)?.join("|") ?? "";
  const revised = raw.split(/不对[，,]|说错了|更正|\b(?:i mean|correction)\b/iu);
  if (fields(raw) !== fields(next)) {
    const finalFields = fields(revised.at(-1));
    if (revised.length < 2 || !finalFields || fields(next) !== finalFields) return false;
  }
  const compact = (text) => text.replace(/[\p{P}\s]/gu, "").replace(/[得地]/gu, "的");
  const source = compact(raw);
  const target = compact(next);
  if (!target || (revised.length === 1 && target.length < source.length * 0.65)) return false;
  let from = 0;
  for (const char of target) {
    const at = source.indexOf(char, from);
    if (at < 0) return false;
    from = at + char.length;
  }
  return true;
}

export async function createOmniEditor({ timeoutMs, log, onCall }) {
  if (!managedMiniCPM(OMNI_AUDIO) || !managedMiniCPM(OMNI_POLISH)) {
    throw new LocalizedError(msg("minicpm.unsupported"));
  }
  const polisher = await createChatPolisher({
    choice: { vendor: "minicpm", model: OMNI_POLISH },
    timeoutMs,
    log,
    onCall,
  });
  return {
    warmUp: () => polisher.warmUp(),
    async edit(text, { task, signal, audioId, onTranscript, deadline }) {
      signal?.throwIfAborted();
      const range = editRange(text);
      if (!range) return text;
      onTranscript?.(text);
      try {
        // Spelling was settled against the recording. Do not re-inject
        // vocabulary or let an unrelated word override it during editing.
        const raw = text.slice(range.start, range.end);
        const next = await polisher.polish(raw, { task, signal, audioId, deadline });
        signal?.throwIfAborted();
        if (!reliable(raw, next.text)) return text;
        return text.slice(0, range.start) + next.text + text.slice(range.end);
      } catch (error) {
        signal?.throwIfAborted();
        log.warn("local_edit_skipped", { cause: error.kind ?? error.name });
        return text;
      }
    },
  };
}
