import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

const shellOnly = { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" };

test("上传失败时不公开", shellOnly, (t) => {
  const f = fixture(t, { MOCK_UPLOAD_FAIL: "1" });
  assert.notEqual(f.run().status, 0);
  assert.match(f.gh(), /release upload/);
  assert.doesNotMatch(f.gh(), /release edit/);
});

for (const incomplete of ["0", "1"]) {
  test(`固定回归失败阻止上传（重新打包=${incomplete}）`, shellOnly, (t) => {
    const f = fixture(t, { MOCK_INCOMPLETE: incomplete, MOCK_REGRESSION_EXIT: "2" });
    assert.notEqual(f.run().status, 0);
    assert.doesNotMatch(f.gh(), /release (upload|edit)/);
  });
}
