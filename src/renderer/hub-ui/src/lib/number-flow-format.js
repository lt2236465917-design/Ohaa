// NumberFlow 的数字写法：给它的 format 选项就是 Intl.NumberFormat 的选项，
// 要求写出来的字和 usage/format.mjs 的 formatCount、formatUsd 一字不差。
// 纯模块，不碰 React。核对在 test/renderer/hub/number-flow-format.test.mjs。

/** 个数缩写：K/M/B、最多三位有效数字、英文写法（"43.6K"，不随界面语言变成"万"）。同 formatCount */
export const COUNT_FORMAT = { notation: "compact", maximumSignificantDigits: 3 };

/**
 * 美元，格式和 formatUsd 对齐：$0.995 以下留两位有效数字（$0.0011），以上到分（$12.35）；
 * 不用千分组（formatUsd 写 $1234.50，不是 $1,234.50）。
 * @param {number} usd
 * @returns {Intl.NumberFormatOptions | null} NumberFlow 显示不了的值（0、小到不细说的）返回 null，
 *   调用方退回 formatUsd 的纯文本
 */
export function usdFormat(usd) {
  if (usd === 0 || usd < 0.0001) return null;
  const common = { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", useGrouping: false };
  return usd >= 0.995
    ? { ...common, minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { ...common, minimumSignificantDigits: 2, maximumSignificantDigits: 2 };
}

/**
 * 喂给 NumberFlow 的 value：到分的值先按 toFixed(2) 圆整掉再给它。
 * Intl.NumberFormat 判四舍五入的临界看"最短十进制写法"（0.995 存的浮点是 0.994999…，Intl 仍按 0.995 判），
 * toFixed 按浮点真值判；不先圆整，0.995 会写成 $1.00 而 formatUsd 写 $0.99。
 * @param {number} usd
 */
export function usdValue(usd) {
  return usd >= 0.995 ? Number(usd.toFixed(2)) : usd;
}
