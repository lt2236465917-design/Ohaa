import { BookOpen, History, House, Settings, Workflow } from "lucide-react";
import { BookOpenSolid, HistorySolid, HouseSolid, SettingsSolid, WorkflowSolid } from "@/components/rail-icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import icon from "../../../../assets/icon.svg";

// 每一页两个图标：平时是线条，选中那一页换成实心
const NAV = [
  ["home", House, HouseSolid, "hub.home"],
  ["models", Workflow, WorkflowSolid, "hub.models"],
  ["history", History, HistorySolid, "hub.history"],
  ["vocabulary", BookOpen, BookOpenSolid, "hub.vocabulary"],
];

// 图标按钮 + 右侧 Tooltip；当前页贴着图标一块圆角淡主题色底，点了直接切过去，不做滑动
// aria-current 只给真正的页面路由；设置弹窗用 aria-haspopup/aria-expanded，选中态一律走 data-selected
function RailButton({ label, active, selected = active, expanded, flagged, onClick, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="rail-button"
          aria-label={label}
          aria-current={active ? "page" : undefined}
          aria-haspopup={expanded === undefined ? undefined : "dialog"}
          aria-expanded={expanded}
          data-selected={selected || undefined}
          onClick={onClick}
        >
          {children}
          {flagged ? <span className="rail-flag" aria-hidden="true" /> : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Shell({ route, onNavigate, onSettings, settingsOpen, flagged, children }) {
  return (
    <div className="flex h-full flex-col">
      {/* 通顶标题带：可拖动窗口；macOS 红绿灯、Windows 系统按钮叠在带上，竖条从带下开始 */}
      <div className="drag title-band" aria-hidden="true" />
      <div className="grid min-h-0 flex-1 grid-cols-[var(--rail-width)_minmax(0,1fr)]">
        <aside className="drag shell-rail">
          <img className="rail-logo" src={icon} alt="" width="40" height="40" />
          <nav aria-label={t("hub.pages")}>
            <ul className="rail-nav">
              {NAV.map(([id, Icon, Solid, key]) => (
                <li key={id}>
                  <RailButton
                    label={t(key)}
                    active={route === id}
                    selected={route === id && !settingsOpen}
                    onClick={() => onNavigate(id)}
                  >
                    {route === id && !settingsOpen ? (
                      <Solid className="relative z-10 size-[1.125rem]" />
                    ) : (
                      <Icon className="relative z-10 size-[1.125rem]" aria-hidden="true" />
                    )}
                  </RailButton>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-auto">
            <RailButton
              label={t("hub.settings")}
              selected={settingsOpen}
              expanded={settingsOpen}
              flagged={flagged}
              onClick={onSettings}
            >
              {settingsOpen ? (
                <SettingsSolid className="relative z-10 size-[1.125rem]" />
              ) : (
                <Settings className="relative z-10 size-[1.125rem]" aria-hidden="true" />
              )}
            </RailButton>
          </div>
        </aside>
        <div className="win-pad min-h-0 min-w-0 overflow-y-auto px-8 pt-4 pb-12">{children}</div>
      </div>
    </div>
  );
}

export function PageHeader({ title, id, lede, tools }) {
  return (
    <header className="mb-8 flex items-center justify-between gap-6">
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
