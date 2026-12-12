import { AudioLines, ChevronRight, CircleAlert, Keyboard, Languages, Mic, ScanText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { routeSummary } from "@/lib/route-summary";
import { chordKeycaps } from "../../../../hotkeys/chord.mjs";
import { modeName } from "../../../hub/engine/plaza-view.mjs";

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

export function DictationStatus({ setup, onNavigate, onSettings, onFix, first }) {
  if (!setup?.plaza) return null;
  const { summary, plaza } = setup;
  const way = plaza.ways[plaza.mode];
  const ready = summary?.ready;
  const needsFix = Boolean(summary?.missing?.length || summary?.degraded);
  const issue = summary?.missing?.length
    ? t("hub.missing", { items: t.list(summary.missing) })
    : summary?.degraded
      ? t.text(summary.degraded)
      : null;
  const models = way?.hops.map((hop) => hop.name).join(" → ");
  const status = ready ? (summary.degraded ? "manualPaste" : "ready") : needsFix ? "notReady" : "checking";
  const StatusIcon = needsFix ? CircleAlert : AudioLines;
  const chords = setup.hotkeyActions?.filter(({ when }) => when === "always") ?? [];
  const dictate = chords.find(({ id }) => id === "dictate")?.inEffect?.[0];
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
          </h2>
          {privacy ? <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{privacy}</p> : null}
        </div>
        <button
          type="button"
          className="route-link"
          title={[models, t("home.mode.open")].filter(Boolean).join(" · ")}
          onClick={() => onNavigate("models")}
        >
          <span className="min-w-0">
            <span className="block text-sm font-medium">{modeName(plaza.mode)}</span>
            {models ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{models}</span> : null}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
      {issue && (
        <div className="setup-issue">
          <span className="min-w-0 flex-1">{issue}</span>
          <Button size="sm" onClick={onFix}>
            {t("hub.fix")}
          </Button>
        </div>
      )}
      {first && ready && dictate?.length ? (
        <p className="first-instruction">
          <Keyboard className="size-4 shrink-0" aria-hidden="true" />
          {t
            .parts("home.firstHint", { key: { codes: dictate } })
            .map((part) =>
              typeof part === "string" ? part : <Keycaps key={part.codes.join("+")} chords={[part.codes]} />,
            )}
        </p>
      ) : null}
      <div className="shortcut-list">
        {chords.map(({ id, inEffect }) => {
          const Icon = icons[id] ?? Keyboard;
          return (
            <button
              type="button"
              key={id}
              onClick={() => onSettings("hotkeys")}
              title={t("preferences.hotkey")}
              className="shortcut-item"
            >
              <span className="flex items-center gap-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                {t(`actions.${id}.name`)}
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
