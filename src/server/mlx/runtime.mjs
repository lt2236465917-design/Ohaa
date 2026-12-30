import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const app = resolve(import.meta.dirname, "..", "..", "..");
const script = join(import.meta.dirname, "worker.py");
const asr = "mlx-qwen3-asr";
const runtimes = new Set([asr, "mlx-lm", "mlx-vlm"]);
let macVersion;

// The same MLX release ships wheels with different deployment targets. Check
// the installed artifacts before advertising MLX or starting a model download.
function compatibleWheel(site, name) {
  const metadata = readFileSync(join(site, name, "WHEEL"), "utf8");
  if (!metadata.includes("macosx_")) return true;
  macVersion ??= execFileSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" })
    .trim()
    .split(".")
    .map(Number);
  const [major, minor = 0] = macVersion;
  return [...metadata.matchAll(/macosx_(\d+)_(\d+)_(?:arm64|universal2)/g)].some(
    ([, a, b]) => major > Number(a) || (major === Number(a) && minor >= Number(b)),
  );
}

function available(file, custom = false) {
  if (!isAbsolute(file) || process.platform !== "darwin" || process.arch !== "arm64") return false;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || !(stat.mode & 0o111)) return false;
    const lib = resolve(file, "..", "..", "lib");
    if (existsSync(lib)) {
      for (const dir of readdirSync(lib).filter((entry) => /^python3\.\d+$/.test(entry))) {
        const site = join(lib, dir, "site-packages");
        if (!existsSync(site)) continue;
        const wheels = readdirSync(site).filter((name) => /^(?:mlx|mlx_metal|numpy)-[\d.]+\.dist-info$/.test(name));
        if (wheels.some((name) => name.startsWith("mlx-"))) return wheels.every((name) => compatibleWheel(site, name));
      }
    }
    // An explicitly configured wrapper may use a different library layout.
    return custom;
  } catch {
    // Unavailable optional runtimes must not block cloud-only startup.
    return false;
  }
}

// Keep the venv symlink intact when running from source. Never search PATH,
// the current directory or a downloaded model folder for executable code.
export function resolveMLXPython({ home, python = process.env.OHAA_MLX_PYTHON } = {}) {
  if (python) return available(python, true) ? python : null;
  const roots = [
    join(app, "build", "mlx-runtime"),
    join(app, ".tools", "ohaa-mlx"),
    ...(home ? [join(home, "mlx-runtime")] : []),
  ];
  return roots.map((root) => join(root, "bin", "python")).find((file) => available(file)) ?? null;
}

// One worker, one set of weights, one outstanding request. The owner waits
// for close() before switching models, including after aborts and timeouts.
export function createMLXWorker({ runtime, path, cpu = false, python, home, onWorker }) {
  if (!runtimes.has(runtime) || !path || !isAbsolute(path)) throw Error("Invalid MLX model configuration");
  const interpreter = resolveMLXPython({ home, python });
  if (!interpreter) throw Error("MLX runtime not installed");
  let child;
  let closed;
  let loaded = false;
  let stopped = false;
  let pending;

  function stop(error = Error("MLX worker closed")) {
    if (stopped) return;
    stopped = true;
    pending?.(error);
    child?.stdin.destroy();
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  function launch() {
    child = spawn(interpreter, ["-I", "-S", "-B", "-u", script, runtime], {
      stdio: ["pipe", "ignore", "ignore", "pipe"],
      env: { PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR },
    });
    let release;
    closed = new Promise((done) => {
      child.once("close", () => {
        stop(Error("MLX worker exited"));
        done();
        if (typeof release === "function") release();
      });
    });
    child.on("error", () => stop(Error("MLX worker unavailable")));
    child.stdin.on("error", () => stop(Error("MLX input pipe failed")));
    // Only the private channel carries responses. Library stdout/stderr can
    // contain recordings, model paths or prompt text and are never forwarded.
    const reply = child.stdio[3];
    let buffer = "";
    reply.on("error", () => stop(Error("MLX output pipe failed")));
    reply.setEncoding("utf8");
    reply.on("data", (part) => {
      buffer += part;
      if (!pending || buffer.length > 2 ** 21) return stop(Error("Unexpected MLX response"));
      if (!buffer.endsWith("\n")) return;
      try {
        const value = JSON.parse(buffer);
        buffer = "";
        if (value.error) stop(Error(value.error));
        else pending(null, value);
      } catch {
        stop(Error("Malformed MLX response"));
      }
    });
    if (child.pid) release = onWorker?.(child.pid);
  }

  async function request(data, signal) {
    signal?.throwIfAborted();
    if (pending) throw Error("MLX worker busy");
    if (stopped) throw Error("MLX worker closed");
    try {
      if (!child) launch();
      signal?.throwIfAborted();
      return await new Promise((accept, reject) => {
        const abort = () => stop(signal.reason);
        const timer = setTimeout(() => stop(new DOMException("MLX timeout", "TimeoutError")), 180_000);
        pending = (error, value) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          pending = null;
          if (error) reject(error);
          else accept(value);
        };
        signal?.addEventListener("abort", abort, { once: true });
        child.stdin.write(`${JSON.stringify(data)}\n`);
      });
    } catch (error) {
      stop();
      await closed;
      throw error;
    }
  }

  async function load({ signal } = {}) {
    signal?.throwIfAborted();
    if (stopped) throw Error("MLX worker closed");
    if (!loaded) {
      const ready = await request({ dir: path, cpu }, signal);
      if (!ready.loaded) {
        stop();
        await closed;
        throw Error("MLX initialization failed");
      }
      loaded = true;
    }
    return { backend: cpu ? "mlx-cpu" : "mlx-metal" };
  }

  return {
    get alive() {
      return !stopped && child?.exitCode === null && child.signalCode === null;
    },
    get pid() {
      return child?.pid;
    },
    load,
    async transcribe(samples, { signal, vocabulary = [] } = {}) {
      if (runtime !== asr || !(samples instanceof Float32Array) || !samples.length) throw Error("Invalid MLX audio");
      await load({ signal });
      const audio = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64");
      const { text } = await request({ audio, vocabulary }, signal);
      if (typeof text !== "string") throw Error("Invalid MLX transcript");
      return { text };
    },
    async complete(body, signal) {
      if (runtime === asr || !Array.isArray(body?.messages) || !body.messages.length) throw Error("Invalid MLX prompt");
      const messages = body.messages.map(({ role, content }) => {
        if (typeof content !== "string" || !["user", "system", "assistant"].includes(role))
          throw Error("Invalid MLX message");
        return { role, content };
      });
      const ping = messages.length === 1 && messages[0].role === "user" && messages[0].content === "1";
      const limit = ping ? 1 : (body.max_completion_tokens ?? body.max_tokens ?? 4096);
      if (!Number.isSafeInteger(limit) || limit < 1) throw Error("Invalid MLX token limit");
      await load({ signal });
      const value = await request({ messages, maxTokens: Math.min(4096, limit) }, signal);
      if (typeof value.text !== "string" || !["stop", "length"].includes(value.finish))
        throw Error("Invalid MLX completion");
      return {
        choices: [{ finish_reason: value.finish, message: { role: "assistant", content: value.text } }],
        usage: { prompt_tokens: value.input, completion_tokens: value.output },
      };
    },
    async close() {
      stop();
      await closed;
    },
  };
}
