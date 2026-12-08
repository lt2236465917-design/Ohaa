import { Copy, Download, Play, RotateCw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Conversation, ConversationContent, ConversationEmptyState } from "@/components/ai/conversation";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai/reasoning";
import { Source as SourceRow, Sources, SourcesContent, SourcesTrigger } from "@/components/ai/sources";
import { Source, SourceContent, SourceTrigger } from "@/components/prompt-kit/source";
import { Button } from "@/components/ui/button";
import { ChoiceSelect, Input } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import { attempt, problemText } from "@/lib/talk";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/shell";
import { ACTIONS, SPOKEN_ACTIONS } from "../../../../hotkeys/actions.mjs";
import { formatSeconds, formatTokens, formatUsd } from "../../../../usage/format.mjs";
import { modeName, roleName } from "../../../hub/engine/plaza-view.mjs";
import { needText } from "../../../hub/route-view.mjs";
import { platformName } from "../../../shared/dom.mjs";
import { describeError } from "../../../shared/setup-text.mjs";

const FEATURES = ACTIONS.filter((action) => action.when === "always").map(({ id }) => id);

function formatDuration(seconds) {
  const whole = Math.round(seconds);
  return whole < 60
    ? t("units.seconds", { value: whole })
    : t("units.minutesSeconds", { minutes: Math.floor(whole / 60), seconds: whole % 60 });
}

function detailsOf(row) {
  const lines = SPOKEN_ACTIONS.includes(row.kind)
    ? [t("history.recording", { duration: formatDuration(row.duration) })]
    : [];
  if (row.usage) {
    const cost = row.usage.costUsd === null ? t("history.unpriced") : formatUsd(row.usage.costUsd);
    lines.push(t("history.model", { latency: formatSeconds(row.usage.latencyMs, t), cost }));
    lines.push(t("history.models", { models: row.usage.models.join(" · ") }));
    const tokens = { input: formatTokens(row.usage.inputTokens), output: formatTokens(row.usage.outputTokens) };
    lines.push(
      row.usage.calls > 1
        ? t("history.tokensCalls", { ...tokens, calls: row.usage.calls })
        : t("history.tokens", tokens),
    );
  }
  return lines.join("\n");
}

