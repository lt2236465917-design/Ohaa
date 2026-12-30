import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPriceBook } from "../../src/app/model-plaza.mjs";
import { findLocale } from "../../src/i18n/index.mjs";
import { findModel } from "../../src/models/catalog.mjs";
import { MLX_ASR_LIGHT, MLX_ASR_PRO, MLX_TEXT_LIGHT, MLX_TEXT_PRO } from "../../src/models/mlx.mjs";
import { PRESETS, voicePlansFor } from "../../src/models/presets.mjs";
import { CLOUD_TRANSCRIBERS, cloudTranscriberOf } from "../../src/server/asr/cloud/vendors.mjs";
import { CHAT_VENDORS } from "../../src/server/chat/vendors.mjs";
import { MODES } from "../../src/server/modes.mjs";
import { PROVIDERS } from "../../src/server/providers/index.mjs";
import { MODE_SETTINGS, patchSettings, resolveSettings, routeOf } from "../../src/storage/settings.mjs";
import { estimateTime, monthlyCost } from "../../src/usage/estimate.mjs";

// 推荐组合（src/models/presets.mjs）的规矩：加一个、删一个都只动那张表和两行文案，别的由这里查。
// 哪个组合引用的模型下架了、带了不属于那种方式的设置、算不出月成本、缺了文案，这里点名是哪一个。

const DEFAULT_SETTINGS = resolveSettings({ file: "/nonexistent/settings.json", env: {} });
const routeOfPreset = ({ mode, settings }) => routeOf(patchSettings(DEFAULT_SETTINGS, settings), mode);

/** 清单里有、而且拿真 key 调过（不是未验证）的那一项 */
function listed(registry, vendor, model) {
  return (
    registry.find(({ id }) => id === vendor)?.models.find((entry) => entry.id === model && !entry.unverified) ?? null
  );
}

test("id 不重复；方式是三种之一；带的设置都属于那种方式（模式切换只收这几项）", () => {
  assert.equal(new Set(PRESETS.map(({ id }) => id)).size, PRESETS.length);
  for (const preset of PRESETS) {
    assert.ok(
      MODES.some(({ id }) => id === preset.mode),
      `${preset.id}：不认识的方式 ${preset.mode}`,
    );
    for (const name of Object.keys(preset.settings)) {
      assert.ok(MODE_SETTINGS[preset.mode].includes(name), `${preset.id}：${name} 不属于 ${preset.mode}`);
    }
  }
});

test("方案引用的模型都在清单里且无未验证标记", () => {
  for (const preset of PRESETS) {
    const route = routeOfPreset(preset);
    if (route.mode === "native") {
      assert.ok(listed(PROVIDERS, route.model.provider, route.model.model), `${preset.id}：原生模型不在清单里`);
    } else {
      const cloud = cloudTranscriberOf(route.transcriber);
      assert.ok(
        cloud ? listed(CLOUD_TRANSCRIBERS, cloud.vendor, cloud.model) : findModel(route.transcriber),
        `${preset.id}：转写模型 ${route.transcriber} 不在清单里`,
      );
      if (route.mode === "local") {
        assert.ok(
          listed(CHAT_VENDORS, route.polish.vendor, route.polish.model),
          `${preset.id}：润色模型不在清单里（自定义服务不能做推荐组合）`,
        );
      }
    }
  }
});

test("三种模式按内存推荐，Apple Silicon 的混合与纯本地按档位共用识别器，其他环境使用兼容方案", () => {
  for (const chip of ["apple-silicon", "intel-mac", "windows-x64"]) {
    const mlx = chip === "apple-silicon";
    const plans = voicePlansFor(chip);
    assert.deepEqual(
      plans.map((p) => p.id),
      ["cloud", "hybrid", "offline"],
    );
    const [, hybrid, offline] = plans;
    assert.ok(findModel(hybrid.settings.transcriber));
    assert.equal(offline.settings.transcriber, hybrid.settings.transcriber);
    const [, smallHybrid, smaller] = voicePlansFor(chip, 16 * 2 ** 30);
    const light = mlx ? MLX_TEXT_LIGHT : "minicpm5-2b";
    const pro = mlx ? MLX_TEXT_PRO : "minicpm5-15b-a2.5b";
    assert.equal(smaller.device, light);
    assert.equal(voicePlansFor(chip, 32 * 2 ** 30)[2].device, pro);
    assert.equal(smallHybrid.settings.transcriber, smaller.settings.transcriber);
    if (mlx) {
      assert.equal(smallHybrid.settings.transcriber, MLX_ASR_LIGHT);
      assert.equal(hybrid.settings.transcriber, MLX_ASR_PRO);
      assert.equal(offline.fallback, MLX_TEXT_LIGHT);
      assert.equal(smaller.fallback, undefined);
      assert.equal(voicePlansFor(chip, 16 * 2 ** 30, false)[2].device, "minicpm5-2b");
      for (const tier of hybrid.editors) {
        assert.equal(tier.settings.polish, "deepseek/deepseek-flash");
        assert.equal(tier.fallback, MLX_TEXT_LIGHT);
        assert.equal(tier.device, undefined);
      }
    }
    for (const card of [offline, smaller]) {
      assert.deepEqual(card.editors.map((item) => item.device).sort(), [light, pro].sort());
      for (const editor of card.editors) {
        const matching = mlx ? hybrid.editors.find((item) => item.tier === editor.tier) : hybrid;
        assert.equal(editor.settings.transcriber, matching.settings.transcriber);
        assert.ok(findModel(editor.settings.transcriber));
        assert.equal(editor.settings.polish, `minicpm/${editor.device}`);
        assert.ok(listed(CHAT_VENDORS, "minicpm", editor.device));
      }
    }
  }
});

test("有典型用量的方案能算月费，千问直出只按已知单价展示", async () => {
  const { costOf, priceOf } = await loadPriceBook();
  const at = estimateTime(new Date("2026-10-19T00:00:00Z"));
  for (const preset of PRESETS) {
    const cost = monthlyCost(routeOfPreset(preset), costOf, at);
    if (preset.id === "cloud") {
      const { provider, model } = routeOfPreset(preset).model;
      const rates = priceOf("native", provider, model);
      assert.ok(rates.input > 0 && rates.output > 0);
      assert.equal(cost, null);
      continue;
    }
    assert.ok(cost !== null && cost >= 0, `${preset.id}：算不出月成本`);
  }
});

test("三种语言的方案卡片与可用方案一致", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const texts = findLocale(locale).messages.plans;
    const ids = Object.keys(texts).filter((key) => texts[key].title);
    assert.deepEqual(ids.sort(), PRESETS.map(({ id }) => id).sort());
  }
});
