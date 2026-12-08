// NumberFlow 的 format 选项写出来，必须和 formatCount / formatUsd 一字不差：
// 页面上数字动起来前后是同一个写法，不能动画放完字变了。
// 美元那组按组件真实用法测：value 先经 usdValue 圆整（0.995 的浮点临界 Intl 和 toFixed 判得不一样）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNT_FORMAT, usdFormat, usdValue } from "../../../src/renderer/hub-ui/src/lib/number-flow-format.js";
import { formatCount, formatUsd } from "../../../src/usage/format.mjs";

const intl = (options) => new Intl.NumberFormat("en", options);

test("COUNT_FORMAT 和 formatCount 一致", () => {
  for (const count of [0, 1, 999, 1000, 1390, 21_300, 999_600, 6_020_000, 1.2e9]) {
    assert.equal(intl(COUNT_FORMAT).format(count), formatCount(count), `count=${count}`);
  }
});

test("usdFormat + usdValue 和 formatUsd 一致", () => {
  for (const usd of [0.0011, 0.0123, 0.5, 0.994, 0.995, 1, 12.345, 1234.5]) {
    assert.equal(intl(usdFormat(usd)).format(usdValue(usd)), formatUsd(usd), `usd=${usd}`);
  }
});

test("usdFormat：显示不了的值返回 null，退回 formatUsd", () => {
  for (const usd of [0, 0.00001, 0.000099]) {
    assert.equal(usdFormat(usd), null, `usd=${usd}`);
  }
});
