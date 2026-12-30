import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  CircleCheck,
  Cloud,
  Download,
  Laptop,
  Mic,
  WandSparkles,
  Workflow,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { listPrice } from "@/lib/cost";
import { localItems } from "@/lib/engine-models";
import { t } from "@/lib/i18n";
import { routeSummary } from "@/lib/route-summary";
import { fileSize } from "@/lib/setup-action";
import { attempt, problemText } from "@/lib/talk";

import { isMLXText } from "../../../../models/mlx.mjs";
import { platformName } from "../../../shared/dom.mjs";

const icons = { cloud: Cloud, hybrid: Workflow, offline: Laptop };
const size = (bytes) => (bytes < 1e9 ? fileSize(bytes) : `${(bytes / 1e9).toFixed(2)} GB`);
const remaining = (item) =>
  !item || item.installed || item.external ? 0 : Math.max(0, item.bytes - (item.partial || 0));
const deviceItem = (plaza, id) => plaza.device?.models.find((item) => item.id === id);

// Hybrid tiers share DeepSeek, so the editor alone cannot identify the tier.
function matchesSettings(item, chosen) {
  return item.settings.transcriber === chosen.transcriber && item.settings.polish === chosen.polish;
}

function preferredTier(card, plaza) {
  if (!card.editors || card.active) return card;
  const saved = card.editors.find((item) => matchesSettings(item, plaza.chosen));
  if (saved) return saved;
  try {
    const last = localStorage.getItem(`voice.${card.id}Tier`);
    const oldEditor = card.id === "offline" && localStorage.getItem("voice.offlineEditor");
    return card.editors.find((item) => (last ? item.tier === last : oldEditor && item.device === oldEditor)) ?? card;
  } catch {
    return card;
  }
}

function selectedRoute(plans, plan) {
  const card = plans.find((item) => item.id === plan.id);
  const match = card?.editors ? card.editors.find((item) => item.tier === plan.tier) : card;
  return match && matchesSettings(match, plan.settings) && match.settings.model === plan.settings.model ? match : null;
}

function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

function Progress({ plaza, cancel }) {
  const job = plaza.device?.preparing;
  if (!job) return null;
  const model = deviceItem(plaza, job.id);
  const first = localItems(plaza).find((file) => file.choice === job.asr);
  const current = first?.download ? first : model;
  if (!current) return null;
  const transfer = current.download;
  const percent = transfer?.total ? Math.min(100, Math.floor((100 * transfer.received) / transfer.total)) : 0;
  const status = job.testing
    ? t("plans.testing")
    : transfer && percent < 100
      ? t("plans.received", { received: size(transfer.received), total: size(transfer.total) })
      : t("plaza.files.verifying");
  return (
    <div className="deploy-progress flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground" role="status">
          {current.name} · {status}
        </p>
        <progress
          className="mt-2 block h-1.5 w-full"
          aria-label={current.name}
          value={transfer ? percent : undefined}
          max={100}
        />
      </div>
      <Button variant="secondary" size="sm" onClick={cancel}>
        {t("common.cancel")}
      </Button>
    </div>
  );
}

function Backup({ model, text, onInstall, disabled, speech = false }) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <div className="min-w-0 flex-[1_1_13rem] text-xs leading-relaxed text-muted-foreground">
        <p>{text}</p>
        {model.download && (
          <progress
            className="mt-2 block h-1.5 w-full"
            aria-label={model.name}
            value={model.download.received}
            max={model.download.total}
          />
        )}
        {model.problem && !model.installed && !model.download && (
          <p className="text-destructive">{problemText(model.problem)}</p>
        )}
      </div>
      {model.installed ? (
        <span className="inline-flex items-center gap-1 text-xs text-[var(--ok)]">
          <CircleCheck className="size-3.5" aria-hidden="true" />
          {t("plans.backupReady")}
        </span>
      ) : (
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onInstall}>
          {!model.download && <Download className="size-3.5" aria-hidden="true" />}
          {model.download
            ? t("common.cancel")
            : t(speech ? "plans.installBackupASR" : "plans.installBackup", { size: size(remaining(model)) })}
        </Button>
      )}
    </div>
  );
}

