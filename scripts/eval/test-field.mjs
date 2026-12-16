// 独立无头 Chrome 的测试输入框。通过编辑器的 Paste 命令粘贴，读取输入框实值。
import { chromium } from "playwright-core";

export async function openTestField() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const url = "http://localhost/ohaa-test-field";
    await page.route("**/*", (route) =>
      route.request().url() === url
        ? route.fulfill({ contentType: "text/html", body: "<textarea></textarea>" })
        : route.abort(),
    );
    await page.goto(url);
    const field = page.locator("textarea");
    await field.evaluate((el) => {
      el.dataset.pastes = "0";
      el.addEventListener("paste", () => {
        el.dataset.pastes = String(Number(el.dataset.pastes) + 1);
      });
    });
    const cdp = await context.newCDPSession(page);
    return {
      async clear() {
        await field.fill("");
        await field.evaluate((el) => {
          el.dataset.pastes = "0";
        });
      },
      pasteCount: () => field.evaluate((el) => Number(el.dataset.pastes)),
      async paste(text) {
        await field.focus();
        await page.evaluate((value) => navigator.clipboard.writeText(value), text);
        await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", commands: ["Paste"] });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV" });
        await field.evaluate(
          (el) =>
            new Promise((resolve, reject) => {
              if (el.value) return resolve();
              const timer = setTimeout(() => reject(Error("测试输入框没有收到文字")), 2000);
              el.addEventListener(
                "input",
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                { once: true },
              );
            }),
        );
        return { ok: true };
      },
      read: () => field.inputValue(),
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
