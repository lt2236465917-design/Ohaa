import { Converter } from "opencc-js/cn2t";
import { formatDictationNumbers } from "./numbers.mjs";
import { protectMeaning, textFromModelOutput } from "./output.mjs";
import { polishInput, polishPromptWith } from "./polish-prompt.mjs";
import { NO_SPEECH_MARK, nativePromptWith, TASK_REMINDER } from "./prompt.mjs";
import { windowHints } from "./window-context.mjs";

// 语音输入：他说什么，就写成他想打出来的那段字（删口头禅、改口，分段分点）。
// 三种识别方式都能做，各步用的提示词和收尾都在这个目录里，别的任务不引用这里的东西。

/** 成品只有一段字，没有另外要存的原文 */
const done = (text) => ({ text, source: null });

// 整理丢掉短词时，仅自动交付形状明确的数字、技术名词和常见命令。
const CLEAR_SHORT_INPUT =
  /^(?:[+-]?\d+(?:[.,:]\d+)*(?:%|％)?|[A-Z][A-Z0-9]+|[A-Za-z]+[A-Z][A-Za-z0-9]+|[A-Z][a-z]{2,}|(?:git|npm|pnpm|node|cd|ls|pwd|exit|yes|no|ok|hello)(?: [\w./-]+){0,2}|\d{1,8}[年月日号分秒])$/u;
const FILLER = /^(?:Uh+|Um+|Hm+|Ah+|Er+|Eh+|Oh+|Na+|Ha+|None|Null)$/i;
const SHORT_PUNCTUATION = /[。！？!?]$/u;

// 已成形的单个数字、版本号或有明确拼写依据的名称。问号、整句和词典中另有写法的交给整理。
function literal(transcript, vocabulary, candidate) {
  const word = transcript.trim().replace(/。$/u, "");
  if (!word || word.length > 32 || FILLER.test(word)) return false;
  if (/^(?:[+-]?\d+(?:\.\d+)?%?|v\d+(?:\.\d+){1,4})$/u.test(word)) return true;
  if (!/^[a-zA-Z][a-zA-Z0-9]{1,31}$/u.test(word)) return false;
  const known = vocabulary.find((term) => term.toLowerCase() === word.toLowerCase());
  if (known) return known === word;
  return /[a-z][A-Z]/u.test(word) || (candidate?.risk === "split_compound" && candidate.selection === "second");
}

function finishPolish(output, transcript = "", terms = []) {
  const text = textFromModelOutput(output, transcript);
  if (text) return done(protectMeaning(transcript, text, terms));
  const raw = transcript.trim();
  if (!raw) return { ...done(""), reason: "transcript_empty" };
  const short = raw.replace(SHORT_PUNCTUATION, "");
  if (short.length <= 32 && !FILLER.test(short) && CLEAR_SHORT_INPUT.test(short)) return done(short);
  const reason =
    output?.trim() === NO_SPEECH_MARK ? "polisher_no_content" : output?.trim() ? "cleaned_empty" : "polisher_empty";
  return { ...done(""), reason, recovery: raw };
}

/** 直出：录音交给听音频的模型 */
const NATIVE = Object.freeze({
  system: (terms) => nativePromptWith(terms),
  reminder: TASK_REMINDER,
  finish: (output) => done(textFromModelOutput(output)),
});

/** 混合的整理那一步：转出来的文字交给文字模型 */
const POLISH = Object.freeze({
  system: (terms) => polishPromptWith(terms),
  input: polishInput,
  literal,
  finish: finishPolish,
});

/** 离线：转出来的文字去掉首尾空白直接交出，不经任何模型 */
const TRANSCRIBE = Object.freeze({
  finish: (transcript) => done(transcript.trim()),
});

const DICTATION = Object.freeze({ id: "dictate", native: NATIVE, polish: POLISH, transcribe: TRANSCRIBE });

/**
 * 成品的中文字形（set_mode_config 的 output_script，即设置里的 outputScript），值是 opencc 的地区字形。
 * 本机模型只会写简体，提示词也要求简体，所以要繁体时在各步收尾之后统一转；英文、数字、粤语用字（嘅、佢、咗）不变
 */
const SCRIPTS = Object.freeze({ simplified: null, "traditional-hk": "hk", "traditional-tw": "tw" });

/** 能填的字形，按界面上排的先后 */
export const OUTPUT_SCRIPTS = Object.freeze(Object.keys(SCRIPTS));

// 一张转换表要建二三十毫秒，第一次用到才建
const converters = new Map();
function converterOf(script) {
  if (!converters.has(script)) converters.set(script, Converter({ from: "cn", to: SCRIPTS[script] }));
  return converters.get(script);
}

/** 这一步照原样收尾，再把成品转成要的字形 */
const converted = (step, convert) =>
  Object.freeze({
    ...step,
    finish(...args) {
      const result = step.finish(...args);
      return {
        ...result,
        text: convert(result.text),
        ...(result.recovery ? { recovery: convert(result.recovery) } : {}),
      };
    },
  });

export const dictate = Object.freeze({
  id: "dictate",
  // start_audio 写内部名，set_mode_config 写发给服务端的名字
  mode: "voice_transcript",
  configMode: "transcript",
  /** 要客户端在 set_mode_config 里给的参数：没有，开口就能定。output_script 可以不给（老客户端不发），不给是简体 */
  parameters: Object.freeze([]),
  steps: Object.freeze(["native", "polish", "transcribe"]),
  /** 不认识的字形抛错：服务端报成协议错误，不悄悄按简体做 */
  bind(
    { output_script: script = "simplified", window_context: context, dictation_digits: digits = false } = {},
    allowContext = () => true,
  ) {
    if (!Object.hasOwn(SCRIPTS, script)) {
      throw new Error(`output_script 要是 ${OUTPUT_SCRIPTS.join(" / ")} 之一，现在是 ${JSON.stringify(script)}`);
    }
    if (typeof digits !== "boolean") throw new Error("dictation_digits 需要布尔值");
    const convert = script === "simplified" ? null : converterOf(script);
    const steps = convert
      ? Object.freeze({
          ...DICTATION,
          native: converted(NATIVE, convert),
          polish: converted(POLISH, convert),
          transcribe: converted(TRANSCRIBE, convert),
        })
      : DICTATION;
    // 只给最终成品格式化，保留原始转写用于预览、恢复和同次润色。
    const formatNumbers = convert
      ? (text, terms = []) => formatDictationNumbers(text, [...terms, ...terms.map(convert)])
      : formatDictationNumbers;
    const task = digits ? Object.freeze({ ...steps, formatNumbers }) : steps;
    const hints = context && allowContext() ? windowHints(context) : null;
    if (!hints) return task;
    // 不把摘录提前拼进请求。转码、转写期间都可能关闭看屏听写或进入安全输入。
    const reference = () => (allowContext() ? hints.reference : "");
    return Object.freeze({
      ...task,
      get contextTerms() {
        return allowContext() ? hints.terms : undefined;
      },
      native: {
        ...task.native,
        get reminder() {
          return reference() + TASK_REMINDER;
        },
      },
      polish: { ...task.polish, input: (transcript) => reference() + polishInput(transcript) },
    });
  },
});
