import { BookOpen, History, House, Search, Settings, Workflow } from "lucide-react";
import { BookOpenSolid, HistorySolid, HouseSolid, SettingsSolid, WorkflowSolid } from "@/components/rail-icons";
import { t } from "@/lib/i18n";
import icon from "../../../../assets/icon.ico";

// 侧栏、快捷键和命令面板只维护一份页面顺序。
export const PAGES = [
  ["home", House, "hub.home", HouseSolid],
  ["models", Workflow, "hub.models", WorkflowSolid],
  ["history", History, "hub.history", HistorySolid],
  ["vocabulary", BookOpen, "hub.vocabulary", BookOpenSolid],
];
export const ROUTES = PAGES.map(([name]) => name);
const mod = window.ohaa.platform === "darwin" ? "⌘" : "Ctrl+";

export function Shell({ route, onNavigate, onSettings, onCommand, settingsOpen, flagged, children }) {
  return (
    <div className="workspace">
      <div className="drag title-band" aria-hidden="true" />
      <aside className="drag shell-rail">
        <div className="rail-brand">
          <img src={icon} alt="" width="36" height="36" />
          <span>Ohaa</span>
        </div>
        <button
          type="button"
          className="rail-search"
          title={t("command.title")}
          aria-haspopup="dialog"
          onClick={onCommand}
        >
          <Search className="size-4" aria-hidden="true" />
          {t("hub.find")}
          <span className="rail-key" aria-hidden="true">
            {mod}K
          </span>
        </button>
        <nav aria-label={t("hub.pages")}>
          <ul className="rail-nav">
            {PAGES.map(([id, Icon, key, Solid], index) => {
              const selected = route === id && !settingsOpen;
              const Glyph = selected ? Solid : Icon;
              return (
                <li key={id}>
                  <button
                    type="button"
                    className="rail-button"
                    aria-current={route === id ? "page" : undefined}
                    data-selected={selected || undefined}
                    onClick={() => onNavigate(id)}
                    title={`${t(key)} · ${mod}${index + 1}`}
                  >
                    <Glyph className="size-[1.125rem]" aria-hidden="true" />
                    {t(key)}
                    <span className="rail-key" aria-hidden="true">
                      {mod}
                      {index + 1}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="mt-auto border-t border-border/60 pt-3">
          <button
            type="button"
            className="rail-button"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            data-selected={settingsOpen || undefined}
            title={`${t("hub.settings")} · ${mod},`}
            aria-keyshortcuts={window.ohaa.platform === "darwin" ? "Meta+," : "Control+,"}
            onClick={onSettings}
          >
            {settingsOpen ? (
              <SettingsSolid className="size-[1.125rem]" />
            ) : (
              <Settings className="size-[1.125rem]" aria-hidden="true" />
            )}
            {t("hub.settings")}
            {flagged ? <span className="rail-flag" aria-hidden="true" /> : null}
          </button>
        </div>
      </aside>
      <main key={route} className="workspace-main" aria-labelledby={`${route}-title`}>
        <div className="workspace-content">{children}</div>
      </main>
    </div>
  );
}

export function PageHeader({ title, id, lede, tools }) {
  return (
    <header className="page-header">
      <div className="min-w-0">
        <h1 id={id} className="text-[1.75rem] font-semibold tracking-tight">
          {title}
        </h1>
        {lede ? <div className="mt-1 text-sm text-muted-foreground">{lede}</div> : null}
      </div>
      {tools ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{tools}</div> : null}
    </header>
  );
}
