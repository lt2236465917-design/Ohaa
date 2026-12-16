import NumberFlow from "@number-flow/react";
import {
  AudioLines,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  Gauge,
  Hourglass,
  TextCursorInput,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DictationStatus } from "@/components/dictation-status";
import { Loading, Retry } from "@/components/load-state";
import { ProviderMark } from "@/components/provider-mark";
import { Button } from "@/components/ui/button";
import { conversionNote, displayAmount, formatCost, inYuan } from "@/lib/cost";
import { t } from "@/lib/i18n";
import { COUNT_FORMAT, usdFormat, usdValue } from "@/lib/number-flow-format";
import { useHistoryData } from "@/lib/use-history-data";
import { PageHeader } from "@/shell";
import { formatSeconds, formatSpan, formatTokens } from "../../../../usage/format.mjs";
import { activityGrid, dayKey, TYPING_WPM } from "../../../../usage/insights.mjs";
import { curvePath, smoothed, spreadFor } from "../../../hub/trend.mjs";
import { platformName } from "../../../shared/dom.mjs";

const LEVELS = ["none", "light", "moderate", "high", "power"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const PERIODS = ["today", "month", "total"];

// formatSpan 给的是排好版的字符串，"<1" 转不成数字才退回纯文本
const SPAN_FORMAT = { maximumFractionDigits: 1 };

function flowSpan(seconds) {
  const span = formatSpan(seconds);
  const numeric = Number(span.value);
  return {
    value: Number.isNaN(numeric) ? span.value : <NumberFlow value={numeric} format={SPAN_FORMAT} locales="en" />,
    unit: span.unit,
  };
}

// 近 7 天对再往前 7 天的涨跌幅（%），取整；前一段是 0 没法比，不显示
function pctChange(recent, previous) {
  if (!previous) return null;
  return Math.round(((recent - previous) / previous) * 100);
}

function TrendBadge({ pct }) {
  if (pct == null) return null;
  if (pct === 0) {
    return <span className="trend-badge">{t("home.trendFlat")}</span>;
  }
  const Icon = pct > 0 ? TrendingUp : TrendingDown;
  return (
    <span className="trend-badge">
      <Icon className="size-3" aria-hidden="true" />
      {pct > 0 ? `+${pct}%` : `${pct}%`}
    </span>
  );
}

// 一组数：小标签在上、大数字加小单位在下
function Stat({ value, unit, label }) {
  const empty = value == null;
  return (
    <>
      <p className="stat-label">{label}</p>
      <p className="stat-value" data-empty={empty ? "" : undefined}>
        {empty ? "--" : value}
        {!empty && unit ? <span className="unit">{unit}</span> : null}
      </p>
    </>
  );
}

// 统计卡：标签 + 右上趋势标签，大号数字，底下一行说明
function StatCard({ icon: Icon, label, value, unit, pct, note }) {
  const empty = value == null;
  return (
    <div className="stat-card">
      <div className="stat-card-top">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.7} />
        <p className="stat-label">{label}</p>
        <TrendBadge pct={pct} />
      </div>
      <p className="stat-value" data-empty={empty ? "" : undefined}>
        {empty ? "--" : value}
        {!empty && unit ? <span className="unit">{unit}</span> : null}
      </p>
      <p className="stat-note">{note}</p>
    </div>
  );
}

function moveInChart(event) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const buttons = [...event.currentTarget.parentElement.querySelectorAll("button:not(:disabled)")];
  const index =
    event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : buttons.indexOf(event.currentTarget) + step;
  buttons[index]?.focus();
}

