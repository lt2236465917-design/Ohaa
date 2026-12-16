// 只从这次听写中提取有名称特征的短词。候选按独立听写计数，同一句重复只算一次。
import { termKey } from "./terms.mjs";

const latinName =
  /(?<![A-Za-z0-9_.@/#-])[A-Za-z][A-Za-z0-9]*(?:[ -](?:Code|Studio|Desktop|SDK|CLI|API))?(?![A-Za-z0-9_@/#-]|\.[A-Za-z0-9])/g;
const currency = /^(?:USD|CNY|RMB|HKD|TWD|JPY|EUR|GBP|AUD|CAD|SGD|INR|NZD|KRW|CHF)$/i;
const unit = /^(?:[kmgtp]i?b|[kmgt]?bps|[kmg]?hz|[kcm]m|[mk]g|ml|ms|mah|[km]wh?|[ap]m|fps|dpi)$/i;
const common = new Set(
  "the this that these those please hello thanks thank today tomorrow yesterday yes no we you they monday tuesday wednesday thursday friday saturday sunday okay ok i it is in on to of for from with and but my our your how what when where why can could would should let use open next first then also after before now 设置 設定 软件 軟體 应用 應用 工具 电脑 電腦 手机 手機 公司 项目 專案 页面 頁面 文件 文档 文件夹 文件夾 資料夾 这里 這裡 那里 那裡 时候 時候 今天 明天 昨天 后天 後天 现在 現在 办公室 辦公室 家里 家裡 会议室 會議室 学校 學校 群聊 邮箱 郵箱 网上 網上 路上".split(
    " ",
  ),
);
// 币种、单位和编号紧跟数字时，整串仍可能只是原文里的数或位置。
export function numberedLabel(term, usedAsTool = false) {
  if (!/\d/u.test(term)) return false;
  const measure = term.match(/(?:^|\s)[+-]?\d+(?:[.,]\d+)*\s*([a-z]+)(?=$|\s)/iu)?.[1];
  if (measure && (unit.test(measure) || currency.test(measure) || /^(?:[aglsvw]|min|sec|rpm)$/iu.test(measure)))
    return true;
  const stem = term.match(/(?:^|\s)([a-z]+)\s*[+-]?\d+(?:[.,]\d+)*(?=$|\s)/iu)?.[1];
  if (!stem) return false;
  return (
    (stem.length >= 3 && common.has(stem.toLowerCase())) ||
    currency.test(stem) ||
    unit.test(stem) ||
    /^(?:page|chapter|part|section|row|col|(?:api)?key|pin|token|qty|num|total|count|size)$/iu.test(stem) ||
    (!usedAsTool && /^(?:ver|version|build|code|app|pro|plus|lite)$/iu.test(stem))
  );
}
// 自动取词和看屏参考共用。只检查本次文字，不保留命中片段。
const secretContext =
  /密码|密碼|验证码|驗證碼|密钥|金鑰|口令|(?:一次性|登录|登入)(?:代码|代碼)|动态码|動態碼|\b(?:password|passcode|secret|token|otp|one.time code|verification code|sign.in code|api[ _-]?key|code is \d{4,})\b/iu;
const credential =
  /(?:api[_-]?key|(?:access|refresh|auth)?[_-]?token|(?:client[_-]?)?secret(?:[_-]?key)?|access[_-]?key(?:id)?|session[_-]?id|authorization|cookie)["']?\s*[:=]|\bbearer\s+\S{8,}|-----BEGIN [\w ]*PRIVATE KEY-----|\bsk-[\w-]{16,}|https?:\/\/[^\s/:]+:[^\s/]+@|[?&](?:sig|signature|key)=/iu;

export function sensitiveText(text) {
  if (typeof text !== "string" || !text) return false;
  const normalized = text.normalize("NFKC").replace(/[\u200b-\u200d\u2060\ufeff]/gu, "");
  return secretContext.test(normalized) || credential.test(normalized);
}
const address =
  /(?:https?:\/\/|www\.)[^\s\p{Script=Han}，。！？]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+|(?:[A-Za-z]:\\|[/~])[A-Za-z0-9_./~\\-]+/giu;

// 常用标点里的整句、时间和指代不等同于专名。保守拒收，仍可手动添加。
const prose =
  /^(?:我|你|他|这[个些家]|那[个些家]|這[個些家]|今天|昨天|明天|我们|請|请)|什么|什麼|怎么|怎麼|[了呢吗吧嘛的嗎]$/u;
// “在…上/里”会截掉末尾的方位词。例如“在十分之上”得到“十分之”。
const quantity =
  /^[+-]?[\p{Nd}零〇一二两兩三四五六七八九十百千万萬亿億点點.,:]+(?:[个個件份次折题題分元秒天周週日号號年月页頁行列段章节節项項张張组組]|道[题題]?|美元|公斤|千克|毫升|公里|[块塊][钱錢]?|分[钟鐘]|[个個]?(?:小[时時]|月)|%|％)?(?:[以之][上下内內]?|左右)?$/u;
const position =
  /^(?:(?:第[零〇一二两兩三四五六七八九十百千万\d]+|[上下这這那每本]一?)[个個]?(?:[页頁]面?|行|列|段|章|[条條]|道?[题題]|次(?:[会會][议議])?)|(?:[〇零一二三四五六七八九\d]{4}年)?[一二三四五六七八九十\d]{1,2}月[一二三四五六七八九十廿\d]{1,3}[日号號])$/u;
const relativeTime =
  /^(?:(?:[上下本这這][个個]?)?(?:周|週|星期|礼拜|禮拜)[一二三四五六日天末]?(?:早上|上午|中午|下午|晚上)?|[上下本这這][个個]?月|早上|上午|中午|下午|晚上)$/u;

// 数量、单位和口语片段既不能自动收词，也不适合作为改字后的加词建议。
// 限定整个候选，避免误伤带型号的名称。
export function nonTermEdit(term, usedAsTool = false) {
  // 同时改数字格式和后面的错字时，差集可能跨过“第几页的…”一整段。
  const prefix = term.split("的", 1)[0];
  return (
    numberedLabel(term, usedAsTool) ||
    /^(?:的|[这這那][个個些])|[呢吗吧嘛嗎]$/u.test(term) ||
    quantity.test(prefix) ||
    relativeTime.test(prefix) ||
    position.test(prefix)
  );
}

// 数字显示可能把“PDF 四页”连成“PDF4页”。计数、表格位置和纸张规格不能累计成型号。
function countedLabel(term, before, after) {
  if (!/\d$/u.test(term)) return false;
  const tail = after.trimStart();
  if (
    /^(?:[个個]月|分[钟鐘]|小[时時]|[万亿]?(?:美元|英镑|欧元|日元|元)|公斤|千克|公里|毫升|块钱|点[零一二三四五六七八九])/u.test(
      tail,
    )
  )
    return true;
  if (/^[天周日月分秒米人折万亿](?=$|以|之|左右|上下|内|前|后|半|多|了|[，。!?！？,.\s])/u.test(tail)) return true;
  if (
    /^(?:[页頁](?!面|签|籤|眉|脚|腳)|行(?![业業为為動动政程情])|列(?!表)|[栏欄](?!目)|[项項](?!目)|核(?![心对對实實算])|[个個](?!人版|性)|[张張杯件份次组組段台])/u.test(
      tail,
    )
  )
    return true;
  if (!/^[A-Z]{1,3}\d{1,3}$/u.test(term)) return false;
  return (
    (/^[AB]\d{1,2}$/u.test(term) && /^[纸紙]/u.test(tail)) ||
    /(?:[单單]元格|儲存格|表格|工作表|数据表|資料表|第\d+行)(?:中?的)?\s*$/u.test(before) ||
    /^(?:[单單]元格|儲存格)/u.test(tail)
  );
}

export function discoverTerms(text) {
  if (!text || sensitiveText(text)) return [];
  const clean = text.replace(address, " ");
  const terms = new Map();
  function add(term, usedAsTool = false) {
    const key = termKey(term);
    if (
      common.has(key.split(/[ -]/)[0]) ||
      prose.test(term) ||
      nonTermEdit(term, usedAsTool) ||
      terms.has(key) ||
      terms.size >= 12
    )
      return;
    terms.set(key, term);
  }
  for (const { 0: term, index } of clean.matchAll(latinName)) {
    if (term.length < 2 || term.length > 32 || /\d{4}/.test(term)) continue;
    // 带数量时的单位和币种不累计。仍可学到同一句里的名称、型号和单独口述的缩写。
    if (
      (unit.test(term) || currency.test(term)) &&
      /[\p{Nd}一二两三四五六七八九十百千万亿]\s*$/u.test(clean.slice(0, index))
    )
      continue;
    if (currency.test(term) && /^\s*\p{Nd}/u.test(clean.slice(index + term.length))) continue;
    // 版本档位、普通计数后的英文单词和单元格范围常随正文重复，不代表独立专名。
    if (/^(?:app|pro|max|ultra|mini|plus|lite|basic|free)$/i.test(term)) continue;
    const before = clean.slice(Math.max(0, index - 24), index);
    const after = clean.slice(index + term.length, index + term.length + 24);
    if (countedLabel(term, before, after)) continue;
    // 末尾数字被转成汉字时，不能只累计前半个名称。带数量的普通用法仍可学习完整名称。
    const trailing = after.match(/^ ?[零一二三四五六七八九]/u)?.[0];
    if (trailing && /^[A-Za-z]{3,20}$/u.test(term) && numberedNameContext(clean, index, term.length + trailing.length))
      continue;
    if (/^[A-Z][a-z]+$/.test(term) && /[几幾零一二两三四五六七八九十\d][轮輪次遍]\s*$/u.test(before)) continue;
    if (
      /^[A-Z]{1,3}\d+$/u.test(term) &&
      (/[A-Z]{1,3}\d+\s*(?:到|至|[-~:])\s*$/u.test(before) || /^\s*(?:到|至|[-~:])\s*[A-Z]{1,3}\d+/u.test(after))
    )
      continue;
    const distinctive = /[a-z][A-Z]|^[A-Z]{2,8}$|[A-Za-z]\d|[ -]/.test(term);
    // 英文句首的大写通常只是语法。中英混说的 Claude、Cursor 则常常是名称。
    const inChinese = /\p{Script=Han}/u.test(
      clean.slice(Math.max(0, index - 4), index) + clean.slice(index + term.length, index + term.length + 4),
    );
    const named = /\b(?:with|named|using|call|open|from)\s+$/i.test(clean.slice(0, index));
    const productContext =
      /(?:用|打开|打開|安装|安裝|叫做)\s*$/u.test(clean.slice(0, index)) ||
      /^\s*(?:这款|這款|这个(?:产品|软件|工具)|這個(?:產品|軟體|工具))/u.test(clean.slice(index + term.length));
    if (
      distinctive ||
      (productContext && /^(?:[a-z]{3,20}|[A-Z]{2,}[a-z]{2,})$/.test(term)) ||
      ((inChinese || named) && /^[A-Z][a-z]+$/.test(term))
    ) {
      // 版本和档位也可能是名称。只有上下文同时指明用它做什么，才参与被动累计。
      const usedAsTool =
        /^[A-Z][A-Za-z]+\d+$/u.test(term) &&
        /(?:使用|调用|調用|(?<![费費应應作占信])用)\s*$/u.test(before) &&
        /^\s*(?:来|來)?(?:打开|打開|编辑|編輯|创建|建立|保存|生成|完成|处理|處理|查看|运行|執行)/u.test(after);
      add(term, usedAsTool);
    }
  }
  // 不把“费用、应用、现在”等词的末字当成引出名称的动词或介词。
  for (const match of clean.matchAll(
    /「(\p{Script=Han}{2,10})」|《(\p{Script=Han}{2,10})》|“(\p{Script=Han}{2,10})”|(?:使用|打开|打開|(?<![费費应應作占信调調])用)(\p{Script=Han}{2,10}?)(?=[来來](?:做|写|寫|記|记|查|整理|同步|记录|記錄)|记录|記錄|整理|同步)|(?:联系|聯絡|同事)(\p{Script=Han}{2,4}?)(?=确认|確認|沟通|溝通|开会|開會|[，。！？])|(?:(?<![现現])在|(?<![费費应應作占信调調])用)(\p{Script=Han}{2,6}?)(?:上(?:面)?|里(?:面)?|裡(?:面)?)(?=\p{Script=Han}|[，。！？\s]|$)/gu,
  )) {
    add(match.slice(1).find(Boolean));
  }
  // 一次包含许多不同名称时，很可能在列词或出现了转写复述，不把整串送进自动学习。
  return terms.size > 4 ? [] : [...terms.values()];
}

// 只认同名同值的单个尾数。计量单位、币种、编号和版本标记不当成产品名。
export function numberedName(from, to) {
  const match = from.match(/^([A-Za-z]{3,20}) ?([零一二三四五六七八九])$/u);
  if (!match || !/^[A-Z][A-Za-z]{2,19}\d$/u.test(to)) return false;
  const stem = match[1].toLowerCase();
  return !numberedLabel(to) && to.toLowerCase() === stem + "零一二三四五六七八九".indexOf(match[2]);
}

// 后面还可能是小数、时间或数量。只认独立名称和明确的产品用法。
export function numberedNameContext(text, at, length) {
  if (sensitiveText(text) || /授权码|授權碼/u.test(text) || /[\\/]\S*$/u.test(text.slice(0, at))) return false;
  const left = text.slice(0, at).trimEnd();
  const right = text.slice(at + length).trimStart();
  // 购买、订阅或比较本身也常接数字。右边必须明确是软件的功能、权益或并列的产品。
  if (
    /(?:购买|买|选购|下载|安装|升级|更新|开通|续费|订阅|体验|试用|查看|看看)了?$/u.test(left) &&
    /^的(?:(?:授权|许可证?)(?![证号]|编号|码|密钥|序列号)|使用权|订阅|插件|扩展|接口|服务|工作区|客户端|(?:企业|桌面|专业|试用|个人|免费|移动)版)/u.test(
      right,
    )
  )
    return true;
  if (
    /(?:对比|比较|评测|评估|测试)$/u.test(left) &&
    /^(?:和|与|跟)(?:另[一1]?[个款种]|[这那][个款种]|其他|其它)(?:应用|软件|工具|平台|模型|插件|产品|系统)/u.test(right)
  )
    return true;
  if (
    left &&
    !/(?:[，。！？、,!?；;（“「]|(?<![费費应應作占信])用了?|打开|打開|运行|安装|启动|切换到|下载|通过|查看|(?<![计計现現])在|这个|這個|试试|叫做)$/u.test(
      left,
    )
  )
    return false;
  if (
    /^(?:[，,；;、的]\s*[\p{N}零〇一二三四五六七八九十]|[里裡][路地程]|中[学學队隊]|[来來][个個件天人元])/u.test(right)
  )
    return false;
  return /^(?:$|[。！？!?）”」，,；;、]|\.$|[中里裡的来來]|打开|打開|查看|怎么|怎麼|到底|是|说明|看看|帮|做|写|处理|运行|编辑|创建|生成|完成)/u.test(
    right,
  );
}

// 修改名称时顺手在中英文之间增删空格，不把这些空格记入映射。其他文字必须逐字相同。
export function numberedNameEdit(original, edited, suffix) {
  const left = (s) => s.slice(0, s.length - suffix).replace(/[ \t]+$/u, "");
  const before = left(original);
  if (!/[零一二三四五六七八九]$/u.test(before)) return null;
  const after = left(edited);
  const to = after.match(/[A-Z][A-Za-z]{2,19}\d$/u)?.[0];
  if (!to) return null;
  const prefix = after.slice(0, -to.length).replace(/[ \t]+$/u, "");
  if (!before.startsWith(prefix)) return null;
  const from = before.slice(prefix.length).replace(/^[ \t]+/u, "");
  if (!numberedName(from, to) || !numberedNameContext(original, before.length - from.length, from.length)) return null;
  return discoverTerms(edited).includes(to) ? { from, to } : null;
}

// 连在同一个词里的拼写改动才算纠错。整词换成别的名称、把一句话重写成产品名都不算。
function similarSpelling(before, after) {
  const suffix = /[ -](?:code|studio|desktop|sdk|cli|api)$/;
  const [from, to] = [before.toLowerCase(), after.toLowerCase()];
  if (from.match(suffix)?.[0] !== to.match(suffix)?.[0]) return false;
  const [a, b] = [from, to].map((v) => v.replace(suffix, "").replace(/[ -]/g, ""));
  if (!/^[a-z][a-z0-9]+$/.test(a) || !/^[a-z][a-z0-9]+$/.test(b)) return false;
  if (a === b) return true;
  // 共享前缀、产品族后缀或版本升级都不足以证明改了拼写。保留单字母纠错、
  // 相邻字母倒置，以及辅音骨架吻合的近音改写。其他替换仍能由本人确认。
  const min = Math.min(a.length, b.length);
  if (min < 4 || a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false;
  let shared = 0;
  while (shared < min && a[shared] === b[shared]) shared++;
  if (a[shared] === b[shared + 1] && a[shared + 1] === b[shared] && a.slice(shared + 2) === b.slice(shared + 2))
    return true;
  for (let i = 1; shared < min && a.at(-i) === b.at(-i); i++) shared++;
  if (Math.max(a.length, b.length) - shared <= 1) return true;
  const consonants = a.replace(/[aeiou]/g, "");
  return (
    shared >= 2 &&
    Math.abs(a.length - b.length) <= 1 &&
    consonants.length >= 3 &&
    consonants === b.replace(/[aeiou]/g, "")
  );
}

// 已核实粘贴位置的单处修改。只自动采用跨过修改位置的名称，避免把续写和改句当作改名。
export function correctedName(original, edited) {
  if (
    !edited ||
    sensitiveText(original) ||
    sensitiveText(edited) ||
    edited.includes(original) ||
    original.includes(edited)
  )
    return null;
  let start = 0;
  while (original[start] === edited[start]) start++;
  let suffix = 0;
  while (
    suffix < Math.min(original.length, edited.length) - start &&
    original.at(-suffix - 1) === edited.at(-suffix - 1)
  )
    suffix++;
  const end = edited.length - suffix;
  if (original.length - suffix - start > 18 || end - start > 18) return null;
  const numbered = numberedNameEdit(original, edited, suffix);
  if (numbered) return numbered.to;
  // 单独口述一个短名称也有明确的词边界。
  if (
    /^[A-Z][a-z]{1,16}$/.test(edited) &&
    /^[A-Za-z]{2,18}$/.test(original) &&
    !common.has(termKey(edited)) &&
    similarSpelling(original, edited)
  )
    return edited;
  for (const term of discoverTerms(edited)) {
    const at = edited.lastIndexOf(term, start);
    if (at < 0 || at > start || at + term.length < end) continue;
    const previous = original.slice(at, original.length - (edited.length - at - term.length));
    if (similarSpelling(previous, term)) return term;
  }
  return null;
}

const numberParts = (text) => text.match(/[\d零〇一二两兩三四五六七八九十百千万萬亿億]+/gu)?.join("|");

// 中文数字也可能是姓名或品牌的一部分。数字发生变化时只容许非计量词的手动确认。
export function chineseTermCandidate(term, removed, added) {
  if (common.has(term) || nonTermEdit(term) || prose.test(term) || /^了|[里裡上]面的?|[里裡上]的|进行|進行/u.test(term))
    return false;
  if (numberParts(removed) === numberParts(added ?? term)) return true;
  if (added === undefined || /\d/u.test(removed + added)) return false;
  return !/[零〇一二两兩三四五六七八九十百千万萬亿億](?:[个個件份道次题題分元秒天周年月日页頁行列段章项項张張组組块塊时時点點]|公里|公斤|毫升|美元)/u.test(
    term,
  );
}

// 中文的单字差异也可能是改意。只在两侧语境能划定词界且原词相似时累计更正证据。
export function correctedChinese(original, edited) {
  if (
    !edited ||
    sensitiveText(original) ||
    sensitiveText(edited) ||
    edited.includes(original) ||
    original.includes(edited)
  ) {
    return null;
  }
  for (const match of edited.matchAll(
    /(?:把|(?<![费費应應作占信调調])用|叫作|叫做)(\p{Script=Han}{2,6}?)(?=做|开会|開會|发给|發給|来|來|改|[，。！？])/gu,
  )) {
    const term = match[1];
    const start = match.index + match[0].length - term.length;
    const before = edited.slice(0, start);
    const after = edited.slice(start + term.length);
    const previous = original.slice(start, original.length - after.length);
    if (
      original.startsWith(before) &&
      original.endsWith(after) &&
      /^\p{Script=Han}{1,6}$/u.test(previous) &&
      chineseTermCandidate(term, previous) &&
      [...term].some((char, i) => char === previous[i])
    )
      return term;
  }
  return null;
}