function Route({ hops, offline }) {
  return (
    <ol className="plan-route">
      {hops.map((hop, i) => {
        const Icon =
          hop.role === "polish" ? WandSparkles : hop.platform === "local" || hop.onDevice ? AudioLines : Cloud;
        const label = hop.role === "native" ? "direct" : hop.role === "polish" ? "polish" : "transcribe";
        const local = offline || hop.platform === "local" || hop.onDevice;
        return (
          <li key={hop.role}>
            {i > 0 && <ArrowRight aria-hidden="true" className="plan-arrow size-4 shrink-0 text-muted-foreground" />}
            <span className="plan-glyph">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">
                {t(`plans.${local ? "onDevice" : "onCloud"}.${label}`)}
              </div>
              <div className="mt-1 text-sm font-semibold wrap-anywhere">{hop.name}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function VoicePlans({ setup, cue, busy, guard, refresh, say, onKey, onPractice, changeFile, price }) {
  const { plaza } = setup;
  const active = plaza.plans.find((p) => p.active);
  const [preview, setPreview] = useState(null);
  const [tiers, setTiers] = useState({});
  const [error, setError] = useState("");
  const mounted = useMounted();
  useEffect(() => {
    setPreview(cue?.plan ?? null);
    setTiers({});
    setError("");
  }, [cue]);
  const current = plaza.ways[plaza.mode];
  // Legacy configurations keep running until the user explicitly enables a plan.
  const card =
    plaza.plans.find((item) => item.id === preview) ?? active ?? plaza.plans.find((item) => item.id === "hybrid");
  const plan = card.editors?.find((option) => option.tier === tiers[card.id]) ?? preferredTier(card, plaza);
  const device = deviceItem(plaza, plan.device);
  const fallback = deviceItem(plaza, plan.fallback);
  const backupASR = plan.backupASR && localItems(plaza).find((file) => file.choice === plan.backupASR);
  const asr = localItems(plaza).find(
    (file) =>
      file.choice === plan.settings.transcriber ||
      plan.needs.some((need) => need.kind === "download" && file.choice === need.model),
  );
  const provider = plaza.platforms.find((platform) => platform.id === setup.key?.vendor?.id);
  const key =
    plan.needs.find((need) => need.kind === "key")?.platform ??
    (plan.active && ["rejected", "unreadable"].includes(setup.key?.state) && provider?.keyEnv && provider.id);
  const job = plaza.device?.preparing;
  const bytes = remaining(device) + remaining(asr);
  const mlxUnavailable = plan.mlx && plaza.device?.mlxAvailable === false;
  const managed = device && !device.external && (plan.mlx ? !mlxUnavailable : plaza.device.available);
  const deploy = managed && (!device.installed || (asr && !asr.installed));
  const unsupported = mlxUnavailable || (plan.mlx && !asr) || (plan.device && !managed && !device?.external);
  const todo = plan.problem || unsupported || plan.needs.length || deploy || key;
  const ready = plan.active && !todo && setup.summary?.ready;
  const route = routeSummary(plan.hops, plaza.platforms, setup.windowContext);
  const locked = !setup.switchable || busy || Boolean(job);
  function choose(id, tier) {
    setError("");
    setPreview(id);
    if (tier) setTiers((last) => ({ ...last, [id]: tier }));
  }
  const cancel = () => window.ohaa.cancelMiniCPM();
  function installBackup() {
    setError("");
    return guard(async () => {
      const result = await attempt(() => window.ohaa.prepareMiniCPM(fallback.id, false));
      await refresh();
      if (!result.ok && mounted.current) setError(problemText(result.problem));
    });
  }
  async function enable() {
    if (key) return onKey(key, plan);
    if (plan.problem || unsupported) return;
    if (!managed && asr && !asr.installed) return changeFile(asr);
    if (ready || (plan.active && !deploy && (!device || setup.key?.state !== "rejected"))) return onPractice();
    setError("");
    await guard(async () => {
      if (device) {
        const prepared = await attempt(() =>
          managed ? window.ohaa.prepareMiniCPM(device.id, true) : window.ohaa.checkModel(plan.mode, plan.settings),
        );
        if (!prepared.ok || !mounted.current) {
          if (mounted.current) setError(problemText(prepared.problem));
          await refresh();
          return;
        }
      }
      const before = await refresh();
      if (
        !mounted.current ||
        !before?.switchable ||
        before.plaza.mode !== plaza.mode ||
        JSON.stringify(before.plaza.chosen) !== JSON.stringify(plaza.chosen)
      )
        return;
      const match = selectedRoute(before.plaza.plans, plan);
      if (!match || match.needs.length || match.problem) return;
      const result = await attempt(() => window.ohaa.setMode(plan.mode, plan.settings));
      const next = await refresh();
      if (!result.ok) return setError(problemText(result.problem));
      if (result.result?.note) say(t.text(result.result.note));
      if (next && selectedRoute(next.plaza.plans, plan)?.active) {
        if (plan.tier) {
          try {
            localStorage.setItem(`voice.${plan.id}Tier`, plan.tier);
          } catch {
            // The applied plan still lives in the app settings.
          }
        }
        setTiers({});
        choose(null);
      }
    });
  }
  const action = key
    ? t("plaza.actions.configureKey")
    : deploy
      ? t("plans.deploy")
      : asr && !asr.installed
        ? t(asr.download ? "plaza.actions.cancel" : "plans.download")
        : !plan.active
          ? t("plans.use")
          : device && setup.key?.state === "rejected"
            ? t("plans.check")
            : t("plans.practice");
  return (
    <div className="flex flex-col gap-4">
      <fieldset
        className="mode-list plan-list m-0 grid grid-cols-3 gap-3 border-0 p-0"
        aria-label={t("plaza.columns.modes")}
      >
        {Object.entries(icons).map(([id, Icon]) => (
          <button
            key={id}
            type="button"
            className="mode-card"
            aria-pressed={plan.id === id}
            disabled={locked}
            onClick={() => choose(id)}
          >
            <span className="mb-1 flex w-full items-center gap-2 text-sm font-semibold">
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {t(`plans.${id}.title`)}
              {id === "hybrid" && <span className="plan-badge">{t("plans.recommended")}</span>}
              {active?.id === id && (
                <span className="plan-check ml-auto" title={t("plaza.inUse")}>
                  <Check className="size-3.5" aria-hidden="true" />
                  <span className="sr-only">{t("plaza.inUse")}</span>
                </span>
              )}
            </span>
            <span className="text-xs leading-relaxed">{t(`plans.${id}.description`)}</span>
            <span className="text-xs leading-relaxed text-muted-foreground">{t(`plans.${id}.cost`)}</span>
          </button>
        ))}
      </fieldset>
      <div className="card plan-summary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[var(--text-heading)] font-semibold">
            {t(plan.active ? "plans.current" : "plans.preview")}
          </h2>
          {card.editors && (
            <fieldset className="segmented m-0 border-0" aria-label={t(plan.mlx ? "plans.tier" : "plans.editor")}>
              {["light", "standard"].map((tier) => {
                const option = card.editors.find((item) => item.tier === tier);
                return (
                  <button
                    key={tier}
                    type="button"
                    className="segment"
                    aria-pressed={option.tier === plan.tier}
                    disabled={locked}
                    onClick={() => choose(card.id, option.tier)}
                  >
                    {t(plan.mlx ? `plans.tiers.${tier}` : `plans.${tier}`)}
                  </button>
                );
              })}
            </fieldset>
          )}
        </div>
        <Route hops={plan.hops} offline={plan.id === "offline"} />
        <p className="text-sm leading-relaxed">{route}</p>
        {plan.compatibility && <p className="mt-1 text-xs text-muted-foreground">{t("plans.compatibility")}</p>}
        {plan.mlx && plan.id === "hybrid" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t(plan.tier === "light" ? "plans.hybridLight" : "plans.hybridPro")}
          </p>
        )}
        {plan.device && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t(plan.tier === "light" ? "plans.lightDetail" : "plans.offlineDetail")}
          </p>
        )}
        {plan.mlx && unsupported ? (
          <p className="mt-2 text-xs text-destructive">
            {t(mlxUnavailable ? "plans.mlxUnavailable" : "plans.mlxMissing")}
          </p>
        ) : (
          plan.device &&
          !managed && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t(device?.external ? "plans.external" : "minicpm.unsupported")}
            </p>
          )
        )}
        {backupASR && !unsupported && (
          <Backup
            model={backupASR}
            speech
            text={t("plans.backupASR")}
            disabled={locked || Boolean(asr?.download)}
            onInstall={() => changeFile(backupASR)}
          />
        )}
        {fallback && !fallback.external && !unsupported && (!job || fallback.installed) && (
          <Backup
            model={fallback}
            text={t(plan.id === "hybrid" ? "plans.hybridBackup" : "plans.offlineBackup")}
            disabled={locked || Boolean(asr?.download || backupASR?.download)}
            onInstall={installBackup}
          />
        )}
        <div className="plan-footer">
          <div className="min-w-0 text-xs text-muted-foreground" role="status">
            {ready && setup.key?.localFallback ? (
              <span>{t("setup.hybridFallback", { reason: problemText(setup.key.problem) })}</span>
            ) : ready ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ok)]">
                <CircleCheck className="size-4" aria-hidden="true" />
                {t("plans.ready")}
              </span>
            ) : (
              <span>
                {plan.problem
                  ? problemText(plan.problem)
                  : key
                    ? t("plans.needsKey", { provider: platformTitle(plaza, key) })
                    : bytes && (managed || !device)
                      ? t("plans.space", { size: size(bytes) })
                      : asr?.problem && !asr.installed
                        ? problemText(asr.problem)
                        : plan.active && setup.summary?.blocker
                          ? problemText(setup.summary.blocker)
                          : t("plans.available")}
              </span>
            )}
            {!plan.active && (
              <p className="mt-1.5 wrap-anywhere">
                {t("plans.inUse", { models: current.hops.map((hop) => hop.name).join(" → ") })}
              </p>
            )}
          </div>
          {!job && (
            <Button id="engine-primary" disabled={locked || !!plan.problem || !!unsupported} onClick={enable}>
              {ready ? (
                <Mic className="size-4" aria-hidden="true" />
              ) : bytes > 0 && !key ? (
                <Download aria-hidden="true" className="size-4" />
              ) : null}
              {action}
            </Button>
          )}
        </div>
        {asr?.download && !job && (
          <progress
            className="mt-3 w-full"
            aria-label={asr.name}
            value={asr.download.received}
            max={asr.download.total}
          />
        )}
        <Progress plaza={plaza} cancel={cancel} />
        {error && (
          <p role="alert" className="mt-2 wrap-anywhere text-xs text-destructive">
            {error}
          </p>
        )}
        {!setup.switchable && <p className="mt-2 text-xs text-muted-foreground">{t("home.mode.locked")}</p>}
      </div>
      {plan.monthly?.usd > 0 ? (
        <details className="model-price">
          <summary>
            {t("plans.cost")} <ChevronDown aria-hidden="true" className="menu-arrow size-3.5" />
          </summary>
          <p>
            {price(plan)} · {t("presets.costTip", plaza.typical)}
          </p>
        </details>
      ) : plan.unitPrice ? (
        <details className="model-price">
          <summary>
            {t("plaza.detail.price")} <ChevronDown aria-hidden="true" className="menu-arrow size-3.5" />
          </summary>
          <p>
            {t("plaza.detail.listPriceTokens", { platform: platformTitle(plaza, plan.hops[0].platform) })} ·{" "}
            {t("plaza.cols.input")} {listPrice(plan.unitPrice.input, plan.unitPrice.currency)} ·{" "}
            {t("plaza.cols.output")} {listPrice(plan.unitPrice.output, plan.unitPrice.currency)}
          </p>
        </details>
      ) : null}
    </div>
  );
}

