import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranscriptRecovery } from "../../src/app/transcript-recovery.mjs";

const turn = { audioId: "one", kind: "dictate", recovery: "临时原文" };

test("原文按会话领取一次，取消、到期、被下一次替换后不可取", () => {
  let now = 1;
  const store = createTranscriptRecovery({ now: () => now });
  assert.equal(store.offer(turn, true), true);
  assert.equal(store.take("other"), null);
  assert.equal(store.take("one"), turn.recovery);
  assert.equal(store.take("one"), null);
  store.offer(turn, true);
  now += 8_000;
  assert.equal(store.take("one"), null);
  store.offer(turn, true);
  store.clear("one");
  assert.equal(store.take("one"), null);
  store.offer(turn, true);
  store.offer({ ...turn, audioId: "two" }, true);
  store.clear("one");
  assert.equal(store.take("one"), null);
  assert.equal(store.take("two"), turn.recovery);
});

test("无交互权限、已出字、翻译或空白不给恢复", () => {
  const store = createTranscriptRecovery();
  assert.equal(store.offer(turn, false), false);
  for (const override of [{ kind: "translate" }, { recovery: "  " }, { text: "成品" }, { recovery: null }]) {
    assert.equal(store.offer({ ...turn, ...override }, true), false);
  }
  assert.equal(store.take("one"), null);
});
