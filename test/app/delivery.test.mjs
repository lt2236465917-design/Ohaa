import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createDelivery } from "../../src/app/delivery.mjs";
import { createTranslator } from "../../src/i18n/index.mjs";

// 按 macOS 的说法查（⌘V）；Windows 的说法在 i18n 的测试里查
const zh = createTranslator("zh-CN", "darwin");

const AUDIO_ID = "0b6f1c1e-5a44-4f0e-9d0b-2f9f3a1c7e55";
const audio = () => Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 7]).buffer;

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ohaa-delivery-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(paste = async () => ({ ok: true, reason: null }), add = (rows, row) => rows.push(row), saveRecordings) {
  const rows = [];
  const pasted = [];
  const clipboard = [];
  const delivery = createDelivery({
    recordingsDir: join(dir, "Recordings"),
    saveRecordings,
    history: { add: (row) => add(rows, row) },
    paste: (text) => {
      pasted.push(text);
      return paste(text);
    },
    writeClipboard: (text) => clipboard.push(text),
    log: { warn() {}, error() {} },
    now: () => new Date("2026-10-13T08:00:00.000Z"),
  });
  return { delivery, rows, pasted, clipboard };
}

const payload = (overrides = {}) => ({
  audioId: AUDIO_ID,
  text: "我们后天开会。",
  durationSeconds: 4.2,
  audio: audio(),
  ...overrides,
});

test("成品：存录音、记历史、贴出去", async () => {
  const { delivery, rows, pasted } = setup();
  assert.deepEqual(await delivery.completed(payload()), { notice: null });

  // 历史里只记文件名：家目录搬了家也对得上
  assert.deepEqual([...readFileSync(join(dir, "Recordings", `${AUDIO_ID}.webm`))], [0x1a, 0x45, 0xdf, 0xa3, 7]);
  assert.deepEqual(rows, [
    {
      id: AUDIO_ID,
      kind: "dictate",
      sourceText: null,
      outputLanguage: null,
      status: "completed",
      refinedText: "我们后天开会。",
      error: null,
      duration: 4.2,
      audioFile: `${AUDIO_ID}.webm`,
      createdAt: "2026-10-13T08:00:00.000Z",
    },
  ]);
  assert.deepEqual(pasted, ["我们后天开会。"]);
});

