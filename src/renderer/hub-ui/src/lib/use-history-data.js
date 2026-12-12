import { useEffect, useRef, useState } from "react";
import { t } from "./i18n.js";
import { attempt, problemText } from "./talk.js";

// 只为当前页读取统计或历史。首次查询/重试显示加载状态，后台刷新保留已有内容。
// 历史查询的引用标识一组筛选和游标，换页、改筛选、卸载都会使旧请求失效。
export function useHistoryData(request = null) {
  const [state, setState] = useState(null);
  const retry = useRef(null);
  useEffect(() => {
    let disposed = false;
    let timer;
    let running = false;
    let again = false;
    async function load() {
      if (disposed) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      const response = await attempt(() => (request ? window.ohaa.historyPage(request) : window.ohaa.dashboard()));
      running = false;
      if (disposed) return;
      if (response.ok) setState({ request, ...response.result });
      else {
        const reason = problemText(response.problem) || t("hub.pageFailed");
        const error = request ? t("history.loadError", { reason }) : reason;
        setState((last) => ({ ...(last?.request === request ? last : {}), request, error }));
      }
      if (again) {
        again = false;
        load();
      }
    }
    function refresh(scope) {
      if (scope && scope !== "history" && (request || scope !== "usage")) return;
      clearTimeout(timer);
      timer = setTimeout(load, 160);
    }
    retry.current = () => {
      setState(null);
      clearTimeout(timer);
      load();
    };
    const unsubscribe = window.ohaa.onHistoryChanged(refresh);
    timer = setTimeout(load, request?.query.trim() ? 150 : 0);
    return () => {
      disposed = true;
      retry.current = null;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [request]);
  const loading = state?.request !== request;
  return { ...(loading ? {} : state), loading, retry: () => retry.current?.() };
}
