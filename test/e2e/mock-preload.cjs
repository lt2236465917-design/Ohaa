const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { historyPage, historyFilter } = require("../../src/storage/history-filter.mjs");
const { THEMES } = require("../../src/themes/index.mjs");
const {
  mockHistory,
  mockHotkeyActions,
  mockHotkeys,
  mockInsights,
  mockPlaza,
  mockTerms,
  mockUsageReport,
} = require("./mock-data.cjs");

const initialTheme = ipcRenderer.sendSync("theme:get");
let themeKey = webFrame.insertCSS(initialTheme.css);
const locale = ipcRenderer.sendSync("locale:get");

const state = {
  terms: mockTerms(),
  learningEnabled: true,
  setup: {
    home: "/tmp/ohaa-mock",
    helper: "running",
    switchable: true,
    theme: { value: initialTheme.id, choices: THEMES.map(({ id }) => id) },
    language: { value: locale },
    outputScript: { value: "simplified", choices: ["simplified", "traditional-hk", "traditional-tw"] },
    livePreview: true,
    saveRecordings: true,
    windowContext: false,
    openAtLogin: { supported: true, enabled: true },
    dockIcon: { supported: true, shown: true },
    barHint: "on",
    permissions: { microphone: "granted", listen: true, trusted: true },
    hotkeyActions: mockHotkeyActions(),
    key: { state: "ready" },
    localModel: { state: "ready" },
    translate: { to: ["en"], max: 5, choices: ["en", "ja", "ko"] },
    // lookupSetup.describe()：译成哪种 + 交给哪个模型 + 自定义服务的地址参数和 key 在哪
    lookup: {
      to: "zh-CN",
      choices: ["zh-CN", "en", "ja"],
      model: "deepseek/deepseek-flash",
      customUrl: "",
      customParams: "",
      customKey: null,
    },
    local: {
      source: { value: "original", choices: ["original", "cn"] },
      acceleration: { value: "auto", choices: ["auto", "cpu"] },
      memory: { value: "5m", choices: ["keep", "5m", "unload"] },
    },
    update: { available: false, current: "0.21.0", latest: "0.21.0", progress: { state: "idle" } },
    summary: { ready: true, missing: [], degraded: null },
    version: "1.0.4",
    plaza: mockPlaza(),
  },
};

// OHAA_UI_BLOCKED_PRESET=1：模拟"当前方案在用、但缺云端 key"的状态，验证方案弹窗不会拿"使用中"盖住补救入口
if (process.env.OHAA_UI_BLOCKED_PRESET === "1") {
  state.setup.plaza.presets[0].needs = [{ kind: "key", platform: "gemini" }];
}

const noop = () => {};
const profile = process.env.OHAA_UI_FIXTURE;
const records = profile === "empty" ? [] : mockHistory();
const changed = new Set();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let dashboards = 0;
let pages = 0;
if (profile === "empty") {
  state.terms = [];
  state.setup.plaza.mode = "private";
}
if (profile === "blocked") {
  state.setup.summary = { ready: false, missing: ["API 密钥"], degraded: null };
  state.setup.key = { state: "missing", vendor: { id: "gemini" } };
  state.setup.plaza.ways.native.needs = [{ kind: "key", platform: "gemini" }];
}

if (process.env.OHAA_UI_LONG_HISTORY === "1") {
  for (let i = 0; i < 85; i++) {
    records.push({
      ...records[0],
      id: `fixture-${String(i).padStart(3, "0")}`,
      refinedText: `测试分页 ${i}`,
      createdAt: new Date(Date.now() - 86_400_000 * (i + 8)).toISOString(),
    });
  }
}

function listHistory({ query = "", kinds, outcome = "all", since = "", until = "z", before, limit } = {}) {
  const matches = records.filter((row) => {
    if (kinds && !kinds.includes(row.kind)) return false;
    if (row.createdAt < since || row.createdAt >= until) return false;
    if (before && (row.createdAt > before.createdAt || (row.createdAt === before.createdAt && row.id >= before.id)))
      return false;
    if (outcome === "issues" && row.refinedText && row.status !== "failed") return false;
    if (outcome === "text" && !row.refinedText) return false;
    if (outcome === "rerun" && !row.rerunOf) return false;
    return [row.refinedText, row.sourceText, row.error].some((text) =>
      text?.toLowerCase().includes(query.trim().toLowerCase()),
    );
  });
  return matches.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, limit);
}

