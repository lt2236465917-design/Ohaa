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
  // 近 7 天对再往前 7 天：字数、省时涨，时长、语速跌，让趋势标签有上有下
  const recent = { words: 5_200, seconds: 2_100, savedSeconds: 5_700, wordsPerMinute: 149 };
  const previous = { words: 4_300, seconds: 2_600, savedSeconds: 3_850, wordsPerMinute: 168 };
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
    todayWords: 320,
    today: { words: 320, seconds: 120, wordsPerMinute: 160, savedSeconds: 360 },
    recentDictations: 76,
    dictations: Object.values(perDay).reduce((sum, count) => sum + count, 0),
    recent,
    previous,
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

// ---------- 引擎页（模型广场） ----------
// 结构照 src/app/model-plaza.mjs 的 describePlaza 交出来的样子；模型名、厂商、渠道
// 照各登记处抄（server/providers、server/chat/vendors、server/asr/cloud/vendors、models/catalog）。

/** 一项在一个渠道上卖的写法：choice 写进设置的值，price 是价目（{ currency, perHour } 或 { currency, input, output }） */
const offer = (choice, price = null, unverified = false) => ({ choice, price, unverified });
const cloudItem = (name, offers, tags = []) => ({ name, tags, offers });
const cloudGroup = (id, channels, items) => ({ id, kind: "cloud", channels, items });
const customGroup = () => ({
  id: "custom",
  kind: "custom",
  channels: ["custom"],
  items: [{ name: null, tags: [], offers: {} }],
});

/** 纯文字模型那几组：润色和划词（lookup 的型号同润色）共用，标签按谁的各自打 */
function chatGroups({ deepseekFlashTags }) {
  return [
    cloudGroup(
      "qwen",
      ["bailian"],
      [
        cloudItem("Qwen3.8 Max", {
          bailian: offer("bailian/qwen3.8-max", { currency: "CNY", input: 8, output: 32 }),
        }),
        cloudItem("Qwen3.8 Flash", {
          bailian: offer("bailian/qwen3.8-flash", { currency: "CNY", input: 1, output: 4 }),
        }),
        cloudItem("Qwen3.7 Plus", {
          bailian: offer("bailian/qwen3.7-plus", { currency: "CNY", input: 3.5, output: 14 }),
        }),
        cloudItem("Qwen3.8 27B", {
          bailian: offer("bailian/qwen3.8-27b", { currency: "CNY", input: 0.8, output: 3.2 }),
        }),
      ],
    ),
    // DeepSeek 官方和百炼都卖：同一个模型两个渠道，offers 各占一份
    cloudGroup(
      "deepseek",
      ["deepseek", "bailian"],
      [
        cloudItem(
          "DeepSeek V4.1 Flash",
          {
            deepseek: offer("deepseek/deepseek-flash", { currency: "USD", input: 0.27, output: 1.1 }),
            bailian: offer("bailian/deepseek-v4.1-flash", { currency: "CNY", input: 2, output: 8 }),
          },
          deepseekFlashTags,
        ),
        cloudItem(
          "DeepSeek V4 Pro",
          {
            deepseek: offer("deepseek/deepseek-v4-pro", { currency: "USD", input: 1.5, output: 6 }),
            bailian: offer("bailian/deepseek-v4-pro", { currency: "CNY", input: 10, output: 40 }),
          },
          [{ kind: "tested" }],
        ),
      ],
    ),
    cloudGroup(
      "kimi",
      ["moonshot"],
      [cloudItem("Kimi K2.6", { moonshot: offer("moonshot/kimi-k2.6", { currency: "CNY", input: 4, output: 16 }) })],
    ),
    cloudGroup(
      "zhipu",
      ["zhipu"],
      [
        cloudItem("GLM-5.2", { zhipu: offer("zhipu/glm-5.2", { currency: "CNY", input: 4, output: 16 }) }),
        cloudItem("GLM-4.7-FlashX", { zhipu: offer("zhipu/glm-4.7-flashx", { currency: "CNY", input: 0, output: 0 }) }),
        cloudItem("GLM-4.5-Air", { zhipu: offer("zhipu/glm-4.5-air", { currency: "CNY", input: 0.8, output: 4 }) }),
      ],
    ),
    cloudGroup(
      "minimax",
      ["minimax"],
      [cloudItem("MiniMax M3", { minimax: offer("minimax/MiniMax-M3", { currency: "CNY", input: 2, output: 8 }) })],
    ),
  ];
}

