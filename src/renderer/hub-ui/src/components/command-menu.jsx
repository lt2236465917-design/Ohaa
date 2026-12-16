import { Command } from "cmdk";
import {
  ChartColumn,
  Check,
  Clipboard,
  Download,
  HardDrive,
  KeyRound,
  ListRestart,
  Mic,
  Plus,
  Search,
  Settings,
  Sliders,
} from "lucide-react";
import { ThemeDot } from "@/components/theme-swatch";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { changeMode } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { PAGES } from "@/shell";
import { modeName } from "../../../hub/engine/plaza-view.mjs";

const SETTINGS_PANES = [
  ["general", "preferences.general"],
  ["hotkeys", "preferences.hotkey"],
  ["translation", "preferences.translation"],
  ["permissions", "preferences.permissions"],
  ["advanced", "preferences.advanced"],
];

// 搜索只匹配显示文案和明确的别名。内部模式 local 实际是混合识别，不能用作本地识别的搜索结果。
function matchCommand(value, query, keywords = []) {
  const search = query.trim().toLowerCase();
  const names = [value, ...keywords].map((word) => word.toLowerCase());
  if (names.includes(search)) return 1;
  if (names.some((name) => name.startsWith(search))) return 0.9;
  return search.split(/\s+/).every((part) => names.some((name) => name.includes(part))) ? 0.7 : 0;
}

