import { loopbackUrl } from "../chat/vendors.mjs";
import { localFetch, managedMiniCPM, stripThoughts } from "../minicpm.mjs";
import { createAudioClient } from "./openai.mjs";
import { costOf } from "./prices/minicpm-o.mjs";

export { AUDIO_TYPES } from "./openai.mjs";

export function createClient({ model = "minicpm-o-4.5", fetch } = {}) {
  const base = loopbackUrl(process.env.OHAA_MINICPM_O_URL || "http://127.0.0.1:11435/v1");
  const client = createAudioClient({
    apiKey: "local",
    model,
    fetch: localFetch("minicpm-o", fetch),
    endpoint: `${base}/chat/completions`,
    name: "MiniCPM-o 4.5",
    price: costOf,
    cleanText: stripThoughts,
  });
  return {
    ...client,
    get localDictation() {
      return !fetch && managedMiniCPM(model);
    },
  };
}
