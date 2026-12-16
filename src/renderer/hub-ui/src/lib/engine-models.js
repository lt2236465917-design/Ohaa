import { lookupView } from "../../../hub/engine/lookup-view.mjs";
import { itemName, MODE_ROLES, makerName, plazaView } from "../../../hub/engine/plaza-view.mjs";
import { platformName } from "../../../shared/dom.mjs";
import { t } from "./i18n.js";

export const voiceRoles = (mode) => MODE_ROLES[mode] ?? [];

export function optionId(group, item) {
  if (group.kind === "custom") return "custom";
  if (group.kind === "local") return item.choice;
  return `${group.id}::${item.name}`;
}

export function localItems(plaza) {
  return plaza.shelves.transcribe.find((group) => group.kind === "local")?.items ?? [];
}

function effortsOf(view, group, item, role) {
  if (group.kind === "local") {
    return [{ id: item.backend || "local", label: "" }];
  }
  if (group.kind === "custom") {
    return [{ id: "custom", label: view.customNow().model, hint: t("plaza.custom.desc") }];
  }
  const via = role ? view.viaOf(role, group) : view.viaOf(group);
  return group.channels
    .filter((id) => item.offers?.[id])
    .map((id) => ({
      id,
      label: platformName(view.platformOf(id) ?? { id, name: id }),
      hint: [
        view.hasKey(id) ? t("plaza.channel.keyed") : t("plaza.channel.noKey"),
        item.offers[id].unverified && t("plaza.tags.unverified"),
      ]
        .filter(Boolean)
        .join(" · "),
      defaulted: id === via,
    }));
}

function blurb(view, group, item, role) {
  const blocker = role ? view.blocker(role, group, item) : view.blocker(group, item);
  if (blocker === "download")
    return item.problem
      ? t("plaza.files.failed")
      : item.partial
        ? t("plaza.files.paused")
        : t("plaza.state.notDownloaded");
  if (blocker === "downloading") {
    const download = item.download;
    const percent = download?.total ? Math.floor((download.received / download.total) * 100) : 0;
    return `${t("plaza.state.downloading")} ${percent}%`;
  }
  if (blocker === "key") return t("plaza.notice.noKey");
  if (blocker === "custom") return t("plaza.notice.custom");
  return makerName(group);
}

function toOption(view, group, item, role) {
  const efforts = effortsOf(view, group, item, role);
  if (efforts.length === 0) return null;
  const via = group.kind === "cloud" ? (role ? view.viaOf(role, group) : view.viaOf(group)) : efforts[0].id;
  return {
    id: optionId(group, item),
    name: itemName(group, item, { withBuild: true }),
    description: blurb(view, group, item, role),
    efforts,
    defaultEffort: via,
  };
}

export function modelsForRole(plaza, role, via) {
  const view = plazaView(plaza, { via, custom: { form: null, draft: null } });
  const options = [];
  for (const group of plaza.shelves[role] ?? []) {
    if (plaza.mode === "private" && role === "transcribe" && group.kind !== "local") continue;
    for (const item of group.items) {
      const option = toOption(view, group, item, role);
      if (option) options.push(option);
    }
  }
  const spot = view.chosenSpot(role);
  const value = spot
    ? {
        model: optionId(spot.group, spot.item),
        effort:
          spot.group.kind === "cloud"
            ? view.viaOf(role, spot.group)
            : spot.group.kind === "custom"
              ? "custom"
              : spot.item.backend || "local",
      }
    : null;
  return { view, options, value };
}

export function locateRole(plaza, role, modelId, via, effort) {
  const nextVia = { ...via };
  let found = null;
  for (const group of plaza.shelves[role] ?? []) {
    if (plaza.mode === "private" && role === "transcribe" && group.kind !== "local") continue;
    for (const item of group.items) {
      if (optionId(group, item) !== modelId) continue;
      if (group.kind === "cloud") nextVia[group.id] = effort;
      found = { group, item };
    }
  }
  if (!found) return null;
  return { ...found, via: nextVia, view: plazaView(plaza, { via: nextVia, custom: { form: null, draft: null } }) };
}

export function modelsForLookup(setup, via) {
  const view = lookupView(setup, { via });
  const options = [];
  for (const group of setup.plaza.shelves.lookup ?? []) {
    for (const item of group.items) {
      const option = toOption(view, group, item);
      if (option) options.push(option);
    }
  }
  const spot = view.chosenSpot();
  const value = spot
    ? {
        model: optionId(spot.group, spot.item),
        effort: spot.group.kind === "cloud" ? view.viaOf(spot.group) : "custom",
      }
    : null;
  return { view, options, value };
}

export function locateLookup(setup, modelId, via, effort) {
  const nextVia = { ...via };
  let found = null;
  for (const group of setup.plaza.shelves.lookup ?? []) {
    for (const item of group.items) {
      if (optionId(group, item) !== modelId) continue;
      if (group.kind === "cloud") nextVia[group.id] = effort;
      found = { group, item };
    }
  }
  if (!found) return null;
  return { ...found, via: nextVia, view: lookupView(setup, { via: nextVia }) };
}
