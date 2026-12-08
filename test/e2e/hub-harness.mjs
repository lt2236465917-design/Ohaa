import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const { themeCss } = await import(join(ROOT, "src/themes/contract.mjs"));
const { findTheme } = await import(join(ROOT, "src/themes/index.mjs"));

const LOCALE = process.env.OHAA_UI_LOCALE ?? "zh-CN";
const THEME = process.env.OHAA_UI_THEME ?? "cinnabar";
const SCHEME = process.env.OHAA_UI_SCHEME ?? "light";
const PLATFORM = process.env.OHAA_UI_PLATFORM ?? process.platform;

nativeTheme.themeSource = SCHEME;

ipcMain.on("theme:get", (event) => {
  event.returnValue = themeCss(findTheme(THEME));
});

ipcMain.on("locale:get", (event) => {
  event.returnValue = LOCALE;
});

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1080,
    height: 750,
    show: false,
    // 和 main.mjs 的主窗口一致：macOS 侧栏用系统材质，窗口底要透明才不盖住它
    ...(PLATFORM === "darwin"
      ? { backgroundColor: "#00000000", vibrancy: "sidebar", visualEffectState: "followWindow" }
      : {}),
    webPreferences: {
      preload: join(ROOT, "test/e2e/mock-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(join(ROOT, "src/renderer/hub-dist/index.html"));
});
