import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Windows 上目标文件正被别的程序开着（杀毒软件扫描、搜索索引）时换不上，报的是这几种，过一会儿就好 */
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
/** 被拒后隔多久再试（毫秒），合计约半秒：写配置是在主进程里同步做的，等太久界面会卡 */
const RETRY_WAITS = [10, 20, 40, 80, 160, 250];

/**
 * 把写好的临时文件换成正式的。Windows 上目标正被别的程序开着时会被拒（别的程序允许删除共享也一样），
 * 隔一会儿再试（graceful-fs 也是这么做的）；别的系统、别的错误照原样抛
 */
export function replaceFile(from, to, { rename = renameSync, platform = process.platform, waits = RETRY_WAITS } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (platform !== "win32" || attempt >= waits.length || !BUSY.has(error?.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waits[attempt]);
    }
  }
}

/** 同目录替换，不直接截断现用的文件。临时文件沿用数据目录的所有者权限。 */
export function writeAtomic(path, data) {
  // 用户可能用符号链接管理配置。替换目标本身，断链时不擅自拆掉链接。
  const entry = lstatSync(path, { throwIfNoEntry: false });
  const file = entry?.isSymbolicLink() ? realpathSync(path) : path;
  if (entry) {
    const target = file === path ? entry : lstatSync(file);
    if (!target.isFile())
      throw Object.assign(new Error("Expected a regular file"), { code: target.isDirectory() ? "EISDIR" : "EINVAL" });
    // 目录可写不代表文件允许修改。用不截断的方式按现有权限打开一次。
    closeSync(openSync(file, "r+"));
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, data, { mode: 0o600, flag: "wx", flush: true });
    replaceFile(temporary, file);
  } catch (error) {
    if (error.code !== "EEXIST") rmSync(temporary, { force: true });
    throw error;
  }
}
