import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createTranslator } from "../../src/i18n/index.mjs";
import { findTheme, THEMES } from "../../src/themes/index.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const require = createRequire(import.meta.url);
const electronPath = require("electron");
const axeSource = readFileSync(join(ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
const hubEntry = join(ROOT, "src/renderer/hub-dist/index.html");

if (!existsSync(hubEntry)) {
  console.error("缺少 src/renderer/hub-dist/index.html，请先运行 npm run build:hub");
  process.exit(1);
}

const errors = [];
const consoleErrors = [];

// 带着 ELECTRON_RUN_AS_NODE 的壳会把 Electron 跑成普通 Node，剥掉再起（和 ui-shots 一样）
const { ELECTRON_RUN_AS_NODE: _drop, ...baseEnv } = process.env;

const app = await electron.launch({
  executablePath: electronPath,
  args: [join(ROOT, "test/e2e/hub-harness.mjs")],
  env: { ...baseEnv, OHAA_UI_BLOCKED_PRESET: "1" },
});

try {
  const page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  // Playwright 默认把页面模拟成浅色，巡检以 Electron 窗口实际的色彩模式为准。
  const scheme = await app.evaluate(({ nativeTheme }) => (nativeTheme.shouldUseDarkColors ? "dark" : "light"));
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForSelector("h1");
  await page.evaluate(axeSource);

  async function auditView(name) {
    // 等待路由或弹窗入场动效稳定后再测对比度，避免半透明过渡帧误报
    await page.waitForTimeout(350);
    const result = await page.evaluate(async () => {
      return window.axe.run(document, {
        rules: {
          // Electron 离屏单页容器无需 landmark-one-main 强约束，保留关键 ARIA/对比度/交互检查
          "landmark-one-main": { enabled: false },
          region: { enabled: false },
        },
      });
    });
    const severe = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    console.log(
      `[axe] ${name}: ${result.violations.length} violations (${severe.length} critical/serious), ${result.passes.length} passes`,
    );
    for (const v of severe) {
      console.error(`  - [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} nodes)`);
      for (const n of v.nodes.slice(0, 3)) {
        console.error(`      target=${n.target.join(" ")} | ${n.failureSummary}`);
      }
    }
    assert.equal(severe.length, 0, `${name} 存在 ${severe.length} 个 critical/serious 无障碍违规`);
  }

  // 1. 首页
  await auditView("home");

  // 2. 引擎页
  await page.getByRole("button", { name: "引擎", exact: true }).click();
  await page.locator("h1", { hasText: "引擎" }).waitFor();
  await auditView("models");

  // 混合识别方式卡的新口径：转写可本机可云端，录音是否上传取决于所选转写模型
  await page.locator(".mode-card").getByText("录音留在本机 · 联网按量计费", { exact: true }).waitFor();

  // 推荐方案回归：在用的方案缺 key 时（mock 用 OHAA_UI_BLOCKED_PRESET 造这个状态），
  // 不能拿"使用中"盖住补救入口，要露出"配置密钥"，点了能进 API 密钥弹窗
  await page.getByRole("button", { name: "推荐方案" }).click();
  const presetsDialog = page.getByRole("dialog");
  await presetsDialog.waitFor();
  const geminiRow = presetsDialog.getByRole("listitem").filter({ hasText: "Gemini" });
  await geminiRow.getByRole("button", { name: "配置密钥" }).click();
  const keysDialog = page.getByRole("dialog");
  await keysDialog.getByText(/申请一个 API 密钥/).waitFor();
  await page.keyboard.press("Escape");
  await keysDialog.waitFor({ state: "hidden" });
  console.log("[ui] 推荐方案：在用但缺 key 的方案露出配置密钥入口通过");

  // 3. 历史页
  await page.getByRole("button", { name: "历史", exact: true }).click();
  await page.locator("h1", { hasText: "历史" }).waitFor();
  await auditView("history");

  // 4. 词典页 + Sonner 删除撤销回归
  await page.getByRole("button", { name: "词典", exact: true }).click();
  await page.locator("h1", { hasText: "词典" }).waitFor();
  await page.getByText("Antigravity").waitFor();
  await auditView("vocabulary");
  const learning = page.getByRole("checkbox", { name: "自动学习词汇" });
  assert.equal(await learning.isChecked(), true);
  await page.getByText("自动学到", { exact: true }).waitFor();
  await learning.uncheck();
  await page.getByRole("button", { name: "历史", exact: true }).click();
  await page.getByRole("button", { name: "词典", exact: true }).click();
  assert.equal(await learning.isChecked(), false);
  await learning.check();

  await page.getByRole("button", { name: "删除 Antigravity" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除" }).click();
  await page.getByText("已删除“Antigravity”").waitFor();

  // 撤销提示和普通提示各占一个槽：5 秒内去历史复制一条，普通提示不能把撤销顶掉
  await page.getByRole("button", { name: "历史", exact: true }).click();
  await page.locator("article").first().waitFor();
  await page.locator("article").first().locator("button.block").first().click();
  await page.getByText("已复制").first().waitFor();
  const undoButton = page.getByRole("button", { name: "撤销" });
  await undoButton.waitFor();
  // 等新提示的入场/上移动效停下来再量位置
  await page.waitForTimeout(450);
  // 两条提示同时展开、互不重叠（visibleToasts=2 + expand）
  const overlap = await page.evaluate(() => {
    const rects = [...document.querySelectorAll("[data-sonner-toast]")]
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => el.getBoundingClientRect());
    if (rects.length !== 2) return `toast 数量=${rects.length}，应为 2`;
    const [a, b] = rects;
    const hit = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    return hit ? "两条 toast 重叠" : null;
  });
  assert.equal(overlap, null, `撤销与普通提示并存失败: ${overlap}`);
  await undoButton.click();
  await page.getByText("已恢复“Antigravity”").waitFor();
  await page.getByRole("button", { name: "词典", exact: true }).click();
  await page.getByText("Antigravity", { exact: true }).waitFor();
  console.log("[ui] Sonner toast + 词典撤销闭环（复制并存不冲掉撤销）通过");

  // 词典添加弹窗回归：页头"添加"打开 -> axe -> 输入回车 -> toast -> Esc 关闭
  await page.locator("header").getByRole("button", { name: "添加" }).click();
  await page.getByRole("dialog").waitFor();
  await auditView("vocabulary-add");
  await page.getByRole("dialog").getByRole("textbox").fill("Playwright");
  await page.keyboard.press("Enter");
  await page.getByText("已添加“Playwright”").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  console.log("[ui] 词典添加弹窗（打开 / 回车提交 / Esc 关闭）通过");

  // 5. cmdk 命令面板回归（⌘K / Ctrl+K 打开 -> 过滤设置 -> 回车打开设置）
  const shortcut = process.platform === "darwin" ? "Meta+k" : "Control+k";
  await page.keyboard.press(shortcut);
  const cmdInput = page.getByPlaceholder("搜索页面、设置或操作…");
  await cmdInput.waitFor();
  await auditView("command-menu");
  const slateDot = page.getByRole("option", { name: "钛蓝", exact: true }).locator('span[aria-hidden="true"]');
  assert.match(await slateDot.evaluate((dot) => getComputedStyle(dot).backgroundImage), /^linear-gradient\(135deg,/);
  await cmdInput.fill("通用");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "通用" }).waitFor();
  console.log("[ui] cmdk 命令面板唤起与跳转通过");

  // 6. 设置弹窗 5 分栏回归 + axe 审计
  await auditView("settings-general");

  // 逐个点击色点，核对选中态、名称和当前深浅色下实时生效的主色。
  const t = createTranslator("zh-CN");
  const swatches = page.getByRole("radiogroup", { name: t("preferences.theme") }).and(page.locator("#theme"));
  const radio = (id) => swatches.locator(`[role="radio"][data-theme-id="${id}"]`);
  assert.deepEqual(
    await swatches.getByRole("radio").evaluateAll((buttons) => buttons.map((button) => button.dataset.themeId)),
    THEMES.map(({ id }) => id),
  );

  async function checkAppliedTheme(id) {
    const expected = findTheme(id).window[scheme].primary;
    await page.waitForFunction(
      ({ id, expected }) => {
        const checked = document.querySelectorAll('#theme [role="radio"][aria-checked="true"]');
        const tabStops = document.querySelectorAll('#theme [role="radio"][tabindex="0"]');
        return (
          checked.length === 1 &&
          checked[0].dataset.themeId === id &&
          tabStops.length === 1 &&
          tabStops[0] === checked[0] &&
          getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() === expected
        );
      },
      { id, expected },
    );
    await swatches
      .locator("..")
      .getByText(t(`themes.${id}.name`), { exact: true })
      .waitFor();
  }

  for (const { id } of THEMES) {
    await radio(id).click();
    await checkAppliedTheme(id);
  }
  await radio("slate").focus();
  for (const [key, id] of [
    ["ArrowRight", "ink"],
    ["ArrowLeft", "slate"],
    ["ArrowDown", "ink"],
    ["ArrowUp", "slate"],
  ]) {
    await page.keyboard.press(key);
    await checkAppliedTheme(id);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.themeId), id);
  }
  await radio("cinnabar").click();
  await checkAppliedTheme("cinnabar");
  console.log(`[ui] ${THEMES.length} 套主题的点击、方向键、选中态与 --primary（${scheme}）通过`);
  for (const label of ["快捷键", "翻译", "权限", "高级"]) {
    await page.getByRole("tab", { name: label }).click();
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
  }
  console.log("[ui] 设置弹窗 5 分栏切换通过");
  await page.keyboard.press("Escape");

  // 快速连续切换识别方式：普通提示同槽顶替，过渡结束后只剩最新一条
  await page.getByRole("button", { name: "引擎", exact: true }).click();
  await page.locator("button.mode-card").first().waitFor();
  await page.locator("button.mode-card").nth(1).click();
  await page.getByText(/已切换至/).waitFor();
  await page.locator("button.mode-card").nth(0).click();
  await page.getByText(/已切换至云端识别/).waitFor();
  await page.waitForTimeout(400);
  const toastCount = await page.evaluate(
    () =>
      [...document.querySelectorAll("[data-sonner-toast]")].filter((el) => el.getBoundingClientRect().height > 0)
        .length,
  );
  assert.equal(toastCount, 1, `快速切换后应只剩 1 条提示，实际 ${toastCount}`);
  console.log("[ui] 快速切换方式后只剩最新一条提示通过");

  assert.deepEqual(errors, [], `存在未捕获的 pageerror: ${errors.join("; ")}`);
  assert.deepEqual(consoleErrors, [], `存在 console.error: ${consoleErrors.join("; ")}`);
  console.log("UI 交互与无障碍审计全部通过");
} catch (err) {
  if (errors.length) console.error("Captured pageerrors:", errors);
  if (consoleErrors.length) console.error("Captured consoleErrors:", consoleErrors);
  throw err;
} finally {
  await app.close();
}