test("同一个录音只交付一次并保留第一份附件；写入历史失败会清理新附件", async () => {
  const { delivery, rows, pasted } = setup();
  await delivery.completed(payload());
  await assert.rejects(delivery.completed(payload({ text: "重复结果", audio: Uint8Array.of(99).buffer })), {
    code: "EEXIST",
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(pasted, [payload().text]);
  const file = join(dir, "Recordings", `${AUDIO_ID}.webm`);
  assert.deepEqual(readFileSync(file), Buffer.from(audio()));
  const failed = setup(undefined, () => {
    throw new Error("保存失败");
  }).delivery;
  const audioId = "09ef8c6f-f96a-455b-a881-37840c102047";
  await assert.rejects(failed.completed(payload({ audioId })), /保存失败/);
  assert.equal(existsSync(join(dir, "Recordings", `${audioId}.webm`)), false);
});

test("没有听到声音：记历史但不去贴", async () => {
  const { delivery, rows, pasted } = setup();
  const { notice: silent } = await delivery.completed(payload({ text: "" }));
  assert.equal(zh.text(silent), "没有听到声音");
  assert.equal(rows.length, 1);
  assert.deepEqual(pasted, []);
});

test("关闭录音保留后，成功、翻译、失败都不建录音文件，开关不动原来的录音", async () => {
  let keep = false;
  const { delivery, rows, pasted } = setup(undefined, undefined, () => keep);
  await delivery.completed(payload({ saveRecordings: true }));
  await delivery.completed(payload({ kind: "translate", sourceText: "test", outputLanguage: "en", text: "test" }));
  delivery.failed(payload({ error: "failed" }));
  assert.deepEqual(
    rows.map((row) => row.audioFile),
    [null, null, null],
  );
  assert.deepEqual(pasted, [payload().text, "test"]);
  assert.equal(existsSync(join(dir, "Recordings")), false);
  keep = true;
  await delivery.completed(payload());
  keep = false;
  delivery.failed(payload({ error: "failed" }));
  assert.equal(rows.at(-1).audioFile, null);
  assert.deepEqual(readdirSync(join(dir, "Recordings")), [`${AUDIO_ID}.webm`]);
});

test("没有辅助功能权限：提示用户自己粘贴", async () => {
  const { delivery, clipboard } = setup(async () => ({ ok: false, reason: "not_trusted" }));
  const { notice } = await delivery.completed(payload());
  assert.match(zh.text(notice), /没有辅助功能权限.*⌘V/);
  // 这种情况小帮手自己已经写过剪贴板，这里不重复写
  assert.deepEqual(clipboard, []);
});

test("Windows 上目标窗口是管理员身份的：小帮手没按 Ctrl+V，文字留在剪贴板里，提示用户自己粘贴", async () => {
  const { delivery, clipboard } = setup(async () => ({ ok: false, reason: "elevated" }));
  const { notice } = await delivery.completed(payload());
  assert.match(zh.text(notice), /管理员身份.*Ctrl\+V/);
  assert.deepEqual(clipboard, []);
});

test("Windows 上小帮手没能把文字写进剪贴板（clipboard）：这里再放一次，提示自己粘贴，不提辅助功能", async () => {
  const win = createTranslator("zh-CN", "win32");
  const { delivery, clipboard } = setup(async () => ({ ok: false, reason: "clipboard" }));
  const { notice } = await delivery.completed(payload());
  assert.equal(win.text(notice), "没能自动粘贴：文字已复制，按 Ctrl+V 粘贴");
  assert.deepEqual(clipboard, ["我们后天开会。"]);
});

test("Windows 上模拟按键没成（send_input）：文字已在剪贴板里，提示自己粘贴，不提辅助功能", async () => {
  const win = createTranslator("zh-CN", "win32");
  const { delivery, clipboard } = setup(async () => ({ ok: false, reason: "send_input" }));
  const { notice } = await delivery.completed(payload());
  assert.equal(win.text(notice), "没能自动粘贴：文字已复制，按 Ctrl+V 粘贴");
  assert.deepEqual(clipboard, []);
});

test("粘贴出错：文字放进剪贴板，历史照样记上", async () => {
  const { delivery, rows, clipboard } = setup(async () => {
    throw new Error("原生小帮手退出了");
  });
  const { notice } = await delivery.completed(payload());
  assert.match(zh.text(notice), /没能自动粘贴.*⌘V/);
  assert.deepEqual(clipboard, ["我们后天开会。"]);
  assert.equal(rows.length, 1);
});

test("语音翻译：贴的是译文，原文和目标语言只进历史", async () => {
  const { delivery, rows, pasted } = setup();
  const translated = payload({
    kind: "translate",
    text: "Let's meet the day after tomorrow.",
    sourceText: "我们后天开会。",
    outputLanguage: "en",
  });
  assert.deepEqual(await delivery.completed(translated), { notice: null });
  assert.deepEqual(pasted, ["Let's meet the day after tomorrow."]);
  assert.deepEqual(
    [rows[0].kind, rows[0].refinedText, rows[0].sourceText, rows[0].outputLanguage],
    ["translate", "Let's meet the day after tomorrow.", "我们后天开会。", "en"],
  );
  // 翻译失败的也记是哪个功能
  delivery.failed({ ...translated, audioId: "1b6f1c1e-5a44-4f0e-9d0b-2f9f3a1c7e55", error: "超时", sourceText: null });
  assert.deepEqual([rows[1].kind, rows[1].status, rows[1].outputLanguage], ["translate", "failed", "en"]);
});

test("失败的听写：录音和原因都留下", () => {
  const { delivery, rows, pasted } = setup();
  delivery.failed({ audioId: AUDIO_ID, error: "等了 20 秒没有等到成品", durationSeconds: 9, audio: audio() });
  assert.equal(rows[0].status, "failed");
  assert.equal(rows[0].refinedText, "");
  assert.equal(rows[0].error, "等了 20 秒没有等到成品");
  assert.ok(existsSync(join(dir, "Recordings", rows[0].audioFile)));
  assert.deepEqual(pasted, []);
});

test("录音是某个缓冲区里的一段时，只存那一段", async () => {
  const { delivery, rows } = setup();
  const whole = Uint8Array.from([9, 9, 0x1a, 0x45, 9]);
  await delivery.completed(payload({ audio: whole.subarray(2, 4) }));
  assert.deepEqual([...readFileSync(join(dir, "Recordings", rows[0].audioFile))], [0x1a, 0x45]);
});

test("来自页面的参数不合格时拒绝，不落任何文件", async () => {
  const { delivery, rows } = setup();
  const bad = [
    payload({ audioId: "../../etc/passwd" }),
    payload({ audioId: `${AUDIO_ID}/x` }),
    payload({ durationSeconds: Number.NaN }),
    payload({ audio: "不是二进制" }),
    payload({ text: 42 }),
    // 不是说话的功能、不认识的语言、原文不是字
    payload({ kind: "cancel" }),
    payload({ kind: "nope" }),
    payload({ kind: "translate", outputLanguage: "klingon" }),
    payload({ kind: "translate", sourceText: 42 }),
  ];
  for (const item of bad) await assert.rejects(delivery.completed(item), TypeError);
  assert.throws(() => delivery.failed(payload({ error: undefined })), TypeError);
  assert.deepEqual(rows, []);
  assert.equal(existsSync(join(dir, "Recordings")) ? readdirSync(join(dir, "Recordings")).length : 0, 0);
});