function platformTitle(plaza, id) {
  const item = plaza.platforms.find((p) => p.id === id);
  return item ? platformName(item) : id;
}

// Selection translation can also request a local text model independently.
export function missingPackage(plaza, choice) {
  if (!choice.startsWith("minicpm/")) return null;
  const id = choice.split("/")[1];
  if (!(isMLXText(id) ? plaza.device?.mlxAvailable : plaza.device?.available)) return null;
  const file = deviceItem(plaza, id);
  return file && !file.installed && !file.external ? file : null;
}

export function DeployDialog({ pending, close, setup, guard, busy, refresh, say }) {
  const { plaza } = setup;
  const file = deviceItem(plaza, pending.file.id);
  const cancel = () => window.ohaa.cancelMiniCPM();
  const mounted = useMounted();
  async function install() {
    await guard(async () => {
      const out = await attempt(() => window.ohaa.prepareMiniCPM(file.id, false));
      const next = await refresh();
      if (!mounted.current) return;
      if (!out.ok) {
        if (out.problem) say(problemText(out.problem), { tone: "error" });
        return;
      }
      close();
      if (
        next?.plaza.mode === plaza.mode &&
        next.lookup?.model === setup.lookup?.model &&
        JSON.stringify(next.plaza.chosen) === JSON.stringify(plaza.chosen)
      )
        await pending.apply();
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-w-[26rem] p-5">
        <DialogTitle className="pr-8">{file.name}</DialogTitle>
        <DialogDescription>
          {t("plans.space", { size: size(remaining(file)) })} · {t("minicpm.noKey")}
        </DialogDescription>
        {plaza.device.preparing ? (
          <Progress plaza={plaza} cancel={cancel} />
        ) : (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button disabled={busy} variant="secondary" onClick={close}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy} onClick={install}>
              {t("plans.deploy")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
