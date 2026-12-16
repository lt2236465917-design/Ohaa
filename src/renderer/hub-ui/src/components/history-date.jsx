import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { dayKey } from "../../../../usage/insights.mjs";

// 与热力图和历史筛选共用本机日历。按日历翻页，避免 UTC 和夏令时跨日。
function shiftDay(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

function shiftMonth(date, months) {
  const year = date.getFullYear();
  const month = date.getMonth() + months;
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(last, date.getDate()), 12);
}

const format = (date, options) => date.toLocaleDateString(t.locale, options);

const parseDay = (value) => new Date(`${value}T12:00:00`);
function focusDay(node) {
  node?.focus({ preventScroll: true });
}

function Calendar({ value, onChoose }) {
  const [today] = useState(() => shiftDay(new Date(), 0));
  const [cursor, setCursor] = useState(() => (value ? parseDay(value) : today));
  const [months, setMonths] = useState(false);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1, 12);
  const step = months ? 12 : 1;
  const heading = format(cursor, months ? { year: "numeric" } : { year: "numeric", month: "long" });
  const inFuture = (date) => date > today;

  function move(date) {
    if (date.getFullYear() >= 1000) setCursor(inFuture(date) ? today : date);
  }

  function navigate(event) {
    const column = months ? month % 3 : cursor.getDay();
    const columns = months ? 3 : 7;
    const offset = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
      Home: -column,
      End: columns - 1 - column,
    }[event.key];
    if (offset !== undefined) move(months ? shiftMonth(cursor, offset) : shiftDay(cursor, offset));
    else if (event.key === "PageUp" || event.key === "PageDown") {
      move(shiftMonth(cursor, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : step)));
    } else return;
    event.preventDefault();
  }

  return (
    <>
      <div className="calendar-header">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(months ? "history.previousYear" : "history.previousMonth")}
          disabled={year === 1000 && (months || month === 0)}
          onClick={() => move(shiftMonth(cursor, -step))}
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
        </Button>
        <Button
          variant="ghost"
          className="gap-1 px-2 font-semibold"
          onClick={() => setMonths(!months)}
          title={t(months ? "history.pickDay" : "history.pickMonth")}
        >
          <span aria-live="polite">{heading}</span>
          <ChevronDown aria-hidden="true" className={months ? "size-3.5 rotate-180" : "size-3.5"} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(months ? "history.nextYear" : "history.nextMonth")}
          disabled={year === today.getFullYear() && (months || month === today.getMonth())}
          onClick={() => move(shiftMonth(cursor, step))}
        >
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <div className={months ? "calendar-months" : "calendar-days"}>
        {!months &&
          Array.from({ length: 7 }, (_, index) => {
            const date = shiftDay(first, index - first.getDay());
            return (
              <span key={date.getDay()} aria-hidden="true">
                {format(date, { weekday: t.locale.startsWith("zh") ? "narrow" : "short" })}
              </span>
            );
          })}
        {Array.from({ length: months ? 12 : 42 }, (_, index) => {
          const date = months ? new Date(year, index, 1, 12) : shiftDay(first, index - first.getDay());
          const key = dayKey(date);
          const current = months ? index === month : key === dayKey(cursor);
          const selected = months ? value.startsWith(key.slice(0, 7)) : key === value;
          return (
            <button
              type="button"
              key={months ? index : key}
              className="calendar-cell"
              ref={current ? focusDay : null}
              tabIndex={current ? 0 : -1}
              aria-label={format(date, months ? { year: "numeric", month: "long" } : { dateStyle: "full" })}
              aria-pressed={selected}
              aria-current={!months && key === dayKey(today) ? "date" : undefined}
              data-day={months ? undefined : key}
              data-outside={!months && date.getMonth() !== month ? "" : undefined}
              disabled={date.getFullYear() < 1000 || inFuture(date)}
              onKeyDown={navigate}
              onClick={() => {
                if (!months) return onChoose(key);
                move(shiftMonth(cursor, index - month));
                setMonths(false);
              }}
            >
              {months ? format(date, { month: t.locale.startsWith("zh") ? "short" : "long" }) : date.getDate()}
            </button>
          );
        })}
      </div>
      <div className="calendar-footer">
        <Button
          size="sm"
          variant="ghost"
          className="mr-auto px-2 text-muted-foreground"
          disabled={!value}
          onClick={() => onChoose("")}
        >
          {t("history.clearDay")}
        </Button>
        <Button size="sm" variant="ghost" className="px-2" onClick={() => onChoose(dayKey(shiftDay(today, -1)))}>
          {t("history.yesterday")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="px-2 font-semibold text-primary"
          onClick={() => onChoose(dayKey(today))}
        >
          {t("history.today")}
        </Button>
      </div>
    </>
  );
}

export function HistoryDate({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const panel = useRef(null);
  const label = value
    ? format(parseDay(value), { year: "numeric", month: "2-digit", day: "2-digit" })
    : t("history.day");
  // 触发器随历史列表滚动时收起日历，避免焦点留在视口外。
  useEffect(() => {
    if (!open) return;
    const list = trigger.current.closest("main");
    const dismiss = () => panel.current?.hidePopover();
    list?.addEventListener("scroll", dismiss);
    return () => list?.removeEventListener("scroll", dismiss);
  }, [open]);

  function dismissOnLeave(event) {
    const next = event.relatedTarget;
    if (open && next && next !== trigger.current && !panel.current?.contains(next)) panel.current?.hidePopover();
  }
  function choose(day) {
    panel.current.hidePopover();
    trigger.current.focus({ preventScroll: true });
    if (day !== value) onChange(day);
  }
  return (
    <>
      <Button
        ref={trigger}
        id="history-day-filter"
        value={value}
        variant="secondary"
        className="history-date"
        aria-label={value ? `${t("history.day")} · ${label}` : label}
        popoverTarget="history-calendar"
        aria-haspopup="dialog"
        aria-expanded={open}
        onBlur={dismissOnLeave}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            panel.current.showPopover();
          }
        }}
      >
        {label}
        <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
      </Button>
      <dialog
        ref={panel}
        id="history-calendar"
        className="calendar-panel"
        popover="auto"
        aria-label={t("history.day")}
        onToggle={(event) => setOpen(event.currentTarget.matches(":popover-open"))}
        onBlur={dismissOnLeave}
      >
        {open && <Calendar value={value} onChoose={choose} />}
      </dialog>
    </>
  );
}
