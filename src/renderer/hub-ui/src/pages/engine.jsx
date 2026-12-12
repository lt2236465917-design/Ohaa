import { Check, CircleCheck, CircleX, Cloud, Laptop, LoaderCircle, Workflow } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import AIModelSelector from "@/components/kokonut/ai-model-selector";
import { Loading } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { localItems, locateLookup, locateRole, modelsForLookup, modelsForRole, voiceRoles } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { useSubmission } from "@/lib/use-submission";
import { PageHeader } from "@/shell";
import { itemName, MODE_ORDER, modeName, roleName } from "../../../hub/engine/plaza-view.mjs";
import { needText } from "../../../hub/route-view.mjs";
import { platformName } from "../../../shared/dom.mjs";

const MODE_ICONS = { native: Cloud, private: Laptop, local: Workflow };

function ModeCard({ mode, selected, disabled, onChoose }) {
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
      <span className="text-xs leading-relaxed text-muted-foreground">{t(`plaza.modeFacts.${mode}`)}</span>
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
  const label = busy ? "running" : !result ? "run" : result.ok ? "ok" : "again";
  return (
    <div className="flex max-w-[46%] flex-col items-end gap-1">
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
        className={result && !result.ok ? "text-right text-xs wrap-anywhere text-destructive" : "sr-only"}
      >
        {result
          ? result.ok
            ? t("plaza.check.ok")
            : [t("plaza.check.fail"), problemText(result.problem)].filter(Boolean).join(" · ")
          : ""}
      </span>
    </div>
  );
}

