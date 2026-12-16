// 按本机日历筛一天。用相邻两个午夜作边界，夏令时切换日可以是 23 或 25 小时。
export function dayRange(day) {
  if (day == null || day === "") return {};
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new TypeError("Invalid day");
  const [year, month, date] = day.split("-").map(Number);
  const from = new Date(year, month - 1, date);
  if (from.getFullYear() !== year || from.getMonth() !== month - 1 || from.getDate() !== date) {
    throw new TypeError("Invalid day");
  }
  return { since: from.toISOString(), until: new Date(year, month - 1, date + 1).toISOString() };
}

export const HISTORY_PAGE_SIZE = 40;
export const OUTCOMES = ["all", "issues", "rerun", "text", "unconfirmed"];

// 未出字也可能是主动拦截。只接受约定的结果码，保留原来的空结果筛选和旧记录的显示。
const EMPTY_NOTICES = new Map([
  ["transcript_empty", "delivery.unrecognized"],
  ["transcript_quiet", "delivery.quiet"],
  ["polisher_no_content", "delivery.polisherNoContent"],
  ["polisher_empty", "delivery.polisherEmpty"],
  ["cleaned_empty", "delivery.cleanedEmpty"],
  ["transcript_suspect", "delivery.suspect"],
]);

export function emptyNoticeKey(reason) {
  return EMPTY_NOTICES.get(reason) ?? null;
}

export function historyFilter({ query, kinds, day, outcome = "all" } = {}) {
  if (query != null && typeof query !== "string") throw new TypeError("Invalid history query");
  if (kinds != null && (!Array.isArray(kinds) || kinds.some((kind) => typeof kind !== "string"))) {
    throw new TypeError("Invalid history kinds");
  }
  if (!OUTCOMES.includes(outcome)) throw new TypeError("Invalid history outcome");
  return { query, kinds, outcome, ...dayRange(day) };
}

// 游标只标记上一页的最后一条，多读一行用来判断是否还有下一页。
// 新听写插到列表开头时，翻页也不会重复或跳过同一时刻的记录。
export function historyPage(list, { before, ...filter } = {}) {
  if (before != null && (typeof before.createdAt !== "string" || typeof before.id !== "string")) {
    throw new TypeError("Invalid history cursor");
  }
  const rows = list({ ...historyFilter(filter), before, limit: HISTORY_PAGE_SIZE + 1 });
  const more = rows.length > HISTORY_PAGE_SIZE;
  if (more) rows.pop();
  const last = rows.at(-1);
  return { rows, next: more ? { id: last.id, createdAt: last.createdAt } : null };
}
