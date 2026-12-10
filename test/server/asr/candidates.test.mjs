import assert from "node:assert/strict";
import { test } from "node:test";
import { replayRecording } from "../../../scripts/eval/replay.mjs";
import { ECHO_ONLY_RETRY, recognizeCandidates } from "../../../src/server/asr/candidates.mjs";
import { createLocalRefiner } from "../../../src/server/refine/local.mjs";
import { dictate } from "../../../src/server/tasks/dictate/index.mjs";
import { vocabularySupport } from "../../../src/vocabulary/support.mjs";

const vocabulary = ["Claude Code", "GitHub Actions", "Code Review", "Qwen ASR", "Terminal", "DeepSeek"];
const support = vocabularySupport("hotwords");
const echo = vocabulary.join("，");
const short = new Float32Array(16_000).fill(0.02);
const options = { vocabulary, support, retry: true };

function fake(first, second) {
  const calls = [];
  return {
    calls,
    async transcribe(samples, options) {
      calls.push({ samples, vocabulary: options.vocabulary });
      if (calls.length === 1) return { text: first };
      if (second instanceof Error) throw second;
      return { text: second };
    },
  };
}

test("评测用的是产品同一个候选入口，只复听一次并复用 PCM", async () => {
  const engine = fake(echo, "好的");
  const result = await replayRecording(engine, Buffer.from("stub"), options, async () => short);
  assert.equal(result.text, "好的");
  assert.equal(result.candidate.risk, "ordered_vocabulary_echo");
  assert.equal(result.candidate.selection, "second");
  assert.deepEqual(engine.calls, [
    { samples: short, vocabulary },
    { samples: short, vocabulary: [] },
  ]);
  const old = fake(echo, "好的");
  assert.equal(
    (await replayRecording(old, Buffer.from("stub"), { ...options, retry: false }, async () => short)).text,
    echo,
  );
  assert.equal(old.calls.length, 1);
});

test("正常听写和长句列举维持首轮，无词典及不支持词典也不复听", async () => {
  for (const [audio, first, opts] of [
    [short, "打开 GitHub Actions", options],
    [new Float32Array(16_000 * 8), echo, options],
    [short, echo, { ...options, support: null }],
    [short, echo, { ...options, vocabulary: [] }],
    [new Float32Array(16_000), "", options],
  ]) {
    const engine = fake(first, "第二候选");
    assert.equal((await recognizeCandidates(engine, audio, opts)).text, first);
    assert.equal(engine.calls.length, 1);
  }
});

test("仅词典复述策略保留原来的复听选择，空白和密集短文只转写一次", async () => {
  const echoOnly = { ...options, retry: ECHO_ONLY_RETRY };
  const engine = fake(echo, "好的");
  const recovered = await replayRecording(engine, Buffer.alloc(0), echoOnly, async () => short);
  assert.equal(recovered.text, "好的");
  assert.equal(recovered.candidate.risk, "ordered_vocabulary_echo");
  assert.equal(recovered.candidate.selection, "second");
  assert.equal(engine.calls.length, 2);

  for (const [first, originalRisk] of [
    ["", "signal_without_text"],
    ["请把这一整段没有涉及任何专有名称的测试文字保留", "dense_short_text"],
  ]) {
    const broad = fake(first, "其他文字");
    assert.equal((await recognizeCandidates(broad, short, options)).diagnostic.risk, originalRisk);
    assert.equal(broad.calls.length, 2);
    const narrowed = fake(first, "其他文字");
    assert.deepEqual(await recognizeCandidates(narrowed, short, echoOnly), { text: first });
    assert.equal(narrowed.calls.length, 1);
  }
});

test("模糊结果等待恢复、可靠首轮在二次失败或没时间时保留", async () => {
  const engine = fake(echo, new Error("worker"));
  const result = await recognizeCandidates(engine, short, options);
  assert.equal(result.reason, "transcript_suspect");
  assert.equal(result.recovery, echo);
  assert.equal(result.diagnostic.status, "failed");
  const dense = "请把这一整段没有涉及任何专有名称的测试文字保留";
  const reliable = fake(dense, new Error("worker"));
  assert.equal((await recognizeCandidates(reliable, short, options)).text, dense);
  const late = fake(echo, "候选");
  assert.equal(
    (await recognizeCandidates(late, short, { ...options, deadline: performance.now() })).diagnostic.status,
    "deadline",
  );
  assert.equal(late.calls.length, 1);
});

test("取消复听立即退回，不等待运行库；正常选择只调用一次整理和记账", async () => {
  const controller = new AbortController();
  let called = 0;
  const pending = {
    async transcribe() {
      if (++called === 1) return { text: echo };
      controller.abort();
      return new Promise(() => {});
    },
  };
  await assert.rejects(recognizeCandidates(pending, short, { ...options, signal: controller.signal }), {
    name: "AbortError",
  });

  let polishes = 0;
  let records = 0;
  const engine = fake(echo, "好的");
  const refiner = createLocalRefiner({
    model: "qwen3-asr-0.6b-q8",
    retry: true,
    transcriber: engine,
    decode: async () => short,
    polisher: {
      polish: async (text) => {
        polishes++;
        return { text, source: null };
      },
    },
    onCall: () => {
      records++;
    },
    log: { info() {}, error() {} },
  });
  assert.equal((await refiner.refine(Buffer.alloc(0), { task: dictate.bind(), vocabulary })).text, "好的");
  assert.equal(polishes, 1);
  assert.equal(records, 1);
});
