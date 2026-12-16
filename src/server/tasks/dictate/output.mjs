import { Converter } from "opencc-js/t2cn";
import { NO_SPEECH_MARK } from "./prompt.mjs";

// 模型的原始输出 → 要贴出去的文字。两条链路的最后一步都是它：不管成品是听录音写的（原生），
// 还是拿转写出的原文润色的（本地转写），收尾的规矩一样。
// 下面几样都是模型偶尔写坏的地方，提示词里说了也压不住，所以在代码里兜底。
// 数字来自同一批 60 条真实录音跑 12 遍，共 720 条成品。

const toSimplified = Converter({ from: "t", to: "cn" });
const INTERNAL_PREFIX = /^(get_prompt)[ \t]*\r?\n\s*/i;
const KNOWN_LEAK = /^(me|the|thought|get_prompt|any|особен)(?:\.?(?=\p{Script=Han})|[ \t]*\r?\n\s*)/iu;

function hasWord(transcript, word) {
  return transcript
    .toLowerCase()
    .split(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{N}_]+/u)
    .includes(word.toLowerCase());
}

/**
 * 没有人声（标记）或没有输出时是空字符串。
 * - 繁转简：提示词里写了"一律写简体字"，模型仍会在一长段话中间冒出"這個"，同一条录音 6 遍里出现 5 遍。
 * - 去掉最后的句号：原版近两个月的成品里，以陈述句收尾的有八成多不带句号，中间各段的句号都在。
 */
export function textFromModelOutput(output, transcript = "") {
  const text = (output ?? "").trim();
  if (text === NO_SPEECH_MARK) return "";
  const leak = text.match(transcript.trim() ? KNOWN_LEAK : INTERNAL_PREFIX);
  const content = leak && !hasWord(transcript, leak[1]) ? text.slice(leak[0].length) : text;
  return toSimplified(content).replace(/。$/, "").trim();
}

// 整理可以改写、去重和修正口误。只在其余内容吻合、唯独关键事实相反时采用原文。
// 不从两份文本拼接一句新话，也不把这条规则用于翻译或没有原文的直出。
const REVISION = /不对|说错|更正|改成|改为|应该是|我是说|不是|\b(?:i mean|sorry|rather)\b/iu;
const NUMBER = /[+-]?\d+(?:\.\d+)*/gu;
const UNIT =
  /(?<=\d)(?:%|[万亿]?(?:美元|欧元|日元|英镑|元)|公斤|千克|毫克|克|毫升|升|毫米|厘米|千米|米|天|小时|分钟|秒|(?:kg|mg|g|ml|l|km|cm|mm|m|ms|s|kb|mb|gb|tb|usd|eur|cny|jpy|gbp)\b)/gu;
const CURRENCY = /#(?:元|日元|英镑|(?:usd|eur|cny|gbp|jpy)\b)/gu;
const CONVERSION = /折合|兑换|换算|\bconvert/iu;
const SYMBOL = {
  公斤: "kg",
  千克: "kg",
  毫克: "mg",
  克: "g",
  毫升: "ml",
  升: "l",
  毫米: "mm",
  厘米: "cm",
  千米: "km",
  米: "m",
  秒: "s",
  美元: "usd",
  欧元: "eur",
  cny: "元",
  jpy: "日元",
  gbp: "英镑",
};

// 只做冲突比较，不拿这里的换写当成品。裸的“四点七”还可能是时间，不推断。
const digits = (v) =>
  v.replace(/[零〇一二三四五六七八九点]/gu, (d) =>
    d === "点" ? "." : String(d === "〇" ? 0 : "零一二三四五六七八九".indexOf(d)),
  );

// 只核对有明确单位、位值完整的中文数。跳过“三五万元”“一千二元”这样的范围或省略。
function measuredNumber(raw) {
  const [whole, fraction] = digits(raw.replaceAll("两", "二")).split(".");
  const places = whole.match(/^(?:([1-9])千)?(?:([1-9])百)?(0)?(?:([1-9]?)十)?([1-9])?$/u);
  if (!places) return raw;
  const [, thousands, hundreds, zero, tens, ones] = places;
  // 跨位必须有“零”。“一百零五”是 105，“一百五”不能照此推断。
  const gap = (thousands && !hundreds && (tens != null || ones)) || (hundreds && tens == null && ones);
  if (whole !== "0" && Boolean(zero) !== Boolean(gap)) return raw;
  if (zero && tens === "") return raw;
  const integer = (thousands ?? "0") + (hundreds ?? "0") + (tens === "" ? "1" : (tens ?? "0")) + (ones ?? "0");
  return integer.replace(/^0+(?=\d)/u, "") + (fraction ? `.${fraction}` : "");
}

