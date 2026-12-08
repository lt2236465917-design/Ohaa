import { BookOpen, History, House, Info, Search, Settings, Workflow } from "lucide-react";
import { motion } from "motion/react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import icon from "../../../../assets/icon.svg";

const NAV = [
  ["home", House, "hub.home"],
  ["models", Workflow, "hub.models"],
  ["history", History, "hub.history"],
  ["vocabulary", BookOpen, "hub.vocabulary"],
];

export function Shell({ route, onNavigate, onSettings, onAbout, onOpenCommand, version, flagged, children }) {
  return (
    <div className="grid h-full grid-cols-[13.5rem_minmax(0,1fr)]">
      <aside className="drag m-2 flex flex-col rounded-2xl bg-[var(--glass)] px-3 pt-14 pb-3 backdrop-blur-xl">
        <p className="mb-4 flex items-center gap-2 px-2 text-lg font-semibold tracking-tight">
          <img src={icon} alt="" width="22" height="22" />
          Ohaa
        </p>
        {onOpenCommand ? (
          <button
            type="button"
            onClick={onOpenCommand}
            title={t("command.title")}
            className="mb-4 flex w-full items-center gap-2 rounded-xl border border-border/70 bg-[var(--fill-hover)] px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-[var(--fill-selected)] hover:text-foreground"
          >
            <Search className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-left">{t("command.trigger")}</span>
            <kbd className="cap">{window.ohaa?.platform === "win32" ? "Ctrl K" : "⌘K"}</kbd>
          </button>
        ) : null}
        <nav aria-label={t("hub.pages")}>
          <ul className="space-y-1">
            {NAV.map(([id, Icon, key]) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={route === id ? "page" : undefined}
                  onClick={() => onNavigate(id)}
                  className={cn(
                    "relative flex w-full items-center gap-2 rounded-full px-3 py-2 text-sm transition-colors",
                    route === id
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:bg-[var(--fill-hover)] hover:text-foreground",
                  )}
                >
                  {route === id ? (
                    <motion.span
                      layoutId="sidebar-active"
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-[var(--fill-selected)]"
                      transition={{ duration: 0.22, ease: [0.25, 1, 0.5, 1] }}
                    />
                  ) : null}
                  <Icon className="relative z-10 size-4" aria-hidden="true" />
                  <span className="relative z-10">{t(key)}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-auto flex items-center gap-1 px-1">
          <button
            type="button"
            className="relative rounded-full p-2 hover:bg-[var(--fill-hover)]"
            aria-label={t("hub.settings")}
            title={t("hub.settings")}
            onClick={onSettings}
          >
            <Settings className="size-4" aria-hidden="true" />
            {flagged ? <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary" /> : null}
          </button>
          <button
            type="button"
            className="rounded-full p-2 hover:bg-[var(--fill-hover)]"
            aria-label={t("hub.about")}
            title={t("hub.about")}
            onClick={onAbout}
          >
            <Info className="size-4" aria-hidden="true" />
          </button>
          <p className="ml-auto text-xs text-muted-foreground">{version ? `v${version}` : ""}</p>
        </div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="drag h-3 shrink-0" />
        <div className="win-pad min-h-0 flex-1 overflow-y-auto px-8 pb-12">{children}</div>
      </div>
    </div>
  );
}

export function PageHeader({ title, id, lede, tools }) {
  return (
    <header className="mb-8 flex items-end justify-between gap-6">
      <div className="min-w-0">
        <h1 id={id} className="text-[1.75rem] font-semibold tracking-tight">
          {title}
        </h1>
        {lede ? <div className="mt-2 text-sm text-muted-foreground">{lede}</div> : null}
      </div>
      {tools ? <div className="flex shrink-0 items-center gap-2">{tools}</div> : null}
    </header>
  );
}
