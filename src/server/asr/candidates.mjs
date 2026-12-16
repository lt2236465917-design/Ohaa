import { fitTerms } from "../../vocabulary/support.mjs";
import { SPEECH_SAMPLE_RATE } from "../audio/pcm.mjs";

const RETRY_MS = 1_500;
const SPELLING_MS = 500;
export const ECHO_ONLY_RETRY = "echo-only";
const tokenized = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[a-z0-9]+|\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [];
const NO_CONTENT = /^(?:[嗯呃额啊哦唔哎]+|uh+|um+|hm+|none|null|n\/a)[\s，。.!！？?…]*$/iu;

// 词表前可能有一个语气词。检查占比足够的连续区间，保留正常速度朗读、乱序列举和普通英文。
// 只有词序、两侧覆盖率和不合理的语速同时满足，才值得在同一份 PCM 上重新确认。
function orderedEcho(tokens, terms, samples) {
  if (terms.length < 5) return false;
  const entries = terms.map(tokenized).filter((term) => term.length > 0);
  const minimum = Math.max(5, Math.ceil(entries.length * 0.7));
  const coverage = Math.ceil(tokens.length * 0.85);
  if (tokens.length < minimum || coverage > entries.reduce((n, term) => n + term.length, 0)) return false;
  for (let start = 0; start <= entries.length - minimum; start++) {
    for (let offset = 0; offset <= tokens.length - coverage; offset++) {
      let cursor = offset;
      for (let i = start; i < entries.length; i++) {
        const term = entries[i];
        if (!term.every((token, j) => tokens[cursor + j] === token)) break;
        cursor += term.length;
        if (i - start + 1 >= minimum && cursor - offset >= coverage) return implausiblyFast(samples, tokens.length);
      }
    }
  }
  return false;
}

const FRAME = SPEECH_SAMPLE_RATE / 50;
function framePower(samples, start) {
  let energy = 0;
  for (let i = start; i < start + FRAME; i++) energy += samples[i] ** 2;
  return energy / FRAME;
}

// 两帧持续有能量才算有信号。保留句中的停顿，记录是否真的连读。
function activity(samples) {
  let consecutive = 0;
  let strongFrames = 0;
  let first = -1;
  let last = -1;
  let continuous = true;
  for (let start = 0; start + FRAME <= samples.length; start += FRAME) {
    const power = framePower(samples, start);
    if (power >= 0.02 ** 2) strongFrames++;
    consecutive = power >= 0.005 ** 2 ? consecutive + 1 : 0;
    if (consecutive < 2) continue;
    if (first < 0) first = start - FRAME;
    if (last >= 0 && start - last >= 11 * FRAME) continuous = false;
    last = start;
  }
  return first < 0 ? null : { first, end: last + FRAME, continuous, strongFrames };
}

// 按住热键后稍等再开口时，不能把开头的等待也算成说出词表的时间。
// 只在整段已匹配到高覆盖有序词表后估算，前后各留 200 ms，原音仍完整复听。
function implausiblyFast(samples, count) {
  if (count > (8 * samples.length) / SPEECH_SAMPLE_RATE) return true;
  const voiced = activity(samples);
  // 轻声朗读中偶尔敲一下键盘，不能让这一下代替了整句话。没有至少 200 ms
  // 明显高于判定底线的信号时，坚持按整段时长判断。
  if (!voiced || voiced.strongFrames < 10) return false;
  const start = Math.max(0, voiced.first - 10 * FRAME);
  const end = Math.min(samples.length, voiced.end + 10 * FRAME);
  return count > (8 * (end - start)) / SPEECH_SAMPLE_RATE;
}

// 极少数连读合成词的无词表拼写核对。麦克风停下前有时留下长而平稳的底噪，
// 取末尾 200 ms 的中位能量（跳过编码器收尾两帧）。只有连续至少 400 ms 不超过
// 底噪 1 dB 且峰值高出至少 10 dB 才略去这段，保留一帧余量。首轮与归档不变。
function spellingAudio(samples) {
  const frames = Math.floor(samples.length / FRAME);
  if (frames < 24) return samples;
  const power = (index) => framePower(samples, index * FRAME);
  const tail = Array.from({ length: 10 }, (_, i) => power(frames - i - 3)).sort((a, b) => a - b);
  const floor = Math.max(tail[5], 1e-7);
  let end = frames;
  while (end > 0 && power(end - 1) <= floor * 1.26) end--;
  if (frames - end < 20 || end < 6) return samples;
  for (let i = 0; i < end; i++) {
    if (power(i) >= 10 * floor) return samples.subarray(0, (end + 1) * FRAME);
  }
  return samples;
}

