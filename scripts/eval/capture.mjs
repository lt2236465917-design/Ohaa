import { SPEECH_SAMPLE_RATE } from "../../src/server/audio/pcm.mjs";

/** 20 ms 帧的均方根能量。只描述已有波形，不据此判断有人声或录音是否完整。 */
export function captureEdges(samples) {
  const frame = SPEECH_SAMPLE_RATE / 50;
  let first = null;
  let last = null;
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(start + frame, samples.length);
    let energy = 0;
    for (let i = start; i < end; i++) energy += samples[i] ** 2;
    if (energy / (end - start) < 0.000025) continue;
    first ??= start;
    last = end;
  }
  return {
    durationMs: Math.round((samples.length / SPEECH_SAMPLE_RATE) * 1000),
    firstActiveMs: first === null ? null : Math.round((first / SPEECH_SAMPLE_RATE) * 1000),
    tailQuietMs: last === null ? null : Math.round(((samples.length - last) / SPEECH_SAMPLE_RATE) * 1000),
  };
}