// 只移小数点，不用浮点数。这样“1 万元”可与“10,000 元”核对，且保留币种。
function scaledAmount(_, whole, fraction = "", scale) {
  const places = scale === "万" ? 4 : 8;
  const rest = fraction.slice(places);
  return whole + fraction.slice(0, places).padEnd(places, "0") + (rest ? `.${rest}` : "");
}

function compact(value) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\bwon['’]t\b/gu, "will not")
    .replace(/\bcan['’]t\b/gu, "cannot")
    .replace(/n['’]t\b/gu, " not")
    .replace(/\s+/gu, "")
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))|[。!?.,]$/gu, "")
    .replace(
      /百分之([零〇一二两三四五六七八九十百千]{1,7}(?:点[零〇一二三四五六七八九]{1,6})?)(?![零〇一二两三四五六七八九十百千万亿点])/gu,
      (original, n) => {
        const value = measuredNumber(n);
        return value === n ? original : `${value}%`;
      },
    )
    .replace(
      /(?:版本|v)[零〇一二三四五六七八九](?:点[零〇一二三四五六七八九]{1,4}){1,4}(?![零〇一二三四五六七八九十百千万亿点])/gu,
      digits,
    )
    .replace(
      /(?<![零〇一二两三四五六七八九十百千万亿点\d.])[零〇一二两三四五六七八九十百千]{1,7}?(?:点[零〇一二三四五六七八九]{1,6})?(?=[万亿]?(?:元|美元|欧元|日元|英镑)|公斤|千克|毫克|克|毫升|升|毫米|厘米|千米|米|天|小时|分钟|秒)/gu,
      measuredNumber,
    )
    .replace(/[负−](?=\d)/gu, "-")
    .replace(/(?<![.\d])(\d+)(?:\.(\d+))?([万亿])(?=元|美元|欧元|日元|英镑)/gu, scaledAmount)
    .replace(UNIT, (unit) => SYMBOL[unit] ?? unit);
}

function flippedNegation(a, b, original) {
  if (a.length < b.length) return flippedNegation(b, a, original);
  const n = a.length - b.length;
  if (n > 5) return false;
  // 礼貌词替换禁令也会反转原意。只比较动作逐字相同的完整短句。
  const prohibition = /^(?:不要|不许|禁止|切勿|严禁|请勿|请别|别(?!人|的))(?!不|别|勿)([^,。!?;]+)$/u;
  if (b.startsWith("请") && a.match(prohibition)?.[1] === b.slice(1)) return true;
  if (n === 0 && a.startsWith("请") && b.match(prohibition)?.[1] === a.slice(1)) return true;
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  if (n === 0) {
    const opposed = (yes, no) =>
      (yes === "已经" && no === "尚未") || (/^(?:可以|允许)$/u.test(yes) && /^(?:禁止|不许|不能|不得)$/u.test(no));
    const x = a.slice(i, i + 2),
      y = b.slice(i, i + 2);
    return (opposed(x, y) || opposed(y, x)) && a.slice(i + 2) === b.slice(i + 2);
  }
  const difference = a.slice(i, i + n);
  if (a.slice(i + n) !== b.slice(i)) return false;
  // “不不发”整理成“不发”，否定仍在。紧连的重复不应被重新补回。
  if (i >= n && a.slice(i - n, i) === difference) return false;
  if (/^(?:不|没|没有|未|无|别|勿|不要|不用|禁止|不许|切勿)$/u.test(difference)) return true;
  return /^(?:no|not|never|donot)$/u.test(difference) && /(?:\b(?:no|not|never|cannot)|n['’]t)\b/iu.test(original);
}

// 编号的前导零、版本的末位零都不能删。普通数量用十进制字符串比较，不经过浮点数。
const IDENTIFIER =
  /(?:编号|单号|订单|工号|序列号|邮编|号码?|验证码|取件码|版本号?|(?:^|[^a-z])(?:v|version|id|code|pin))[:#为是]?$/u;
function amount(value, offset, text) {
  if (value.split(".").length > 2 || IDENTIFIER.test(text.slice(Math.max(0, offset - 14), offset))) return value;
  return value.replace(/^([+-]?)0+(?=\d)/u, "$1").replace(/(\.\d*?[1-9])0+$|\.0+$/u, "$1");
}

// 分开定位末句和连接词，避免长段复述“不是”时反复回溯。含糊的多重否定不猜。
function correctionParts(text) {
  const tail = text.length - text.split(/[,。!?;]/u).at(-1).length;
  const no = text.indexOf("不是");
  if (no >= 0 && no === text.lastIndexOf("不是")) {
    const rest = text.slice(no + 2);
    const cue = rest.match(/[,。!?;]?(?:而是|应该是|是)/u);
    if (cue?.index) {
      const start = no + 2 + cue.index + cue[0].length;
      if (start >= tail && start < text.length)
        return [text.slice(0, no) + rest.slice(0, cue.index), text.slice(start)];
    }
  }
  const cues =
    /[,。!?;](?:imean|sorry|rather|不是(?=[,。!?;]))|[,。!?;]?(?:不对|说错了?|更正(?:一下)?|改成|改为|应该是|我是说)/gu;
  for (const cue of text.matchAll(cues)) {
    const end = cue.index + cue[0].length;
    const start = end + Number(/[,。!?;]/u.test(text[end]));
    if (cue.index && start >= tail && start < text.length) return [text.slice(0, cue.index), text.slice(start)];
  }
  return null;
}

// 只看整理后恰好留下被否定部分的情况。不能拿第一组数字替代最后一次改口。
function droppedCorrection(a, b, raw) {
  const parts = correctionParts(a);
  if (!parts) return false;
  const [prior, next] = parts;
  if (prior.replace(NUMBER, amount) !== b.replace(NUMBER, amount)) return false;
  if (flippedNegation(prior, next, raw)) return true;
  // 改口可以省去主语。只有动作也相同时才判断是否反转。
  const action = /(不可以|不允许|禁止|不许|不能|不得|不要|别|可以|允许|要|[请先](?!不|勿|别))([^,。!?;]+)$/u;
  const x = prior
      .split(/[,。!?;]/u)
      .at(-1)
      .match(action),
    y = next.match(action);
  if (x && y && x[2] === y[2] && /^[不禁别]/u.test(x[1]) !== /^[不禁别]/u.test(y[1])) return true;
  if (CONVERSION.test(raw) || prior.match(/(?<=\d)[万亿]/u)?.[0] !== next.match(/(?<=\d)[万亿]/u)?.[0]) return false;
  const left = [...prior.matchAll(NUMBER)],
    right = next.match(NUMBER) ?? [];
  if (!right.length || left.length !== right.length) return false;
  const unit = (value) => value.match(UNIT)?.at(-1);
  const before = unit(prior),
    after = unit(next);
  // “编号 007，不对，007”中，改口处省略了“编号”，依然要按同一编号格式核对前导零。
  const different = left.some((m, i) => amount(m[0], m.index, prior) !== amount(right[i], m.index, prior));
  // 量纲和数值一起变动时可能是在换算。
  if (before && after && before !== after)
    return !different || [before, after].every((v) => /^(?:元|日元|英镑|usd|eur)$/u.test(v));
  return different;
}

export function protectMeaning(transcript, polished) {
  const raw = transcript.trim().replace(/。$/u, "");
  if (!raw || raw === polished) return polished;
  const a = compact(raw);
  const b = compact(polished);
  if (!b || a === b || a.replace(NUMBER, amount) === b.replace(NUMBER, amount)) return polished;
  if (flippedNegation(a, b, a.length > b.length ? raw : polished)) return raw;
  if (/\d/u.test(a)) {
    // 数值或单位单独改变。换算同时改变数值和单位，保留整理结果。
    const lhs = a.replace(NUMBER, "#");
    const rhs = b.replace(NUMBER, "#");
    if (lhs === rhs || a.replace(UNIT, "") === b.replace(UNIT, "")) return raw;
    // 改币种并改金额，不能按普通计量换算放行。
    if (lhs.replace(CURRENCY, "¤") === rhs.replace(CURRENCY, "¤") && !CONVERSION.test(raw)) return raw;
  }
  // 最后一个独立分句整段消失，且带有指令或具体数字。普通收尾和口吃重复仍交给整理。
  if (REVISION.test(raw) && droppedCorrection(a, b, raw)) return raw;
  const last = raw.match(/^(.+)[。！？!?，,]\s*([^。！？!?，,]+)$/su);
  const tail = last && compact(last[2]);
  if (
    last &&
    compact(last[1]) === b &&
    !REVISION.test(last[2]) &&
    !(/\d/u.test(b) && /^not\s+[+-]?\d+(?:\.\d+)?%?\.?$/iu.test(last[2])) &&
    (/\d/u.test(tail) || /不要|禁止|不能|不许|^别(?!人|的)|切勿|请勿|\b(?:not|never)\b/iu.test(last[2])) &&
    !b.includes(tail)
  )
    return raw;
  return polished;
}
