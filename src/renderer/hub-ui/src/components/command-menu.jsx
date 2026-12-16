import { Command } from "cmdk";
import { Check, Clipboard, ListRestart, Plus, Search, Settings, Sliders } from "lucide-react";
import { ThemeDot } from "@/components/theme-swatch";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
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

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-foreground outline-none select-none data-[selected=true]:bg-[var(--fill-selected)]";

export function CommandMenu({
  open,
  onOpenChange,
  route,
  onNavigate,
  onOpenSettings,
  setup,
  refreshSetup,
  say,
  onCopy,
}) {
  const modes = setup?.switchable && setup?.plaza?.ways ? Object.keys(setup.plaza.ways) : [];
  const activeMode = setup?.plaza?.mode;
  const themes = setup?.theme?.choices ?? [];
  const activeTheme = setup?.theme?.value;

  function closeAndRun(fn) {
    onOpenChange(false);
    fn();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden p-0">
        <DialogTitle className="sr-only">{t("command.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("command.placeholder")}</DialogDescription>
        <Command label={t("command.title")} className="flex flex-col">
          <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Command.Input
              autoFocus
              placeholder={t("command.placeholder")}
              className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-sm text-muted-foreground">
              {t("command.empty")}
            </Command.Empty>

            <Command.Group
              heading={t("command.groups.pages")}
              className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              {PAGES.map(([id, Icon, key]) => (
                <Command.Item
                  key={`page-${id}`}
                  value={`${t(key)} ${id}`}
                  onSelect={() => closeAndRun(() => onNavigate(id))}
                  className={ITEM_CLASS}
                >
                  <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1">{t(key)}</span>
                  {route === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group
              heading={t("command.groups.settings")}
              className="mt-1.5 border-t border-border pt-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              {SETTINGS_PANES.map(([id, key]) => (
                <Command.Item
                  key={`settings-${id}`}
                  value={`${t("hub.settings")} ${t(key)} ${id}`}
                  onSelect={() => closeAndRun(() => onOpenSettings(id))}
                  className={ITEM_CLASS}
                >
                  <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1">
                    {t("hub.settings")} · {t(key)}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>

            {modes.length > 0 ? (
              <Command.Group
                heading={t("command.groups.modes")}
                className="mt-1.5 border-t border-border pt-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
              >
                {modes.map((id) => (
                  <Command.Item
                    key={`mode-${id}`}
                    value={`${t("command.groups.modes")} ${modeName(id)} ${id}`}
                    onSelect={() =>
                      closeAndRun(async () => {
                        const result = await attempt(() => window.ohaa.setMode(id));
                        if (!result.ok) {
                          say(`${t("home.mode.failed")} · ${problemText(result.problem)}`, { tone: "error" });
                          return;
                        }
                        await refreshSetup();
                        say(t("plaza.toast.switched", { mode: modeName(id) }), { tone: "success" });
                      })
                    }
                    className={ITEM_CLASS}
                  >
                    <Sliders className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span className="flex-1">{modeName(id)}</span>
                    {activeMode === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {themes.length > 0 ? (
              <Command.Group
                heading={t("command.groups.themes")}
                className="mt-1.5 border-t border-border pt-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
              >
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
                    className={ITEM_CLASS}
                  >
                    <ThemeDot id={id} />
                    <span className="flex-1">{t(`themes.${id}.name`)}</span>
                    {activeTheme === id ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group
              heading={t("command.groups.actions")}
              className="mt-1.5 border-t border-border pt-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              <Command.Item value={t("home.copyLast")} onSelect={() => closeAndRun(onCopy)} className={ITEM_CLASS}>
                <Clipboard className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("home.copyLast")}</span>
              </Command.Item>
              <Command.Item
                value={t("delivery.historyOnly")}
                onSelect={() => closeAndRun(() => onNavigate("history", { outcome: "unconfirmed" }))}
                className={ITEM_CLASS}
              >
                <Clipboard className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("delivery.historyOnly")}</span>
              </Command.Item>
              <Command.Item
                value={t("history.issues")}
                onSelect={() => closeAndRun(() => onNavigate("history", { outcome: "issues" }))}
                className={ITEM_CLASS}
              >
                <ListRestart className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("history.issues")}</span>
              </Command.Item>
              <Command.Item
                value={`${t("command.actions.addTerm")} vocabulary`}
                onSelect={() => closeAndRun(() => onNavigate("vocabulary", { add: true }))}
                className={ITEM_CLASS}
              >
                <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("command.actions.addTerm")}</span>
              </Command.Item>
              <Command.Item
                value={`${t("command.actions.openSettings")} settings`}
                onSelect={() => closeAndRun(() => onOpenSettings("last"))}
                className={ITEM_CLASS}
              >
                <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t("command.actions.openSettings")}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