function Heatmap({ insights, onDay }) {
  const [highlight, setHighlight] = useState(null);
  const [focused, setFocused] = useState(null);
  const box = useRef(null);
  const [weeks, setWeeks] = useState(36);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setWeeks(Math.max(1, Math.floor((node.clientWidth + 6) / 20)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  if (!insights) return null;
  const today = new Date();
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - page * weeks * 7);
  const grid = activityGrid({ perDay: insights.perDay, firstDay: insights.firstDay, end, today, weeks });
  const weekday = new Intl.DateTimeFormat(t.locale, { weekday: "narrow" });
  const dayLabel = new Intl.DateTimeFormat(t.locale, { month: "long", day: "numeric", weekday: "short" });
  const cells = grid.columns.flat();
  const latestActive = cells.findLast((cell) => cell.count > 0)?.day;
  const tabStop = cells.some((cell) => cell.day === focused && cell.count > 0) ? focused : latestActive;
  const first = grid.columns[0]?.[0]?.day;
  const backDisabled = insights.firstDay === null || first <= insights.firstDay;
  return (
    <>
      <div className="heatmap">
        <div className="weekdays" aria-hidden="true">
          {Array.from({ length: 7 }, (_, index) => {
            const date = new Date(2026, 0, 4 + index);
            return <span key={date.getDay()}>{weekday.format(date)}</span>;
          })}
        </div>
        <fieldset className="cells m-0 min-w-0 border-0 p-0" ref={box} aria-label={t("home.activity")}>
          {cells.map((cell) => {
            const [year, month, date] = cell.day.split("-").map(Number);
            const day = dayLabel.format(new Date(year, month - 1, date));
            const level = t(`home.levels.${LEVELS[cell.level]}`);
            const title =
              cell.state === "future"
                ? undefined
                : cell.state === "before"
                  ? t("home.notStarted", { day })
                  : cell.count > 0
                    ? t("home.dayCount", { day, count: cell.count, level })
                    : t("home.dayLevel", { day, level });
            if (!cell.count)
              return (
                <span key={cell.day} title={title} className="cell" data-level={cell.level} data-state={cell.state} />
              );
            return (
              <button
                key={cell.day}
                type="button"
                className="cell"
                aria-label={title}
                data-day={cell.day}
                data-level={cell.level}
                data-state={cell.state}
                tabIndex={cell.day === tabStop ? 0 : -1}
                onPointerEnter={() => setHighlight(title)}
                onPointerLeave={() => setHighlight(null)}
                onFocus={() => {
                  setFocused(cell.day);
                  setHighlight(title);
                }}
                onBlur={() => setHighlight(null)}
                onKeyDown={moveInChart}
                onClick={() => onDay(cell.day)}
              />
            );
          })}
        </fieldset>
        <button
          type="button"
          className="page-arrow"
          aria-label={t("home.earlier")}
          disabled={backDisabled}
          onClick={() => setPage((value) => value + 1)}
        >
          <ChevronLeft className="size-3" />
        </button>
        <div className="months" aria-hidden="true">
          {grid.months.map(({ column, month }) => (
            <span
              key={`${column}-${month}`}
              style={{ left: `min(calc(100% - 2rem), ${(column / Math.max(weeks - 1, 1)) * 100}%)` }}
            >
              {t(`months.${MONTHS[month]}`)}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="page-arrow next"
          aria-label={t("home.later")}
          disabled={page === 0}
          onClick={() => setPage((value) => Math.max(0, value - 1))}
        >
          <ChevronLeft className="size-3" />
        </button>
      </div>
      <p className="legend" aria-hidden="true">
        <span className="mr-auto">{highlight || t("home.dayHint")}</span>
        <span>{t("home.less")}</span>
        <span className="cell" data-level="1" />
        <span className="cell" data-level="2" />
        <span className="cell" data-level="3" />
        <span className="cell" data-level="4" />
        <span>{t("home.more")}</span>
      </p>
    </>
  );
}

function money(row) {
  if (row.calls > 0 && row.unpricedCalls === row.calls) return "—";
  return formatCost(row.costUsd ?? 0);
}

function shareText(cost, total) {
  if (total <= 0 || cost <= 0) return "";
  const percent = (cost / total) * 100;
  return percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}

function dated(options) {
  return new Intl.DateTimeFormat(t.locale, options);
}

function spanText(unit, start) {
  if (unit === "hour") {
    return dated({ hour: "numeric", minute: "2-digit" }).formatRange(
      start,
      new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours() + 1),
    );
  }
  if (unit === "week") {
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const week = dated({ month: "short", day: "numeric" });
    return t("home.range", { from: week.format(start), to: week.format(end) });
  }
  const span = {
    day: { month: "long", day: "numeric", weekday: "short" },
    month: { year: "numeric", month: "long" },
  };
  return dated(span[unit]).format(start);
}

function detailText(row) {
  return [
    !row.local && row.tokens > 0 ? t("home.tokenTotal", { count: formatTokens(row.tokens) }) : "",
    row.dictations > 0 ? t("home.dictations", { count: row.dictations }) : "",
    row.lookups > 0 ? t("home.lookups", { count: row.lookups }) : "",
    row.latency ? t("home.latencyIs", { time: formatSeconds(row.latency.medianMs, t) }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function ModelName({ row }) {
  const name = row.local ? row.name : platformName({ id: row.icon, name: row.name });
  return (
    <span className="spend-name">
      {row.icon ? <ProviderMark id={row.icon} /> : null}
      <span className="spend-name-text">{name}</span>
      <span className={row.local ? "tag" : "spend-name-id"}>{row.local ? t("home.local") : row.model}</span>
    </span>
  );
}

function trendOf(buckets, key, peak) {
  const past = buckets.filter((bucket) => !bucket.future);
  const first = past.findIndex((bucket) => bucket.costUsd > 0);
  const from = Math.max(0, first - 1);
  if (peak === 0 || first === -1 || past.length - from < 2) return null;
  const values = past.map((bucket) => (key == null ? bucket.costUsd : (bucket.models[key] ?? 0)));
  const points = smoothed(values, spreadFor(buckets.length))
    .map((value, index) => [index + 0.5, 100 - (value / peak) * 100])
    .slice(from);
  const [x, y] = points.at(-1);
  return { d: curvePath(points), x: x / buckets.length, y: y / 100, width: buckets.length };
}

function Spend({ usage, costRequest, settled }) {
  const [periodName, setPeriodName] = useState("month");
  const [expanded, setExpanded] = useState(false);
  const [focusKey, setFocusKey] = useState(null);
  const [tipIndex, setTipIndex] = useState(null);
  const [cursor, setCursor] = useState(null);
  const cardRef = useRef(null);
  const tipRef = useRef(null);
  const period = usage?.[periodName];
  const buckets = period?.series?.buckets ?? [];
  const peak = Math.max(0, ...buckets.map((bucket) => bucket.costUsd));
  const trend = trendOf(buckets, focusKey, peak);

  useLayoutEffect(() => {
    const tip = tipRef.current;
    const card = cardRef.current;
    if (!tip || !card || tipIndex == null) return;
    const column = card.querySelector(`.spend-col[data-index="${tipIndex}"]`);
    const plot = card.querySelector(".spend-plot");
    if (!column || !plot) return;
    const box = card.getBoundingClientRect();
    const anchor = column.getBoundingClientRect();
    const width = tip.getBoundingClientRect().width;
    const center = anchor.left + anchor.width / 2 - box.left;
    const left = center < box.width / 2 ? anchor.right - box.left + 8 : anchor.left - box.left - width - 8;
    tip.style.left = `${Math.max(0, Math.min(left, box.width - width))}px`;
    tip.style.top = `${plot.getBoundingClientRect().top - box.top}px`;
  }, [tipIndex]);

  const hasUsage = Boolean(usage?.total?.calls && period);
  useEffect(() => {
    if (!costRequest || !settled) return;
    if (hasUsage) setExpanded(true);
    const frame = requestAnimationFrame(() => {
      const card = cardRef.current;
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [costRequest, settled, hasUsage]);

  if (!hasUsage) {
    return costRequest && settled ? (
      <p ref={cardRef} tabIndex={-1} role="status" className="card p-4 text-sm text-muted-foreground">
        {t("home.noUsage")}
      </p>
    ) : null;
  }
  const unit = period.series?.unit;
  const years = new Set(buckets.map(({ start }) => new Date(start).getFullYear()));
  const tickOptions =
    unit === "hour"
      ? { hour: "numeric" }
      : unit === "month" && years.size > 1
        ? { year: "numeric", month: "short" }
        : { month: "short", day: "numeric" };
  const tickOf = dated(tickOptions);
  const indexes =
    buckets.length === 0
      ? []
      : unit === "hour"
        ? [0, 6, 12, 18].filter((index) => index < buckets.length)
        : unit === "day" && buckets.length <= 31
          ? Array.from({ length: Math.ceil(buckets.length / 7) }, (_, week) => week * 7)
          : [...new Set([0, 1, 2, 3, 4].map((part) => Math.round((part * (buckets.length - 1)) / 4)))];
  const peakIndex = peak > 0 ? buckets.findIndex((bucket) => bucket.costUsd === peak) : -1;
  const tabStop =
    cursor != null && buckets[cursor] && !buckets[cursor].future
      ? cursor
      : buckets.findLastIndex((bucket) => !bucket.future);
  const blankKey = !period.calls
    ? "home.emptyPeriod"
    : period.models.every((row) => row.local)
      ? "home.noCost"
      : "home.unpricedOnly";
  const summary = [
    period.dictations > 0 ? t("home.dictations", { count: period.dictations }) : "",
    period.lookups > 0 ? t("home.lookups", { count: period.lookups }) : "",
    period.checks > 0 ? t("home.checks", { count: period.checks }) : "",
    period.models.some((row) => row.unpricedCalls > 0)
      ? t("home.unpriced", {
          models: t.list(period.models.filter((row) => row.unpricedCalls > 0).map((row) => row.model)),
          count: period.unpricedCalls,
        })
      : "",
  ].filter(Boolean);
  const spendTotal = period.costUsd ?? 0;
  const amount = displayAmount(spendTotal);
  const currencyFormat = usdFormat(amount);
  const spendTotalFormat = currencyFormat && inYuan() ? { ...currencyFormat, currency: "CNY" } : currencyFormat;
  const hasCloud = period.models.some((row) => !row.local);
  const unpriced =
    period.calls > 0 && hasCloud && period.models.every((row) => row.local || row.unpricedCalls === row.calls);
  const notes = [
    period.tokens > 0 ? t("home.tokenTotal", { count: formatTokens(period.tokens) }) : "",
    period.cacheCostUsd > 0 ? t("home.cache", { cost: formatCost(period.cacheCostUsd) }) : "",
    hasCloud && !unpriced && inYuan() ? conversionNote() : "",
    hasCloud && !unpriced ? t("home.estimate") : "",
  ].filter(Boolean);
  const tipped = tipIndex == null || buckets[tipIndex] == null ? null : buckets[tipIndex];
  const tippedModels = tipped
    ? period.models
        .filter((row) => tipped.models[row.key] > 0)
        .sort((a, b) => tipped.models[b.key] - tipped.models[a.key])
    : [];

  return (
    <section className="card spend" tabIndex={-1} ref={cardRef} aria-label={t("home.spendPeriods")}>
      <div className="spend-head">
        <div>
          <Stat
            value={
              unpriced ? (
                "—"
              ) : spendTotalFormat ? (
                <NumberFlow value={usdValue(amount)} format={spendTotalFormat} locales="en" />
              ) : (
                formatCost(spendTotal)
              )
            }
            label={t(`home.spend.${periodName}`)}
          />
        </div>
        <fieldset className="segmented m-0 border-0" aria-label={t("home.spendPeriods")}>
          {PERIODS.map((id) => (
            <button
              key={id}
              type="button"
              className="segment"
              aria-pressed={periodName === id}
              onClick={() => {
                setPeriodName(id);
                setCursor(null);
                setFocusKey(null);
                setTipIndex(null);
              }}
            >
              {t(`periods.${id}`)}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="spend-chart">
        <fieldset
          className="spend-plot m-0 min-w-0 border-0 p-0"
          aria-label={t(`periods.${periodName}`)}
          data-focus={focusKey == null ? undefined : ""}
          onPointerMove={(event) => {
            const column = event.target.closest?.(".spend-col");
            if (!column || column.hasAttribute("data-future")) {
              setTipIndex(null);
              return;
            }
            const index = Number(column.dataset.index);
            setTipIndex((current) => (current === index ? current : index));
          }}
          onPointerLeave={() => setTipIndex(null)}
        >
          {buckets.map((bucket, index) => {
            const share = focusKey == null || bucket.costUsd <= 0 ? 1 : (bucket.models[focusKey] ?? 0) / bucket.costUsd;
            return (
              <button
                type="button"
                key={bucket.start}
                className="spend-col"
                aria-label={[spanText(unit, new Date(bucket.start)), !bucket.future && formatCost(bucket.costUsd)]
                  .filter(Boolean)
                  .join(" · ")}
                disabled={bucket.future}
                tabIndex={index === tabStop ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setTipIndex(null);
                  else moveInChart(event);
                }}
                onClick={() => setTipIndex(index)}
                onFocus={() => {
                  setCursor(index);
                  setTipIndex(index);
                }}
                onBlur={() => setTipIndex(null)}
                data-index={index}
                data-active={tipIndex === index ? "" : undefined}
                data-future={bucket.future ? "" : undefined}
                data-zero={!bucket.future && bucket.costUsd === 0 ? "" : undefined}
              >
                <span
                  className="spend-bar"
                  style={
                    bucket.costUsd > 0 && peak > 0
                      ? { height: `max(2px, ${(bucket.costUsd / peak) * 100}%)` }
                      : undefined
                  }
                >
                  {bucket.costUsd > 0 ? (
                    <span className="spend-bar-part" style={{ height: `${share * 100}%` }} />
                  ) : null}
                </span>
              </button>
            );
          })}
        </fieldset>
        {peakIndex >= 0 && focusKey == null && (
          <span
            className="spend-peak"
            aria-hidden="true"
            data-edge={peakIndex < 3 ? "start" : peakIndex >= buckets.length - 3 ? "end" : undefined}
            style={{ left: `${((peakIndex + 0.5) / buckets.length) * 100}%` }}
          >
            {formatCost(peak)}
          </span>
        )}
        {trend ? (
          <svg className="spend-trend" viewBox={`0 0 ${trend.width} 100`} preserveAspectRatio="none" aria-hidden="true">
            <path className="spend-trend-halo" d={trend.d} />
            <path className="spend-trend-line" d={trend.d} />
          </svg>
        ) : null}
        {trend ? <span className="spend-now" style={{ "--x": String(trend.x), "--y": String(trend.y) }} /> : null}
        {peak === 0 ? <p className="spend-blank">{t(blankKey)}</p> : null}
        <div className="spend-ticks" aria-hidden="true">
          {indexes.map((index) => (
            <span
              key={buckets[index].start}
              data-edge={index === 0 ? "start" : index === buckets.length - 1 ? "end" : undefined}
              style={
                index !== 0 && index !== buckets.length - 1
                  ? { left: `${((index + 0.5) / buckets.length) * 100}%` }
                  : undefined
              }
            >
              {tickOf.format(new Date(buckets[index].start))}
            </span>
          ))}
        </div>
      </div>
      <div className="spend-summary">
        <p className="spend-note">{summary.join(" · ")}</p>
        {period.models.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            aria-controls="spend-details"
            aria-expanded={expanded}
            className="gap-1 px-2 text-muted-foreground"
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? "home.hideCosts" : "home.showCosts")}
            <ChevronDown aria-hidden="true" className="menu-arrow size-3.5" />
          </Button>
        )}
      </div>
      <div id="spend-details" hidden={!expanded}>
        <ul className="spend-models">
          {period.models.map((row) => (
            <li key={row.key}>
              <button
                type="button"
                className="spend-item"
                onPointerEnter={() => setFocusKey(row.key)}
                onPointerLeave={() => setFocusKey(null)}
                onFocus={() => setFocusKey(row.key)}
                onBlur={() => setFocusKey(null)}
              >
                <ModelName row={row} />
                <span className="spend-detail">{detailText(row)}</span>
                <span className="spend-share">{row.local ? "" : shareText(row.costUsd, period.costUsd)}</span>
                <span className="spend-cost" data-free={row.local ? "" : undefined}>
                  {row.local ? t("home.free") : money(row)}
                </span>
                <span className="spend-meter">
                  <span
                    className="spend-fill"
                    style={{ width: period.costUsd > 0 ? `${(row.costUsd / period.costUsd) * 100}%` : "0" }}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
        {notes.length > 0 ? <p className="spend-note">{notes.join(" · ")}</p> : null}
      </div>
      <div className="spend-tip" ref={tipRef} hidden={tipped == null}>
        {tipped ? (
          <>
            <span className="spend-tip-head">{spanText(unit, new Date(tipped.start))}</span>
            <span className="spend-tip-value">{formatCost(tipped.costUsd)}</span>
            {expanded &&
              tippedModels.map((row) => (
                <span key={row.key} className="spend-tip-row">
                  <ModelName row={row} />
                  <span className="spend-tip-num">{formatCost(tipped.models[row.key])}</span>
                </span>
              ))}
          </>
        ) : null}
      </div>
    </section>
  );
}

function Overview({ insights, onNavigate }) {
  const [range, setRange] = useState("total");
  const values = range === "total" ? insights : insights[range];
  const count =
    range === "today"
      ? (insights.perDay[dayKey(new Date())] ?? 0)
      : range === "recent"
        ? insights.recentDictations
        : insights.dictations;
  const saved = flowSpan(values.savedSeconds);
  const time = flowSpan(values.seconds);
  const pct = (key) => (range === "recent" ? pctChange(values[key], insights.previous[key]) : null);
  const days = (count) => t("units.days", { count });
  return (
    <>
      <section aria-labelledby="overview-title">
        <div className="overview-title">
          <h2 id="overview-title" className="text-base font-semibold">
            {t("home.overview")}
          </h2>
          <fieldset className="segmented m-0 border-0" aria-label={t("home.rangeLabel")}>
            {["today", "recent", "total"].map((name) => (
              <button
                key={name}
                className="segment"
                type="button"
                aria-pressed={range === name}
                onClick={() => setRange(name)}
              >
                {name === "recent" ? t("home.week") : t(`periods.${name}`)}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="stat-grid card">
          <StatCard
            icon={TextCursorInput}
            label={t("home.words")}
            value={<NumberFlow value={values.words} format={COUNT_FORMAT} locales="en" />}
            unit={t("units.words", { count: values.words })}
            pct={pct("words")}
            note={
              range === "recent"
                ? t("home.vsPrevious")
                : range === "today"
                  ? t("home.todayInput")
                  : t("home.wordsToday", { count: insights.todayWords })
            }
          />
          <StatCard
            icon={Hourglass}
            label={t("home.saved")}
            value={saved.value}
            unit={t(`units.${saved.unit}`)}
            pct={pct("savedSeconds")}
            note={t("home.savedEstimate", { wpm: TYPING_WPM })}
          />
          <StatCard
            icon={Gauge}
            label={t("home.speed")}
            value={
              values.seconds > 0 ? (
                <NumberFlow value={values.wordsPerMinute} format={COUNT_FORMAT} locales="en" />
              ) : null
            }
            unit={t("units.wpm")}
            pct={pct("wordsPerMinute")}
            note={
              values.seconds > 0
                ? t("home.speedRatio", { times: (values.wordsPerMinute / TYPING_WPM).toFixed(1) })
                : t("home.emptyPeriod")
            }
          />
          <StatCard
            icon={AudioLines}
            label={t("home.time")}
            value={time.value}
            unit={t(`units.${time.unit}`)}
            pct={pct("seconds")}
            note={t("home.dictationTotal", { count })}
          />
        </div>
      </section>
      <section className="card activity-card" aria-labelledby="activity-title">
        <div className="activity-heading">
          <h2 id="activity-title" className="flex items-center gap-2 text-base font-semibold">
            <CalendarDays aria-hidden="true" className="size-4" />
            {t("home.activity")}
          </h2>
          <div className="streaks">
            {[
              ["active", insights.activeDays],
              ["streak", insights.currentStreak],
              ["longest", insights.longestStreak],
            ].map(([key, value]) => (
              <div key={key}>
                <Stat
                  value={<NumberFlow value={value} format={COUNT_FORMAT} locales="en" />}
                  unit={days(value)}
                  label={t(`home.${key}`)}
                />
              </div>
            ))}
          </div>
        </div>
        <Heatmap insights={insights} onDay={(day) => onNavigate("history", { day })} />
      </section>
    </>
  );
}

// 与下方热力图共用本地日历日。每段代表一天的听写次数，不读取麦克风。
function ActivityWave({ perDay }) {
  const today = new Date();
  const days = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 41 + i);
    return { date, count: perDay[dayKey(date)] ?? 0 };
  });
  const peak = Math.max(...days.map(({ count }) => count));
  if (!peak) return null;
  const format = new Intl.DateTimeFormat(t.locale, { month: "short", day: "numeric" });
  return (
    <div className="activity-slot">
      <svg className="activity-wave" viewBox="0 0 210 48" preserveAspectRatio="none" aria-hidden="true">
        <title>
          {t("home.activity")} · {format.formatRange(days[0].date, today)}
        </title>
        {days.map(({ date, count }, index) => {
          const height = 2 + (42 * count) / peak;
          return (
            <rect
              key={dayKey(date)}
              x={index * 5 + 1}
              y={24 - height / 2}
              width="3"
              height={height}
              rx="1.5"
              opacity={count ? 0.45 + (0.55 * count) / peak : 0.18}
            />
          );
        })}
      </svg>
    </div>
  );
}

export function Home({ setup, onNavigate, onSettings, onEngine, onFix, practice, costRequest }) {
  const { insights, usage, error, retry, unconfirmed } = useHistoryData();
  const first = insights?.activeDays === 0;
  return (
    <section aria-labelledby="home-title">
      <PageHeader
        id="home-title"
        title={t("home.title")}
        tools={
          unconfirmed ? (
            <Button variant="outline" size="sm" onClick={() => onNavigate("history", { outcome: "unconfirmed" })}>
              {t("history.findLast")}
            </Button>
          ) : null
        }
      />
      <div className="insights">
        <DictationStatus
          practice={practice}
          setup={setup}
          first={first}
          onNavigate={onNavigate}
          onSettings={onSettings}
          onEngine={onEngine}
          onFix={onFix}
        >
          {insights && !first && <ActivityWave perDay={insights.perDay} />}
        </DictationStatus>
        {error ? <Retry message={error} onRetry={retry} /> : null}
        {!insights && !error ? <Loading /> : null}
        {first ? (
          <div className="first-use">
            <h2>{t("home.firstTitle")}</h2>
            <p>{t("home.firstDetail")}</p>
            <Button variant="outline" onClick={() => onNavigate("vocabulary", { add: true })}>
              {t("command.actions.addTerm")}
            </Button>
          </div>
        ) : insights ? (
          <Overview insights={insights} onNavigate={onNavigate} />
        ) : null}
        <Spend usage={usage} costRequest={costRequest} settled={Boolean(insights && !error)} />
      </div>
    </section>
  );
}
