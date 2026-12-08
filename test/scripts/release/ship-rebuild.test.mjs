import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

const shellOnly = { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" };

test("本地发布不完整时重新打包", shellOnly, (t) => {
  const f = fixture(t, { MOCK_INCOMPLETE: "1" });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(f.npm(), /run release/);
});
