// 测试和截图共用的假数据：首页的洞察、用量报表、快捷键表。
// 日期按"现在"现算：热力图、花费图截出来永远像一直在用的样子。
// 不用 Math.random，每次跑出来的数字一样（截图可比对）。

const pad = (number) => String(number).padStart(2, "0");
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);

/** 起伏：0–1 之间一条确定性的波，按 index 取 */
const wave = (index) => (Math.sin(index * 2.17) * 0.5 + 0.5) * (Math.sin(index * 0.71 + 1.3) * 0.5 + 0.5);

/** 动作目录（src/hotkeys/actions.mjs）在 darwin 上的默认组合 */
const DEFAULT_CHORDS = {
  dictate: [["AltRight"]],
  translate: [["AltRight", "Space"]],
  lookup: [["AltRight", "Enter"]],
  cancel: [["Escape"]],
};

/** 悬浮条 config:get 的 hotkeys：每个动作装着的组合（code 数组的列表） */
const mockHotkeys = () => JSON.parse(JSON.stringify(DEFAULT_CHORDS));

/** 设置页、引导页快捷键那几行：setup:get 的 hotkeyActions（main.mjs 的 describeHotkeyActions） */
const mockHotkeyActions = () =>
  [
    { id: "dictate", when: "always", clearable: false },
    { id: "translate", when: "always", clearable: false },
    { id: "lookup", when: "always", clearable: true },
    { id: "cancel", when: "capturing", clearable: false },
  ].map((action) => ({
    ...action,
    max: 4,
    chords: JSON.parse(JSON.stringify(DEFAULT_CHORDS[action.id])),
    inEffect: JSON.parse(JSON.stringify(DEFAULT_CHORDS[action.id])),
    defaults: JSON.parse(JSON.stringify(DEFAULT_CHORDS[action.id])),
    problems: [],
    env: null,
  }));

/** 首页"洞察"：一共说了多少、哪些天在用（perDay 是每天说了几次）。最近 9 天连着，就是"当前连续" */
function mockInsights(now = new Date()) {
  const perDay = {};
  for (let back = 55; back >= 0; back--) {
    // 隔三差五留空；最近 9 天连着
    const count = back <= 8 ? 2 + Math.round(wave(back) * 24) : Math.round(wave(back) * 30) - (back % 7 === 3 ? 24 : 0);
    if (count > 0) perDay[dayKey(addDays(now, -back))] = count;
  }
  const words = 43_600;
  const seconds = 17_500;
  return {
    words,
    seconds,
    wordsPerMinute: Math.round(words / (seconds / 60)),
    savedSeconds: Math.round((words / 40) * 60 - seconds),
    activeDays: Object.keys(perDay).length,
    currentStreak: 9,
    longestStreak: 14,
    firstDay: dayKey(addDays(now, -55)),
    perDay,
  };
}

/** 报表里按型号分开的几行：两个云端、一个本机（不花钱） */
const REPORT_MODELS = [
  { key: "gemini/gemini-3.6-flash", name: "Gemini", icon: "gemini", model: "gemini-3.6-flash", local: false },
  { key: "gemini/gemini-3.1-flash-lite", name: "Gemini", icon: "gemini", model: "gemini-3.1-flash-lite", local: false },
  {
    key: "local/sensevoice-small-q8",
    name: "SenseVoice Small",
    icon: "funaudiollm",
    model: "sensevoice-small-q8",
    local: true,
  },
];

/** 一天（或一小时）的钱按型号怎么分：本机不花钱，云端两家按确定性的比例分 */
function splitCost(cost) {
  if (cost <= 0) return {};
  return {
    "gemini/gemini-3.6-flash": cost * 0.7,
    "gemini/gemini-3.1-flash-lite": cost * 0.3,
  };
}

/** 一段时间 → 报表里的一项（report.mjs 的 period()） */
function period({ calls, costUsd, dictations, lookups, inputTokens, outputTokens, medianMs, buckets, models }) {
  return {
    calls,
    dictations,
    lookups,
    checks: 0,
    inputTokens,
    outputTokens,
    tokens: inputTokens + outputTokens,
    costUsd,
    cacheCostUsd: 0,
    unpricedCalls: 0,
    latency: { medianMs, p90Ms: medianMs * 1.6 },
    models,
    series: { unit: buckets.unit, buckets: buckets.list },
  };
}

