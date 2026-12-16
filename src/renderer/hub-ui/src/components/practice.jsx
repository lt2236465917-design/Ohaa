import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

export function Practice({ children, onClose, onEntered, onNavigate }) {
  const field = useRef(null);
  const [state, setState] = useState("empty");
  useEffect(() => {
    const input = field.current;
    // 仅在本地保留选区快照。交付前用户修改、移走光标或离开窗口，旧目标一律失效。
    let token = null;
    let start;
    let end;
    let value;
    function disarm() {
      if (token) window.ohaa.focusPractice?.(null);
      token = null;
      value = null;
    }
    function matches() {
      return input.selectionStart === start && input.selectionEnd === end && input.value === value;
    }
    function arm() {
      if (document.activeElement !== input || !document.hasFocus()) return disarm();
      if (token && matches()) return;
      start = input.selectionStart;
      end = input.selectionEnd;
      value = input.value;
      token = crypto.randomUUID();
      window.ohaa.focusPractice?.(token);
    }
    function edited() {
      onEntered(true);
      arm();
      setState(input.value ? "edited" : "empty");
    }
    const unsubscribeBegin = window.ohaa.onPracticeBegin?.((active) => {
      if (active !== token) return;
      onEntered(true);
      setState(input.value ? "edited" : "empty");
    });
    const unsubscribe = window.ohaa.onPracticeInsert?.((message) => {
      if (!token || token !== message.token || Date.now() > message.expires) return;
      const focused = document.hasFocus() && document.activeElement === input;
      let ok = false;
      if (focused && matches()) {
        const text = message.text.replace(/\r\n?/g, "\n");
        input.setRangeText(text, start, end, "end");
        ok = input.value === value.slice(0, start) + text + value.slice(end);
      }
      window.ohaa.confirmPractice(message.id, token, ok);
      setState(ok ? "inserted" : "failed");
      if (ok) {
        onEntered(true);
        arm();
      }
    });
    input.addEventListener("focus", arm);
    input.addEventListener("blur", disarm);
    input.addEventListener("input", edited);
    input.addEventListener("selectionchange", arm);
    window.addEventListener("focus", arm);
    window.addEventListener("blur", disarm);
    if (document.activeElement === document.body && !document.querySelector('[role="dialog"]')) input.focus();
    arm();
    return () => {
      disarm();
      unsubscribeBegin?.();
      unsubscribe?.();
      input.removeEventListener("focus", arm);
      input.removeEventListener("blur", disarm);
      input.removeEventListener("input", edited);
      input.removeEventListener("selectionchange", arm);
      window.removeEventListener("focus", arm);
      window.removeEventListener("blur", disarm);
    };
  }, [onEntered]);
  return (
    <div className="practice">
      <div className="first-instruction">
        <label htmlFor="practice-field" className="font-semibold">
          {t("home.practice")}
        </label>
        <p className="practice-chord" id="practice-hint">
          {children}
        </p>
        <Button
          className="ml-auto"
          size="icon-sm"
          variant="ghost"
          aria-label={t("home.closePractice")}
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <textarea
        ref={field}
        id="practice-field"
        rows={2}
        spellCheck={false}
        autoComplete="off"
        placeholder={t("home.example")}
        aria-describedby="practice-hint practice-result"
      />
      <div className="practice-footer">
        <p id="practice-result" role="status" data-state={state}>
          {state === "inserted" && <Check className="size-4 shrink-0" aria-hidden="true" />}
          {t(
            state === "failed"
              ? "home.practiceFailed"
              : state === "inserted"
                ? "home.inserted"
                : "home.practicePrivacy",
          )}
        </p>
        {state !== "empty" && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              field.current.value = "";
              field.current.focus();
              setState("empty");
            }}
          >
            {t("home.clearPractice")}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => onNavigate("history")}>
          {t("home.findResult")}
        </Button>
      </div>
    </div>
  );
}
