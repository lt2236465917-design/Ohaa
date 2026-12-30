// npm run build:hub && npm run test:flows。只使用测试壳、内存词典和生成的记录。
// 指定 OHAA_UI_FLOW_SHOTS 可在场景切换时保留窗口内容，无需截取用户桌面。
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright-core";
import { createTranslator } from "../../src/i18n/index.mjs";

const root = resolve(import.meta.dirname, "../..");
const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
const shotDir = env.OHAA_UI_FLOW_SHOTS;
if (shotDir) mkdirSync(shotDir, { recursive: true });
const electronPath = createRequire(import.meta.url)("electron");

async function fixture(name, run, options = {}) {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [join(root, "test/e2e/hub-harness.mjs")],
    env: {
      ...env,
      OHAA_UI_LOCALE: "zh-CN",
      OHAA_UI_PLATFORM: "darwin",
      OHAA_UI_SCHEME: "light",
      OHAA_UI_THEME: "amber",
      OHAA_UI_FIXTURE: name,
      OHAA_UI_LONG_HISTORY: name === "journey" ? "1" : "0",
      ...options,
    },
  });
  const problems = [];
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(msg.text());
    });
    const scheme = options.OHAA_UI_SCHEME ?? "light";
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const shot = async (suffix) => {
      if (!shotDir) return;
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shotDir, `${name}-${suffix}.png`), scale: "css", animations: "disabled" });
    };
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.locator("h1").waitFor();
    await run({ page, button, shot, app });
    assert.deepEqual(problems, []);
    console.log("✔", name);
  } catch (error) {
    console.error("✖", name, problems);
    throw error;
  } finally {
    await app.close();
  }
}

await fixture("journey", async ({ page, button, shot }) => {
  const command = async (query) => {
    await page.keyboard.press("Control+k");
    await page.locator("[cmdk-input]").fill(query);
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  };
  const today = page.locator(".cells button[data-day]").last();
  await today.waitFor();
  await shot("home");
  for (const index of [0, 1, 2]) {
    const period = page.locator(".overview-title button").nth(index);
    await period.click();
    assert.equal(await period.getAttribute("aria-pressed"), "true");
  }
  const date = await today.getAttribute("data-day");
  await today.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const calendar = page.locator("#history-day-filter");
  assert.equal(await calendar.getAttribute("value"), date);
  const rows = page.locator("article");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  await button("清除筛选").click();
  await button("下一页").click();
  await page.getByText("第 2 页", { exact: true }).waitFor();
  assert.equal(await rows.count(), 40);
  await button("上一页").click();
  await rows.first().waitFor();
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox");
  assert.ok(await search.evaluate((input) => input === document.activeElement));
  await search.fill("旧查询");
  await page.waitForTimeout(195);
  await search.fill("构建");
  await page.locator("mark").getByText("构建", { exact: true }).waitFor();
  await page.waitForTimeout(480);
  assert.equal(await rows.count(), 1);
  await button("复制原文").click();
  await page.locator("[data-sonner-toast]").filter({ hasText: "已复制" }).waitFor();
  await shot("search");
  await search.fill("测试分页");
  await button("下一页").waitFor();
  await button("导出").click();
  await page.getByText("已导出 85 条").waitFor();
  await command("失败或没有文字");
  await page.getByText("模型请求超时", { exact: false }).first().waitFor();
  assert.equal(await rows.count(), 2);
  await shot("issues");
  await button("播放录音").first().click();
  await button("停止播放").click();
  await page.waitForTimeout(380);
  assert.equal(await page.getByText(/播放失败/).count(), 0);
  await button("重新识别").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "重新识别", exact: true }).click();
  await button("查看结果").click();
  await page.getByText("重跑后的文字", { exact: true }).waitFor();
  await button("添加到词典").first().click();
  const add = page.getByRole("dialog").getByRole("textbox");
  await add.fill("Citrus");
  await page.keyboard.press("Control+1");
  assert.equal(await add.inputValue(), "Citrus");
  await page.keyboard.press("Enter");
  await page.getByText("Citrus", { exact: true }).first().waitFor({ state: "attached" });
  await page.keyboard.press("Escape");
  const terms = page.locator(".card ul li");
  await page.getByRole("button", { name: /^自动学习 1/ }).click();
  assert.equal(await terms.count(), 1);
  await terms.first().getByRole("checkbox").check({ force: true });
  await page.getByRole("button", { name: /^手动添加/ }).click();
  assert.equal(await page.locator("li input:checked").count(), 0);
  await page.keyboard.press("Control+f");
  await search.fill("citrus");
  assert.equal(await terms.count(), 1);
  await page.keyboard.press("Control+2");
  await button("划词翻译").click();
  await button("测试连接").first().click();
  await button("测试中").waitFor();
  await button("语音输入").click();
  await page.locator(".mode-card").nth(1).click();
  await page.waitForTimeout(480);
  assert.equal(await button("测试通过").count(), 0);
  await page
    .getByRole("button", { name: /API 密钥/ })
    .first()
    .click();
  const key = page.locator('input[type="password"]');
  await key.fill("invalid-test-placeholder");
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /API 密钥/ })
    .first()
    .click();
  assert.equal(await key.inputValue(), "");
  await page.keyboard.press("Escape");
  await button("设置").click();
  await page.getByRole("tab", { name: "通用" }).click();
  const keep = page.locator("#save-recordings");
  assert.equal(await keep.getAttribute("aria-checked"), "true");
  await keep.click();
  await page.waitForSelector('#save-recordings[aria-checked="false"]');
  await page.keyboard.press("Escape");
  await button("设置").click();
  assert.equal(await keep.getAttribute("aria-checked"), "false");
  await shot("privacy");
});

await fixture("empty", async ({ page, button, shot }) => {
  await page.getByText("让 Ohaa 认识你的常用词").waitFor();
  assert.equal(await page.locator(".page-header button").count(), 0);
  await shot("home");
  await button("前往词典添加新词").click();
  await page.getByRole("dialog").getByRole("textbox").waitFor();
  await page.keyboard.press("Escape");
  await button("历史").click();
  await page.getByText("还没有记录").waitFor();
});

await fixture("blocked", async ({ page, button, shot }) => {
  await page.getByText("听写尚未就绪").waitFor();
  await shot("home");
  await button("配置密钥").click();
  await page
    .getByRole("dialog")
    .getByLabel(/Gemini API 密钥$/)
    .waitFor();
});

await fixture("retry", async ({ page, button }) => {
  await button("重试").click();
  await page.locator(".stat-grid").waitFor();
  await button("历史").click();
  await button("重试").click();
  await page.locator("article").first().waitFor();
});

for (const [locale, platform, scheme] of [
  ["en", "win32", "light"],
  ["zh-TW", "darwin", "dark"],
]) {
  await fixture(
    locale,
    async ({ app, page, button, shot }) => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(988, 685));
      const t = createTranslator(locale, platform);
      for (const [id, selector] of [
        ["home", ".stat-grid"],
        ["models", ".mode-card"],
        ["history", "article"],
        ["vocabulary", ".learning-check"],
      ]) {
        await button(t(`hub.${id}`)).click();
        await page.locator(selector).first().waitFor();
        await shot(id);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll("main,aside,.page-header,.workspace-content")]
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
        );
        assert.deepEqual(overflow, [], `${locale}/${id}: ${JSON.stringify(overflow)}`);
      }
      await button(t("hub.settings")).click();
      await page.getByRole("dialog").waitFor();
      await shot("settings");
    },
    { OHAA_UI_LOCALE: locale, OHAA_UI_PLATFORM: platform, OHAA_UI_SCHEME: scheme },
  );
}