contextBridge.exposeInMainWorld("ohaa", {
  locale,
  platform: process.env.OHAA_UI_PLATFORM ?? process.platform,
  onLocaleChanged: noop,
  onHistoryChanged: (fn) => {
    changed.add(fn);
    return () => changed.delete(fn);
  },
  onSetupChanged: noop,
  onNavigate: noop,
  onHotkeyRecording: noop,
  appInfo: async () => ({
    version: "0.21.0",
    hotkeys: mockHotkeys(),
  }),
  dashboard: async () => {
    if (profile === "retry" && dashboards++ === 0) return { ok: false, problem: "统计暂时不可用" };
    const insights = mockInsights();
    if (profile === "empty")
      return { insights: { ...insights, activeDays: 0, dictations: 0, perDay: {} }, usage: null };
    return { insights, usage: mockUsageReport() };
  },
  copyLatestDictation: async () => Boolean(records.length),
  insights: async () => mockInsights(),
  usageReport: async () => mockUsageReport(),
  getSetup: async () => JSON.parse(JSON.stringify(state.setup)),
  listHistory: async (filter) => listHistory(filter),
  historyPage: async (filter) => {
    if (profile === "retry" && pages++ === 0) return { ok: false, problem: "历史暂时不可用" };
    if (profile === "journey" && filter.query === "旧查询") await delay(550);
    return historyPage(listHistory, filter);
  },
  exportHistory: async (filter) => ({ count: listHistory(historyFilter(filter)).length }),
  historyAudio: async () => {
    if (profile === "journey") await delay(300);
    return null;
  },
  rerunOptions: async () => ({ mode: "native", modes: { native: { problem: null, settings: [] } } }),
  rerunHistory: async ({ id }) => {
    const previous = records.find((row) => row.id === id);
    const row = {
      ...previous,
      id: `new-${records.length}`,
      rerunOf: id,
      status: "completed",
      error: null,
      refinedText: "重跑后的文字",
      createdAt: new Date().toISOString(),
    };
    records.unshift(row);
    for (const notify of changed) notify("history");
    return { ok: true, id: row.id };
  },
  copyText: async () => true,
  getVocabulary: async () => ({
    terms: [...state.terms],
    learning: { enabled: state.learningEnabled, learned: state.terms.filter((term) => term === "Antigravity") },
    file: "/tmp/ohaa-mock/vocabulary.json",
    problem: null,
    limits: { maxTerms: 500 },
    // vocabulary:get 的 current 是 { mode, hops }，每一跳带上它收词表的做法（vocabulary.mjs 的 vocabularyHops）
    current: {
      mode: state.setup.plaza.mode,
      hops: state.setup.plaza.ways[state.setup.plaza.mode].hops.map((hop) => ({
        ...hop,
        kind: hop.platform === "local" ? "hotwords" : "prompt",
      })),
    },
    support: {
      native: { kind: "prompt", maxTerms: 500 },
      transcribe: [],
      polish: { kind: "prompt", maxTerms: 500 },
    },
  }),
  enableVocabularyLearning: async (enabled) => {
    state.learningEnabled = enabled;
  },
  addTerm: async (term) => {
    const clean = String(term).trim();
    if (!state.terms.includes(clean)) state.terms.unshift(clean);
    return clean;
  },
  updateTerm: async (previous, next) => {
    const clean = String(next).trim();
    state.terms = state.terms.map((item) => (item === previous ? clean : item));
    return clean;
  },
  removeTerms: async (terms, undoable) => {
    state.deleted = state.terms;
    const drop = new Set(terms);
    const before = state.terms.length;
    state.terms = state.terms.filter((item) => !drop.has(item));
    const removed = before - state.terms.length;
    return undoable ? { removed, token: "mockUndo" } : removed;
  },
  undoRemoveTerms: async () => {
    const count = state.deleted.length - state.terms.length;
    state.terms = state.deleted;
    for (const notify of changed) notify("vocabulary");
    return count;
  },
  previewImport: async () => null,
  importTerms: async (terms) => {
    let added = 0;
    for (const term of terms) {
      if (!state.terms.includes(term)) {
        state.terms.push(term);
        added += 1;
      }
    }
    return added;
  },
  setMode: async (mode) => {
    state.setup.plaza.mode = mode;
    return {};
  },
  // 引擎页其余动作：截图里点不到，但页面上有按钮就照真返回结构补齐，免得误触时报错
  setModel: async () => ({}),
  setTranscriber: async () => ({}),
  setPolish: async () => ({}),
  setLookupModel: async () => ({}),
  checkModel: async () => {
    if (profile === "journey") await delay(350);
    return { ok: true };
  },
  checkTranscriber: async () => ({ ok: true }),
  checkLookup: async () => ({ ok: true }),
  downloadModel: async () => ({}),
  cancelDownload: async () => ({}),
  deleteModel: async () => ({}),
  saveKey: async () => ({}),
  forgetKey: async () => ({}),
  openKeyPage: async () => {},
  saveLookupCustom: async () => ({ ok: true }),
  forgetLookupCustomKey: async () => ({}),
  setTheme: async (theme) => {
    const next = await ipcRenderer.invoke("preview:set-theme", theme);
    const previous = themeKey;
    themeKey = webFrame.insertCSS(next.css);
    webFrame.removeInsertedCSS(previous);
    state.setup.theme.value = next.id;
    return {};
  },
  setLanguage: async () => ({}),
  setOutputScript: async () => ({}),
  setLivePreview: async (value) => {
    state.setup.livePreview = value;
  },
  setSaveRecordings: async (value) => {
    state.setup.saveRecordings = value;
  },
  setWindowContext: async (value) => {
    state.setup.windowContext = value;
  },
  setOpenAtLogin: async () => ({}),
  setDockIcon: async () => ({}),
  setBarHint: async () => ({}),
  setTranslateTo: async () => ({}),
  setLookupTo: async () => ({}),
  setModelSource: async () => ({}),
  setAcceleration: async () => ({}),
  setLocalModelMemory: async () => ({}),
  openPrivacySettings: async () => {},
  recheckPermissions: async () => {},
  openHomepage: async () => {},
  checkForUpdate: async () => {},
  startUpdate: async () => {},
  changeStorage: async () => {},
});
