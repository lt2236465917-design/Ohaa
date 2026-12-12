// 只从这次听写中提取有名称特征的短词。候选按独立听写计数，同一句重复只算一次。
import { termKey } from "./terms.mjs";

const latinName =
  /(?<![A-Za-z0-9_.@/#-])[A-Za-z][A-Za-z0-9]*(?:[ -](?:Code|Studio|Desktop|SDK|CLI|API))?(?![A-Za-z0-9_@/#-]|\.[A-Za-z0-9])/g;
const common = new Set(
  "the this that these those please hello thanks thank today tomorrow yesterday yes no we you they monday tuesday wednesday thursday friday saturday sunday okay ok i it is in on to of for from with and but my our your how what when where why can could would should let use open next first then also after before now 设置 設定 软件 軟體 应用 應用 工具 电脑 電腦 手机 手機 公司 项目 專案 页面 頁面 文件 文档 文件夹 資料夾 这里 這裡 那里 那裡 时候 時候 今天 明天 现在 現在".split(
    " ",
  ),
);
const secretContext = /密码|密碼|验证码|驗證碼|密钥|金鑰|口令|\b(?:password|passcode|secret|token|api[ _-]?key)\b/iu;
const address =
  /(?:https?:\/\/|www\.)[^\s\p{Script=Han}，。！？]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+|(?:[A-Za-z]:\\|[/~])[A-Za-z0-9_./~\\-]+/giu;

export function discoverTerms(text) {
  if (!text || secretContext.test(text)) return [];
  const clean = text.replace(address, " ");
  const terms = new Map();
  function add(term) {
    const key = termKey(term);
    if (common.has(key.split(/[ -]/)[0]) || terms.has(key) || terms.size >= 12) return;
    terms.set(key, term);
  }
  for (const { 0: term, index } of clean.matchAll(latinName)) {
    if (term.length < 2 || term.length > 32 || /\d{4}/.test(term)) continue;
    const distinctive = /[a-z][A-Z]|^[A-Z]{2,8}$|[A-Za-z]\d|[ -]/.test(term);
    // 英文句首的大写通常只是语法。中英混说的 Claude、Cursor 则常常是名称。
    const inChinese = /\p{Script=Han}/u.test(
      clean.slice(Math.max(0, index - 4), index) + clean.slice(index + term.length, index + term.length + 4),
    );
    const midSentence = /[a-z0-9]\s+$/i.test(clean.slice(0, index));
    const productContext =
      /(?:用|打开|打開|安装|安裝|叫做)\s*$/u.test(clean.slice(0, index)) ||
      /^\s*(?:这款|這款|这个(?:产品|软件|工具)|這個(?:產品|軟體|工具))/u.test(clean.slice(index + term.length));
    if (
      distinctive ||
      (productContext && /^[a-z]{3,20}$/.test(term)) ||
      ((inChinese || midSentence) && /^[A-Z][a-z]+$/.test(term))
    )
      add(term);
  }
  // 用成对的书名号、称呼和产品使用语境划定中文词界，保留完整的名称。
  for (const match of clean.matchAll(
    /「(\p{Script=Han}{2,10})」|《(\p{Script=Han}{2,10})》|“(\p{Script=Han}{2,10})”|(?:使用|打开|打開|用)(\p{Script=Han}{2,10}?)(?=来(?:做|写|記|记|查)|來(?:做|寫|記|查)|记录|記錄|整理|同步)|(?:联系|聯絡|同事)(\p{Script=Han}{2,4}?)(?=确认|確認|沟通|溝通|开会|開會|[，。！？])|(?:在|用)(\p{Script=Han}{2,6}?)(?:上(?:面)?|里(?:面)?|裡(?:面)?)(?=\p{Script=Han}|[，。！？\s]|$)/gu,
  )) {
    add(match.slice(1).find(Boolean));
  }
  return [...terms.values()];
}

// 已核实粘贴位置的单处修改。只自动采用跨过修改位置的名称，避免把续写和改句当作改名。
export function correctedName(original, edited) {
  if (
    !edited ||
    secretContext.test(original) ||
    secretContext.test(edited) ||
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
    start + suffix >= 2
  )
    return edited;
  for (const term of discoverTerms(edited)) {
    const at = edited.lastIndexOf(term, start);
    if (at >= 0 && at <= start && at + term.length >= end) return term;
  }
  return null;
}

// 中文词界有歧义时，要求两次纠正，并用两侧文字或分词结果确认词界。
const words = new Intl.Segmenter("zh", { granularity: "word" });
export function correctedChinese(original, edited, candidate) {
  if (
    !edited ||
    secretContext.test(original) ||
    secretContext.test(edited) ||
    edited.includes(original) ||
    original.includes(edited)
  )
    return null;
  if (
    /^\p{Script=Han}{2,4}$/u.test(original) &&
    /^\p{Script=Han}{2,4}$/u.test(edited) &&
    !common.has(edited) &&
    [...edited].some((char, index) => original[index] === char)
  )
    return edited;
  for (const match of edited.matchAll(
    /(?:把|用|叫作|叫做)(\p{Script=Han}{2,6}?)(?=做|开会|開會|发给|發給|来|來|改|[，。！？])/gu,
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
      !common.has(term)
    )
      return term;
  }
  if (
    candidate &&
    /^\p{Script=Han}{2,6}$/u.test(candidate) &&
    !common.has(candidate) &&
    [...words.segment(edited)].some(({ segment }) => segment === candidate)
  )
    return candidate;
  return null;
}
