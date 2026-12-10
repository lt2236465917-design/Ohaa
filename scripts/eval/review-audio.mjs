import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { encodeWav, mixDown } from "../../src/server/audio/pcm.mjs";

/** 本地预听副本保留原始采样率和电平，补齐浏览器控制条所需的音频时长。 */
export async function prepareReviewAudio(data, path) {
  const playback = new Map();
  for (const { id, digest } of data.cases) {
    if (!/^\d{3,}$/.test(id)) throw Error("无效的录音编号");
    const input = path(`audio/${id}.webm`);
    if (!existsSync(input)) continue;
    const bytes = readFileSync(input);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (digest && digest !== hash) throw Error(`录音已变更 ${id}`);
    const file = `preview-audio/${id}-${hash.slice(0, 16)}.wav`;
    if (!existsSync(path(file))) {
      const { default: decode } = await import("@audio/decode-webm");
      let decoded;
      try {
        decoded = await decode(new Uint8Array(bytes));
      } catch {
        console.warn(`录音 ${id} 无法生成 WAV 预听副本，将尝试原始文件`);
        continue;
      }
      if (!decoded.channelData[0]?.length) continue;
      mkdirSync(path("preview-audio"), { recursive: true, mode: 0o700 });
      writeFileSync(path(file), encodeWav(mixDown(decoded.channelData), decoded.sampleRate), {
        flag: "wx",
        mode: 0o600,
      });
    }
    playback.set(id, file);
  }
  return playback;
}
