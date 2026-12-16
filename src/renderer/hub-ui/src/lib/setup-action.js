import { fixTarget } from "../../../hub/settings.mjs";
import { t } from "./i18n.js";
import { attempt, problemText } from "./talk.js";

export function fileSize(bytes) {
  return `${Math.max(1, Math.round((bytes ?? 0) / 1e6))} MB`;
}

function findFile(setup, id) {
  const files = setup?.plaza?.shelves?.transcribe?.find((group) => group.kind === "local")?.items;
  return files?.find((file) => file.choice === id);
}

export function missingDownload(setup) {
  if (setup?.localModel?.state !== "missing" || !setup.switchable || !setup.plaza?.shelves) return null;
  const target = fixTarget(setup);
  if (target.route !== "models" || target.tab === "keys") return null;
  const { plaza } = setup;
  const need = plaza.ways[plaza.mode]?.needs.find((entry) => entry.kind === "download");
  if (!need) return null;
  const file = findFile(setup, need.model);
  return file && !file.installed && !file.download && file.bytes > 0 ? file : null;
}

// 下载接口只表示请求已接受。根据刷新后的文件状态反馈，不能提前宣布就绪。
export async function changeDownload(file, { refresh, say }) {
  const result = await attempt(() =>
    file.download ? window.ohaa.cancelDownload(file.choice) : window.ohaa.downloadModel(file.choice),
  );
  const next = await refresh();
  if (!result.ok) {
    say([t("plaza.actionFailed"), problemText(result.problem)].filter(Boolean).join(" · "), { tone: "error" });
    return;
  }
  if (file.download) return say(t("plaza.toast.canceled"));
  const current = findFile(next, file.choice);
  if (current?.installed) say(t("plaza.toast.downloaded"), { tone: "success" });
  else if (current?.download) say(t("plaza.toast.started"));
}

export function showSetupBanner(setup, route) {
  if (route === "home" || !setup?.summary) return false;
  const { missing, degraded } = setup.summary;
  if (!missing?.length) return Boolean(degraded);
  if (route !== "models") return true;
  // 引擎页的模型卡已经提供下载、进度和密钥入口。仍保留权限、验证失败等独立问题。
  const needs = setup.plaza?.ways[setup.plaza.mode]?.needs ?? [];
  return missing.some((item) => {
    if (item?.key === "setup.missing.key") {
      return setup.key?.state !== "missing" || !needs.some((need) => need.kind === "key");
    }
    if (item?.key === "setup.missing.localModel" || item?.key === "setup.missing.localModelDownloading") {
      return setup.localModel?.state !== "missing" || !needs.some((need) => need.kind === "download");
    }
    return true;
  });
}

export function fixLabel(setup) {
  const { tab, route, pane } = fixTarget(setup);
  if (tab === "keys") return t("plaza.actions.configureKey");
  const file = missingDownload(setup);
  if (file) return t("plaza.actions.download", { size: fileSize(file.bytes) });
  if (route) return t("hub.fixModel");
  if (pane === "permissions") return t("hotkeyRecord.repair");
  if (pane === "hotkeys") return t("hub.fixHotkeys");
  return t("hub.fix");
}

export function missingText(items) {
  const labels = items.map((item) => (item?.key === "setup.missing.key" ? t("hub.keyName", item.params) : item));
  return t("hub.missing", { items: t.list(labels) });
}
