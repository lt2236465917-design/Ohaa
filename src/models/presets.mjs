import { MLX_ASR_LIGHT, MLX_ASR_PRO, MLX_TEXT_LIGHT, MLX_TEXT_PRO } from "./mlx.mjs";

// Keep the non-MLX routes for existing settings and machines without the runtime.
const asr = "qwen3-asr-0.6b-q8";
const standard = "minicpm5-15b-a2.5b";
const light = "minicpm5-2b";
const deepseek = "deepseek/deepseek-flash";

function offlinePlan(transcriber, device) {
  return {
    id: "offline",
    mode: "local",
    device,
    tier: device === light ? "light" : "standard",
    settings: { transcriber, polish: `minicpm/${device}` },
  };
}

export const PRESETS = Object.freeze(
  [
    { id: "cloud", mode: "native", settings: { model: "bailian/qwen3.8-omni-flash" } },
    { id: "hybrid", mode: "local", settings: { transcriber: asr, polish: deepseek } },
    offlinePlan(asr, standard),
  ].map((plan) => Object.freeze({ ...plan, settings: Object.freeze(plan.settings) })),
);

// Both MLX modes share a recognizer per tier. The optional backup is not a
// required download and never becomes part of the chosen primary route.
function mlxPlan(id, tier) {
  const small = tier === "light";
  const transcriber = small ? MLX_ASR_LIGHT : MLX_ASR_PRO;
  const device = id === "offline" ? (small ? MLX_TEXT_LIGHT : MLX_TEXT_PRO) : null;
  return {
    id,
    mode: "local",
    tier,
    mlx: true,
    ...(!small && { backupASR: MLX_ASR_LIGHT }),
    ...(device && { device }),
    ...(device !== MLX_TEXT_LIGHT && { fallback: MLX_TEXT_LIGHT }),
    settings: { transcriber, polish: device ? `minicpm/${device}` : deepseek },
  };
}

// Memory determines the initial preview, never a forced change of a saved route.
export function voicePlansFor(chip, memoryBytes = Infinity, mlxEnabled = true) {
  const preferLight = memoryBytes < 32 * 2 ** 30;
  if (chip === "apple-silicon" && mlxEnabled) {
    const tiers = preferLight ? ["light", "standard"] : ["standard", "light"];
    return PRESETS.map((plan) => {
      if (plan.id === "cloud") return plan;
      const editors = tiers.map((tier) => mlxPlan(plan.id, tier));
      return { ...editors[0], editors };
    });
  }
  const transcriber = chip === "intel-mac" ? "sensevoice-small-int8" : asr;
  const devices = preferLight ? [light, standard] : [standard, light];
  const editors = devices.map((device) => offlinePlan(transcriber, device));
  return PRESETS.map((plan) => {
    if (plan.id === "offline") return { ...editors[0], editors };
    if (plan.id === "hybrid") return { ...plan, settings: { ...plan.settings, transcriber } };
    return plan;
  });
}

// Resolve each tier independently. The parent card mirrors its active route.
export function mapVoicePlans(plans, describe) {
  return plans.map((plan) => {
    if (!plan.editors) return describe(plan);
    const editors = plan.editors.map(describe);
    return { ...(editors.find((editor) => editor.active) ?? editors[0]), editors };
  });
}
