import { Converter } from "opencc-js/t2cn";
import {
  checkPeriodBoundary,
  digits,
  formatDictationNumbers,
  measuredNumber,
  numberCue,
  rangeForComparison,
} from "./numbers.mjs";
import { NO_SPEECH_MARK } from "./prompt.mjs";

// 模型的原始输出 → 要贴出去的文字。两条链路的最后一步都是它：不管成品是听录音写的（原生），
// 还是拿转写出的原文润色的（本地转写），收尾的规矩一样。
// 下面几样都是模型偶尔写坏的地方，提示词里说了也压不住，所以在代码里兜底。
// 数字来自同一批 60 条真实录音跑 12 遍，共 720 条成品。

export const toSimplified = Converter({ from: "t", to: "cn" });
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
const REVISION = /不对|说错|更正|改成|改为|应该是|我是说|不是|[，,]哦?不[，,]|\b(?:i mean|sorry|rather)\b/iu;
const NUMBER = /[+-]?\d+(?:\.\d+)*/gu;
const UNIT =
  /(?<=\d)(?:%|[千万亿]?(?:美元|欧元|日元|英镑|元)|公斤|千克|毫克|克|毫升|升|毫米|厘米|千米|公里|米|天|小时|分钟|秒|分(?!之[零一二三四五六七八九十\d])|折|个百分点|(?:kg|mg|g|ml|l|km|cm|mm|m|ms|s|kb|mb|gb|tb|usd|eur|cny|jpy|gbp)\b)/gu;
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
  公里: "km",
  米: "m",
  秒: "s",
  美元: "usd",
  欧元: "eur",
  cny: "元",
  jpy: "日元",
  gbp: "英镑",
  人民币: "元",
  rmb: "元",
  "¥": "元",
  "€": "eur",
  "£": "英镑",
  $: "usd",
};

// 只移小数点，不用浮点数。这样“1 万元”可与“10,000 元”核对，且保留币种。
function scaledAmount(_, whole, fraction = "", scale) {
  const places = scale === "千" ? 3 : scale === "万" ? 4 : 8;
  const rest = fraction.slice(places);
  return whole + fraction.slice(0, places).padEnd(places, "0") + (rest ? `.${rest}` : "");
}

