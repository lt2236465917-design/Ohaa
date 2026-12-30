const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { summarizeSetup } = require("../../src/app/setup-state.mjs");
const { historyPage, historyFilter } = require("../../src/storage/history-filter.mjs");
const { mapVoicePlans, voicePlansFor } = require("../../src/models/presets.mjs");
const { downloadSize } = require("../../src/models/catalog.mjs");
const { LOCAL_EDITORS, miniComponents } = require("../../src/models/minicpm.mjs");
const { MLX_RECOGNIZERS } = require("../../src/models/mlx-models.mjs");
const { hopsOf, needsOf } = require("../../src/app/model-plaza.mjs");
const { LOCAL_MODEL_MEMORY, routeOf } = require("../../src/storage/settings.mjs");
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
    dictationDigits: false,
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
      memory: { value: "5m", choices: LOCAL_MODEL_MEMORY },
    },
    update: { available: false, current: "1.0.4", latest: "1.0.4", progress: { state: "idle" } },
    summary: { ready: true, missing: [], degraded: null },
    version: "1.0.4",
    plaza: mockPlaza(),
  },
};

state.setup.plaza.device = {
  available: true,
  mlxAvailable: true,
  models: LOCAL_EDITORS.map((model) => ({
    id: model.id,
    name: model.name,
    installed: false,
    bytes: downloadSize(model),
  })),
};
state.setup.plaza.shelves.transcribe
  .find((g) => g.kind === "local")
  .items.push(
    ...MLX_RECOGNIZERS.map((model) => ({
      choice: model.id,
      name: model.name,
      bytes: downloadSize(model),
      installed: false,
      download: null,
      partial: 0,
    })),
  );

function describePlans(plaza) {
  const keys = Object.fromEntries(plaza.platforms.map((p) => [p.id, p.key]));
  const status = Object.fromEntries(
    plaza.shelves.transcribe.find((g) => g.kind === "local").items.map((item) => [item.choice, item]),
  );
  return mapVoicePlans(voicePlansFor("apple-silicon"), (plan) => {
    const fields = { customUrl: "", customParams: "", thinking: "off", ...plan.settings };
    const route = routeOf(
      Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { value }])),
      plan.mode,
    );
    const active =
      plan.mode === plaza.mode &&
      Object.entries(plan.settings).every(([key, value]) => plaza.chosen[key === "model" ? "native" : key] === value);
    return { ...plan, active, hops: hopsOf(route), needs: needsOf(route, { keys, status }) };
  });
}

const noop = () => {};
const profile = process.env.OHAA_UI_FIXTURE;
const records = profile === "empty" ? [] : mockHistory();
const changed = new Set();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let dashboards = 0;
let pages = 0;
// 预览只变更内存里的文件状态。首页、引擎、推荐方案共用同一份模型状态。
function localFile(id) {
  return state.setup.plaza.shelves.transcribe
    .find(({ kind }) => kind === "local")
    .items.find((item) => item.choice === id);
}

function syncMode() {
  const { setup } = state;
  const { plaza } = setup;
  const way = plaza.ways[plaza.mode];
  const missing = way.needs.find((need) => need.kind === "download");
  const key = way.needs.find((need) => need.kind === "key");
  setup.key = key ? { state: "missing", vendor: { id: key.platform } } : { state: "ready" };
  setup.localModel = missing
    ? { state: "missing", model: missing.model, ...localFile(missing.model)?.download }
    : { state: "ready" };
  setup.summary = summarizeSetup(setup);
  setup.translate.problem = plaza.mode === "private" ? { key: "preferences.privateTranslate" } : null;
}

function finishDownload(id) {
  const file = localFile(id);
  if (!file) return;
  Object.assign(file, { installed: true, download: null, partial: 0, problem: null });
  const { ways } = state.setup.plaza;
  for (const route of Object.values(ways)) {
    route.needs = route.needs.filter((need) => need.kind !== "download" || need.model !== id);
  }
  syncMode();
}

