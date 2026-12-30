// Stable route and on-disk identifiers shared by the desktop, server and presets.
export const MLX_ASR_LIGHT = "maxkuo-qwen3-asr-0.6b-mlx-8bit";
export const MLX_ASR_PRO = "maxkuo-qwen3-asr-1.7b-mlx-8bit";
export const MLX_TEXT_LIGHT = "minicpm5-2b-mlx-6bit";
export const MLX_TEXT_PRO = "minicpm5-15b-a2.5b-mlx-4bit";

export const isMLXASR = (id) => id === MLX_ASR_LIGHT || id === MLX_ASR_PRO;
export const isMLXText = (id) => id === MLX_TEXT_LIGHT || id === MLX_TEXT_PRO;
