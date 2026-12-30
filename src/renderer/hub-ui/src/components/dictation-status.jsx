import { AudioLines, ChevronRight, CircleAlert, Keyboard, Languages, Mic, ScanText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Practice } from "@/components/practice";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { routeSummary } from "@/lib/route-summary";
import { fixLabel, missingText } from "@/lib/setup-action";
import { chordKeycaps } from "../../../../hotkeys/chord.mjs";
import { modeName } from "../../../hub/engine/plaza-view.mjs";
import { platformName } from "../../../shared/dom.mjs";

const icons = { dictate: Mic, translate: Languages, lookup: ScanText };

function Keycaps({ chords }) {
  return (
    <span className="inline-flex flex-wrap justify-end gap-1">
      {chords.map((codes, index) => (
        <span key={codes.join("+")} className="inline-flex items-center gap-1">
          {index > 0 ? <span className="px-1 text-xs">/</span> : null}
          {codes.map((code) => (
            <kbd key={code} className="cap">
              {t.text(chordKeycaps([code])[0])}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

// 听写就绪不代表两种翻译都可用。划词有独立的服务和密钥。
function shortcutInfo({ id, inEffect }, { translate, lookup, plaza }) {
  if (!inEffect?.length) return {};
  if (id === "translate" && translate?.problem) {
    return { note: t("home.voiceUnavailable"), title: t.text(translate.problem), section: "voice" };
  }
  if (id !== "lookup" || !lookup?.model) return {};
  const [vendor] = lookup.model.split("/");
  const custom = vendor === "custom";
  const source = plaza.platforms?.find((item) => item.id === vendor);
  if (!custom && !source) return {};
  const platform = custom ? t("plaza.custom.name") : platformName(source);
  if (custom ? !lookup.customKey || !lookup.customUrl : !source.key) {
    return { note: t("home.lookupSetup", { platform }), section: "lookup" };
  }
  return { title: t("home.lookupDestination", { platform }) };
}

export function DictationStatus({ setup, onNavigate, onSettings, onEngine, onFix, first, practice, children }) {
  const [open, setOpen] = useState(null);
  const start = useRef(null);
  useEffect(() => {
    if (practice) setOpen(true);
  }, [practice]);
  if (!setup?.plaza) return null;
  const { summary, plaza } = setup;
  const way = plaza.ways[plaza.mode];
  const ready = summary?.ready;
  const needsFix = Boolean(summary?.missing?.length || summary?.degraded);
  const issue = summary?.missing?.length
    ? missingText(summary.missing)
    : summary?.degraded
      ? t.text(summary.degraded)
      : null;
  const plan = plaza?.plans?.find((item) => item.active);
  const mode = plan ? t(`plans.${plan.id}.title`) : modeName(plaza.mode);
  const label = plan?.mlx ? `${mode} · ${t(`plans.tiers.${plan.tier}`)}` : mode;
  const models = way?.hops.map((hop) => hop.name).join(" → ");
  const status = ready ? (summary.degraded ? "manualPaste" : "ready") : needsFix ? "notReady" : "checking";
  const StatusIcon = needsFix ? CircleAlert : AudioLines;
  const chords = setup.hotkeyActions?.filter(({ when }) => when === "always") ?? [];
  const dictate = chords.find(({ id }) => id === "dictate")?.inEffect?.[0];
  // 权限或模型一度不可用时保留正在试写的内容和光标。
  const usable = ready && dictate?.length > 0;
  const showing = open ?? (first && usable);
  const privacy = setup.switchable
    ? routeSummary(way?.hops, plaza.platforms, setup.windowContext)
    : t("home.mode.locked");
  return (
    <section className="dictation-status" aria-labelledby="dictation-status" data-status={status}>
      <div className="status-line">
        <div className="min-w-0">
          <h2 id="dictation-status" className="flex items-center gap-2 text-lg font-semibold">
            <StatusIcon className="size-5 text-primary" aria-hidden="true" />
            <span role="status">{t(`home.${status}`)}</span>
            {usable && !showing ? (
              <Button
                ref={start}
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOpen(true);
                  requestAnimationFrame(() => document.getElementById("practice-field")?.focus());
                }}
              >
                {t("home.practice")}
              </Button>
            ) : null}
          </h2>
          {privacy ? <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{privacy}</p> : null}
        </div>
        {usable && !needsFix ? children : null}
        <button
          type="button"
          className="route-link"
          title={[models, t("home.mode.open")].filter(Boolean).join(" · ")}
          onClick={() => onNavigate("models")}
        >
          <span className="min-w-0">
            <span className="block text-sm font-medium">{label}</span>
            {models ? (
              <span className="mt-0.5 block text-xs text-balance text-muted-foreground wrap-anywhere">{models}</span>
            ) : null}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
      {ready && setup.key?.localFallback && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {t("setup.hybridFallback", { reason: t.text(setup.key.problem) })}
        </p>
      )}
      {issue && (
        <div className="setup-issue">
          <span className="min-w-0 flex-1">{issue}</span>
          <Button size="sm" onClick={onFix}>
            {fixLabel(setup)}
          </Button>
        </div>
      )}
      {showing ? (
        <Practice
          onNavigate={onNavigate}
          onEntered={setOpen}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => start.current?.focus());
          }}
        >
          {usable
            ? t
                .parts("home.firstHint", { key: { codes: dictate } })
                .map((part) =>
                  typeof part === "string" ? part : <Keycaps key={part.codes.join("+")} chords={[part.codes]} />,
                )
            : t("home.practiceWaiting")}
        </Practice>
      ) : null}
      <div className="shortcut-list">
        {chords.map((action) => {
          const { id, inEffect } = action;
          const { note, section, title } = shortcutInfo(action, setup);
          const Icon = icons[id] ?? Keyboard;
          return (
            <button
              type="button"
              key={id}
              onClick={() => (section ? onEngine({ section }) : onSettings("hotkeys"))}
              title={title ?? t(section ? "plaza.title" : "preferences.hotkey")}
              className="shortcut-item"
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {t(`actions.${id}.name`)}
                </span>
                {note ? <span className="shortcut-note">{note}</span> : null}
              </span>
              {inEffect?.length ? (
                <Keycaps chords={inEffect} />
              ) : (
                <span className="text-xs text-muted-foreground">{t("home.unbound")}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
