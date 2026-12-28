import { createRoot } from "react-dom/client";
import { App } from "./app.jsx";
import { t } from "./lib/i18n.js";
import "./styles.css";

const NAV_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
window.addEventListener(
  "keydown",
  (event) => {
    if (NAV_KEYS.has(event.key)) document.documentElement.dataset.focusMode = "keyboard";
  },
  true,
);
window.addEventListener(
  "pointerdown",
  () => {
    delete document.documentElement.dataset.focusMode;
  },
  true,
);

document.documentElement.lang = t.locale;
const root = document.getElementById("root");
if (!root) throw new Error("主窗口缺少 #root");
createRoot(root).render(<App />);
