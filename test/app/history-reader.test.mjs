import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXPORTS } from "../../src/app/history-export.mjs";
import { createHistoryReader } from "../../src/app/history-reader.mjs";
import { createTranslator } from "../../src/i18n/index.mjs";
import { openHistory } from "../../src/storage/history.mjs";
import { dayRange, HISTORY_PAGE_SIZE, historyFilter } from "../../src/storage/history-filter.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ohaa-reader-"));
  const file = join(root, "history.db");
  const history = openHistory(file);
  const now = new Date(2026, 2, 8, 10);
  const reader = createHistoryReader({ file, revision: history.revision, now: () => new Date(now) });
  const add = (id, fields = {}) =>
    history.add({
      id,
      status: "completed",
      refinedText: "今天 100% 完成",
      createdAt: now.toISOString(),
      duration: 3,
      audioFile: null,
      error: null,
      ...fields,
    });
  t.after(async () => {
    await reader.close();
    history.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { history, reader, add, now, file };
}

test("翻页覆盖 200 条之外的同刻记录，新记录不打乱游标，导出与各页一致", async (t) => {
  const { history, reader, add, now } = fixture(t);
  for (let i = 0; i < 237; i++) add(String(i));
  const filter = { day: "2026-03-08", kinds: ["dictate"], query: "100%", outcome: "text" };
  const rows = history.list({ ...historyFilter(filter), limit: null });
  let page = await reader.page(filter);
  assert.equal(page.rows.length, HISTORY_PAGE_SIZE);
  assert.equal(rows.length, 237);
  const pages = [...page.rows];
  add("new", { createdAt: new Date(now.getTime() + 1).toISOString() });
  while (page.next) {
    page = await reader.page({ ...filter, before: page.next });
    pages.push(...page.rows);
  }
  assert.deepEqual(pages, rows);
  assert.equal((await reader.page(filter)).rows[0].id, "new");
  assert.equal(history.get("111").id, "111");
});

test("按本地午夜、原文、失败或未出字、重跑交叉筛选。复制上一条跳过翻译、重跑和空白", async (t) => {
  const { history, reader, add } = fixture(t);
  const day = "2026-03-08";
  const { since, until } = dayRange(day);
  assert.equal(new Date(until).getDate(), 9);
  assert.equal(new Date(until).getHours(), 0);
  assert.equal(history.latestDictation(), null);
  add("a", { createdAt: since, refinedText: "最早" });
  add("b", { status: "failed", refinedText: "", error: "连接超时" });
  add("c", { refinedText: "" });
  add("d", { kind: "translate", sourceText: "查_找" });
  add("e", { rerunOf: "a" });
  add("f", { kind: "lookup", createdAt: until });
  assert.equal(history.latestDictation(), "最早");
  const ids = async (filter) => (await reader.page({ day, ...filter })).rows.map((row) => row.id);
  assert.deepEqual(await ids({}), ["e", "d", "c", "b", "a"]);
  assert.deepEqual(await ids({ query: "_", kinds: ["translate"] }), ["d"]);
  assert.deepEqual(await ids({ outcome: "issues" }), ["c", "b"]);
  assert.deepEqual(await ids({ outcome: "issues", query: "超时" }), ["b"]);
  assert.deepEqual(await ids({ outcome: "rerun" }), ["e"]);
  await assert.rejects(reader.page({ before: { id: "bad" } }), /cursor/);
  await assert.rejects(reader.page({ day: "2026-02-30" }), /day/);
  await assert.rejects(reader.page({ outcome: "unexpected" }), /outcome/);
});

test("统计复用并发请求，不含口述正文，写入、跨天、其他连接提交及窗口重开后刷新", async (t) => {
  const { history, reader, add, now, file } = fixture(t);
  add("a");
  const initial = reader.dashboard();
  assert.equal(initial, reader.dashboard());
  const result = await initial;
  assert.equal(result.insights.dictations, 1);
  assert.equal(JSON.stringify(result).includes("今天 100% 完成"), false);
  assert.equal(initial, reader.dashboard());
  add("b");
  assert.equal((await reader.dashboard()).insights.dictations, 2);
  const another = openHistory(file);
  try {
    const { usage: _usage, ...entry } = history.get("b");
    another.add({ ...entry, id: "c" });
  } finally {
    another.close();
  }
  assert.equal((await reader.dashboard()).insights.dictations, 3);
  history.addCall({
    audioId: "b",
    purpose: "dictation",
    provider: "local",
    model: "test",
    createdAt: now.toISOString(),
    inputTokens: 0,
    audioTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    latencyMs: 150,
    costUsd: 0,
  });
  assert.equal((await reader.dashboard()).usage.today.calls, 1);
  now.setDate(now.getDate() + 1);
  assert.equal((await reader.dashboard()).insights.todayWords, 0);
  assert.equal((await reader.dashboard()).usage.today.calls, 0);
  await reader.close();
  assert.equal((await reader.dashboard()).insights.dictations, 3);
});

test("导出在只读线程按筛选取全量数据，三种文件内容与旧版一致且不受当前页影响", async (t) => {
  const { history, reader, add } = fixture(t);
  for (let i = 0; i < 88; i++) add(String(i), { refinedText: i % 3 === 0 ? "其他" : "测试 Ohaa 👋" });
  const filter = { query: "ohaa", outcome: "text", before: { createdAt: "1900", id: "0" } };
  const rows = history.list({ ...historyFilter(filter), limit: null });
  assert.ok(rows.length > HISTORY_PAGE_SIZE);
  for (const format of ["md", "csv", "json", "unknown"]) {
    const { count, bytes } = await reader.renderExport({ filter, format, locale: "zh-CN" });
    assert.equal(count, rows.length);
    assert.equal(
      Buffer.from(bytes).toString("utf8"),
      (EXPORTS[format] ?? EXPORTS.md).render(rows, createTranslator("zh-CN")),
    );
  }
});
