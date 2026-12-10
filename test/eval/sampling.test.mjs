import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { sampleHistory } from "../../scripts/eval/sampling.mjs";
import { hash as key } from "../fixtures/eval/terms.mjs";

test("盲抽中文替代、成功空白和失败，稳定快照、重合来源和录音去重", async () => {
  const opts = { from: "2026-12-01T00:00:00Z", to: "2026-12-03T00:00:00Z", seed: "fixture" };
  const rows = [
    { id: "en-to-zh", text: "扣得", status: "completed" },
    { id: "en-to-empty", text: "", status: "completed" },
    { id: "failed", text: "", status: "failed" },
    { id: "no-file", text: "中文", status: "completed" },
    { id: "pcm-duplicate", text: "扣得", status: "completed" },
  ].map((row, i) => ({ ...row, created_at: `2026-12-02T0${6 - i}:00:00Z` }));
  const sample = (rows) =>
    sampleHistory({
      opts,
      rows,
      sources: [],
      key,
      hash: (bytes) => createHash("sha256").update(bytes).digest("hex"),
      loadAudio(row) {
        if (row.id === "no-file") throw Error("missing");
        return Buffer.from(row.id);
      },
      decodeDigest: async (bytes) => key(bytes.toString() === "pcm-duplicate" ? "en-to-zh" : bytes.toString()),
      events: [{ id: "en-to-zh", wrongWord: true }],
    });
  const result = await sample(rows);
  assert.deepEqual(result.sampling, (await sample(rows.toReversed())).sampling);
  assert.deepEqual(
    result.chosen.map((item) => item.row.id),
    (await sample(rows.toReversed())).chosen.map((item) => item.row.id),
  );
  assert.equal(result.sampling.unavailable, 1);
  assert.equal(result.sampling.excluded, 1);
  assert.equal(result.sampling.random, 3);
  assert.equal(result.sampling.issue, 3);
  assert.equal(result.sampling.overlap, 3);
  assert.equal(result.sampling.eventUnknown, 4);
  assert.ok(result.chosen.every((item) => item.sources.join() === "random,issue"));
  assert.deepEqual(result.chosen.find((item) => item.row.id === "en-to-zh").reasons, ["wrong-word"]);
  assert.deepEqual(result.chosen.find((item) => item.row.id === "en-to-empty").reasons, ["blank"]);
});