function dayTitle(day, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const days = Math.round((today - start) / 86_400_000);
  if (days === 0) return t("history.today");
  if (days === 1) return t("history.yesterday");
  return new Intl.DateTimeFormat(t.locale, {
    year: day.getFullYear() === now.getFullYear() ? undefined : "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(day);
}

export function History({ active, tick, setup, say }) {
  const [rows, setRows] = useState([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(null);
  const [rerun, setRerun] = useState(null);
  const audio = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    let gone = false;
    const generation = tick;
    (async () => {
      const result = await attempt(() =>
        window.ohaa.listHistory({
          query,
          kinds: filter === "all" ? null : [filter],
        }),
      );
      if (gone || generation !== tick) return;
      if (!result.ok) {
        setError(t("history.loadError", { reason: problemText(result.problem) }));
        return;
      }
      setError("");
      setRows(result.result ?? []);
    })();
    return () => {
      gone = true;
    };
  }, [active, tick, query, filter]);

  useEffect(() => {
    const player = new Audio();
    audio.current = player;
    player.addEventListener("ended", () => setPlaying(null));
    return () => {
      player.pause();
      if (player.src) URL.revokeObjectURL(player.src);
    };
  }, []);

  async function togglePlay(row) {
    const player = audio.current;
    if (!player) return;
    if (playing === row.id) {
      player.pause();
      setPlaying(null);
      return;
    }
    player.pause();
    if (player.src) URL.revokeObjectURL(player.src);
    const result = await attempt(() => window.ohaa.historyAudio(row.id));
    if (!result.ok) {
      say(t("history.playFailed", { reason: problemText(result.problem) }));
      return;
    }
    const url = URL.createObjectURL(new Blob([result.result], { type: "audio/webm" }));
    player.src = url;
    setPlaying(row.id);
    try {
      await player.play();
    } catch (error) {
      setPlaying(null);
      say(t("history.playFailed", { reason: describeError(error) }));
    }
  }

  async function copy(text) {
    const result = await attempt(() => window.ohaa.copyText(text));
    say(result.ok ? t("history.copied") : t("history.copyFailed"));
  }

  async function exportRows() {
    const result = await attempt(() =>
      window.ohaa.exportHistory({
        query,
        kinds: filter === "all" ? null : [filter],
      }),
    );
    if (!result.ok) say(t("history.exportFailed", { reason: problemText(result.problem) }));
    else if (result.result) say(t("history.exportDone", { count: result.result.count }));
  }

  async function openRerun(id) {
    const result = await attempt(() => window.ohaa.rerunOptions(id));
    if (!result.ok) {
      say(t("rerun.optionsFailed", { reason: problemText(result.problem) }));
      return;
    }
    const options = result.result;
    const usable = (mode) => options.modes[mode].problem === null;
    setRerun({
      id,
      options,
      mode: usable(options.mode) ? options.mode : Object.keys(options.modes).find(usable),
      picked: Object.fromEntries(
        Object.values(options.modes).flatMap(({ settings }) => settings.map(({ name, current }) => [name, current])),
      ),
    });
  }

  async function runRerun(event) {
    event.preventDefault();
    if (!rerun) return;
    const { id, mode, picked, options } = rerun;
    const settings = Object.fromEntries(options.modes[mode].settings.map(({ name }) => [name, picked[name]]));
    setRerun(null);
    const toastId = say(t("rerun.running"), { tone: "loading" });
    const result = await attempt(() => window.ohaa.rerunHistory({ id, mode, settings }));
    const ok = result.ok && result.result?.ok !== false;
    say(ok ? t("rerun.done") : t("rerun.failed", { reason: problemText(result.problem ?? result.result?.problem) }), {
      id: toastId,
      tone: ok ? "success" : "error",
    });
  }

  const groups = [];
  const now = new Date();
  for (const row of rows) {
    const day = new Date(row.createdAt);
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const last = groups.at(-1);
    if (last && last.start.getTime() === start.getTime()) last.rows.push(row);
    else groups.push({ start, rows: [row] });
  }
  const clock = new Intl.DateTimeFormat(t.locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  return (
    <section aria-labelledby="history-title">
      <PageHeader
        id="history-title"
        title={t("history.title")}
        tools={
          <fieldset className="segmented m-0 border-0" aria-label={t("history.filter")}>
            {["all", ...FEATURES].map((id) => (
              <button
                key={id}
                type="button"
                className="segment"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {id === "all" ? t("history.all") : t(`actions.${id}.name`)}
              </button>
            ))}
          </fieldset>
        }
      />
      <div className="mb-6 flex gap-2">
        <Input
          type="search"
          value={query}
          placeholder={t("history.search")}
          aria-label={t("history.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button variant="secondary" onClick={exportRows}>
          <Download className="size-4" aria-hidden="true" />
          {t("history.export")}
        </Button>
      </div>
      {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}
      {rows.length === 0 && !error ? (
        <ConversationEmptyState title={query.trim() ? t("history.noResults") : t("history.empty")} />
      ) : (
        <Conversation>
          {groups.map((group) => (
            <section key={group.start.toISOString()}>
              <h2 className="mb-3 text-xs font-medium text-muted-foreground">{dayTitle(group.start, now)}</h2>
              <ConversationContent className="space-y-3">
                {group.rows.map((row) => {
                  const failed = row.status === "failed";
                  const silent = !failed && row.refinedText === "";
                  const text = failed
                    ? `${t("history.failed")}${row.error}`
                    : silent
                      ? t("history.silent")
                      : row.refinedText;
                  const detail = detailsOf(row);
                  return (
                    <article key={row.id} className="card space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <time dateTime={row.createdAt}>{clock.format(new Date(row.createdAt))}</time>
                          <span className="tag">{t(`actions.${row.kind}.name`)}</span>
                          {row.rerunOf ? <span>· {t("history.rerun")}</span> : null}
                        </div>
                        <div className="flex items-center gap-1">
                          {row.audioFile ? (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={playing === row.id ? t("history.stop") : t("history.play")}
                              title={playing === row.id ? t("history.stop") : t("history.play")}
                              onClick={() => togglePlay(row)}
                            >
                              {playing === row.id ? (
                                <Square className="size-3.5" aria-hidden="true" />
                              ) : (
                                <Play className="size-3.5" aria-hidden="true" />
                              )}
                            </Button>
                          ) : null}
                          {failed || silent ? null : (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("history.copy")}
                              title={t("history.copy")}
                              onClick={() => copy(row.refinedText)}
                            >
                              <Copy className="size-3.5" aria-hidden="true" />
                            </Button>
                          )}
                          {row.audioFile ? (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("history.rerun")}
                              title={t("history.rerun")}
                              onClick={() => openRerun(row.id)}
                            >
                              <RotateCw className="size-3.5" aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {failed || silent ? (
                        <p
                          className={cn(
                            "text-sm leading-relaxed",
                            failed ? "text-destructive" : "text-muted-foreground",
                          )}
                        >
                          {text}
                        </p>
                      ) : (
                        <button
                          type="button"
                          title={t("history.clickToCopy")}
                          onClick={() => copy(row.refinedText)}
                          className="block w-full cursor-pointer text-left text-sm leading-relaxed text-foreground transition-opacity hover:opacity-80"
                        >
                          {text}
                        </button>
                      )}
                      {row.sourceText ? (
                        <Source title={t(`actions.${row.kind}.name`)} description={row.sourceText}>
                          <SourceTrigger
                            label={row.outputLanguage ? t(`languages.${row.outputLanguage}`) : t("history.rerun")}
                          />
                          <SourceContent />
                        </Source>
                      ) : null}
                      {row.usage?.models?.length ? (
                        <Sources>
                          <SourcesTrigger count={row.usage.models.length}>
                            {t("history.models", { models: row.usage.models.length })}
                          </SourcesTrigger>
                          <SourcesContent>
                            {row.usage.models.map((model) => (
                              <SourceRow key={model}>{model}</SourceRow>
                            ))}
                          </SourcesContent>
                        </Sources>
                      ) : null}
                      {detail ? (
                        <Reasoning>
                          <ReasoningTrigger>{t("history.details")}</ReasoningTrigger>
                          <ReasoningContent>{detail}</ReasoningContent>
                        </Reasoning>
                      ) : null}
                    </article>
                  );
                })}
              </ConversationContent>
            </section>
          ))}
        </Conversation>
      )}
      <RerunDialog rerun={rerun} setup={setup} onClose={() => setRerun(null)} onChange={setRerun} onSubmit={runRerun} />
    </section>
  );
}

function RerunDialog({ rerun, setup, onClose, onChange, onSubmit }) {
  if (!rerun) return null;
  const platformOf = (id) => setup?.plaza?.platforms?.find((item) => item.id === id) ?? { id, name: id };
  const settings = rerun.options.modes[rerun.mode].settings;
  const pickedChoices = settings
    .map(({ name, choices }) => choices.find((choice) => choice.value === rerun.picked[name]))
    .filter(Boolean);
  const missing = pickedChoices
    .flatMap((choice) => choice.needs)
    .map((need) => needText(need, { hops: pickedChoices.map(({ hop }) => hop), platformOf }));
  const labelOf = ({ hop }) => {
    if (hop.platform === "local") return hop.name;
    const where = hop.platform === "custom" ? t("plaza.custom.name") : platformName(platformOf(hop.platform));
    return `${where} · ${hop.name}`;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-labelledby="rerun-title">
        <DialogTitle id="rerun-title">{t("history.rerun")}</DialogTitle>
        <DialogDescription className="sr-only">{t("history.rerun")}</DialogDescription>
        <form className="mt-4 space-y-4" onSubmit={onSubmit}>
          <div className="flex gap-1" role="radiogroup" aria-label={t("plaza.columns.modes")}>
            {Object.entries(rerun.options.modes).map(([mode, info]) => (
              <Button
                key={mode}
                size="sm"
                variant={rerun.mode === mode ? "default" : "secondary"}
                role="radio"
                aria-checked={rerun.mode === mode}
                disabled={info.problem !== null}
                title={info.problem ? t.text(info.problem) : undefined}
                onClick={() => onChange({ ...rerun, mode })}
              >
                {modeName(mode)}
              </Button>
            ))}
          </div>
          {settings.map((setting) => (
            <div key={setting.name} className="flex items-center justify-between gap-4">
              <span className="text-sm font-medium">{roleName(setting.role)}</span>
              <ChoiceSelect
                label={roleName(setting.role)}
                value={rerun.picked[setting.name]}
                options={setting.choices.map((choice) => [choice.value, labelOf(choice)])}
                onValueChange={(value) => onChange({ ...rerun, picked: { ...rerun.picked, [setting.name]: value } })}
              />
            </div>
          ))}
          {missing.length > 0 ? <p className="text-sm text-destructive">{missing.join(" · ")}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={missing.length > 0}>
              {t("history.rerun")}
            </Button>
          </div>
        </form>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}
