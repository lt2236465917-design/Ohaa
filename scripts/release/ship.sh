#!/bin/sh
# 发一个新版本：把关、检查、打包、传到 GitHub 草稿并核对，最后公开。
# 上传中断后重跑；本地发布完整时不重打，避免签名和压缩生成不同的字节。
set -eu
cd "$(dirname "$0")/../.."

GH_REPO="lt2236465917-design/Ohaa"
export GH_REPO
DOWNLOAD_URL="https://github.com/${GH_REPO}/releases"
fail() { echo "ship：$1" >&2; exit 1; }
[ "$#" -eq 0 ] || fail "不认识的参数：$*"

version="$(node -p "require('./package.json').version")"
tag="v${version}"
[ -z "$(git status --porcelain)" ] || fail "工作区有没提交的改动，发出去的会和标签对不上"
git tag --points-at HEAD | grep -qx "${tag}" || fail "HEAD 上没有标签 ${tag}"
scripts/checks/check-gh-account.sh || fail "核对 gh 账号没通过"
remote="$(git ls-remote origin "refs/tags/${tag}^{}" | cut -f 1)"
[ -n "${remote}" ] || remote="$(git ls-remote origin "refs/tags/${tag}" | cut -f 1)"
[ "${remote}" = "$(git rev-parse HEAD)" ] || fail "标签 ${tag} 还没推到 GitHub，或者指的不是这个提交"

state="$(scripts/release/github-release.sh state "${tag}")" || exit 1
[ "${state}" != false ] || fail "${tag} 已经公开，版本不能重新发布"
node --input-type=module -e 'import { signingConfig } from "./scripts/build/signing.mjs"; process.exit(signingConfig(process.cwd())?.notaryProfile ? 0 : 1)' ||
  fail "本机没配签名和公证（MAC_SIGNING_IDENTITY、MAC_NOTARY_PROFILE）"

npm run check
npm run test:electron

plan="$(mktemp)"
remote_assets="$(mktemp)"
live="$(mktemp)"
trap 'rm -f "$plan" "$remote_assets" "$live"' EXIT HUP INT TERM
if node scripts/release/build-info.mjs dist/release "${version}" &&
  node scripts/release/release-layout.mjs plan dist/release "${version}" >"${plan}"; then
  echo "本地 ${tag} 发布完整，沿用已有的包。"
else
  echo "本地发布不完整或构建信息不匹配，重新打包。"
  rm -rf dist/release
  npm run release
  node scripts/release/build-info.mjs dist/release "${version}" ||
    fail "打出来的构建信息不匹配，没有上传"
  node scripts/release/release-layout.mjs plan dist/release "${version}" >"${plan}" ||
    fail "打出来的发布不完整，没有上传"
fi

node scripts/release/regress-archive.mjs "${plan}" "${version}" || fail "候选包未通过固定错例回归，没有上传"

scripts/release/github-release.sh wait "${tag}"
state="$(scripts/release/github-release.sh state "${tag}")" || exit 1
[ "${state}" = true ] || fail "${tag} 不再是草稿，不能覆盖资产"
scripts/checks/check-gh-account.sh || fail "核对 gh 账号没通过，Release 没动"
node -e '
  const { spawnSync } = require("node:child_process");
  const plan = JSON.parse(require("node:fs").readFileSync(process.argv[2], "utf8"));
  const child = spawnSync("gh", ["release", "upload", process.argv[1], ...plan.assets.map((item) => item.path), "--clobber"], { stdio: "inherit" });
  if (child.error) console.error(child.error.message);
  process.exit(child.status ?? 1);
' "${tag}" "${plan}" || fail "上传中断；保留本地包，再运行 npm run ship"

gh release view "${tag}" --json assets >"${remote_assets}" || fail "查不到上传后的资产"
node scripts/release/release-layout.mjs remote "${plan}" <"${remote_assets}" || fail "上传后的资产不完整"
scripts/release/github-release.sh publish "${tag}"

matched=false
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -fsSL --max-time 30 "${DOWNLOAD_URL}/latest/download/channel.json" -o "${live}" &&
    cmp -s "${live}" dist/release/latest/download/channel.json; then
    matched=true
    break
  fi
  sleep 5
done
[ "${matched}" = true ] ||
  fail "${tag} 已公开，但 latest 的 channel.json 尚未与本地一致；请检查 GitHub Latest 状态"
echo "${tag} 已公开，所有资产大小和 latest channel.json 均已核对。"
echo "接着部署官网，再验收：scripts/release/accept-mac.sh、scripts/release/accept-win.sh"