function compact(value) {
  return (
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/^(?:嗯+|呃+|额+|啊+)[,。!\s]+/u, "")
      .replace(/\bwon['’]t\b/gu, "will not")
      .replace(/\bcan['’]t\b/gu, "cannot")
      .replace(/n['’]t\b/gu, " not")
      .replace(/\s+/gu, "")
      .replace(/(?<=\d),(?=\d{3}(?:\D|$))|[。!?.,]$/gu, "")
      .replace(
        /百分之([零〇一二两三四五六七八九十百千]{1,7}(?:点[零〇一二三四五六七八九]{1,6})?)(?![零〇一二两三四五六七八九十百千万亿点几多])/gu,
        (original, n) => {
          const value = measuredNumber(n);
          return value === n ? original : `${value}%`;
        },
      )
      .replace(
        /(?:版本|v)[零〇一二三四五六七八九](?:点[零〇一二三四五六七八九]{1,4}){1,4}(?![零〇一二三四五六七八九十百千万亿点])/gu,
        digits,
      )
      // 只有带着“钱”才等同于元，保留“3 块石头”里的量词。
      .replace(/(?<=[\d零一二两三四五六七八九十百千万亿])块钱/gu, "元")
      .replace(
        /(?<![零一二两三四五六七八九十百千万亿点\d.])([一二两三四五六七八九]?[十百千]|\d+0)来(?=分钟|小时|天|个|人|元|米)/gu,
        "约$1",
      )
      // 金额里的“多”不能消掉。只在冲突比较时记录数值下界，不生成新金额。
      .replace(
        /(?<![零〇一二两三四五六七八九十百千万亿点\d.])([零〇一二两三四五六七八九十百千]{1,7}|\d+)多(?=元|美元|欧元|日元|英镑)/gu,
        (raw, n) => {
          const value = measuredNumber(n);
          return /^\d+$/u.test(value) ? `超过${value}` : raw;
        },
      )
      .replace(
        /(?<![零〇一二两三四五六七八九十百千万亿点\d.])(?:[一二两三四五六七八九十百千零]{1,7}万)?[零〇一二两三四五六七八九十百千]{1,7}?(?:点[零〇一二三四五六七八九]{1,6})?(?=[万亿]?(?:元|美元|欧元|日元|英镑)|公斤|千克|毫克|克|毫升|升|毫米|厘米|千米|公里|米|天|小时|分钟|秒|分(?!之[零一二三四五六七八九十\d])|折|个百分点|星期|[张件人次份个票题周台笔套本度兆]|[万亿](?![零〇一二两三四五六七八九十百千万亿\d])|以上|以下|以内|之上|之下|左右|上下)/gu,
        measuredNumber,
      )
      .replace(
        /(?<![零〇一二两三四五六七八九十百千万亿点\d.])[零〇一二两三四五六七八九十百千]{1,7}(?=[到至](\d+))/gu,
        (n, end) => (n.length === 1 && end.endsWith("0") ? n : measuredNumber(n)),
      )
      // 有界限的数值和钟点。“十点半”只核对小时，不改成小数。
      .replace(
        /(?<=高于|大于|小于|少于|多于|低于|等于|超过|至少|至多|最多|最少|约为?|[得总]分是|分数是)[零〇一二两三四五六七八九十百千]{1,7}(?:点[零〇一二三四五六七八九]{1,6})?(?![零〇一二两三四五六七八九十百千万亿点分几多])/gu,
        measuredNumber,
      )
      .replace(
        /(?<![零〇一二两三四五六七八九十百千万亿点\d.])(?:[一二两三四五六七八九]千(?![零〇一二两三四五六七八九十百千万亿\d])|[一二两三四五六七八九十]{1,3}(?=点(?:整|半|[,。!?;]|$)))/gu,
        measuredNumber,
      )
      .replace(/[负−](?=\d)/gu, "-")
      .replace(/人民币(?=[+-]?\d+(?:\.\d+)?[万亿]?元)/gu, "")
      .replace(/不想(?=超过|低于|高于|多于|少于)/gu, "不")
      .replace(/(不能|不得|不可|不应|不要)(?:再|继续)(?=高于|大于|超过|多于|低于|小于|少于)/gu, "$1")
      .replace(/(至少|至多|最多|最少)(?:要有|可有|可以有|要|有)(?=\d)/gu, "$1")
      // “三份报告以内”的界限约束前面的数量，保留量词后的名词用于核对。
      .replace(/(\d[个张件份台笔套本])(\p{Script=Han}{1,4}?)(以上|以下|以内|左右)(?=[,。!?;]|$)/gu, "$1$3$2")
      .replace(/(?<=\d)个(?=人|星期|小时)/gu, "")
      .replace(/(?<=\d)星期/gu, "周")
      .replace(/(?<![.\d])(\d+)(?:\.(\d+))?([千万亿])(?=元|美元|欧元|日元|英镑)/gu, scaledAmount)
      // “三万至四万元”和“3 万元到 4 万元”只省略了第一端相同的币种。
      .replace(/(?<=\d)(元|美元|欧元|英镑|日元)(?=[到至~—–-]\d+(?:\.\d+)?\1)/gu, "")
      .replace(/(?<=\d[万亿]?)[至~—–-](?=\d+(?:\.\d+)?(?:元|美元|欧元|英镑|日元|天|人|件|公斤|分|秒|个|%))/gu, "到")
      .replace(UNIT, (unit) => SYMBOL[unit] ?? unit)
  );
}

// 同一动作仍在，但禁止、否认或未完成变成了肯定。跳过多重否定、反问、
// 改口和“别忘记”。出现另一种否定写法时仍交给原有的局部比较。
function lostNegation(a, b) {
  // 另一分句也有否定时，仅核对唯一有变动的一段。调换分句、双重否定仍不猜。
  if (a.includes(",") && b.includes(",")) {
    const left = a.split(","),
      right = b.split(",");
    if (left.length === right.length) {
      const changed = left.flatMap((s, i) => (s === right[i] ? [] : [i]));
      if (changed.length === 1 && lostNegation(left[changed[0]], right[changed[0]])) return true;
    }
  }
  if (/[不没未勿别禁无]|暂缓|暂停|避免|取消|拒绝|无需|免于|免去|省去|仅|只/u.test(b) || REVISION.test(b)) return false;
  if (/^(?:请|先)?(?:不要|别|勿)[删发改付退交]$/u.test(a) && /^(?:删除|删掉|发送|修改|付款|退款|提交)$/u.test(b))
    return b.includes(a.at(-1));
  const match = a.match(
    /(?:不(?:允许|应该|可以|准|要|许|能|得|再|用)?|禁止|严禁|切勿|请勿|(?<=^|[,。!?;请先可暂]|千万)别(?!人|的)|尚未|并未|从未|没有?)(?![不未别勿没忘]|是)(\p{Script=Han}{2,})/u,
  );
  if (
    !match ||
    /[不没未勿别禁]/u.test(a.slice(0, match.index)) ||
    /能不能|要不要|可不可|该不该|不必|用不用|不得不/u.test(a)
  )
    return false;
  const action = match[1];
  if (/[不没未勿别禁]/u.test(action) || /能否|是否|[吗?]/u.test(a + b) || a.indexOf(action) !== a.lastIndexOf(action))
    return false;
  const plain = (s) => s.replace(/过?(?:这|那)[份个条笔项]|(?<!应)该|(?<=到|交|发|付|签|完|删|收)了(?!解)/gu, "");
  const verb = plain(action).replace(/(?:呢|了)$/u, "");
  const done = plain(b).match(/^(\p{Script=Han}{1,12}?)已经?(\p{Script=Han}{2,8})$/u);
  if (done && verb === done[2] + done[1]) return true;
  if (a.includes("呢") || b.includes("呢")) return false;
  // 把字句转成动宾，或“尚未签署合同”改成“合同已签署”。同时核对动作和对象，
  // 不因为同一动作出现在后文就把另一件事也判为反转。
  if (verb.startsWith("把") || verb.startsWith("将")) {
    const content = verb.slice(1);
    const order = plain(b).replace(/^请?先?/u, "");
    if (order.length === content.length && content.length <= 24) {
      for (let i = 1; i <= content.length - 2; i++) {
        if (order === content.slice(i) + content.slice(0, i)) return true;
      }
    }
  }
  if (action.length >= 5 && a.endsWith(action) && b === a.slice(0, match.index) + action.slice(0, -1)) return true;
  return b.includes(action) || (verb.length >= 2 && plain(b).includes(verb));
}

// “不是”只有在明确改口时才能消掉。只比较同一短句的谓语，允许补上
// “这/那”或语气助词，排除“是不是”“不是……而是……”和双重否定。
function lostNegativeCopula(a, b) {
  const i = a.indexOf("不是");
  if (i < 0 || a[i - 1] === "是" || /[,。!?;吗么]|而是|说错|更正/u.test(a + b)) return false;
  const before = a.slice(0, i);
  const after = a.slice(i + 2);
  if (!after || /[不没无未勿别禁]/u.test(before + after + b)) return false;
  const plain = (s) => s.replace(/的?[吧呢]$/u, "");
  const predicate = plain(after);
  if (!predicate || !b.startsWith(before)) return false;
  const reply = b.slice(i);
  return plain(reply) === predicate || (!before && plain(reply.replace(/^[这那]个?/u, "")) === predicate);
}

function flippedNegation(a, b, original) {
  const emphasis = /(不要|不许|禁止|切勿|请勿|不能),(?:再?重复|再说)[一1][次遍],\1/gu;
  a = a.replace(emphasis, "$1");
  b = b.replace(emphasis, "$1");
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
      (yes === "已经" && /^(?:尚未|并未)$/u.test(no)) ||
      (/^(?:可以|允许)$/u.test(yes) && /^(?:禁止|不许|不能|不得|不准)$/u.test(no));
    const x = a.slice(i, i + 2),
      y = b.slice(i, i + 2);
    return (opposed(x, y) || opposed(y, x)) && a.slice(i + 2) === b.slice(i + 2);
  }
  const difference = a.slice(i, i + n);
  if (a.slice(i + n) !== b.slice(i)) return false;
  // “不不发”整理成“不发”，否定仍在。紧连的重复不应被重新补回。
  if (i >= n && a.slice(i - n, i) === difference) return false;
  if (i > 0 && difference === `不${a[i - 1]}` && /[能可要]/u.test(a[i - 1])) return false;
  if (/^(?:不|没|没有|未|无|别|勿|不要|不用|不能|不得|不可|不准|禁止|不许|切勿|请勿|请别)$/u.test(difference))
    return true;
  return /^(?:no|not|never|donot)$/u.test(difference) && /(?:\b(?:no|not|never|cannot)|n['’]t)\b/iu.test(original);
}

// 编号的前导零、版本的末位零都不能删。普通数量用十进制字符串比较，不经过浮点数。
const IDENTIFIER =
  /(?:编号|单号|订单|工号|序列号|邮编|号码?|验证码|取件码|版本号?|(?:^|[^a-z])(?:v|version|id|code|pin))[:#为是]?$/u;
function amount(value, offset, text) {
  if (value.split(".").length > 2 || IDENTIFIER.test(text.slice(Math.max(0, offset - 14), offset))) return value;
  return value.replace(/^([+-]?)0+(?=\d)/u, "$1").replace(/(\.\d*?[1-9])0+$|\.0+$/u, "$1");
}

// 比较符必须紧邻数值。分别保留严格界限、包含端点和约数，不能把「小于」当成「不超过」。
// 保留第几个数携带了限定，避免两笔金额的上下限互换。没有数量的「以上是」「左右两边」不参与。
const QUANTITY =
  /(?:(?<!现)在)?((?:不能|不得|不可|不应|不要|不)?(?:高于|大于|超过|多于|低于|小于|少于)(?:(?:或者?)?等于)?|至少|至多|最多|最少|最低|最高|上限|下限|大约|大概|约为?|[<>]=?|[≤≥≈])?([+-]?\d+(?:\.\d+)*)(个百分点|分钟|小时|[万亿]?(?:元|日元|英镑)|[万亿%分折天周次张件人份个票题台笔套本度兆]|[a-z]+)?(以上|以下|以内|之上|之下|左右|上下)?/gu;

function boundType(word) {
  if (!word) return "";
  if (/^(?:约|大约|大概|左右|上下|≈)/u.test(word)) return "≈";
  if (/^(?:≥|>=|(?:大于|高于)(?:或者?)?等于|至少|最少|最低|下限|以上|不.*(?:少于|小于|低于))$/u.test(word)) return "≥";
  if (/^(?:≤|<=|(?:小于|低于)(?:或者?)?等于|至多|最多|最高|上限|以下|以内|不.*(?:超过|大于|高于|多于))$/u.test(word))
    return "≤";
  return /^(?:高于|大于|超过|多于|之上|>)$/u.test(word) ? ">" : "<";
}

function bounds(text) {
  const signs = [];
  const values = [];
  const measures = [];
  const body = text.replace(QUANTITY, (all, before, number, unit = "", after, offset) => {
    const sign = boundType(before || after);
    const value = number + unit;
    signs.push(sign);
    values.push(value.replace(NUMBER, amount));
    const scaled = /^(?:万|亿)$/u.test(unit);
    const normal = scaled ? value.replace(/^(\d+)(?:\.(\d+))?([万亿])$/u, scaledAmount) : number;
    const prefix = text.slice(Math.max(0, offset - 14), offset);
    const currency = prefix.match(/(?:[¥$€£]|人民币|(?<![a-z])(?:usd|cny|rmb|eur|gbp|jpy))$/u)?.[0];
    const id = IDENTIFIER.test(prefix.replace(/\.$/u, ""));
    measures.push({
      number: id ? normal : normal.replace(NUMBER, amount),
      unit: scaled ? "" : unit || SYMBOL[currency] || currency || "",
      sign,
      id,
      label: prefix.slice(-2),
    });
    if (before && after && sign !== boundType(after)) return all;
    return value;
  });
  return { body, measures, signs: signs.join("|"), values: values.join("|") };
}

const MONEY = /^(?:元|日元|英镑|usd|eur|cny|jpy|gbp|rmb|人民币|[¥$€£])$/u;
const MONEY_RANGE = /\d[万亿]?(?:元|日元|英镑|usd|eur|cny|gbp|jpy)?[至到~—–-]\d/u;
const LATIN_UNIT = /^(?:kg|mg|g|ml|l|km|cm|mm|m|ms|s|kb|mb|gb|tb|[kmgt]?bps)$/u;

// 同时换数字和单位可能是换算。多笔同单位允许重新排序，正文一致时仍按原顺序核对。
function changedMeasure(x, y) {
  if (x.length !== y.length) return false;
  const measurable = ({ unit }) => LATIN_UNIT.test(unit) || MONEY.test(unit) || (unit && !/^[a-z]+$/u.test(unit));
  if (x.length === 1) {
    const [p] = x,
      [q] = y;
    if (p.id && q.id && p.number !== q.number) return true;
    if (measurable(p) && measurable(q) && p.unit !== q.unit)
      return p.number === q.number || (MONEY.test(p.unit) && MONEY.test(q.unit));
    if ((p.sign || q.sign) && p.number !== q.number && p.unit === q.unit) return true;
  }
  const left = x.filter(measurable),
    right = y.filter(measurable);
  if (!left.length || left.length !== right.length) return false;
  const sorted = (items, field) => items.map(field).sort().join("|");
  const units = (items) => sorted(items, (v) => v.unit);
  const amounts = (items) => sorted(items, (v) => v.number + v.unit);
  if (units(left) !== units(right)) return false;
  if (amounts(left) !== amounts(right)) return true;
  // 调换整笔付款的顺序可以保留。对象依次相同却互换数值时回退。
  const swapped = left.filter((v, i) => v.unit === right[i].unit && v.number !== right[i].number);
  return (
    swapped.length > 1 &&
    new Set(swapped.map((v) => v.label)).size === swapped.length &&
    left.every((v, i) => /^[a-z\p{Script=Han}]{2}$/u.test(v.label) && v.label === right[i].label)
  );
}

// 句子重排时，只在同一个量的一侧增删了唯一界限时回退。
// “600 元封顶”和“预计 3 小时”仍然有限定，不能仅凭没有比较符就退回。
function changedLimit(a, p, b, q) {
  if (p.id || q.id || p.number !== q.number || (p.unit && q.unit && p.unit !== q.unit)) return false;
  const explicit = (text, m) => Boolean(m.sign || /(?:大约|大概|至少|至多|最多|最少)\p{Script=Han}{1,4}\d/u.test(text));
  const left = explicit(a, p),
    right = explicit(b, q);
  if (left === right) return false;
  const implied =
    /最[少大小高低早晚]|[上下]界|至少|封顶|大致|大概|前后|左右|上下|预计|底线|[以之][内外]|内$|[不没未超限起满多余近约估<>≤≥≈]/u;
  return !implied.test(left ? b : a);
}

// 时间、日期和编号不能按普通数量比较。只比较两边唯一且能对齐的字段。
// 格式转换仅用于提取事实，不会改动交付的原文。
const DATE = /(?<!\d)(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})([号日]?)(?!\d)/gu;
const CLOCK =
  /(凌晨|早上|上午|中午|下午|傍晚|晚上|今晚|明早|午夜)?(?<![\d.])(\d{1,2})(?:点(?:钟|(半|整|[13]刻|\d{1,2}分?))?|:(\d{2}))(?![\d钟])/gu;
const SERIAL = /(?:编号|单号|工号|序列号|邮编|手机号?|号码|验证码|取件码|电话|尾号)[:#为是]?(\d{1,24})(?!\d)/gu;
function only(text, re) {
  const matches = text.matchAll(re);
  const first = matches.next().value;
  return first && matches.next().done ? first : null;
}

function timeOf(match) {
  const [, period, hh, point, colon] = match;
  let hour = Number(hh);
  const minute = { 半: 30, 整: 0, "1刻": 15, "3刻": 45 }[point] ?? Number(colon ?? point?.replace(/分$/u, "") ?? 0);
  if (hour >= 24 || minute >= 60) return null;
  if (hour < 12 && /下午|傍晚|晚上|今晚|中午/u.test(period)) hour += 12;
  if (hour === 12 && /凌晨|午夜|晚上|今晚/u.test(period)) hour = 0;
  return { hour, minute, explicit: Boolean(period || hour > 12 || hour === 0) };
}

function changedField(raw, reply) {
  if (!/[月点點:：号號编編码碼話话]|\d{4}[-/]/u.test(raw)) return false;
  const normalize = (text) => formatDictationNumbers(toSimplified(text.normalize("NFKC")).replace(/\s+/gu, ""));
  const source = normalize(raw);
  const parts = correctionParts(source.replace(/[,。!?;]$/u, ""));
  if (!parts && REVISION.test(source)) return false;
  const a = parts?.[1] ?? source;
  const b = normalize(reply);
  const serial = (s) => only(s.replace(/(?<=\d)-(?=\d)/gu, ""), SERIAL);
  const plain = (s) => s.match(/^(?:是|为)?(\d{1,24})[。.!]?$/u);
  const x = serial(a) ?? (parts && serial(parts[0]) ? plain(a) : null);
  const y = serial(b) ?? plain(b);
  if (x && y && x[1] !== y[1]) return true;
  const d = only(a, DATE),
    e = only(b, DATE);
  if (d && e && (d[1] || d[0].includes("月")) && (e[1] || e[0].includes("月"))) {
    if ((d[1] && e[1] && d[1] !== e[1]) || +d[2] !== +e[2] || +d[3] !== +e[3]) return true;
  }
  const p = only(a, CLOCK),
    q = only(b, CLOCK);
  if (p?.[1] && !q && !/得分|总分|评分/u.test(b) && /\d+\.\d+分(?!钟)/u.test(b)) return true;
  if (!p || !q) return false;
  const t = timeOf(p),
    u = timeOf(q);
  if (!t || !u) return false;
  return t.minute !== u.minute || (t.explicit && u.explicit ? t.hour !== u.hour : t.hour % 12 !== u.hour % 12);
}

// 删除其他数量或重写主语也不能顺带改掉唯一一笔款项或收款人。
function changedPayment(a, b, left, right) {
  // 仅在两边都是同一段金额区间时，允许省略与上限相同的币种。
  if (left.length === 2 && right.length === 2 && MONEY_RANGE.test(a) && MONEY_RANGE.test(b)) {
    const [p, q] = left;
    const [r, s] = right;
    if (
      MONEY.test(q.unit) &&
      MONEY.test(s.unit) &&
      (q.unit !== s.unit || (p.unit || q.unit) !== (r.unit || s.unit) || p.number !== r.number || q.number !== s.number)
    )
      return true;
  }
  const money = (m) => m.filter((v) => MONEY.test(v.unit));
  const x = money(left),
    y = money(right);
  if (x.length !== 1 || y.length !== 1) return false;
  if (x[0].number !== y[0].number || x[0].unit !== y[0].unit) return true;
  if (!/转账|汇款|转给|汇给|打款|付款/u.test(a)) return false;
  const name = /给(\p{Script=Han}{2,4})(?=$|[,。;¥$€£\d])/gu;
  const p = only(a, name),
    q = only(b, name);
  return p && q && p[1] !== q[1] && !b.includes(p[1]);
}

// 最后一条明确禁令，前句即使被整段压缩也不能无声丢失。略过双重否定、
// 反问、程度限制和等义的保留/取消等说法。
function droppedProhibition(a, b) {
  const tail = a.split(/[,。!?;]/u).at(-1);
  if (!tail || tail === a || /别(?!人|的)|[不没未勿禁无]|暂缓|暂停|避免|取消|拒绝|保留|无需|免于|仅限|只需/u.test(b))
    return false;
  const verb = tail.match(
    /^(?:然后|并且|最后)?(?:请|千万|暂时|先)?(?:不要|不准|禁止|不能|不许|切勿|请勿|严禁|别)(.+)$/u,
  )?.[1];
  if (!verb || /别(?!人|的)|[否不没未勿禁无吗]|^(?:忘|超|低于|高于|少于|多于|大于|小于|[人的])/u.test(verb))
    return false;
  return /提交|发[送布表]|转[账发交]|推送|上[传报线]|公开|公布|透露|泄露|分享|外传|删[除掉]|覆[写盖]|改[动写]|修改|付[款费]|打款|支付|安装|执行|保存|同步/u.test(
    verb,
  );
}

function changedQuantity(a, b) {
  if (!/\d/u.test(a)) return false;
  const x = bounds(a);
  const y = bounds(b);
  const single = x.measures.length === 1 && y.measures.length === 1;
  if (!CONVERSION.test(a + b)) {
    if (!REVISION.test(a) && changedPayment(a, b, x.measures, y.measures)) return true;
    if ((single || !REVISION.test(a)) && changedMeasure(x.measures, y.measures)) return true;
    if (single && !REVISION.test(a) && changedLimit(a, x.measures[0], b, y.measures[0])) return true;
  }
  // 此处共用的量级已经对齐。两端都没写单位时，用相同的一端核对另一端。
  if (
    x.measures.length === 2 &&
    y.measures.length === 2 &&
    [a, b].every((t) => /\d[至到~]\d/u.test(t)) &&
    !REVISION.test(a)
  ) {
    const [p, q] = x.measures,
      [r, s] = y.measures;
    if (!p.unit && !r.unit && q.unit === s.unit && (q.unit || q.number === s.number) && p.number !== r.number)
      return true;
  }
  const limit = /至少|至多|最多|最少|最低|最高|上限|下限/u;
  if (
    x.values === y.values &&
    a.replace(limit, "") === b.replace(limit, "") &&
    boundType(a.match(limit)?.[0]) !== boundType(b.match(limit)?.[0])
  )
    return true;

  if (x.signs === y.signs) return false;
  if (x.body.replace(NUMBER, "#") === y.body.replace(NUMBER, "#")) return true;
  // 两边同一组数和量纲、明确的限定互相冲突，即使整理还删去了铺垫，也保留原文。
  return x.values === y.values && !REVISION.test(a) && /[<>≤≥≈]/u.test(x.signs) && /[<>≤≥≈]/u.test(y.signs);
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
    /[,。!?;](?:imean|sorry|rather|哦?不是?(?=[,。!?;]))|[,。!?;]?(?:不对|说错了?|更正(?:一下)?为?|改成|改为|应该是|我是说)/gu;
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
  // 改口前后的裸数字可能没有重复单位。两次都明确、只剩错误旧值时才回退。
  const final = next.match(/^(?:是|用|填|改[为成])?([零〇一二两三四五六七八九十百千\d]+)$/u)?.[1];
  if (final) {
    const end = (t) => t.match(/([零〇一二两三四五六七八九十百千\d]+)[,。!?;哦]*$/u)?.[1];
    const old = end(prior.replace(/[,。!?;]我$/u, "")),
      answer = end(b);
    if (
      old &&
      answer &&
      [old, answer, final].every((v) => /^\d+$/u.test(measuredNumber(v))) &&
      measuredNumber(old) === measuredNumber(answer) &&
      measuredNumber(old) !== measuredNumber(final)
    )
      return true;
  }
  const day = /今天|明天|后天|昨天|前天|(?:周|星期)[一二三四五六日天]/u;
  const oldDay = prior.match(day)?.[0],
    newDay = next.match(day)?.[0];
  if (
    oldDay &&
    newDay &&
    oldDay !== newDay &&
    b.includes(oldDay) &&
    !b.includes(newDay) &&
    b.replace(oldDay, newDay) === next
  )
    return true;
  // 礼貌词不能替代最后一次改口中的否定。
  if (prior.replace(/^请?先?/u, "") === b.replace(/^请?先?/u, "") && lostNegation(next, b)) return true;
  if (prior.replace(NUMBER, amount) !== b.replace(NUMBER, amount)) {
    const old = bounds(prior),
      result = bounds(b);
    if (old.values ? old.values !== result.values || old.signs !== result.signs : !prior.endsWith(b)) return false;
  }
  if (lostNegation(next, b) || lostNegation(b, next)) return true;
  if (prior === b) {
    const first = prior.replace(/^请?先/u, ""),
      last = next.replace(/^请?先/u, "");
    const recipient = first.match(/^(.*(?:发给|寄给|转给|交给|抄送))\p{Script=Han}{1,6}$/u)?.[1];
    if (recipient && last.startsWith(recipient) && last !== first && last.length > recipient.length) return true;
    if (flippedNegation(first, last, raw)) return true;
  }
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
  if (!different && before === after && bounds(prior).signs !== bounds(next).signs) return true;
  if (before && after && before !== after)
    return !different || [before, after].every((v) => /^(?:元|日元|英镑|usd|eur)$/u.test(v));
  return different;
}

// 较长的中文短语只核对一字之差。不能因为译名、简称或省略就把整段原文换回来。
function nearPhrase(name, text) {
  if (!/^\p{Script=Han}{4,16}$/u.test(name) || text.includes(name)) return false;
  for (let i = 0; i <= text.length - name.length; i++) {
    let different = 0;
    for (let j = 0; j < name.length; j++) {
      if (text[i + j] !== name[j] && ++different > 1) break;
    }
    if (different === 1 && /^\p{Script=Han}+$/u.test(text.slice(i, i + name.length))) return true;
  }
  return false;
}

// 两个不同的完整词有时只差首字，如“付款”和“收款”。只把相同的词界用作否决条件，
// 不拿分词生成替换文字，也不把孤立错字当成一个词。
let wordSegmenter;
function changedCompound(before, name, at) {
  wordSegmenter ??= new Intl.Segmenter("zh", { granularity: "word" });
  const left = wordSegmenter.segment(before).containing(at);
  const right = wordSegmenter.segment(name).containing(at);
  return (
    left?.index === at &&
    right?.index === at &&
    left.segment.length >= 2 &&
    left.segment.length === right.segment.length &&
    at + left.segment.length <= name.length - 2
  );
}

// 词表只能提示拼写。若整理器把原来没有的长名称套进相同的首尾，
// 连续换掉中间几个字或替换整个词，可能已经换了对象。简称和改口说出的全名照常放行。
function substitutedName(original, reply, terms) {
  for (const term of terms) {
    if (!/^[\u3400-\u9fff]{6,16}$/u.test(term)) continue;
    const name = toSimplified(term);
    if (!reply.includes(name) || original.includes(name)) continue;
    const start = name.slice(0, 2);
    for (let at = original.indexOf(start); at >= 0; at = original.indexOf(start, at + 1)) {
      const before = original.slice(at, at + name.length);
      if (!before.endsWith(name.slice(-2)) || before.length !== name.length) continue;
      let first = 2;
      while (first < name.length - 2 && before[first] === name[first]) first++;
      let end = name.length - 2;
      while (end > first && before[end - 1] === name[end - 1]) end--;
      const changed = before.slice(first, end);
      if (/^[\u3400-\u9fff]$/u.test(changed) && changedCompound(before, name, first)) return true;
      if (/^[\u3400-\u9fff]{2,4}$/u.test(changed) && [...changed].every((ch, i) => ch !== name[first + i])) return true;
    }
  }
  return false;
}

function changedWording(a, b, terms) {
  if (a.length === b.length) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (
      i > 0 &&
      a[i] === "的" &&
      b[i] === b[i - 1] &&
      /\p{Script=Han}/u.test(b[i]) &&
      /^[这那每某]/u.test(a.slice(i + 1)) &&
      a.slice(i + 1) === b.slice(i + 1)
    )
      return true;
  }
  if (!terms.length || REVISION.test(a)) return false;
  // 已按用户词典说出的专名被整段换掉时，前后文都应能对齐。
  // 例如 Ohaa 被换为“其他软件”会改变英文词数，不能只比较两侧英文单词。
  for (const term of terms) {
    const name = toSimplified(term).normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
    if (!/[a-z]{3}|\p{Script=Han}{3}|[a-z][+#\d]/u.test(name) || b.includes(name)) continue;
    const start = a.indexOf(name);
    if (start < 0) continue;
    const left = a.slice(0, start);
    const right = a.slice(start + name.length);
    if (/[a-z\d]$/u.test(left) && /^[a-z\d]/u.test(name)) continue;
    if (/[a-z\d]$/u.test(name) && /^[a-z\d]/u.test(right)) continue;
    if (b.startsWith(left) && b.endsWith(right) && b.length >= left.length + right.length) return true;
  }
  if (terms.some((name) => a.includes(name) && nearPhrase(name, b))) return true;
  if (!/[a-z]/u.test(a)) return false;
  const names = new Set(
    terms
      .filter((t) => /[a-z][A-Z]|[A-Z]{2}|[+#\d]|[a-zA-Z]{4}/u.test(t))
      .map((t) => t.normalize("NFKC").toLowerCase().replace(/\s+/gu, "")),
  );
  const word = /[a-z][a-z0-9_+#-]*/gu;
  const left = [...a.matchAll(word)],
    right = [...b.matchAll(word)];
  if (left.length !== right.length) return false;
  const changed = left.findIndex(([name], i) => name !== right[i][0]);
  if (changed < 0 || !names.has(left[changed][0]) || left.some(([name], i) => i !== changed && name !== right[i][0]))
    return false;
  if (a.replace(word, "#") === b.replace(word, "#")) return true;
  const x = left[changed][0],
    y = right[changed][0];
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1) return false;
  let shared = 0;
  while (x[shared] === y[shared]) shared++;
  for (let i = 1; shared < Math.min(x.length, y.length) && x.at(-i) === y.at(-i); i++) shared++;
  return shared >= 4 && Math.max(x.length, y.length) - shared <= 2;
}

function sameLead(prior, reply, tail) {
  const plain = (s) => s.replace(/^(?:请先|先)/u, "").replace(/(?<=[前后])先/u, "");
  const a = plain(compact(prior)),
    b = plain(reply);
  if (a === b) return true;
  // 明确的末句禁令整段丢失时，允许前一句有一个字的同义改写。回复含否定时不猜。
  return (
    /^(?:不要|禁止|请勿|切勿|不能)/u.test(tail) &&
    !/[否不没未勿别禁无]/u.test(b) &&
    a.length === b.length &&
    a.at(-1) === b.at(-1) &&
    nearPhrase(a, b)
  );
}

// 只在前一句完整保留、后一条独立操作却整体消失时触发。
// “先保存，然后再保存”是重复，不能因此把口吃重新加回来。
function droppedAction(tail, reply) {
  const action = tail.replace(/^(?:然后|最后|接着|同时|之后|并且|并|还要)?(?:请|务必|记得)?(?:再|也)?/u, "");
  if (!action || reply.includes(action)) return false;
  return /^(?:发给|转发|发送|抄送|提交|发布|上传|下载|备份|保存|另存|复制|粘贴|删除|撤销|取消|关闭|打开|安装|卸载|重启|执行|运行|付款|支付|转账|同步|导出|导入|通知|提醒|给[\p{L}\d]{2})/u.test(
    action,
  );
}

// 文档中“道题”和“题”可以互换。单独核对同一量词，不能因为“一行人”被改写，
// 就让数量个数的变化干扰前面已经在做的金额、时长等检查。
const DOCUMENT_COUNT =
  /(?<![零〇一二两三四五六七八九十百千万亿点\d.])([零〇一二两三四五六七八九十百千]{1,7}|\d+)(道?(?:选择|单选|多选|判断|填空|简答)?题|页|行(?!人)|列|条|项|段|组|章)/gu;

function documentCounts(text) {
  const counts = [];
  const body = text.replace(DOCUMENT_COUNT, (match, raw, noun, index) => {
    const number = /^\d+$/u.test(raw) ? raw : measuredNumber(raw);
    if (!/^\d+$/u.test(number)) return match;
    const unit = noun.replace(/^道/u, "");
    counts.push({ number, unit, index });
    return `#${unit}`;
  });
  return { counts, body };
}

function changedDocumentCount(a, b) {
  if (!/[题页行列条项段组章]/u.test(a)) return false;
  const parts = correctionParts(a);
  const left = documentCounts(parts ? parts[1] : a);
  if (!left.counts.length) return false;
  const right = documentCounts(b);
  if (left.counts.length !== right.counts.length) return false;
  // 多项重排或换量词时不猜对应关系。一次明确改口以最后说的数量为准。
  if (left.counts.length > 1 && left.body !== right.body) return false;
  if (left.counts.some(({ unit }, i) => unit !== right.counts[i].unit)) return false;
  if (left.counts.some(({ number }, i) => number !== right.counts[i].number)) return true;
  // 对齐唯一计数对象以后再核对上下限和句内其他数量，避免漏掉伴随数字换写的金额变化。
  if (left.counts.length !== 1) return false;
  const normalize = ({ body, counts: [{ number, unit, index }] }) =>
    compact(`${body.slice(0, index)}${number}个${body.slice(index + 1 + unit.length)}`);
  return changedQuantity(normalize(left), normalize(right));
}

// 先确认整句只少了最后的数量或编号。保留口头更正、重排和同义改写；
// 没有单位的中文数必须有动作或数字提示，避免把“统一”“周一”当数字。
function lostFinalNumber(a, b) {
  const last =
    /(?<![\d.零〇一二两三四五六七八九十百千万亿])([+-]?\d{1,24}(?:\.\d{1,12})?|[零〇一二两三四五六七八九十百千万亿]{1,16})(个月|个季度|小时|分钟|s钟|道题|日元|英镑|[天周元个题页行列条项段组章次张件人份秒分折%]|[a-z]{1,4})?$/u.exec(
      a,
    );
  if (!last?.index) return false;
  const lead = a.slice(0, last.index);
  const [, raw, unit] = last;
  const numeric = /\d/u.test(raw);
  if (unit && /^[a-z]+$/u.test(unit) && !LATIN_UNIT.test(unit) && !MONEY.test(unit)) return false;
  if (!unit && !numeric && !numberCue(lead)) return false;
  if (b === lead) return true;
  if (unit || !numberCue(lead) || !b.startsWith(lead)) return false;
  const value = numeric ? raw : measuredNumber(raw);
  const tail = b.slice(lead.length);
  const replacement = /^[零〇一二两三四五六七八九十百千万亿]{1,16}$/u.test(tail) ? measuredNumber(tail) : tail;
  return /^\d+$/u.test(value) && /^\d+$/u.test(replacement) && replacement !== value;
}

// 句子其他部分完全吻合时，防止中间的数量、版本号或命令被整个删去。
// 重复口吃、改口及正常单位换算仍由原有规则判断。
function lostInlineFact(a, b, terms) {
  if (a.length <= b.length || REVISION.test(a) || CONVERSION.test(a)) return false;
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  const end = i + a.length - b.length;
  if (a.slice(end) !== b.slice(i)) return false;
  const missing = a.slice(i, end).replace(/^[,。;]|[,。;]$/gu, "");
  if (!missing || b.includes(missing)) return false;
  if (terms.some((term) => term.length >= 2 && term.normalize("NFKC").toLowerCase().replace(/\s+/gu, "") === missing))
    return true;
  if (
    /^(?:git(?:add|commit|push|pull|fetch|merge|rebase|status|reset|checkout)|(?:npm|pnpm|yarn)(?:install|test|build|run[a-z\d:._-]+))$/u.test(
      missing,
    )
  )
    return true;
  if (/\d/u.test(a[i - 1] ?? "") || /\d/u.test(a[end] ?? "")) return false;
  return /^v?[+-]?\d+(?:\.\d+)*(?:元|日元|英镑|小时|分钟|秒|[年月日天次周页个张份条题%]|[kmgt]b|kg|ms|usd|eur)?$/u.test(
    missing,
  );
}

export function protectMeaning(transcript, polished, terms = []) {
  const raw = toSimplified(transcript.trim().replace(/。$/u, ""));
  if (!raw || raw === polished) return polished;
  const period = checkPeriodBoundary(raw, polished);
  if (period !== null) return period;
  const a = compact(rangeForComparison(raw));
  const b = compact(rangeForComparison(polished));
  if (!b || a === b || a.replace(NUMBER, amount) === b.replace(NUMBER, amount)) return polished;
  if (substitutedName(a, b, terms)) return toSimplified(transcript.trim());
  if (changedField(raw, polished) || (!REVISION.test(a) && droppedProhibition(a, b))) return raw;
  if (lostFinalNumber(a, b) || lostInlineFact(a, b, terms)) return raw;
  if (changedQuantity(a, b) || changedWording(a, b, terms) || changedDocumentCount(a, b)) return raw;
  if (lostNegativeCopula(a, b) || lostNegativeCopula(b, a)) return raw;
  if (!REVISION.test(a) && (lostNegation(a, b) || lostNegation(b, a))) return raw;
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
  const last = raw.match(/^(.+)[。！？!?，,；;]\s*([^。！？!?，,；;]+)$/su);
  const tail = last && compact(last[2]);
  if (
    last &&
    sameLead(last[1], b, tail) &&
    !REVISION.test(last[2]) &&
    !(/\d/u.test(b) && /^not\s+[+-]?\d+(?:\.\d+)?%?\.?$/iu.test(last[2])) &&
    (/\d/u.test(tail) ||
      droppedAction(tail, b) ||
      /不要|禁止|不能|不许|^别(?!人|的)|切勿|请勿|\b(?:not|never)\b/iu.test(last[2])) &&
    !b.includes(tail)
  )
    return raw;
  return polished;
}