/** 本机模型那一组（models/catalog.mjs 的四款）：一款已装好、一款在下、剩下没下 */
const localGroup = () => ({
  id: "local",
  kind: "local",
  channels: ["local"],
  freeBytes: 41_600_000_000,
  chip: "apple-silicon",
  items: [
    {
      name: "Qwen3-ASR 0.6B",
      variant: "Q8_0",
      maker: "qwen",
      choice: "qwen3-asr-0.6b-q8",
      backend: "metal",
      bytes: 639_000_000,
      license: "Apache-2.0",
      installed: false,
      download: null,
      partial: 0,
      problem: null,
      specs: { zh: 4.32, mix: 4.02, minuteSeconds: 0.9, memoryGB: 2, sizeMB: 639 },
      tags: [{ kind: "default" }],
    },
    {
      name: "SenseVoice Small",
      variant: "Q8_0",
      maker: "funaudiollm",
      choice: "sensevoice-small-q8",
      backend: "metal",
      bytes: 468_000_000,
      license: "FunASR Model License",
      installed: true,
      download: null,
      partial: 0,
      problem: null,
      specs: { zh: 4.38, mix: 3.51, minuteSeconds: 1.5, memoryGB: 1.1, sizeMB: 468 },
      tags: [],
    },
    {
      name: "Qwen3-ASR 0.6B",
      variant: "int8",
      maker: "qwen",
      choice: "qwen3-asr-0.6b-int8",
      backend: "cpu",
      bytes: 215_000_000,
      license: "Apache-2.0",
      installed: false,
      download: { received: 96_000_000, total: 215_000_000 },
      partial: 0,
      problem: null,
      specs: { zh: 4.34, mix: 4, minuteSeconds: 9.8, memoryGB: 4.5, sizeMB: 215 },
      tags: [],
    },
    {
      name: "SenseVoice Small",
      variant: "int8",
      maker: "funaudiollm",
      choice: "sensevoice-small-int8",
      backend: "cpu",
      bytes: 227_000_000,
      license: "FunASR Model License",
      installed: false,
      download: null,
      partial: 0,
      problem: null,
      specs: { zh: 4.38, mix: 3.51, minuteSeconds: 12.4, memoryGB: 4, sizeMB: 227 },
      tags: [],
    },
  ],
});

/** 一路上的一个模型（model-plaza.mjs 的 hop） */
const hop = (role, platform, maker, name) => ({ role, platform, maker, name });

/** 平台上摆着几种模型（密钥表那行"可用 直出 n · …"） */
const coverage = (native, transcribe, polish, lookup = polish) => ({ native, transcribe, polish, lookup });
const platform = (id, name, { keyEnv = null, keyPage = null, key = null, ...counts }) => ({
  id,
  name,
  keyEnv,
  hasKeyPage: Boolean(keyPage),
  key,
  coverage: coverage(counts.native ?? 0, counts.transcribe ?? 0, counts.polish ?? 0),
});

/**
 * getSetup 的 plaza：一个用了些日子的用户——原生识别走 Gemini（key 配好了）；
 * 百炼、DeepSeek 的 key 也存了，Kimi、智谱、MiniMax、OpenAI 还没配；
 * 转写选定本机 SenseVoice、润色选定 DeepSeek；数据隐私方式选定的那款本机模型还没下。
 */
