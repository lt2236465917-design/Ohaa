const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { mockHotkeyActions, mockHotkeys, mockInsights, mockUsageReport } = require("./mock-data.cjs");

const themeKey = webFrame.insertCSS(ipcRenderer.sendSync("theme:get"));
const locale = ipcRenderer.sendSync("locale:get");

const state = {
  terms: ["Ohaa", "Antigravity", "TypeScript"],
  setup: {
    home: "/tmp/ohaa-mock",
    helper: "running",
    switchable: true,
    theme: { value: "cinnabar", choices: ["cinnabar", "indigo", "ink"] },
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
    lookup: { to: "zh-CN", choices: ["zh-CN", "en", "ja"] },
    local: {
      source: { value: "original", choices: ["original", "cn"] },
      acceleration: { value: "auto", choices: ["auto", "cpu"] },
      memory: { value: "5m", choices: ["keep", "5m", "unload"] },
    },
    update: { available: false, version: "0.21.0", progress: { state: "idle" } },
    summary: null,
    plaza: {
      mode: "native",
      ways: {
        native: { problem: null, needs: [], hops: [{ role: "native", platform: "gemini", kind: "cloud" }] },
        local: { problem: null, needs: [], hops: [{ role: "transcribe", platform: "local", kind: "local" }] },
        private: { problem: null, needs: [], hops: [{ role: "transcribe", platform: "local", kind: "local" }] },
      },
      platforms: [{ id: "gemini", name: "Gemini", key: { state: "ok" } }],
      chosen: { native: null, transcribe: null, polish: null, customUrl: "", customParams: {} },
      shelves: { native: [], transcribe: [], polish: [], lookup: [] },
      presets: [],
      lookup: { platforms: [] },
    },
  },
};

const noop = () => {};

contextBridge.exposeInMainWorld("ohaa", {
  locale,
  platform: process.env.OHAA_UI_PLATFORM ?? process.platform,
  themeKey,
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
  listHistory: async () => [
    {
      id: "h-1",
      kind: "dictate",
      createdAt: "2026-11-27T09:30:00.000Z",
      duration: 4.2,
      text: "这是一条用于 UI 自动化检查的听写记录。",
      rawText: "这是一条用于 UI 自动化检查的听写记录",
      usage: null,
    },
  ],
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
    current: state.setup.plaza.ways[state.setup.plaza.mode],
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
  setTheme: async (theme) => {
    state.setup.theme.value = theme;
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
