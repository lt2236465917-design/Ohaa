import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { LocalizedError, msg } from "../i18n/index.mjs";
import { run } from "./exec.mjs";
import { CHANNEL, CHANNEL_FORMAT, latestPath, packageForTarget, TARGETS, versionDir } from "./layout.mjs";
import { parseVersion } from "./versions.mjs";

// 用 curl 和安装脚本认同一套代理；Windows 10 起自带 curl.exe。
export const DOWNLOAD_URL = "https://github.com/lt2236465917-design/Ohaa/releases";

/** OHAA_INSTALL_BASE 可以是网址，也可以是发布目录 */
export function downloadBase(env) {
  const base = env.OHAA_INSTALL_BASE || DOWNLOAD_URL;
  if (/^[A-Za-z]:[\\/]/.test(base)) {
    const [drive, ...parts] = base.replaceAll("\\", "/").split("/");
    return `file:///${drive}/${parts.map(encodeURIComponent).join("/")}`.replace(/\/+$/, "");
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) return base.replace(/\/+$/, "");
  return pathToFileURL(resolve(base)).href.replace(/\/+$/, "");
}

// 跳转不能降级到 HTTP：channel.json 本身没有校验值。
const NO_DOWNGRADE = ["--proto-redir", "=https"];
const SHA256 = /^[0-9a-f]{64}$/;

function validEntry(target, entry) {
  return (
    entry !== null &&
    typeof entry === "object" &&
    !Array.isArray(entry) &&
    entry.file === packageForTarget(target) &&
    typeof entry.sha256 === "string" &&
    SHA256.test(entry.sha256) &&
    Number.isSafeInteger(entry.size) &&
    entry.size > 0 &&
    entry.size <= 2 * 1024 ** 3
  );
}

/** 核对版本、目标文件名、大小和校验值，不能让发布清单指定任意本机路径 */
export function parseChannel(text) {
  const shown = JSON.stringify(String(text).slice(0, 80));
  let channel;
  try {
    channel = JSON.parse(text);
  } catch {
    throw new LocalizedError(msg("update.badChannel", { value: shown }));
  }
  const version = parseVersion(channel?.version);
  if (Number.isInteger(channel?.format) && channel.format > CHANNEL_FORMAT) {
    throw new LocalizedError(msg("update.reinstall", { version: version ?? String(channel.version) }));
  }
  if (channel?.format !== CHANNEL_FORMAT) throw new LocalizedError(msg("update.badChannel", { value: shown }));
  if (version === null) throw new LocalizedError(msg("update.badVersion", { value: JSON.stringify(channel.version) }));
  const targets = channel.targets;
  const valid =
    typeof channel.electron === "string" &&
    parseVersion(channel.electron) !== null &&
    targets !== null &&
    typeof targets === "object" &&
    !Array.isArray(targets) &&
    Object.entries(targets).every(([target, entry]) => TARGETS.includes(target) && validEntry(target, entry));
  if (!valid) throw new LocalizedError(msg("update.badChannel", { value: shown }));
  return { version, electron: channel.electron, targets };
}

/** 文件可能有几百兆，边读边算而不是整个放进内存 */
async function matches(path, entry) {
  if (!existsSync(path) || statSync(path).size !== entry.size) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex") === entry.sha256;
}

/** Windows 杀毒软件可能暂时占住刚下载的文件。 */
export async function finishDownload(
  part,
  file,
  { platform = process.platform, rename = renameSync, delay = sleep } = {},
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      rename(part, file);
      return;
    } catch (error) {
      if (platform !== "win32" || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      if (attempt < 2) await delay(100);
    }
  }
  copyFileSync(part, file);
  rmSync(part);
}

/**
 * @param {{ env: Record<string, string | undefined> }} options
 */
export function createRelease({ env }) {
  const base = downloadBase(env);
  return {
    url: (path) => `${base}/${path}`,

    async channel(timeoutSeconds) {
      const url = `${base}/${latestPath(CHANNEL)}`;
      let text;
      try {
        text = await run("curl", ["-fsSL", ...NO_DOWNGRADE, "--max-time", String(timeoutSeconds), url], { env });
      } catch (error) {
        throw new LocalizedError(msg("update.unreachable", { url, reason: error.said ?? error.message }), {
          cause: error,
        });
      }
      return parseChannel(text);
    },

    /**
     * 未完成的 .part 可续传；完整文件每次都重新校验，不能信上次留下的缓存。
     * @param {string} version
     * @param {{ file: string, sha256: string, size: number }} entry
     * @param {{ cacheDir: string, onProgress?: (progress: { downloadedBytes: number, totalBytes: number }) => void }} options
     */
    async fetchPackage(version, entry, { cacheDir, onProgress }) {
      const parsed = parseVersion(version);
      if (parsed === null || !TARGETS.some((target) => validEntry(target, entry))) {
        throw new LocalizedError(msg("update.badChannel", { value: JSON.stringify(entry) }));
      }
      const url = `${base}/${versionDir(parsed)}/${entry.file}`;
      mkdirSync(cacheDir, { recursive: true });
      const file = join(cacheDir, entry.file);
      const part = `${file}.part`;
      const progress = () => {
        let bytes = 0;
        try {
          bytes = statSync(part).size;
        } catch (error) {
          if (error.code !== "ENOENT") console.warn(`读取下载进度失败（${part}）：${error.message}`);
        }
        onProgress?.({ downloadedBytes: Math.min(bytes, entry.size), totalBytes: entry.size });
        return bytes;
      };
      if (await matches(file, entry)) {
        onProgress?.({ downloadedBytes: entry.size, totalBytes: entry.size });
        return file;
      }
      rmSync(file, { force: true });
      if (existsSync(part) && statSync(part).size >= entry.size) {
        if (await matches(part, entry)) {
          await finishDownload(part, file);
          onProgress?.({ downloadedBytes: entry.size, totalBytes: entry.size });
          return file;
        }
        rmSync(part, { force: true });
        throw new LocalizedError(msg("update.checksum", { object: entry.file }));
      }
      progress();
      const timer = setInterval(progress, 250);
      let diagnostic;
      try {
        diagnostic = await run(
          "curl",
          [
            "-fsSL",
            ...NO_DOWNGRADE,
            "--retry",
            "2",
            "--connect-timeout",
            "20",
            "--speed-limit",
            "1",
            "--speed-time",
            "60",
            "-C",
            "-",
            "-o",
            part,
            url,
          ],
          { env, captureStderr: true },
        );
      } catch (error) {
        throw new LocalizedError(msg("update.unreachable", { url, reason: error.said ?? error.message }), {
          cause: error,
        });
      } finally {
        clearInterval(timer);
      }
      // 有些 curl 在 --retry 下报告传输错误却退出 0。重试成功也会留下诊断，
      // 所以完整的包仍按大小和摘要校验，未传完的则保留断点。
      const received = progress();
      if (received < entry.size && (diagnostic || !existsSync(part))) {
        throw new LocalizedError(msg("update.unreachable", { url, reason: diagnostic || "curl (0 B)" }));
      }
      if (!(await matches(part, entry))) {
        rmSync(part, { force: true });
        throw new LocalizedError(msg("update.checksum", { object: entry.file }));
      }
      await finishDownload(part, file);
      return file;
    },
  };
}