/** 一个型号的一行：costUsd、token 按这一段合计的比例摊 */
function modelRow(base, { calls, costUsd, dictations, lookups, inputTokens, outputTokens, medianMs }, share) {
  const row = {
    calls: Math.round(calls * share),
    dictations: Math.round(dictations * share),
    lookups: Math.round(lookups * share),
    checks: 0,
    inputTokens: Math.round(inputTokens * share),
    outputTokens: Math.round(outputTokens * share),
    tokens: Math.round((inputTokens + outputTokens) * share),
    costUsd: base.local ? 0 : costUsd * share,
    cacheCostUsd: 0,
    unpricedCalls: 0,
    latency: { medianMs, p90Ms: medianMs * 1.6 },
  };
  return { ...row, ...base };
}

/**
 * 首页"花费"那张卡：今天按钟头、本月按天、累计按用着的这些天的柱子。
 * 三个型号：Gemini 两档，加一个不花钱的本机转写。
 */
function mockUsageReport(now = new Date()) {
  const shares = [0.62, 0.28, 0.1];

  // 今天：0 点到 23 点，上午下午各一小段高峰
  const todayBuckets = { unit: "hour", list: [] };
  for (let hour = 0; hour < 24; hour++) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour);
    const costUsd = start > now ? 0 : hour === 10 || hour === 15 ? 0.04 + wave(hour) * 0.05 : wave(hour) * 0.012;
    todayBuckets.list.push({
      start: start.toISOString(),
      costUsd,
      models: splitCost(costUsd),
      future: start > now,
    });
  }

  // 本月：1 号到月底，没到的格子标 future
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthBuckets = { unit: "day", list: [] };
  let monthCost = 0;
  for (let date = 1; date <= last; date++) {
    const start = new Date(now.getFullYear(), now.getMonth(), date);
    const future = start > now;
    const costUsd = future ? 0 : wave(date * 3) * 0.32;
    monthCost += costUsd;
    monthBuckets.list.push({ start: start.toISOString(), costUsd, models: splitCost(costUsd), future });
  }

  // 累计：在用着的这些天的柱子
  const totalBuckets = { unit: "day", list: [] };
  let totalCost = 0;
  for (let back = 55; back >= 0; back--) {
    const start = addDays(now, -back);
    const costUsd = wave(back + 11) * 0.4;
    totalCost += costUsd;
    totalBuckets.list.push({ start: start.toISOString(), costUsd, models: splitCost(costUsd), future: false });
  }

  const todayTotals = {
    calls: 21,
    dictations: 9,
    lookups: 3,
    inputTokens: 46_000,
    outputTokens: 8_200,
    costUsd: todayBuckets.list.reduce((sum, bucket) => sum + bucket.costUsd, 0),
    medianMs: 1_650,
  };
  const monthTotals = {
    calls: 412,
    dictations: 176,
    lookups: 58,
    inputTokens: 812_000,
    outputTokens: 161_000,
    costUsd: monthCost,
    medianMs: 1_820,
  };
  const totalTotals = {
    calls: 1_237,
    dictations: 521,
    lookups: 190,
    inputTokens: 2_460_000,
    outputTokens: 487_000,
    costUsd: totalCost,
    medianMs: 1_780,
  };

  return {
    today: period({
      ...todayTotals,
      buckets: todayBuckets,
      models: REPORT_MODELS.map((m, i) => modelRow(m, todayTotals, shares[i])),
    }),
    month: period({
      ...monthTotals,
      buckets: monthBuckets,
      models: REPORT_MODELS.map((m, i) => modelRow(m, monthTotals, shares[i])),
    }),
    total: period({
      ...totalTotals,
      buckets: totalBuckets,
      models: REPORT_MODELS.map((m, i) => modelRow(m, totalTotals, shares[i])),
    }),
  };
}

module.exports = { mockHotkeys, mockHotkeyActions, mockInsights, mockUsageReport };
