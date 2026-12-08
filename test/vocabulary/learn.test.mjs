import assert from "node:assert/strict";
import { test } from "node:test";
import { createVocabularyWatch } from "../../src/app/vocabulary-watch.mjs";
import { beginWatch, locateSpan, substitutionCandidate, watchStep } from "../../src/vocabulary/learn.mjs";

test("只出现一次的原文能拆出前后文；出现两次或根本没有则不能跟", () => {
  assert.deepEqual(locateSpan("前请把买点做一下后", "请把买点做一下"), {
    status: "one",
    before: "前",
    after: "后",
  });
  assert.equal(locateSpan("请把买点做一下，又说请把买点做一下", "请把买点做一下").status, "ambiguous");
  assert.equal(locateSpan("还没贴上", "请把买点做一下").status, "missing");
});

test("一段中间换了很短的几个字才是候选；接着打、整句重写、只改标点都不是", () => {
  assert.equal(substitutionCandidate("请把买点做一下", "请把埋点做一下"), "埋点");
  assert.equal(substitutionCandidate("今天和Grok开会", "今天和Grok Bot开会"), "Grok Bot");
  assert.equal(substitutionCandidate("你好", "你好再见"), null);
  assert.equal(substitutionCandidate("今天去公园", "明天不去了"), null);
  assert.equal(substitutionCandidate("你好，世界", "你好、世界"), null);
  assert.equal(substitutionCandidate("请把买点做一下", "请把买点做一下"), null);
});

test("停稳之后才给出候选；框被清空时用清空前的那段；对不上就丢掉", () => {
  let state = beginWatch("请把买点做一下");
  state = watchStep(state, { text: "前请把买点做一下后" }, 0);
  assert.equal(state.done, false);
  assert.equal(state.before, "前");
  state = watchStep(state, { text: "前请把埋点做一下后" }, 800);
  assert.equal(state.candidate, null);
  state = watchStep(state, { text: "前请把埋点做一下后" }, 800);
  assert.equal(state.candidate, null);
  state = watchStep(state, { text: "前请把埋点做一下后" }, 400);
  assert.equal(state.candidate, "埋点");
  assert.equal(state.reason, "idle");

  let cleared = beginWatch("请把买点做一下");
  cleared = watchStep(cleared, { text: "请把买点做一下" }, 0);
  cleared = watchStep(cleared, { text: "请把埋点做一下" }, 200);
  cleared = watchStep(cleared, { text: "" }, 200);
  assert.equal(cleared.candidate, "埋点");
  assert.equal(cleared.reason, "cleared");

  let lost = beginWatch("请把买点做一下");
  lost = watchStep(lost, { text: "前请把买点做一下后" }, 0);
  lost = watchStep(lost, { text: "换成了另一段完全不同的话" }, 200);
  assert.equal(lost.candidate, null);
  assert.equal(lost.reason, "lost");
});

test("安全输入、读不到、同一句出现两次，都不给出候选", () => {
  const secure = watchStep(beginWatch("请把买点做一下"), { reason: "secure" }, 0);
  assert.equal(secure.candidate, null);
  assert.equal(secure.reason, "secure");

  let ambiguous = beginWatch("请把买点做一下");
  ambiguous = watchStep(ambiguous, { text: "请把买点做一下。请把买点做一下" }, 0);
  assert.equal(ambiguous.reason, "ambiguous");
  assert.equal(ambiguous.candidate, null);
});

test("停稳后把还不在词典里的词交出去；已经有的、被停掉的不再交", async () => {
  const offered = [];
  let n = 0;
  const fields = ["请把买点做一下", "请把埋点做一下", "请把埋点做一下"];
  const watch = createVocabularyWatch({
    readField: async () => ({ text: fields[Math.min(n++, fields.length - 1)] }),
    secure: () => false,
    known: () => false,
    offer: (term) => offered.push(term),
    sleep: async () => {},
    log: { info() {}, warn() {}, error() {} },
  });
  watch.pasted("请把买点做一下");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(offered, ["埋点"]);

  const skipped = [];
  let i = 0;
  const known = createVocabularyWatch({
    readField: async () => ({ text: fields[Math.min(i++, fields.length - 1)] }),
    secure: () => false,
    known: (term) => term === "埋点",
    offer: (term) => skipped.push(term),
    sleep: async () => {},
    log: { info() {}, warn() {}, error() {} },
  });
  known.pasted("请把买点做一下");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(skipped, []);

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const cancelled = [];
  const stopping = createVocabularyWatch({
    readField: () => gate.then(() => ({ text: "请把埋点做一下" })),
    secure: () => false,
    known: () => false,
    offer: (term) => cancelled.push(term),
    sleep: async () => {},
    log: { info() {}, warn() {}, error() {} },
  });
  stopping.pasted("请把买点做一下");
  stopping.stop();
  release();
  await gate;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(cancelled, []);
});
