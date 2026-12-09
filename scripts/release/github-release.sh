#!/bin/sh
# CI 推标签后建草稿；ship 上传并核对资产，最后公开。
set -eu
cd "$(dirname "$0")/../.."
export GH_REPO="${GH_REPO:-${GITHUB_REPOSITORY:-lt2236465917-design/Ohaa}}"

usage="用法：scripts/release/github-release.sh draft|state|wait|publish v1.0.0"
mode="${1:?${usage}}"
tag="${2:?${usage}}"
version="${tag#v}"
case "${tag}" in v[0-9]*) ;; *) echo "${usage}" >&2; exit 2 ;; esac
fail() { echo "github-release：$1" >&2; exit 1; }

release_state() {
  if out="$(gh release view "${tag}" --json isDraft --jq .isDraft 2>&1)"; then
    echo "${out}"
  else
    case "${out}" in
      *"release not found"*) echo "" ;;
      *) fail "查不了 GitHub 上 ${tag} 的 Release：${out}" ;;
    esac
  fi
}

draft() {
  notes="$(mktemp)"
  trap 'rm -f "$notes"' EXIT HUP INT TERM
  node scripts/release/release-notes.mjs "${tag}" >"${notes}"
  case "${version}" in *-*) prerelease=true ;; *) prerelease=false ;; esac
  state="$(release_state)" || exit 1
  if [ "${state}" = false ]; then
    fail "${tag} 已经公开，不能更改"
  elif [ "${state}" = true ]; then
    gh release edit "${tag}" --title "Ohaa ${version}" --notes-file "${notes}" --prerelease="${prerelease}" >/dev/null
  else
    gh release create "${tag}" --verify-tag --draft --title "Ohaa ${version}" --notes-file "${notes}" \
      --prerelease="${prerelease}" >/dev/null
  fi
  echo "GitHub 上 ${tag} 的草稿已准备。"
}

wait_draft() {
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24; do
    state="$(release_state)" || exit 1
    [ "${state}" != false ] || fail "${tag} 已经公开，不能覆盖资产"
    [ "${state}" != true ] || return 0
    echo "等待 CI 建立 ${tag} 草稿…" >&2
    sleep 10
  done
  fail "CI 尚未建出 ${tag} 草稿；检查 release.yml，处理后重跑 ship"
}

publish() {
  scripts/checks/check-gh-account.sh || fail "核对 gh 账号没通过，Release 没动"
  state="$(release_state)" || exit 1
  [ "${state}" = true ] || fail "${tag} 不是草稿，不能公开"
  plan="$(mktemp)"
  assets="$(mktemp)"
  trap 'rm -f "$plan" "$assets"' EXIT HUP INT TERM
  node scripts/release/release-layout.mjs plan dist/release "${version}" >"${plan}" ||
    fail "本地发布不完整，Release 没动"
  gh release view "${tag}" --json assets >"${assets}" || fail "查不到草稿的资产"
  node scripts/release/release-layout.mjs remote "${plan}" <"${assets}" || fail "草稿资产不完整，Release 没动"
  case "${version}" in *-*) latest=false ;; *) latest=true ;; esac
  gh release edit "${tag}" --draft=false --latest="${latest}" >/dev/null || fail "公开 ${tag} 失败"
  echo "GitHub 上 ${tag} 的 Release 已公开。"
}

case "${mode}" in
  draft) draft ;;
  state) release_state ;;
  wait) wait_draft ;;
  publish) publish ;;
  *) fail "${usage}" ;;
esac
