import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

export function writeProductReview(file, sheet, dataDir) {
  const audio = sheet.rows.map((row) =>
    relative(dirname(file), resolve(dataDir, row.audio)).split("/").map(encodeURIComponent).join("/"),
  );
  const payload = JSON.stringify({ sheet, audio }).replaceAll("<", "\\u003c");
  const template = readFileSync(new URL("./product-review.html", import.meta.url), "utf8");
  writeFileSync(
    file,
    template.replace('"OHAA_LOCAL_REVIEW"', () => payload),
    { mode: 0o600, flag: "wx" },
  );
}
