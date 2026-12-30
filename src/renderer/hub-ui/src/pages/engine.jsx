import { ArrowUpRight, ChevronDown, CircleCheck, CircleX, LoaderCircle, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import { EnginePicker } from "@/components/engine-picker";
import { Loading } from "@/components/load-state";
import { ProviderMark } from "@/components/provider-mark";
import { RemoveButton } from "@/components/remove-button";
import { Button } from "@/components/ui/button";
import { ChoiceSelect, Input, Label } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { inYuan } from "@/lib/cost";
import { locateLookup, modelsForLookup } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { changeDownload } from "@/lib/setup-action";
import { attempt, problemText } from "@/lib/talk";
import { useSubmission } from "@/lib/use-submission";
import { PageHeader } from "@/shell";
import { chordsText } from "../../../../hotkeys/chord.mjs";
import { normalizeBaseUrl } from "../../../../server/chat/vendors.mjs";
import { itemName } from "../../../hub/engine/plaza-view.mjs";
import { platformName } from "../../../shared/dom.mjs";
import { DeployDialog, missingPackage, VoicePlans } from "./voice-plans";

// 检查状态属于触发检查的那个模型。调用方按型号和渠道设 key，换模型后旧结果不再出现。
function CheckModel({ check, disabled, local = false, free = false }) {
  const [busy, submit] = useSubmission();
  const [result, setResult] = useState(null);
  const Icon = busy ? LoaderCircle : result?.ok ? CircleCheck : CircleX;
  const run = () =>
    submit(async () => {
      setResult(null);
      setResult(await attempt(check));
    });
  const checked = result?.ok ? result.result : null;
  const metrics =
    checked &&
    [
      checked.backend,
      Number.isFinite(checked.transcribeMs ?? checked.ms) &&
        t("plaza.files.measured", { ms: Math.round(checked.transcribeMs ?? checked.ms) }),
    ]
      .filter(Boolean)
      .join(" · ");
  const label = busy ? "running" : !result ? "run" : result.ok ? "ok" : "again";
  const failed = result && !result.ok;
  const reason = failed ? problemText(result.problem) : "";
  const long = reason.length > 120 || reason.split("\n").length > 2;
  const feedback = failed
    ? [t("plaza.check.fail"), !long && reason].filter(Boolean).join(" · ")
    : metrics || (checked ? t("plaza.check.ok") : "");
  return (
    <div className="engine-check" data-result={result ? (result.ok ? "ok" : "error") : undefined}>
      <Button
        variant="secondary"
        disabled={disabled || busy}
        onClick={run}
        aria-description={free ? t("minicpm.noKey") : local ? t("plaza.check.localTip") : t("plaza.check.fee")}
        aria-busy={busy}
        title={t(result?.ok ? "plaza.check.okAgain" : local ? "plaza.check.localTip" : "plaza.check.modelTip")}
      >
        {busy || result ? (
          <Icon aria-hidden="true" className={busy ? "size-3.5 motion-safe:animate-spin" : "size-3.5"} />
        ) : null}
        {t(local && label === "run" ? "plaza.check.localRun" : `plaza.check.${label}`)}
      </Button>
      <div className={failed || metrics ? "engine-feedback" : "sr-only"}>
        <span role="status" className={failed ? "text-destructive" : "text-muted-foreground"}>
          {feedback}
        </span>
        {long && (
          <details className="model-price check-detail">
            <summary>
              {t("plaza.check.details")}
              <ChevronDown aria-hidden="true" className="menu-arrow size-3.5" />
            </summary>
            <p>{reason}</p>
          </details>
        )}
      </div>
    </div>
  );
}

export function Engine({ setup, say, refresh, engineCue, onPractice }) {
  const [pendingDevice, setPendingDevice] = useState(null);
  const [section, setSection] = useState("voice");
  const [credentials, setCredentials] = useState(0);
  const credentialChanged = () => setCredentials((value) => value + 1);
  const [keysOpen, setKeysOpen] = useState(false);
  // 从方案或模型临时进入时，保存后返回原入口。直接打开密钥面板可连续配置。
  const [keyReturnId, setKeyReturnId] = useState(null);
  const [openKey, setOpenKey] = useState(null);
  const [keyPlan, setKeyPlan] = useState(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [busy, guard] = useSubmission();

  useEffect(() => {
    if (!engineCue) return;
    if (engineCue.section === "lookup" || engineCue.section === "voice") setSection(engineCue.section);
    if (engineCue.presets || engineCue.plan) setSection("voice");
    if (engineCue.keys) {
      setKeyReturnId("engine-keys");
      setKeysOpen(true);
      setOpenKey(engineCue.platform ?? null);
    }
  }, [engineCue]);

  if (!setup?.plaza) {
    return (
      <section aria-labelledby="models-title">
        <PageHeader id="models-title" title={t("plaza.title")} />
        <Loading />
      </section>
    );
  }

  const plaza = setup.plaza;
  function changeFile(item) {
    return guard(() => changeDownload(item, { refresh, say }));
  }

  function applyChoice(choice, apply) {
    const file = missingPackage(plaza, choice);
    if (file) return setPendingDevice({ file, apply });
    return guard(apply);
  }

  async function setLookupTo(language) {
    await guard(async () => {
      const result = await attempt(() => window.ohaa.setLookupTo(language));
      if (!result.ok) say(t("preferences.lookupFailed", { reason: problemText(result.problem) }));
      else if (result.result?.note) say(t.text(result.result.note));
      await refresh();
    });
  }

  async function applyLookup(selection) {
    if (selection.model === "custom") {
      setCustomOpen(true);
      return;
    }
    const found = locateLookup(setup, selection.model, {}, selection.effort);
    if (!found) return;
    const { group, item, view } = found;
    const blocker = view.blocker(group, item);
    if (blocker === "key") {
      setOpenKey(view.viaOf(group));
      setKeyReturnId("engine-picker-lookup");
      setKeysOpen(true);
      return;
    }
    if (blocker === "channel") {
      say(
        t("plaza.detail.notOnChannel", {
          platform: platformName(
            view.platformOf(view.viaOf(group)) ?? { id: view.viaOf(group), name: view.viaOf(group) },
          ),
        }),
      );
      return;
    }
    if (view.isChosen(group, item)) return;
    const choice = view.choiceOf(group, item);
    if (!choice) return;
    await applyChoice(choice, async () => {
      const result = await attempt(() => window.ohaa.setLookupModel(choice));
      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
      else say(t("plaza.toast.enabled", { model: itemName(group, item) }));
      await refresh();
    });
  }

  return (
    <section aria-labelledby="models-title" aria-busy={busy}>
      <PageHeader
        id="models-title"
        title={t("plaza.title")}
        lede={t(section === "lookup" ? "plaza.ledeLookup" : "plaza.lede")}
        tools={
          <>
            <fieldset className="segmented m-0 border-0" aria-label={t("plaza.segments.label")}>
              {["voice", "lookup"].map((id) => (
                <button
                  key={id}
                  type="button"
                  className="segment"
                  aria-pressed={section === id}
                  onClick={() => setSection(id)}
                >
                  {t(`plaza.segments.${id}`)}
                </button>
              ))}
            </fieldset>
            {busy ? <LoaderCircle aria-label={t("hub.loading")} className="size-4 motion-safe:animate-spin" /> : null}
            <Button
              id="engine-keys"
              aria-haspopup="dialog"
              disabled={busy}
              variant="secondary"
              onClick={() => {
                setOpenKey(null);
                setKeyReturnId(null);
                setKeysOpen(true);
              }}
            >
              {t("plaza.keys.trigger")}
            </Button>
          </>
        }
      />
      {section === "voice" ? (
        <VoicePlans
          setup={setup}
          busy={busy}
          guard={guard}
          refresh={refresh}
          say={say}
          cue={engineCue}
          onPractice={onPractice}
          changeFile={changeFile}
          price={monthlyPrice}
          onKey={(id, plan) => {
            setKeyPlan(plan);
            setOpenKey(id);
            setKeyReturnId("engine-primary");
            setKeysOpen(true);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3.5">
          <LookupSection
            setup={setup}
            credentials={credentials}
            onChange={applyLookup}
            onCustom={() => setCustomOpen(true)}
            onLanguage={setLookupTo}
            busy={busy}
          />
        </div>
      )}
      {pendingDevice && (
        <DeployDialog
          pending={pendingDevice}
          close={() => setPendingDevice(null)}
          setup={setup}
          guard={guard}
          busy={busy}
          refresh={refresh}
          say={say}
        />
      )}
      {keysOpen && (
        <KeysDialog
          section={section}
          open={keysOpen}
          platformId={openKey}
          setup={setup}
          say={say}
          refresh={refresh}
          onOpenChange={setKeysOpen}
          returnId={keyReturnId}
          selectedPlan={keyReturnId === "engine-primary" ? keyPlan : null}
          onPlatform={setOpenKey}
          onSaved={credentialChanged}
        />
      )}
      {customOpen && (
        <CustomLookupDialog
          open
          setup={setup}
          say={say}
          refresh={refresh}
          onOpenChange={setCustomOpen}
          onSaved={credentialChanged}
        />
      )}
    </section>
  );
}

function BlockerNotice({ blocker, onAct, busy }) {
  if (blocker !== "key" && blocker !== "custom") return null;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">
        {t(blocker === "key" ? "plaza.notice.noKey" : "plaza.notice.custom")}
      </p>
      <Button size="sm" variant="secondary" disabled={busy} onClick={onAct}>
        {t(blocker === "key" ? "plaza.actions.configureKey" : "plaza.actions.configure")}
      </Button>
    </div>
  );
}

function LookupSection({ setup, onChange, onCustom, onLanguage, busy, credentials }) {
  const keys = setup.hotkeyActions?.find(({ id }) => id === "lookup")?.inEffect;
  const pack = modelsForLookup(setup);
  const custom = setup.lookup.model.startsWith("custom/");
  const spot = pack.view.chosenSpot();
  const blocker = spot ? pack.view.blocker(spot.group, spot.item) : null;
  const provider = spot && !custom ? pack.view.platformOf(pack.view.viaOf(spot.group)) : null;
  return (
    <div className="card engine-step">
      <h2 className="mb-3 text-[var(--text-heading)] font-semibold">{t("plaza.cardTitle.lookup")}</h2>
      <div className="engine-select-row">
        <EnginePicker
          id="engine-picker-lookup"
          pack={pack}
          onChange={onChange}
          label={t("plaza.cardTitle.lookup")}
          fallback={setup.lookup.model}
          disabled={busy}
        />
        <CheckModel
          key={JSON.stringify([credentials, setup.lookup.model, setup.lookup.customUrl, blocker])}
          disabled={busy || Boolean(blocker)}
          free={provider?.keyEnv === null}
          check={() => window.ohaa.checkLookup({})}
        />
      </div>
      <BlockerNotice blocker={blocker} busy={busy} onAct={() => onChange(pack.value)} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {provider || custom
            ? t("plaza.files.selectionTo", { platform: custom ? t("plaza.custom.name") : platformName(provider) })
            : t("plaza.lookupDesc")}
          <span className="mt-1 block text-xs">
            {t(provider?.keyEnv === null ? "minicpm.noKey" : "plaza.check.fee")}
          </span>
        </p>
        {blocker !== "custom" && (
          <Button disabled={busy} variant="ghost" size="sm" aria-haspopup="dialog" onClick={onCustom}>
            {custom ? t("plaza.actions.configure") : t("plaza.custom.name")}
          </Button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Label htmlFor="engine-lookup-to">{t("preferences.translateTo")}</Label>
        <ChoiceSelect
          id="engine-lookup-to"
          className="w-52"
          label={t("preferences.translateTo")}
          disabled={busy}
          value={setup.lookup.to}
          options={setup.lookup.choices.map((id) => [id, t(`languages.${id}`)])}
          onValueChange={onLanguage}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{t("preferences.hotkey")}</span>
        <span className="text-sm text-muted-foreground">
          {keys?.length ? t.text(chordsText(keys)) : t("hotkeyRecord.off")}
        </span>
      </div>
    </div>
  );
}

// 保存过的密钥只能在原来的服务地址上复用。主进程会在发请求之前再次核对。
function newAddress(saved, draft) {
  if (!saved) return false;
  try {
    return normalizeBaseUrl(saved) !== normalizeBaseUrl(draft);
  } catch {
    return true;
  }
}

function problemField(problem) {
  const key = problem?.key ?? "";
  if (key.startsWith("chat.url") || key === "chat.endpointNotFound") return "url";
  if (key.startsWith("chat.params")) return "params";
  if (key === "chat.badModelName" || key === "plaza.custom.modelMissing") return "model";
  if (["key.empty", "key.whitespace", "key.badCharacters", "key.tooLong", "model.keyInvalid"].includes(key))
    return "key";
  return null;
}

function CustomFields({ form, change, scope, invalid }) {
  return ["url", "model", "params"].map((name) => (
    <label key={name} htmlFor={`${scope}-${name}`} className="dialog-field">
      <span>{t(`plaza.custom.${name}`)}</span>
      <Input
        id={`${scope}-${name}`}
        aria-invalid={invalid === name || undefined}
        aria-describedby={invalid === name ? `${scope}-feedback` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t(`plaza.custom.${name}Placeholder`)}
        value={form[name]}
        onChange={(event) => change({ [name]: event.target.value })}
      />
    </label>
  ));
}

function FormNote({ note, busy, scope }) {
  useEffect(() => {
    if (!busy && note?.field) document.getElementById(`${scope}-${note.field}`)?.focus();
  }, [note, busy, scope]);
  if (!note) return null;
  return (
    <p
      id={`${scope}-feedback`}
      role={note.problem ? "alert" : "status"}
      className={`text-sm wrap-anywhere ${note.problem ? "text-destructive" : "text-foreground"}`}
    >
      {note.text}
    </p>
  );
}

// 方向键只移动焦点，确认切换服务商时才清空密钥。
function moveProviderFocus(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[event.key];
  if (!step) return;
  event.preventDefault();
  const items = Array.from(event.currentTarget.parentElement.querySelectorAll("button:enabled"));
  const index = items.indexOf(event.currentTarget);
  items[(index + step + items.length) % items.length]?.focus();
}

function keyState(item) {
  return t(item.key === "env" ? "plaza.keys.env" : item.key ? "plaza.keys.stored" : "plaza.keys.none");
}

function KeysDialog({
  section,
  open,
  platformId,
  setup,
  say,
  refresh,
  onOpenChange,
  onPlatform,
  onSaved,
  returnId,
  selectedPlan,
}) {
  const [saving, submit] = useSubmission();
  const voicePlan = (id) => {
    const card = setup.plaza.plans.find((plan) => plan.hops.some((hop) => hop.platform === id && !hop.onDevice));
    if (!selectedPlan || card?.id !== selectedPlan.id) return card;
    return card.editors?.find((item) => item.tier === selectedPlan.tier) ?? card;
  };
  // 旧配置从首页修复密钥时，只展示原服务商，不能把密钥误存给新方案。
  const repairing =
    section === "voice" &&
    platformId &&
    !voicePlan(platformId) &&
    setup.plaza.ways[setup.plaza.mode]?.hops.some((hop) => hop.platform === platformId);
  const platforms = setup.plaza.platforms.filter((item) => {
    if (item.keyEnv === null) return false;
    if (repairing) return item.id === platformId;
    return item.id !== "custom" && (section === "lookup" ? item.coverage.lookup > 0 : voicePlan(item.id));
  });
  const preferred = platformId ?? (section === "lookup" ? setup.lookup.model.split("/")[0] : setup.key?.vendor?.id);
  const current = platforms.find((item) => item.id === preferred) ?? platforms[0];
  const plan = section === "voice" && current ? voicePlan(current.id) : null;
  const [key, setKey] = useState("");
  const [note, setNote] = useState(null);
  const platform = current && platformName(current);
  const changed = (value) => {
    setNote(null);
    setKey(value);
  };
  const warn = (text, field) => setNote({ problem: true, text, field });

  async function save() {
    if (!current) return;
    setNote(null);
    const result = await attempt(() => window.ohaa.saveKey(key.trim(), current.id, plan?.settings));
    if (!result.ok) return warn(problemText(result.problem) || t("plaza.actionFailed"), problemField(result.problem));
    const message = result.result?.note ? t.text(result.result.note) : t("plaza.keyForm.updated", { platform });
    setNote({ text: message });
    setKey("");
    await refresh();
    onSaved(current.id);
    if (returnId) {
      onOpenChange(false);
      say(message);
    }
  }

  async function check() {
    setNote(null);
    const result = await attempt(() => {
      if (plan) return window.ohaa.checkModel(plan.mode, plan.settings);
      if (repairing) return window.ohaa.checkModel(setup.plaza.mode, {});
      return window.ohaa.checkModel("local", { polish: current.id });
    });
    if (!result.ok) return warn(problemText(result.problem) || t("plaza.check.fail"), problemField(result.problem));
    setNote({ text: t("plaza.check.ok") });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        fallbackFocusId={returnId ?? "engine-keys"}
        className="key-sheet right-4 left-auto flex w-[min(30rem,100%-2rem)] translate-x-0 flex-col overflow-hidden p-0"
      >
        <div className="key-heading">
          <div className="flex items-center gap-3 pr-10">
            <DialogTitle className="pr-0">{t("plaza.keys.title")}</DialogTitle>
            <span className="key-count">
              {t("plaza.keys.meta", { done: platforms.filter((item) => item.key).length })}
            </span>
          </div>
          <DialogDescription>{t("plaza.keys.explain")}</DialogDescription>
        </div>
        {current && (
          <form
            className="key-form"
            aria-busy={saving}
            onSubmit={(event) => {
              event.preventDefault();
              submit(save);
            }}
            noValidate
          >
            <div className="key-scroll">
              <fieldset className="key-platforms" aria-label={t("plaza.columns.makers")} disabled={saving}>
                {platforms.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="key-provider"
                    onKeyDown={moveProviderFocus}
                    tabIndex={item.id === current.id ? 0 : -1}
                    aria-description={keyState(item)}
                    aria-pressed={item.id === current.id}
                    title={keyState(item)}
                    onClick={() => {
                      if (item.id === current.id) return;
                      changed("");
                      onPlatform(item.id);
                    }}
                  >
                    <ProviderMark id={item.id} />
                    <span>{platformName(item)}</span>
                    {item.key && <CircleCheck aria-hidden="true" className="key-available" />}
                  </button>
                ))}
              </fieldset>
              <fieldset className="key-fields" disabled={saving}>
                <div className="dialog-field">
                  <div className="key-label">
                    <Label htmlFor="dictation-key">{t("plaza.keys.label", { platform })}</Label>
                    <span id="key-state" className="text-xs text-muted-foreground">
                      {keyState(current)}
                    </span>
                    {current.hasKeyPage ? (
                      <Button
                        size="sm"
                        className="key-link"
                        variant="ghost"
                        onClick={() => window.ohaa.openKeyPage(current.id)}
                      >
                        {t("plaza.keys.get")}
                        <ArrowUpRight aria-hidden="true" className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                  <Input
                    id="dictation-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={note?.field === "key" || undefined}
                    aria-describedby={
                      note?.field === "key" ? "key-state key-fee dictation-feedback" : "key-state key-fee"
                    }
                    placeholder={t("plaza.keys.placeholder", { platform })}
                    value={key}
                    onChange={(event) => changed(event.target.value)}
                  />
                </div>
                <p id="key-fee" className="text-xs text-muted-foreground">
                  {t("plaza.check.keyFee")}
                </p>
              </fieldset>
            </div>
            <FormNote note={note} busy={saving} scope="dictation" />
            <div className="dialog-actions key-actions">
              {current.key && current.key !== "env" ? (
                <RemoveButton
                  size="default"
                  disabled={saving}
                  title={t("plaza.remove.key", { platform })}
                  detail={t("plaza.remove.keyDetail")}
                  onConfirm={async () => {
                    const result = await attempt(() => window.ohaa.forgetKey(current.id));
                    if (!result.ok) warn(problemText(result.problem));
                    else {
                      onSaved();
                      changed("");
                      setNote({ text: t("plaza.toast.keyRemoved", { platform }) });
                    }
                    await refresh();
                  }}
                />
              ) : null}

              {saving && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-label={t("hub.loading")} />}
              {current.key ? (
                <Button
                  variant="secondary"
                  disabled={saving || Boolean(key.trim())}
                  onClick={() => submit(check)}
                  aria-describedby="key-fee"
                  title={t("plaza.check.keyTip")}
                >
                  {t("plaza.check.run")}
                </Button>
              ) : null}
              <Button type="submit" disabled={saving || !key.trim()}>
                {t("plaza.keys.save")}
              </Button>
            </div>
          </form>
        )}
        <p className="key-storage">
          <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t("plaza.keys.local", { home: setup.home })}</span>
        </p>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}

function monthlyPrice(preset) {
  const amount = inYuan() ? preset.monthly?.cny : preset.monthly?.usd;
  if (!Number.isFinite(amount)) return t("presets.costUnknown");
  if (amount === 0) return `${inYuan() ? "¥0" : "$0"} · ${t("presets.free")}`;
  const unit = inYuan() ? "¥" : "$";
  return t("presets.monthly", { amount: amount < 0.005 ? `<${unit}0.01` : `${unit}${amount.toFixed(2)}` });
}

function CustomLookupDialog({ open, setup, say, refresh, onOpenChange, onSaved }) {
  const lookup = setup.lookup;
  const [busy, submit] = useSubmission();
  const [note, setNote] = useState(null);
  const [form, setForm] = useState(() => ({
    url: lookup.customUrl ?? "",
    model: lookup.model.startsWith("custom/") ? lookup.model.slice("custom/".length) : "",
    params: lookup.customParams ?? "",
    apiKey: "",
  }));
  const change = (patch) => {
    setNote(null);
    setForm((previous) => ({ ...previous, ...patch }));
  };
  const addressChange = newAddress(lookup.customUrl, form.url);
  async function save() {
    setNote(null);
    const result = await attempt(() => window.ohaa.saveLookupCustom(form));
    if (!result.ok)
      return setNote({
        problem: true,
        text: problemText(result.problem) || t("plaza.actionFailed"),
        field: problemField(result.problem),
      });
    say(result.result?.note ? t.text(result.result.note) : t("plaza.lookup.customEnabled"));
    onSaved();
    onOpenChange(false);
    await refresh();
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        fallbackFocusId="engine-picker-lookup"
        className="max-h-[calc(100vh-2rem)] max-w-lg overflow-y-auto"
      >
        <DialogTitle>{t("plaza.custom.name")}</DialogTitle>
        <DialogDescription>{t("plaza.lookupDesc")}</DialogDescription>
        <form
          className="mt-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit(save);
          }}
        >
          <fieldset disabled={busy} className="m-0 min-w-0 space-y-3 border-0 p-0" aria-busy={busy}>
            <CustomFields form={form} change={change} scope="lookup" invalid={note?.field} />
            <label htmlFor="lookup-key" className="dialog-field">
              <span>{t("plaza.lookup.customKey")}</span>
              <Input
                id="lookup-key"
                aria-invalid={note?.field === "key" || undefined}
                aria-describedby={note?.field === "key" ? "lookup-feedback" : undefined}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  lookup.customKey && !addressChange ? t("plaza.custom.keyKept") : t("plaza.lookup.customKey")
                }
                value={form.apiKey}
                onChange={(event) => change({ apiKey: event.target.value })}
              />
            </label>
            {lookup.customKey && addressChange && !form.apiKey && (
              <p className="text-xs text-muted-foreground">{t("plaza.keyForm.otherAddress")}</p>
            )}
            <FormNote note={note} busy={busy} scope="lookup" />
            <div className="dialog-actions">
              {lookup.customKey === "stored" ? (
                <RemoveButton
                  size="default"
                  label={t("plaza.lookup.removeKey")}
                  title={t("plaza.remove.key", { platform: t("plaza.custom.name") })}
                  detail={t("plaza.remove.keyDetail")}
                  onConfirm={async () => {
                    const result = await attempt(() => window.ohaa.forgetLookupCustomKey());
                    if (!result.ok) setNote({ problem: true, text: problemText(result.problem) });
                    else {
                      onSaved();
                      change({ apiKey: "" });
                      setNote({ text: t("plaza.lookup.keyRemoved") });
                    }
                    await refresh();
                  }}
                />
              ) : null}
              <Button
                disabled={
                  busy ||
                  !form.url.trim() ||
                  !form.model.trim() ||
                  ((!lookup.customKey || addressChange) && !form.apiKey.trim())
                }
                type="submit"
              >
                {busy && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
                {t("plaza.keys.save")}
              </Button>
            </div>
          </fieldset>
        </form>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}