function mockPlaza() {
  return {
    mode: "native",
    chosen: {
      native: "gemini/gemini-3.6-flash",
      transcriber: "sensevoice-small-q8",
      privateTranscriber: "qwen3-asr-0.6b-q8",
      polish: "deepseek/deepseek-flash",
      customUrl: "",
      customParams: "",
    },
    ways: {
      native: {
        problem: null,
        hops: [hop("native", "gemini", "gemini", "Gemini 3.6 Flash")],
        needs: [],
      },
      private: {
        problem: null,
        hops: [hop("transcribe", "local", "qwen", "Qwen3-ASR 0.6B (Q8_0)")],
        needs: [{ kind: "download", model: "qwen3-asr-0.6b-q8" }],
      },
      local: {
        problem: null,
        hops: [
          hop("transcribe", "local", "funaudiollm", "SenseVoice Small (Q8_0)"),
          hop("polish", "deepseek", "deepseek", "DeepSeek V4.1 Flash"),
        ],
        needs: [],
      },
    },
    presets: [
      {
        id: "native-gemini",
        mode: "native",
        settings: { model: "gemini/gemini-3.6-flash" },
        problem: null,
        hops: [hop("native", "gemini", "gemini", "Gemini 3.6 Flash")],
        needs: [],
        active: true,
        monthly: { usd: 1.21, cny: 8.67 },
      },
      {
        id: "local-deepseek",
        mode: "local",
        settings: { transcriber: "sensevoice-small-q8", polish: "deepseek/deepseek-flash" },
        problem: null,
        hops: [
          hop("transcribe", "local", "funaudiollm", "SenseVoice Small (Q8_0)"),
          hop("polish", "deepseek", "deepseek", "DeepSeek V4.1 Flash"),
        ],
        needs: [],
        active: false,
        monthly: { usd: 0.43, cny: 3.08 },
      },
      {
        id: "private-qwen",
        mode: "private",
        settings: { privateTranscriber: "qwen3-asr-0.6b-q8" },
        problem: null,
        hops: [hop("transcribe", "local", "qwen", "Qwen3-ASR 0.6B (Q8_0)")],
        needs: [{ kind: "download", model: "qwen3-asr-0.6b-q8" }],
        active: false,
        monthly: { usd: 0, cny: 0 },
      },
    ],
    typical: { daily: 100, seconds: 26 },
    defaults: {
      native: "gemini/gemini-3.6-flash",
      transcribe: "qwen3-asr-0.6b-q8",
      polish: "deepseek/deepseek-flash",
    },
    // 顺序同 PLATFORM_ORDER，自定义服务最后；key 是 "env" | "stored" | null
    platforms: [
      platform("bailian", "Bailian", {
        keyEnv: "BAILIAN_API_KEY",
        keyPage: "https://bailian.console.aliyun.com/?tab=model#/api-key",
        key: "stored",
        native: 4,
        transcribe: 4,
        polish: 6,
      }),
      platform("deepseek", "DeepSeek", {
        keyEnv: "DEEPSEEK_API_KEY",
        keyPage: "https://platform.deepseek.com/api_keys",
        key: "stored",
        polish: 2,
      }),
      platform("moonshot", "Kimi", {
        keyEnv: "MOONSHOT_API_KEY",
        keyPage: "https://platform.kimi.com/console/api-keys",
        polish: 1,
      }),
      platform("zhipu", "Zhipu", {
        keyEnv: "ZHIPU_API_KEY",
        keyPage: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
        transcribe: 1,
        polish: 3,
      }),
      platform("minimax", "MiniMax", {
        keyEnv: "MINIMAX_API_KEY",
        keyPage: "https://platform.minimax.cn/user-center/basic-information/interface-key",
        transcribe: 1,
        polish: 1,
      }),
      platform("gemini", "Gemini", {
        keyEnv: "GEMINI_API_KEY",
        keyPage: "https://aistudio.google.com/apikey",
        key: "stored",
        native: 1,
      }),
      platform("openai", "OpenAI", {
        keyEnv: "OPENAI_API_KEY",
        keyPage: "https://platform.openai.com/api-keys",
        native: 2,
      }),
      platform("custom", "Custom", { keyEnv: "OHAA_CUSTOM_API_KEY" }),
    ],
    shelves: {
      native: [
        cloudGroup(
          "qwen",
          ["bailian"],
          [
            cloudItem("Qwen3.8 Omni Flash", {
              bailian: offer("bailian/qwen3.8-omni-flash", { currency: "CNY", perHour: 7.2, approx: true }),
            }),
            cloudItem("Qwen3.5 Omni Plus", {
              bailian: offer("bailian/qwen3.5-omni-plus", { currency: "CNY", perHour: 36, approx: true }),
            }),
            cloudItem("Qwen3.5 Omni Flash", {
              bailian: offer("bailian/qwen3.5-omni-flash", { currency: "CNY", perHour: 5, approx: true }),
            }),
            cloudItem("Qwen3 Omni Flash", {
              bailian: offer("bailian/qwen3-omni-flash", { currency: "CNY", perHour: 3.6, approx: true }),
            }),
          ],
        ),
        cloudGroup(
          "gemini",
          ["gemini"],
          [
            cloudItem("Gemini 3.6 Flash", { gemini: offer("gemini/gemini-3.6-flash") }, [
              { kind: "default" },
              { kind: "tested" },
            ]),
          ],
        ),
        cloudGroup(
          "openai",
          ["openai"],
          [
            cloudItem("GPT Audio Mini", { openai: offer("openai/gpt-audio-mini") }),
            cloudItem("GPT Audio 1.5", { openai: offer("openai/gpt-audio-1.5") }, [
              { kind: "issue", issue: "jsonWrapped" },
            ]),
          ],
        ),
      ],
      transcribe: [
        localGroup(),
        cloudGroup(
          "qwen",
          ["bailian"],
          [
            cloudItem("Qwen3 ASR Flash", {
              bailian: offer("bailian/qwen3-asr-flash", { currency: "CNY", perHour: 4.3, approx: true }),
            }),
            cloudItem("Qwen Audio 3.1 ASR Flash", {
              bailian: offer("bailian/qwen-audio-3.1-asr-flash", { currency: "CNY", perHour: 3.4, approx: true }),
            }),
            cloudItem("Qwen Audio 3.0 ASR Flash", {
              bailian: offer("bailian/qwen-audio-3.0-asr-flash", { currency: "CNY", perHour: 3.4, approx: true }),
            }),
            cloudItem("Fun-ASR Flash", {
              bailian: offer("bailian/fun-asr-flash-2026-06-15", { currency: "CNY", perHour: 1.8, approx: true }),
            }),
          ],
        ),
        cloudGroup(
          "zhipu",
          ["zhipu"],
          [
            cloudItem("GLM-ASR-2512", {
              zhipu: offer("zhipu/glm-asr-2512", { currency: "CNY", perHour: 3.6, approx: true }),
            }),
          ],
        ),
      ],
      polish: [...chatGroups({ deepseekFlashTags: [{ kind: "default" }, { kind: "tested" }] }), customGroup()],
      lookup: [...chatGroups({ deepseekFlashTags: [{ kind: "default" }, { kind: "tested" }] }), customGroup()],
    },
  };
}

