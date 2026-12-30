import { execFile } from "node:child_process";
import { cpus, release, totalmem } from "node:os";
import { setTimeout as wait } from "node:timers/promises";

export function hardware() {
  const processors = cpus();
  return {
    platform: process.platform,
    arch: process.arch,
    release: release(),
    chip: processors[0]?.model.trim() || null,
    logicalCores: processors.length || null,
    memoryBytes: totalmem() || null,
  };
}

// Read only the requested numeric columns. Do not pass the benchmark's environment or inspect command lines.
function read(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 1200, env: { LC_ALL: "C" } }, (_error, output) => resolve(output || ""));
  }).catch(() => ""); // A sandbox can also reject spawn synchronously.
}

function targets(pids) {
  const unique = new Map([[process.pid, "main"]]);
  for (const { pid, role } of pids) {
    if (!Number.isSafeInteger(pid) || pid < 1 || !["main", "asr", "editor"].includes(role)) {
      throw Error("请指定有效的评测进程和角色");
    }
    if (!unique.has(pid)) unique.set(pid, role);
  }
  return Array.from(unique, ([pid, role]) => ({ pid, role }));
}

async function processSample(pids) {
  const args = ["-p", pids.map((p) => p.pid).join(","), "-o", "pid=,rss=,%cpu="];
  const rows = process.platform === "win32" ? "" : await read("/bin/ps", args);
  const values = new Map();
  for (const line of rows.trim().split("\n")) {
    const [pid, kib, cpu] = line.trim().split(/\s+/).map(Number);
    if (Number.isSafeInteger(pid) && Number.isSafeInteger(kib) && kib > 0) {
      values.set(pid, { rssBytes: kib * 1024, cpuPercent: Number.isFinite(cpu) && cpu >= 0 ? cpu : null });
    }
  }
  return pids.map(({ pid, role }) => ({
    pid,
    role,
    rssBytes: values.get(pid)?.rssBytes ?? (pid === process.pid ? process.memoryUsage.rss() : null),
    cpuPercent: values.get(pid)?.cpuPercent ?? null,
  }));
}

const pressures = { 1: "normal", 2: "warning", 4: "critical" };
const multipliers = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

async function systemSample() {
  const keys = ["vm.swapusage", "kern.memorystatus_vm_pressure_level"];
  const output = process.platform === "darwin" ? await read("/usr/sbin/sysctl", keys) : "";
  const used = output.match(/vm\.swapusage:[^\n]*?\bused\s*=\s*([\d.]+)\s*([BKMGT])/);
  const swap = used && Math.round(Number(used[1]) * multipliers[used[2]]);
  // XNU returns a DISPATCH_MEMORYPRESSURE flag here, not its internal VM pressure enum.
  const level = output.match(/kern\.memorystatus_vm_pressure_level:\s*(\d+)/)?.[1];
  return {
    swapBytes: Number.isSafeInteger(swap) ? swap : null,
    pressure: pressures[level] ?? null,
  };
}

const peak = (last, value) => (value == null ? last : Math.max(last ?? value, value));
const sum = (rows, key) => (rows.every((r) => r[key] != null) ? rows.reduce((n, r) => n + r[key], 0) : null);
const delta = (value, start) => (value == null || start == null ? null : value - start);

// A finished process can leave macOS compressing or swapping pages. Keep
// the next model out until the machine has recovered. Preserve the warning
// in the original cycle and stop with a resumable checkpoint on sustained load.
export async function waitForMemory(resources) {
  if (process.platform !== "darwin") return;
  let state = await systemSample();
  if (!state.pressure) return;
  if (
    state.pressure === "normal" &&
    !["warning", "critical"].includes(resources?.peakPressure) &&
    !(resources?.peakSwapDeltaBytes > 256 * 2 ** 20)
  )
    return;
  console.log("检测到内存压力，暂停加载下一组，等待系统恢复");
  for (let i = 0; i < 30; i++) {
    await wait(2000);
    const next = await systemSample();
    if (
      state.pressure === "normal" &&
      next.pressure === "normal" &&
      Number.isFinite(next.swapBytes) &&
      next.swapBytes <= state.swapBytes
    )
      return;
    state = next;
  }
  throw Error("内存压力持续或交换区仍在增长，暂停评测，请待资源恢复后使用 --resume");
}

