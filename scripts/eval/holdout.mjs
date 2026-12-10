import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { toSpeech } from "../../src/server/audio/transcode.mjs";

const quotas = [
  { group: "短句", count: 32, fits: (duration) => duration <= 3 },
  { group: "补充", count: 12, fits: (duration) => duration > 3 && duration < 15 },
  { group: "长句", count: 4, fits: (duration) => duration >= 15 },
];

export async function priorAudio({ sources, read, key, hash }) {
  const prior = sources.map((dir) => {
    const data = read(join(resolve(dir), "dataset.json"));
    if (!Array.isArray(data.cases) || !data.cases.length || key(data.cases) !== data.dataset) {
      throw Error("已用样本集格式不匹配");
    }
    return { dir: resolve(dir), data };
  });
  const fileDigests = new Set();
  const pcmDigests = new Set();
  const pcmDigest = (bytes) => digestSpeech(bytes, hash);
  let undecodable = 0;
  for (const { dir, data } of prior) {
    for (const { id, digest } of data.cases) {
      if (!/^\d{3,}$/.test(id)) throw Error("已用样本编号无效");
      const bytes = readFileSync(join(dir, "audio", `${id}.webm`));
      if (hash(bytes) !== digest) throw Error(`已用样本录音已变更 ${id}`);
      if (fileDigests.has(digest)) continue;
      fileDigests.add(digest);
      try {
        pcmDigests.add(await pcmDigest(bytes));
      } catch {
        // 无法解码的旧拷贝仍按原文件摘要排除。
        undecodable++;
      }
    }
  }
  if (undecodable) console.warn(`另有 ${undecodable} 份不可解码的旧文件，已按文件摘要排除`);

  return { prior, fileDigests, pcmDigests, undecodable };
}

export async function digestSpeech(bytes, hash) {
  const samples = await toSpeech(bytes, "audio/webm");
  return hash(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
}

/** 只按时间和录音时长抽取留出集。读取原词表，不采纳旧输出、候选或别名。 */
export async function selectHoldout({ sources, rows, audio, read, key, hash }) {
  const { prior, fileDigests, pcmDigests } = await priorAudio({ sources, read, key, hash });
  const chosen = [];
  for (const { group, count, fits } of quotas) {
    let remaining = count;
    for (const row of rows) {
      if (remaining === 0) break;
      if (!fits(row.duration)) continue;
      const bytes = readFileSync(audio(row));
      const digest = hash(bytes);
      if (fileDigests.has(digest)) continue;
      fileDigests.add(digest);
      let pcm;
      try {
        pcm = await digestSpeech(bytes, hash);
      } catch {
        console.warn("已跳过不可解码录音");
        continue;
      }
      if (pcmDigests.has(pcm)) continue;
      pcmDigests.add(pcm);
      chosen.push({ group, digest, bytes, row });
      remaining--;
    }
  }
  if (!chosen.length) throw Error("没有可用的独立录音");
  return { chosen, vocabulary: prior[0].data.vocabulary, excluded: prior.map(({ data }) => data.dataset) };
}
