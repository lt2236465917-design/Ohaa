import { BookOpen, History, House, Settings, Workflow } from "lucide-react";
import { motion } from "motion/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import icon from "../../../../assets/icon.svg";

const NAV = [
  ["home", House, "hub.home"],
  ["models", Workflow, "hub.models"],
  ["history", History, "hub.history"],
  ["vocabulary", BookOpen, "hub.vocabulary"],
];

// 图标按钮 + 右侧 Tooltip；当前页一块圆角浅底（随路由滑动）
function RailButton({ label, active, flagged, onClick, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="rail-button"
          aria-label={label}
          aria-current={active ? "page" : undefined}
          onClick={onClick}
        >
          {active ? (
            <motion.span
              layoutId="sidebar-active"
              aria-hidden="true"
              className="rail-button-active"
              transition={{ duration: 0.22, ease: [0.25, 1, 0.5, 1] }}
            />
          ) : null}
          {children}
          {flagged ? <span className="rail-flag" aria-hidden="true" /> : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Shell({ route, onNavigate, onSettings, flagged, children }) {
  return (
    <div className="flex h-full flex-col">
      {/* 通顶标题带：可拖动窗口；macOS 红绿灯、Windows 系统按钮叠在带上，竖条从带下开始 */}
      <div className="drag title-band" aria-hidden="true" />
      <div className="grid min-h-0 flex-1 grid-cols-[var(--rail-width)_minmax(0,1fr)]">
        <aside className="drag shell-rail">
          <img className="rail-logo" src={icon} alt="" width="40" height="40" />
          <nav aria-label={t("hub.pages")}>
            <ul className="rail-nav">
              {NAV.map(([id, Icon, key]) => (
                <li key={id}>
                  <RailButton label={t(key)} active={route === id} onClick={() => onNavigate(id)}>
                    <Icon className="relative z-10 size-[1.125rem]" aria-hidden="true" />
                  </RailButton>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-auto">
            <RailButton label={t("hub.settings")} flagged={flagged} onClick={onSettings}>
              <Settings className="relative z-10 size-[1.125rem]" aria-hidden="true" />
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
