import { MLX_ASR_LIGHT, MLX_ASR_PRO, MLX_TEXT_LIGHT, MLX_TEXT_PRO } from "./mlx.mjs";

// Pin only inference assets from the evaluated snapshots. No repository code is loaded.
const files = (entries) =>
  Object.freeze(
    Object.fromEntries(entries.map(([path, size, sha256]) => [path, Object.freeze({ path, size, sha256 })])),
  );

export const MLX_RECOGNIZERS = [
  {
    id: MLX_ASR_LIGHT,
    name: "Maxkuo Qwen3-ASR 0.6B (MLX 8-bit)",
    runtime: "mlx-qwen3-asr",
    origin: { repo: "Maxkuo/Qwen3-ASR-0.6B-zh-TW-mlx-q8", revision: "8cd0cf95087230d7076771243d7313b53ab49c93" },
    files: files([
      ["config.json", 6193, "76d3ae4601ce939830b2517f4a6cadb86cc51316c3900af6b020b051c21a478c"],
      ["merges.txt", 1671853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"],
      ["quantization_config.json", 35, "964fe0bcf1c9cb41a0a66616e64c2bfcf93bd5581f3abd869b0e72d3dbc66154"],
      ["tokenizer_config.json", 12487, "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c"],
      ["vocab.json", 2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"],
      ["weights.safetensors", 835619431, "1d69ee09395a9853b7b19dbead078f81f648c1f25ca0e10709c8450cee3cd557"],
    ]),
  },
  {
    id: MLX_ASR_PRO,
    name: "Maxkuo Qwen3-ASR 1.7B (MLX 8-bit)",
    runtime: "mlx-qwen3-asr",
    origin: { repo: "Maxkuo/Qwen3-ASR-1.7B-zh-TW-mlx-q8", revision: "3686399af78129bf767cf888eb3665da4a94fdf4" },
    files: files([
      ["config.json", 6194, "2e74a751548b8ad7d7526d29365ad8144c345d8b412b1152d25dc6698452712f"],
      ["merges.txt", 1671853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"],
      ["quantization_config.json", 35, "964fe0bcf1c9cb41a0a66616e64c2bfcf93bd5581f3abd869b0e72d3dbc66154"],
      ["tokenizer_config.json", 12487, "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c"],
      ["vocab.json", 2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"],
      ["weights.safetensors", 2169903389, "37ce77b05de0d235ea6db04afeb2b53f401352461ff730198b40b9272958cf2f"],
    ]),
  },
];

export const MLX_EDITORS = [
  {
    id: MLX_TEXT_LIGHT,
    name: "MiniCPM5 2B (MLX 6-bit)",
    runtime: "mlx-lm",
    origin: { repo: "abenzerps/MiniCPM5-2B-MLX-6bit", revision: "27a59bfd85c9e00bc0355ddf4deadf4a27068d93" },
    files: files([
      ["chat_template.jinja", 9060, "cc945752db555d60949b16989df4ccfeb52a313d6b4b5c5229dd786e2e9fcf1c"],
      ["config.json", 886, "a328046c11ae6956776f462e0a4a30cabc1bd164b12b6a0d61a86e2adce576b3"],
      ["generation_config.json", 213, "9ac4f32e5f32358697a9f438a3ea89ef80e6ba786c72c49e932f9f21c122fdb1"],
      ["model.safetensors", 2045180779, "55eb8a3a91d6516620ee493af8a5c417fd6e92f7bfe2cfa1ee51e50e677c1973"],
      ["model.safetensors.index.json", 68721, "53b14bb4cdad8c28b501d9064bbd940e01f5843254f237355a119af6b49bb3df"],
      ["tokenizer.json", 9894271, "3e065a558a034185fe299917b398685c1facd0169a9eea1e629eb30c171fed81"],
      ["tokenizer_config.json", 435, "b89503c3e5070c6b6d33daf2e20cb4a5c88537c1670d9b7e0cfb4506a61448a9"],
    ]),
  },
  {
    id: MLX_TEXT_PRO,
    name: "MiniCPM5 15B-A2.5B (MLX 4-bit)",
    runtime: "mlx-vlm",
    origin: { repo: "openbmb/MiniCPM5-15B-A2.5B-MLX", revision: "233b013dd0f63b6797f6df964957da157bc35287" },
    files: files([
      ["chat_template.jinja", 5862, "f921403fdf57b3c8ee5bfef4c8ede0260a80c89e1e4f51b2bf13f5fbdf707a55"],
      ["config.json", 975, "6e0156283067ab2bfa9da8c5d1ed871535f6626d705f9a59330f15cd5d1fd3c2"],
      ["generation_config.json", 213, "9ac4f32e5f32358697a9f438a3ea89ef80e6ba786c72c49e932f9f21c122fdb1"],
      ["model.safetensors", 9220689496, "ca6168b04de886fe174293a7d00181f6931d54683daace054a024837663943d1"],
      ["model.safetensors.index.json", 68603, "79f750fcb89c54086a2a3128072fc9ef0cf6d76056c487d2651303f94a7f3cca"],
      ["special_tokens_map.json", 551, "82d96d7a9e6ced037f12394b7ea6a5b02e6ca87e0d11edaa8d60d9be857ce7db"],
      ["tokenizer.json", 9894271, "3e065a558a034185fe299917b398685c1facd0169a9eea1e629eb30c171fed81"],
      ["tokenizer_config.json", 94391, "daab558a87488612988d1700dc29b9989cc05b061e67d580cebb48cd81839112"],
    ]),
  },
];
