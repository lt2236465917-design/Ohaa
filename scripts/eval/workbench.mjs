import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { answerIssue, validDraft } from "./labels.mjs";
import { buildReview } from "./review.mjs";

const SYSTEM_PLAYER = "/usr/bin/afplay";
const MAX_PROGRESS_BYTES = 2 * 1024 * 1024;

function checkedProgress(value, dataset, ids) {
  const own = (object, predicate) =>
    object &&
    typeof object === "object" &&
    !Array.isArray(object) &&
    Object.entries(object).every(([id, entry]) => ids.has(id) && predicate(entry));
  const { answers, workbench, judgments } = value ?? {};
  if (
    value?.dataset !== dataset ||
    !own(answers, (answer) => !answerIssue(answer)) ||
    (judgments !== undefined &&
      (!judgments ||
        Array.isArray(judgments) ||
        typeof judgments !== "object" ||
        !Object.entries(judgments).every(
          ([hash, entries]) =>
            /^[a-f0-9]{64}$/.test(hash) &&
            own(entries, (entry) => entry && typeof entry === "object" && !Array.isArray(entry)),
        ))) ||
    (workbench &&
      (!own(workbench.drafts, validDraft) || !["priority", "all"].includes(workbench.scope) || !ids.has(workbench.id)))
  )
    throw Error("校对进度与评测集不匹配");
  return { dataset, answers, ...(workbench ? { workbench } : {}), ...(judgments ? { judgments } : {}) };
}

function writeProgress(file, data) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

async function bodyOf(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Error("请求过大");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

/** 播放只经本机扬声器。浏览器可选 ID，无法指定本地路径或执行参数。 */
export async function startWorkbench({ data, playback, path, view, restore, spawnPlayer = null }) {
  if (!spawnPlayer && !existsSync(SYSTEM_PLAYER)) throw Error("系统播放器不可用，请使用静态评测页");
  const startPlayer = spawnPlayer ?? ((wav) => spawn(SYSTEM_PLAYER, [wav], { stdio: "ignore" }));
  const ids = new Set(data.cases.map(({ id }) => id));
  const progressFile = path("workbench-progress.json");
  let progress = existsSync(progressFile)
    ? checkedProgress(JSON.parse(readFileSync(progressFile, "utf8")), data.dataset, ids)
    : restore && checkedProgress(restore, data.dataset, ids);
  if (progress && !existsSync(progressFile)) writeProgress(progressFile, progress);

  const channel = `/${randomBytes(24).toString("hex")}/`;
  let origin;
  let active;
  const stop = () => active?.kill();
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    const send = (status, content = "", type = "text/plain; charset=utf-8") => {
      if (!response.destroyed && !response.writableEnded)
        response.writeHead(status, { "Content-Type": type }).end(content);
    };
    if (!origin || `http://${request.headers.host}` !== origin) return send(403);
    if (request.method === "GET" && request.url === channel) {
      return send(200, buildReview({ ...view, systemPlayback: true, progress }), "text/html; charset=utf-8");
    }
    if (request.url !== `${channel}play` && request.url !== `${channel}progress`) return send(404);
    if (request.headers.origin !== origin || request.headers["content-type"] !== "application/json") return send(403);
    if (request.method === "PUT" && request.url.endsWith("/progress")) {
      let next;
      try {
        next = checkedProgress(await bodyOf(request, MAX_PROGRESS_BYTES), data.dataset, ids);
      } catch {
        return send(400);
      }
      try {
        writeProgress(progressFile, next);
        progress = next;
        return send(204);
      } catch {
        return send(500);
      }
    }
    if (request.method !== "POST" || !request.url.endsWith("/play")) return send(405);
    let wav;
    try {
      const { id } = await bodyOf(request, 256);
      wav = playback.get(id);
    } catch {
      return send(400);
    }
    if (!wav) return send(404);
    if (response.destroyed) return;
    stop();
    let player;
    try {
      player = startPlayer(path(wav));
    } catch {
      return send(502);
    }
    active = player;
    response.once("close", () => {
      if (active === player) stop();
    });
    player.once("error", () => {
      if (active === player) active = null;
      send(502);
    });
    player.once("close", (code) => {
      if (active === player) active = null;
      send(code === 0 ? 204 : 502);
    });
  });
  server.once("close", stop);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { url: origin + channel, server };
}
