const { contextBridge, ipcRenderer, webFrame } = require("electron");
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
  setup: {
    home: "/tmp/ohaa-mock",
    helper: "running",
    switchable: true,
    theme: { value: initialTheme.id, choices: THEMES.map(({ id }) => id) },
    language: { value: "zh-CN" },
    outputScript: { value: "simplified", choices: ["simplified", "traditional-hk", "traditional-tw"] },
    livePreview: true,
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
    summary: null,
    plaza: mockPlaza(),
  },
};

// OHAA_UI_BLOCKED_PRESET=1：模拟"当前方案在用、但缺云端 key"的状态，验证方案弹窗不会拿"使用中"盖住补救入口
if (process.env.OHAA_UI_BLOCKED_PRESET === "1") {
  state.setup.plaza.presets[0].needs = [{ kind: "key", platform: "gemini" }];
}

const noop = () => {};

contextBridge.exposeInMainWorld("ohaa", {
  locale,
  platform: process.env.OHAA_UI_PLATFORM ?? process.platform,
  onLocaleChanged: noop,
  onHistoryChanged: noop,
  onSetupChanged: noop,
  onNavigate: noop,
  onHotkeyRecording: noop,
  appInfo: async () => ({
    version: "0.21.0",
    hotkeys: mockHotkeys(),
  }),
  insights: async () => mockInsights(),
  usageReport: async () => mockUsageReport(),
  getSetup: async () => JSON.parse(JSON.stringify(state.setup)),
  listHistory: async () => mockHistory(),
  exportHistory: async () => ({ count: 1 }),
  historyAudio: async () => null,
  rerunOptions: async () => ({ mode: "native", modes: { native: { problem: null, settings: [] } } }),
  rerunHistory: async () => ({ ok: true }),
  copyText: async () => true,
  getVocabulary: async () => ({
    terms: [...state.terms],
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
  removeTerms: async (terms) => {
    const drop = new Set(terms);
    const before = state.terms.length;
    state.terms = state.terms.filter((item) => !drop.has(item));
    return before - state.terms.length;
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
  checkModel: async () => ({ ok: true }),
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
  setLivePreview: async () => ({}),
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
