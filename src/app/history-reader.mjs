import { Worker } from "node:worker_threads";
import { dayKey } from "../usage/insights.mjs";

// 一条只读连接在一个线程内复用，连接出错时只拒绝该线程上的请求。
function createReaderThread(file, onError, idleMs = 0) {
  let worker = null;
  let id = 0;
  let idle;
  const pending = new Map();

  function stop(reason) {
    const previous = worker;
    worker = null;
    clearTimeout(idle);
    for (const request of pending.values()) request.reject(reason);
    pending.clear();
    return previous?.terminate();
  }

  function start() {
    const instance = new Worker(new URL("./history-reader-worker.mjs", import.meta.url), { workerData: file });
    worker = instance;
    instance.on("message", ({ id, result, error }) => {
      if (worker !== instance) return;
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
      if (idleMs && !pending.size) idle = setTimeout(() => stop(), idleMs).unref();
    });
    instance.on("error", (error) => {
      if (worker !== instance) return;
      onError(error);
      stop(error);
    });
    instance.on("exit", (code) => {
      if (worker === instance) stop(new Error(`History reader exited (${code})`));
    });
  }

  function request(type, options) {
    return new Promise((resolve, reject) => {
      clearTimeout(idle);
      if (!worker) start();
      const job = ++id;
      pending.set(job, { resolve, reject, type });
      try {
        worker.postMessage({ id: job, type, options });
      } catch (error) {
        pending.delete(job);
        reject(error);
      }
    });
  }

  return {
    request,
    stop,
    busy: () => [...pending.values()].some(({ type }) => type !== "page"),
    active: () => worker !== null,
  };
}

// 通常只开一个只读线程。全量统计或导出尚未结束又要翻页时，另开一个临时连接，
// 让用户直接看到搜索结果。窗口关闭时释放两者，临时连接在空闲 10 秒后也会释放。
export function createHistoryReader({ file, now = () => new Date(), revision, onError = () => {} }) {
  const main = createReaderThread(file, onError);
  const interactive = createReaderThread(file, onError, 10_000);
  let snapshot = null;

  // 同一时段、同一版历史共用一份统计（含计算中的 Promise），搜索结果和用户正文不缓存。
  function dashboard() {
    const date = now();
    const stamp = [
      revision(),
      dayKey(date),
      date.getHours(),
      date.getTimezoneOffset(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ].join("/");
    if (snapshot?.stamp === stamp) return snapshot.promise;
    const promise = main.request("dashboard", date).catch((error) => {
      if (snapshot?.promise === promise) snapshot = null;
      throw error;
    });
    snapshot = { stamp, promise };
    return promise;
  }

  return {
    dashboard,
    renderExport: (options) => main.request("export", options),
    page: (options) => (interactive.active() || main.busy() ? interactive : main).request("page", options),
    close() {
      snapshot = null;
      const reason = new Error("History reader closed");
      return Promise.all([main.stop(reason), interactive.stop(reason)]);
    },
  };
}
