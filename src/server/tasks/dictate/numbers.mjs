// 只做冲突比较，不拿这里的换写当成品。裸的“四点七”还可能是时间，不推断。
export const digits = (v) =>
  v.replace(/[零〇一二三四五六七八九点]/gu, (d) =>
    d === "点" ? "." : String(d === "〇" ? 0 : "零一二三四五六七八九".indexOf(d)),
  );

// 只核对有明确单位、位值完整的中文数。跳过“三五万元”“一千二元”这样的范围或省略。
export function measuredNumber(raw) {
  // “两万五千”和“两万零五百”位值明确。“两万五”仍交给整理器判断。
  if (raw.includes("万")) {
    const [high, low] = raw.split("万");
    if (!/^(?:[一二两三四五六七八九]千|零)/u.test(low)) return raw;
    const a = measuredNumber(high);
    const b = measuredNumber(low.replace(/^零/u, ""));
    if (!/^[1-9]\d*$/u.test(a) || !/^[1-9]\d*$/u.test(b)) return raw;
    return a + b.padStart(4, "0");
  }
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

// 只在听写成品上替换有数值依据的片段。词表、整理输入、预览和「取回原文」都不经过这一步。
const DIGITS = "零一二三四五六七八九";
const TOKEN =
  /[幺零〇一二两兩三四五六七八九十百千万萬亿億]+(?:[点點][零〇一二两兩三四五六七八九十百千]+)*(?:分之[零〇一二两兩三四五六七八九十百千万萬亿億]+(?:[点點][零〇一二三四五六七八九]+)?)?/gu;
const normalize = (text) =>
  text
    .replaceAll("兩", "两")
    .replaceAll("點", "点")
    .replaceAll("萬", "万")
    .replaceAll("億", "亿")
    .replaceAll("〇", "零");
const sequence = (s) => s.replace(/[零一二三四五六七八九]/gu, (c) => DIGITS.indexOf(c));
const serial = /^[零一二三四五六七八九]+$/u;

// 按四位分节，跨节缺位必须有零。「两万五」「一百二」「三五十」都不猜。
// 不用浮点数，编号的前导零、小数末尾的零都保留。
function integer(s) {
  if (!s || s.length > 24 || (/(?:^零.|零$|零零|[百千]十|[十零]两|两十)/u.test(s) && s !== "零")) return null;
  for (const [scale, places] of [
    ["亿", 8],
    ["万", 4],
  ]) {
    const i = s.indexOf(scale);
    if (i < 0) continue;
    if (!i || s.lastIndexOf(scale) !== i) return null;
    const high = integer(s.slice(0, i));
    if (!high || high === "0") return null;
    const rest = s.slice(i + 1);
    if (!rest) return high.padEnd(high.length + places, "0");
    const gap = rest.startsWith("零");
    const low = integer(gap ? rest.slice(1) : rest);
    if (!low || low === "0" || low.length > places) return null;
    const needsZero = low.length < places;
    if (gap !== needsZero) return null;
    return high + low.padStart(places, "0");
  }
  const value = measuredNumber(s);
  return /^\d+$/u.test(value) ? value : null;
}

function decimal(s) {
  const [whole, ...parts] = s.split("点");
  const value = integer(whole);
  if (!value || !parts.every((p) => serial.test(p))) return null;
  return [value, ...parts.map(sequence)].join(".");
}

// “三十到四十万元”的“万”属于整个区间。只展开后一端会把下限误写成 30 元。
const SCALED_RANGE =
  /(?<![\d.零〇一二两兩三四五六七八九十百千万萬亿億点點])([\d.零〇一二两兩三四五六七八九十百千万萬亿億点點]{1,24})([ \t]*[到至~～—–和与與或、-][ \t]*)([\d.零〇一二两兩三四五六七八九十百千万萬亿億点點]{1,24})(?<!\.)(?![\d零〇一二两兩三四五六七八九十百千万萬亿億点點])/gu;
const scalePlaces = { 百: 2, 千: 3, 万: 4, 亿: 8 };
function coefficient(s) {
  if (/^\d+(?:\.\d+)?$/u.test(s)) return s;
  return /[\d.]|点.*点/u.test(s) ? null : decimal(s);
}

function scaledValue(value, scale) {
  const places = [...scale].reduce((n, c) => n + scalePlaces[c], 0);
  const [whole, fraction = ""] = value.split(".");
  const high = (whole + fraction.slice(0, places).padEnd(places, "0")).replace(/^0+(?=\d)/u, "");
  const rest = fraction.slice(places);
  return rest ? `${high}.${rest}` : high;
}

// null 表示各自换写。不能可靠拆分时保留整个区间，不猜下限。
function sharedScale(text, match) {
  const [raw, first, , last] = match;
  const before = text.slice(Math.max(0, match.index - 2), match.index);
  const after = text.slice(match.index + raw.length, match.index + raw.length + 10);
  const kilo = last.endsWith("千") && SCALE.test(`千${after}`);
  const left = normalize(first);
  const right = normalize(kilo ? last.slice(0, -1) : last);
  if (!/[百千万亿]/u.test(right) || /[万亿]/u.test(left)) return null;
  if (/[百千]/u.test(left) && !/[百千].*[万亿]$/u.test(right)) return null;
  // “百分之七十到百分之八十”后面的“百”属于分母。“周三”的“三”属于日期。
  if (after.startsWith("分之") && /^[百千万]$/u.test(right)) return null;
  if (/(?:星期|礼拜|禮拜|周|週)$/u.test(before) && /^[一二三四五六]$/u.test(left)) return null;
  const a = coefficient(left);
  if (!a || before === "分之" || after.startsWith("分之")) return { keep: true };
  // “三到五百万”保留“百万”，“八十到一百万”和“两百到三百万”只保留“万”。
  const compound = /^\d(?:\.|$)/u.test(a) && /(?:[百千][万亿]|万亿)$/u.test(right);
  const size = compound ? 2 : 1;
  const scale = right.slice(-size);
  const head = right.slice(0, -size);
  if (!/^[百千万亿]+$/u.test(scale) || /[万亿]/u.test(head) || (/[百千]$/u.test(scale) && /[百千]/u.test(head)))
    return { keep: true };
  const b = coefficient(head);
  if (!b) return { keep: true };
  // “1000 到 3 万元”的第一项可能已经展开，保留原写法，核对时也不再乘一万。
  const expanded = /^\d{3}/u.test(left) && !/^\d{3}/u.test(b);
  return { a, b, scale, expanded, length: head.length, unit: kilo ? "千" : "" };
}

// 仅用于核对润色前后的数值，两端同时换算，不把推断出的下限写入成品。
export function rangeForComparison(text) {
  if (!/[百千万萬亿億]/u.test(text)) return text;
  let result = "";
  let at = 0;
  for (const match of text.matchAll(SCALED_RANGE)) {
    const parts = sharedScale(text, match);
    if (!parts || parts.keep) continue;
    const { a, b, scale, expanded, unit } = parts;
    const first = expanded ? a : scaledValue(a, scale);
    result += text.slice(at, match.index) + first + match[2] + scaledValue(b, scale) + unit;
    at = match.index + match[0].length;
  }
  return result + text.slice(at);
}

function rangeTokens(text, locked) {
  const tokens = new Map();
  if (!/[百千万萬亿億]/u.test(text)) return tokens;
  for (const match of text.matchAll(SCALED_RANGE)) {
    const parts = sharedScale(text, match);
    if (!parts) continue;
    const [raw, first, , last] = match;
    const end = match.index + raw.length;
    if (parts.keep || parts.expanded || locked.subarray(match.index, end).includes(1)) {
      locked.fill(1, match.index, end);
      continue;
    }
    // 已有阿拉伯数字时，后面的量级本来就不需要再改写。
    if (!/^\d/u.test(first)) tokens.set(match.index, { value: parts.a, length: first.length });
    if (!/^\d/u.test(last)) tokens.set(end - last.length, { value: parts.b, length: parts.length });
  }
  return tokens;
}

const SCORE =
  /分[数數值]|[打評评加扣總总得满滿]分|及格|成绩|成績|自检|自檢|考[了到]|答[题題]|及格[线線]|最高|最低|至少|至多|高于|低于/u;
const CLOCK =
  /凌晨|早上|上午|中午|下午|傍晚|晚上|今晚|明早|午夜|整[点點]|[时時][间間]|[闹鬧][钟鐘]|[开開][会會]|出[发發]|准[时時]|準時|[时時]刻/u;
const SCALE =
  /^(?:(?:[kmgts]i?b|ghz|mhz|ms|km|ml|kg|mm|cm|usd|rmb|h|k|m|g|w)\b|多[万萬亿億]|千[克米瓦卡升帕赫焦伏]|摄氏度|華氏度|攝氏度|华氏度|毫[克升米秒]|公[斤里分尺]|厘米|平方|[美欧歐日]元|英[镑鎊]|港[币幣]|人民[币幣]|[毛块塊][钱錢]|本[书書]|封信|[顿頓][饭飯]|[页頁][纸紙]|分[钟鐘]|小[时時]|星期|[节節][课課]|[单單多][选選][题題])/iu;
const COUNT =
  /^(?:多)?[年月日号號周天秒岁歲题題页頁段章行列组組项項条條道次遍轮輪个個件份名人位张張本枚笔筆款种種台套封块塊家场場只隻杯辆輛包首篇句字批支起座米亩畝克升斤元角折倍层層级級步例颗顆节節版部类類门門站间間趟点點分时時对對箱瓶盘盤期串集度核吨噸扇寸票盏盞排桌端]/u;
const SIGNAL =
  /(?:第|只要|改[为為成]|写成|寫成|更正[为為]|不是|应[为為]|[应應][该該]是|先用|先填|不[对對][，,]?是|(?:先|再)[加减減]|改[到回]|零下|[编編]号|序号|[题題][号號]|答案|结果|結果|总共|總共|一共|合[计計]|[数數]量|[总總][计計]|[还還]剩|得分|分[数數]|金[额額]|[小大等高低多少]于|不超|超[过過]|至少|至多|最多|最少|[达達]到|版本|比例|[数數]值|加上|[减減]去|乘以|除以|[><=≤≥＋+×÷¥￥$负負])(?:是|为|為|有|了|的)?[：:]?$/u;
const CODE =
  /(?:[编編序工单單房题題][号號]|取件[码碼]|[邮郵][编編]|[号號][码碼]|[电電][话話]|手[机機]|[验驗][证證][码碼]|尾[号號]|代[码碼]|密[码碼]|房[间間][号號])(?:是|为|為)?[：:]?$/u;
const BOUND = /^(?:以上|以下|之上|之下|以内|以內|左右|上下|之[间間]|[到至][零一二两兩三四五六七八九十百千\d])/u;
const DIGIT = /[幺零〇一二两兩三四五六七八九十百千万萬亿億]/u;
const EQUATION = /^(?:[加减減乘除]|乘以|除以|等[于於])(?:[负負])?[零〇一二两兩三四五六七八九十百千万萬亿億\d]/u;
const FRACTION_BASE = { 百: "100", 千: "1000", 万: "10000" };
const NON_TIME_POINT = /^[点點](?:儿|兒|都|也|就|小事|点|點)/u;

const minuteValue = (minute) => integer(minute) ?? (/^零[一二三四五六七八九]$/u.test(minute) ? sequence(minute) : null);

const TASK_NUMBER =
  /(?<![多一二两三四五六七八九十\d])(?:[选選][择擇]?|[执執]行|[处處]理|[进進]行|[输輸]入|[开開]始做|[应應][该該]填|(?:先|直接)[看做用填]|[预預]算[是为為]|方案|[阶階]段|步[骤驟]|任[务務]|例子|[选選][项項]|[题題]目|[问問][题題])$/u;

export function numberCue(prefix) {
  return SIGNAL.test(prefix) || CODE.test(prefix) || TASK_NUMBER.test(prefix);
}

// 「二十一个月」可能说的是 21 个月，也可能按月收 20。只在明确报价时拆开。
// 仅有“还是、一直是”等线索时保留口述，不能靠分词器确定单价。
const PERIOD = /[个個](?:月|季度|星期|小[时時])|小[时時]|[周年天晚]/u;
const PERIOD_NUMBER = new RegExp(
  String.raw`(?<![\d零〇一二两兩三四五六七八九十百千万萬亿億.点點])([零〇一二两兩三四五六七八九十百千万萬亿億]{0,18}[十百千万萬亿億]|\d{1,12})\s*一\s*(${PERIOD.source})`,
  "u",
);
const PRICE =
  /(?:房租|(?<![个個本这這上下每一二三四五六七八九十\d])月租|租金|[会會][员員][费費]|[费費]用|[月年资資][费費]|收[费費](?:[标標][准準])?|价格|價格|[定报報售单單原现現][价價]|[价價][钱錢]|只收|收取|[¥￥$])(?:就|只|才|也|一直|仍然|依然|[还還])?(?:是|[为為]|要|收|算)?$/u;
// “累计收费”“免收房租”描述一个持续动作，不能只看结尾的费用名词。
const ELAPSED =
  /(?:已[经經]?|曾[经經]?|[连連][续續]|持[续續]|累[计計]|合[计計]|共[计計]?|整整|足足|免|欠|[预預]付)(?:收取?|交|[缴繳][纳納]?|支付|付)?$/u;
const DURATION_TAIL =
  /^(?:[之以]?[前后後内內]|以[上下]|以[来來]|才|的(?:合[计計]|[总總]|[费費]用|房租|租金|[时時][间間]|[时時][长長]))/u;
const PRICE_TAIL = /^(?:[吧啊呀呢吗嗎嘛么麼]?(?:[，,。！？!?；;\n]|$)|的)/u;
const DURATION =
  /[期龄齡]|[时時][长長间間]|年限|耗[时時]|用了|需要|持[续續]|累计|累計|保修|第|[零一二两兩三四五六七八九十百千\d][个個]?(?:[年月天周]|小[时時])/u;

function periodReading(before, after) {
  const unit = PERIOD.exec(after);
  if (unit?.index !== 0) return null;
  const tail = after.slice(unit[0].length);
  if (DURATION_TAIL.test(tail)) return null;
  const lead = before.split(/[，,。！？!?；;\n]/u).at(-1);
  const price = PRICE.exec(lead);
  if (price) {
    if (ELAPSED.test(lead.slice(0, price.index))) return null;
    return PRICE_TAIL.test(tail) ? "price" : "uncertain";
  }
  return /(?:一直|始[终終]|依然|仍然|[还還])是$/u.test(lead) && !DURATION.test(before) ? "uncertain" : null;
}

// 先核对两段数之间的边界，再去空格。否则“20 1 个月”会被拼成“201个月”。
// 只处理能逐段对齐的句子，不能用另一句的价格覆盖这一句的时长。
export function checkPeriodBoundary(raw, edited) {
  if (!raw.includes("一") || !/\d/u.test(edited)) return null;
  const match = PERIOD_NUMBER.exec(raw);
  if (!match) return null;
  const [, spoken, unit] = match;
  const prefix = raw.slice(0, match.index).trimEnd();
  const explicit = /^\d+$/u.test(spoken);
  const amount = explicit ? spoken : integer(normalize(spoken));
  if (!amount) return null;
  const suffix = raw.slice(match.index + match[0].length);
  const kind = explicit ? "price" : periodReading(prefix, unit + suffix);
  if (!edited.endsWith(suffix)) return null;
  const corresponding = edited.slice(0, edited.length - suffix.length).trimEnd();
  const plain = (s) => s.replace(/[\s，,]/gu, "");
  const parts = /(?<![\d.])(\d{1,16})(?:\s+(1)|\s*(一))?\s*(\p{Script=Han}{1,4})$/u.exec(corresponding);
  if (parts && PERIOD.test(parts[4]) && plain(corresponding.slice(0, parts.index)) === plain(prefix)) {
    if (parts[4] !== unit) return raw;
    if (!parts[2] && !parts[3]) {
      const duration = integer(`${normalize(spoken)}一`);
      return kind || (duration && parts[1] !== duration) ? raw : null;
    }
    if (!kind || parts[1] !== amount) return raw;
    return parts[2] ? `${prefix}${amount}一${unit}${suffix}` : edited;
  }
  // 原句明确是时长时，不能默默换成月租。允许有价格依据的等值「20 元/月」。
  const rate = /(?<![\d.])(\d{1,16})\s*(元|块钱|美元|刀)?\s*[/／每一]\s*(\p{Script=Han}{1,4})$/u.exec(corresponding);
  if (!rate || plain(corresponding.slice(0, rate.index)) !== plain(prefix)) return null;
  const bare = (v) => v.replace(/^[个個]/u, "");
  if (rate[2] === "美元" || rate[2] === "刀") return raw;
  return kind === "price" && rate[1] === amount && bare(rate[3]) === bare(unit) ? null : raw;
}

// 「点…分」同时用于计时和记分。时间范围的后一端沿用开头的上下文。
const AWARD =
  /(?:[打扣加]|[给給](?:出|到)?|[评評](?:[为為]|了[个個])?|拿到?|得(?:到)?|[获獲]得|值|扣掉)(?:了|过|過)?$/u;
const AT_TIME =
  /^分(?:那(?:班|趟)|(?:左右)?(?:到(?![零一二两兩三四五六七八九十\d])|[开開]始|出[发發]|[见見]|[开開]考|集合|起[飞飛]))/u;
const RANGE_START = /[零一二两兩三四五六七八九十\d]+[点點.][零一二两兩三四五六七八九十\d]+分?[到至]$/u;
const TIME_START =
  /(?:[时時][间間]|[时時]刻|凌晨|早上|上午|中午|下午|傍晚|晚上|明早)(?:是|[为為]|在|改成|定[为為]|从|從)?$/u;
const SCORE_END =
  /^分(?:的(?:[评評]分|成[绩績]|[评評][价價])|[^，,。？！!?\n]{0,5}[，,]\s*(?:[满滿]分|(?:刚刚|剛剛|才|还没|還沒)?及格))/u;

function withPoint(n, left, right, before, after) {
  const [hour, minute, extra] = n.split("点");
  if (/^(?:一点一)[点點滴]/u.test(n + right)) return null;
  if (SCALE.test(right) || /^[元块塊角折%％秒倍个個天度时時万萬亿億]/u.test(right)) return decimal(n);
  const minutes = /^分(?![钟鐘])/u.test(right);
  const clock = CLOCK.test(left + right) || (right.startsWith("刻") && /^[一三]$/u.test(minute));
  const lead = left.replace(RANGE_START, "");
  const when = TIME_START.test(lead) || AT_TIME.test(right);
  // 「拿到九点五分的票」中，“拿到”本身不构成记分依据。
  const points =
    minutes && !right.startsWith("分的") && (AWARD.test(lead) || /[打評评](?:个|個)?分[，,：:]$/u.test(before));
  const score =
    SCORE.test(left) ||
    /比分|[这那這该該][道个個]?[题題]/u.test(lead) ||
    points ||
    (!clock && (SCORE_END.test(after) || /(?:零[点點][零一二三四五六七八九]+|\d+\.\d+)分?[到至]$/u.test(left)));
  const timeRange = /^分[到至][零一二两兩三四五六七八九十\d]+[点點]/u.test(right);
  const time = clock || when || (timeRange && (hour !== "零" || minute.startsWith("零")));
  if (
    extra ||
    (!when && score) ||
    (!time && (!minutes || BOUND.test(right.slice(1)) || (hour === "零" && !minute.includes("十"))))
  )
    return decimal(n);
  const h = integer(hour);
  const m = minuteValue(minute);
  if (!h || +h > 23 || !m || +m >= 60) return time ? null : decimal(n);
  return `${h}点${m}`;
}

// 单字数量词可能只是固定搭配。分词只作否决信号，不负责推测数字。
let segmenter;
function phrase(n, left, right, words, offset) {
  const joined = n + right;
  if (/[周週]$/u.test(left) && /^(?:次(?![日月年])|遍)/u.test(right)) return false;
  if (/(?:星期|礼拜|禮拜|周|週|统|統|唯|逐|初|之|如|同)$/u.test(left)) return true;
  if (/^[点點][半整钟鐘刻]/u.test(right)) return false;
  if (n === "一") {
    if (/^[块塊](?:[儿兒]|去|来|來|走|做|看|发给?|發給?|讨论|聊|吃饭|开会|处理|学习)/u.test(right)) return true;
    if (left.endsWith("一天比") && right.startsWith("天")) return true;
    if (
      right.startsWith("度") &&
      (left.endsWith("一年") || /^度(?:想|以[为為]|[认認][为為]|[让讓]|是|成[为為]|被|有|感[觉覺])/u.test(right))
    )
      return true;
    if (/[上下另]$/u.test(left) && /^[种種个個次项項步轮輪页頁段章条條批届回节節]/u.test(right)) return true;
    if (/^[点點]/u.test(right)) {
      if (
        /(?:[早晚快慢有差远近遠多高低小大好短长少迟遲点這这那]|提前|延[后後])$/u.test(left) ||
        NON_TIME_POINT.test(right)
      )
        return true;
      if (/[零一二两兩三四五六七八九十\d][点點](?:半|[零一二三四五六七八九十\d]+分)?[到至]$/u.test(left)) return false;
      if (/^[点點][到至][零一二两兩三四五六七八九十\d]+[点點]/u.test(right)) return false;
      return (
        !CLOCK.test(left) &&
        !/^[点點](?:左右|[之以]?[前后後]|准时|準時|开会|開會|见面?|見面?|出[发發门門])/u.test(right)
      );
    }
    if (
      /^(?:日三餐|[级級]棒|家人|天比一天|号通|號通)/u.test(right) ||
      (right.startsWith("天") && /(?:总有|總有|^有)$/u.test(left))
    )
      return true;
    if (/^(?:[时時][半间間]|部分|行人|条龙|條龍|步到位|次性|[场場]合|[张張]嘴|[个個][劲勁个個]|.一[度弛])/u.test(right))
      return true;
  }
  if (
    n === "四" &&
    right.startsWith("周") &&
    !/^周(?:[之以]?[内內前后後左右]|了|$)/u.test(right) &&
    !/(?:为期|持[续續]|[历歷]时|[历歷]時)$/u.test(left)
  )
    return true;
  if (/^(?:三天[两兩][头頭]|六月雪|十一[假国國]|五一[劳勞假])/u.test(joined)) return true;
  const word = words.containing(offset);
  if (!word?.isWordLike) return false;
  const head = word.index < offset && (word.segment.length > 2 || !SCALE.test(right));
  const tail = word.index + word.segment.length - offset - n.length;
  return head || (tail > 1 && !/^(?:多|[个個]|[道][题題])/u.test(right) && !SCALE.test(right));
}

function numericPart(n, before, after, words, offset) {
  const left = before.split(/[，,。！？!?；;：:\n]/u).at(-1);
  const right = after.split(/[，,。！？!?；;：:\n]/u)[0];
  const standalone = !left && !right;
  if (n === "零" && /^[上下][零一二两兩三四五六七八九十\d]/u.test(right)) return null;
  if (n.includes("幺")) {
    const code = n.replaceAll("幺", "一");
    return serial.test(code) && (CODE.test(before) || code.length >= 5) ? sequence(code) : null;
  }
  if (
    n.length > 46 ||
    /[零〇一二两兩三四五六七八九十百千万萬亿億\d.．]$/u.test(before) ||
    /^(?:\d|[.．]\d)/u.test(after)
  )
    return null;
  if (/^(?:几|幾|余|餘)/u.test(after) || /[几幾]$/u.test(before)) return null;
  // “周五九点”里星期和小时紧挨着。仅在能拆成一个星期和一个明确钟点时分开。
  if (/(?:星期|礼拜|禮拜|周|週)$/u.test(left) && /^[一二三四五六]./u.test(n)) {
    const day = n[0];
    const [hour, minute, extra] = n.slice(1).split("点");
    const h = integer(hour);
    if (!h || +h > 23 || extra || SCORE.test(right)) return null;
    if (minute && /^分(?![钟鐘]|[以之][上下])/u.test(right)) {
      const m = minuteValue(minute);
      if (m && +m < 60) return `${day}${h}点${m}`;
    }
    if (!minute && /^[点點]/u.test(right) && !NON_TIME_POINT.test(right)) return day + h;
    return null;
  }
  if (
    /^(?:起|样|樣|直|向|致|般|定|些|共|切|并|併|再|边|邊|旦|会|會|半|下|方面|种种|逐|项项)/u.test(after) &&
    n === "一" &&
    !/^起[案事纠糾]/u.test(after)
  )
    return null;
  if (n.includes("分之")) {
    const [bottom, top] = n.split("分之");
    const a = FRACTION_BASE[bottom] ?? integer(bottom);
    const b = top === bottom && FRACTION_BASE[top] ? a : decimal(top);
    if (!a || a === "0" || !b || b.split(".").length > 2) return null;
    return bottom === "百" ? `${b}%` : `${b}/${a}`;
  }
  const code =
    CODE.test(before) ||
    (/(?:不[对對]|更正|[说說][错錯]了?)[，,]?(?:是|改[为為成])?$/u.test(before) &&
      /(?:[编編工单單序][号號]|[电電][话話]|[号號][码碼]|[验驗][证證][码碼]|取件[码碼])/u.test(before));
  if (serial.test(n) && n.length > 1) {
    if (
      /^零[一二三四五六七八九]$/u.test(n) &&
      /[零〇一二两兩三四五六七八九十\d]分$/u.test(left) &&
      right.startsWith("秒")
    )
      return sequence(n);
    return code || after.startsWith("年") || standalone || n.length > 3 ? sequence(n) : null;
  }
  if (n.includes("点")) return withPoint(n, left, right, before, after);
  if (/[十百千万亿]一$/u.test(n)) {
    const kind = periodReading(before, after);
    if (kind === "uncertain") return null;
    if (kind === "price") {
      const value = integer(n.slice(0, -1));
      return value ? `${value}一` : null;
    }
  }
  if (!right && TASK_NUMBER.test(left)) return integer(n);
  if (/^(?:把)?刀(?=[的。，,！!？?；;]|$)/u.test(after) && !/[两兩]面$/u.test(left)) return integer(n);
  if (
    before.endsWith("第") &&
    /^(?:[一二三]人[称稱]|.{1,6}(?:医院|醫院|中[学學]|小[学學]|大[学學])|一(?:时间|時間|手资料|手資料|印象))/u.test(
      n + after,
    )
  )
    return null;
  // 账表有时把「万元」作为完整计价单位，如「一万二千万元」。
  if (n.endsWith("万") && !n.includes("亿") && /^(?:[美欧歐日]元|元|英[镑鎊])/u.test(after)) {
    const amount = integer(n.slice(0, -1));
    if (amount) return amount === "0" ? amount : amount.padEnd(amount.length + 4, "0");
  }
  const math = EQUATION.test(after) || /[零一二两兩三四五六七八九十百千万亿\d][加减減乘除]$/u.test(before);
  if (/^分[开開析隔享配类類辨歧批]/u.test(after)) return null;
  const model =
    /(?:^|[^a-zA-Z])[A-Z]{1,10}$/u.test(left) && /^(?:$|[^\p{Script=Han}]|[的纸紙版款型代号號])/u.test(right);
  const range = /^(?:[和与與][零一二两兩三四五六七八九十百千\d]+之[间間]|[数數]到[零一二三四五六七八九十百千\d])/u.test(
    right,
  );
  if (
    code ||
    SIGNAL.test(before) ||
    model ||
    range ||
    (n.length >= 2 && /有$/u.test(left) && !right) ||
    math ||
    standalone ||
    (!left && after.startsWith("、"))
  )
    return integer(n);
  if (!SCALE.test(after) && !COUNT.test(after) && !BOUND.test(after) && !/[到至]$/u.test(before)) return null;
  if (
    after.startsWith("分") &&
    !SCORE.test(left) &&
    !/^分(?:$|[了。！？以下上之,，])/u.test(after) &&
    !/角$/u.test(left) &&
    !/^(?:分[钟鐘秒]|分[零一二两兩三四五六七八九十\d]+秒)/u.test(after)
  )
    return null;
  if (phrase(n, left, right, words, offset)) return null;
  return integer(n);
}

function protectedText(text, terms) {
  const protectedChars = new Uint8Array(text.length);
  const block = (match) => protectedChars.fill(1, match.index, match.index + match[0].length);
  for (const m of text.matchAll(/\x60[^\x60]*\x60/gu)) block(m);
  for (const m of text.matchAll(/[^\s，,。；;！？!?：:]+/gu)) {
    if (/[/\\_]|\.[A-Za-z][A-Za-z0-9]{0,7}\b/u.test(m[0])) block(m);
  }
  for (const term of terms) {
    if (!term || !DIGIT.test(term)) continue;
    for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
      protectedChars.fill(1, i, i + term.length);
    }
  }
  return protectedChars;
}