if (process.env.OHAA_UI_BLOCKED_PRESET === "1") {
  // The active cloud plan has no key. A preview must not switch the live route.
  const { plaza } = state.setup;
  plaza.platforms.find((p) => p.id === "bailian").key = null;
  const cloud = describePlans(plaza).find((plan) => plan.id === "cloud");
  plaza.chosen.native = cloud.settings.model;
  plaza.ways.native = { ...cloud, active: true };
  syncMode();
}
if (profile === "empty") {
  state.terms = [];
  state.setup.plaza.mode = "private";
  finishDownload(state.setup.plaza.chosen.privateTranscriber);
}
if (profile === "blocked") {
  const { plaza } = state.setup;
  plaza.platforms.find((entry) => entry.id === "gemini").key = null;
  plaza.ways.native.needs = [{ kind: "key", platform: "gemini" }];
  syncMode();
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
    version: state.setup.version,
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
  getSetup: async () => {
    state.setup.plaza.plans = describePlans(state.setup.plaza);
    return JSON.parse(JSON.stringify(state.setup));
  },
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
  setMode: async (mode, changes = {}) => {
    const { plaza } = state.setup;
    plaza.mode = mode;
    for (const [key, value] of Object.entries(changes)) plaza.chosen[key === "model" ? "native" : key] = value;
    const selected = describePlans(plaza).find((p) => p.active);
    if (selected) plaza.ways[mode] = { ...selected, problem: null };
    syncMode();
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
  checkLookup: async () => {
    if (profile === "journey") await delay(350);
    return { ok: true };
  },
  prepareMiniCPM: async (id, combo) => {
    const { plaza } = state.setup;
    const files = miniComponents(id).map((part) => plaza.device.models.find((m) => m.id === part));
    if (!files.every(Boolean)) return { ok: false };
    if (combo) {
      const editor = describePlans(plaza)
        .find((p) => p.id === "offline")
        .editors.find((item) => item.device === id);
      if (!editor) return { ok: false };
      finishDownload(editor.settings.transcriber);
    }
    for (const file of files) file.installed = true;
    return { ok: true };
  },
  cancelMiniCPM: noop,
  removeMiniCPM: async (id) => {
    state.setup.plaza.device.models.find((m) => m.id === id).installed = false;
    return { ok: true };
  },
  downloadModel: async (id) => {
    finishDownload(id);
    return { ok: true };
  },
  cancelDownload: async (id) => {
    const file = localFile(id);
    if (file?.download) {
      file.partial = file.download.received;
      file.download = null;
      syncMode();
    }
    return { ok: true };
  },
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
  setDictationDigits: async (value) => {
    state.setup.dictationDigits = value;
  },
  setOutputScript: async (value) => {
    state.setup.outputScript.value = value;
  },
  setLivePreview: async (value) => {
    state.setup.livePreview = value;
  },
  setSaveRecordings: async (value) => {
    state.setup.saveRecordings = value;
  },
  setWindowContext: async (value) => {
    state.setup.windowContext = value;
  },
  setOpenAtLogin: async (value) => {
    state.setup.openAtLogin.enabled = value;
  },
  setDockIcon: async (value) => {
    state.setup.dockIcon.shown = value;
  },
  setBarHint: async (value) => {
    state.setup.barHint = value;
  },
  setTranslateTo: async (value) => {
    state.setup.translate.to = value;
  },
  setLookupTo: async (value) => {
    state.setup.lookup.to = value;
  },
  setModelSource: async (value) => {
    state.setup.local.source.value = value;
  },
  setAcceleration: async (value) => {
    state.setup.local.acceleration.value = value;
  },
  setLocalModelMemory: async (value) => {
    state.setup.local.memory.value = value;
    return {};
  },
  openPrivacySettings: async () => {},
  recheckPermissions: async () => {},
  openHomepage: async () => {},
  checkForUpdate: async () => {},
  startUpdate: async () => {},
  changeStorage: async () => {},
});
