import {
  ArrowUpRight,
  AudioLines,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Cloud,
  Download,
  Laptop,
  LoaderCircle,
  LockKeyhole,
  PenLine,
  ScanText,
  Workflow,
} from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { EnginePicker } from "@/components/engine-picker";
import { Loading } from "@/components/load-state";
import { ProviderMark } from "@/components/provider-mark";
import { RemoveButton } from "@/components/remove-button";
import { Button } from "@/components/ui/button";
import { ChoiceSelect, Input, Label } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { conversionNote, inYuan, listPrice } from "@/lib/cost";
import {
  changeMode,
  localItems,
  locateLookup,
  locateRole,
  modelsForLookup,
  modelsForRole,
  voiceRoles,
} from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { changeDownload, fileSize } from "@/lib/setup-action";
import { attempt, problemText } from "@/lib/talk";
import { useSubmission } from "@/lib/use-submission";
import { PageHeader } from "@/shell";
import { chordsText } from "../../../../hotkeys/chord.mjs";
import { normalizeBaseUrl } from "../../../../server/chat/vendors.mjs";
import { itemName, MODE_ORDER, modeName, roleName } from "../../../hub/engine/plaza-view.mjs";
import { platformName } from "../../../shared/dom.mjs";

const STEP_ICONS = { native: Cloud, transcribe: AudioLines, polish: PenLine };
const MODE_ICONS = { native: Cloud, private: Laptop, local: Workflow };

