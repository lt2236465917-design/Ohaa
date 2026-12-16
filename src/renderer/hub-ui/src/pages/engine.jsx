import { Check, CircleCheck, CircleX, Cloud, Laptop, LoaderCircle, Workflow } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { EnginePicker } from "@/components/engine-picker";
import { Loading } from "@/components/load-state";
import { RemoveButton } from "@/components/remove-button";
import { Button } from "@/components/ui/button";
import { ChoiceSelect, Input, Label } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { localItems, locateLookup, locateRole, modelsForLookup, modelsForRole, voiceRoles } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { useSubmission } from "@/lib/use-submission";
import { PageHeader } from "@/shell";
import { chordsText } from "../../../../hotkeys/chord.mjs";
import { normalizeBaseUrl } from "../../../../server/chat/vendors.mjs";
import { itemName, MODE_ORDER, modeName, roleName } from "../../../hub/engine/plaza-view.mjs";
import { needText } from "../../../hub/route-view.mjs";
import { platformName } from "../../../shared/dom.mjs";

const MODE_ICONS = { native: Cloud, private: Laptop, local: Workflow };

function ModeCard({ mode, selected, disabled, onChoose, custom }) {
  const Icon = MODE_ICONS[mode];
  return (
    <button type="button" className="mode-card" aria-pressed={selected} disabled={disabled} onClick={onChoose}>
      <span className="mb-1 flex w-full items-center gap-2 text-sm font-semibold">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {modeName(mode)}
        {selected ? (
          <span className="ml-auto grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
            <Check className="size-3.5" aria-hidden="true" />
          </span>
        ) : null}
      </span>
      <span className="text-xs leading-relaxed">{t(`plaza.modeDesc.${mode}`)}</span>
      <span className="text-xs leading-relaxed text-muted-foreground">
        {t(custom ? "plaza.modeFacts.custom" : `plaza.modeFacts.${mode}`)}
      </span>
    </button>
  );
}

// 检查状态属于触发检查的那个模型。调用方按型号和渠道设 key，换模型后旧结果不再出现。
function CheckModel({ check, disabled, local = false }) {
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
  return (
    <div className="engine-check flex min-w-0 flex-col items-end gap-1">
      <Button
        size="sm"
        variant="secondary"
        disabled={disabled || busy}
        onClick={run}
        aria-busy={busy}
        title={t(result?.ok ? "plaza.check.okAgain" : local ? "plaza.check.localTip" : "plaza.check.modelTip")}
      >
        {busy || result ? (
          <Icon aria-hidden="true" className={busy ? "size-3.5 motion-safe:animate-spin" : "size-3.5"} />
        ) : null}
        {t(`plaza.check.${label}`)}
      </Button>
      <span
        role="status"
        className={
          result && !result.ok
            ? "text-right text-xs wrap-anywhere text-destructive"
            : metrics
              ? "text-right text-xs wrap-anywhere text-muted-foreground"
              : "sr-only"
        }
      >
        {result
          ? result.ok
            ? metrics || t("plaza.check.ok")
            : [t("plaza.check.fail"), problemText(result.problem)].filter(Boolean).join(" · ")
          : ""}
      </span>
    </div>
  );
}

