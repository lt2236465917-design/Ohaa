import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../helpers/ship.mjs";

const shellOnly = { skip: process.platform === "win32" && "发版脚本在 macOS 上运行" };

test("中断上传后沿用完整包，只覆盖草稿，核对资产后公开", shellOnly, (t) => {
  const f = fixture(t, { GH_REPO: "other/other" });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual([...new Set(f.ghRepos())], ["lt2236465917-design/Ohaa"]);
  assert.match(f.npm(), /run check/);
  assert.match(f.npm(), /run test:electron/);
  assert.doesNotMatch(f.npm(), /run release/);
  assert.match(f.gh(), /release upload v1\.0\.0 .*--clobber/);
  assert.match(f.gh(), /release edit v1\.0\.0 --draft=false --latest=true/);
});
