import { validAudioId } from "./delivery.mjs";

// 首页试说框也是一个交付目标。只接受当前窗口和当前光标的回执，失焦后不降级为系统粘贴。
export function createPracticeTarget(getWindow) {
  let target = null;
  let pending = null;
  const active = () => (getWindow()?.isFocused() ? target : null);
  const owns = (event) => {
    const contents = getWindow()?.webContents;
    return contents && event.sender === contents && event.senderFrame === contents.mainFrame;
  };

  function cancel() {
    pending?.settle(false);
  }
  function clear() {
    target = null;
    cancel();
  }

  return {
    begin() {
      // 原生窗口和页面焦点通知可能交错。曾被试说框认领的录音不能改走系统粘贴。
      const captured = target;
      // 清空上一次的成功标记，包括本次最终被取消、没有新插入的时候。
      if (captured && !captured.contents.isDestroyed()) captured.contents.send("practice:begin", captured.token);
      return captured && captured !== active() ? { inactive: true } : captured;
    },
    clear,
    cancel,
    focus(event, token) {
      if (!owns(event)) return;
      clear();
      if (validAudioId(token)) target = { token, contents: event.sender };
    },
    confirm(event, id, token, ok) {
      if (!owns(event) || pending?.id !== id || token !== target?.token) return;
      pending?.settle(ok === true);
    },
    insert(captured, id, text) {
      if (!captured || captured !== active() || pending) return { ok: false, reason: "changed" };
      return new Promise((resolve) => {
        const settle = (ok) => {
          clearTimeout(timer);
          pending = null;
          resolve(ok ? { ok } : { ok, reason: "unconfirmed" });
        };
        const timeout = 800;
        const timer = setTimeout(() => settle(false), timeout);
        pending = { id, settle };
        try {
          captured.contents.send("practice:insert", { id, text, token: captured.token, expires: Date.now() + timeout });
        } catch {
          settle(false);
        }
      });
    },
  };
}