export function Engine({ setup, say, refresh, engineCue }) {
  const [section, setSection] = useState("voice");
  const [credentials, setCredentials] = useState(0);
  const credentialChanged = () => setCredentials((value) => value + 1);
  const [keysOpen, setKeysOpen] = useState(false);
  const [returnAfterSave, setReturnAfterSave] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [busy, guard] = useSubmission();

  useEffect(() => {
    if (!engineCue) return;
    if (engineCue.section === "lookup" || engineCue.section === "voice") setSection(engineCue.section);
    if (engineCue.presets) setPresetsOpen(true);
    if (engineCue.keys) {
      setReturnAfterSave(true);
      setKeysOpen(true);
      if (engineCue.platform) setOpenKey(engineCue.platform);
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
  function gaps(current, mode) {
    const way = current.plaza.ways[mode];
    if (!way) return [];
    if (way.problem) return [t.text(way.problem)];
    const platformOf = (id) => current.plaza.platforms.find((item) => item.id === id) ?? { id, name: id };
    const downloadOf = (id) => localItems(current.plaza).find((item) => item.choice === id)?.download ?? null;
    return way.needs.map((need) => needText(need, { hops: way.hops, platformOf, downloadOf }));
  }

  async function switchMode(mode) {
    if (mode === plaza.mode) return;
    if (!setup.switchable) {
      say(t("home.mode.locked"));
      return;
    }
    await guard(async () => {
      const result = await attempt(() => window.ohaa.setMode(mode));
      const next = await refresh();
      if (!result.ok) say(`${t("home.mode.failed")} · ${problemText(result.problem)}`);
      else if (result.result?.note) say(t.text(result.result.note));
      else
        say(
          [t("home.mode.switched", { mode: modeName(mode) }), ...(next ? gaps(next, mode) : [])]
            .filter(Boolean)
            .join(" · "),
        );
    });
  }

  function changeFile(item) {
    return guard(async () => {
      const result = await attempt(() =>
        item.download ? window.ohaa.cancelDownload(item.choice) : window.ohaa.downloadModel(item.choice),
      );
      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
      else if (item.download) say(t("plaza.toast.canceled"));
      await refresh();
    });
  }

  async function applyRole(role, selection) {
    const found = locateRole(plaza, role, selection.model, {}, selection.effort);
    if (!found) return;
    const { group, item, view } = found;
    const blocker = view.blocker(role, group, item);
    if (group.kind === "custom" && blocker === "custom") {
      setOpenKey("custom");
      setReturnAfterSave(true);
      setKeysOpen(true);
      return;
    }
    if (blocker === "downloading") return;
    if (blocker === "key") {
      setOpenKey(view.viaOf(role, group));
      setReturnAfterSave(true);
      setKeysOpen(true);
      return;
    }
    if (blocker === "channel") {
      say(t("plaza.detail.notOnChannel", { platform: view.channelName(group, view.viaOf(role, group)) }));
      return;
    }
    if (blocker === "download") return changeFile(item);
    if (view.isChosen(role, group, item)) return;
    const choice = view.choiceOf(role, group, item);
    if (!choice) return;
    if (!setup.switchable || view.modeFor(role, group) !== plaza.mode) {
      say(t("home.mode.locked"));
      return;
    }
    const name = itemName(group, item, { withBuild: true });
    const extra = group.kind === "custom" ? view.customExtra() : {};
    await guard(async () => {
      const result = await attempt(() => {
        if (role === "native") return window.ohaa.setModel(choice);
        if (role === "transcribe") return window.ohaa.setTranscriber(choice);
        return window.ohaa.setPolish(choice, extra);
      });
      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
      else if (result.result?.note) say(t.text(result.result.note));
      else say(t("plaza.toast.enabled", { model: name }));
      await refresh();
    });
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
      setReturnAfterSave(true);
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
    await guard(async () => {
      const result = await attempt(() => window.ohaa.setLookupModel(choice));
      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
      else say(t("plaza.toast.enabled", { model: itemName(group, item) }));
      await refresh();
    });
  }

  function checkRole(role) {
    const pack = modelsForRole(plaza, role);
    const spot = pack.view.chosenSpot(role);
    if (!spot) return;
    const choice = pack.view.choiceOf(role, spot.group, spot.item);
    const extra = spot.group.kind === "custom" ? pack.view.customExtra() : {};
    if (spot.group.kind === "local") return window.ohaa.checkTranscriber(spot.item.choice);
    if (role === "native") return window.ohaa.checkModel("native", { model: choice });
    if (role === "transcribe") return window.ohaa.checkModel("local", { transcriber: choice });
    return window.ohaa.checkModel("local", { polish: choice, ...extra });
  }

  const configured = plaza.platforms.filter((item) => item.key).length;
  const wayProblem = plaza.ways[plaza.mode]?.problem ?? null;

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
            <Button disabled={busy} variant="secondary" onClick={() => setPresetsOpen(true)}>
              {t("presets.trigger")}
            </Button>
            <Button
              disabled={busy}
              variant="secondary"
              onClick={() => {
                setReturnAfterSave(false);
                setKeysOpen(true);
              }}
            >
              {t("plaza.keys.trigger", { done: configured, total: plaza.platforms.length })}
            </Button>
          </>
        }
      />
      {section === "voice" ? (
        <div className="flex flex-col gap-3.5">
          <fieldset className="mode-list m-0 grid grid-cols-3 gap-3 border-0 p-0" aria-label={t("plaza.columns.modes")}>
            {MODE_ORDER.map((mode) => (
              <ModeCard
                key={mode}
                mode={mode}
                selected={plaza.mode === mode}
                custom={mode === "local" && plaza.chosen.polish.startsWith("custom/")}
                disabled={busy || (!setup.switchable && plaza.mode !== mode)}
                onChoose={() => switchMode(mode)}
              />
            ))}
          </fieldset>
          {!setup.switchable ? <p className="text-sm text-muted-foreground">{t("home.mode.locked")}</p> : null}
          {voiceRoles(plaza.mode).map((role, index) => {
            const pack = modelsForRole(plaza, role);
            if (pack.options.length === 0) return null;
            // 选定那项差什么（没下载 / 没密钥 / 自定义没配好），差就在选择器下面给一行能直接处理的提示
            const chosen = pack.value ? locateRole(plaza, role, pack.value.model, {}, pack.value.effort) : null;
            const blocker = chosen ? chosen.view.blocker(role, chosen.group, chosen.item) : null;
            return (
              <div key={role} className="card">
                <h2 className="mb-2 text-sm font-medium">{t(CARD_TITLE[plaza.mode]?.[role]) || roleName(role)}</h2>
                <div className="engine-select-row">
                  <EnginePicker
                    pack={pack}
                    onChange={(selection) => applyRole(role, selection)}
                    disabled={busy || !setup.switchable}
                    label={t(CARD_TITLE[plaza.mode]?.[role]) || roleName(role)}
                    fallback={pack.view.chosenOf(role)}
                  />
                  <CheckModel
                    key={JSON.stringify([credentials, plaza.mode, role, pack.value, blocker])}
                    local={chosen?.group?.kind === "local"}
                    check={() => checkRole(role)}
                    disabled={busy || !chosen || Boolean(blocker)}
                  />
                </div>
                {index === 0 && wayProblem ? (
                  <p className="mt-2 text-xs text-muted-foreground">{t.text(wayProblem)}</p>
                ) : null}
                <BlockerNotice
                  blocker={blocker}
                  busy={busy}
                  changeFile={changeFile}
                  item={chosen?.item}
                  onAct={() => applyRole(role, pack.value)}
                />
                <ModelFacts role={role} view={pack.view} />
              </div>
            );
          })}
          <LocalModels
            plaza={plaza}
            say={say}
            refresh={refresh}
            busy={busy}
            changeFile={changeFile}
            activateModel={
              setup.switchable && plaza.mode !== "native"
                ? (item) => applyRole("transcribe", { model: item.choice, effort: item.backend || "local" })
                : null
            }
          />
        </div>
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
      {keysOpen && (
        <KeysDialog
          open={keysOpen}
          platformId={openKey}
          setup={setup}
          say={say}
          refresh={refresh}
          onOpenChange={setKeysOpen}
          returnAfterSave={returnAfterSave}
          onPlatform={setOpenKey}
          onSaved={(platform) => {
            credentialChanged();
            if (platform && returnAfterSave === "preset") setPresetsOpen(true);
          }}
        />
      )}
      <PresetsDialog
        open={presetsOpen}
        setup={setup}
        say={say}
        refresh={refresh}
        onOpenChange={setPresetsOpen}
        changeFile={changeFile}
        transferBusy={busy}
        onKey={(id) => {
          setPresetsOpen(false);
          setOpenKey(id);
          setReturnAfterSave("preset");
          setKeysOpen(true);
        }}
      />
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

function fileSize(bytes) {
  return `${Math.max(1, Math.round((bytes ?? 0) / 1e6))} MB`;
}

function DownloadProgress({ download }) {
  const percent = download?.total ? Math.min(100, Math.floor((download.received / download.total) * 100)) : 0;
  const value = percent === 100 ? t("plaza.files.verifying") : `${percent}%`;
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <span
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={value}
        aria-label={t("plaza.state.downloading")}
        className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--fill-strong)]"
      >
        <span className="block h-full rounded-full bg-[var(--primary)]" style={{ width: `${percent}%` }} />
      </span>
      {value}
    </span>
  );
}

function FileAction({ item, busy, changeFile }) {
  const { problem, download, partial, bytes } = item;
  const failure = problemText(problem);
  const size = fileSize(bytes);
  const label = download
    ? t("plaza.actions.cancel")
    : partial
      ? t("plaza.files.resume")
      : problem
        ? t("plaza.files.retry")
        : t("plaza.actions.download", { size });
  return (
    <div className="file-action">
      {download ? (
        <DownloadProgress download={download} />
      ) : (
        <div className="min-w-0 text-xs text-muted-foreground">
          {failure &&
            (failure.length > 110 || failure.includes("\n") ? (
              <details className="wrap-anywhere">
                <summary className="cursor-pointer text-destructive">{t("plaza.files.failed")}</summary>
                <span className="whitespace-pre-wrap">{failure}</span>
              </details>
            ) : (
              <p role="alert" className="text-destructive wrap-anywhere">
                {failure}
              </p>
            ))}
          {partial ? (
            <span>{t("plaza.files.remaining", { received: fileSize(partial), size })}</span>
          ) : (
            !failure && <span>{t("plaza.state.notDownloaded")}</span>
          )}
        </div>
      )}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => changeFile(item)}>
        {label}
      </Button>
    </div>
  );
}

function BlockerNotice({ blocker, item, onAct, busy, changeFile }) {
  if (blocker === "downloading" || blocker === "download") {
    return (
      <div className="mt-3">
        <FileAction item={item} busy={busy} changeFile={changeFile} />
      </div>
    );
  }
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

function moneyMark(currency) {
  return currency === "CNY" ? "¥" : "$";
}

/** 模型卡的可见标题：哪个方式 + 哪个角色 → plaza.cardTitle 里的哪条 */
const CARD_TITLE = {
  native: { native: "plaza.cardTitle.native" },
  local: { transcribe: "plaza.cardTitle.step1", polish: "plaza.cardTitle.step2" },
  private: { transcribe: "plaza.cardTitle.private" },
};

/** 本机构建的跑法提示（catalog 里还有 vulkan，先不给提示） */
const BACKEND_HINT = { metal: "plaza.tags.backendMetal", cpu: "plaza.tags.backendCpu" };

function ModelFacts({ role, view }) {
  const spot = view.chosenSpot(role);
  if (!spot) return null;
  const { group, item } = spot;
  const rawTags = item.tags ?? [];
  const tested = rawTags.some((tag) => tag.kind === "tested");
  // 默认、已评测、未验证分别说明，不把默认等同于效果更好。
  const tags = [];
  for (const tag of rawTags) {
    if (tag.kind === "issue") tags.push({ text: t(`models.issues.${tag.issue}`), tip: null });
    else if (tag.kind === "default")
      tags.push({
        text: t("plaza.tags.default"),
        tip: tested ? t("plaza.tags.testedTip") : t("plaza.tags.defaultTip"),
      });
    else if (tag.kind === "unverified")
      tags.push({ text: t("plaza.tags.unverified"), tip: t("plaza.tags.unverifiedTip") });
  }
  if (tested) tags.push({ text: t("plaza.tags.tested"), tip: t("plaza.tags.testedTip") });
  if (
    group.kind === "cloud" &&
    view.offerOf(role, group, item)?.unverified &&
    !rawTags.some((tag) => tag.kind === "unverified")
  ) {
    tags.push({ text: t("plaza.tags.unverified"), tip: t("plaza.tags.unverifiedTip") });
  }
  const backendHint = group.kind === "local" ? BACKEND_HINT[item.backend] : null;
  let facts = [];
  let note = "";
  if (group.kind === "local" && item.specs) {
    const specs = [
      ["zh", "plaza.cols.zh", (value) => `${value.toFixed(1)} / 5`],
      ["mix", "plaza.cols.mix", (value) => `${value.toFixed(1)} / 5`],
      ["minuteSeconds", "plaza.cols.minute", (value) => t("units.seconds", { value: Math.round(value) })],
      ["memoryGB", "plaza.cols.memory", (value) => `${value.toFixed(1)} GB`],
      ["sizeMB", "plaza.cols.size", (value) => `${Math.round(value)} MB`],
    ];
    facts = specs
      .filter(([key]) => typeof item.specs[key] === "number")
      .map(([key, label, format]) => ({ label: t(label), value: format(item.specs[key]) }));
  } else if (group.kind === "cloud") {
    const via = view.viaOf(role, group);
    const price = view.offerOf(role, group, item)?.price;
    const platform = platformName(view.platformOf(via) ?? { id: via, name: via });
    if (price && typeof price.perHour === "number") {
      facts = [{ label: t("plaza.cols.hour"), value: `${moneyMark(price.currency)}${price.perHour}` }];
      note = t("plaza.detail.listPrice", { platform });
    } else if (price) {
      facts = [
        { label: t("plaza.cols.input"), value: `${moneyMark(price.currency)}${price.input}` },
        { label: t("plaza.cols.output"), value: `${moneyMark(price.currency)}${price.output}` },
      ];
      note = t("plaza.detail.listPriceTokens", { platform });
    }
  }
  const via = group.kind === "cloud" ? view.viaOf(role, group) : null;
  const where =
    group.kind === "local"
      ? t("plaza.detail.audioLocal")
      : group.kind === "custom"
        ? t("plaza.detail.textToCustom")
        : t(role === "polish" ? "plaza.detail.textTo" : "plaza.detail.audioTo", {
            platform: platformName(view.platformOf(via) ?? { id: via, name: via }),
          });
  return (
    <div className="mt-3">
      <p className="text-sm wrap-anywhere">{where}</p>
      {tags.length > 0 || backendHint ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {[...tags, ...(backendHint ? [{ text: t(backendHint), tip: null }] : [])].map((tag, index) => (
            <Fragment key={tag.text}>
              {index > 0 ? " · " : ""}
              <span title={tag.tip ?? undefined}>{tag.text}</span>
            </Fragment>
          ))}
        </p>
      ) : null}
      {facts.length > 0 ? (
        <dl className="engine-facts mt-3 grid gap-3">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="text-sm font-medium tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function LocalModels({ plaza, say, refresh, busy, changeFile, activateModel }) {
  const active =
    plaza.mode === "private"
      ? plaza.chosen.privateTranscriber
      : plaza.mode === "local"
        ? plaza.chosen.transcriber
        : null;
  const items = localItems(plaza).filter(
    (item) => item.installed || (item.choice !== active && (item.download || item.problem || item.partial)),
  );
  if (!items.length) return null;
  const kept = new Set([plaza.chosen.transcriber, plaza.chosen.privateTranscriber]);
  return (
    <div className="card">
      <h2 className="mb-1 text-sm font-medium">{t("plaza.files.title")}</h2>
      <ul className="divide-y divide-border/60">
        {items.map((item) => {
          const title = itemName({ kind: "local" }, item, { withBuild: true });
          return (
            <li
              key={item.choice}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 text-sm last:pb-0"
            >
              <div className="min-w-0 wrap-anywhere">
                <span>{title}</span>
                <span className="ml-2 text-xs text-muted-foreground tabular-nums">{fileSize(item.bytes)}</span>
              </div>
              {!item.installed ? (
                <FileAction item={item} busy={busy} changeFile={changeFile} />
              ) : active === item.choice ? (
                <span className="text-xs text-muted-foreground">{t("plaza.inUse")}</span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {kept.has(item.choice) && (
                    <span className="text-xs text-muted-foreground">{t("plaza.legend.standby")}</span>
                  )}
                  {activateModel && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      aria-label={t("plaza.files.activate", { model: title })}
                      onClick={() => activateModel(item)}
                    >
                      {t("plaza.actions.use")}
                    </Button>
                  )}
                  <RemoveButton
                    disabled={busy}
                    title={t("plaza.actions.removeModel", { model: title })}
                    detail={t("plaza.remove.file", { size: fileSize(item.bytes) })}
                    onConfirm={async () => {
                      const result = await attempt(() => window.ohaa.deleteModel(item.choice));
                      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                      else say(t("plaza.toast.removed", { model: item.name }));
                      await refresh();
                    }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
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
    <div className="card">
      <h2 className="mb-2 text-sm font-medium">{t("plaza.cardTitle.lookup")}</h2>
      <div className="engine-select-row">
        <EnginePicker
          pack={pack}
          onChange={onChange}
          label={t("plaza.cardTitle.lookup")}
          fallback={setup.lookup.model}
          disabled={busy}
        />
        <CheckModel
          key={JSON.stringify([credentials, setup.lookup.model, setup.lookup.customUrl, blocker])}
          disabled={busy || Boolean(blocker)}
          check={() => window.ohaa.checkLookup({})}
        />
      </div>
      <BlockerNotice blocker={blocker} busy={busy} onAct={() => onChange(pack.value)} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {provider || custom
            ? t("plaza.files.selectionTo", { platform: custom ? t("plaza.custom.name") : platformName(provider) })
            : t("plaza.lookupDesc")}
        </p>
        {blocker !== "custom" && (
          <Button disabled={busy} variant="ghost" size="sm" onClick={onCustom}>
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

function CustomFields({ form, change, scope }) {
  return ["url", "model", "params"].map((name) => (
    <label key={name} htmlFor={`${scope}-${name}`} className="block space-y-1 text-xs font-medium">
      <span>{t(`plaza.custom.${name}`)}</span>
      <Input
        id={`${scope}-${name}`}
        autoComplete="off"
        spellCheck={false}
        placeholder={t(`plaza.custom.${name}Placeholder`)}
        value={form[name]}
        onChange={(event) => change({ [name]: event.target.value })}
      />
    </label>
  ));
}

function FormNote({ note, busy, input }) {
  useEffect(() => {
    if (!busy && note?.problem) document.getElementById(input)?.focus();
  }, [note, busy, input]);
  if (!note) return null;
  return (
    <p
      role={note.problem ? "alert" : "status"}
      className={`text-sm wrap-anywhere ${note.problem ? "text-destructive" : "text-foreground"}`}
    >
      {note.text}
    </p>
  );
}

function KeysDialog({ open, platformId, setup, say, refresh, onOpenChange, onPlatform, onSaved, returnAfterSave }) {
  const [saving, submit] = useSubmission();
  const platforms = setup.plaza.platforms;
  const current = platforms.find((item) => item.id === (platformId ?? platforms[0]?.id)) ?? platforms[0];
  // 主进程会在下载进度变化时刷新 setup。只有用户切换平台或重新打开才重置草稿。
  function emptyForm(platform) {
    const custom = platform === "custom";
    const chosen = setup.plaza.chosen;
    return {
      key: "",
      url: custom ? (chosen.customUrl ?? "") : "",
      model: custom && chosen.polish?.startsWith("custom/") ? chosen.polish.slice("custom/".length) : "",
      params: custom ? (chosen.customParams ?? "") : "",
    };
  }
  const [form, setForm] = useState(() => emptyForm(current?.id));
  const [note, setNote] = useState(null);
  const custom = current?.id === "custom";
  const platform = current && platformName(current);
  const changed = (patch) => {
    setNote(null);
    setForm((previous) => ({ ...previous, ...patch }));
  };
  const warn = (text) => setNote({ problem: true, text });
  const customDraft = () => ({
    polish: `custom/${form.model.trim()}`,
    customUrl: form.url.trim(),
    customParams: form.params.trim(),
  });

  function checkDraft() {
    if (!form.url.trim()) return t("plaza.keyForm.address");
    if (!form.model.trim()) return t("plaza.custom.modelMissing");
    if (!form.key.trim() && newAddress(setup.plaza.chosen.customUrl, form.url)) return t("plaza.keyForm.otherAddress");
    return null;
  }

  async function save() {
    if (!current) return;
    setNote(null);
    const error = custom && checkDraft();
    if (error) return warn(error);
    const result = await attempt(() =>
      window.ohaa.saveKey(form.key.trim(), current.id, custom ? customDraft() : undefined),
    );
    if (!result.ok) return warn(problemText(result.problem) || t("plaza.actionFailed"));
    const message = result.result?.note
      ? t.text(result.result.note)
      : custom
        ? t("plaza.keyForm.customSaved")
        : t("plaza.keyForm.updated", { platform });
    setNote({ text: message });
    setForm((previous) => ({ ...previous, key: "" }));
    await refresh();
    onSaved(current.id);
    if (returnAfterSave) {
      onOpenChange(false);
      say(message);
    }
  }

  async function check() {
    setNote(null);
    const error = custom && checkDraft();
    if (error) return warn(error);
    const result = await attempt(() => {
      if (custom) return window.ohaa.checkModel("local", customDraft());
      if (current.coverage.polish > 0) return window.ohaa.checkModel("local", { polish: current.id });
      if (current.coverage.native > 0) return window.ohaa.checkModel("native", { model: current.id });
      return window.ohaa.checkModel("local", { transcriber: current.id });
    });
    if (!result.ok) return warn(problemText(result.problem) || t("plaza.check.fail"));
    setNote({ text: t("plaza.check.ok") });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-0 right-0 left-auto flex h-full w-[min(100%,28rem)] max-w-none translate-x-0 translate-y-0 flex-col rounded-none">
        <DialogTitle>{t("plaza.keys.title")}</DialogTitle>
        <DialogDescription>
          {t("plaza.keys.meta", { done: platforms.filter((item) => item.key).length, total: platforms.length })}
        </DialogDescription>
        <p className="mt-1 text-xs text-muted-foreground">{t("plaza.keys.explain")}</p>
        <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap gap-1">
            {platforms.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={current?.id === item.id ? "default" : "secondary"}
                aria-pressed={item.id === current?.id}
                disabled={saving}
                onClick={() => {
                  if (item.id === current?.id) return;
                  setNote(null);
                  setForm(emptyForm(item.id));
                  onPlatform(item.id);
                }}
              >
                {platformName(item)}
              </Button>
            ))}
          </div>
          {current ? (
            <form
              aria-busy={saving}
              onSubmit={(event) => {
                event.preventDefault();
                submit(save);
              }}
              noValidate
            >
              <fieldset disabled={saving} className="m-0 min-w-0 space-y-3 border-0 p-0">
                <h3 className="text-sm font-medium">{platform}</h3>
                <p className="text-xs text-muted-foreground">
                  {current.key === "env"
                    ? t("plaza.keys.env")
                    : current.key
                      ? t("plaza.keys.stored")
                      : t("plaza.keys.none")}
                </p>
                {custom && <CustomFields form={form} change={changed} scope="dictation" />}
                <label htmlFor="dictation-key" className="block space-y-1 text-xs font-medium">
                  <span>{t("plaza.keys.label", { platform })}</span>
                  <Input
                    id="dictation-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t("plaza.keys.label", { platform: platformName(current) })}
                    placeholder={
                      custom && current.key && !newAddress(setup.plaza.chosen.customUrl, form.url)
                        ? t("plaza.custom.keyKept")
                        : t("plaza.keys.placeholder", { platform: platformName(current) })
                    }
                    value={form.key}
                    onChange={(event) => changed({ key: event.target.value })}
                  />
                </label>
                {custom && current.key && !form.key.trim() && newAddress(setup.plaza.chosen.customUrl, form.url) && (
                  <p className="text-xs text-muted-foreground">{t("plaza.keyForm.otherAddress")}</p>
                )}
                <FormNote note={note} busy={saving} input="dictation-key" />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    disabled={custom ? Boolean(checkDraft()) || (!form.key.trim() && !current.key) : !form.key.trim()}
                  >
                    {saving && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
                    {t(custom ? "plaza.keyForm.saveCustom" : "plaza.keys.save")}
                  </Button>
                  {current.key ? (
                    <Button
                      variant="secondary"
                      disabled={Boolean(form.key.trim())}
                      onClick={() => submit(check)}
                      title={t("plaza.check.keyTip")}
                    >
                      {t("plaza.check.run")}
                    </Button>
                  ) : null}
                  {current.key && current.key !== "env" ? (
                    <RemoveButton
                      disabled={saving}
                      title={t("plaza.remove.key", { platform })}
                      detail={t("plaza.remove.keyDetail")}
                      onConfirm={async () => {
                        const result = await attempt(() => window.ohaa.forgetKey(current.id));
                        if (!result.ok) warn(problemText(result.problem));
                        else {
                          onSaved();
                          changed({ key: "" });
                          setNote({ text: t("plaza.toast.keyRemoved", { platform }) });
                        }
                        await refresh();
                      }}
                    />
                  ) : null}
                  {current.hasKeyPage ? (
                    <Button type="button" variant="secondary" onClick={() => window.ohaa.openKeyPage(current.id)}>
                      {t("plaza.keys.get")}
                    </Button>
                  ) : null}
                </div>
              </fieldset>
            </form>
          ) : null}
        </div>
        <p className="mt-4 text-xs text-muted-foreground wrap-anywhere">
          {t("plaza.keys.local", { home: setup.home })}
        </p>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * 方案里"转得准不准"：转文字那一步是本机模型的，报这类芯片上实测的中文分；
 * 是云端模型的，清单里标过已评测就说已评测；两个都没有就不写
 */
const PRESET_BUTTON = "w-28";

function PresetsDialog({ open, setup, say, refresh, onOpenChange, onKey, changeFile, transferBusy }) {
  const [busy, submit] = useSubmission();
  const presets = setup.plaza.presets ?? [];
  const costTip = t("presets.costTip", setup.plaza.typical);
  async function enable(preset) {
    if (!setup.switchable) {
      say(t("home.mode.locked"));
      return;
    }
    const result = await attempt(() => window.ohaa.setMode(preset.mode, preset.settings));
    if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
    else {
      say(t("presets.enabled", { name: t(`presets.items.${preset.id}.name`) }));
      onOpenChange(false);
    }
    await refresh();
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto">
        <DialogTitle>{t("presets.title")}</DialogTitle>
        <DialogDescription className="text-xs">{costTip}</DialogDescription>
        <ul className="-mx-2 mt-2 max-h-[60vh] space-y-1 overflow-y-auto px-2">
          {presets.map((preset) => {
            // 费用和准确度放一行并排比：钱是按月估的（币种跟着语言走），算不出来或 0 各有一句话
            const amount =
              preset.monthly == null ? null : t.locale.startsWith("zh") ? preset.monthly.cny : preset.monthly.usd;
            const facts = [
              amount == null
                ? { text: t("presets.costUnknown"), tip: costTip }
                : amount < 0.005
                  ? { text: t("presets.free"), tip: null }
                  : {
                      text: t("presets.monthly", {
                        amount: `${t.locale.startsWith("zh") ? "¥" : "$"}${amount.toFixed(2)}`,
                      }),
                      tip: costTip,
                    },
            ];
            if (typeof preset.accuracy === "number")
              facts.push({ text: t("presets.accuracy", { percent: Math.round(preset.accuracy) }), tip: null });
            const download = preset.needs.find((need) => need.kind === "download");
            const key = preset.needs.find((need) => need.kind === "key");
            const file = download && localItems(setup.plaza).find((item) => item.choice === download.model);
            return (
              <li
                key={preset.id}
                className="-mx-2 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2.5 hover:bg-[var(--fill-hover)]"
              >
                <div className="min-w-0 flex-[1_0_min(15rem,100%)] wrap-anywhere">
                  <p className="text-sm font-medium">
                    {t(`presets.items.${preset.id}.name`)} · {modeName(preset.mode)}
                  </p>
                  <p className="mt-0.5 text-xs">{preset.hops.map((hop) => hop.name).join(" → ")}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {facts.map((fact, index) => (
                      <Fragment key={fact.text}>
                        {index > 0 ? " · " : ""}
                        <span title={fact.tip ?? undefined}>{fact.text}</span>
                      </Fragment>
                    ))}
                  </p>
                  {preset.problem ? <p className="text-xs text-destructive">{t.text(preset.problem)}</p> : null}
                </div>
                <div className="max-w-full">
                  {key ? (
                    <Button size="sm" variant="secondary" className={PRESET_BUTTON} onClick={() => onKey(key.platform)}>
                      {t("plaza.actions.configureKey")}
                    </Button>
                  ) : file ? (
                    <FileAction item={file} busy={transferBusy || busy} changeFile={changeFile} />
                  ) : preset.active && !preset.problem ? (
                    <Button size="sm" variant="secondary" className={PRESET_BUTTON} disabled>
                      {t("plaza.inUse")}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      className={PRESET_BUTTON}
                      disabled={busy || transferBusy || !setup.switchable || Boolean(preset.problem || download)}
                      onClick={() => submit(() => enable(preset))}
                    >
                      {t("presets.enable")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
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
    if (!result.ok) return setNote({ problem: true, text: problemText(result.problem) || t("plaza.actionFailed") });
    say(result.result?.note ? t.text(result.result.note) : t("plaza.lookup.customEnabled"));
    onSaved();
    onOpenChange(false);
    await refresh();
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-lg overflow-y-auto">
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
            <CustomFields form={form} change={change} scope="lookup" />
            <label htmlFor="lookup-key" className="block space-y-1 text-xs font-medium">
              <span>{t("plaza.lookup.customKey")}</span>
              <Input
                id="lookup-key"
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
            <FormNote note={note} busy={busy} input="lookup-key" />
            <div className="flex flex-wrap justify-end gap-2">
              {lookup.customKey === "stored" ? (
                <RemoveButton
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
