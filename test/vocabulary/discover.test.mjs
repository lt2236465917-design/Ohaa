import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createVocabularyWatch } from "../../src/app/vocabulary-watch.mjs";
import { openVocabulary } from "../../src/storage/vocabulary.mjs";
import { correctedChinese, correctedName, discoverTerms } from "../../src/vocabulary/discover.mjs";

function dictionary(t) {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-learning-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "vocabulary.json");
  return { file, vocab: openVocabulary(file) };
}

test("独立听写提取中英专名，过滤普通话语、地址、凭据和同句重复", () => {
  assert.deepEqual(discoverTerms("先用 Claude Code，再开 GitHub，回到 GitHub。"), ["Claude Code", "GitHub"]);
  assert.deepEqual(discoverTerms("我们在飞书里讨论「星河计划」，请联系张晓宁确认"), ["飞书", "星河计划", "张晓宁"]);
  assert.deepEqual(discoverTerms("用飞书多维表格记录这个月的订单"), ["飞书多维表格"]);
  assert.deepEqual(discoverTerms("最近常用 typeless 这个产品"), ["typeless"]);
  for (const text of [
    "我在手机上看了，明天在公司里聊。",
    "We can do that on Monday.",
    "访问 https://GitHub.com/SomeRepo 或发邮件到 SomePerson@FooBar.com",
    "密码是 SecretName",
  ]) {
    assert.deepEqual(discoverTerms(text), []);
  }
  assert.equal(correctedName("用 Claude 开会", "用 Claude 开会讨论 GitHub"), null);
  assert.equal(correctedName("今天开会", "我们明天开会讨论 GitHub"), null);
  assert.equal(correctedChinese("用飞叔开会", "用飞书开会", "书开"), "飞书");
});

test("跨重启累积，自动词排在手动词后面，删除或改名后不会学回来", (t) => {
  const { file, vocab } = dictionary(t);
  vocab.add("手动词");
  assert.equal(vocab.observe(["GitHub", "GitHub"]), 0);
  assert.equal(openVocabulary(file).observe(["GitHub"]), 0);
  assert.equal(vocab.observe(["GitHub"]), 1);
  assert.deepEqual(vocab.terms(), ["手动词", "GitHub"]);
  assert.deepEqual(vocab.learning(), { enabled: true, learned: ["GitHub"] });
  openVocabulary(file).remove(["github"]);
  assert.equal(vocab.observe(["GitHub"], 3), 0);
  assert.doesNotMatch(readFileSync(file, "utf8"), /github/i);
  vocab.add("GitHub");
  vocab.observe(["Github"], 3);
  assert.ok(vocab.terms().includes("GitHub"));
  vocab.update("GitHub", "GitHub Desktop");
  assert.equal(vocab.observe(["GitHub"], 3), 0);
  vocab.observe(["飞书"], 2);
  vocab.enableLearning(false);
  assert.equal(openVocabulary(file).observe(["飞书"], 3), 0);
  vocab.enableLearning(true);
  assert.equal(vocab.observe(["飞书"], 2), 0);
  assert.equal(vocab.observe(["飞书"], 2), 1);
  vocab.observe(["Openai"], 3);
  vocab.observe(["OpenAI"], 3);
  assert.ok(vocab.learning().learned.includes("OpenAI"));
  assert.ok(!vocab.terms().includes("Openai"));
});

test("粘贴观察到词典：核实过的纠正优先；未修改的原文每次只计一次", async (t) => {
  const { vocab, file } = dictionary(t);
  async function paste(text, samples, { verified = true, learn = true } = {}) {
    let index = 0;
    const watch = createVocabularyWatch({
      readField: async () => ({ fieldId: "f", ...samples[Math.min(index++, samples.length - 1)] }),
      secure: () => false,
      known: () => false,
      offer: () => {},
      observe: (terms, score) => {
        vocab.observe(terms, score);
        return true;
      },
      sleep: async () => {},
      log: {
        info() {},
        warn() {},
        error(error) {
          assert.fail(error);
        },
      },
    });
    const anchor = verified ? { before: "前", after: "后", fieldId: "f" } : null;
    watch.pasted(text, anchor, { learn });
    await new Promise((resolve) => setImmediate(resolve));
    watch.nextSession();
  }
  await paste("Cloud Code", [{ text: "前Cloud Code后" }, { text: "前Claude Code后" }]);
  assert.deepEqual(vocab.terms(), ["Claude Code"]);
  assert.doesNotMatch(readFileSync(file, "utf8"), /Cloud Code/);
  for (let n = 0; n < 2; n++)
    await paste("请把买点做一下", [{ text: "前请把买点做一下后" }, { text: "前请把埋点做一下后" }]);
  assert.deepEqual(vocab.terms(), ["Claude Code", "埋点"]);
  for (let n = 0; n < 3; n++) await paste("用 GitHub", [{ reason: "unsupported" }]);
  assert.deepEqual(vocab.terms(), ["Claude Code", "埋点", "GitHub"]);
  for (const reason of ["secure", "skipped"]) {
    await paste("用 NeverLearn", [{ reason }]);
  }
  await paste("用 NeverLearn", [{ reason: "unsupported" }], { learn: false });
  await paste("Cloud Studio", [{ text: "前Cloud Studio后" }, { text: "前Claude Studio后" }], { verified: false });
  assert.doesNotMatch(readFileSync(file, "utf8"), /NeverLearn|Cloud Studio|Claude Studio/);
});
