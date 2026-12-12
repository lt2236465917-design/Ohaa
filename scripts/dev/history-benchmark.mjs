// node scripts/dev/history-benchmark.mjs [条数]。仅使用临时合成记录，比较原同步路径与只读线程，核对输出相同。
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHistoryReader } from "../../src/app/history-reader.mjs";
import { SPOKEN_ACTIONS } from "../../src/hotkeys/actions.mjs";
import { openHistory } from "../../src/storage/history.mjs";
import { insights } from "../../src/usage/insights.mjs";
import { usageReport } from "../../src/usage/report.mjs";

const size = Number(process.argv[2] ?? 10_000);
assert.ok(Number.isSafeInteger(size) && size > 0 && size <= 200_000);
const dir = mkdtempSync(join(tmpdir(), "ohaa-bench-"));
const file = join(dir, "history.db");
const history = openHistory(file);
const now = new Date();
const reader = createHistoryReader({ file, revision: history.revision, now: () => now });

async function measure(run) {
  const start = performance.now();
  let last = start;
  let maxGap = 0;
  function sample() {
    const time = performance.now();
    maxGap = Math.max(maxGap, time - last);
    last = time;
  }
  const timer = setInterval(sample, 2);
  try {
    const result = await run();
    sample();
    return { result, elapsed: +(last - start).toFixed(2), maxGap: +maxGap.toFixed(2) };
  } finally {
    clearInterval(timer);
  }
}

try {
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN");
    const entry = db.prepare(
      "INSERT INTO history(id,status,refined_text,duration,created_at) VALUES(?, 'completed', ?, 12, ?)",
    );
    const call = db.prepare(
      "INSERT INTO model_calls(audio_id,purpose,provider,model,input_tokens,audio_tokens,cached_tokens,output_tokens,thinking_tokens,cost_usd,latency_ms,created_at) VALUES(?, 'dictation','local','sensevoice-small-q8',0,0,0,0,0,0,180,?)",
    );
    for (let i = 0; i < size; i++) {
      const date = new Date(now.getTime() - 900_000 * i).toISOString();
      entry.run(String(i), "请用 Ohaa 记录项目会议。下午三点再看测试结果。".repeat(3), date);
      call.run(String(i), date);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  // 保留优化前的同步 SQLite 聚合，既测调度开销也检查本机日历分桶的等价性。
  const legacyDb = new DatabaseSync(file, { readOnly: true });
  let original;
  try {
    const slots = legacyDb.prepare(`SELECT strftime(:format, created_at, 'localtime') AS slot,
      provider, model, coalesce(sum(cost_usd), 0) AS costUsd
      FROM model_calls WHERE created_at >= :since
      GROUP BY slot, provider, model ORDER BY slot, provider, model`);
    const legacy = {
      ...history,
      usageOverTime({ since = "", unit }) {
        return slots.all({ since, format: unit === "hour" ? "%Y-%m-%d %H" : "%Y-%m-%d" });
      },
    };
    original = await measure(() => ({
      usage: usageReport(legacy, { now }),
      insights: insights(history.dictations({ kinds: SPOKEN_ACTIONS }), { now }),
    }));
  } finally {
    legacyDb.close();
  }
  const cold = await measure(reader.dashboard);
  assert.deepEqual(cold.result, original.result);
  const cached = await measure(reader.dashboard);
  assert.equal(cold.result, cached.result);
  const search = await measure(() => reader.page({ query: "no match" }));
  assert.equal(search.result.rows.length, 0);
  console.log(
    JSON.stringify(
      {
        entries: size,
        calls: size,
        equal: true,
        timingsMs: Object.fromEntries(
          Object.entries({ original, cold, cached, search }).map(([name, { elapsed, maxGap }]) => [
            name,
            { elapsed, maxGap },
          ]),
        ),
      },
      null,
      2,
    ),
  );
} finally {
  await reader.close();
  history.close();
  rmSync(dir, { recursive: true, force: true });
}
