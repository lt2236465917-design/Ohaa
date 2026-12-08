import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const { themeCss } = await import(join(ROOT, "src/themes/contract.mjs"));
const { findTheme } = await import(join(ROOT, "src/themes/index.mjs"));
const { toHex } = await import(join(ROOT, "src/themes/color.mjs"));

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

// 和 main.mjs 的 frame() 一样：标题栏藏起来、页面画到最顶。macOS 红绿灯放进左上角，
// Windows 留系统的三个按钮叠在右上角（颜色取当前主题的正文色）
const theme = findTheme(THEME);
const windowColors = () => theme.window[nativeTheme.shouldUseDarkColors ? "dark" : "light"];
const frame =
  PLATFORM === "win32"
    ? {
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#00000000", symbolColor: toHex(windowColors().ink), height: 44 },
        icon: join(ROOT, "assets/icon.ico"),
      }
    : { titleBarStyle: "hidden", trafficLightPosition: { x: 19, y: 16 } };

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1080,
    height: 750,
    show: false,
    ...frame,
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
