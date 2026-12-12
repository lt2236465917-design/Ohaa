// 悬浮条的截图壳：真窗口、真 bar.mjs、真 WebSocket，服务端是假的（就在这个进程里，
// 协议照 voice-socket.mjs 那一套 {K, V} 帧）。麦克风用 Chromium 的假采集设备。
// 截图脚本经窗口里的 window.ohaa.__server 指挥假服务端：
//   { type: "finish", mode: "complete" | "hold" | "error" }   end_audio 到了回成品、先按着不回、回错
//   { type: "release" }                                      hold 着的那一次现在回成品
//   { type: "partial", text }                                给正在录的这次发一条暂定文字
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";
import { WebSocketServer } from "ws";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const { themeCss } = await import(join(ROOT, "src/themes/contract.mjs"));
const { findTheme } = await import(join(ROOT, "src/themes/index.mjs"));

const LOCALE = process.env.OHAA_UI_LOCALE ?? "zh-CN";
const THEME = process.env.OHAA_UI_THEME ?? "cinnabar";
const SCHEME = process.env.OHAA_UI_SCHEME ?? "light";

nativeTheme.themeSource = SCHEME;
// 窗口 380×310 的按 2x 像素比截，图才是清楚的
app.commandLine.appendSwitch("force-device-scale-factor", "2");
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

// ---------- 假的服务端 ----------

/** end_audio 到了怎么办；hold 时存着等到 release 再回 */
let finishMode = "complete";
let pendingFinish = null;
/** 正连着的那条会话和它的 audio_id（暂定文字只对得上号的才算数） */
let session = null;
let audioId = null;

const REFINED_TEXT = "刚才那句整理好的成品文字，由假服务端给出。";

function send(frame) {
  session?.send(JSON.stringify(frame));
}

function complete(id) {
  send({ K: "audio_processing_completed", V: { audio_id: id, refined_text: REFINED_TEXT, source_text: null } });
}

const listening = new Promise((done) => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  server.on("listening", () => {
    ipcMain.on("bar:server-url", (event) => {
      event.returnValue = `ws://127.0.0.1:${server.address().port}`;
    });
    done();
  });
  server.on("connection", (socket) => {
    session = socket;
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      const frame = JSON.parse(data);
      if (frame.type === "start_audio") {
        audioId = frame.audio_id;
        send({ K: "audio_session_started", V: { audio_id: audioId } });
      } else if (frame.type === "end_audio") {
        if (finishMode === "hold") pendingFinish = () => complete(frame.audio_id);
        else if (finishMode === "recover" && frame.recover_transcript === true) {
          send({ K: "audio_transcript_ready", V: { audio_id: frame.audio_id, text: "仅测试原文" } });
          send({ K: "audio_processing_error", V: { audio_id: frame.audio_id, problem: { key: "bar.polishFailed" } } });
        } else if (finishMode === "error") {
          send({
            K: "audio_processing_error",
            V: { audio_id: frame.audio_id, problem: { key: "bar.noMicPermission" } },
          });
        } else complete(frame.audio_id);
      }
    });
  });
});

ipcMain.handle("shots:server", (_event, command) => {
  if (command?.type === "finish") {
    finishMode = command.mode;
    return true;
  }
  if (command?.type === "release") {
    pendingFinish?.();
    pendingFinish = null;
    return true;
  }
  if (command?.type === "partial") {
    if (!audioId) return false;
    send({ K: "audio_transcript_partial", V: { audio_id: audioId, text: command.text } });
    return true;
  }
  return false;
});

// ---------- 窗口 ----------

app.whenReady().then(async () => {
  await listening;
  const win = new BrowserWindow({
    width: 380,
    height: 310,
    // 窗口得真的显示：藏着的窗口不走 requestAnimationFrame，声波、提示这些动画都不动
    show: true,
    frame: false,
    resizable: false,
    // 真窗口是透明的；截图给个中灰底，深色的条才看得清
    backgroundColor: "#707684",
    webPreferences: {
      preload: join(ROOT, "test/e2e/bar-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(join(ROOT, "src/renderer/bar/bar.html"));
});