export function CommandMenu({
  open,
  onOpenChange,
  route,
  onNavigate,
  onOpenSettings,
  onEngine,
  setup,
  refreshSetup,
  say,
  onCopy,
}) {
  const modes = setup?.switchable && setup?.plaza?.ways ? Object.keys(setup.plaza.ways) : [];
  const activeMode = setup?.plaza?.mode;
  const activeRoute = setup?.plaza?.ways?.[activeMode];
  const keyPlatform =
    setup?.key?.vendor?.id ??
    activeRoute?.needs?.find((need) => need.kind === "key")?.platform ??
    activeRoute?.hops?.find((hop) => hop.platform !== "local")?.platform;
  const settingsTerms = {
    general: [
      "preferences.language",
      "preferences.livePreview",
      "preferences.openAtLogin",
      ...(window.ohaa.platform === "darwin" ? ["preferences.windowContext"] : []),
    ],
    translation: ["actions.translate.name", "actions.lookup.name"],
    permissions: window.ohaa.platform === "darwin" ? ["permissions.listen", "permissions.trusted"] : [],
    advanced: [
      "preferences.storage.title",
      "preferences.update.title",
      "preferences.acceleration",
      "preferences.modelSource",
    ],
  };
  const themes = setup?.theme?.choices ?? [];
  const activeTheme = setup?.theme?.value;

  function closeAndRun(fn) {
    onOpenChange(false);
    fn();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        fallbackFocusId="rail-search"
        className="command-dialog max-w-lg translate-y-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">{t("command.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("command.placeholder")}</DialogDescription>
        <Command label={t("command.title")} filter={matchCommand} className="flex flex-col">
          <div className="command-search flex items-center gap-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Command.Input
              placeholder={t("command.placeholder")}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Command.List className="command-list overflow-y-auto">
            <Command.Empty className="py-8 text-center text-sm text-muted-foreground">
              {t("command.empty")}
            </Command.Empty>

            <Command.Group heading={t("command.groups.pages")}>
              {PAGES.map(([id, Icon, key]) => (
                <Command.Item
                  key={`page-${id}`}
                  value={t(key)}
                  keywords={id === "history" ? [id, t("command.historyKeywords")] : [id]}
                  onSelect={() => closeAndRun(() => onNavigate(id))}
                  className="command-item"
                >
                  <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1">{t(key)}</span>
                  {route === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group heading={t("command.groups.settings")}>
              {SETTINGS_PANES.map(([id, key]) => (
                <Command.Item
                  key={`settings-${id}`}
                  value={`${t("hub.settings")} ${t(key)} ${id} ${(settingsTerms[id] ?? []).map((term) => t(term)).join(" ")}`}
                  onSelect={() => closeAndRun(() => onOpenSettings(id))}
                  className="command-item"
                >
                  <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1">
                    {t("hub.settings")} · {t(key)}
                  </span>
                </Command.Item>
              ))}
              <Command.Item
                value={t("preferences.outputScript")}
                keywords={setup?.outputScript?.choices.map((id) => t(`outputScripts.${id}`))}
                onSelect={() => closeAndRun(() => onOpenSettings("general", "output-script"))}
                className="command-item"
              >
                <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>
                  {t("preferences.general")} · {t("preferences.outputScript")}
                </span>
              </Command.Item>
              <Command.Item
                value={t("preferences.localModelMemory")}
                keywords={t("command.memoryKeywords").split(" ")}
                onSelect={() => closeAndRun(() => onOpenSettings("advanced", "memory"))}
                className="command-item"
              >
                <HardDrive className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>
                  {t("preferences.advanced")} · {t("preferences.localModelMemory")}
                </span>
              </Command.Item>
              <Command.Item
                value={`${t("preferences.saveRecordings")} ${t("command.audioKeywords")}`}
                onSelect={() => closeAndRun(() => onOpenSettings("general", "save-recordings"))}
                className="command-item"
              >
                <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>
                  {t("preferences.general")} · {t("preferences.saveRecordings")}
                </span>
              </Command.Item>
              <Command.Item
                value={`${t("permissions.microphone")} ${t("preferences.permissions")} ${t("command.micKeywords")}`}
                onSelect={() => closeAndRun(() => onOpenSettings("permissions", "permission-microphone"))}
                className="command-item"
              >
                <Mic className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>
                  {t("preferences.permissions")} · {t("permissions.microphone")}
                </span>
              </Command.Item>
              {setup?.plaza?.platforms?.some((item) => item.id === "custom") && (
                <Command.Item
                  value={t("plaza.custom.name")}
                  keywords={t("command.customKeywords").split(" ")}
                  onSelect={() => closeAndRun(() => onEngine({ section: "voice", keys: true, platform: "custom" }))}
                  className="command-item"
                >
                  <Sliders className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>
                    {t("hub.models")} · {t("plaza.custom.name")}
                  </span>
                </Command.Item>
              )}
              {setup?.plaza && (
                <Command.Item
                  value={`${t("plaza.keys.title")} ${t("command.keysKeywords")}`}
                  onSelect={() => closeAndRun(() => onEngine({ section: "voice", keys: true, platform: keyPlatform }))}
                  className="command-item"
                >
                  <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>
                    {t("hub.models")} · {t("plaza.keys.title")}
                  </span>
                </Command.Item>
              )}
            </Command.Group>

            {modes.length > 0 ? (
              <Command.Group heading={t("command.groups.modes")}>
                {modes.map((id) => (
                  <Command.Item
                    key={`mode-${id}`}
                    value={modeName(id)}
                    keywords={[
                      t("command.groups.modes"),
                      t("command.switchMode", { mode: modeName(id) }),
                      ...t(`command.modeKeywords.${id}`).split(" "),
                    ]}
                    onSelect={() =>
                      closeAndRun(() => {
                        if (id !== activeMode) return changeMode(id, { refresh: refreshSetup, say });
                      })
                    }
                    className="command-item"
                  >
                    <Sliders className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span className="flex-1">
                      {id === activeMode ? modeName(id) : t("command.switchMode", { mode: modeName(id) })}
                    </span>
                    {activeMode === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {themes.length > 0 ? (
              <Command.Group heading={t("command.groups.themes")}>
                {themes.map((id) => (
                  <Command.Item
                    key={`theme-${id}`}
                    value={`${t("command.groups.themes")} ${t(`themes.${id}.name`)} ${id}`}
                    onSelect={() =>
                      closeAndRun(async () => {
                        const result = await attempt(() => window.ohaa.setTheme(id));
                        if (!result.ok) {
                          say(t("preferences.themeFailed", { reason: problemText(result.problem) }), {
                            tone: "error",
                          });
                          return;
                        }
                        await refreshSetup();
                      })
                    }
                    className="command-item"
                  >
                    <ThemeDot id={id} />
                    <span className="flex-1">{t(`themes.${id}.name`)}</span>
                    {activeTheme === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading={t("command.groups.actions")}>
              <Command.Item value={t("home.copyLast")} onSelect={() => closeAndRun(onCopy)} className="command-item">
                <Clipboard className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("home.copyLast")}</span>
              </Command.Item>
              <Command.Item
                value={t("delivery.historyOnly")}
                onSelect={() => closeAndRun(() => onNavigate("history", { outcome: "unconfirmed" }))}
                className="command-item"
              >
                <Clipboard className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("delivery.historyOnly")}</span>
              </Command.Item>
              <Command.Item
                value={t("history.issues")}
                keywords={t("command.issueKeywords").split(" ")}
                onSelect={() => closeAndRun(() => onNavigate("history", { outcome: "issues" }))}
                className="command-item"
              >
                <ListRestart className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("history.issues")}</span>
              </Command.Item>
              <Command.Item
                value={t("home.showCosts")}
                keywords={t("command.costKeywords").split(" ")}
                onSelect={() => closeAndRun(() => onNavigate("home", { costs: true }))}
                className="command-item"
              >
                <ChartColumn className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>
                  {t("hub.home")} · {t("home.showCosts")}
                </span>
              </Command.Item>
              <Command.Item
                value={t("command.actions.exportHistory")}
                keywords={t("command.exportKeywords").split(" ")}
                onSelect={() => closeAndRun(() => onNavigate("history", { focusExport: true }))}
                className="command-item"
              >
                <Download className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("command.actions.exportHistory")}</span>
              </Command.Item>
              <Command.Item
                value={`${t("command.actions.addTerm")} vocabulary`}
                onSelect={() => closeAndRun(() => onNavigate("vocabulary", { add: true }))}
                className="command-item"
              >
                <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("command.actions.addTerm")}</span>
              </Command.Item>
              <Command.Item
                value={`${t("command.actions.openSettings")} settings`}
                onSelect={() => closeAndRun(() => onOpenSettings("last"))}
                className="command-item"
              >
                <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("command.actions.openSettings")}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
        <DialogClose label={t("common.close")} className="top-3 right-3" />
      </DialogContent>
    </Dialog>
  );
}