/** A peak is a simultaneous RSS sample of the registered processes, never a sum of their individual high water marks.
 * Shared pages can count twice. Swap and memory pressure describe the host, not a single model. */
export async function startMonitor({ pids = [], intervalMs = 250 } = {}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 50 || intervalMs > 60_000) throw Error("资源采样间隔无效");
  let tracked = targets(pids);
  const started = performance.now();
  const processes = new Map();
  const marks = [];
  let peakRssBytes = null;
  let peakCpuPercent = null;
  let peakSwapBytes = null;
  let peakPressure = null;
  let initialSwap = null;
  let warningAt = null;
  let stopReason = null;
  let samples = 0;
  let incompleteSamples = 0;
  let pending = Promise.resolve();
  let queued = 0;
  let stopped;

  async function sample(list, label) {
    const [rows, system] = await Promise.all([processSample(list), systemSample()]);
    const rssBytes = sum(rows, "rssBytes");
    const cpuPercent = sum(rows, "cpuPercent");
    samples++;
    if (rssBytes == null) incompleteSamples++;
    peakRssBytes = peak(peakRssBytes, rssBytes);
    peakCpuPercent = peak(peakCpuPercent, cpuPercent);
    peakSwapBytes = peak(peakSwapBytes, system.swapBytes);
    initialSwap ??= system.swapBytes;
    const growth = delta(system.swapBytes, initialSwap);
    if (system.pressure === "normal") warningAt = null;
    if (system.pressure === "warning") warningAt ??= performance.now();
    if (system.pressure === "critical") stopReason ??= "整机内存压力严重";
    if (warningAt !== null && performance.now() - warningAt >= 2000) stopReason ??= "整机内存压力告警持续超过两秒";
    if (growth > 256 * 2 ** 20) stopReason ??= `整机 Swap 增加 ${Math.ceil(growth / 2 ** 20)} MiB`;
    if (Object.values(pressures).indexOf(system.pressure) > Object.values(pressures).indexOf(peakPressure)) {
      peakPressure = system.pressure;
    }
    for (const { pid, role, rssBytes, cpuPercent } of rows) {
      const saved = processes.get(pid) ?? { pid, role, samples: 0, peakRssBytes: null, peakCpuPercent: null };
      if (rssBytes !== null) saved.samples++;
      saved.peakRssBytes = peak(saved.peakRssBytes, rssBytes);
      saved.peakCpuPercent = peak(saved.peakCpuPercent, cpuPercent);
      processes.set(pid, saved);
    }
    if (label == null) return;
    const elapsedMs = Math.round(performance.now() - started);
    const mark = { label, elapsedMs, rssBytes, cpuPercent, ...system, processes: rows };
    marks.push(mark);
    return mark;
  }

  function enqueue(label) {
    const list = tracked;
    queued++;
    pending = pending.then(() => sample(list, label)).finally(() => queued--);
    return pending;
  }
  const first = await enqueue("start");
  const timer = setInterval(() => {
    if (!queued) void enqueue();
  }, intervalMs);
  timer.unref();
  return {
    // Use the existing sampler, so the check does not add a subprocess to
    // each timed inference. Always release the entire pair on interruption.
    checkMemory() {
      if (stopReason) throw Error(`资源保护：${stopReason}，停止本组并释放模型，本轮未计分`);
    },
    setPids(list) {
      if (stopped) throw Error("资源采样已结束");
      tracked = targets(list);
    },
    async mark(label) {
      if (stopped) throw Error("资源采样已结束");
      if (typeof label !== "string" || !label.trim()) throw Error("请指定采样阶段");
      return enqueue(label);
    },
    async stop() {
      if (stopped) return stopped;
      clearInterval(timer);
      stopped = enqueue("end").then((last) => ({
        intervalMs,
        samples,
        incompleteSamples,
        peakRssBytes: [...processes.values()].every((p) => p.samples) ? peakRssBytes : null,
        peakCpuPercent: [...processes.values()].every((p) => p.peakCpuPercent != null) ? peakCpuPercent : null,
        peakPressure,
        swapStartBytes: first.swapBytes,
        swapEndBytes: last.swapBytes,
        swapDeltaBytes: delta(last.swapBytes, first.swapBytes),
        peakSwapDeltaBytes: delta(peakSwapBytes, first.swapBytes),
        marks,
        processes: [...processes.values()],
      }));
      return stopped;
    },
  };
}
