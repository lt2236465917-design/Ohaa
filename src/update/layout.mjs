// GitHub Releases 和本地 dist/release 用同一种摆法，安装脚本也照这里取。
// latest/download/ 下是 channel.json 和两个安装脚本；download/v<版本>/ 下是各个包和同名的 .sha256。

export const CHANNEL = "channel.json";
export const CHANNEL_FORMAT = 1;
export const ARCHS = ["arm64", "x64"];
export const latestPath = (name) => `latest/download/${name}`;
export const versionDir = (version) => `download/v${version}`;

export const archiveName = (arch) => `ohaa-darwin-${arch}.tar.xz`;
export const appArchiveName = (arch) => `Ohaa-darwin-${arch}-app.tar.xz`;
export const dmgName = (arch) => `Ohaa-${arch}.dmg`;
export const WINDOWS_ARCHIVE = "ohaa-win32-x64.zip";
export const WINDOWS_SETUP = "Ohaa-Setup-x64.exe";

export const homeTarget = (platform, arch) => (platform === "win32" ? "win32-x64" : `darwin-${arch}`);
export const appTarget = (arch) => `darwin-${arch}-app`;
export const TARGETS = ["darwin-arm64", "darwin-x64", "darwin-arm64-app", "darwin-x64-app", "win32-x64"];

/** 文件名由装法决定，不能让下载地址指定任意路径 */
export function packageForTarget(target) {
  if (target === "win32-x64") return WINDOWS_ARCHIVE;
  for (const arch of ARCHS) {
    if (target === homeTarget("darwin", arch)) return archiveName(arch);
    if (target === appTarget(arch)) return appArchiveName(arch);
  }
  return null;
}

export const packageAssets = () => [
  ...ARCHS.flatMap((arch) => [archiveName(arch), appArchiveName(arch), dmgName(arch)]),
  WINDOWS_ARCHIVE,
  WINDOWS_SETUP,
];
export const releaseAssets = () => [
  CHANNEL,
  "install.sh",
  "install.ps1",
  ...packageAssets().flatMap((name) => [name, `${name}.sha256`]),
];
