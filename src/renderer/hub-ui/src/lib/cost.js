import { CNY_PER_USD } from "../../../../server/currency.mjs";
import { formatUsd } from "../../../../usage/format.mjs";
import { t } from "./i18n.js";

// 账本、图表比例仍用美元。显示层和推荐方案按同一汇率折算，小额费用保留有效数字。
export const inYuan = () => t.locale.startsWith("zh");
export const displayAmount = (usd) => (inYuan() ? usd * CNY_PER_USD : usd);
export const conversionNote = () => t("home.conversion", { rate: CNY_PER_USD });
export function formatCost(usd) {
  return inYuan() ? formatUsd(displayAmount(usd)).replace("$", "¥") : formatUsd(usd);
}

export function listPrice(amount, currency) {
  if (!Number.isFinite(amount)) return "—";
  if (currency === "CNY") return `¥${amount}`;
  return inYuan() ? formatCost(amount) : `$${amount}`;
}
