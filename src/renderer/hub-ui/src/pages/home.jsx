import NumberFlow from "@number-flow/react";
import { ChevronLeft, ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/overlay";
import { t } from "@/lib/i18n";
import { COUNT_FORMAT, usdFormat, usdValue } from "@/lib/number-flow-format";
import { PageHeader } from "@/shell";
import { ACTIONS } from "../../../../hotkeys/actions.mjs";
import { chordKeycaps } from "../../../../hotkeys/chord.mjs";
import { formatSeconds, formatSpan, formatTokens, formatUsd } from "../../../../usage/format.mjs";
import { activityGrid, TYPING_WPM } from "../../../../usage/insights.mjs";
import { modeName } from "../../../hub/engine/plaza-view.mjs";
import { curvePath, smoothed, spreadFor } from "../../../hub/trend.mjs";
import { platformName } from "../../../shared/dom.mjs";
import { PROVIDER_ICON_PATHS } from "../../../shared/provider-icons.mjs";

const FEATURES = ACTIONS.filter((action) => action.when === "always");
const LEVELS = ["none", "light", "moderate", "high", "power"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const PERIODS = ["today", "month", "total"];

function Keycaps({ chords }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {chords.map((codes, index) => (
        <span key={codes.join("+")} className="inline-flex items-center gap-1">
          {index > 0 ? <span className="px-1 text-xs">/</span> : null}
          {codes.map((code) => (
            <kbd key={code} className="cap">
              {t.text(chordKeycaps([code])[0])}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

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
    return (
      <Badge variant="outline" className="trend-badge">
        {t("home.trendFlat")}
      </Badge>
    );
  }
  const Icon = pct > 0 ? TrendingUp : TrendingDown;
  return (
    <Badge variant="outline" className="trend-badge">
      <Icon className="size-3" aria-hidden="true" />
      {pct > 0 ? `+${pct}%` : `${pct}%`}
    </Badge>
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
function StatCard({ label, value, unit, pct, note }) {
  const empty = value == null;
  return (
    <div className="card stat-card">
      <div className="stat-card-top">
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

function Heatmap({ insights }) {
  const box = useRef(null);
  const [weeks, setWeeks] = useState(16);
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
  const first = grid.columns[0]?.[0]?.day;
  const backDisabled = insights.firstDay === null || first <= insights.firstDay;
  return (
    <>
      <div className="heatmap">
        <div className="weekdays" aria-hidden="true">
          {Array.from({ length: 7 }, (_, index) => {
            const label = weekday.format(new Date(2026, 0, 4 + index));
            return <span key={label}>{label}</span>;
          })}
        </div>
        <div className="cells" ref={box} role="img" aria-label={t("home.activity")}>
          {grid.columns.flat().map((cell) => {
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
            return (
              <span key={cell.day} title={title} className="cell" data-level={cell.level} data-state={cell.state} />
            );
          })}
        </div>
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
            <span key={`${column}-${month}`} style={{ left: `${(column / Math.max(weeks - 1, 1)) * 100}%` }}>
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
  return formatUsd(row.costUsd ?? 0);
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

function ProviderMark({ id }) {
  const icon = PROVIDER_ICON_PATHS[id];
  if (!icon) return null;
  const layers = typeof icon === "string" ? [{ d: icon }] : icon;
  return (
    <svg className="provider-icon" viewBox="0 0 24 24" aria-hidden="true">
      {layers.map((layer) => (
        <path key={`${layer.d}:${layer.opacity ?? ""}`} d={layer.d} fillOpacity={layer.opacity} fillRule={layer.rule} />
      ))}
    </svg>
  );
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

function Spend({ usage }) {
  const [periodName, setPeriodName] = useState("month");
  const [focusKey, setFocusKey] = useState(null);
  const [tipIndex, setTipIndex] = useState(null);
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

  if (!usage || usage.total.calls === 0 || !period) return null;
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
  const blankKey = !period.calls
    ? "home.emptyPeriod"
    : period.models.every((row) => row.local)
      ? "home.noCost"
      : "home.unpricedOnly";
  const notes = [
    period.dictations > 0 ? t("home.dictations", { count: period.dictations }) : "",
    period.lookups > 0 ? t("home.lookups", { count: period.lookups }) : "",
    period.tokens > 0 ? t("home.tokenTotal", { count: formatTokens(period.tokens) }) : "",
    period.checks > 0 ? t("home.checks", { count: period.checks }) : "",
    period.cacheCostUsd > 0 ? t("home.cache", { cost: formatUsd(period.cacheCostUsd) }) : "",
    period.models.some((row) => row.unpricedCalls > 0)
      ? t("home.unpriced", {
          models: t.list(period.models.filter((row) => row.unpricedCalls > 0).map((row) => row.model)),
          count: period.unpricedCalls,
        })
      : "",
  ].filter(Boolean);
  const spendTotal = period.costUsd ?? 0;
  const spendTotalFormat = usdFormat(spendTotal);
  const tipped = tipIndex == null || buckets[tipIndex] == null ? null : buckets[tipIndex];
  const tippedModels = tipped
    ? period.models
        .filter((row) => tipped.models[row.key] > 0)
        .sort((a, b) => tipped.models[b.key] - tipped.models[a.key])
    : [];

  return (
    <div className="card spend" ref={cardRef}>
      <div className="spend-head">
        <div>
          <Stat
            value={
              // 数字动起来；显示不了的钱数（0、小到不细说的）退回 formatUsd 的纯文本
              spendTotalFormat ? (
                <NumberFlow value={usdValue(spendTotal)} format={spendTotalFormat} locales="en" />
              ) : (
                formatUsd(spendTotal)
              )
            }
            label={t(`home.spend.${periodName}`)}
          />
        </div>
        <div className="segmented">
          {PERIODS.map((id) => (
            <button
              key={id}
              type="button"
              className="segment"
              aria-pressed={periodName === id}
              onClick={() => {
                setPeriodName(id);
                setFocusKey(null);
                setTipIndex(null);
              }}
            >
              {t(`periods.${id}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="spend-chart">
        <div
          className="spend-plot"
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
            const edge = index < 2 ? "start" : index > buckets.length - 3 ? "end" : undefined;
            return (
              <div
                key={bucket.start}
                className="spend-col"
                data-index={index}
                data-active={tipIndex === index ? "" : undefined}
                data-future={bucket.future ? "" : undefined}
                data-zero={!bucket.future && bucket.costUsd === 0 ? "" : undefined}
              >
                {index === peakIndex ? (
                  <span className="spend-peak" data-edge={edge}>
                    {formatUsd(peak)}
                  </span>
                ) : null}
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
              </div>
            );
          })}
        </div>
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
      <p className="spend-note" title={t("home.estimate")}>
        {notes.join(" · ")}
      </p>
      <div className="spend-tip" ref={tipRef} hidden={tipped == null}>
        {tipped ? (
          <>
            <span className="spend-tip-head">{spanText(unit, new Date(tipped.start))}</span>
            <span className="spend-tip-value">{formatUsd(tipped.costUsd)}</span>
            {tippedModels.map((row) => (
              <span key={row.key} className="spend-tip-row">
                <ModelName row={row} />
                <span className="spend-tip-num">{formatUsd(tipped.models[row.key])}</span>
              </span>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}

export function Home({ insights, usage, appInfo, setup, onOpenModes }) {
  const empty = !insights || insights.activeDays === 0;
  const saved = insights && !empty ? flowSpan(insights.savedSeconds) : null;
  const time = insights && !empty ? flowSpan(insights.seconds) : null;
  const days = (count) => t("units.days", { count });
  // 四块统计卡各自比"近 7 天"和"再往前 7 天"；还没用过就不比
  const pct = (recent, previous) => (!empty ? pctChange(recent, previous) : null);
  const mode = setup?.plaza?.mode;
  const way = mode ? setup.plaza.ways[mode] : null;
  const ready = way ? !way.problem && way.needs.length === 0 : false;
  return (
    <section aria-labelledby="home-title">
      <PageHeader
        id="home-title"
        title={t("home.title")}
        lede={
          <div className="hotkey-strip">
            {FEATURES.filter(({ id }) => appInfo?.hotkeys?.[id]?.length > 0).map(({ id }) => (
              <span key={id} className="hotkey-pill">
                <Keycaps chords={appInfo.hotkeys[id]} />
                <span className="hotkey-pill-name">{t(`actions.${id}.name`)}</span>
              </span>
            ))}
          </div>
        }
        tools={
          mode ? (
            <button
              type="button"
              className="picker-trigger"
              title={t("home.mode.open")}
              aria-label={`${t("home.mode.label")} · ${modeName(mode)}`}
              onClick={onOpenModes}
            >
              <span className="dot" data-tone={ready ? "ok" : "problem"} />
              <span className="picker-trigger-label">{t("home.mode.label")}</span>
              <span>{modeName(mode)}</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          ) : null
        }
      />
      <div className="insights">
        <div className="stat-grid">
          <StatCard
            label={t("home.words")}
            value={empty ? null : <NumberFlow value={insights.words} format={COUNT_FORMAT} locales="en" />}
            unit={insights ? t("units.words", { count: insights.words }) : ""}
            pct={insights ? pct(insights.recent.words, insights.previous.words) : null}
            note={insights ? t("home.wordsToday", { count: insights.todayWords }) : null}
          />
          <StatCard
            label={t("home.saved")}
            value={saved?.value ?? null}
            unit={saved ? t(`units.${saved.unit}`) : ""}
            pct={insights ? pct(insights.recent.savedSeconds, insights.previous.savedSeconds) : null}
            note={t("home.savedEstimate", { wpm: TYPING_WPM })}
          />
          <StatCard
            label={t("home.speed")}
            value={empty ? null : <NumberFlow value={insights.wordsPerMinute} format={COUNT_FORMAT} locales="en" />}
            unit={t("units.wpm")}
            pct={insights ? pct(insights.recent.wordsPerMinute, insights.previous.wordsPerMinute) : null}
            note={insights ? t("home.speedRatio", { times: (insights.wordsPerMinute / TYPING_WPM).toFixed(1) }) : null}
          />
          <StatCard
            label={t("home.time")}
            value={time?.value ?? null}
            unit={time ? t(`units.${time.unit}`) : ""}
            pct={insights ? pct(insights.recent.seconds, insights.previous.seconds) : null}
            note={insights ? t("home.dictationTotal", { count: insights.dictations }) : null}
          />
        </div>
        <div className="card">
          <div className="streaks">
            <div>
              <Stat
                value={insights ? <NumberFlow value={insights.activeDays} format={COUNT_FORMAT} locales="en" /> : null}
                unit={insights ? days(insights.activeDays) : ""}
                label={t("home.active")}
              />
            </div>
            <div>
              <Stat
                value={
                  insights ? <NumberFlow value={insights.currentStreak} format={COUNT_FORMAT} locales="en" /> : null
                }
                unit={insights ? days(insights.currentStreak) : ""}
                label={t("home.streak")}
              />
            </div>
            <div>
              <Stat
                value={
                  insights ? <NumberFlow value={insights.longestStreak} format={COUNT_FORMAT} locales="en" /> : null
                }
                unit={insights ? days(insights.longestStreak) : ""}
                label={t("home.longest")}
              />
            </div>
          </div>
          <Heatmap insights={insights} />
        </div>
        <Spend usage={usage} />
      </div>
    </section>
  );
}