// ---------- 历史 ----------

/**
 * 历史页的记录（storage/history.mjs list() 交出来的样子）：新在前，跨今天/昨天/三天前。
 * 三种 kind（dictate 语音输入、translate 语音翻译、lookup 划词翻译）都有；
 * 一条失败（error）、一条没听出字（refinedText 空）、带不带 usage 的都有。
 */
function mockHistory(now = new Date()) {
  const at = (back, hour, minute) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, hour, minute).toISOString();
  return [
    {
      id: "h-8",
      kind: "dictate",
      status: "completed",
      createdAt: at(0, 10, 42),
      duration: 18.4,
      refinedText:
        "明天的评审会改到下午三点，麻烦把最新的数据口径发我一份。另外上次说的那个接口文档也记得带上，我想当面对一下分页的参数。",
      sourceText: null,
      outputLanguage: null,
      error: null,
      audioFile: "2026-12-04T10-42-13.m4a",
      rerunOf: null,
      usage: {
        calls: 2,
        inputTokens: 1840,
        outputTokens: 520,
        costUsd: 0.0021,
        latencyMs: 2340,
        models: ["gemini/gemini-3.6-flash", "deepseek/deepseek-flash"],
      },
    },
    {
      id: "h-7",
      kind: "translate",
      status: "completed",
      createdAt: at(0, 9, 15),
      duration: 6.1,
      refinedText: "Please send me the latest build when you get a chance.",
      sourceText: "麻烦有空的时候把最新的构建发我一下",
      outputLanguage: "en",
      error: null,
      audioFile: "2026-12-04T09-15-03.m4a",
      rerunOf: null,
      usage: {
        calls: 1,
        inputTokens: 960,
        outputTokens: 140,
        costUsd: 0.0008,
        latencyMs: 1180,
        models: ["gemini/gemini-3.6-flash"],
      },
    },
    {
      id: "h-6",
      kind: "dictate",
      status: "failed",
      createdAt: at(1, 18, 41),
      duration: 7.3,
      refinedText: "",
      sourceText: null,
      outputLanguage: null,
      error: "模型请求超时",
      audioFile: "2026-12-03T18-41-22.m4a",
      rerunOf: null,
      usage: null,
    },
    {
      id: "h-5",
      kind: "dictate",
      status: "completed",
      createdAt: at(1, 16, 7),
      duration: 3.9,
      refinedText: "",
      sourceText: null,
      outputLanguage: null,
      error: null,
      audioFile: "2026-12-03T16-07-55.m4a",
      rerunOf: null,
      usage: null,
    },
    {
      id: "h-4",
      kind: "lookup",
      status: "completed",
      createdAt: at(1, 11, 26),
      duration: 0,
      refinedText: "一个能监听按键并在系统层面注入文本的辅助进程。",
      sourceText: "a helper process that listens for keystrokes and injects text at the system level",
      outputLanguage: "zh-CN",
      error: null,
      audioFile: null,
      rerunOf: null,
      usage: {
        calls: 1,
        inputTokens: 420,
        outputTokens: 96,
        costUsd: 0.0003,
        latencyMs: 640,
        models: ["deepseek/deepseek-flash"],
      },
    },
    {
      id: "h-3",
      kind: "dictate",
      status: "completed",
      createdAt: at(3, 17, 52),
      duration: 9.6,
      refinedText: "The quick brown fox jumps over the lazy dog.",
      sourceText: null,
      outputLanguage: null,
      error: null,
      audioFile: null,
      rerunOf: null,
      usage: {
        calls: 1,
        inputTokens: 780,
        outputTokens: 60,
        costUsd: null,
        latencyMs: 1520,
        models: ["local/sensevoice-small-q8"],
      },
    },
    {
      id: "h-2",
      kind: "dictate",
      status: "completed",
      createdAt: at(3, 15, 3),
      duration: 31.2,
      refinedText:
        "这周把三个事收尾：一是设置页的分栏改完，等设计那边的最后一个走查；二是悬浮条在减少动态效果下的表现再过一遍；三是把词典的导入导出文档补全，发版前要用。",
      sourceText: null,
      outputLanguage: null,
      error: null,
      audioFile: "2026-12-01T15-03-47.m4a",
      rerunOf: null,
      usage: {
        calls: 3,
        inputTokens: 3120,
        outputTokens: 890,
        costUsd: 0.0038,
        latencyMs: 4110,
        models: ["gemini/gemini-3.6-flash", "deepseek/deepseek-flash"],
      },
    },
    {
      id: "h-1",
      kind: "translate",
      status: "completed",
      createdAt: at(3, 9, 48),
      duration: 4.5,
      refinedText: "The meeting has been moved to Friday afternoon.",
      sourceText: "会议改到周五下午了",
      outputLanguage: "en",
      error: null,
      audioFile: "2026-12-01T09-48-12.m4a",
      rerunOf: null,
      usage: null,
    },
  ];
}

/** 词典（vocabulary:get 的 terms）：中英混合，夹着一两个长的 */
const mockTerms = () => [
  "Ohaa",
  "Antigravity",
  "TypeScript",
  "SenseVoice",
  "Qwen3-ASR",
  "whisper.cpp",
  "DeepSeek",
  "Kimi",
  "通义千问",
  "百炼",
  "大语言模型",
  "检索增强生成",
];

module.exports = { mockHotkeys, mockHotkeyActions, mockInsights, mockUsageReport, mockPlaza, mockHistory, mockTerms };