// 热词有时把单个英文合成词拆成小写词缀和词根。普通的两词短语（包括 every day）不能按此合并。
// 只核对中文句末标点下的连读，词典里有任一部分、明确的词组或既定写法时都尊重原文。
const SPLIT_COMPOUND =
  /^(aero|anti|astro|auto|bio|cyber|electro|geo|hyper|infra|inter|intra|macro|mega|micro|multi|nano|neuro|poly|proto|pseudo|semi|tele|ultra) ([a-z]{4,20})。$/;

function splitCompound(samples, text, terms) {
  const match = SPLIT_COMPOUND.exec(text.trim());
  if (!match) return false;
  const [, prefix, root] = match;
  const word = prefix + root;
  if (prefix === root || word.length < 5 * (samples.length / SPEECH_SAMPLE_RATE)) return false;
  if (terms.some((term) => tokenized(term).some((token) => token === prefix || token === root || token === word))) {
    return false;
  }
  return activity(samples)?.continuous === true;
}

// 桌面预览、语音翻译和关闭复听时仍要拦截。只检查实际送入该模型的词。
export function vocabularyEcho(samples, text, vocabulary, support) {
  if (!support || vocabulary.length < 5 || !text?.trim()) return false;
  return orderedEcho(tokenized(text), fitTerms(vocabulary, support), samples);
}

export function candidateRisk(samples, text, terms, { echoOnly = false } = {}) {
  const seconds = samples.length / SPEECH_SAMPLE_RATE;
  if (!text.trim()) return !echoOnly && seconds <= 3 && activity(samples) ? "signal_without_text" : null;
  if (terms.length < 5) return null;
  const tokens = tokenized(text);
  if (orderedEcho(tokens, terms, samples)) return "ordered_vocabulary_echo";
  if (splitCompound(samples, text, terms)) return "split_compound";
  return !echoOnly && seconds <= 3 && tokens.length >= Math.max(18, seconds * 12) ? "dense_short_text" : null;
}

export function chooseCandidate(samples, first, second, terms, risk) {
  if (risk === "split_compound") {
    // 无词典的独立结果必须逐字相同，唯一允许的变化是合上空格、首字母大写。
    const word = first.trim().replace(" ", "");
    return second?.trim() === word[0].toUpperCase() + word.slice(1) ? "second" : "first";
  }
  const suspect = risk === "ordered_vocabulary_echo";
  if (!second?.trim() || first.trim() === second.trim()) return suspect ? "withheld" : "first";
  if (NO_CONTENT.test(second.trim())) return suspect ? "withheld" : "first";
  if (!activity(samples) || candidateRisk(samples, second, terms)) return suspect ? "withheld" : "first";
  if ((suspect || risk === "signal_without_text") && /[\p{L}\p{N}]/u.test(second)) return "second";
  return "first";
}

/** 产品最终听写与本地重放共用入口。首次解码在调用方，复听仍用同一份 PCM。 */
export async function recognizeCandidates(
  transcriber,
  samples,
  { audioId, signal, deadline, vocabulary = [], support, guardEcho = false, retry = false, dynamic = false } = {},
) {
  const terms =
    dynamic && support && samples.length <= SPEECH_SAMPLE_RATE * 2
      ? fitTerms(vocabulary, support).slice(0, 4)
      : vocabulary;
  signal?.throwIfAborted();
  const { text: first } = await transcriber.transcribe(samples, { signal, audioId, vocabulary: terms });
  signal?.throwIfAborted();
  if (!retry) {
    if (!guardEcho || !vocabularyEcho(samples, first, terms, support)) return { text: first };
    return {
      text: "",
      reason: "transcript_suspect",
      recovery: first,
      diagnostic: {
        risk: "ordered_vocabulary_echo",
        selection: "withheld",
        attempted: false,
        status: "disabled",
        extraMs: 0,
      },
    };
  }
  if (retry === ECHO_ONLY_RETRY && !first.trim()) return { text: first };
  const fitted = fitTerms(terms, support);
  const risk = fitted.length ? candidateRisk(samples, first, fitted, { echoOnly: retry === ECHO_ONLY_RETRY }) : null;
  if (!risk) return { text: first };
  const started = performance.now();
  const budget = risk === "split_compound" ? SPELLING_MS : RETRY_MS;
  const remaining = Math.min(budget, (deadline ?? Number.POSITIVE_INFINITY) - started - 1_500);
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
    const confirmation = risk === "split_compound" ? spellingAudio(samples) : samples;
    second = (
      await Promise.race([
        transcriber.transcribe(confirmation, { signal: secondSignal, audioId, vocabulary: [] }),
        expired,
      ])
    ).text;
    // 只借第二次识别核对字母。保留首轮句号，不接收额外词、改字或缺失标点。
    if (risk === "split_compound" && typeof second === "string") second = second.trim().replace(/\.$/u, "。");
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
