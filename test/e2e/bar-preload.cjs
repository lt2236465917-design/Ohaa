// 悬浮条的假预加载：给真的 bar.mjs 一份 window.ohaa。
// 和服务端的连接是真的 WebSocket（连 bar-harness 里那条假服务端），主进程来的事件
// 由截图脚本经 __emit 戳进来，假服务端的行为经 __server 指挥。

const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { mockHotkeys } = require("./mock-data.cjs");
const { createTranscriptRecovery } = require("../../src/app/transcript-recovery.mjs");
const recovery = createTranscriptRecovery();
let copied = null;

const themeKey = webFrame.insertCSS(ipcRenderer.sendSync("theme:get"));
const locale = ipcRenderer.sendSync("locale:get");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 页面注册的回调按频道存着，__emit 按频道发 */
const listeners = new Map();
let captured = [];
const on = (channel) => (callback) => {
  const list = listeners.get(channel) ?? [];
  list.push(callback);
  listeners.set(channel, list);
};

contextBridge.exposeInMainWorld("ohaa", {
  locale,
  platform: process.platform,
  themeKey,
  config: async () => ({
    serverUrl: ipcRenderer.sendSync("bar:server-url"),
    hotkeys: mockHotkeys(),
    barControls: true,
    barHint: "on",
  }),
  // 开口时现读的设置（语音翻译译成哪几种、字形）。故意慢一点："starting"那个样子才来得及拍下来
  sessionConfig: async () => {
    await sleep(900);
    return { translateTo: ["en", "ja"], outputScript: "simplified" };
  },
  deliver: async () => ({ notice: null }),
  reportFailure: async (payload) => ({ canRecover: recovery.offer(payload, true) }),
  copyRecovery: async (audioId) => {
    copied = recovery.take(audioId);
    return Boolean(copied);
  },
  cancelDictation: (audioId) => recovery.clear(audioId),
  __copied: () => copied,
  resolveTerm: async (_term, accept) => accept,
  setBarVisible: () => {},
  captureBarInput: (regions) => {
    captured = regions ?? [];
  },
  __captured: () => captured,
  onInput: on("input"),
  onNotice: on("notice"),
  onVocabOffer: on("vocab"),
  onBarControls: on("controls"),
  onBarHint: on("hint"),
  onHotkeysChanged: on("hotkeys"),
  onLocaleChanged: on("locale"),
  // 截图脚本专用：戳主进程事件（按键、提示、词典候选）、指挥假服务端（见 bar-harness.mjs）
  __emit: (channel, payload) => {
    for (const callback of listeners.get(channel) ?? []) callback(payload);
  },
  // bar.mjs 的回调是页面顶上的 await 之后才注册的；戳事件前先等它注册上，免得第一下按键白按
  __hasListener: (channel) => (listeners.get(channel) ?? []).length > 0,
  __server: (command) => ipcRenderer.invoke("shots:server", command),
});
