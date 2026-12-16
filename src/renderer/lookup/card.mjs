// 划词卡片的页面：主进程交来这一次的样子（app/lookup/controller.mjs 的 view），这里画出来，量好卡片多高、
// 每个按钮在窗口里的哪一块，报回去（app/lookup/card-window.mjs 摆窗口、交给小帮手截）。
// 窗口点不到：点击是小帮手截下来、经主进程转过来的（onLookupClick）。展开语言选单这种只在页面里的事这里自己办，
// 别的动作由主进程直接处理，成功后才给出反馈。画面在 card-ui.mjs。

import { $ } from "../shared/dom.mjs";
import { localize, setLocale, t } from "../shared/i18n.mjs";
import { drawCard } from "./card-ui.mjs";

/** "已复制"留多久 */
const COPIED_MS = 1500;

localize();
const card = $("card");

/** 现在画的样子；没开着是 null */
let view = null;
/** 语言选单展开着没有：换一张卡片（view.id 变了）就收起 */
let menuOpen = false;
let copiedTimer = null;

function render() {
  drawCard(view, { menuOpen });
  report();
}

/** 这一块在窗口里的位置：没有动画（卡片只淡入），量出来的就是排好的位置 */
function regionOf(node) {
  const box = node.getBoundingClientRect();
  return { id: node.dataset.region, x: box.left, y: box.top, width: box.width, height: box.height };
}

/** 报卡片多高、哪几块要截：按钮在前，整张卡片最后（点在卡片的空白处也不能漏到下面的应用里，也不算点别处） */
function report() {
  if (!view) return;
  const buttons = [...card.querySelectorAll("[data-region]")].filter((node) => node.getClientRects().length > 0);
  const regions = [...buttons.map(regionOf), { ...regionOf(card), id: "card" }];
  window.ohaa.lookupLayout({
    revision: view.revision,
    height: Math.ceil(card.getBoundingClientRect().height),
    regions,
  });
}

function resetCopy() {
  clearTimeout(copiedTimer);
  $("copy-label").textContent = t("lookup.card.copy");
  $("copy").querySelector("use").setAttribute("href", "#i-copy");
}

window.ohaa.onLookupView((next) => {
  if (!next || next.id !== view?.id) menuOpen = false;
  if (!next || next.id !== view?.id || next.phase !== "done" || next.text !== view?.text) {
    resetCopy();
    $("text").scrollTop = 0;
  }
  view = next;
  render();
});

window.ohaa.onLookupClick(({ revision, id, copied }) => {
  if (!view || view.revision !== revision) return;
  if (id === "copy") {
    resetCopy();
    $("copy-label").textContent = t(copied ? "lookup.card.copied" : "lookup.card.copyFailed");
    if (copied) $("copy").querySelector("use").setAttribute("href", "#i-check");
    report();
    copiedTimer = setTimeout(() => {
      resetCopy();
      report();
    }, COPIED_MS);
    return;
  }
  if (id === "language") {
    menuOpen = !menuOpen;
    render();
    return;
  }
  if (id === "card") {
    // 点在卡片的空白处：收起展开着的语言选单
    if (menuOpen) {
      menuOpen = false;
      render();
    }
    return;
  }
  if (id.startsWith("pick:")) {
    menuOpen = false;
    render();
  }
});

// 卡片变高变矮（译文回来、展开选单、换了界面语言）都重报一次
new ResizeObserver(() => report()).observe(card);
window.addEventListener("resize", report);

// 译文长到要滚动时：指针停在译文上，让窗口收鼠标（滚轮才滚得动）；离开就还给下面的应用
const text = $("text");
text.addEventListener("pointerenter", () => {
  if (view && text.scrollHeight > text.clientHeight) window.ohaa.lookupScroll({ revision: view.revision, on: true });
});
text.addEventListener("pointerleave", () => {
  if (view) window.ohaa.lookupScroll({ revision: view.revision, on: false });
});

window.ohaa.onLocaleChanged((locale) => {
  setLocale(locale);
  resetCopy();
  localize();
  render();
});
