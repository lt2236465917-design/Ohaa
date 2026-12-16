import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export const fileLink = (dir, target) => relative(dir, target).split(sep).map(encodeURIComponent).join("/");
export const shellPath = (target) => `'${(relative(process.cwd(), target) || ".").replaceAll("'", "'\\''")}'`;

export const escapeHtml = (value) =>
  String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const percent = (n) => (Number.isFinite(n) ? `${(100 * n).toFixed(1)}%` : "—");
export const fraction = (n, total) => (total ? `${n}/${total} · ${percent(n / total)}` : "—");
export const ms = (n) => (Number.isFinite(n) ? `${Math.round(n)} ms` : "—");

export function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const at = (p) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return { count: sorted.length, p50: at(0.5), p95: at(0.95) };
}

export function table(headers, rows) {
  const cells = (row, tag) => row.map((value) => `<${tag}>${escapeHtml(value)}</${tag}>`).join("");
  return rows.length
    ? `<div class="grid"><table><thead><tr>${cells(headers, "th")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody></table></div>`
    : "<p>暂无可评样本</p>";
}

export function cards(items) {
  return `<div class="cards">${items
    .map(
      ([label, value, detail]) =>
        `<article>${escapeHtml(label)}<strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></article>`,
    )
    .join("")}</div>`;
}

export function page({ title, eyebrow, takeaway, tone = "review", body }) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; media-src 'self' file:">
  <title>Ohaa · ${escapeHtml(title)}</title>
  <style>
    :root{color-scheme:light dark;--paper:#f6f5ef;--ink:#202f2b;--muted:#51645f;--line:#d7dfd9;--panel:#fff;
      --accent:#135d4d;--review:#8a4a06;--risk:#a23221;--soft:#e9eee9}
    @media(prefers-color-scheme:dark){:root{--paper:#141c19;--ink:#e8f2ee;--muted:#afc1bb;--panel:#1c2925;
      --line:#394942;--accent:#95ddc8;--review:#f6bc70;--risk:#ff9789;--soft:#23362f}}
    *{box-sizing:border-box}body{max-width:1120px;margin:0 auto;padding:4vh max(1rem,3vw);background:var(--paper);
      color:var(--ink);font:15px/1.65 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
    header,footer{display:flex;flex-wrap:wrap;gap:1rem;justify-content:space-between;color:var(--muted);font-size:13px}
    header{border-bottom:1px solid var(--line);padding-bottom:1rem}b,a,summary{color:var(--accent)}h1{font-size:clamp(24px,4vw,35px);line-height:1.4;margin:1em 0 .5em}
    h2{font-size:20px;margin:2em 0 .6em}h3{font-size:16px;margin:1.6em 0 .4em}p,small,li{color:var(--muted)}
    .takeaway{font-size:17px;border-left:4px solid currentColor;padding:.3em 1em;color:var(--accent)}
    .risk{color:var(--risk)}.review{color:var(--review)}.cards{display:grid;gap:.8rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,202px),1fr));margin:1.5rem 0}
    article,.grid,details,pre{border:1px solid var(--line);background:var(--panel);border-radius:12px}
    article+article{margin-top:.8rem}.cards article{margin-top:0}article h3{margin:.45rem 0}article p{margin:.55rem 0}
    a{text-underline-offset:.2em}a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:.25rem}
    article,details,pre{padding:1rem}article strong{display:block;font-weight:620;font-size:25px;margin:.18em 0}small{font-size:13px}
    .grid{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;text-align:left}th,td{padding:.65rem .85rem;vertical-align:top}
    th{background:var(--soft);font-weight:550;white-space:nowrap}td{border-top:1px solid var(--line);min-width:5rem;white-space:pre-wrap}
    tr:hover td{background:var(--soft)}summary{cursor:pointer;font-weight:550}details{margin:.55rem 0}pre{white-space:pre-wrap}
    audio{width:min(100%,26rem)}footer{border-top:1px solid var(--line);padding:1rem 0;margin-top:2rem}
  </style></head><body><header><b>Ohaa　/　产品评测</b><span>${escapeHtml(eyebrow)}</span></header>
  <main><h1>${escapeHtml(title)}</h1><p class="takeaway ${tone}">${escapeHtml(takeaway)}</p>${body}</main>
  <footer>本机报告 · 空缺值不计为零<span>Ohaa</span></footer></body></html>`;
}

// Keep each evidence snapshot. A repeated command may reuse exactly the same report.
export function saveDashboard(dir, stem, report, html, key) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const base = join(resolve(dir), `${stem}-${key([report, html]).slice(0, 16)}`);
  for (const [ext, content] of [
    ["json", `${JSON.stringify(report, null, 2)}\n`],
    ["html", html],
  ]) {
    const file = `${base}.${ext}`;
    try {
      writeFileSync(file, content, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST" || readFileSync(file, "utf8") !== content) throw error;
    }
    console.log(file);
  }
}
