import { PROVIDER_ICON_PATHS } from "../../../shared/provider-icons.mjs";

export function ProviderMark({ id }) {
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
