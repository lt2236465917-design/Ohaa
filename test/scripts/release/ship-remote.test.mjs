import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

const shellOnly = { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" };

test("远端资产不全时不公开", shellOnly, (t) => {
  const f = fixture(t, { MOCK_REMOTE_FAIL: "1" });
  assert.notEqual(f.run().status, 0);
  assert.match(f.gh(), /release upload/);
  assert.doesNotMatch(f.gh(), /release edit/);
});
