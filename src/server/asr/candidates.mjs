import { fitTerms } from "../../vocabulary/support.mjs";
import { SPEECH_SAMPLE_RATE } from "../audio/pcm.mjs";

const RETRY_MS = 1_500;
export const ECHO_ONLY_RETRY = "echo-only";
const tokenized = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[a-z0-9]+|\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [];
const NO_CONTENT = /^(?:[嗯呃额啊哦唔哎]+|uh+|um+|hm+|none|null|n\/a)[\s，。.!！？?…]*$/iu;

function hasSignal(samples) {
  // 两帧持续有能量才算有信号。电平和环境声都不足以证明有人声。
  const frame = SPEECH_SAMPLE_RATE / 50;
  let active = 0;
  for (let start = 0; start + frame <= samples.length; start += frame) {
    let energy = 0;
    for (let i = start; i < start + frame; i++) energy += samples[i] ** 2;
    active = energy / frame >= 0.000025 ? active + 1 : 0;
    if (active >= 2) return true;
  }
  return false;
}

export function candidateRisk(samples, text, terms, { echoOnly = false } = {}) {
  const seconds = samples.length / SPEECH_SAMPLE_RATE;
  if (!text.trim()) return !echoOnly && seconds <= 3 && hasSignal(samples) ? "signal_without_text" : null;
  if (seconds > 3 || terms.length < 5) return null;
  const tokens = tokenized(text);
  const vocabulary = terms.map(tokenized).filter((term) => term.length > 0);
  // 只有连续匹配词典顺序，且几乎占满结果才算复述。单纯文字长或夹英文不够。
  let best = 0;
  for (let start = 0; start < vocabulary.length; start++) {
    let cursor = 0;
    let matches = 0;
    for (const term of vocabulary.slice(start)) {
      if (!term.every((token, offset) => tokens[cursor + offset] === token)) break;
      cursor += term.length;
      matches++;
    }
    if (matches >= 5 && matches / vocabulary.length >= 0.7) best = Math.max(best, cursor);
  }
  if (best > 0 && best / tokens.length >= 0.85 && tokens.length > seconds * 8) return "ordered_vocabulary_echo";
  return !echoOnly && tokens.length >= Math.max(18, seconds * 12) ? "dense_short_text" : null;
}

export function chooseCandidate(samples, first, second, terms, risk) {
  const suspect = risk === "ordered_vocabulary_echo";
  if (!second?.trim() || first.trim() === second.trim()) return suspect ? "withheld" : "first";
  if (NO_CONTENT.test(second.trim())) return suspect ? "withheld" : "first";
  if (!hasSignal(samples) || candidateRisk(samples, second, terms)) return suspect ? "withheld" : "first";
  if ((suspect || risk === "signal_without_text") && /[\p{L}\p{N}]/u.test(second)) return "second";
  return "first";
}

/** 产品最终听写与本地重放共用入口。首次解码在调用方，复听仍用同一份 PCM。 */
export async function recognizeCandidates(
  transcriber,
  samples,
  { audioId, signal, deadline, vocabulary = [], support, retry = false, dynamic = false } = {},
) {
  const terms =
    dynamic && support && samples.length <= SPEECH_SAMPLE_RATE * 2
      ? fitTerms(vocabulary, support).slice(0, 4)
      : vocabulary;
  signal?.throwIfAborted();
  const { text: first } = await transcriber.transcribe(samples, { signal, audioId, vocabulary: terms });
  signal?.throwIfAborted();
  if (!retry || (retry === ECHO_ONLY_RETRY && (samples.length > 3 * SPEECH_SAMPLE_RATE || !first.trim()))) {
    return { text: first };
  }
  const fitted = fitTerms(terms, support);
  const risk = fitted.length ? candidateRisk(samples, first, fitted, { echoOnly: retry === ECHO_ONLY_RETRY }) : null;
  if (!risk) return { text: first };
  const started = performance.now();
  const remaining = Math.min(RETRY_MS, (deadline ?? Number.POSITIVE_INFINITY) - started - 1_500);
  const describe = (selection, attempted, status) => ({
    risk,
    selection,
    attempted,
    status,
    extraMs: attempted ? Math.round(performance.now() - started) : 0,
  });
  const withheld = (diagnostic) => ({
    text: "",
    reason: "transcript_suspect",
    recovery: first,
    diagnostic,
  });

  if (remaining < 100) {
    const diagnostic = describe(risk === "ordered_vocabulary_echo" ? "withheld" : "first", false, "deadline");
    return diagnostic.selection === "withheld" ? withheld(diagnostic) : { text: first, diagnostic };
  }
  const timeout = AbortSignal.timeout(Math.floor(remaining));
  const secondSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let second;
  let status = "completed";
  let rejectOnAbort;
  try {
    const expired = new Promise((_, reject) => {
      rejectOnAbort = () => reject(secondSignal.reason);
      secondSignal.addEventListener("abort", rejectOnAbort, { once: true });
    });
    second = (
      await Promise.race([transcriber.transcribe(samples, { signal: secondSignal, audioId, vocabulary: [] }), expired])
    ).text;
  } catch {
    signal?.throwIfAborted();
    status = timeout.aborted ? "timeout" : "failed";
  } finally {
    secondSignal.removeEventListener("abort", rejectOnAbort);
  }
  signal?.throwIfAborted();
  const selection = chooseCandidate(samples, first, second, fitted, risk);
  const diagnostic = describe(selection, true, status);
  return selection === "withheld"
    ? withheld(diagnostic)
    : { text: selection === "second" ? second : first, diagnostic };
}
