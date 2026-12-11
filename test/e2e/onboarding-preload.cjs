// 首次引导的假预加载：给真的 onboarding.mjs 一份 window.ohaa。
// setup 按"第一次打开"的样子：热键是默认组合、密钥还没配、权限给了一半
// （麦克风、输入监控开了，辅助功能没开，两种状态在权限那一步都看得见）。
// 主进程来的回调由截图脚本经 __emit 戳进来。

const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { findTheme, THEMES } = require("../../src/themes/index.mjs");
const { mockHotkeyActions } = require("./mock-data.cjs");

const themeKey = webFrame.insertCSS(ipcRenderer.sendSync("theme:get"));
const locale = ipcRenderer.sendSync("locale:get");
const platform = process.env.OHAA_UI_PLATFORM ?? process.platform;
/** "done"：权限全开，截图用来拍"全都完成"的引擎页 */
const done = process.env.OHAA_UI_SETUP === "done";

const setup = {
  home: "/tmp/ohaa-mock",
  userHome: "/tmp",
  helper: "running",
  switchable: true,
  theme: { value: findTheme(process.env.OHAA_UI_THEME ?? "cinnabar").id, choices: THEMES.map(({ id }) => id) },
  language: { value: "zh-CN" },
  // 部分已开：麦克风、输入监控给了，辅助功能没给（done：全开）
  permissions: { microphone: "granted", listen: true, trusted: done },
  hotkeyActions: mockHotkeyActions(),
  // 还没配引擎：最后一步列出来"待配置"，把人送去引擎页
  key: { state: "missing" },
  localModel: { state: "missing" },
  barHint: "on",
  livePreview: true,
  outputScript: { value: "simplified" },
  translate: { to: ["en"] },
  lookup: { to: "zh-CN" },
};

/** 页面注册的回调按频道存着，__emit 按频道发 */
const listeners = new Map();
const on = (channel) => (callback) => {
  const list = listeners.get(channel) ?? [];
  list.push(callback);
  listeners.set(channel, list);
};

const noop = () => {};

contextBridge.exposeInMainWorld("ohaa", {
  locale,
  platform,
  themeKey,
  getSetup: async () => JSON.parse(JSON.stringify(setup)),
  onSetupChanged: on("setup"),
  captureHotkey: noop,
  onOnboardingHotkey: on("hotkey"),
  onHotkeyRecording: on("recording"),
  recordHotkey: async () => ({}),
  stopRecordingHotkey: noop,
  openPrivacySettings: async () => {},
  recheckPermissions: async () => {},
  finishOnboarding: async () => ({}),
  __emit: (channel, payload) => {
    for (const callback of listeners.get(channel) ?? []) callback(payload);
  },
});
