import { X } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { chordKeycaps, chordString, chordsText, chordText, sortChord } from "../../../../hotkeys/chord.mjs";
import { describeError } from "../../../shared/setup-text.mjs";

// 跨窗格保留序号，迟到的上一次录键结果不能落到新挂载的编辑器。
let lastToken = 0;

const stopHelper = (reason) => attempt(() => window.ohaa.stopRecordingHotkey(reason));

export function HotkeyEditor({ actions, blocker, onChanged, hotkeyEvent, onPermissions }) {
  const [recording, setRecording] = useState(null);
  const [notes, setNotes] = useState({});
  const recordingRef = useRef(null);
  const root = useRef(null);
  const changing = useRef(false);

  const focusBinding = useCallback((action, index = 0) => {
    requestAnimationFrame(() => {
      const row = root.current?.querySelector(`[data-binding="${action}"]`);
      if (
        !row ||
        (document.activeElement !== document.body &&
          !row.contains(document.activeElement) &&
          !document.activeElement.closest('[role="dialog"]'))
      )
        return;
      const chords = row.querySelectorAll("button[data-chord]");
      (chords[index] ?? chords[0] ?? row.querySelector("button:enabled"))?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    recordingRef.current = recording;
  }, [recording]);

  useEffect(() => {
    return () => {
      if (recordingRef.current) stopHelper("left");
    };
  }, []);

  useEffect(() => {
    if (blocker && recordingRef.current) {
      stopHelper("unavailable");
      recordingRef.current = null;
      setRecording(null);
    }
  }, [blocker]);

  useEffect(() => {
    const onPointer = (event) => {
      if (!recordingRef.current) return;
      if (event.target instanceof Element && event.target.closest("[data-hotkey-keep]")) return;
      stopHelper("elsewhere");
      recordingRef.current = null;
      setRecording(null);
    };
    // 原生监听通常会先收到 esc。页面也收到时只结束这次录制，保留设置窗口。
    const onKey = (event) => {
      const active = recordingRef.current;
      if (event.key !== "Escape" || !active) return;
      event.preventDefault();
      event.stopPropagation();
      recordingRef.current = null;
      setRecording(null);
      stopHelper("reclick");
      focusBinding(active.action, active.index);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [focusBinding]);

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
      onChanged().then(() => focusBinding(current.action, current.index));
    } else {
      recordingRef.current = null;
      setRecording(null);
      if (payload.reason === "timeout" || payload.reason === "changed") {
        setNotes((old) => ({
          ...old,
          [current.action]: { text: t(`hotkeyRecord.${payload.reason}`), tone: "problem" },
        }));
      }
      if (["cancelled", "timeout", "changed"].includes(payload.reason)) focusBinding(current.action, current.index);
    }
  }, [hotkeyEvent, onChanged, focusBinding]);

  async function start(action, index) {
    if (action.env || changing.current) return;
    if (blocker) {
      setNotes((notesNow) => ({ ...notesNow, [action.id]: { text: t(blocker), tone: "problem" } }));
      return;
    }
    const at = index ?? action.chords.length;
    const token = ++lastToken;
    const next = { action: action.id, index: at, token, codes: [], unknown: false, tooMany: false, reason: null };
    recordingRef.current = next;
    setRecording(next);
    focusBinding(action.id, at);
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
    stopHelper(reason);
    if (recording) focusBinding(recording.action, recording.index);
  }

  async function run(actionId, task, feedback) {
    if (changing.current) return;
    if (recordingRef.current) stop("elsewhere");
    changing.current = true;
    setNotes((old) => ({ ...old, [actionId]: null }));
    try {
      const result = await attempt(task);
      const text = !result.ok
        ? problemText(result.problem)
        : result.result?.note
          ? t.text(result.result.note)
          : t(feedback);
      setNotes((old) => ({ ...old, [actionId]: { text, tone: result.ok ? "ok" : "problem" } }));
      await onChanged();
      if (result.ok) focusBinding(actionId);
    } finally {
      changing.current = false;
    }
  }

  function noteOf(action) {
    const live = recording?.action === action.id ? recording : null;
    if (live?.reason)
      return {
        text: (
          <>
            {problemText(live.reason)} · {t("hotkeyRecord.retry")}
          </>
        ),
        tone: "problem",
      };
    if (live?.tooMany) return { text: t("hotkeyRecord.tooMany"), tone: "problem" };
    if (live)
      return { text: t(action.when === "capturing" ? "hotkeyRecord.hintCapturing" : "hotkeyRecord.hint"), tone: "" };
    if (action.env) return { text: t("hotkeyRecord.envOverride", { variable: action.env }), tone: "" };
    const problems = action.problems ?? [];
    if (problems.length) {
      return {
        tone: "problem",
        text: problems
          .map((item) =>
            item.fallback
              ? t("hotkeyProblem.fallback", {
                  action: t(`actions.${action.id}.name`),
                  chord: chordsText(item.fallback),
                })
              : t("hotkeyProblem.chord", {
                  action: t(`actions.${action.id}.name`),
                  chord: chordText(item.chord),
                  reason: item.reason,
                }),
          )
          .join(" · "),
      };
    }
    return notes[action.id] ?? null;
  }

  return (
    <div ref={root} className="space-y-1">
      {blocker ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3 text-sm">
          <span role="status">{t(blocker)}</span>
          <Button size="sm" variant="secondary" onClick={onPermissions}>
            {t("hotkeyRecord.repair")}
          </Button>
        </div>
      ) : (
        <p className="mb-3 text-xs text-muted-foreground">{t("hotkeyRecord.edit")}</p>
      )}
      {actions.map((action) => {
        const adding = recording?.action === action.id && recording.index >= action.chords.length;
        const isDefault =
          JSON.stringify(action.chords.map(chordString)) === JSON.stringify(action.defaults.map(chordString));
        const full = action.chords.length >= action.max;
        const note = noteOf(action);
        return (
          <div key={action.id} data-binding={action.id} className="border-b border-border/70 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium">{t(`actions.${action.id}.name`)}</p>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {recording?.action === action.id && (
                  <Button size="sm" variant="secondary" data-hotkey-keep="" onClick={() => stop("reclick")}>
                    {t("hotkeyRecord.stop")}
                  </Button>
                )}
                {!action.chords.length && !adding && (
                  <span className="text-xs text-muted-foreground">{t("hotkeyRecord.off")}</span>
                )}
                {/* 键帽排最右对齐，操作按钮在键帽左边 */}
                {isDefault || action.env || recording?.action === action.id ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("hotkeyRecord.resetLabel", { action: t(`actions.${action.id}.name`) })}
                    onClick={() => run(action.id, () => window.ohaa.resetHotkey(action.id), "hotkeyRecord.restored")}
                  >
                    {t("hotkeyRecord.reset")}
                  </Button>
                )}
                {recording?.action !== action.id && action.when !== "capturing" && !action.env ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    data-hotkey-keep=""
                    disabled={full || Boolean(blocker)}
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
                    blocked={Boolean(blocker)}
                    live={recording?.action === action.id && recording.index === index ? recording : null}
                    onStart={() =>
                      recording?.action === action.id && recording.index === index
                        ? stop("reclick")
                        : start(action, index)
                    }
                    onRemove={() =>
                      run(action.id, () => window.ohaa.removeHotkey(action.id, index), "hotkeyRecord.removed")
                    }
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
              <p
                id={`notice-${action.id}`}
                role={note.tone === "problem" ? "alert" : "status"}
                className={cn(
                  "mt-1 text-xs wrap-anywhere",
                  note.tone === "problem" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {note.text}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Chord({ action, codes, live, onStart, onRemove, blocked = false }) {
  const text = codes ? t.text(chordText(codes)) : "";
  const problem =
    codes && action.problems?.find((item) => item.chord && chordString(item.chord) === chordString(codes));
  const removable = codes && !live && !action.env && (action.clearable || action.chords.length > 1);
  const caps = live ? (live.codes.length > 0 ? chordKeycaps(live.codes) : []) : codes ? chordKeycaps(codes) : [];
  return (
    <span
      className={cn(
        "chord-group inline-flex items-center gap-1 rounded-[var(--radius-control)] px-1",
        (live?.reason || live?.tooMany || problem) && "ring-1 ring-destructive",
      )}
      title={problem ? t.text(problem.reason) : undefined}
      data-hotkey-keep=""
    >
      <button
        type="button"
        className="chord-edit inline-flex min-h-7 items-center gap-1 rounded-[var(--radius-control)] px-1 disabled:cursor-not-allowed"
        data-chord=""
        aria-pressed={Boolean(live)}
        aria-describedby={live || problem ? `notice-${action.id}` : undefined}
        data-hotkey-keep=""
        disabled={(Boolean(action.env) || blocked) && !live}
        aria-label={
          live
            ? [t("hotkeyRecord.prompt"), ...caps.map((cap) => t.text(cap))].join(" ")
            : t("hotkeyRecord.change", { chord: text })
        }
        onClick={onStart}
      >
        {caps.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("hotkeyRecord.prompt")}</span>
        ) : (
          sortChord(live ? live.codes : codes).map((code, index) => (
            <Fragment key={code}>
              {index > 0 && <span className="text-xs text-muted-foreground">+</span>}
              <kbd className="cap">{t.text(chordKeycaps([code])[0])}</kbd>
            </Fragment>
          ))
        )}
        {live?.unknown ? <kbd className="cap">?</kbd> : null}
      </button>
      {removable && onRemove ? (
        <button
          type="button"
          className="chord-clear remove-action grid min-h-6 min-w-6 place-items-center rounded-[var(--radius-control)] text-muted-foreground"
          data-hotkey-keep=""
          aria-label={t("hotkeyRecord.remove", { chord: text })}
          onClick={onRemove}
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}
