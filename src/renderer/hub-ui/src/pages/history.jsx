import {
  AudioLines,
  BookPlus,
  CircleAlert,
  Copy,
  Download,
  History as HistoryIcon,
  Languages,
  LoaderCircle,
  Mic,
  Play,
  RotateCw,
  ScanText,
  SearchX,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Conversation, ConversationContent, ConversationEmptyState } from "@/components/ai/conversation";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai/reasoning";
import { HistoryDate } from "@/components/history-date";
import { Loading, Retry } from "@/components/load-state";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/form";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/overlay";
import { formatCost } from "@/lib/cost";
import { t } from "@/lib/i18n";
import { routeSummary } from "@/lib/route-summary";
import { attempt, problemText } from "@/lib/talk";
import { useHistoryData } from "@/lib/use-history-data";
import { usePlayback } from "@/lib/use-playback";
import { PageHeader } from "@/shell";
import { ACTIONS, SPOKEN_ACTIONS } from "../../../../hotkeys/actions.mjs";
import { formatSeconds, formatTokens } from "../../../../usage/format.mjs";
import { MAX_TERM_LENGTH, termLength } from "../../../../vocabulary/terms.mjs";
import { modeName, roleName } from "../../../hub/engine/plaza-view.mjs";
import { needText } from "../../../hub/route-view.mjs";
import { platformName } from "../../../shared/dom.mjs";

const FEATURES = ACTIONS.filter((action) => action.when === "always").map(({ id }) => id);

const ACTION_ICONS = { dictate: Mic, translate: Languages, lookup: ScanText };

function playbackTime(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const seconds = Math.round(duration);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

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
    const cost = Number.isFinite(row.usage.costUsd) ? formatCost(row.usage.costUsd) : t("history.unpriced");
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

// 只标出命中文本，保留原有大小写和换行。搜索内容不作为正则或 HTML 执行。
function Highlight({ text, query }) {
  const needle = query.trim();
  if (!needle || !text) return text;
  const source = text.toLowerCase();
  const search = needle.toLowerCase();
  const parts = [];
  let start = 0;
  let index = source.indexOf(search);
  while (index >= 0 && parts.length < 100) {
    parts.push(text.slice(start, index), <mark key={index}>{text.slice(index, index + needle.length)}</mark>);
    start = index + needle.length;
    index = source.indexOf(search, start);
  }
  return (
    <>
      {parts}
      {text.slice(start)}
    </>
  );
}

// 选区只取本条正文。孤立短词已足够明确时预填，仍由用户核对并确认，不自动收词。
function selectedTerm(article, text) {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    const field = selection.anchorNode?.parentElement?.closest("[data-words]");
    if (!field || !article.contains(field) || !field.contains(selection.focusNode)) return "";
    const value = selection.toString().trim();
    return termLength(value) <= MAX_TERM_LENGTH && !/[\r\n]/.test(value) ? value : "";
  }
  const word = text.trim().replace(/[。.!！?？]$/u, "");
  return termLength(word) <= MAX_TERM_LENGTH && /^(?:[A-Za-z][A-Za-z0-9_+.#-]+|\p{Script=Han}{2,6})$/u.test(word)
    ? word
    : "";
}

function ResultText({ text, query, copy }) {
  const [expanded, setExpanded] = useState(false);
  // 保留整段可复制。搜索时展开命中内容，防止关键词落在折叠区域。
  const long = !query.trim() && (text.length > 420 || text.split("\n", 8).length >= 8);
  return (
    <>
      <button
        type="button"
        title={t("history.clickToCopy")}
        data-words=""
        data-collapsed={long && !expanded ? "" : undefined}
        onClick={(event) => {
          if (event.detail === 0 || window.getSelection()?.isCollapsed) copy(text);
        }}
        className="block w-full select-text whitespace-pre-wrap wrap-anywhere text-left text-sm leading-relaxed"
      >
        <Highlight text={text} query={query} />
      </button>
      {long && (
        <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? "history.collapse" : "history.expand")}
        </Button>
      )}
    </>
  );
}

