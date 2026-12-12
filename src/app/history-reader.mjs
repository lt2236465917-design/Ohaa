import { Worker } from "node:worker_threads";
import { dayKey } from "../usage/insights.mjs";

// 首页的统计和历史搜索都可能扫描整库。在看主窗口时才起只读线程，避免长历史拖慢全局热键和贴字。
// 同一时段、同一版历史共用一份统计（含计算中的 Promise），搜索结果和用户正文不缓存。
export function createHistoryReader({ file, now = () => new Date(), revision, onError = () => {} }) {
  let worker = null;
  let id = 0;
  let snapshot = null;
  const pending = new Map();

  function stop(reason) {
    const previous = worker;
    worker = null;
    snapshot = null;
    for (const request of pending.values()) request.reject(reason);
    pending.clear();
    return previous?.terminate();
  }

  function start() {
    const instance = new Worker(new URL("./history-reader-worker.mjs", import.meta.url), { workerData: file });
    worker = instance;
    instance.on("message", ({ id, result, error }) => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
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
      if (!worker) start();
      const job = ++id;
      worker.postMessage({ id: job, type, options });
      pending.set(job, { resolve, reject });
    });
  }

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
    const promise = request("dashboard", date).catch((error) => {
      if (snapshot?.promise === promise) snapshot = null;
      throw error;
    });
    snapshot = { stamp, promise };
    return promise;
  }

  return {
    dashboard,
    renderExport: (options) => request("export", options),
    page: (options) => request("page", options),
    close: () => stop(new Error("History reader closed")),
  };
}
