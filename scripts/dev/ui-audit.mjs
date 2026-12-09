import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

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
  env: baseEnv,
});

try {
  const page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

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

  // 3. 历史页
  await page.getByRole("button", { name: "历史", exact: true }).click();
  await page.locator("h1", { hasText: "历史" }).waitFor();
  await auditView("history");

  // 4. 词典页 + Sonner 删除撤销回归
  await page.getByRole("button", { name: "词典", exact: true }).click();
  await page.locator("h1", { hasText: "词典" }).waitFor();
  await page.getByText("Antigravity").waitFor();
  await auditView("vocabulary");

  await page.getByRole("button", { name: "删除 Antigravity" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除" }).click();
  await page.getByText("已删除“Antigravity”").waitFor();
  await page.getByRole("button", { name: "撤销" }).click();
  await page.getByText("已恢复“Antigravity”").waitFor();
  await page.getByText("Antigravity", { exact: true }).waitFor();
  console.log("[ui] Sonner toast + 词典撤销闭环通过");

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
  await cmdInput.fill("通用");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "通用" }).waitFor();
  console.log("[ui] cmdk 命令面板唤起与跳转通过");

  // 6. 设置弹窗 5 分栏回归 + axe 审计
  await auditView("settings-general");
  for (const label of ["快捷键", "翻译", "权限", "高级"]) {
    await page.getByRole("tab", { name: label }).click();
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
  }
  console.log("[ui] 设置弹窗 5 分栏切换通过");
  await page.keyboard.press("Escape");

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
