import { useRef, useState } from "react";

// 同一表单同一时间只应用一次。ref 在 React 下一次渲染前也能挡住连按回车。
export function useSubmission() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function submit(task) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      return await task();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return [busy, submit];
}
