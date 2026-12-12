import { createRoot } from "react-dom/client";
import { App } from "./app.jsx";
import { t } from "./lib/i18n.js";
import "./styles.css";

document.documentElement.lang = t.locale;
const root = document.getElementById("root");
if (!root) throw new Error("主窗口缺少 #root");
createRoot(root).render(<App />);
