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
export function discoverTerms(text) {
  if (!text || sensitiveText(text)) return [];
  const clean = text.replace(address, " ");
  const terms = new Map();
  function add(term) {
    const key = termKey(term);
    if (common.has(key.split(/[ -]/)[0]) || prose.test(term) || terms.has(key) || terms.size >= 12) return;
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
    )
      add(term);
  }
  // 不把“费用、应用、现在”等词的末字当成引出名称的动词或介词。
  for (const match of clean.matchAll(
    /「(\p{Script=Han}{2,10})」|《(\p{Script=Han}{2,10})》|“(\p{Script=Han}{2,10})”|(?:使用|打开|打開|(?<![费費应應作占信调調])用)(\p{Script=Han}{2,10}?)(?=来(?:做|写|記|记|查)|來(?:做|寫|記|查)|记录|記錄|整理|同步)|(?:联系|聯絡|同事)(\p{Script=Han}{2,4}?)(?=确认|確認|沟通|溝通|开会|開會|[，。！？])|(?:(?<![现現])在|(?<![费費应應作占信调調])用)(\p{Script=Han}{2,6}?)(?:上(?:面)?|里(?:面)?|裡(?:面)?)(?=\p{Script=Han}|[，。！？\s]|$)/gu,
  )) {
    add(match.slice(1).find(Boolean));
  }
  // 一次包含许多不同名称时，很可能在列词或出现了转写复述，不把整串送进自动学习。
  return terms.size > 4 ? [] : [...terms.values()];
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
      !common.has(term) &&
      !prose.test(term) &&
      [...term].some((char, i) => char === previous[i])
    )
      return term;
  }
  return null;
}
