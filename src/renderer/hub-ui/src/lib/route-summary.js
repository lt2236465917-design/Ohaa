import { platformName } from "../../../shared/dom.mjs";
import { t } from "./i18n.js";

// 依据实际所选的每一步说明数据流向，混合识别的转文字服务也可能在云端。
// 首页和重新处理录音确认框共用。划词翻译另有自己的设置。
export function routeSummary(hops, platforms = [], context = false) {
  if (!hops?.length) return "";
  const localAudio = hops.some((hop) => hop.role === "transcribe" && hop.platform === "local");
  const items = [];
  for (const hop of hops) {
    if (hop.platform === "local" || hop.onDevice) continue;
    const platform =
      hop.platform === "custom"
        ? t("plaza.custom.name")
        : platformName(platforms.find((item) => item.id === hop.platform) ?? { id: hop.platform, name: hop.platform });
    const text = localAudio ? "home.localText" : "home.sendText";
    items.push(t(hop.role === "polish" ? text : "home.sendAudio", { platform }));
  }
  if (!items.length) return t("home.onDevice");
  if (context) items.push(t("home.sendContext"));
  return items.join(" · ");
}
