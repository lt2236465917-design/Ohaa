import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { encodeWav, mixDown } from "../../src/server/audio/pcm.mjs";

// 只调盲评副本的整段增益。保留停顿、声道混合和采样率，不把近静音放大成底噪。
// 目标 RMS −22 dBFS，峰值不高于 −4 dBFS，最多增加 18 dB。响亮录音不降音量。
function levelSpeech(samples) {
  let peak = 0;
  let energy = 0;
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value));
    energy += value * value;
  }
  const rms = Math.sqrt(energy / samples.length);
  if (rms < 0.001 || peak < 0.005) return samples;
  const gain = Math.min(10 ** (18 / 20), 10 ** (-22 / 20) / rms, 10 ** (-4 / 20) / peak);
  return gain > 1 ? samples.map((value) => value * gain) : samples;
}

/** 普通回归仍用原始电平的 WAV。盲评试听单独命名，不复用旧缓存。 */
export async function prepareReviewAudio(data, path, { level = false } = {}) {
  const playback = new Map();
  for (const { id, digest } of data.cases) {
    if (!/^\d{3,}$/.test(id)) throw Error("无效的录音编号");
    const input = path(`audio/${id}.webm`);
    if (!existsSync(input)) continue;
    const bytes = readFileSync(input);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (digest && digest !== hash) throw Error(`录音已变更 ${id}`);
    const file = `preview-audio/${id}-${hash.slice(0, 16)}${level ? "-voice" : ""}.wav`;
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
      const samples = mixDown(decoded.channelData);
      writeFileSync(path(file), encodeWav(level ? levelSpeech(samples) : samples, decoded.sampleRate), {
        flag: "wx",
        mode: 0o600,
      });
    }
    playback.set(id, file);
  }
  return playback;
}
