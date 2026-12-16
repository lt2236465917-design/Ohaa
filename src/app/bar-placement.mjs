import { LANGUAGES } from "../languages.mjs";

// 透明窗口留出阴影、预览和语言菜单的空间。单位是页面上的 CSS 像素。
export const BAR_SIZE = { width: 380, height: 310 };
const ACTIONS = new Set([
  "cancel",
  "confirm",
  "use-transcript",
  "disabled-confirm",
  "chip",
  ...LANGUAGES.map(({ id }) => `chip:${id}`),
]);
const DISPLAY_EVENTS = ["display-added", "display-removed", "display-metrics-changed"];

// 开始时落在指针所在的屏幕，过程中不追着指针跑。显示器拔插或缩放时重算，
// 先把 Chromium 的 CSS 像素换成 DIP，Windows 再由 Electron 换成钩子的物理像素。
export function createBarControls({ bar, screen, windows, send, release }) {
  let revision = 0;
  let active = new Map();
  let layout = null;
  let displayId;
  let scale;

  function place(follow = true) {
    const display =
      (!follow && screen.getAllDisplays().find(({ id }) => id === displayId)) ||
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    displayId = display.id;
    scale = bar.webContents.getZoomFactor();
    const area = display.workArea;
    const width = Math.min(area.width, Math.ceil(BAR_SIZE.width * scale));
    const height = Math.min(area.height, Math.ceil(BAR_SIZE.height * scale));
    const bounds = {
      x: Math.round(area.x + (area.width - width) / 2),
      y: area.y + area.height - height,
      width,
      height,
    };
    const previous = bar.getBounds();
    if (Object.keys(bounds).some((key) => bounds[key] !== previous[key])) bar.setBounds(bounds);
  }

  function clear() {
    layout = null;
    active.clear();
  }

  function capture(regions) {
    if (
      bar.isDestroyed() ||
      !bar.isVisible() ||
      !Array.isArray(regions) ||
      !regions.length ||
      regions.length > ACTIONS.size ||
      new Set(regions.map((r) => r?.id)).size !== regions.length
    )
      return false;
    if (bar.webContents.getZoomFactor() !== scale) place(false);
    const bounds = bar.getBounds();
    const onScreen = [];
    const actions = new Map();
    const version = ++revision;
    for (const r of regions) {
      if (
        !ACTIONS.has(r?.id) ||
        ![r.x, r.y, r.width, r.height].every(Number.isFinite) ||
        r.width <= 0 ||
        r.height <= 0 ||
        r.width > BAR_SIZE.width ||
        r.height > BAR_SIZE.height
      )
        return false;
      // 扩大的点击热区可以碰到窗口边缘，但不能拦截窗口之外的输入。
      const x = Math.max(0, Math.round(r.x * scale));
      const y = Math.max(0, Math.round(r.y * scale));
      const right = Math.min(bounds.width, Math.round((r.x + r.width) * scale));
      const bottom = Math.min(bounds.height, Math.round((r.y + r.height) * scale));
      if (right <= x || bottom <= y) continue;
      const rect = { x: bounds.x + x, y: bounds.y + y, width: right - x, height: bottom - y };
      const id = `bar${version}.${r.id}`;
      actions.set(id, r.id);
      onScreen.push({ id, ...(windows ? screen.dipToScreenRect(bar, rect) : rect) });
    }
    if (!onScreen.length) return false;
    layout = regions;
    active = actions;
    send(onScreen);
    return true;
  }

  function relocate() {
    if (bar.isDestroyed() || !bar.isVisible()) return;
    place(false);
    if (layout && !capture(layout)) release();
  }
  for (const event of DISPLAY_EVENTS) screen.on(event, relocate);
  bar.once("closed", () => {
    clear();
    for (const event of DISPLAY_EVENTS) screen.off(event, relocate);
  });
  return { place, capture, clear, action: (id) => active.get(id) };
}
