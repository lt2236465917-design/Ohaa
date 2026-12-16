import { parentPort, workerData } from "node:worker_threads";
import { SPOKEN_ACTIONS } from "../hotkeys/actions.mjs";
import { createTranslator } from "../i18n/index.mjs";
import { openHistory } from "../storage/history.mjs";
import { historyFilter, historyPage } from "../storage/history-filter.mjs";
import { insights } from "../usage/insights.mjs";
import { usageReport } from "../usage/report.mjs";
import { EXPORTS } from "./history-export.mjs";

// 统计和搜索共用一个连接。只读查询结束即释放读锁，不在主线程做全量分词和用量聚合。
const history = openHistory(workerData, { readOnly: true });
parentPort.on("message", ({ id, type, options }) => {
  try {
    let result;
    if (type === "page") result = historyPage(history.list, options);
    else if (type === "export") {
      const { filter, format, locale } = options;
      const rows = history.list({ ...historyFilter(filter), limit: null });
      const renderer = Object.hasOwn(EXPORTS, format) ? EXPORTS[format] : EXPORTS.md;
      const bytes = new TextEncoder().encode(renderer.render(rows, createTranslator(locale)));
      // 只把最终字节移交给主进程。保存路径和写入权限留在弹出保存对话框的一侧。
      parentPort.postMessage({ id, result: { count: rows.length, bytes } }, [bytes.buffer]);
      return;
    } else if (type === "dashboard") {
      const now = options;
      result = {
        insights: insights(history.dictations({ kinds: SPOKEN_ACTIONS }), { now }),
        usage: usageReport(history, { now }),
        unconfirmed: history.lastUnconfirmed(),
      };
    } else throw new TypeError("Unknown history query");
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
