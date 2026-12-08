import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** 把主窗口的 React 页面编到 src/renderer/hub-dist。打包前调用，源码启动前也可以单独跑 npm run build:hub。 */
export function buildHub(packageDir) {
  const result = spawnSync(
    process.execPath,
    [
      join(packageDir, "node_modules/vite/bin/vite.js"),
      "build",
      "--config",
      join(packageDir, "src/renderer/hub-ui/vite.config.mjs"),
    ],
    { cwd: packageDir, stdio: "inherit" },
  );
  if (result.status !== 0) {
    throw new Error(`主窗口界面没有编成（退出码 ${result.status ?? "无"}）`);
  }
}
