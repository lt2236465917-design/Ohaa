import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startWorkbench } from "../../scripts/eval/workbench.mjs";

test("工作台只接受本机页面指定的样本，停止播放和保存校对进度", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-workbench-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (file) => join(dir, file);
  const data = { dataset: "demo", cases: [{ id: "003", group: "异常", duration: 1 }] };
  const playback = new Map([["003", "preview-audio/003.wav"]]);
  const restore = {
    dataset: data.dataset,
    answers: {},
    workbench: { id: "003", scope: "all", drafts: { "003": { text: "", silent: true, termInput: "", group: "异常" } } },
  };
  const view = {
    data,
    playback,
    load: () => ({ dataset: data.dataset, stage: "history", rows: [{ id: "003", text: "历史文字", error: false }] }),
  };
  let spawned;
  let terminated;
  const nextSpawn = new Promise((resolve) => {
    spawned = resolve;
  });
  const didStop = new Promise((resolve) => {
    terminated = resolve;
  });
  const { url, server } = await startWorkbench({
    data,
    playback,
    path,
    view,
    restore,
    spawnPlayer: (wav) => {
      const child = new EventEmitter();
      child.kill = () => {
        terminated();
        child.emit("close", null);
      };
      spawned(wav);
      return child;
    },
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = new URL(url).origin;
  const send = (route, payload, options = {}) =>
    fetch(url + route, {
      method: options.method ?? "POST",
      signal: options.signal,
      headers: { Origin: options.origin ?? origin, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  const html = await (await fetch(url)).text();
  assert.ok(html.includes('"systemPlayback":true'));
  assert.ok(html.includes('"scope":"all"'));
  assert.equal((await fetch(origin)).status, 404);
  assert.equal((await send("play", { id: "003" }, { origin: "https://example.test" })).status, 403);
  assert.equal((await send("play", { id: "../any.wav" })).status, 404);

  const controller = new AbortController();
  const playing = send("play", { id: "003" }, { signal: controller.signal });
  assert.equal(await nextSpawn, path("preview-audio/003.wav"));
  controller.abort();
  await assert.rejects(playing, { name: "AbortError" });
  await didStop;

  assert.equal((await send("progress", { dataset: "wrong", answers: {} }, { method: "PUT" })).status, 400);
  const next = { dataset: data.dataset, answers: { "003": { text: "测试", silent: false, terms: [], group: "中文" } } };
  assert.equal((await send("progress", next, { method: "PUT" })).status, 204);
  assert.deepEqual(JSON.parse(readFileSync(path("workbench-progress.json"), "utf8")), next);
  assert.ok((await (await fetch(url)).text()).includes('"text":"测试"'));
});
