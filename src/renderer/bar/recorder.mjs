// 录音：打开麦克风，每 3 秒吐一块 Opus。
// 单声道、32 kbps、3 秒一块，回声消除、降噪、自动增益全部关掉，把未加工的声音交给模型。
// 浏览器自带的 MediaRecorder 出的是 WebM。

import { LocalizedError, msg } from "../../i18n/index.mjs";
import { meterLevels, openMicrophone } from "../shared/level-meter.mjs";

const CHUNK_MS = 3_000;
const MIME_TYPE = "audio/webm;codecs=opus";

/**
 * @param {object} handlers
 * @param {(chunk: Blob) => void} handlers.onChunk 每 3 秒一块，结束时还有最后一块
 * @param {(level: number) => void} handlers.onLevel 0–1 的瞬时音量，每 50 ms 一次（悬浮条的声波按这个节奏起波）
 * @param {(error: Error) => void} handlers.onError 录音中途出错
 */
export async function startRecording({ onChunk, onLevel, onError, signal }) {
  signal?.throwIfAborted();
  const stream = await openMicrophone();
  const tracks = stream.getTracks();
  const chunks = [];
  let meter;
  let recorder;
  let released = false;
  let stopping = null;
  let timeout;

  function release() {
    if (released) return;
    released = true;
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
    meter?.stop();
    for (const track of tracks) {
      track.removeEventListener("ended", ended);
      track.stop();
    }
  }

  function cancel() {
    if (released) return;
    release();
    stopping?.reject(new DOMException("Recording cancelled", "AbortError"));
  }

  function fail(error) {
    if (released) return;
    release();
    if (stopping) stopping.reject(error);
    else onError(error);
  }

  function ended() {
    fail(new LocalizedError(msg("bar.micStopped")));
  }

  const startedAt = performance.now();
  try {
    signal?.throwIfAborted();
    recorder = new MediaRecorder(stream, { mimeType: MIME_TYPE, audioBitsPerSecond: 32_000 });
    recorder.addEventListener("dataavailable", (event) => {
      if (released || !event.data.size) return;
      chunks.push(event.data);
      try {
        onChunk(event.data, { final: stopping !== null });
      } catch (error) {
        fail(error);
      }
    });
    recorder.addEventListener("error", (event) => {
      const reason = event.error?.name ?? msg("common.unknownReason");
      fail(new LocalizedError(msg("bar.recordError", { reason })));
    });
    recorder.addEventListener(
      "stop",
      () => {
        if (released) return;
        if (!stopping) return ended();
        release();
        stopping.resolve({
          blob: new Blob(chunks, { type: MIME_TYPE }),
          durationSeconds: (performance.now() - startedAt) / 1000,
          hadSignal: meter.hadSignal(),
        });
      },
      { once: true },
    );
    for (const track of tracks) track.addEventListener("ended", ended, { once: true });
    signal?.addEventListener("abort", cancel, { once: true });
    meter = meterLevels(stream, onLevel);
    recorder.start(CHUNK_MS);
  } catch (error) {
    release();
    throw error;
  }

  return {
    stop() {
      if (released || stopping) return Promise.reject(new DOMException("Recording ended", "AbortError"));
      return new Promise((resolve, reject) => {
        stopping = { resolve, reject };
        timeout = setTimeout(ended, 2500);
        try {
          recorder.stop();
        } catch (error) {
          fail(error);
        }
      });
    },
    cancel,
  };
}
