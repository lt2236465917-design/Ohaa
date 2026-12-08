// 首次引导的截图壳：真窗口（和主窗口一样大）、真 onboarding.mjs。
// 功能演示里嵌着 demo/bar.html、demo/card.html 的 iframe：预加载脚本在 iframe 里也跑，
// 它们才有主题的颜色和界面语言（同 src/app/main.mjs 的 nodeIntegrationInSubFrames）。
// 权限那一步麦克风电平用 Chromium 的假采集设备。
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const { themeCss } = await import(join(ROOT, "src/themes/contract.mjs"));
const { findTheme } = await import(join(ROOT, "src/themes/index.mjs"));

const LOCALE = process.env.OHAA_UI_LOCALE ?? "zh-CN";
const THEME = process.env.OHAA_UI_THEME ?? "cinnabar";
const SCHEME = process.env.OHAA_UI_SCHEME ?? "light";

nativeTheme.themeSource = SCHEME;
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
// 假麦克风（截图脚本注入的音源）不用用户手势就开声
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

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
    // 窗口得真的显示：藏着的窗口不走 requestAnimationFrame，功能演示的动画（scene.mjs）动不了
    show: true,
    webPreferences: {
      preload: join(ROOT, "test/e2e/onboarding-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(join(ROOT, "src/renderer/onboarding/onboarding.html"));
});
