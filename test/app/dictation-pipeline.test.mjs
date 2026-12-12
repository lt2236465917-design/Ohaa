import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createDelivery } from "../../src/app/delivery.mjs";
import { VoiceSocket } from "../../src/renderer/bar/voice-socket.mjs";
import { createLocalRefiner } from "../../src/server/refine/local.mjs";
import { createPolisher } from "../../src/server/refine/polisher.mjs";
import { startServer, WS_PATH } from "../../src/server/server.mjs";
import { NO_SPEECH_MARK } from "../../src/server/tasks/dictate/prompt.mjs";

const audio = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 7]);
const log = { info() {}, warn() {}, error() {} };

async function setup(t, state) {
  const history = [];
  const pasted = [];
  const dir = mkdtempSync(`${tmpdir()}/ohaa-results-`);
  const delivery = createDelivery({
    recordingsDir: dir,
    history: { add: (record) => history.push(record) },
    paste: async (text) => {
      pasted.push(text);
      return { ok: true };
    },
    writeClipboard: () => assert.fail("本流程不能代用户改剪贴板"),
    log,
  });
  const polisher = createPolisher({
    endpoint: { id: "mock", name: "Mock" },
    timeoutMs: 25,
    log,
    client: { complete: ({ signal }) => state.complete(signal) },
  });
  const refiner = createLocalRefiner({
    log,
    polisher,
    decode: async () => new Float32Array(16_000),
    transcriber: { transcribe: async () => ({ text: state.transcript }) },
  });
  const server = await startServer({ port: 0, log, refiner });
  const voice = new VoiceSocket(`ws://127.0.0.1:${server.port}${WS_PATH}`);
  t.after(async () => {
    voice.close();
    await server.close();
    rmSync(dir, { force: true, recursive: true });
  });
  async function speak(options = {}, begin) {
    const audioId = randomUUID();
    await voice.begin(audioId, begin);
    voice.sendChunk(new Blob([audio]));
    const recorded = { audioId, audio, durationSeconds: 1 };
    return { recorded, result: voice.finish({ ...recorded, ...options }) };
  }
  return { speak, voice, delivery, pasted, history };
}

test("正常、无内容标记、空回复、清洗为空和空转写分别进入交付", async (t) => {
  const state = {};
  const { speak, delivery, pasted, history } = await setup(t, state);
  const examples = [
    ["Codex帮我检查", "Codex帮我检查。", "Codex帮我检查", null],
    ["API", NO_SPEECH_MARK, "API", null],
    ["嗯", NO_SPEECH_MARK, "", "polisherNoContent"],
    ["呃", "", "", "polisherEmpty"],
    ["啊", "。", "", "cleanedEmpty"],
    ["", "不会整理这一条", "", "unrecognized"],
  ];
  for (const [transcript, reply, text, expectedNotice] of examples) {
    state.transcript = transcript;
    state.complete = async () => {
      assert.notEqual(transcript, "");
      return { text: reply };
    };
    const { recorded, result } = await speak();
    const recognized = await result;
    assert.equal(recognized.text, text);
    assert.equal(recognized.source, null);
    const { notice } = await delivery.completed({ ...recorded, text, reason: recognized.reason });
    assert.equal(notice?.key ?? null, expectedNotice ? `delivery.${expectedNotice}` : null);
    if (!text && transcript) assert.equal(recognized.recovery, transcript);
  }
  assert.deepEqual(pasted, ["Codex帮我检查", "API"]);
  assert.deepEqual(
    history.map((row) => row.refinedText),
    examples.map((example) => example[2]),
  );
  assert.ok(history.every((row) => row.sourceText === null));
});

test("整理超时与断网保留失败，取消的旧请求不会交付或干扰下一条", async (t) => {
  const state = { transcript: "请检查" };
  const { speak, voice, delivery, pasted, history } = await setup(t, state);
  const recovered = [];
  const options = { onFallback: (text) => recovered.push(text) };
  for (const complete of [
    (signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    async () => {
      throw new TypeError("simulated network failure");
    },
  ]) {
    state.complete = complete;
    const { recorded, result } = await speak(options);
    await assert.rejects(result, { name: "LocalizedError" });
    delivery.failed({ ...recorded, error: "模拟服务失败" });
  }
  let entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  let release;
  state.complete = () =>
    new Promise((resolve) => {
      release = resolve;
      entered();
    });
  const { result } = await speak(options);
  await started;
  voice.close();
  await assert.rejects(result, { name: "AbortError" });
  release({ text: "旧会话的结果" });

  state.complete = async () => ({ text: "下一条" });
  const next = await speak(options);
  await delivery.completed({ ...next.recorded, ...(await next.result) });
  assert.deepEqual(pasted, ["下一条"]);
  assert.deepEqual(recovered, ["请检查", "请检查"]);
  assert.equal(JSON.stringify(history).includes("请检查"), false);
  assert.deepEqual(
    history.map((row) => row.status),
    ["failed", "failed", "completed"],
  );
});

test("客户端先超时仍能取回完整转文字，跟随字形，语音翻译不给原文恢复入口", async (t) => {
  const state = {
    transcript: "  每天学习  ",
    complete: () => new Promise(() => {}),
  };
  const { speak, pasted, history } = await setup(t, state);
  const recovered = [];
  // 这里测的是已拿到第一步结果、第二步一直不返回的情况。并跑整套用例时，
  // 首次构建繁体转换表也可能超过 120 ms，要留足第一步和回环消息的时间。
  const options = { timeoutMs: 1_000, onFallback: (text) => recovered.push(text) };
  const { result } = await speak(options, {
    parameters: { output_script: "traditional-tw" },
    configMode: "transcript",
  });
  await assert.rejects(result, (error) => error.problem?.key === "voice.timeout");
  assert.deepEqual(recovered, ["每天學習"]);
  state.complete = async () => {
    throw new Error("offline");
  };
  const translation = await speak(options, {
    mode: "voice_translation",
    configMode: "translation",
    parameters: { output_language: "en" },
  });
  await assert.rejects(translation.result);
  assert.deepEqual(recovered, ["每天學習"]);
  assert.deepEqual(pasted, []);
  assert.deepEqual(history, []);
});