export function formatDictationNumbers(text, terms = []) {
  if (!DIGIT.test(text) || /(?:保留|写成|寫成|使用|用)(?:中文|汉字|漢字|大写|大寫)[数數]字/u.test(text)) return text;
  const locked = protectedText(text, terms);
  const ranges = rangeTokens(text, locked);
  segmenter ??= new Intl.Segmenter("zh", { granularity: "word" });
  const words = segmenter.segment(text);
  return text.replace(TOKEN, (raw, offset) => {
    const end = offset + raw.length;
    if (locked.subarray(offset, end).includes(1)) return raw;
    // 只替换系数。“五点六百万”可能分成两个片段，量级字原样保留。
    const part = ranges.get(offset);
    if (part) return part.value + raw.slice(part.length);
    const before = text.slice(Math.max(0, offset - 32), offset).trimEnd();
    const after = text.slice(end, end + 20).trimStart();
    // 「五千克」的「千」属于单位。「五千元」则是完整数值。
    const kilo = raw.endsWith("千") && SCALE.test(`千${after}`);
    const n = normalize(kilo ? raw.slice(0, -1) : raw);
    if (!n) return raw;
    const value = numericPart(n, before, kilo ? `千${after}` : after, words, offset);
    if (!value) return raw;
    const digits = raw.includes("點") ? value.replace("点", "點") : value;
    return kilo ? `${digits}千` : digits;
  });
}
