import { MLX_EDITORS } from "./mlx-models.mjs";

// Preserve the two legacy GGUF identifiers, including the external server route.
// The descriptors use the regular model store's resumable, SHA-256 verified format.
function textModel(name, revision, size, sha256) {
  const id = name.toLowerCase();
  return {
    id,
    name,
    origin: { repo: `openbmb/${name}-GGUF`, revision },
    files: { model: { path: `${name}-Q4_K_M.gguf`, size, sha256 } },
  };
}

export const MINICPM = [
  textModel(
    "MiniCPM5-15B-A2.5B",
    "b88a7997e986940c7c55bb6f584ff73d2322ae66",
    9115883936,
    "658e7b698a9ad0a7bd061b9a676a48c5c6acc0cf8bb98e327d6b3c8b306cf523",
  ),
  textModel(
    "MiniCPM5-2B",
    "8ad02b786ab81e33d465e1c80562640c55ab2877",
    1561318368,
    "ec2d5801640099e97d8d7e8003ad4d81f336e757811f03a26173dddf386602fd",
  ),
];

export const LOCAL_EDITORS = [...MINICPM, ...MLX_EDITORS];
export const miniModel = (id) => LOCAL_EDITORS.find((model) => model.id === id);

// These identifiers keep legacy routes readable. They do not register any downloads.
export const OMNI_AUDIO = "minicpm-o-4.5";
export const OMNI_POLISH = "minicpm5-2b";
export const OMNI_PAIR = Object.freeze({
  id: `${OMNI_AUDIO}:${OMNI_POLISH}`,
  name: "MiniCPM-o 4.5 + MiniCPM5 2B",
  maker: "minicpm",
});
export const isOmniPair = (choice) => choice?.provider === "minicpm-o" && choice.model === OMNI_PAIR.id;
export const miniComponents = (id) => (id === OMNI_PAIR.id ? [OMNI_AUDIO, OMNI_POLISH] : [id]);
