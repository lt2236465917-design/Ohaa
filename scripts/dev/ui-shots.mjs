#!/usr/bin/env node
// UI 截图：起真的 Electron 窗口、加载真的页面，把各个样子拍成 PNG，给改样式前后对照用。
//
// 用法：node scripts/dev/ui-shots.mjs <hub|bar|onboarding|all> [--out <目录>]
//   npm run shots -- all --out /tmp/ohaa-ui-shots/before
// 主题 / 深浅色 / 界面语言沿用 e2e 的环境变量（默认 cinnabar / light / zh-CN）：
//   OHAA_UI_THEME=ink OHAA_UI_SCHEME=dark OHAA_UI_LOCALE=en node scripts/dev/ui-shots.mjs all --out /tmp/shots
//
// 三个壳都在 test/e2e：hub-harness.mjs（主窗口）、bar-harness.mjs（悬浮条，自带假服务端和假麦克风）、
// onboarding-harness.mjs（首次引导）。页面里的 pageerror、console.error 都收着，跑完一并报出来。

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { _electron as electron } from "playwright-core";

const execFileAsync = promisify(execFile);

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const require = createRequire(import.meta.url);
const electronPath = require("electron");
const hubEntry = join(ROOT, "src/renderer/hub-dist/index.html");

// ---------- 参数 ----------

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outDir = resolve(outIndex >= 0 ? (args[outIndex + 1] ?? "") : join(tmpdir(), "ohaa-ui-shots"));
const target = args.find((arg) => !arg.startsWith("-")) ?? "all";
const TARGETS = ["hub", "bar", "onboarding", "pages"];
const wanted = target === "all" ? TARGETS : [target];
if (!TARGETS.includes(target) && target !== "all") {
  console.error(
    `不认识的目标：${target}。用法：node scripts/dev/ui-shots.mjs <hub|bar|onboarding|pages|all> --out <目录>`,
  );
  process.exit(2);
}
if ((wanted.includes("hub") || wanted.includes("pages")) && !existsSync(hubEntry)) {
  console.error("缺少 src/renderer/hub-dist/index.html，请先运行 npm run build:hub");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

// ---------- 公共 ----------

/** 页面里的异常和 console.error，按壳存着，跑完报出来 */
const errors = [];
const consoleErrors = [];

function watch(page, tag) {
  page.on("pageerror", (error) => errors.push(`[${tag}] ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`[${tag}] ${message.text()}`);
  });
}

// 带着 ELECTRON_RUN_AS_NODE 的壳会把 Electron 跑成普通 Node（import "electron" 拿到的只是路径），剥掉再起
const { ELECTRON_RUN_AS_NODE: _drop, ...baseEnv } = process.env;
const launch = (harness, env = {}, options = {}) =>
  electron.launch({
    executablePath: electronPath,
    args: [join(ROOT, "test/e2e", harness)],
    env: { ...baseEnv, ...env },
    ...options,
  });

/** 每个样子拍之前等这么久：入场动画（浮上来、渐显）都放完 */
const SETTLE_MS = 450;

async function shot(page, name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path });
  console.log(`✓ ${name}.png`);
}

// macOS 侧栏的系统材质（vibrancy）是系统画的，page.screenshot 只拍网页内容，那块会是空的。
// 要拍到真实材质，得把窗口显示出来，用系统截图对着窗口的区域拍。
const NATIVE =
  process.env.OHAA_UI_NATIVE_SHOTS !== "0" &&
  process.platform === "darwin" &&
  (process.env.OHAA_UI_PLATFORM ?? "darwin") === "darwin";
async function nativeShot(app, name) {
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.show();
    win.focus();
    return win.getBounds();
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  const path = join(outDir, `${name}.png`);
  try {
    await execFileAsync("screencapture", [
      "-x",
      "-o",
      "-R",
      `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`,
      path,
    ]);
    console.log(`✓ ${name}.png（系统截图）`);
  } catch (error) {
    // 多半是"屏幕录制"权限没给跑脚本的终端/app，拍不了系统材质；不绕过，留人工拍
    console.warn(`! ${name}.png 没拍成：${error.stderr || error.message}`);
  }
}

/**
 * 假的麦克风：页面一开就换上去（init script，跑在 bar.mjs / onboarding.mjs 前面）。
 * 假采集设备的音量一会儿动一会儿不动，拍声波不稳；换成一个正弦波加慢包络的音源，
 * 电平有节奏地起起伏伏，每 50 ms 报一次的音量才真的"在说话"。
 */
function fakeMicrophone(page) {
  return page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (!constraints?.audio) throw new DOMException("截图壳只给音频", "NotFoundError");
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = 180;
      const gain = context.createGain();
      gain.gain.value = 0.55;
      // 慢包络让音量起伏：波形有波峰波谷
      const lfo = context.createOscillator();
      lfo.frequency.value = 2.4;
      const lfoGain = context.createGain();
      lfoGain.gain.value = 0.4;
      lfo.connect(lfoGain).connect(gain.gain);
      const destination = context.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination);
      oscillator.start();
      lfo.start();
      return destination.stream;
    };
  });
}

// ---------- 主窗口 ----------

async function shotsHub() {
  const app = await launch("hub-harness.mjs");
  try {
    const page = await app.firstWindow();
    watch(page, "hub");
    await page.waitForSelector("h1");
    // 等数据卡都出来：热力图的格子、花费图的柱子
    await page.waitForSelector(".heatmap .cell");
    await page.waitForSelector(".spend-bar");
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "home");
    if (NATIVE) await nativeShot(app, "home-native");

    // 长图：窗口拉高，让首页几块（大数字、热力图、花费）完整进画面
    await page.setViewportSize({ width: 1080, height: 1500 });
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "home-full");
    await page.setViewportSize({ width: 1080, height: 750 });
    await page.waitForTimeout(SETTLE_MS);

    // 设置：从 ?pane=general 重新进一次（页面自己认这个参数），五个分页各一张
    await page.goto(`${page.url().split("?")[0]}?pane=general`);
    await page.getByRole("dialog").waitFor();
    const panes = ["general", "hotkeys", "translation", "permissions", "advanced"];
    for (const [index, pane] of panes.entries()) {
      if (index > 0) await page.getByRole("tab").nth(index).click();
      await page.waitForTimeout(SETTLE_MS);
      await shot(page, `settings-${pane}`);
    }
  } finally {
    await app.close();
  }

  // 深色模式另起一份。网页截图 emulateMedia 强压深色就行；但系统截图要拍侧栏材质，
  // 材质跟系统外观走，所以把 nativeTheme 也切深，让 matchMedia 和 vibrancy 一起变深：
  // launch 给 colorScheme:"no-override" 关掉 Playwright 的默认 light，再 emulateMedia null 还原成跟随系统
  const dark = await launch("hub-harness.mjs", {}, { colorScheme: "no-override" });
  try {
    const page = await dark.firstWindow();
    watch(page, "hub-dark");
    await page.emulateMedia({ colorScheme: null });
    await dark.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = "dark";
    });
    await page.waitForSelector("h1");
    await page.waitForSelector(".heatmap .cell");
    await page.waitForSelector(".spend-bar");
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "home-dark");
    if (NATIVE) await nativeShot(dark, "home-native-dark");
  } finally {
    await dark.close();
  }
}

// ---------- 悬浮条 ----------

const barView = (view) => `body[data-view="${view}"]`;

async function shotsBar() {
  const app = await launch("bar-harness.mjs");
  try {
    const page = await app.firstWindow();
    watch(page, "bar");
    await fakeMicrophone(page);
    const emit = (channel, payload) => page.evaluate(([c, p]) => window.ohaa.__emit(c, p), [channel, payload]);
    const server = (command) => page.evaluate((command) => window.ohaa.__server(command), command);
    const keyDown = (action) => emit("input", { event: "binding", action, down: true, chord: 0 });
    const keyUp = (action) => emit("input", { event: "binding", action, down: false, chord: 0 });
    /** 干净状态重来：页面重载，假服务端回到默认（来了就回成品） */
    const reset = async () => {
      await page.reload();
      await page.waitForSelector(".shell");
      // 等 bar.mjs 把输入回调注册上再戳事件，早了第一下按键白按
      await page.waitForFunction(() => window.ohaa.__hasListener("input"));
      await server({ type: "finish", mode: "complete" });
    };
    /** 按一下语音输入开始录，等到"正在听" */
    const record = async (action = "dictate") => {
      await keyDown(action);
      // 进了"正在开麦"就松开：按住超过长按上限（600ms）算长按、这次作废；录音是松开也照常开始的
      await page.waitForSelector(barView("starting"));
      await keyUp(action);
      await page.waitForSelector(barView("recording"), { timeout: 15_000 });
    };
    /** 等声波的波起来一些再拍：最高的那根过半 */
    const waveUp = async () => {
      try {
        await page.waitForFunction(
          () =>
            Math.max(
              0,
              ...[...document.querySelectorAll(".wave i")].map((bar) =>
                Number.parseFloat(bar.style.getPropertyValue("--h") || "0"),
              ),
            ) > 0.45,
          null,
          { timeout: 15_000 },
        );
      } catch (error) {
        const diag = await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() =>
                resolve({
                  view: document.body.dataset.view,
                  bars: document.querySelectorAll(".wave i").length,
                  heights: [...document.querySelectorAll(".wave i")].map((b) => b.style.getPropertyValue("--h")),
                  raf: "ok",
                }),
              );
              setTimeout(() => resolve({ raf: "dead", view: document.body.dataset.view }), 2_000);
            }),
        );
        console.error("waveUp 诊断:", JSON.stringify(diag));
        throw error;
      }
    };

    // starting：按下去、麦克风还没就绪（sessionConfig 放慢了，这个状态留得够久）
    await reset();
    await keyDown("dictate");
    await page.waitForSelector(barView("starting"));
    // 一露出来就松开：按着不放到截图完（450ms 之后）快碰上长按上限，松开太晚这次录音会被作废
    await keyUp("dictate");
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-starting");

    // recording：默认开着操作提示（"再按一下 ⌥ 完成"）；这一关一开各拍一张
    await page.waitForSelector(barView("recording"), { timeout: 15_000 });
    await waveUp();
    await shot(page, "bar-recording");
    await emit("hint", "off");
    await page.waitForTimeout(250);
    await shot(page, "bar-recording-nohint");
    await emit("hint", "on");
    await page.waitForTimeout(250);
    await shot(page, "bar-recording-hint");

    // 暂定文字：一行、折成两行各一张
    await server({ type: "partial", text: "暂定文字：这句话还没说完" });
    await page.waitForTimeout(250);
    await shot(page, "bar-recording-preview-1line");
    await server({
      type: "partial",
      text: "暂定文字越长，在条上占的行越多，这一段长到要折成两行才放得下，第二行也多写几个字",
    });
    await page.waitForTimeout(250);
    await shot(page, "bar-recording-preview-2line");

    // 关闭按键教学后，结束录音仍有独立的处理状态；录音和整理各有对应的按钮。
    await emit("hint", "off");
    assert.ok(await page.locator("#confirm").isVisible());
    await server({ type: "finish", mode: "hold" });
    await keyDown("dictate");
    await page.waitForSelector(barView("finishing"), { timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    assert.ok(await page.locator("#processing").isVisible());
    assert.ok((await page.locator("#processing").textContent()).trim());
    assert.ok(await page.locator("#cancel").isVisible());
    assert.ok(await page.locator("#confirm").isVisible());
    assert.equal(await page.locator("#confirm").getAttribute("aria-disabled"), "true");
    const captured = await page.evaluate(() => window.ohaa.__captured().map((region) => region.id));
    assert.deepEqual(captured, ["cancel", "disabled-confirm"]);
    await emit("input", { event: "click", id: "disabled-confirm" });
    assert.equal(await page.locator("body").getAttribute("data-view"), "finishing");
    await shot(page, "bar-finishing");
    await server({ type: "release" });
    await page.waitForSelector(barView("done"), { timeout: 15_000 });
    await page.waitForTimeout(500);
    await shot(page, "bar-done");
    await keyUp("dictate");

    // notice：空闲时来一句提醒（等 done 收起来再发，免得叠在一起）
    await page.waitForTimeout(1_200);
    await emit("notice", { key: "delivery.pasteFailed" });
    await page.waitForSelector(barView("notice"));
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-notice");

    // translate：语音翻译，提示行左边一个语言胶囊
    await reset();
    await record("translate");
    await page.waitForSelector(".feature-chip .chip");
    await waveUp();
    await shot(page, "bar-translate");
    await server({ type: "finish", mode: "hold" });
    await emit("input", { event: "click", id: "confirm" });
    await page.waitForSelector(barView("finishing"));
    assert.ok(await page.locator("#confirm").isVisible());
    assert.equal(await page.locator("#confirm").getAttribute("aria-disabled"), "true");
    await emit("input", { event: "click", id: "cancel" });
    await page.waitForFunction(() => document.body.dataset.shown === "false");

    // error：服务端回错（这里借"缺麦克风权限"当出错的那句话）
    await reset();
    await record();
    await server({ type: "finish", mode: "error" });
    await keyDown("dictate");
    await page.waitForSelector(barView("error"), { timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-error");
    await keyUp("dictate");

    // 整理失败仍可手动取回原文。测试剪贴板只存在隔离的 preload 中。
    await reset();
    await record();
    await server({ type: "finish", mode: "recover" });
    await keyDown("dictate");
    await keyUp("dictate");
    await page.waitForSelector(barView("learn"), { timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    assert.equal(await page.evaluate(() => window.ohaa.__copied()), null);
    assert.ok(await page.locator("#confirm").isVisible());
    await shot(page, "bar-recovery");
    await emit("input", { event: "click", id: "confirm" });
    await page.waitForSelector(barView("notice"));
    assert.equal(await page.evaluate(() => window.ohaa.__copied()), "仅测试原文");

    // learn：问要不要把刚改的词收进词典
    await reset();
    await emit("vocab", "Ohaa");
    await page.waitForSelector(barView("learn"));
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-learn");

    // done 的序列帧：进 done 后的 0/80/160/320/600ms，看收窄的过渡
    await reset();
    await record();
    await server({ type: "finish", mode: "hold" });
    await keyDown("dictate");
    await page.waitForSelector(barView("finishing"), { timeout: 15_000 });
    await server({ type: "release" });
    await page.waitForSelector(barView("done"), { timeout: 15_000 });
    await shot(page, "bar-done-seq-0");
    let at = 0;
    for (const ms of [80, 160, 320, 600]) {
      await page.waitForTimeout(ms - at);
      at = ms;
      await shot(page, `bar-done-seq-${ms}`);
    }
    await keyUp("dictate");

    // error 的序列帧：进 error 后的 0/60/120/180/240ms，看抖一下的动画
    await reset();
    await record();
    await server({ type: "finish", mode: "error" });
    await keyDown("dictate");
    await page.waitForSelector(barView("error"), { timeout: 15_000 });
    await shot(page, "bar-error-seq-0");
    at = 0;
    for (const ms of [60, 120, 180, 240]) {
      await page.waitForTimeout(ms - at);
      at = ms;
      await shot(page, `bar-error-seq-${ms}`);
    }
    await keyUp("dictate");

    // 减弱动态效果：收窄不做过渡、出错不抖，直接到最终样子
    await page.emulateMedia({ reducedMotion: "reduce" });
    await reset();
    await record();
    await server({ type: "finish", mode: "hold" });
    await keyDown("dictate");
    await page.waitForSelector(barView("finishing"), { timeout: 15_000 });
    await server({ type: "release" });
    await page.waitForSelector(barView("done"), { timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-reduced-done");
    await keyUp("dictate");
    await reset();
    await record();
    await server({ type: "finish", mode: "error" });
    await keyDown("dictate");
    await page.waitForSelector(barView("error"), { timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "bar-reduced-error");
    await keyUp("dictate");
    await page.emulateMedia({ reducedMotion: "no-preference" });
  } finally {
    await app.close();
  }

  // 英文的出错提示会折成两行：盒子的右边不能空出一大块
  const en = await launch("bar-harness.mjs", { OHAA_UI_LOCALE: "en" });
  try {
    const enPage = await en.firstWindow();
    watch(enPage, "bar-en");
    await fakeMicrophone(enPage);
    const enEmit = (channel, payload) => enPage.evaluate(([c, p]) => window.ohaa.__emit(c, p), [channel, payload]);
    await enPage.waitForFunction(() => window.ohaa.__hasListener("input"));
    await enPage.evaluate(() => window.ohaa.__server({ type: "finish", mode: "error" }));
    await enEmit("input", { event: "binding", action: "dictate", down: true, chord: 0 });
    await enPage.waitForSelector(barView("starting"));
    await enEmit("input", { event: "binding", action: "dictate", down: false, chord: 0 });
    await enPage.waitForSelector(barView("recording"), { timeout: 15_000 });
    await enEmit("input", { event: "binding", action: "dictate", down: true, chord: 0 });
    await enPage.waitForSelector(barView("error"), { timeout: 15_000 });
    await enPage.waitForTimeout(SETTLE_MS);
    await shot(enPage, "bar-error-en");
    await enEmit("input", { event: "binding", action: "dictate", down: false, chord: 0 });
  } finally {
    await en.close();
  }
}

// ---------- 首次引导 ----------

async function shotsOnboarding() {
  const app = await launch("onboarding-harness.mjs");
  try {
    const page = await app.firstWindow();
    watch(page, "onboarding");
    await fakeMicrophone(page);
    const base = page.url().split("?")[0];
    const step = async (name) => {
      await page.goto(`${base}?step=${name}`);
      await page.locator(`.step[data-step="${name}"]`).waitFor();
    };

    // 欢迎：演示放到悬浮条出来、暂定文字至少有字了再拍（iframe 里是 demo/bar.html，同源能读）
    await step("welcome");
    await page.waitForFunction(
      () => {
        const bar = document.querySelector(".demo-bar")?.contentDocument;
        const preview = bar?.getElementById("preview");
        return preview && preview.textContent.length > 0;
      },
      null,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "onboarding-welcome");

    // 权限（麦克风给了、辅助功能没给，两种状态都在）、快捷键、引擎（还差快捷键、一项权限）
    const platform = process.env.OHAA_UI_PLATFORM ?? process.platform;
    for (const name of platform === "win32" ? ["keys", "engine"] : ["permissions", "keys", "engine"]) {
      await step(name);
      await page.waitForTimeout(SETTLE_MS);
      await shot(page, `onboarding-${name}`);
    }
  } finally {
    await app.close();
  }

  // 全都完成：权限全开的 setup 重起一次，快捷键那一步把小帮手转的按键发一遍，三个功能都算按到了
  const doneApp = await launch("onboarding-harness.mjs", { OHAA_UI_SETUP: "done" });
  try {
    const page = await doneApp.firstWindow();
    watch(page, "onboarding");
    await page.goto(`${page.url().split("?")[0]}?step=keys`);
    await page.locator('.step[data-step="keys"]').waitFor();
    for (const action of ["dictate", "translate", "lookup"]) {
      await page.evaluate((name) => {
        window.ohaa.__emit("hotkey", { event: "binding", action: name, down: true });
        window.ohaa.__emit("hotkey", { event: "binding", action: name, down: false });
      }, action);
    }
    await page.locator("#next").click();
    await page.locator('.step[data-step="engine"]').waitFor();
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "onboarding-engine-done");
  } finally {
    await doneApp.close();
  }

  // Windows：欢迎页（分段条两段、场景里是 Windows 窗口按钮）
  const winApp = await launch("onboarding-harness.mjs", { OHAA_UI_PLATFORM: "win32" });
  try {
    const page = await winApp.firstWindow();
    watch(page, "onboarding");
    await page.goto(`${page.url().split("?")[0]}?step=welcome`);
    await page.locator('.step[data-step="welcome"]').waitFor();
    await page.waitForTimeout(SETTLE_MS);
    await shot(page, "onboarding-welcome-win32");
  } finally {
    await winApp.close();
  }
}

// ---------- 跑 ----------

// ---------- 内容页（引擎、历史、词典） ----------

async function shotsPages() {
  const specs = [
    {
      name: "models",
      // 引擎页：方式卡和选定那项的详情都出来才算货架好了
      ready: async (page) => {
        await page.waitForSelector(".mode-card");
        await page.waitForSelector("text=Gemini 3.6 Flash");
      },
    },
    {
      name: "history",
      ready: (page) => page.waitForSelector("article"),
      // 展开第一行的"详情"和"型号"：Collapsible 的 trigger 自带 aria-expanded，不看文案
      extra: async (page) => {
        for (const trigger of await page.locator("article").first().locator("button[aria-expanded]").all())
          await trigger.click();
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "history-expanded");
      },
    },
    {
      name: "vocabulary",
      ready: (page) => page.waitForSelector(".card ul li"),
      // hover 行 → 图标按钮淡入；勾一个词 → 选择条出现、所有勾选框常显
      extra: async (page) => {
        const row = page.locator(".card ul li").first();
        await row.hover();
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "vocabulary-hover");
        await row.locator('input[type="checkbox"]').check();
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "vocabulary-selected");
        await row.locator('input[type="checkbox"]').uncheck();
        await page.waitForTimeout(SETTLE_MS);
        // 添加弹窗：页头"添加"按钮打开，输入一个词后拍下
        await page.locator("header button").last().click();
        const addDialog = page.getByRole("dialog");
        await addDialog.waitFor();
        await addDialog.locator("input").fill("Devin");
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "vocabulary-add");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(SETTLE_MS);
      },
    },
  ];

  for (const spec of specs) {
    const app = await launch("hub-harness.mjs");
    try {
      const page = await app.firstWindow();
      watch(page, spec.name);
      await page.goto(`${page.url().split("?")[0]}?route=${spec.name}`);
      await spec.ready(page);
      await page.waitForTimeout(SETTLE_MS);
      await shot(page, spec.name);
      if (spec.extra) await spec.extra(page);
      if (spec.name === "models") {
        // 推荐方案弹窗：页头工具区倒数第二个按钮（最后一个是 API 密钥，不看文案中英通吃）
        const tools = page.locator("header button");
        await tools.nth((await tools.count()) - 2).click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "models-presets");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(SETTLE_MS);
        // "划词"那一段：切过去，等划词的模型选择器出来（语音那段没有这几个字）再拍
        await page.locator("button.segment").nth(1).click();
        await page.waitForSelector("text=DeepSeek V4.1 Flash");
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "models-lookup");
        await page.locator("button.segment").nth(0).click();
        await page.waitForSelector(".mode-card");
        await page.waitForTimeout(SETTLE_MS);
        // "本地识别"方式：选定的本机模型还没下，详情卡上应该出"未下载"+下载按钮那一行
        await page.locator(".mode-card").nth(1).click();
        await page.waitForSelector("text=Qwen3-ASR");
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "models-private");
        // "混合识别"方式：转文字 + 改顺两块模型卡都有"第 N 步"标题
        await page.locator(".mode-card").nth(2).click();
        await page.waitForSelector("text=DeepSeek");
        await page.waitForTimeout(SETTLE_MS);
        await shot(page, "models-hybrid");
        await page.locator(".mode-card").nth(0).click();
        await page.waitForSelector("text=Gemini 3.6 Flash");
        await page.waitForTimeout(SETTLE_MS);
      }
      // 长图：窗口拉高，整页都进画面
      await page.setViewportSize({ width: 1080, height: 1600 });
      await page.waitForTimeout(SETTLE_MS);
      await shot(page, `${spec.name}-full`);
      await page.setViewportSize({ width: 1080, height: 750 });
      // 深色：和 hub 的 home-dark 一样用 emulateMedia 强压
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForTimeout(SETTLE_MS);
      await shot(page, `${spec.name}-dark`);
    } finally {
      await app.close();
    }
  }
}

const run = { hub: shotsHub, bar: shotsBar, onboarding: shotsOnboarding, pages: shotsPages };
for (const name of wanted) await run[name]();

console.log(`\n截图在 ${outDir}`);
if (errors.length > 0) {
  console.error(`\npageerror（${errors.length} 个）：`);
  for (const error of errors) console.error(`  ${error}`);
}
if (consoleErrors.length > 0) {
  console.error(`\nconsole.error（${consoleErrors.length} 个）：`);
  for (const error of consoleErrors) console.error(`  ${error}`);
}
