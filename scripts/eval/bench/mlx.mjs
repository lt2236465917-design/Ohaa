import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./mlx_worker.py", import.meta.url));
const runtimes = new Map([
  ["mlx-audio", "asr"],
  ["mlx-qwen3-asr", "asr"],
  ["mlx-audio-plus", "asr"],
  ["mlx-lm", "text"],
  ["mlx-vlm", "text"],
]);

function interpreter(runtime) {
  // Both audio distributions own the same Python package and need different Transformers versions.
  const folder = runtime === "mlx-audio-plus" ? "ohaa-mlx-plus" : "ohaa-mlx";
  const path = fileURLToPath(new URL(`../../../.tools/${folder}/bin/python`, import.meta.url));
  return existsSync(path) ? path : "python3";
}

// The worker owns exactly one model. No HTTP server, argv prompts, temporary
// recordings, inherited credentials or forwarding third-party library logs.
function start({ runtime, python, onSpawn }) {
  if (!runtimes.has(runtime)) throw Error("未知 MLX 运行库");
  const child = spawn(python ?? interpreter(runtime), ["-I", "-B", "-u", worker, runtime], {
    stdio: ["pipe", "ignore", "ignore", "pipe"],
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
  });
  const closed = new Promise((done) => child.once("close", done));
  let pending;
  let stopped = false;
  let output = "";
  function stop(error = Error("MLX 工作进程已关闭")) {
    if (stopped) return;
    stopped = true;
    pending?.(error);
    child.stdin.destroy();
    if (child.pid && child.exitCode == null && child.signalCode == null) child.kill("SIGKILL");
  }
  child.on("error", () => stop(Error("无法启动 MLX 解释器，请检查 Python 环境")));
  child.on("close", () => stop(Error("MLX 进程意外退出，请检查 Metal、运行库和可用内存")));
  child.stdin.on("error", () => stop(Error("MLX 输入管道已关闭")));
  const reply = child.stdio[3];
  reply.on("error", () => stop(Error("MLX 输出管道已关闭")));
  reply.setEncoding("utf8");
  reply.on("data", (part) => {
    output += part;
    if (!pending || output.length > 2 ** 21) return stop(Error("MLX 返回数据异常"));
    if (!output.endsWith("\n")) return;
    try {
      const value = JSON.parse(output);
      output = "";
      pending(value.error ? Error(value.error) : null, value);
    } catch {
      stop(Error("MLX 返回数据格式错误"));
    }
  });
  try {
    if (child.pid) onSpawn?.(child.pid);
  } catch (error) {
    stop();
    throw error;
  }

  function request(data, signal) {
    signal?.throwIfAborted();
    if (stopped) throw Error("MLX 工作进程不可用");
    if (pending) throw Error("同一个 MLX 模型不允许并发推理");
    const line = `${JSON.stringify(data)}\n`;
    return new Promise((accept, reject) => {
      const abort = () => stop(signal.reason);
      // Inference has a per-sample signal. The watchdog must allow the full
      // configurable 10-minute limit. Initialization and probes use 3 minutes.
      const timer = setTimeout(() => stop(Error("MLX 工作进程响应超时")), signal ? 610_000 : 180_000);
      pending = (error, value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        pending = null;
        if (error) reject(error);
        else accept(value);
      };
      signal?.addEventListener("abort", abort, { once: true });
      child.stdin.write(line);
    });
  }
  return {
    pid: child.pid,
    get alive() {
      return !stopped && child.exitCode == null && child.signalCode == null;
    },
    request,
    async dispose() {
      stop();
      await closed;
    },
  };
}

/** Import and check the selected framework and Metal without opening a checkpoint. */
export async function probeMLX(options) {
  let bridge;
  try {
    bridge = start(options);
    return { ok: true, ...(await bridge.request({ probe: true }, options.signal)) };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    await bridge?.dispose();
  }
}

export async function openMLX({ kind, runtime, dir, python, modelId, onSpawn, signal }) {
  if (!kind || kind !== runtimes.get(runtime) || !dir || !modelId) throw Error("MLX 模型与运行库配置不匹配");
  signal?.throwIfAborted();
  const bridge = start({ runtime, python, onSpawn });
  try {
    const info = await bridge.request({ dir: resolve(dir), modelId }, signal);
    return {
      ...info,
      pid: bridge.pid,
      get alive() {
        return bridge.alive;
      },
      dispose: bridge.dispose,
      async transcribe(samples, { vocabulary = [], signal } = {}) {
        if (kind !== "asr" || !(samples instanceof Float32Array) || !samples.length)
          throw Error("需要 16 kHz 单声道 PCM");
        const audio = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64");
        return bridge.request({ audio, vocabulary }, signal);
      },
      async generate({ messages, maxTokens = 4096, signal }) {
        if (kind !== "text" || !Array.isArray(messages) || !Number.isSafeInteger(maxTokens) || maxTokens < 1)
          throw Error("无效的 MLX 文字整理请求");
        return bridge.request({ messages, maxTokens }, signal);
      },
    };
  } catch (error) {
    await bridge.dispose();
    throw error;
  }
}
