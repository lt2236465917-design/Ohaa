import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "../../../shared/setup-text.mjs";
import { t } from "./i18n.js";
import { attempt, problemText } from "./talk.js";

export function usePlayback(say) {
  const [playing, setPlaying] = useState(null);
  const current = useRef(null);

  const stop = useCallback(() => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    if (session.player) {
      session.player.onended = null;
      session.player.onerror = null;
      session.player.pause();
      URL.revokeObjectURL(session.url);
    }
    setPlaying(null);
  }, []);
  useEffect(() => stop, [stop]);

  async function togglePlay({ id }) {
    const same = id === current.current?.id;
    stop();
    if (same) return;
    const session = { id };
    current.current = session;
    setPlaying(id);
    function fail(reason) {
      if (current.current !== session) return;
      stop();
      say(t("history.playFailed", { reason }), { tone: "error" });
    }
    // IPC 读取可能比下一次点播晚返回，不能让旧的请求抢回播放权。
    const result = await attempt(() => window.ohaa.historyAudio(id));
    if (current.current !== session) return;
    if (!result.ok) return fail(problemText(result.problem));
    if (!result.result?.byteLength) return fail(t("history.noRecording"));
    try {
      const player = new Audio();
      session.player = player;
      session.url = URL.createObjectURL(new Blob([result.result], { type: "audio/webm" }));
      player.onended = () => {
        if (current.current === session) stop();
      };
      player.onerror = () => fail(t("history.unreadable"));
      player.src = session.url;
      await player.play();
    } catch (error) {
      fail(describeError(error));
    }
  }

  return { playing, togglePlay, stop };
}
