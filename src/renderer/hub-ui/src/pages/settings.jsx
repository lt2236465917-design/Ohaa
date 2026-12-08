import { Keyboard, Languages, Settings2, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect, Label, Select, SelectContent, SelectItem, SelectTrigger, Switch } from "@/components/ui/form";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { HotkeyEditor } from "@/pages/hotkeys";
import { LOCALES, SYSTEM_LOCALE } from "../../../../i18n/index.mjs";
import { describeUpdate } from "../../../hub/settings.mjs";
import { homeText, permissionText } from "../../../shared/setup-text.mjs";

const PANES = [
  ["general", "preferences.general", SlidersHorizontal],
  ["hotkeys", "preferences.hotkey", Keyboard],
  ["translation", "preferences.translation", Languages],
  ["permissions", "preferences.permissions", ShieldCheck],
  ["advanced", "preferences.advanced", Settings2],
];

function recordBlocker(setup) {
  if (setup.helper !== "running") return "hotkeyRecord.helperStopped";
  if (setup.permissions.listen === false) return "hotkeyRecord.needsListen";
  return null;
}

export function SettingsDialog({ open, pane, onPane, onOpenChange, setup, refresh, hotkeyEvent }) {
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(false);
  if (!setup) return null;
  const permissions = window.ohaa.platform === "win32" ? ["microphone"] : ["microphone", "listen", "trusted"];

  function noteOf(id, message, tone = "") {
    setNotes((current) => ({
      ...current,
      [id]: message ? { text: typeof message === "string" ? message : t.text(message), tone } : null,
    }));
  }

  async function change(id, task, failKey, param = "reason") {
    const result = await attempt(task);
    noteOf(
      id,
      result.ok ? (result.result?.note ?? null) : t(failKey, { [param]: problemText(result.problem) }),
      result.ok ? "" : "problem",
    );
    await refresh();
  }

  async function saveTranslate(next) {
    await change("translate", () => window.ohaa.setTranslateTo(next), "preferences.translateFailed");
  }

  const update = describeUpdate(setup.update, t);
  const flagged = {
    permissions:
      setup.permissions.microphone !== "granted" ||
      setup.permissions.listen === false ||
      setup.permissions.trusted === false,
    hotkeys: (setup.hotkeyActions ?? []).some((action) => action.problems?.length),
    advanced:
      Boolean(setup.update) &&
      setup.update.progress?.state !== "running" &&
      (setup.update.available || setup.update.progress?.state === "failed"),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(40rem,80vh)] max-w-4xl flex-col overflow-hidden p-0">
        <DialogTitle className="sr-only">{t("preferences.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("preferences.sections")}</DialogDescription>
        <Tabs value={pane} onValueChange={onPane} className="flex min-h-0 flex-1">
          <TabsList
            className="flex w-48 shrink-0 flex-col items-stretch gap-1 border-r border-border bg-muted/45 p-3"
            aria-label={t("preferences.sections")}
          >
            {PANES.map(([id, key, Icon]) => (
              <TabsTrigger key={id} value={id} className="relative flex items-center gap-2.5">
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{t(key)}</span>
                {flagged[id] ? <span className="absolute top-2.5 right-3 size-1.5 rounded-full bg-primary" /> : null}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <motion.div
              key={pane}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.14, ease: [0.25, 1, 0.5, 1] }}
            >
              <TabsContent value="general">
                <h2 className="mb-4 text-lg font-semibold">{t("preferences.general")}</h2>
                <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t("preferences.groups.experience")}</h3>
                <div className="settings-group">
                  <Row
                    label={t("preferences.livePreview")}
                    description={t("preferences.livePreviewDesc")}
                    htmlFor="live-preview"
                    note={notes.preview}
                  >
                    <Switch
                      id="live-preview"
                      checked={Boolean(setup.livePreview)}
                      onCheckedChange={(value) =>
                        change("preview", () => window.ohaa.setLivePreview(value), "preferences.livePreviewFailed")
                      }
                    />
                  </Row>
                  <Row
                    label={t("preferences.barHint")}
                    description={t("preferences.barHintDesc")}
                    htmlFor="bar-hint"
                    note={notes.hint}
                  >
                    <Switch
                      id="bar-hint"
                      checked={setup.barHint === "on"}
                      onCheckedChange={(value) =>
                        change("hint", () => window.ohaa.setBarHint(value ? "on" : "off"), "preferences.barHintFailed")
                      }
                    />
                  </Row>
                  <Row label={t("preferences.outputScript")} htmlFor="output-script" note={notes.script}>
                    <ChoiceSelect
                      id="output-script"
                      label={t("preferences.outputScript")}
                      value={setup.outputScript.value}
                      options={setup.outputScript.choices.map((id) => [id, t(`outputScripts.${id}`)])}
                      onValueChange={(value) =>
                        change("script", () => window.ohaa.setOutputScript(value), "preferences.outputScriptFailed")
                      }
                    />
                  </Row>
                </div>

                <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">{t("preferences.groups.app")}</h3>
                <div className="settings-group">
                  <Row label={t("preferences.theme")} htmlFor="theme" note={notes.theme}>
                    <ChoiceSelect
                      id="theme"
                      label={t("preferences.theme")}
                      value={setup.theme.value}
                      options={setup.theme.choices.map((id) => [id, t(`themes.${id}.name`)])}
                      onValueChange={(value) =>
                        change("theme", () => window.ohaa.setTheme(value), "preferences.themeFailed")
                      }
                    />
                  </Row>
                  <Row label={t("preferences.language")} htmlFor="language" note={notes.language}>
                    <ChoiceSelect
                      id="language"
                      label={t("preferences.language")}
                      value={setup.language.value}
                      options={[[SYSTEM_LOCALE, t("language.system")], ...LOCALES.map(({ id, name }) => [id, name])]}
                      onValueChange={(value) =>
                        change("language", () => window.ohaa.setLanguage(value), "preferences.languageFailed")
                      }
                    />
                  </Row>
                  {setup.openAtLogin.supported ? (
                    <Row label={t("preferences.openAtLogin")} htmlFor="open-at-login" note={notes.login}>
                      <Switch
                        id="open-at-login"
                        checked={setup.openAtLogin.enabled}
                        onCheckedChange={(value) =>
                          change("login", () => window.ohaa.setOpenAtLogin(value), "preferences.loginFailed")
                        }
                      />
                    </Row>
                  ) : null}
                </div>
              </TabsContent>
              <TabsContent value="hotkeys">
                <h2 className="mb-2 text-lg font-semibold">{t("preferences.hotkey")}</h2>
                <HotkeyEditor
                  actions={setup.hotkeyActions ?? []}
                  blocker={recordBlocker(setup)}
                  onChanged={refresh}
                  hotkeyEvent={hotkeyEvent}
                />
              </TabsContent>
              <TabsContent value="translation">
                <h2 className="mb-2 text-lg font-semibold">{t("preferences.translation")}</h2>
                <h3 className="mt-4 text-sm font-medium">{t("actions.translate.name")}</h3>
                <p className="mt-3 text-xs text-muted-foreground">{t("preferences.translateTo")}</p>
                <ul>
                  {setup.translate.to.map((id, index) => (
                    <li key={id} className="flex items-center justify-between border-b border-border/70 py-3">
                      <span className="text-sm">{t(`languages.${id}`)}</span>
                      {index === 0 ? (
                        <span className="text-xs text-muted-foreground">{t("preferences.translateDefault")}</span>
                      ) : (
                        <span className="flex gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => saveTranslate([id, ...setup.translate.to.filter((other) => other !== id)])}
                          >
                            {t("preferences.translateMakeDefault")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t("preferences.translateRemove", { language: t(`languages.${id}`) })}
                            onClick={() => saveTranslate(setup.translate.to.filter((other) => other !== id))}
                          >
                            ×
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {setup.translate.to.length < setup.translate.max ? (
                  <Select
                    key={setup.translate.to.join()}
                    onValueChange={(id) => saveTranslate([...setup.translate.to, id])}
                  >
                    <SelectTrigger className="mt-3" aria-label={t("preferences.translateAdd")}>
                      {t("preferences.translateAdd")}
                    </SelectTrigger>
                    <SelectContent>
                      {setup.translate.choices
                        .filter((id) => !setup.translate.to.includes(id))
                        .map((id) => (
                          <SelectItem key={id} value={id}>
                            {t(`languages.${id}`)}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <Note note={notes.translate} />
                <h3 className="mt-6 text-sm font-medium">{t("actions.lookup.name")}</h3>
                <div className="settings-group mt-2">
                  <Row label={t("preferences.translateTo")} htmlFor="lookup-to" note={notes.lookup}>
                    <ChoiceSelect
                      id="lookup-to"
                      label={t("preferences.translateTo")}
                      value={setup.lookup.to}
                      options={setup.lookup.choices.map((id) => [id, t(`languages.${id}`)])}
                      onValueChange={(value) =>
                        change("lookup", () => window.ohaa.setLookupTo(value), "preferences.lookupFailed")
                      }
                    />
                  </Row>
                </div>
              </TabsContent>
              <TabsContent value="advanced">
                <h2 className="mb-4 text-lg font-semibold">{t("preferences.advanced")}</h2>
                <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t("preferences.localModels")}</h3>
                <div className="settings-group">
                  <Row label={t("preferences.modelSource")} htmlFor="model-source" note={notes.source}>
                    <ChoiceSelect
                      id="model-source"
                      label={t("preferences.modelSource")}
                      value={setup.local.source.value}
                      options={setup.local.source.choices.map((id) => [id, t(`modelSources.${id}`)])}
                      onValueChange={(value) =>
                        change("source", () => window.ohaa.setModelSource(value), "preferences.sourceFailed")
                      }
                    />
                  </Row>
                  <Row label={t("preferences.acceleration")} htmlFor="acceleration" note={notes.acceleration}>
                    <ChoiceSelect
                      id="acceleration"
                      label={t("preferences.acceleration")}
                      value={setup.local.acceleration.value}
                      options={setup.local.acceleration.choices.map((id) => [id, t(`accelerations.${id}`)])}
                      onValueChange={(value) =>
                        change(
                          "acceleration",
                          () => window.ohaa.setAcceleration(value),
                          "preferences.accelerationFailed",
                        )
                      }
                    />
                  </Row>
                  <Row label={t("preferences.localModelMemory")} htmlFor="memory" note={notes.memory}>
                    <ChoiceSelect
                      id="memory"
                      label={t("preferences.localModelMemory")}
                      value={setup.local.memory.value}
                      options={setup.local.memory.choices.map((id) => [id, t(`localModelMemories.${id}`)])}
                      onValueChange={(value) =>
                        change(
                          "memory",
                          () => window.ohaa.setLocalModelMemory(value),
                          "preferences.localModelMemoryFailed",
                        )
                      }
                    />
                  </Row>
                </div>

                <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">
                  {t("preferences.groups.system")}
                </h3>
                <div className="settings-group">
                  {setup.dockIcon.supported ? (
                    <Row label={t("preferences.dockIcon")} htmlFor="dock-icon" note={notes.dock}>
                      <Switch
                        id="dock-icon"
                        checked={setup.dockIcon.shown}
                        onCheckedChange={(value) =>
                          change("dock", () => window.ohaa.setDockIcon(value), "preferences.dockIconFailed")
                        }
                      />
                    </Row>
                  ) : null}
                  <Row label={t("preferences.storage.title")} note={notes.storage}>
                    <div className="flex items-center gap-3">
                      <code className="max-w-56 truncate text-xs text-muted-foreground" title={setup.home}>
                        {homeText(setup)}
                      </code>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          noteOf("storage", null);
                          const result = await attempt(() => window.ohaa.changeStorage());
                          if (!result.ok)
                            noteOf(
                              "storage",
                              t("preferences.storage.failed", { reason: problemText(result.problem) }),
                              "problem",
                            );
                          setBusy(false);
                        }}
                      >
                        {t("preferences.storage.change")}
                      </Button>
                    </div>
                  </Row>
                  <Row label={t("preferences.update.title")} note={notes.update}>
                    <div className="flex items-center gap-3">
                      <p className={cn("text-sm", update.tone === "problem" && "text-destructive")}>{update.text}</p>
                      {update.action ? (
                        <Button
                          variant={update.primary ? "default" : "secondary"}
                          disabled={update.busy}
                          onClick={async () => {
                            const result = await attempt(() =>
                              update.action === "check" ? window.ohaa.checkForUpdate() : window.ohaa.startUpdate(),
                            );
                            if (!result.ok) {
                              const key =
                                update.action === "start"
                                  ? "preferences.update.startFailed"
                                  : "preferences.update.checkFailed";
                              const param = update.action === "start" ? "reason" : "problem";
                              noteOf("update", t(key, { [param]: problemText(result.problem) }), "problem");
                            }
                            await refresh();
                          }}
                        >
                          {update.label}
                        </Button>
                      ) : null}
                      {/* 更新状态的文案不一定带当前版本号（正在检查、从源码运行），单独摆出来 */}
                      <p className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {t("preferences.update.currentVersion", {
                          version: setup.update.current ?? setup.update.version,
                        })}
                      </p>
                    </div>
                  </Row>
                  <Row label={t("preferences.source")}>
                    <Button variant="secondary" onClick={() => window.ohaa.openHomepage()}>
                      GitHub
                    </Button>
                  </Row>
                </div>
              </TabsContent>
              <TabsContent value="permissions">
                <h2 className="mb-4 text-lg font-semibold">{t("preferences.permissions")}</h2>
                <div className="settings-group">
                  <ul>
                    {permissions.map((name) => {
                      const [label, tone, action] = permissionText(name, setup.permissions[name], t);
                      return (
                        <li
                          key={name}
                          className="flex items-center justify-between gap-3 border-b border-border/70 py-3 last:border-b-0"
                        >
                          <span className="text-sm font-medium">{t(`permissions.${name}`)}</span>
                          <span
                            className={cn(
                              "text-sm",
                              tone === "problem" && "text-destructive",
                              tone === "ok" && "text-foreground",
                            )}
                          >
                            {label}
                          </span>
                          <Button variant="secondary" onClick={() => window.ohaa.openPrivacySettings(name)}>
                            {action}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <Button className="mt-4" variant="secondary" onClick={() => window.ohaa.recheckPermissions()}>
                  {t("preferences.recheck")}
                </Button>
              </TabsContent>
            </motion.div>
          </div>
        </Tabs>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, description, htmlFor, note, children }) {
  return (
    <div className="border-b border-border/70 py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          {htmlFor ? <Label htmlFor={htmlFor}>{label}</Label> : <p className="text-sm font-medium">{label}</p>}
          {description ? (
            <p className="truncate text-[length:var(--text-micro)] text-muted-foreground" title={description}>
              {description}
            </p>
          ) : null}
        </div>
        {children}
      </div>
      <Note note={note} />
    </div>
  );
}

function Note({ note }) {
  if (!note?.text) return null;
  return (
    <p
      className={cn("mt-1 truncate text-xs", note.tone === "problem" ? "text-destructive" : "text-muted-foreground")}
      title={note.text}
    >
      {note.text}
    </p>
  );
}
