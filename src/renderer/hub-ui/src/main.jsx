import { createRoot } from "react-dom/client";
import { App } from "./app.jsx";
import "./lib/i18n.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("主窗口缺少 #root");
createRoot(root).render(<App />);
