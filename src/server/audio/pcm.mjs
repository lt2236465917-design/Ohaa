// 解码之后的那几步：合成单声道、降采样、封成 WAV。都是几行能写清的小事，所以不另装库：
// 看过的降采样库里，周下载只有几百的不放心用，封 WAV 只是写一个 44 字节的头。

/**
 * 识别用的统一格式：16 kHz、单声道。云端模型和本地转写都收它，说话用 16 kHz 足够；
 * 进来的录音不管什么格式，先换成这个再往下交（transcode.mjs 的 toSpeech）。
 */
export const SPEECH_SAMPLE_RATE = 16_000;

/** 低通滤波器的长度。越长越陡，也越慢：97 个系数时一分钟的录音约 60 毫秒（实测） */
const TAPS = 97;
/** 截止频率占目标采样率的比例：降到 16 kHz 时在 7.2 kHz，留一点余量给过渡带，说话的声音基本在 4 kHz 以下 */
const CUTOFF_RATIO = 0.45;

/** 多声道取平均合成一个声道。录音本来就是单声道的，原样返回 */
export function mixDown(channels) {
  if (channels.length === 1) return channels[0];
  const mixed = new Float32Array(channels[0].length);
  for (const channel of channels) {
    for (let i = 0; i < mixed.length; i++) mixed[i] += channel[i] / channels.length;
  }
  return mixed;
}

/** 加了 Blackman 窗的 sinc 低通，系数之和为 1（低频增益不变）。cutoff 是相对于输入采样率的频率 */
function lowPass(cutoff) {
  const middle = (TAPS - 1) / 2;
  const kernel = new Float64Array(TAPS);
  let sum = 0;
  for (let i = 0; i < TAPS; i++) {
    const x = i - middle;
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    const window =
      0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (TAPS - 1));
    kernel[i] = sinc * window;
    sum += kernel[i];
  }
  return kernel.map((value) => value / sum);
}

/**
 * 降采样到 to。只做整数倍（Opus 解出来总是 48 kHz，降到 16 kHz 是 3 倍）：
 * 先低通把新采样率表示不了的高频滤掉，否则它们会折回来变成说话频段里的杂音，再每几个取一个。
 * @param {Float32Array} samples
 */
export function downsample(samples, from, to) {
  if (from === to) return samples;
  const factor = from / to;
  if (!Number.isInteger(factor)) throw new Error(`只能从 ${to} Hz 的整数倍降下来，这段录音是 ${from} Hz`);
  const kernel = lowPass((CUTOFF_RATIO * to) / from);
  const middle = (TAPS - 1) / 2;
  const output = new Float32Array(Math.ceil(samples.length / factor));
  for (let o = 0; o < output.length; o++) {
    const start = o * factor - middle;
    let sum = 0;
    for (let k = Math.max(0, -start); k < TAPS && start + k < samples.length; k++) {
      sum += kernel[k] * samples[start + k];
    }
    output[o] = sum;
  }
  return output;
}

/** 单声道 16 位小端 PCM 的 WAV 文件 */
export function encodeWav(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16); // fmt 块的长度
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // 单声道
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); // 每秒字节数
  wav.writeUInt16LE(2, 32); // 每个样本的字节数
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    // 超出 ±1 的截到边上：直接换算会溢出，绕成相反符号的爆音
    const value = Math.max(-1, Math.min(1, samples[i]));
    wav.writeInt16LE(Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), 44 + i * 2);
  }
  return wav;
}

/**
 * encodeWav 写出的那种 WAV（单声道、16 位 PCM、44 字节的头）→ 样本。评测把录音洗成这一种存盘，再读回来交给各个模型；
 * 别的写法（立体声、浮点、多出几个块）不去猜，直接报错，免得不同来源的录音悄悄走了不同的路。
 * @param {Buffer} wav
 * @returns {{ samples: Float32Array, sampleRate: number }}
 */
export function decodeWav(wav) {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 16) !== "WAVEfmt ") {
    throw new Error("不是 WAV 文件");
  }
  if (wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(34) !== 16) throw new Error("只认 16 位 PCM 的 WAV");
  if (wav.readUInt16LE(22) !== 1) throw new Error(`只认单声道的 WAV，这个有 ${wav.readUInt16LE(22)} 个声道`);
  const dataBytes = wav.readUInt32LE(40);
  if (wav.toString("ascii", 36, 40) !== "data" || wav.length !== 44 + dataBytes) {
    throw new Error(`WAV 的长度对不上：头里写着 ${dataBytes} 字节的声音，文件有 ${wav.length - 44} 字节`);
  }
  const samples = new Float32Array(dataBytes / 2);
  for (let i = 0; i < samples.length; i++) {
    const value = wav.readInt16LE(44 + i * 2);
    samples[i] = value < 0 ? value / 0x8000 : value / 0x7fff;
  }
  return { samples, sampleRate: wav.readUInt32LE(24) };
}

// Opus 解码为 48 kHz。保留滤波器两侧各半个窗口，等下一块到了重算交界处。
// 按整数倍对齐采样点，卷积顺序与整段 downsample 完全相同。
export function createSpeechBuffer() {
  const factor = 48_000 / SPEECH_SAMPLE_RATE;
  const margin = Math.ceil((TAPS - 1) / 2 / factor);
  const blocks = [];
  let length = 0;
  let pending = new Float32Array();
  let edge = new Float32Array();

  return {
    append({ channelData, sampleRate }) {
      if (!channelData?.[0]?.length) return;
      if (sampleRate !== 48_000) throw new Error("Expected WebM Opus at 48 kHz");
      // 悬浮条最多录 9 分钟。异常超长的输入不长期驻留解码缓存。
      if (length + channelData[0].length / factor > 600 * SPEECH_SAMPLE_RATE) throw new Error("Preview cache limit");
      const samples = mixDown(channelData);
      const input = new Float32Array(pending.length + samples.length);
      input.set(pending);
      input.set(samples, pending.length);
      const filtered = downsample(input, sampleRate, SPEECH_SAMPLE_RATE);
      const start = length ? margin : 0;
      const end = Math.floor(input.length / factor) - margin;
      if (end <= margin) {
        pending = input;
        edge = filtered.subarray(start);
        return;
      }
      blocks.push(filtered.subarray(start, end));
      length += end - start;
      pending = input.slice((end - margin) * factor);
      edge = filtered.subarray(end);
    },
    // 预览只取末尾几秒，最终识别一次取全。
    read(limit = Infinity) {
      let needed = Math.min(length + edge.length, limit);
      if (!needed) return null;
      const output = new Float32Array(needed);
      for (let i = blocks.length; needed > 0; i--) {
        const block = i === blocks.length ? edge : blocks[i];
        const copy = Math.min(needed, block.length);
        needed -= copy;
        output.set(block.subarray(block.length - copy), needed);
      }
      return output;
    },
  };
}
