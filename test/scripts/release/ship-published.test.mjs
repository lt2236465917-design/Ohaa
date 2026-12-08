import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

const shellOnly = { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" };

test("已公开版本不能上传或重发", shellOnly, (t) => {
  const f = fixture(t, { MOCK_DRAFT: "false" });
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /已经公开/);
  assert.doesNotMatch(f.gh(), /release (upload|edit)/);
  assert.equal(f.npm(), "");
});
