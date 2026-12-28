import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { findTheme } from "../../../../themes/index.mjs";

const ARROW_STEPS = new Map([
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
  ["ArrowRight", 1],
  ["ArrowDown", 1],
]);

export function ThemeDot({ id, className }) {
  const theme = findTheme(id);
  if (!theme) return null;

  const { primary, glow, border } = theme.window.light;
  const backgroundImage =
    theme.id === "ink"
      ? `linear-gradient(135deg, ${primary} 50%, ${border} 50%)`
      : `linear-gradient(135deg, ${primary}, ${glow})`;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-4 shrink-0 rounded-full inset-ring-1 inset-ring-black/15 dark:inset-ring-white/20",
        className,
      )}
      style={{ backgroundImage }}
    />
  );
}

export function ThemeSwatches({ id, label, value, choices, onValueChange }) {
  const tabStop = choices.includes(value) ? value : choices[0];

  function moveSelection(event, index) {
    const step = ARROW_STEPS.get(event.key);
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + choices.length) % choices.length;
    event.currentTarget.parentElement.children[next].focus();
    onValueChange(choices[next]);
  }

  return (
    <div id={id} role="radiogroup" aria-label={label} className="flex max-w-56 flex-wrap justify-end gap-1 p-1.5">
      {choices.map((themeId, index) => {
        const checked = themeId === value;
        const name = t(`themes.${themeId}.name`);
        const describe = t(`themes.${themeId}.describe`);
        return (
          // biome-ignore lint/a11y/useSemanticElements: the button displays a swatch and a selection dot
          <button
            key={themeId}
            type="button"
            role="radio"
            tabIndex={themeId === tabStop ? 0 : -1}
            aria-checked={checked}
            aria-label={name}
            title={`${name} · ${describe}`}
            data-theme-id={themeId}
            onClick={() => onValueChange(themeId)}
            onKeyDown={(event) => moveSelection(event, index)}
            className={cn(
              "relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-full p-1 outline-hidden",
              "hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground",
              "motion-safe:transition-transform motion-reduce:hover:scale-100",
            )}
          >
            <span
              className={cn(
                "relative grid size-full place-items-center rounded-full",
                checked && "ring-2 ring-ring ring-offset-2 ring-offset-background",
              )}
            >
              <ThemeDot id={themeId} className="size-full" />
              {checked && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute size-1.5 rounded-full bg-white ring-1 ring-black/35"
                />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