export function Engine({ setup, say, refresh, engineCue }) {
  const [section, setSection] = useState("voice");
  const [via, setVia] = useState({});
  const [lookupVia, setLookupVia] = useState({});
  const [keysOpen, setKeysOpen] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [busy, guard] = useSubmission();

  useEffect(() => {
    if (!engineCue) return;
    if (engineCue.section === "lookup" || engineCue.section === "voice") setSection(engineCue.section);
    if (engineCue.presets) setPresetsOpen(true);
    if (engineCue.keys) {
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

  async function applyRole(role, selection) {
    const found = locateRole(plaza, role, selection.model, via, selection.effort);
    if (!found) return;
    setVia(found.via);
    const { group, item, view } = found;
    const blocker = view.blocker(role, group, item);
    if (group.kind === "custom" && blocker === "custom") {
      setOpenKey("custom");
      setKeysOpen(true);
      return;
    }
    if (blocker === "downloading") return;
    if (blocker === "key") {
      setOpenKey(view.viaOf(role, group));
      setKeysOpen(true);
      return;
    }
    if (blocker === "channel") {
      say(t("plaza.detail.notOnChannel", { platform: view.channelName(group, view.viaOf(role, group)) }));
      return;
    }
    if (blocker === "download") {
      await guard(async () => {
        const result = await attempt(() => window.ohaa.downloadModel(item.choice));
        if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
        else say(t("plaza.actions.download", { size: `${Math.round((item.bytes ?? 0) / 1e6)} MB` }));
        await refresh();
      });
      return;
    }
    if (view.isChosen(role, group, item)) return;
    const choice = view.choiceOf(role, group, item);
    if (!choice) return;
    const mode = view.modeFor(role, group);
    const setting = view.settingFor(role, group);
    const switching = plaza.mode !== mode;
    if (switching && !setup.switchable) {
      say(t("home.mode.locked"));
      return;
    }
    const name = itemName(group, item, { withBuild: true });
    const extra = group.kind === "custom" ? view.customExtra() : {};
    await guard(async () => {
      const result = await attempt(() => {
        if (switching)
          return window.ohaa.setMode(mode, { [setting === "native" ? "model" : setting]: choice, ...extra });
        if (role === "native") return window.ohaa.setModel(choice);
        if (role === "transcribe") return window.ohaa.setTranscriber(choice);
        return window.ohaa.setPolish(choice, extra);
      });
      if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
      else if (result.result?.note) say(t.text(result.result.note));
      else
        say(
          switching
            ? t("plaza.toast.switchedWith", { mode: modeName(mode), model: name })
            : t("plaza.toast.enabled", { model: name }),
        );
      await refresh();
    });
  }

  async function applyLookup(selection) {
    if (selection.model === "custom") {
      setCustomOpen(true);
      return;
    }
    const found = locateLookup(setup, selection.model, lookupVia, selection.effort);
    if (!found) return;
    setLookupVia(found.via);
    const { group, item, view } = found;
    const blocker = view.blocker(group, item);
    if (blocker === "key") {
      setOpenKey(view.viaOf(group));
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
    const pack = modelsForRole(plaza, role, via);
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
            <Button disabled={busy} variant="secondary" onClick={() => setKeysOpen(true)}>
              {t("plaza.keys.trigger", { done: configured, total: plaza.platforms.length })}
            </Button>
          </>
        }
      />
      {section === "voice" ? (
        <div className="flex flex-col gap-3.5">
          <fieldset className="m-0 grid grid-cols-3 gap-3 border-0 p-0" aria-label={t("plaza.columns.modes")}>
            {MODE_ORDER.map((mode) => (
              <ModeCard
                key={mode}
                mode={mode}
                selected={plaza.mode === mode}
                disabled={busy || (!setup.switchable && plaza.mode !== mode)}
                onChoose={() => switchMode(mode)}
              />
            ))}
          </fieldset>
          {!setup.switchable ? <p className="text-sm text-muted-foreground">{t("home.mode.locked")}</p> : null}
          {voiceRoles(plaza.mode).map((role, index) => {
            const pack = modelsForRole(plaza, role, via);
            if (pack.options.length === 0) return null;
            // 选定那项差什么（没下载 / 没密钥 / 自定义没配好），差就在选择器下面给一行能直接处理的提示
            const chosen = pack.value ? locateRole(plaza, role, pack.value.model, via, pack.value.effort) : null;
            const blocker = chosen ? chosen.view.blocker(role, chosen.group, chosen.item) : null;
            return (
              <div key={role} className="card">
                <h2 className="mb-2 text-sm font-medium">{t(CARD_TITLE[plaza.mode]?.[role]) || roleName(role)}</h2>
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1" inert={busy}>
                    <AIModelSelector
                      models={pack.options}
                      value={pack.value ?? undefined}
                      onChange={(selection) => applyRole(role, selection)}
                      effortLabel={t("plaza.channel.label")}
                      modelLabel={t("plaza.modelLabel")}
                      placement="down"
                    />
                  </div>
                  <CheckModel
                    key={JSON.stringify([plaza.mode, role, pack.value, blocker])}
                    local={chosen?.group?.kind === "local"}
                    check={() => checkRole(role)}
                    disabled={busy || !chosen || Boolean(blocker)}
                  />
                </div>
                {index === 0 && wayProblem ? (
                  <p className="mt-2 text-xs text-muted-foreground">{t.text(wayProblem)}</p>
                ) : null}
                <BlockerNotice blocker={blocker} item={chosen?.item} onAct={() => applyRole(role, pack.value)} />
                <ModelFacts role={role} view={pack.view} />
              </div>
            );
          })}
          <LocalModels plaza={plaza} say={say} refresh={refresh} />
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <LookupSection
            setup={setup}
            lookupVia={lookupVia}
            onChange={applyLookup}
            onCustom={() => setCustomOpen(true)}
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
          onPlatform={setOpenKey}
        />
      )}
      <PresetsDialog
        open={presetsOpen}
        setup={setup}
        say={say}
        refresh={refresh}
        onOpenChange={setPresetsOpen}
        onKey={(id) => {
          setPresetsOpen(false);
          setOpenKey(id);
          setKeysOpen(true);
        }}
      />
      {customOpen && <CustomLookupDialog open setup={setup} say={say} refresh={refresh} onOpenChange={setCustomOpen} />}
    </section>
  );
}

/** 细进度条：本机模型/选定项下载时共用 */
function DownloadProgress({ download }) {
  const percent = download?.total ? Math.min(100, Math.floor((download.received / download.total) * 100)) : 0;
  return (
    <span className="flex items-center gap-3">
      <span
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={t("plaza.state.downloading")}
        className="h-1 w-24 overflow-hidden rounded-full bg-[var(--fill-strong)]"
      >
        <span className="block h-full rounded-full bg-[var(--primary)]" style={{ width: `${percent}%` }} />
      </span>
      <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">{percent}%</span>
    </span>
  );
}

/** 选定那项还差什么的一行：左边 muted 说明，右边一键处理（下载 / 配密钥 / 配自定义）；下载中只给进度 */
const BLOCKER_TEXT = {
  download: "plaza.state.notDownloaded",
  key: "plaza.notice.noKey",
  custom: "plaza.notice.custom",
};
const BLOCKER_ACTION = { key: "plaza.actions.configureKey", custom: "plaza.actions.configure" };

function BlockerNotice({ blocker, item, onAct }) {
  if (blocker === "downloading") {
    return (
      <div className="mt-2 flex justify-end">
        <DownloadProgress download={item?.download} />
      </div>
    );
  }
  if (!BLOCKER_TEXT[blocker]) return null;
  const label =
    blocker === "download"
      ? t("plaza.actions.download", { size: `${Math.round((item?.bytes ?? 0) / 1e6)} MB` })
      : t(BLOCKER_ACTION[blocker]);
  return (
    <div className="mt-2 flex items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">{t(BLOCKER_TEXT[blocker])}</p>
      <Button size="sm" variant="secondary" onClick={onAct}>
        {label}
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
  // “默认”显示成“推荐”（实测过的把评测说明挂到它的 tooltip 上）；“已评测”不再单独露出来
  const tags = [];
  for (const tag of rawTags) {
    if (tag.kind === "issue") tags.push({ text: t(`models.issues.${tag.issue}`), tip: null });
    else if (tag.kind === "default")
      tags.push({
        text: t("plaza.tags.recommended"),
        tip: tested ? t("plaza.tags.testedTip") : t("plaza.tags.defaultTip"),
      });
    else if (tag.kind === "unverified")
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
    <div className="mt-4">
      <p className="text-sm font-medium">{itemName(group, item, { withBuild: true })}</p>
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
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="text-sm font-medium tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
      <p className="mt-2 text-sm text-muted-foreground">{where}</p>
    </div>
  );
}

function LocalModels({ plaza, say, refresh }) {
  const items = localItems(plaza).filter((item) => item.installed || item.download);
  if (items.length === 0) return null;
  const kept = new Set([plaza.chosen.transcriber, plaza.chosen.privateTranscriber]);
  return (
    <div className="card">
      <h2 className="mb-1 text-sm font-medium">{t("plaza.downloaded.title")}</h2>
      <p className="mb-2 text-xs text-muted-foreground">{t("plaza.downloaded.desc")}</p>
      <ul className="-mx-2 space-y-1">
        {items.map((item) => (
          <li
            key={item.choice}
            className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2 text-sm transition-colors hover:bg-[var(--fill-hover)]"
          >
            <span>{itemName({ kind: "local" }, item, { withBuild: true })}</span>
            {item.download ? (
              <span className="flex items-center gap-3">
                <DownloadProgress download={item.download} />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    const result = await attempt(() => window.ohaa.cancelDownload(item.choice));
                    if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                    else say(t("plaza.toast.canceled"));
                    await refresh();
                  }}
                >
                  {t("plaza.actions.cancel")}
                </Button>
              </span>
            ) : kept.has(item.choice) ? (
              <span className="text-xs text-muted-foreground">{t("plaza.inUse")}</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const result = await attempt(() => window.ohaa.deleteModel(item.choice));
                  if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                  else say(t("plaza.toast.removed", { model: item.name }));
                  await refresh();
                }}
              >
                {t("plaza.actions.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LookupSection({ setup, lookupVia, onChange, onCustom, busy }) {
  const pack = modelsForLookup(setup, lookupVia);
  const custom = setup.lookup.model.startsWith("custom/");
  return (
    <div className="card space-y-1">
      <h2 className="text-sm font-medium">{t("plaza.cardTitle.lookup")}</h2>
      <p className="pb-2 text-xs text-muted-foreground">{t("plaza.lookupDesc")}</p>
      <div className="flex items-center gap-3 pb-2">
        <div className="min-w-0 flex-1" inert={busy}>
          {pack.options.length > 0 ? (
            <AIModelSelector
              models={pack.options.filter((option) => option.id !== "custom")}
              value={custom ? undefined : (pack.value ?? undefined)}
              onChange={onChange}
              effortLabel={t("plaza.channel.label")}
              modelLabel={t("plaza.modelLabel")}
              placement="down"
            />
          ) : null}
        </div>
        <CheckModel
          key={JSON.stringify([setup.lookup.model, setup.lookup.customUrl, pack.value])}
          disabled={busy}
          check={() => {
            const spot = pack.view.chosenSpot();
            const choice = spot && spot.group.kind !== "custom" ? pack.view.choiceOf(spot.group, spot.item) : null;
            return window.ohaa.checkLookup(choice ? { "lookup.model": choice } : {});
          }}
        />
      </div>
      <div className="-mx-2 flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2 transition-colors hover:bg-[var(--fill-hover)]">
        <div>
          <p className="text-sm font-medium">{t("plaza.custom.name")}</p>
          <p className="text-xs text-muted-foreground">
            {custom ? t("plaza.lookup.customEnabled") : t("plaza.custom.desc")}
          </p>
        </div>
        <Button variant="secondary" onClick={onCustom}>
          {custom ? t("plaza.inUse") : t("plaza.actions.configure")}
        </Button>
      </div>
    </div>
  );
}

function KeysDialog({ open, platformId, setup, say, refresh, onOpenChange, onPlatform }) {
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
  async function save() {
    if (!current) return;
    const custom = current.id === "custom";
    const changes =
      custom && form.model.trim()
        ? { polish: `custom/${form.model.trim()}`, customUrl: form.url.trim(), customParams: form.params.trim() }
        : undefined;
    if (custom && form.key.trim() === "" && current.key) {
      if (!changes) {
        say(t("plaza.custom.modelMissing"));
        return;
      }
      const inUse = setup.plaza.mode === "local" && setup.plaza.chosen.polish.startsWith("custom/");
      const result = await attempt(() =>
        inUse
          ? window.ohaa.setPolish(changes.polish, {
              customUrl: changes.customUrl,
              customParams: changes.customParams,
            })
          : window.ohaa.checkModel("local", changes),
      );
      if (!result.ok || result.result?.ok === false)
        say(`${t("plaza.actionFailed")} · ${problemText(result.problem ?? result.result?.problem)}`);
      else say(t(inUse ? "plaza.toast.customUpdated" : "plaza.toast.customChecked"));
      await refresh();
      return;
    }
    const result = await attempt(() => window.ohaa.saveKey(form.key.trim(), current.id, changes));
    if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
    else {
      setForm((previous) => ({ ...previous, key: "" }));
      const count =
        (current.coverage.native ?? 0) + (current.coverage.transcribe ?? 0) + (current.coverage.polish ?? 0);
      say(count > 0 ? t("plaza.toast.keySaved", { count }) : t("plaza.toast.keySavedOnly"));
    }
    await refresh();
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
                <p className="text-xs text-muted-foreground">
                  {current.key === "env"
                    ? t("plaza.keys.env")
                    : current.key
                      ? t("plaza.keys.stored")
                      : t("plaza.keys.none")}
                </p>
                {current.id === "custom" ? (
                  <>
                    <Input
                      aria-label={t("plaza.custom.url")}
                      placeholder={t("plaza.custom.urlPlaceholder")}
                      value={form.url}
                      onChange={(event) => setForm({ ...form, url: event.target.value })}
                    />
                    <Input
                      aria-label={t("plaza.custom.model")}
                      placeholder={t("plaza.custom.modelPlaceholder")}
                      value={form.model}
                      onChange={(event) => setForm({ ...form, model: event.target.value })}
                    />
                    <Input
                      aria-label={t("plaza.custom.params")}
                      placeholder={t("plaza.custom.paramsPlaceholder")}
                      value={form.params}
                      onChange={(event) => setForm({ ...form, params: event.target.value })}
                    />
                  </>
                ) : null}
                <Input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t("plaza.keys.label", { platform: platformName(current) })}
                  placeholder={
                    current.id === "custom" && current.key
                      ? t("plaza.custom.keyKept")
                      : t("plaza.keys.placeholder", { platform: platformName(current) })
                  }
                  value={form.key}
                  onChange={(event) => setForm({ ...form, key: event.target.value })}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={!form.key.trim() && !(current.id === "custom" && current.key)}>
                    {saving && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
                    {t("plaza.keys.save")}
                  </Button>
                  {current.key ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={async () => {
                        const result = await attempt(() => {
                          if (current.id === "custom") {
                            const model = form.model.trim();
                            return window.ohaa.checkModel("local", {
                              polish: model ? `custom/${model}` : setup.plaza.chosen.polish,
                              customUrl: form.url.trim(),
                              customParams: form.params.trim(),
                            });
                          }
                          if (current.coverage.polish > 0)
                            return window.ohaa.checkModel("local", { polish: current.id });
                          if (current.coverage.native > 0)
                            return window.ohaa.checkModel("native", { model: current.id });
                          return window.ohaa.checkModel("local", { transcriber: current.id });
                        });
                        say(
                          result.ok ? t("plaza.check.ok") : `${t("plaza.check.fail")} · ${problemText(result.problem)}`,
                        );
                      }}
                    >
                      {t("plaza.check.run")}
                    </Button>
                  ) : null}
                  {current.key && current.key !== "env" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={async () => {
                        const result = await attempt(() => window.ohaa.forgetKey(current.id));
                        if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                        else say(t("plaza.toast.keyRemoved", { platform: platformName(current) }));
                        await refresh();
                      }}
                    >
                      {t("plaza.keys.remove")}
                    </Button>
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
        <p className="mt-4 text-xs text-muted-foreground">{t("plaza.keys.local", { home: setup.home })}</p>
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

function PresetsDialog({ open, setup, say, refresh, onOpenChange, onKey }) {
  const [busy, submit] = useSubmission();
  const presets = setup.plaza.presets ?? [];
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
      <DialogContent>
        <DialogTitle>{t("presets.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("presets.desc")}</DialogDescription>
        <ul className="-mx-2 mt-2 max-h-[60vh] space-y-1 overflow-y-auto px-2">
          {presets.map((preset) => {
            // 费用和准确度放一行并排比：钱是按月估的（币种跟着语言走），算不出来或 0 各有一句话
            const amount =
              preset.monthly == null ? null : t.locale.startsWith("zh") ? preset.monthly.cny : preset.monthly.usd;
            const costTip = t("presets.costTip", {
              daily: setup.plaza.typical.daily,
              seconds: setup.plaza.typical.seconds,
            });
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
            facts.push({
              text:
                typeof preset.accuracy === "number"
                  ? t("presets.accuracy", { percent: Math.round(preset.accuracy) })
                  : t("presets.accuracyNone"),
              tip: null,
            });
            const download = preset.needs.find((need) => need.kind === "download");
            const key = preset.needs.find((need) => need.kind === "key");
            return (
              <li
                key={preset.id}
                className="-mx-2 flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2.5 hover:bg-[var(--fill-hover)]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {t(`presets.items.${preset.id}.name`)} · {modeName(preset.mode)}
                  </p>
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
                <div className="flex shrink-0 items-center">
                  {key ? (
                    <Button size="sm" variant="secondary" className={PRESET_BUTTON} onClick={() => onKey(key.platform)}>
                      {t("plaza.actions.configureKey")}
                    </Button>
                  ) : download ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className={PRESET_BUTTON}
                      onClick={async () => {
                        const result = await attempt(() => window.ohaa.downloadModel(download.model));
                        if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                        await refresh();
                      }}
                    >
                      {t("presets.download", {
                        size: `${Math.round((localItems(setup.plaza).find((item) => item.choice === download.model)?.bytes ?? 0) / 1e6)} MB`,
                      })}
                    </Button>
                  ) : preset.active && !preset.problem ? (
                    <Button size="sm" variant="secondary" className={PRESET_BUTTON} disabled>
                      {t("plaza.inUse")}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      className={PRESET_BUTTON}
                      disabled={busy || Boolean(preset.problem)}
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

function CustomLookupDialog({ open, setup, say, refresh, onOpenChange }) {
  const lookup = setup.lookup;
  const [busy, submit] = useSubmission();
  const [form, setForm] = useState(() => ({
    url: lookup.customUrl ?? "",
    model: lookup.model.startsWith("custom/") ? lookup.model.slice("custom/".length) : "",
    params: lookup.customParams ?? "",
    apiKey: "",
  }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{t("plaza.custom.name")}</DialogTitle>
        <DialogDescription>{t("plaza.custom.desc")}</DialogDescription>
        <form
          className="mt-4 space-y-3"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            await submit(async () => {
              const result = await attempt(() => window.ohaa.saveLookupCustom(form));
              if (!result.ok || result.result?.ok === false)
                say(`${t("plaza.actionFailed")} · ${problemText(result.problem ?? result.result?.problem)}`);
              else {
                say(t("plaza.lookup.customEnabled"));
                onOpenChange(false);
              }
              await refresh();
            });
          }}
        >
          <Input
            aria-label={t("plaza.custom.url")}
            placeholder={t("plaza.custom.urlPlaceholder")}
            value={form.url}
            onChange={(event) => setForm({ ...form, url: event.target.value })}
          />
          <Input
            aria-label={t("plaza.custom.model")}
            placeholder={t("plaza.custom.modelPlaceholder")}
            value={form.model}
            onChange={(event) => setForm({ ...form, model: event.target.value })}
          />
          <Input
            aria-label={t("plaza.custom.params")}
            placeholder={t("plaza.custom.paramsPlaceholder")}
            value={form.params}
            onChange={(event) => setForm({ ...form, params: event.target.value })}
          />
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("plaza.lookup.customKey")}
            placeholder={lookup.customKey ? t("plaza.custom.keyKept") : t("plaza.lookup.customKey")}
            value={form.apiKey}
            onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
          />
          <div className="flex justify-end gap-2">
            {lookup.customKey ? (
              <Button
                type="button"
                variant="ghost"
                onClick={async () => {
                  const result = await attempt(() => window.ohaa.forgetLookupCustomKey());
                  if (!result.ok) say(`${t("plaza.actionFailed")} · ${problemText(result.problem)}`);
                  else say(t("plaza.lookup.keyRemoved"));
                  await refresh();
                }}
              >
                {t("plaza.lookup.removeKey")}
              </Button>
            ) : null}
            <Button disabled={busy} type="submit">
              {t("plaza.keys.save")}
            </Button>
          </div>
        </form>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}
