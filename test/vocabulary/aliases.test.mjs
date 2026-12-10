import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { replayRecording } from "../../scripts/eval/replay.mjs";
import { createLocalRefiner } from "../../src/server/refine/local.mjs";
import { dictate } from "../../src/server/tasks/dictate/index.mjs";
import { openCorrections, openVocabulary } from "../../src/storage/vocabulary.mjs";
import { applyAliases } from "../../src/vocabulary/aliases.mjs";
import { vocabularySupport } from "../../src/vocabulary/support.mjs";

const alias = { from: "Cloud Code", to: "Claude Code" };

test("个人词只匹配有依据的名称，普通英文、片段、冲突和停用保留原文", () => {
  const aliases = [alias, { from: "Cloud", to: "Claude" }, { from: "prompt", to: "PromptKit" }];
  assert.equal(
    applyAliases("Cloud Code 和 Cloud 服务，prompt，Cloud Codes", aliases),
    "Claude Code 和 Cloud 服务，prompt，Cloud Codes",
  );
  assert.equal(applyAliases("ClaſsSDK ClassSDK", [{ from: "ClassSDK", to: "Class SDK" }]), "ClaſsSDK Class SDK");
  assert.equal(applyAliases("Cloud Code.", [...aliases, { ...alias, to: "Another Code" }]), "Cloud Code.");
  assert.equal(applyAliases("Cloud Code", [{ ...alias, enabled: false }]), "Cloud Code");
  assert.equal(
    applyAliases("打开 Github、ACME-1、Qwen ASR SDK、C++。", [
      { from: "Github", to: "GitHub" },
      { from: "ACME-1", to: "ACME-2" },
      { from: "Qwen ASR SDK", to: "Qwen-ASR SDK" },
      { from: "C++", to: "C#" },
    ]),
    "打开 GitHub、ACME-2、Qwen-ASR SDK、C#。",
  );
});

test("旧词典兼容，别名默认关闭，确认、停用、删除独立于普通词", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-aliases-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, "vocabulary.json");
  writeFileSync(file, JSON.stringify({ terms: [alias.to] }));
  const correctionsFile = join(dir, "vocabulary-aliases.json");
  const vocabulary = openVocabulary(file);
  const store = openCorrections(correctionsFile, { vocabulary });
  assert.deepEqual(store.settings(), { aliases: [], enabled: false });
  assert.equal(openCorrections(correctionsFile, { vocabulary, defaultEnabled: true }).settings().enabled, true);
  writeFileSync(file, JSON.stringify({ terms: [alias.to], aliases: [alias], aliasEnabled: true }));
  store.migrate();
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { terms: [alias.to] });
  // 模拟 1.0.1 在同一目录里改词典。
  writeFileSync(file, JSON.stringify({ terms: ["GitHub", alias.to] }));
  const reopened = openCorrections(correctionsFile, { vocabulary, defaultEnabled: true });
  assert.deepEqual(reopened.settings(), { aliases: [{ ...alias, enabled: true }], enabled: true });
  if (process.platform !== "win32") assert.equal(statSync(correctionsFile).mode & 0o777, 0o600);
  reopened.change(alias.from, alias.to, false);
  assert.equal(reopened.settings().aliases[0].enabled, false);
  reopened.enable(false);
  reopened.change(alias.from, alias.to, null);
  assert.deepEqual(reopened.settings(), { aliases: [], enabled: false });
  assert.deepEqual(vocabulary.terms(), ["GitHub", alias.to]);
});

test("迁移旧版显式保存过的纠错时保留旧开关语义", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-aliases-legacy-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, "vocabulary.json");
  // 旧版停用时省略 aliasEnabled。Beta 不能把该用户已有的映射重新启用。
  writeFileSync(file, JSON.stringify({ terms: [], aliases: [alias] }));
  const vocabulary = openVocabulary(file);
  const store = openCorrections(join(dir, "vocabulary-aliases.json"), { vocabulary, defaultEnabled: true });
  store.migrate();
  assert.deepEqual(store.settings(), { enabled: false, aliases: [{ ...alias, enabled: true }] });
  assert.equal(vocabulary.legacyCorrections(), null);
});

test("产品只在整理后应用本机映射，评测可独立或叠加开关", async () => {
  const vocabulary = ["GitHub", "C++", "CLI", "JSON", "Qwen", "DeepSeek"];
  const pcm = new Float32Array(16_000).fill(0.04);
  let enabled = true;
  const transcripts = [];
  const seen = [];
  const engine = {
    async transcribe(_samples, options) {
      seen.push(options.vocabulary);
      return { text: "Cloud Code" };
    },
  };
  const refiner = createLocalRefiner({
    transcriber: engine,
    decode: async () => pcm,
    log: { info() {}, error() {} },
    aliases: () => (enabled ? [alias] : []),
    polisher: {
      polish: async (text, options) => {
        transcripts.push({ text, terms: options.vocabulary });
        return { text, source: null };
      },
    },
  });
  assert.equal((await refiner.refine(Buffer.alloc(0), { task: dictate.bind(), vocabulary })).text, "Claude Code");
  assert.deepEqual(transcripts, [{ text: "Cloud Code", terms: vocabulary }]);
  enabled = false;
  assert.equal((await refiner.refine(Buffer.alloc(0), { task: dictate.bind(), vocabulary })).text, "Cloud Code");

  for (const [aliases, retry, dynamic, expected] of [
    [[], false, false, "Cloud Code"],
    [[alias], false, false, "Claude Code"],
    [[alias], false, true, "Claude Code"],
    [[alias], true, true, "Claude Code"],
  ]) {
    const options = { vocabulary, aliases, support: vocabularySupport("hotwords"), retry, dynamic };
    const result = await replayRecording(engine, Buffer.alloc(0), options, async () => pcm);
    assert.equal(result.text, expected);
    assert.deepEqual(seen.at(-1), dynamic ? vocabulary.slice(0, 4) : vocabulary);
  }
});
