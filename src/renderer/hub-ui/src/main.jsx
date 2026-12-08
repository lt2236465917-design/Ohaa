import { createRoot } from "react-dom/client";
import { App } from "./app.jsx";
import "./lib/i18n.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("主窗口缺少 #root");

// macOS 主窗口的侧栏是系统材质（main.mjs 的 vibrancy）：页面上不画侧栏的底，内容区兜实底；
// 没有材质的平台（Windows）侧栏还是自己画一层淡底
if (window.ohaa?.platform === "darwin") document.documentElement.dataset.vibrancy = "";

createRoot(root).render(<App />);
