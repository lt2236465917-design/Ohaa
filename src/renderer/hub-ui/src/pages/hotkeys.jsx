import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { chordKeycaps, chordString, chordsText, chordText, sortChord } from "../../../../hotkeys/chord.mjs";
import { describeError } from "../../../shared/setup-text.mjs";

export function HotkeyEditor({ actions, blocker, onChanged, hotkeyEvent }) {
  const [recording, setRecording] = useState(null);
  const [notes, setNotes] = useState({});
  const recordingRef = useRef(null);
  const tokenRef = useRef(0);

  useEffect(() => {
    recordingRef.current = recording;
  }, [recording]);

  useEffect(() => {
    return () => {
      if (recordingRef.current) window.ohaa.stopRecordingHotkey("left");
    };
  }, []);

  useEffect(() => {
    if (blocker && recordingRef.current) {
      window.ohaa.stopRecordingHotkey("unavailable");
      recordingRef.current = null;
      setRecording(null);
    }
  }, [blocker]);

  useEffect(() => {
    const onPointer = (event) => {
      if (!recordingRef.current) return;
      if (event.target instanceof Element && event.target.closest("[data-hotkey-keep]")) return;
      window.ohaa.stopRecordingHotkey("elsewhere");
      recordingRef.current = null;
      setRecording(null);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, []);

  useEffect(() => {
    const payload = hotkeyEvent;
    const current = recordingRef.current;
    if (!payload || !current || payload.token !== current.token) return;
    if (payload.state === "recording") {
      setRecording({
        ...current,
        codes: payload.codes,
        unknown: payload.unknown,
        tooMany: payload.tooMany,
        reason: payload.codes.length > 0 ? null : current.reason,
      });
    } else if (payload.state === "rejected") {
      setRecording({ ...current, codes: payload.codes, unknown: false, tooMany: false, reason: payload.reason });
    } else if (payload.state === "saved") {
      recordingRef.current = null;
      setRecording(null);
      setNotes((notesNow) => ({
        ...notesNow,
        [payload.action]: {
          text: payload.note ? t.text(payload.note) : t("hotkeyRecord.saved"),
          tone: payload.note ? "" : "ok",
        },
      }));
      onChanged();
    } else {
      recordingRef.current = null;
      setRecording(null);
    }
  }, [hotkeyEvent, onChanged]);

  async function start(action, index) {
    if (action.env) return;
    if (blocker) {
      setNotes((notesNow) => ({ ...notesNow, [action.id]: { text: t(blocker), tone: "problem" } }));
      return;
    }
    const at = index ?? action.chords.length;
    const token = ++tokenRef.current;
    const next = { action: action.id, index: at, token, codes: [], unknown: false, tooMany: false, reason: null };
    recordingRef.current = next;
    setRecording(next);
    setNotes((notesNow) => ({ ...notesNow, [action.id]: null }));
    try {
      await window.ohaa.recordHotkey(action.id, index ?? null, token);
    } catch (error) {
      if (recordingRef.current?.token !== token) return;
      recordingRef.current = null;
      setRecording(null);
      setNotes((notesNow) => ({ ...notesNow, [action.id]: { text: describeError(error), tone: "problem" } }));
    }
  }

  function stop(reason) {
    recordingRef.current = null;
    setRecording(null);
    window.ohaa.stopRecordingHotkey(reason);
  }

  async function run(actionId, task) {
    setNotes((notesNow) => ({ ...notesNow, [actionId]: null }));
    const result = await attempt(task);
    if (!result.ok) {
      setNotes((notesNow) => ({ ...notesNow, [actionId]: { text: problemText(result.problem), tone: "problem" } }));
    } else if (result.result?.note) {
      setNotes((notesNow) => ({ ...notesNow, [actionId]: { text: t.text(result.result.note), tone: "" } }));
    }
    await onChanged();
  }

  function noteOf(action) {
    const live = recording?.action === action.id ? recording : null;
    if (live?.reason) return { text: t.text(live.reason), tone: "problem" };
    if (live?.tooMany) return { text: t("hotkeyRecord.tooMany"), tone: "problem" };
    if (live)
      return { text: t(action.when === "capturing" ? "hotkeyRecord.hintCapturing" : "hotkeyRecord.hint"), tone: "" };
    if (notes[action.id]) return notes[action.id];
    if (action.env) return { text: t("hotkeyRecord.envOverride", { variable: action.env }), tone: "" };
    const fallback = action.problems?.find((item) => item.fallback);
    if (fallback) {
      return {
        text: t("hotkeyProblem.fallback", {
          action: t(`actions.${action.id}.name`),
          chord: chordsText(fallback.fallback),
        }),
        tone: "problem",
      };
    }
    return null;
  }

  return (
    <div className="space-y-1" title={blocker ? t(blocker) : undefined}>
      {actions.map((action) => {
        const adding = recording?.action === action.id && recording.index >= action.chords.length;
        const isDefault =
          JSON.stringify(action.chords.map(chordString)) === JSON.stringify(action.defaults.map(chordString));
        const full = action.chords.length >= action.max;
        const note = noteOf(action);
        return (
          <div key={action.id} className="border-b border-border/70 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium">{t(`actions.${action.id}.name`)}</p>
              <div className="flex flex-wrap items-center gap-2">
                {/* 键帽排最右对齐，操作按钮在键帽左边 */}
                {isDefault || action.env ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("hotkeyRecord.resetLabel", { action: t(`actions.${action.id}.name`) })}
                    onClick={() => run(action.id, () => window.ohaa.resetHotkey(action.id))}
                  >
                    {t("hotkeyRecord.reset")}
                  </Button>
                )}
                {!adding && action.when !== "capturing" && !action.env ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    data-hotkey-keep=""
                    disabled={full}
                    title={full ? t("hotkeyRecord.limit", { count: action.max }) : undefined}
                    aria-label={t("hotkeyRecord.addLabel", { action: t(`actions.${action.id}.name`) })}
                    onClick={() => start(action, null)}
                  >
                    {t("hotkeyRecord.add")}
                  </Button>
                ) : null}
                {action.chords.map((codes, index) => (
                  <Chord
                    key={chordString(codes)}
                    action={action}
                    codes={codes}
                    live={recording?.action === action.id && recording.index === index ? recording : null}
                    onStart={() =>
                      recording?.action === action.id && recording.index === index
                        ? stop("reclick")
                        : start(action, index)
                    }
                    onRemove={() => run(action.id, () => window.ohaa.removeHotkey(action.id, index))}
                  />
                ))}
                {adding ? (
                  <Chord
                    action={action}
                    codes={null}
                    index={action.chords.length}
                    live={recording}
                    onStart={() => stop("reclick")}
                    onRemove={null}
                  />
                ) : null}
              </div>
            </div>
            {note ? (
              <p className={cn("mt-1 text-xs", note.tone === "problem" ? "text-destructive" : "text-muted-foreground")}>
                {note.text}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Chord({ action, codes, live, onStart, onRemove }) {
  const text = codes ? t.text(chordText(codes)) : "";
  const problem =
    codes && action.problems?.find((item) => item.chord && chordString(item.chord) === chordString(codes));
  const removable = codes && !live && !action.env && (action.clearable || action.chords.length > 1);
  const caps = live ? (live.codes.length > 0 ? chordKeycaps(live.codes) : []) : codes ? chordKeycaps(codes) : [];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-muted px-1",
        (live?.reason || live?.tooMany || problem) && "ring-1 ring-destructive",
      )}
      title={problem ? t.text(problem.reason) : undefined}
      data-hotkey-keep=""
    >
      <button
        type="button"
        className="inline-flex items-center gap-1 px-1"
        data-hotkey-keep=""
        disabled={Boolean(action.env) && !live}
        aria-label={live ? t("hotkeyRecord.prompt") : t("hotkeyRecord.change", { chord: text })}
        onClick={onStart}
      >
        {caps.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("hotkeyRecord.prompt")}</span>
        ) : (
          sortChord(live ? live.codes : codes).map((code) => (
            <kbd key={code} className="cap">
              {t.text(chordKeycaps([code])[0])}
            </kbd>
          ))
        )}
        {live?.unknown ? <kbd className="cap">?</kbd> : null}
      </button>
      {removable && onRemove ? (
        <button
          type="button"
          className="px-1 text-xs text-muted-foreground"
          data-hotkey-keep=""
          aria-label={t("hotkeyRecord.remove", { chord: text })}
          onClick={onRemove}
        >
          ×
        </button>
      ) : null}
    </span>
  );
}
