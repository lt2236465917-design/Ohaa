import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createKeyManager } from "../../src/app/keys/key-manager.mjs";
import { createTranslator as i18n } from "../../src/i18n/index.mjs";
import { findLanguage } from "../../src/languages.mjs";
import { encodeWav } from "../../src/server/audio/pcm.mjs";
import { createChatClient } from "../../src/server/chat/client.mjs";
import { loopbackUrl, parseChatChoice } from "../../src/server/chat/vendors.mjs";
import { loadConfig } from "../../src/server/config.mjs";
import { createTranslator } from "../../src/server/lookup/translator.mjs";
import { keyVendorOf } from "../../src/server/modes.mjs";
import { AUDIO_TYPES, createClient } from "../../src/server/providers/minicpm-o.mjs";
import { createPolisher } from "../../src/server/refine/polisher.mjs";
import { findTask } from "../../src/server/tasks/index.mjs";
import { lookupOf, patchSettings, resolveSettings } from "../../src/storage/settings.mjs";

const log = { info() {}, warn() {}, error() {} };
async function mockService(t, variable) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(body) });
    res.end(
      JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: "<think>one\ntwo</think> <think>three</think>Hello" } }],
        usage: { prompt_tokens: 9, completion_tokens: 5 },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previous = process.env[variable];
  process.env[variable] = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  t.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
    server.close();
  });
  return { calls, server };
}

test("MiniCPM5 两个型号共用免密钥客户端，整理、语音翻译与划词都过滤思考并按零元记账", async (t) => {
  const { calls } = await mockService(t, "OHAA_MINICPM_URL");
  const choice = parseChatChoice("minicpm");
  const options = await createChatClient({ choice });
  const records = [];
  const polisher = createPolisher({ ...options, log, onCall: (r) => records.push(r) });
  await polisher.warmUp();
  assert.equal(
    (await polisher.polish("你好", { task: findTask("translate").bind({ output_language: "en" }) })).text,
    "Hello",
  );
  const settings = patchSettings(resolveSettings({ env: {}, file: "/nonexistent/settings.json" }), {
    "lookup.model": "minicpm/minicpm5-2b",
  });
  const translator = createTranslator({
    ...(await createChatClient(lookupOf(settings))),
    log,
    onCall: (r) => records.push(r),
  });
  assert.equal((await translator.translate("你好", { language: findLanguage("en"), lookupId: "test" })).text, "Hello");
  assert.deepEqual(
    calls.map((c) => c.model),
    ["minicpm5-15b-a2.5b", "minicpm5-15b-a2.5b", "minicpm5-2b"],
  );
  for (const c of calls) {
    assert.equal(c.auth, "Bearer local");
    assert.equal(c.url, "/v1/chat/completions");
    assert.equal(c.chat_template_kwargs.enable_thinking, false);
  }
  assert.deepEqual(
    records.map((r) => r.costUsd),
    [0, 0, 0],
  );
});

test("MiniCPM-o 4.5 用静音检查，实际请求带 WAV 和提醒，离线时提示启动本机服务", async (t) => {
  const { calls, server } = await mockService(t, "OHAA_MINICPM_O_URL");
  const client = createClient();
  assert.deepEqual(AUDIO_TYPES, ["audio/wav"]);
  assert.equal((await client.ping({})).usage.costUsd, 0);
  const audio = encodeWav(new Float32Array([0, 0.4]), 16000);
  const result = await client.generate({ audio, mimeType: "audio/wav", systemPrompt: "system", reminder: "reminder" });
  assert.equal(result.text, "Hello");
  assert.equal(result.usage.costUsd, 0);
  assert.equal(result.usage.inputTokens, 9);
  assert.equal(calls.length, 2);
  assert.equal(Buffer.from(calls[0].messages[0].content[0].input_audio.data, "base64").toString("ascii", 0, 4), "RIFF");
  assert.equal(calls[1].auth, "Bearer local");
  assert.equal(calls[1].model, "minicpm-o-4.5");
  assert.equal(calls[1].url, "/v1/chat/completions");
  assert.deepEqual(calls[1].messages[1].content, [
    { type: "input_audio", input_audio: { data: audio.toString("base64"), format: "wav" } },
    { type: "text", text: "reminder" },
  ]);
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(
    client.ping({}),
    (e) => e.kind === "unavailable" && /llama.cpp-omni/.test(i18n("zh-CN").text(e.problem)),
  );
});

test("本机地址拒绝外网、非 HTTP、凭据及重定向", async () => {
  for (const url of [
    "https://example.org",
    "ftp://localhost",
    "http://user:pass@localhost",
    "http://127.0.0.1.example.org",
  ])
    assert.throws(() => loopbackUrl(url));
  assert.equal(loopbackUrl("https://[::1]:9999/v1/"), "https://[::1]:9999/v1");
  let redirect;
  const { client } = await createChatClient({
    choice: parseChatChoice("minicpm"),
    fetch: async (_, init) => {
      redirect = init.redirect;
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    client.ping({}),
    (e) => e.kind === "unavailable" && /llama-server/.test(i18n("zh-CN").text(e.problem)),
  );
  assert.equal(redirect, "error");
});

test("本机厂商启动、换路线、检查、划词均不读密钥，混用云端转文字仍须云端密钥", async () => {
  const native = loadConfig({ OHAA_MODEL: "minicpm-o" });
  const local = loadConfig({ OHAA_MODE: "local", OHAA_POLISH: "minicpm" });
  assert.equal(native.apiKey, "local");
  assert.equal(local.apiKey, "local");
  assert.throws(
    () => loadConfig({ OHAA_MODE: "local", OHAA_POLISH: "minicpm", OHAA_TRANSCRIBER: "bailian/qwen3-asr-flash" }),
    /BAILIAN_API_KEY/,
  );
  const service = {
    route: native.route,
    setRoute(route) {
      this.route = route;
    },
    async useKey(key) {
      assert.equal(key, "local");
      return { verified: true };
    },
    async probe({ apiKey }) {
      assert.equal(apiKey, "local");
    },
  };
  const keys = createKeyManager({
    service,
    provider: keyVendorOf(native.route),
    env: {},
    keyStores: {},
    log,
    onChange() {},
  });
  assert.equal((await keys.loadAtStartup()).state, "ready");
  assert.equal(keys.keyOf("minicpm").apiKey, "local");
  assert.equal((await keys.switchRoute(local.route).settled).state, "ready");
  assert.equal((await keys.check(native.route)).ok, true);
});
