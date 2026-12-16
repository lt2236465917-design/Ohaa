import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

export function writeProductReview(file, sheet, dataDir, script = null) {
  const audio = sheet.rows.map((row) =>
    relative(dirname(file), resolve(dataDir, row.audio)).split(sep).map(encodeURIComponent).join("/"),
  );
  const payload = JSON.stringify({ sheet, audio }).replaceAll("<", "\\u003c");
  const source = readFileSync(new URL("./product-review.html", import.meta.url), "utf8");
  const template = script ? source.replace(/<script>[\s\S]*?<\/script>/u, () => `<script>${script}</script>`) : source;
  writeFileSync(
    file,
    template.replace('"OHAA_LOCAL_REVIEW"', () => payload),
    { mode: 0o600, flag: "wx" },
  );
}
