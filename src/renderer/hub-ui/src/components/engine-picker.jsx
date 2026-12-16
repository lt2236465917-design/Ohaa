import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/form";
import { t } from "@/lib/i18n";

// 显式列出每个型号的可用渠道。方向键只浏览，回车或点击才更改；当前值始终来自已生效的配置。
export function EnginePicker({ id, pack, onChange, disabled, label, fallback }) {
  const rows = pack.options.flatMap((option) =>
    option.efforts.map((channel) => ({
      id: JSON.stringify([option.id, channel.id]),
      model: option.id,
      name: option.name,
      effort: channel.id,
      channel: channel.label,
      description: channel.hint || option.description,
    })),
  );
  const selected = rows.find((row) => row.model === pack.value?.model && row.effort === pack.value?.effort);
  const title = [selected?.name ?? fallback, selected?.channel].filter(Boolean).join(" · ") || t("plaza.unchosen");
  return (
    <Select
      disabled={disabled}
      value={selected?.id ?? ""}
      onValueChange={(value) => {
        const row = rows.find((item) => item.id === value);
        if (row) onChange(row);
      }}
    >
      <SelectTrigger id={id} className="engine-picker" aria-label={`${label} · ${title}`} title={title}>
        <span className="min-w-0 text-left wrap-anywhere">
          {selected?.name ?? title}
          {selected?.channel && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">{selected.channel}</span>
          )}
        </span>
      </SelectTrigger>
      <SelectContent className="engine-menu" aria-label={label}>
        {rows.map((row) => (
          <SelectItem key={row.id} value={row.id} textValue={row.name}>
            <span className="block font-medium wrap-anywhere">{row.name}</span>{" "}
            {(row.channel || row.description) && (
              <span className="mt-0.5 block text-xs text-muted-foreground wrap-anywhere">
                {[row.channel, row.description].filter(Boolean).join(" · ")}
              </span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
