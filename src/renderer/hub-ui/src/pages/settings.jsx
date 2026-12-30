import { Keyboard, Languages, Settings2, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { useRef, useState } from "react";
import { RemoveButton } from "@/components/remove-button";
import { ThemeSwatches } from "@/components/theme-swatch";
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
import { localItems } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { fileSize } from "@/lib/setup-action";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { HotkeyEditor } from "@/pages/hotkeys";
import { LOCALES, SYSTEM_LOCALE } from "../../../../i18n/index.mjs";
import { miniComponents } from "../../../../models/minicpm.mjs";
import { describeUpdate } from "../../../hub/settings.mjs";
import { homeText, permissionText } from "../../../shared/setup-text.mjs";

const PANES = [
  ["general", "preferences.general", SlidersHorizontal],
  ["hotkeys", "preferences.hotkey", Keyboard],
  ["translation", "preferences.translation", Languages],
  ["permissions", "preferences.permissions", ShieldCheck],
  ["advanced", "preferences.advanced", Settings2],
];

// 同一个窗格里控件同宽：下拉宽到装下两语最长选项（en "Release after 30 min idle"、"Traditional (Hong Kong)"），
// 按钮宽到装下 "Check for updates" / "Update to v0.21.0" / "System Settings"。
const SELECT_W = "w-52";
const BUTTON_W = "w-40";

function recordBlocker(setup) {
  if (setup.helper !== "running") return "hotkeyRecord.helperStopped";
  if (setup.permissions.listen === false) return "hotkeyRecord.needsListen";
  return null;
}

export function SettingsDialog({ open, pane, initialFocusId, onPane, onOpenChange, setup, refresh, hotkeyEvent }) {
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(false);
  const [inspection, setInspection] = useState(null);
  const pending = useRef(new Set());
  if (!setup) return null;
  const permissions = window.ohaa.platform === "win32" ? ["microphone"] : ["microphone", "listen", "trusted"];

  function noteOf(id, message, tone = "") {
    setNotes((current) => ({
      ...current,
      [id]: message ? { text: typeof message === "string" ? message : t.text(message), tone } : null,
    }));
  }

  async function change(id, task, failKey, param = "reason") {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    const delay = setTimeout(() => noteOf(id, t("preferences.saving")), 300);
    try {
      const result = await attempt(task);
      await refresh();
      noteOf(
        id,
        result.ok ? (result.result?.note ?? null) : t(failKey, { [param]: problemText(result.problem) }),
        result.ok ? "" : "problem",
      );
    } finally {
      clearTimeout(delay);
      pending.current.delete(id);
    }
  }

  async function inspectPermission(name) {
    if (pending.current.has("permissions")) return;
    pending.current.add("permissions");
    setInspection({ busy: true });
    try {
      const result = await attempt(() =>
        name ? window.ohaa.openPrivacySettings(name) : window.ohaa.recheckPermissions({ permissionsOnly: true }),
      );
      await refresh();
      setInspection({ name, failed: !result.ok, reason: problemText(result.problem) });
    } finally {
      pending.current.delete("permissions");
    }
  }

  async function saveTranslate(next) {
    await change("translate", () => window.ohaa.setTranslateTo(next), "preferences.translateFailed");
  }

  const update = describeUpdate(setup.update, t);
  // 更新状态的文案不一定带当前版本号（正在检查、从源码运行），带上时才追加" · 当前版本 v…"
  const currentVersion = setup.update?.current ?? setup.update?.version;
  const versionText = currentVersion ? t("preferences.update.currentVersion", { version: currentVersion }) : "";
  const updateDesc =
    update.text && currentVersion && update.text.includes(`v${currentVersion}`)
      ? update.text
      : [update.text, versionText].filter(Boolean).join(" · ");
  const updateDescClass = update.tone === "problem" ? "text-destructive" : undefined;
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

  const checking = permissions.some((name) => setup.permissions[name] == null);
  const hasGap = permissions.some((name) =>
    name === "microphone" ? setup.permissions.microphone !== "granted" : setup.permissions[name] !== true,
  );
  const permissionNote = !inspection
    ? null
    : inspection.busy
      ? { text: t("permissions.checking") }
      : inspection.failed
        ? { text: inspection.reason || t("permissions.failed"), tone: "problem" }
        : !hasGap
          ? { text: t("onboarding.permissions.ready") }
          : checking && setup.helper === "starting"
            ? { text: t("permissions.checking") }
            : { text: t(inspection.name ? "onboarding.permissions.return" : "permissions.retry") };
  const availableLanguages = setup.translate.choices.filter((id) => !setup.translate.to.includes(id));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        fallbackFocusId="rail-settings"
        initialFocusId={initialFocusId}
        className="settings-dialog flex h-[min(43rem,91vh)] w-[min(100%-3rem,51rem)] flex-col overflow-hidden p-0"
      >
        <DialogDescription className="sr-only">{t("preferences.sections")}</DialogDescription>
        <Tabs orientation="vertical" value={pane} onValueChange={onPane} className="flex min-h-0 flex-1">
          <div className="settings-tabs w-44 shrink-0 border-r border-border px-3 py-5">
            <DialogTitle className="mb-4 pr-0 pl-3 text-lg tracking-tight">{t("preferences.title")}</DialogTitle>
            <TabsList className="flex flex-col items-stretch gap-1" aria-label={t("preferences.sections")}>
              {PANES.map(([id, key, Icon]) => (
                <TabsTrigger key={id} value={id} className="relative flex items-center gap-2.5">
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span>{t(key)}</span>
                  {flagged[id] ? <span className="absolute top-2.5 right-3 size-1.5 rounded-full bg-primary" /> : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div key={pane} className="page-enter settings-pane min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5">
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
                    aria-describedby="summary-live-preview"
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
                    aria-describedby="summary-bar-hint"
                    checked={setup.barHint === "on"}
                    onCheckedChange={(value) =>
                      change("hint", () => window.ohaa.setBarHint(value ? "on" : "off"), "preferences.barHintFailed")
                    }
                  />
                </Row>
                <Row
                  label={t("preferences.saveRecordings")}
                  description={t("preferences.saveRecordingsDesc")}
                  htmlFor="save-recordings"
                  note={notes.recordings}
                >
                  <Switch
                    id="save-recordings"
                    aria-describedby="summary-save-recordings"
                    checked={Boolean(setup.saveRecordings)}
                    onCheckedChange={(value) =>
                      change(
                        "recordings",
                        () => window.ohaa.setSaveRecordings(value),
                        "preferences.saveRecordingsFailed",
                      )
                    }
                  />
                </Row>
                {window.ohaa.platform === "darwin" && (
                  <Row
                    label={t("preferences.windowContext")}
                    description={t("preferences.windowContextDesc")}
                    descriptionTitle={t("settings.describe.windowContext")}
                    htmlFor="window-context"
                    note={notes.context}
                  >
                    <Switch
                      id="window-context"
                      aria-describedby="summary-window-context"
                      checked={Boolean(setup.windowContext)}
                      onCheckedChange={(value) =>
                        change("context", () => window.ohaa.setWindowContext(value), "preferences.windowContextFailed")
                      }
                    />
                  </Row>
                )}
                <Row
                  label={t("preferences.dictationDigits")}
                  description={t("preferences.dictationDigitsDesc")}
                  descriptionTitle={t("settings.describe.dictationDigits")}
                  htmlFor="dictation-digits"
                  note={notes.digits}
                >
                  <Switch
                    id="dictation-digits"
                    aria-describedby="summary-dictation-digits"
                    checked={Boolean(setup.dictationDigits)}
                    onCheckedChange={(value) =>
                      change("digits", () => window.ohaa.setDictationDigits(value), "preferences.dictationDigitsFailed")
                    }
                  />
                </Row>
                <Row label={t("preferences.outputScript")} htmlFor="output-script" note={notes.script}>
                  <ChoiceSelect
                    className={SELECT_W}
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
                <Row
                  label={t("preferences.theme")}
                  description={t(`themes.${setup.theme.value}.name`)}
                  note={notes.theme}
                >
                  <ThemeSwatches
                    id="theme"
                    label={t("preferences.theme")}
                    value={setup.theme.value}
                    choices={setup.theme.choices}
                    onValueChange={(value) =>
                      change("theme", () => window.ohaa.setTheme(value), "preferences.themeFailed")
                    }
                  />
                </Row>
                <Row label={t("preferences.language")} htmlFor="language" note={notes.language}>
                  <ChoiceSelect
                    className={SELECT_W}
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
              <div className="settings-group py-3">
                <HotkeyEditor
                  actions={setup.hotkeyActions ?? []}
                  blocker={recordBlocker(setup)}
                  onChanged={refresh}
                  hotkeyEvent={hotkeyEvent}
                  onPermissions={() => {
                    onPane("permissions");
                    requestAnimationFrame(() =>
                      document.querySelector('.settings-tabs [aria-selected="true"]')?.focus(),
                    );
                  }}
                />
              </div>
            </TabsContent>
            <TabsContent value="translation">
              <h2 className="mb-2 text-lg font-semibold">{t("preferences.translation")}</h2>
              <h3 className="mt-4 text-sm font-medium">{t("actions.translate.name")}</h3>
              {setup.plaza?.mode === "private" && (
                <p className="mt-1 text-xs text-muted-foreground">{t("preferences.privateTranslate")}</p>
              )}
              <p className="mt-3 text-xs text-muted-foreground">{t("preferences.translateTo")}</p>
              <div className="settings-group mt-1">
                {setup.translate.to.map((id, index) => (
                  <div key={id} className="flex items-center justify-between gap-4 border-b border-border/70 py-3">
                    <span className="text-sm">{t(`languages.${id}`)}</span>
                    {index === 0 ? (
                      <span className="text-xs text-muted-foreground">{t("preferences.translateDefault")}</span>
                    ) : (
                      <span className="flex gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("preferences.makeDefault", { language: t(`languages.${id}`) })}
                          onClick={() => saveTranslate([id, ...setup.translate.to.filter((other) => other !== id)])}
                        >
                          {t("preferences.translateMakeDefault")}
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="remove-action"
                          aria-label={t("preferences.translateRemove", { language: t(`languages.${id}`) })}
                          onClick={() => saveTranslate(setup.translate.to.filter((other) => other !== id))}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
                {setup.translate.to.length < setup.translate.max && availableLanguages.length > 0 ? (
                  <div className="flex items-center justify-between gap-4 border-b border-border/70 py-3">
                    <Label htmlFor="translate-add">{t("preferences.translateAddRow")}</Label>
                    <Select
                      key={setup.translate.to.join()}
                      onValueChange={(id) => saveTranslate([...setup.translate.to, id])}
                    >
                      <SelectTrigger
                        id="translate-add"
                        className={SELECT_W}
                        aria-label={t("preferences.translateAddRow")}
                      >
                        <span className="text-muted-foreground">{t("preferences.translateChoose")}</span>
                      </SelectTrigger>
                      <SelectContent aria-label={t("preferences.translateAddRow")}>
                        {availableLanguages.map((id) => (
                          <SelectItem key={id} value={id}>
                            {t(`languages.${id}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
              </div>
              <Note note={notes.translate} />
              <h3 className="mt-6 text-sm font-medium">{t("actions.lookup.name")}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{t("preferences.lookupSeparate")}</p>
              <div className="settings-group mt-2">
                <Row label={t("preferences.translateTo")} htmlFor="lookup-to" note={notes.lookup}>
                  <ChoiceSelect
                    className={SELECT_W}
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
                    className={SELECT_W}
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
                    className={SELECT_W}
                    id="acceleration"
                    label={t("preferences.acceleration")}
                    value={setup.local.acceleration.value}
                    options={setup.local.acceleration.choices.map((id) => [id, t(`accelerations.${id}`)])}
                    onValueChange={(value) =>
                      change("acceleration", () => window.ohaa.setAcceleration(value), "preferences.accelerationFailed")
                    }
                  />
                </Row>
                <Row
                  label={t("preferences.localModelMemory")}
                  htmlFor="memory"
                  note={notes.memory}
                  description={t(
                    setup.local.memory.value === "resident" ? "preferences.residentDesc" : "preferences.memoryDesc",
                  )}
                >
                  <ChoiceSelect
                    className={SELECT_W}
                    id="memory"
                    aria-describedby="summary-memory"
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

              <StoredModels setup={setup} refresh={refresh} />
              <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">{t("preferences.groups.system")}</h3>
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
                <Row
                  label={t("preferences.storage.title")}
                  description={<code>{homeText(setup)}</code>}
                  descriptionTitle={setup.home}
                  note={notes.storage}
                >
                  <Button
                    className={BUTTON_W}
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
                </Row>
                <Row
                  label={t("preferences.update.title")}
                  description={updateDesc ? <span className={updateDescClass}>{updateDesc}</span> : null}
                  note={notes.update}
                >
                  {update.action ? (
                    <Button
                      className={BUTTON_W}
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
                </Row>
                <Row label={t("preferences.source")} note={notes.homepage}>
                  <Button
                    className={BUTTON_W}
                    variant="secondary"
                    onClick={async () => {
                      const result = await attempt(() => window.ohaa.openHomepage());
                      noteOf("homepage", result.ok ? null : problemText(result.problem), "problem");
                    }}
                  >
                    GitHub
                  </Button>
                </Row>
              </div>
            </TabsContent>
            <TabsContent value="permissions">
              <h2 className="mb-4 text-lg font-semibold">{t("preferences.permissions")}</h2>
              <div className="settings-group">
                {permissions.map((name) => {
                  const [label, tone, action] = permissionText(name, setup.permissions[name], t);
                  return (
                    <div
                      key={name}
                      className="settings-row flex items-center justify-between gap-4 border-b border-border/70 py-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-baseline gap-x-3">
                          <span className="text-sm font-medium">{t(`permissions.${name}`)}</span>
                          <span
                            className={cn("text-xs", tone === "problem" ? "text-destructive" : "text-muted-foreground")}
                          >
                            {label}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground" id={`purpose-${name}`}>
                          {t(name === "microphone" ? "permissions.purpose" : `onboarding.permissions.${name}`)}
                        </p>
                      </div>
                      <Button
                        className={BUTTON_W}
                        variant={tone === "problem" ? "secondary" : "ghost"}
                        id={`permission-${name}`}
                        aria-label={t("permissions.open", { name: t(`permissions.${name}`), action })}
                        aria-describedby={`purpose-${name}`}
                        aria-disabled={inspection?.busy}
                        onClick={() => inspectPermission(name)}
                      >
                        {action}
                      </Button>
                    </div>
                  );
                })}
              </div>
              <div className="settings-row mt-4 flex items-center justify-between gap-4">
                <div>
                  <Note note={permissionNote} />
                </div>
                <Button
                  className={BUTTON_W}
                  variant="secondary"
                  aria-busy={inspection?.busy}
                  aria-disabled={inspection?.busy}
                  onClick={() => inspectPermission()}
                >
                  {t("preferences.recheck")}
                </Button>
              </div>
            </TabsContent>
          </div>
        </Tabs>
        <DialogClose label={t("common.close")} className="top-5" />
      </DialogContent>
    </Dialog>
  );
}

// Storage only. Older downloads can be reclaimed without reviving the model picker.
function StoredModels({ setup, refresh }) {
  const [error, setError] = useState(null);
  const { plaza, lookup } = setup;
  if (!plaza) return null;
  const { chosen, mode, device } = plaza;
  const used = new Set([
    mode === "local" ? chosen.transcriber : mode === "private" ? chosen.privateTranscriber : null,
    mode === "local" ? chosen.polish?.split("/")[1] : null,
    ...(mode === "native" ? miniComponents(chosen.native?.split("/")[1]) : []),
    lookup?.model?.split("/")[1],
  ]);
  const files = [...localItems(plaza), ...(device?.models ?? [])].filter(
    (file) => !file.external && (file.installed || file.partial),
  );
  if (!files.length) return null;
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer text-muted-foreground">{t("plaza.files.title")}</summary>
      <ul className="divide-y divide-border">
        {files.map((file) => {
          const id = file.choice ?? file.id;
          const bytes = file.installed ? file.bytes : file.partial;
          const size = bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : fileSize(bytes);
          return (
            <li key={id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="mr-auto wrap-anywhere">{file.name}</span>
              <span className="text-muted-foreground">{size}</span>
              {file.borrowed ? (
                <span className="text-muted-foreground">{t("plans.borrowed")}</span>
              ) : used.has(id) ? (
                <span className="text-muted-foreground">{t("plaza.inUse")}</span>
              ) : (
                <RemoveButton
                  disabled={!!file.download || !!device?.preparing || !setup.switchable}
                  title={t("plaza.actions.removeModel", { model: file.name })}
                  detail={t("plaza.remove.file", { size })}
                  onConfirm={async () => {
                    const result = await attempt(() =>
                      file.choice ? window.ohaa.deleteModel(id) : window.ohaa.removeMiniCPM(id),
                    );
                    setError(result.ok ? null : problemText(result.problem));
                    await refresh();
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </details>
  );
}

function Row({ label, description, descriptionTitle, htmlFor, note, children }) {
  return (
    <div className="border-b border-border/70 py-3">
      <div className="settings-row flex items-center justify-between gap-4">
        <div className="min-w-0">
          {htmlFor ? <Label htmlFor={htmlFor}>{label}</Label> : <p className="text-sm font-medium">{label}</p>}
          {description ? (
            <p
              className="mt-0.5 text-xs text-muted-foreground wrap-anywhere"
              id={htmlFor ? `summary-${htmlFor}` : undefined}
              title={descriptionTitle ?? (typeof description === "string" ? description : undefined)}
            >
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
      role={note.tone === "problem" ? "alert" : "status"}
      className={cn(
        "mt-1 text-xs wrap-anywhere",
        note.tone === "problem" ? "text-destructive" : "text-muted-foreground",
      )}
      title={note.text}
    >
      {note.text}
    </p>
  );
}