function ModeCard({ mode, selected, disabled, onChoose, custom, hops }) {
  const source = mode === "local" ? hops?.find((hop) => hop.role === "transcribe") : null;
  const audio = source ? t(source.platform === "local" ? "plaza.modeFacts.stay" : "plaza.modeFacts.upload") : null;
  const usage = t(custom ? "plaza.modeFacts.custom" : `plaza.modeFacts.${mode}`);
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
        {[audio, usage].filter(Boolean).join(" · ")}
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
        aria-description={local ? t("plaza.check.localTip") : t("plaza.check.fee")}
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

export function Engine({ setup, say, refresh, engineCue }) {
  const [section, setSection] = useState("voice");
  const [credentials, setCredentials] = useState(0);
  const credentialChanged = () => setCredentials((value) => value + 1);
  const [keysOpen, setKeysOpen] = useState(false);
  // 从方案或模型临时进入时，保存后返回原入口。直接打开密钥面板可连续配置。
  const [keyReturnId, setKeyReturnId] = useState(null);
  const [openKey, setOpenKey] = useState(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [busy, guard] = useSubmission();

  useEffect(() => {
    if (!engineCue) return;
    if (engineCue.section === "lookup" || engineCue.section === "voice") setSection(engineCue.section);
    if (engineCue.presets) setPresetsOpen(true);
    if (engineCue.keys) {
      setKeyReturnId("engine-keys");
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
  async function switchMode(mode) {
    if (mode === plaza.mode) return;
    if (!setup.switchable) {
      say(t("home.mode.locked"));
      return;
    }
    await guard(() => changeMode(mode, { refresh, say }));
  }

  function changeFile(item) {
    return guard(() => changeDownload(item, { refresh, say }));
  }

  async function applyRole(role, selection) {
    const found = locateRole(plaza, role, selection.model, {}, selection.effort);
    if (!found) return;
    const { group, item, view } = found;
    const blocker = view.blocker(role, group, item);
    if (group.kind === "custom" && blocker === "custom") {
      setOpenKey("custom");
      setKeyReturnId(`engine-picker-${role}`);
      setKeysOpen(true);
      return;
    }
    if (blocker === "downloading") return;
    if (blocker === "key") {
      setOpenKey(view.viaOf(role, group));
      setKeyReturnId(`engine-picker-${role}`);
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
            <Button
              id="engine-presets"
              aria-haspopup="dialog"
              disabled={busy}
              variant="secondary"
              onClick={() => setPresetsOpen(true)}
            >
              {t("presets.trigger")}
            </Button>
            <Button
              id="engine-keys"
              aria-haspopup="dialog"
              disabled={busy}
              variant="secondary"
              onClick={() => {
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
        <div className="flex flex-col gap-3.5">
          <fieldset className="mode-list m-0 grid grid-cols-3 gap-3 border-0 p-0" aria-label={t("plaza.columns.modes")}>
            {MODE_ORDER.map((mode) => (
              <ModeCard
                key={mode}
                mode={mode}
                selected={plaza.mode === mode}
                hops={plaza.ways[mode]?.hops}
                custom={mode === "local" && plaza.chosen.polish.startsWith("custom/")}
                disabled={busy || (!setup.switchable && plaza.mode !== mode)}
                onChoose={() => switchMode(mode)}
              />
            ))}
          </fieldset>
          {!setup.switchable ? <p className="text-sm text-muted-foreground">{t("home.mode.locked")}</p> : null}
          {voiceRoles(plaza.mode).map((role, index) => {
            const StepIcon = STEP_ICONS[role];
            const pack = modelsForRole(plaza, role);
            if (pack.options.length === 0) return null;
            // 选定那项差什么（没下载 / 没密钥 / 自定义没配好），差就在选择器下面给一行能直接处理的提示
            const chosen = pack.value ? locateRole(plaza, role, pack.value.model, {}, pack.value.effort) : null;
            const blocker = chosen ? chosen.view.blocker(role, chosen.group, chosen.item) : null;
            return (
              <div key={role} className="card engine-step">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <StepIcon aria-hidden="true" className="step-icon" />
                  {t(CARD_TITLE[plaza.mode]?.[role]) || roleName(role)}
                </h2>
                <div className="engine-select-row">
                  <EnginePicker
                    id={`engine-picker-${role}`}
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
          returnId={keyReturnId}
          onPlatform={setOpenKey}
          onSaved={(platform) => {
            credentialChanged();
            if (platform && keyReturnId === "engine-presets") setPresetsOpen(true);
          }}
        />
      )}
      {presetsOpen && (
        <PresetsDialog
          setup={setup}
          say={say}
          refresh={refresh}
          onOpenChange={setPresetsOpen}
          changeFile={changeFile}
          transferBusy={busy}
          onKey={(id) => {
            setPresetsOpen(false);
            setOpenKey(id);
            setKeyReturnId("engine-presets");
            setKeysOpen(true);
          }}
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

function FileStatus({ item }) {
  const { problem, download, partial, bytes } = item;
  const failure = problemText(problem);
  const size = fileSize(bytes);
  return download ? (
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
  );
}

function FileButton({ item, busy, changeFile, showIcon = true }) {
  const { download, partial, problem } = item;
  const label = download
    ? t("plaza.actions.cancel")
    : partial
      ? t("plaza.files.resume")
      : problem
        ? t("plaza.files.retry")
        : t("plaza.actions.download", { size: fileSize(item.bytes) });
  return (
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => changeFile(item)}>
      {showIcon && !download && !problem && !partial && <Download aria-hidden="true" className="size-3.5" />}
      {label}
    </Button>
  );
}

function FileAction({ item, busy, changeFile }) {
  return (
    <div className="file-action">
      <FileStatus item={item} />
      <FileButton item={item} busy={busy} changeFile={changeFile} />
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
      facts = [{ label: t("plaza.cols.hour"), value: listPrice(price.perHour, price.currency) }];
      note = t("plaza.detail.listPrice", { platform });
    } else if (price) {
      facts = [
        { label: t("plaza.cols.input"), value: listPrice(price.input, price.currency) },
        { label: t("plaza.cols.output"), value: listPrice(price.output, price.currency) },
      ];
      note = t("plaza.detail.listPriceTokens", { platform });
    }
    if (note && inYuan() && price.currency === "USD") note += ` · ${conversionNote()}`;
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
  const statistics = facts.length > 0 && (
    <dl className="engine-facts mt-3 grid gap-3 rounded-[var(--radius-block)] px-4 py-3">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          <dd className="mt-0.5 text-sm font-semibold tabular-nums">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-sm wrap-anywhere">{where}</p>
        {group.kind !== "local" && <span className="text-xs text-muted-foreground">{t("plaza.check.fee")}</span>}
      </div>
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
      {note ? (
        <details key={note} className="model-price">
          <summary>
            {t("plaza.detail.price")}
            <ChevronDown className="menu-arrow size-3.5" aria-hidden="true" />
          </summary>
          {statistics}
          <p className="mt-2 text-xs text-muted-foreground">{note}</p>
        </details>
      ) : (
        statistics
      )}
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
    <div className="card engine-step">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <ScanText aria-hidden="true" className="step-icon" />
        {t("plaza.cardTitle.lookup")}
      </h2>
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
          check={() => window.ohaa.checkLookup({})}
        />
      </div>
      <BlockerNotice blocker={blocker} busy={busy} onAct={() => onChange(pack.value)} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {provider || custom
            ? t("plaza.files.selectionTo", { platform: custom ? t("plaza.custom.name") : platformName(provider) })
            : t("plaza.lookupDesc")}
          <span className="mt-1 block text-xs">{t("plaza.check.fee")}</span>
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

function KeysDialog({ open, platformId, setup, say, refresh, onOpenChange, onPlatform, onSaved, returnId }) {
  const [saving, submit] = useSubmission();
  const platforms = setup.plaza.platforms;
  const current = platforms.find((item) => item.id === (platformId ?? platforms[0]?.id)) ?? platforms[0];
  // 服务地址和模型参数仅在本次弹窗内保留。切换服务商即清空密钥，避免发给另一家。
  const [form, setForm] = useState(() => {
    const { chosen } = setup.plaza;
    return {
      key: "",
      url: chosen.customUrl ?? "",
      model: chosen.polish?.startsWith("custom/") ? chosen.polish.slice("custom/".length) : "",
      params: chosen.customParams ?? "",
    };
  });
  const [note, setNote] = useState(null);
  const custom = current?.id === "custom";
  const platform = current && platformName(current);
  const changed = (patch) => {
    setNote(null);
    setForm((previous) => ({ ...previous, ...patch }));
  };
  const warn = (text, field) => setNote({ problem: true, text, field });
  const customDraft = () => ({
    polish: `custom/${form.model.trim()}`,
    customUrl: form.url.trim(),
    customParams: form.params.trim(),
  });

  function checkDraft() {
    if (!form.url.trim()) return { text: t("plaza.keyForm.address"), field: "url" };
    if (!form.model.trim()) return { text: t("plaza.custom.modelMissing"), field: "model" };
    if (!form.key.trim() && newAddress(setup.plaza.chosen.customUrl, form.url))
      return { text: t("plaza.keyForm.otherAddress"), field: "key" };
    return null;
  }

  async function save() {
    if (!current) return;
    setNote(null);
    const error = custom && checkDraft();
    if (error) return warn(error.text, error.field);
    const result = await attempt(() =>
      window.ohaa.saveKey(form.key.trim(), current.id, custom ? customDraft() : undefined),
    );
    if (!result.ok) return warn(problemText(result.problem) || t("plaza.actionFailed"), problemField(result.problem));
    const message = result.result?.note
      ? t.text(result.result.note)
      : custom
        ? t("plaza.keyForm.customSaved")
        : t("plaza.keyForm.updated", { platform });
    setNote({ text: message });
    setForm((previous) => ({ ...previous, key: "" }));
    await refresh();
    onSaved(current.id);
    if (returnId) {
      onOpenChange(false);
      say(message);
    }
  }

  async function check() {
    setNote(null);
    const error = custom && checkDraft();
    if (error) return warn(error.text, error.field);
    const result = await attempt(() => {
      if (custom) return window.ohaa.checkModel("local", customDraft());
      if (current.coverage.polish > 0) return window.ohaa.checkModel("local", { polish: current.id });
      if (current.coverage.native > 0) return window.ohaa.checkModel("native", { model: current.id });
      return window.ohaa.checkModel("local", { transcriber: current.id });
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
                      changed({ key: "" });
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
                {custom && <CustomFields form={form} change={changed} scope="dictation" invalid={note?.field} />}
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
                    placeholder={
                      custom && current.key && !newAddress(setup.plaza.chosen.customUrl, form.url)
                        ? t("plaza.custom.keyKept")
                        : t("plaza.keys.placeholder", { platform })
                    }
                    value={form.key}
                    onChange={(event) => changed({ key: event.target.value })}
                  />
                </div>
                <p id="key-fee" className="text-xs text-muted-foreground">
                  {custom && <span className="block">{t("plaza.keyForm.customUse")}</span>}
                  {t("plaza.check.keyFee")}
                </p>
                {custom && current.key && !form.key.trim() && newAddress(setup.plaza.chosen.customUrl, form.url) && (
                  <p className="text-xs text-muted-foreground">{t("plaza.keyForm.otherAddress")}</p>
                )}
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
                      changed({ key: "" });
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
                  disabled={saving || Boolean(form.key.trim())}
                  onClick={() => submit(check)}
                  aria-describedby="key-fee"
                  title={t("plaza.check.keyTip")}
                >
                  {t("plaza.check.run")}
                </Button>
              ) : null}
              <Button
                type="submit"
                disabled={
                  saving || (custom ? Boolean(checkDraft()) || (!form.key.trim() && !current.key) : !form.key.trim())
                }
              >
                {t(custom ? "plaza.keyForm.saveCustom" : "plaza.keys.save")}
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
  if (amount === 0) return t("presets.free");
  const unit = inYuan() ? "¥" : "$";
  return t("presets.monthly", { amount: amount < 0.005 ? `<${unit}0.01` : `${unit}${amount.toFixed(2)}` });
}

function PresetsDialog({ setup, say, refresh, onOpenChange, onKey, changeFile, transferBusy }) {
  const [expanded, setExpanded] = useState(false);
  const [busy, submit] = useSubmission();
  const presets = setup.plaza.presets ?? [];
  const costTip = t("presets.costTip", setup.plaza.typical);
  async function enable(preset) {
    if (!setup.switchable) {
      say(t("home.mode.locked"));
      return;
    }
    if (await changeMode(preset.mode, { refresh, say, preset })) onOpenChange(false);
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent fallbackFocusId="engine-presets" className="presets-dialog max-w-[35rem] translate-y-0 p-5">
        <div className="flex items-center justify-between gap-3 pr-8">
          <DialogTitle className="pr-0 text-base">{t("presets.title")}</DialogTitle>
          <Button
            variant="ghost"
            size="sm"
            className="preset-toggle gap-1 px-2 text-muted-foreground"
            aria-expanded={expanded}
            aria-controls="preset-options"
            onClick={() => setExpanded((value) => !value)}
          >
            {t(expanded ? "presets.hideDetails" : "presets.showDetails")}
            <ChevronDown aria-hidden="true" className="menu-arrow size-3.5" />
          </Button>
        </div>
        <DialogDescription className={expanded ? "text-xs" : "sr-only"}>{costTip}</DialogDescription>
        <div className="preset-scroll">
          <ul id="preset-options" className="preset-list">
            {presets.map((preset) => {
              const price = monthlyPrice(preset);
              const download = preset.needs.find((need) => need.kind === "download");
              const key = preset.needs.find((need) => need.kind === "key");
              const file = download && localItems(setup.plaza).find((item) => item.choice === download.model);
              const inUse = preset.active && !preset.problem && !key && !download;
              return (
                <li key={preset.id} className="preset-row" aria-current={inUse || undefined}>
                  <div className="min-w-0 wrap-anywhere">
                    <p className="text-sm font-medium">
                      {t(`presets.items.${preset.id}.name`)}
                      <span className="font-normal text-muted-foreground"> · {modeName(preset.mode)}</span>
                    </p>
                    {expanded && <p className="preset-models">{preset.hops.map((hop) => hop.name).join(" → ")}</p>}
                    <div className="preset-facts">
                      <span>
                        {price}
                        {Number.isFinite(preset.accuracy) &&
                          ` · ${t("presets.accuracy", { percent: Math.round(preset.accuracy) })}`}
                      </span>
                      {file && !key && <FileStatus item={file} />}
                    </div>
                    {preset.problem ? <p className="mt-1 text-xs text-destructive">{t.text(preset.problem)}</p> : null}
                  </div>
                  {key ? (
                    <Button size="sm" variant="secondary" aria-haspopup="dialog" onClick={() => onKey(key.platform)}>
                      {t("plaza.actions.configureKey")}
                    </Button>
                  ) : file ? (
                    <FileButton showIcon={false} item={file} busy={transferBusy || busy} changeFile={changeFile} />
                  ) : inUse ? (
                    <span className="preset-current">
                      <Check className="size-3.5" aria-hidden="true" />
                      {t("plaza.inUse")}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      disabled={busy || transferBusy || !setup.switchable || Boolean(preset.problem || download)}
                      onClick={() => submit(() => enable(preset))}
                    >
                      {t("presets.enable")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <DialogClose className="top-5 right-4" label={t("common.close")} />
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
