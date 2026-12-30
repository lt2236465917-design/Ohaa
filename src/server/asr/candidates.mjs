import { fitTerms } from "../../vocabulary/support.mjs";
import { SPEECH_SAMPLE_RATE } from "../audio/pcm.mjs";
import { checkedName, distinctNames, mixedName, nameConflict, restoreMixedName, spokenName } from "./name-evidence.mjs";

const RETRY_MS = 1_500;
const CHECK_MS = 500;
const MAX_CHECK_MS = 850;
const OPTIONAL_CHECKS = new Set([
  "quantity_bound",
  "vocabulary_fragment",
  "context_conflict",
  "name_conflict",
  "level_drop",
]);
export const ECHO_ONLY_RETRY = "echo-only";
export const GUARDED_RETRY = "guarded";
const tokenized = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[a-z0-9]+|\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [];
const NO_CONTENT = /^(?:[嗯呃额啊哦唔哎]+|uh+|um+|hm+|none|null|n\/a)[\s，。.!！？?…]*$/iu;

// 模型可能从词表中间开始照抄。只看这一串占转写的比例，不能因前面还有未读的词就放过它。
// 允许少量语气词；有正常句首时，要求更长的连续词表直接占据句尾。正常语速的列举保留。
function orderedEcho(tokens, terms, samples) {
  if (terms.length < 5 || tokens.length < 5) return false;
  const entries = terms.map(tokenized).filter((term) => term.length > 0);
  const coverage = Math.ceil(tokens.length * 0.85);
  const half = Math.ceil(tokens.length / 2);
  if (half > entries.reduce((n, term) => n + term.length, 0)) return false;
  for (let start = 0; start <= entries.length - 5; start++) {
    for (let offset = 0; offset <= tokens.length - half; offset++) {
      let cursor = offset;
      for (let i = start; i < entries.length; i++) {
        const term = entries[i];
        if (!term.every((token, j) => tokens[cursor + j] === token)) break;
        cursor += term.length;
        const count = i - start + 1;
        if ((count >= 5 && cursor - offset >= coverage) || (count >= 8 && cursor === tokens.length))
          return implausiblyFast(samples, tokens.length);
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

// 停顿后说话声变轻时，后半句的英文有时会解成一个更常见的近音词。只给无词表复听
// 调平音量，不切掉停顿，不改首轮、预览或存档。没有时间戳，文字位置只用于排除前半句。
function levelAfterPause(samples, position, rechecking) {
  const power = Array.from({ length: Math.floor(samples.length / FRAME) }, (_, i) => framePower(samples, i * FRAME));
  const quantile = (values, fraction) => values.sort((a, b) => a - b)[Math.floor(values.length * fraction)];
  const loud = quantile(power.slice(), 0.9);
  if (loud < 0.02 ** 2) return null;
  const threshold = loud / 16; // 比响亮段低 12 dB，忽略单帧脉冲
  let first = -1,
    last = -1,
    start = 0,
    end = 0;
  for (let i = 0; i < power.length; i++) {
    if (power[i] < threshold || ((power[i - 1] ?? 0) < threshold && (power[i + 1] ?? 0) < threshold)) continue;
    if (first === -1) first = i;
    if (last - first >= 40 && power.length - i >= 40 && i - last - 1 > end - start) {
      start = last + 1;
      end = i;
    }
    last = i;
  }
  // 至少停顿 300 ms。单独发起复听时，要求两侧各有一秒有效信号，避免短促
  // 收尾触发额外推理。已有专名复听时，半秒信号即可用来估计音量。
  if (end - start < 15 || last - end < 40 || position < (start - first) / (last - first)) return null;
  const before = power.slice(first, start);
  const after = power.slice(end, last + 1);
  const minimum = rechecking ? 25 : 50;
  if ([before, after].some((part) => part.filter((p) => p >= threshold).length < minimum)) return null;
  const left = quantile(before, 0.75);
  const right = quantile(after, 0.75);
  // 至少相差 6 dB，后段也要明显高于停顿底噪。增益在停顿内渐变，留出峰值余量。
  if (left < 4 * right || right < 0.01 ** 2 || right < 8 * quantile(power.slice(start, end), 0.5)) return null;
  const from = start * FRAME,
    to = end * FRAME;
  let peak = 0;
  for (let i = from; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = Math.min(Math.sqrt(left / right), 4, 0.98 / peak);
  if (gain < 2) return null;
  // 模型按固定窗口编码，热键按下后等多久开口也会改变分块。保留 800 ms 起音余量，
  // 不足就补静音；若更早就有持续的低声信号，宁可不裁。
  const trim = first - 40;
  const early = trim > 0 && activity(samples.subarray(0, trim * FRAME));
  const shift = early && early.end - early.first >= 5 * FRAME ? 0 : -trim * FRAME;
  const adjusted = new Float32Array(samples.length + shift);
  adjusted.set(samples.subarray(Math.max(0, -shift)), Math.max(0, shift));
  for (let i = from; i < samples.length; i++)
    adjusted[i + shift] *= i < to ? 1 + ((gain - 1) * (i - from)) / (to - from) : gain;
  return adjusted;
}

// 两帧持续有能量才算有信号。保留句中的停顿，记录是否真的连读。
export function activity(samples) {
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

// 单个语气音可能是在回答问题。只有整段接近静音，连两帧人声都没有，
// 且用户未专门指定该词时才暂停交付。原识别结果仍可从悬浮条取回。
function quietFiller(samples, text, terms) {
  if (!samples.length || samples.length > 1.5 * SPEECH_SAMPLE_RATE) return false;
  const word = text
    .trim()
    .toLowerCase()
    .replace(/[。.]$/u, "");
  if (!/^(?:[嗯呃额唔哦]|uh|um|hm)$/u.test(word)) return false;
  if (terms.some((term) => term.toLowerCase() === word) || activity(samples)) return false;
  let power = 0;
  for (const x of samples) {
    if (Math.abs(x) >= 0.02) return false;
    power += x * x;
  }
  return power < samples.length * 0.001 ** 2;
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

// 有的复述只发生在一句正常听写的末尾，整句覆盖率很低。末尾连续命中词表
// 最后几个长词只触发一次核对，正常列举不能仅凭词序被丢弃。
function glossaryTail(text, tokens, terms) {
  if (terms.length < 3) return null;
  const suffix = terms.slice(-3).map(tokenized);
  const last = suffix.flat();
  if (last.join("").length < 14 || new Set(suffix.map((t) => t.join(""))).size !== 3) return null;
  if (
    !last.some((t) => /[a-z]/u.test(t)) ||
    /如下|依次|分别|包括|例如|比如|列举|列出|需要|清单|名单|列表|[：:、]/u.test(text)
  )
    return null;
  const tail = tokenized(
    text
      .trim()
      .replace(/[，,。.!！？?]+$/u, "")
      .split(/[，,。.!！？?；;]/u)
      .at(-1),
  );
  if (tail.length < last.length) return null;
  for (let extra = 0; extra <= 2; extra++) {
    const start = tokens.length - last.length - extra;
    if (start < 3 || !last.every((token, i) => tokens[start + i] === token)) continue;
    if (extra && !terms.some((term) => tokenized(term).join("") === tokens.slice(-extra).join(""))) continue;
    let offset = start;
    for (let i = terms.length - 4; i >= 0; i--) {
      const entry = tokenized(terms[i]);
      if (!entry.every((token, j) => tokens[offset - entry.length + j] === token)) break;
      offset -= entry.length;
    }
    if (offset >= 3 && offset >= tokens.length - tail.length) return offset;
  }
  return null;
}

const APPROX =
  /[零〇一二两三四五六七八九十百千万亿\d](?:个百分点|分钟|小时|公斤|千克|美元|[分元天秒次个件人折%％])?\s*(左右|上下)(?=[，。！？,!?;；]|$)/u;
const BOUND = /^(?:以上|以下|之上|之下|以内)$/u;
const DIGIT = /[\d零〇一二两三四五六七八九十百千万亿]/u;
const QUALIFIER = /[不未无没否勿禁别应能须需改撤删增减保留关开要元克升秒米折点天件人约超过少多高低大小上下左右内外]/u;
const SINGLE_LETTER = /^[^a-zA-Z\d.]*\p{Script=Han} +[A-Z] +\p{Script=Han}[^a-zA-Z\d.]*$/u;
const compact = (text) => text.replace(/\s+/gu, "");
function reversedFragment(term, text) {
  if (!/^\p{Script=Han}{2}$/u.test(term) || term[0] === term[1]) return false;
  const x = text.indexOf(term[0]),
    y = text.indexOf(term[1]);
  // 正序的两字可能真是被语气词打断的名称，逆序且同一短语才核对。
  return y >= 0 && x > y && x - y <= 6 && /^\p{Script=Han}+$/u.test(text.slice(y, x));
}

// 不因普通中文里恰好出现一个词典用字就替换。复听只能消除孤立的词表片段，
// 或核对单个字母旁的中文。其余字、标点、数字、否定、已经命中的名称都要保留。
function fragment(text, terms) {
  const t = compact(text).toLowerCase();
  if (t.length < 6 || t.length > 64 || !/\p{Script=Han}/u.test(t)) return false;
  if (terms.some((term) => t.includes(compact(term).toLowerCase()))) return false;
  return SINGLE_LETTER.test(text) || terms.some((term) => reversedFragment(term, t));
}

function unpromptedCorrection(first, second, terms) {
  const letter = SINGLE_LETTER.test(first);
  const a = letter ? first.replace(/ +([A-Z]) +/u, "$1") : first;
  const b = second;
  if (a.length !== b.length || a === b) return false;
  let i = 0,
    end = a.length;
  while (a[i] === b[i]) i++;
  while (a[end - 1] === b[end - 1]) end--;
  const from = a.slice(i, end),
    to = b.slice(i, end);
  if (i < 2 || end >= a.length || ![from, to].every((v) => /^\p{Script=Han}{1,2}$/u.test(v))) return false;
  const change = from + to;
  if (DIGIT.test(change) || QUALIFIER.test(change) || /[甲乙丙丁戊己庚辛壬癸分等]/u.test(change)) return false;
  if (letter) return from.length === 1 && /[A-Z]/u.test(a[i - 1]) && /\p{Script=Han}/u.test(a[end]);
  return terms.some((term) => reversedFragment(term, a) && term[1] === from[0] && !b.includes(term[1]));
}

// 词表偶尔让普通短句多出量词或儿化音。这里只描述可核对的差别，不据此改写。
// 必须有同一段原声的无词表解码逐字支持，句子里已经出现的专名不参与。
const RATE_CLASSIFIER =
  /((?:[月周年天]|小时|月费|年费|价格|收费|租金)(?:是|要|只要|才|大概|大约)?[零〇一二两三四五六七八九十百千万\d.点]+)道(?=的(?:账[号户]|会员|订阅|套餐|服务|软件|产品|方案|费用)[吧呢吗啊呀]?(?:[，。！？?!,]|$))/u;
const DURATION_QUESTION =
  /(?<=还差|还要|还剩下?|需要|还得等|要用|要花|大概花)多少(?:个?人|个)?(?:[？?，,。](?:那|这|的)?)?之间(?=(?:才|能|可以|就能|才能)?(?:做完|结束|完成|搞定|办完|到达|出发|开始|上线|交付)[呢吗]?[。？?]?$)/u;
const ER_SUFFIX =
  /(?:界面|页面|网页|窗口|标签|链接|文档|表格|文件夹?|浏览器|程序|进程|项目|任务|菜单|按钮|应用|账号|设备|屏幕|软件)儿(?=了?[吧吗呢呀啊]?[。！？?!]?$)/u;

function contextCheck(text, terms) {
  if (text.length < 5 || text.length > 64 || !/道|之间|儿/u.test(text)) return null;
  const lower = compact(text).toLowerCase();
  if (terms.some((term) => lower.includes(compact(term).toLowerCase()))) return null;
  if (RATE_CLASSIFIER.test(text)) return text.replace(RATE_CLASSIFIER, "$1刀");
  if (ER_SUFFIX.test(text)) return text.replace(ER_SUFFIX, (word) => word.slice(0, -1));
  if (DURATION_QUESTION.test(text)) return text.replace(DURATION_QUESTION, "多少时间").replace(/。$/u, "？");
  return null;
}

// 桌面预览、语音翻译和关闭复听时仍要拦截。只检查实际送入该模型的词。
export function vocabularyEcho(samples, text, vocabulary, support) {
  if (!support || vocabulary.length < 5 || !text?.trim()) return false;
  return orderedEcho(tokenized(text), fitTerms(vocabulary, support), samples);
}

export function candidateRisk(samples, text, terms, { echoOnly = false } = {}) {
  const seconds = samples.length / SPEECH_SAMPLE_RATE;
  if (!text.trim()) return !echoOnly && seconds <= 3 && activity(samples) ? "signal_without_text" : null;
  const tokens = tokenized(text);
  if (orderedEcho(tokens, terms, samples)) return "ordered_vocabulary_echo";
  if (glossaryTail(text, tokens, terms) !== null) return "glossary_tail";
  if (terms.length < 5) return null;
  if (splitCompound(samples, text, terms)) return "split_compound";
  if (
    seconds <= 8 &&
    APPROX.test(text) &&
    !/大概|大约|差不多|约为|大致|估计|将近|接近|估算|可能|预计|约\s*[\d零一二两三四五六七八九十百千万亿]/u.test(text)
  )
    return "quantity_bound";
  if (seconds <= 8 && fragment(text, terms)) return "vocabulary_fragment";
  if (seconds <= 8 && contextCheck(text, terms)) return "context_conflict";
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
  if (!activity(samples)) return suspect ? "withheld" : "first";
  const other = candidateRisk(samples, second, terms);
  if (other && !OPTIONAL_CHECKS.has(other)) return suspect ? "withheld" : "first";
  if (risk === "context_conflict") return contextCheck(first, terms) === second ? "second" : "first";
  if (risk === "quantity_bound") {
    // 同一数值、单位和上下文，只接受无词表原声中明确的界限。绝不拼接两段话。
    const match = APPROX.exec(first);
    if (!match || APPROX.test(first.slice(match.index + match[0].length))) return "first";
    const bound = second.slice(match.index + match[0].length - match[1].length, match.index + match[0].length);
    return BOUND.test(bound) && first.replace(APPROX, (part) => part.slice(0, -2) + bound) === second
      ? "second"
      : "first";
  }
  if (risk === "vocabulary_fragment") return unpromptedCorrection(first, second, terms) ? "second" : "first";
  if (risk === "glossary_tail") {
    const a = tokenized(first),
      b = tokenized(second),
      start = glossaryTail(first, a, terms);
    if (start === null || b.length < start || !a.slice(0, Math.ceil(start * 0.7)).every((v, i) => v === b[i]))
      return "first";
    // 前半句已有的名称和限定不随词表尾巴一起丢掉。数字、金额或比较符
    // 还可能带有分隔符和正负号，不能只对比分词后的数字。
    if (/[\d<>≤≥%￥$€£]/u.test(first + second)) return "first";
    const prefix = a.slice(0, start);
    const facts = (tokens) => tokens.filter((t) => DIGIT.test(t) || QUALIFIER.test(t) || t === "分").join("");
    if (a.slice(start).some((t) => DIGIT.test(t))) return "first";
    if (facts(prefix) !== facts(b)) return "first";
    for (const term of terms) {
      const name = tokenized(term);
      if (!name.length) continue;
      const at = prefix.findIndex((v, i) => v === name[0] && name.every((word, j) => prefix[i + j] === word));
      if (at >= 0 && !name.every((word, j) => b[at + j] === word)) return "first";
    }
    if (a.slice(start).some((t) => /[a-z]/u.test(t) && b.includes(t))) return "first";
    return b.join("").length <= a.join("").length - 10 ? "second" : "first";
  }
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
  const firstAt = performance.now();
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
  const guarded = retry === GUARDED_RETRY;
  if ((guarded || retry === ECHO_ONLY_RETRY) && !first.trim()) return { text: first };
  if (!guarded && quietFiller(samples, first, terms)) return { text: "", reason: "transcript_quiet", recovery: first };
  const fitted = fitTerms(terms, support);
  const checkMixed =
    guarded &&
    support?.kind === "hotwords" &&
    samples.length >= 2 * SPEECH_SAMPLE_RATE &&
    samples.length <= 12 * SPEECH_SAMPLE_RATE;
  if (!fitted.length && !checkMixed) return { text: first };
  const initialRisk = guarded
    ? orderedEcho(tokenized(first), fitted, samples) && "ordered_vocabulary_echo"
    : candidateRisk(samples, first, fitted, { echoOnly: retry === ECHO_ONLY_RETRY });
  const conflict =
    guarded &&
    fitted.length > 0 &&
    !initialRisk &&
    samples.length <= 12 * SPEECH_SAMPLE_RATE &&
    (await nameConflict(first, fitted));
  const mixed = checkMixed && !initialRisk && !conflict?.mentions && mixedName(first, vocabulary);
  const leveled = mixed && levelAfterPause(samples, mixed.position, Boolean(conflict));
  signal?.throwIfAborted();
  if (!fitted.length && !leveled) return { text: first };
  const risk = initialRisk || (conflict && "name_conflict") || (leveled && "level_drop");
  if (!risk) {
    const candidate = guarded ? await distinctNames(first, fitted) : { text: first };
    signal?.throwIfAborted();
    return candidate;
  }
  const started = performance.now();
  // 原生识别在请求超时后仍可能占用工作进程。可选的中文核对按首轮耗时留出
  // 余量，预计连首轮都跑不完时就不排队，给后续听写让路。
  const firstMs = started - firstAt;
  const check = OPTIONAL_CHECKS.has(risk);
  const budget = check
    ? Math.min(MAX_CHECK_MS, Math.max(CHECK_MS, Math.ceil(firstMs * 1.25)))
    : risk === "split_compound"
      ? CHECK_MS
      : RETRY_MS;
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

  if (remaining < 100 || (check && firstMs >= remaining)) {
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
    const confirmation = leveled || (risk === "split_compound" ? spellingAudio(samples) : samples);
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
  if (conflict || leveled) {
    const checked = conflict && second && activity(samples) && (await checkedName(first, second, conflict, fitted));
    signal?.throwIfAborted();
    const base = checked?.text ?? first;
    const text = leveled && second ? restoreMixedName(base, second, mixed) : base;
    if (!checked && text === first) return { text, diagnostic: describe("first", true, status) };
    return {
      ...(checked && { ...checked, rejectedName: conflict.term, verifiedName: !checked.pronunciation }),
      text,
      diagnostic: describe("second", true, status),
    };
  }
  const selection = chooseCandidate(samples, first, second, fitted, risk);
  const diagnostic = describe(selection, true, status);
  if (selection === "withheld") return withheld(diagnostic);
  if (selection === "second" && risk === "ordered_vocabulary_echo") {
    const name = first.match(/^[a-z]{3,}(?=[\s，、,])/i)?.[0];
    if (name) {
      const candidate = guarded ? await spokenName(second, name, fitted) : { text: second };
      signal?.throwIfAborted();
      return { ...candidate, diagnostic, rejectedName: name, ...(candidate.text !== second && { verifiedName: true }) };
    }
  }
  return { text: selection === "second" ? second : first, diagnostic };
}
