import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

test("本地发布未签名公证时重新打包", { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" }, (t) => {
  const f = fixture(t, { MOCK_BUILD_UNSIGNED: "1" });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(f.npm(), /run release/);
});
