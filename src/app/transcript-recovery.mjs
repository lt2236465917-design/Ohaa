// 仅当前一次听写可主动取回。原文不放进历史、日志或错误对象，计时器延迟时仍检查截止时间。
export function createTranscriptRecovery({ now = Date.now, lifetime = 8_000 } = {}) {
  let current = null;

  function clear(audioId) {
    if (!current || (audioId !== undefined && current.id !== audioId)) return;
    clearTimeout(current.timer);
    current = null;
  }

  function offer({ audioId, kind, text, recovery }, allowed) {
    if (!allowed || kind !== "dictate" || text || !audioId || typeof recovery !== "string" || !recovery.trim()) {
      return false;
    }
    clear();
    current = {
      id: audioId,
      text: recovery,
      until: now() + lifetime,
      timer: setTimeout(() => clear(audioId), lifetime),
    };
    return true;
  }

  function take(audioId) {
    if (!current || audioId !== current.id) return null;
    const text = now() < current.until ? current.text : null;
    clear();
    return text;
  }

  return { clear, offer, take };
}