export function History({ initial, setup, say, onNavigate, onEngine }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [outcome, setOutcome] = useState(initial?.outcome ?? "all");
  const [day, setDay] = useState(initial?.day ?? "");
  const [pages, setPages] = useState([null]);
  const [exporting, setExporting] = useState(false);
  const [pending, setPending] = useState(null);
  const [rerun, setRerun] = useState(null);
  const submitting = useRef(false);
  const { playing, togglePlay, stop } = usePlayback(say);
  const top = useRef(null);
  const search = useMemo(
    () => ({ query, kinds: filter === "all" ? null : [filter], day, outcome }),
    [query, filter, day, outcome],
  );
  const request = useMemo(() => ({ ...search, before: pages.at(-1) }), [search, pages]);
  const filtered = query.trim() !== "" || filter !== "all" || outcome !== "all" || day !== "";
  const { rows = [], next, error, loading, retry } = useHistoryData(request);

  const exportButton = useRef(null);
  const exportRequest = initial?.exportRequest;
  const focusedExport = useRef(null);
  useEffect(() => {
    if (!exportRequest || focusedExport.current === exportRequest || loading) return;
    const frame = requestAnimationFrame(() => {
      focusedExport.current = exportRequest;
      const target = exportButton.current?.disabled ? top.current : exportButton.current;
      target?.focus({ preventScroll: true });
      top.current?.closest("main")?.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [exportRequest, loading]);

  function changePage(stack, focus = false) {
    stop();
    setPages(stack);
    top.current?.closest("main")?.scrollTo(0, 0);
    if (focus) top.current?.focus({ preventScroll: true });
  }

  function reset() {
    top.current?.querySelector('input[type="search"]')?.focus({ preventScroll: true });
    setQuery("");
    setDay("");
    setFilter("all");
    setOutcome("all");
    changePage([null]);
  }

  async function copy(text) {
    const result = await attempt(() => window.ohaa.copyText(text));
    const success = result.ok && result.result !== false;
    say(t(success ? "history.copied" : "history.copyFailed"), { tone: success ? "success" : "error" });
  }

  async function exportRows() {
    if (exporting || loading || error) return;
    setExporting(true);
    const result = await attempt(() => window.ohaa.exportHistory(search));
    setExporting(false);
    if (!result.ok) say(t("history.exportFailed", { reason: problemText(result.problem) }));
    else if (result.result) say(t("history.exportDone", { count: result.result.count }));
  }

  async function openRerun(id, label) {
    if (pending) return;
    stop();
    setPending(id);
    const result = await attempt(() => window.ohaa.rerunOptions(id));
    setPending(null);
    if (!result.ok) {
      say(t("rerun.optionsFailed", { reason: problemText(result.problem) }));
      return;
    }
    const options = result.result;
    const usable = (mode) => options.modes[mode]?.problem === null;
    const selected = usable(options.mode) ? options.mode : Object.keys(options.modes).find(usable);
    if (!selected) {
      say(t("history.unavailable"), { action: { label: t("hub.models"), onClick: () => onNavigate("models") } });
      return;
    }
    setRerun({
      id,
      label,
      options,
      mode: selected,
      skipVocabulary: Boolean(options.canSkipVocabulary),
      picked: Object.fromEntries(
        Object.values(options.modes).flatMap(({ settings }) => settings.map(({ name, current }) => [name, current])),
      ),
    });
  }

  async function runRerun(event) {
    event.preventDefault();
    if (!rerun || submitting.current) return;
    submitting.current = true;
    const { id, mode, picked, options } = rerun;
    const { reviewId } = options;
    const settings = Object.fromEntries(options.modes[mode].settings.map(({ name }) => [name, picked[name]]));
    setRerun(null);
    setPending(id);
    const toastId = say(t("rerun.running"), {
      tone: "loading",
      rerun: true,
      action: reviewId
        ? {
            label: t("common.cancel"),
            onClick: (event) => {
              event.preventDefault();
              void attempt(() => window.ohaa.cancelRerun(reviewId));
            },
          }
        : undefined,
    });
    const skipVocabulary = showVocabularyChoice(rerun) && rerun.skipVocabulary;
    const result = await attempt(() => window.ohaa.rerunHistory({ id, mode, settings, reviewId, skipVocabulary }));
    submitting.current = false;
    setPending(null);
    const data = result.result;
    const update = { id: toastId, rerun: true };
    if (data?.cancelled) return say(t("rerun.cancelled"), update);
    if (data?.unsaved) {
      return say(t("rerun.saveError"), {
        ...update,
        tone: "error",
        duration: 20000,
        action: { label: t("history.copyResult"), onClick: () => copy(data.unsaved) },
      });
    }
    if (!result.ok || data?.ok !== true) {
      return say(t("rerun.failed", { reason: problemText(result.problem ?? data?.problem) }), {
        ...update,
        tone: "error",
      });
    }
    say(t("rerun.done"), {
      ...update,
      tone: "success",
      action: {
        label: t("history.viewReruns"),
        onClick: () => onNavigate("history", { outcome: "rerun", focusId: data.id }),
      },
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
  const clock = new Intl.DateTimeFormat(t.locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const results =
    filtered || pages.length > 1 ? (
      <div className="history-results">
        {!loading && !error ? (
          <span className="text-xs text-muted-foreground" role="status">
            {t("history.found", { count: rows.length, page: pages.length })}
          </span>
        ) : null}
        {pages.length > 1 ? (
          <Button size="sm" variant="ghost" onClick={() => changePage([null], true)}>
            {t("history.first")}
          </Button>
        ) : null}
        {filtered ? (
          <Button size="sm" variant="secondary" onClick={reset}>
            {t("history.reset")}
          </Button>
        ) : null}
      </div>
    ) : null;

  return (
    <section ref={top} tabIndex={-1} aria-labelledby="history-title" className="history-page">
      <PageHeader
        id="history-title"
        title={t("history.title")}
        lede={
          outcome === "unconfirmed"
            ? t("history.verifyFirst")
            : exportRequest && !loading && !error
              ? t(rows.length ? "history.exportHint" : "history.nothingToExport")
              : null
        }
        tools={
          <>
            <fieldset className="segmented m-0 border-0" aria-label={t("history.filter")}>
              {["all", ...FEATURES].map((id) => (
                <button
                  key={id}
                  type="button"
                  className="segment"
                  aria-pressed={filter === id}
                  onClick={() => {
                    setFilter(id);
                    changePage([null]);
                  }}
                >
                  {id === "all" ? t("history.all") : t(`actions.${id}.name`)}
                </button>
              ))}
            </fieldset>
            <Button
              variant="secondary"
              ref={exportButton}
              onClick={exportRows}
              title={t("history.exportHint")}
              disabled={exporting || loading || Boolean(error) || !rows.length}
            >
              <Download className="size-4" aria-hidden="true" />
              {t(exporting ? "history.exporting" : "history.export")}
            </Button>
          </>
        }
      />
      <div className="history-tools">
        <SearchField
          label={t("history.searchAll")}
          value={query}
          onChange={(value) => {
            setQuery(value);
            changePage([null]);
          }}
        />
        <ChoiceSelect
          label={t("history.outcome")}
          value={outcome}
          options={[
            ["all", t("history.allOutcomes")],
            ["text", t("history.text")],
            ["issues", t("history.issues")],
            ["unconfirmed", t("delivery.historyOnly")],
            ["rerun", t("history.reruns")],
          ]}
          onValueChange={(value) => {
            setOutcome(value);
            changePage([null]);
          }}
        />
        <HistoryDate
          value={day}
          onChange={(nextDay) => {
            setDay(nextDay);
            changePage([null]);
          }}
        />
      </div>
      {!rows.length || error || loading ? results : null}
      {error ? (
        <Retry message={error} onRetry={retry} />
      ) : loading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <ConversationEmptyState
          className="card list-empty"
          icon={filtered ? <SearchX aria-hidden="true" /> : <HistoryIcon aria-hidden="true" />}
          title={filtered ? t("history.noResults") : t("history.empty")}
          description={filtered ? null : t("history.lede")}
        />
      ) : (
        <Conversation className="gap-6" aria-live="off">
          {groups.map((group, index) => (
            <section key={group.start.toISOString()}>
              <div className="history-day">
                <h2>{dayTitle(group.start, now)}</h2>
                {index === 0 &&
                  (results ??
                    (rows.some((item) => item.refinedText && item.status !== "failed") ? (
                      <span>{t("history.clickToCopy")}</span>
                    ) : null))}
              </div>
              <ConversationContent className="card history-list gap-0">
                {group.rows.map((row) => {
                  const failed = row.status === "failed";
                  const silent = !failed && row.refinedText === "";
                  const detail = detailsOf(row);
                  const translating = row.kind === "translate";
                  const rerunLabel = t(translating ? "history.retranslate" : "history.rerun");
                  const KindIcon = ACTION_ICONS[row.kind] ?? AudioLines;
                  const isPlaying = playing === row.id;
                  const duration = playbackTime(row.duration);
                  return (
                    <article
                      key={row.id}
                      data-reprocessed={initial?.focusId === row.id || undefined}
                      className="history-entry"
                      data-playing={isPlaying || undefined}
                    >
                      <div className="history-clock">
                        <time dateTime={row.createdAt}>{clock.format(new Date(row.createdAt))}</time>
                        {row.audioFile ? (
                          <span className="playback">
                            <Button
                              className="play-toggle"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t(isPlaying ? "history.stop" : "history.play")}
                              aria-describedby={duration ? `duration-${row.id}` : undefined}
                              title={t(isPlaying ? "history.stop" : "history.play")}
                              onClick={() => togglePlay(row)}
                            >
                              {isPlaying ? (
                                <Square className="size-3.5" aria-hidden="true" />
                              ) : (
                                <Play className="size-3.5" aria-hidden="true" />
                              )}
                            </Button>
                            {duration && <span id={`duration-${row.id}`}>{duration}</span>}
                          </span>
                        ) : null}
                      </div>
                      <div className="history-body">
                        <div className="history-line">
                          <div className="history-meta">
                            <span className="history-kind">
                              <KindIcon aria-hidden="true" className="size-4" />
                              {t(`actions.${row.kind}.name`)}
                            </span>
                            {row.rerunOf ? (
                              <span>· {t(translating ? "history.translationResult" : "history.rerunResult")}</span>
                            ) : null}
                            {row.unconfirmed ? (
                              <span className="font-medium text-foreground">{t("delivery.historyOnly")}</span>
                            ) : null}
                          </div>
                          <div
                            className="row-actions"
                            data-attention={row.unconfirmed || failed || silent ? "" : undefined}
                          >
                            {failed || silent ? null : (
                              <Button
                                size={row.unconfirmed ? "sm" : "icon-sm"}
                                variant={row.unconfirmed ? "outline" : "ghost"}
                                aria-label={t(row.unconfirmed ? "history.copyResult" : "history.copy")}
                                title={t("history.copy")}
                                onClick={() => copy(row.refinedText)}
                              >
                                <Copy className="size-3.5" aria-hidden="true" />
                                {row.unconfirmed ? t("history.copyResult") : null}
                              </Button>
                            )}
                            {!failed && !silent ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t("history.addTerm")}
                                title={t("history.addTerm")}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={(event) => {
                                  const term = selectedTerm(event.currentTarget.closest("article"), row.refinedText);
                                  onNavigate("vocabulary", { add: true, term });
                                }}
                              >
                                <BookPlus className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : null}
                            {row.audioFile ? (
                              <Button
                                size={failed || silent ? "sm" : "icon-sm"}
                                variant={failed || silent ? "outline" : "ghost"}
                                id={`rerun-${row.id}`}
                                aria-haspopup="dialog"
                                aria-busy={pending === row.id}
                                aria-label={rerunLabel}
                                title={rerunLabel}
                                disabled={Boolean(pending)}
                                onClick={() => openRerun(row.id, rerunLabel)}
                              >
                                {pending === row.id ? (
                                  <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                                ) : (
                                  <RotateCw className="size-3.5" aria-hidden="true" />
                                )}
                                {failed || silent ? rerunLabel : null}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        {failed ? (
                          <p className="history-failure">
                            <CircleAlert className="mt-[3px] size-4 shrink-0 self-start" aria-hidden="true" />
                            <span>
                              {t("history.failedLabel")}
                              {row.error ? (
                                <>
                                  {" "}
                                  · <Highlight text={row.error} query={query} />
                                </>
                              ) : null}
                            </span>
                          </p>
                        ) : silent ? (
                          <p className="text-sm leading-relaxed text-muted-foreground">
                            {t(row.emptyNotice ?? "history.silent")}
                          </p>
                        ) : (
                          <ResultText text={row.refinedText} query={query} copy={copy} />
                        )}
                        {(failed || silent) && !row.audioFile ? (
                          <p className="text-xs text-muted-foreground">{t("history.cannotRerun")}</p>
                        ) : null}
                        {row.sourceText || detail ? (
                          <div className="history-more">
                            {row.sourceText ? (
                              <Reasoning
                                className="contents"
                                defaultOpen={
                                  Boolean(query.trim()) &&
                                  row.sourceText.toLowerCase().includes(query.trim().toLowerCase())
                                }
                              >
                                <ReasoningTrigger>
                                  {t("history.source")}
                                  {row.outputLanguage ? ` · ${t(`languages.${row.outputLanguage}`)}` : ""}
                                </ReasoningTrigger>
                                <ReasoningContent className="record-detail select-text">
                                  <span data-words="" className="whitespace-pre-wrap">
                                    <Highlight text={row.sourceText} query={query} />
                                  </span>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="ml-2"
                                    onClick={() => copy(row.sourceText)}
                                  >
                                    {t("history.copySource")}
                                  </Button>
                                </ReasoningContent>
                              </Reasoning>
                            ) : null}
                            {detail ? (
                              <Reasoning className="contents">
                                <ReasoningTrigger>{t("history.details")}</ReasoningTrigger>
                                <ReasoningContent className="record-detail tabular-nums">{detail}</ReasoningContent>
                              </Reasoning>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </ConversationContent>
            </section>
          ))}
        </Conversation>
      )}
      {!loading && (pages.length > 1 || next) ? (
        <div className="mt-5 flex items-center justify-center gap-4">
          <Button
            size="sm"
            variant="secondary"
            disabled={pages.length === 1}
            onClick={() => changePage(pages.slice(0, -1), true)}
          >
            {t("history.previous")}
          </Button>
          <span className="text-xs text-muted-foreground" role="status">
            {t("history.page", { page: pages.length })}
          </span>
          <Button size="sm" variant="secondary" disabled={!next} onClick={() => changePage([...pages, next], true)}>
            {t("history.next")}
          </Button>
        </div>
      ) : null}
      <RerunDialog
        rerun={rerun}
        setup={setup}
        onFix={(need) => {
          setRerun(null);
          onEngine({ section: "voice", keys: need.kind === "key", platform: need.platform });
        }}
        onClose={() => setRerun(null)}
        onChange={setRerun}
        onSubmit={runRerun}
      />
    </section>
  );
}

function moveMode(event) {
  const movement = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!movement) return;
  event.preventDefault();
  const items = Array.from(event.currentTarget.parentElement.querySelectorAll('[role="radio"]:enabled'));
  const item = items[(items.indexOf(event.currentTarget) + movement + items.length) % items.length];
  item?.click();
  item?.focus();
}

function chosenSteps({ options, mode, picked }) {
  return options.modes[mode].settings
    .map(({ name, choices }) => choices.find((choice) => choice.value === picked[name]))
    .filter(Boolean);
}

function showVocabularyChoice(rerun, choices = chosenSteps(rerun)) {
  return (
    Boolean(rerun.options.canSkipVocabulary) &&
    choices.some(({ hop }) => hop.role === "transcribe" && hop.platform === "local")
  );
}

function RerunDialog({ rerun, setup, onFix, onClose, onChange, onSubmit }) {
  if (!rerun) return null;
  const platformOf = (id) => setup?.plaza?.platforms?.find((item) => item.id === id) ?? { id, name: id };
  const settings = rerun.options.modes[rerun.mode].settings;
  const pickedChoices = chosenSteps(rerun);
  const vocabularyChoice = showVocabularyChoice(rerun, pickedChoices);
  const online = rerun.mode === "native" || pickedChoices.some(({ hop }) => hop.platform !== "local");
  const custom = pickedChoices.some(({ hop }) => hop.platform === "custom");
  const needs = pickedChoices.flatMap((choice) => choice.needs);
  const missing = needs.map((need) => needText(need, { hops: pickedChoices.map(({ hop }) => hop), platformOf }));
  const labelOf = ({ hop }) => {
    if (hop.platform === "local") return hop.name;
    const where = hop.platform === "custom" ? t("plaza.custom.name") : platformName(platformOf(hop.platform));
    return `${where} · ${hop.name}`;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-labelledby="rerun-title"
        fallbackFocusId={`rerun-${rerun.id}`}
        className="max-h-[calc(100vh-3rem)] overflow-y-auto wrap-anywhere"
      >
        <DialogTitle id="rerun-title">{rerun.label}</DialogTitle>
        <DialogDescription>
          {routeSummary(
            pickedChoices.map(({ hop }) => hop),
            setup?.plaza?.platforms,
          )}
          {custom && rerun.options.customOrigin ? (
            <span className="block break-all">{t("rerun.receiver", { host: rerun.options.customOrigin })}</span>
          ) : null}
          <span className="mt-1 block">
            {t(online ? "rerun.paid" : vocabularyChoice ? "rerun.separate" : "rerun.saved")}
          </span>
        </DialogDescription>
        <form className="mt-4 space-y-4" onSubmit={onSubmit}>
          <div className="rerun-modes" role="radiogroup" aria-label={t("plaza.columns.modes")}>
            {Object.entries(rerun.options.modes).map(([mode, info]) => (
              <Button
                key={mode}
                size="sm"
                variant="ghost"
                role="radio"
                tabIndex={rerun.mode === mode ? 0 : -1}
                onKeyDown={moveMode}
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
            <div key={setting.name} className="rerun-setting">
              <span className="text-sm font-medium">{roleName(setting.role)}</span>
              <ChoiceSelect
                className="max-w-full text-left wrap-anywhere"
                label={roleName(setting.role)}
                value={rerun.picked[setting.name]}
                options={setting.choices.map((choice) => [choice.value, labelOf(choice)])}
                onValueChange={(value) => onChange({ ...rerun, picked: { ...rerun.picked, [setting.name]: value } })}
              />
            </div>
          ))}
          {vocabularyChoice ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-primary"
                checked={rerun.skipVocabulary}
                onChange={(event) => onChange({ ...rerun, skipVocabulary: event.currentTarget.checked })}
              />
              {t("rerun.skipVocabulary")}
            </label>
          ) : null}
          {missing.length ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-destructive" role="status">
                {missing.join(" · ")}
              </p>
              <Button variant="secondary" size="sm" onClick={() => onFix(needs[0])}>
                {t(needs[0].kind === "key" ? "plaza.actions.configureKey" : "hub.fixModel")}
              </Button>
            </div>
          ) : null}
          <div className="dialog-actions">
            <Button variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={missing.length > 0}>
              {rerun.label}
            </Button>
          </div>
        </form>
        <DialogClose label={t("common.close")} />
      </DialogContent>
    </Dialog>
  );
}
