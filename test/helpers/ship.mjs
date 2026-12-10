import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");

export function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ohaa-ship-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of [
    "scripts/release",
    "scripts/build",
    "scripts/checks",
    "dist/release/latest/download",
    "bin",
    "state",
  ]) {
    mkdirSync(join(dir, path), { recursive: true });
  }
  for (const name of ["ship.sh", "github-release.sh"]) {
    const dest = join(dir, "scripts/release", name);
    copyFileSync(join(root, "scripts/release", name), dest);
    chmodSync(dest, 0o755);
  }
  copyFileSync(join(root, "scripts/release/build-info.mjs"), join(dir, "scripts/release/build-info.mjs"));
  copyFileSync(join(root, "scripts/build/signing.mjs"), join(dir, "scripts/build/signing.mjs"));
  writeFileSync(join(dir, "package.json"), '{"version":"1.0.0"}');
  writeFileSync(join(dir, "dist/release/latest/download/channel.json"), '{"version":"1.0.0"}\n');
  const build = {
    version: "1.0.0",
    commit: options.MOCK_BUILD_COMMIT ?? "abc",
    signingIdentity: options.MOCK_BUILD_UNSIGNED ? null : "test-identity",
    notarized: !options.MOCK_BUILD_UNSIGNED,
  };
  writeFileSync(join(dir, "dist/release/build.json"), JSON.stringify(build));
  writeFileSync(join(dir, "state/channel.json"), '{"version":"1.0.0"}\n');
  writeFileSync(
    join(dir, "state/build.json"),
    JSON.stringify({ version: "1.0.0", commit: "abc", signingIdentity: "test-identity", notarized: true }),
  );
  const script = (path, body) => writeFileSync(join(dir, path), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  script("scripts/checks/check-gh-account.sh", "exit 0");
  script(
    "bin/git",
    `case "$1" in
      status) exit 0 ;;
      tag) echo v1.0.0 ;;
      ls-remote) printf 'abc\\trefs/tags/v1.0.0\\n' ;;
      rev-parse) echo abc ;;
      *) exit 1 ;;
    esac`,
  );
  script(
    "bin/npm",
    `echo "$*" >> "$MOCK_NPM_LOG"
    if [ "$*" = "run release" ]; then
      mkdir -p dist/release/latest/download
      cp "$MOCK_STATE/channel.json" dist/release/latest/download/channel.json
      cp "$MOCK_STATE/build.json" dist/release/build.json
    fi`,
  );
  script(
    "bin/gh",
    `echo "$*" >> "$MOCK_GH_LOG"
    printf '%s\\n' "$GH_REPO" >> "$MOCK_GH_REPO_LOG"
    case "$*" in
      *'--json isDraft'*) echo "\${MOCK_DRAFT:-true}" ;;
      *'--json assets'*) echo '{"assets":[]}' ;;
      *'release upload'*) [ "\${MOCK_UPLOAD_FAIL:-0}" != 1 ] ;;
      *) exit 0 ;;
    esac`,
  );
  script(
    "bin/node",
    `case "$1" in
      --input-type=module) exit 0 ;;
      scripts/release/regress-archive.mjs) exit "\${MOCK_REGRESSION_EXIT:-0}" ;;
      scripts/release/release-layout.mjs)
        case "$2" in
          plan)
            if [ "\${MOCK_INCOMPLETE:-0}" = 1 ] && [ ! -e "$MOCK_STATE/checked" ]; then
              touch "$MOCK_STATE/checked"; exit 1
            fi
            echo '{"assets":[{"name":"channel.json","path":"dist/release/latest/download/channel.json","size":20}]}' ;;
          remote) [ "\${MOCK_REMOTE_FAIL:-0}" != 1 ] ;;
          *) exit 1 ;;
        esac ;;
      *) exec "$REAL_NODE" "$@" ;;
    esac`,
  );
  script(
    "bin/curl",
    `while [ "$#" -gt 0 ]; do
      if [ "$1" = "-o" ]; then cp "$MOCK_CHANNEL" "$2"; exit 0; fi
      shift
    done
    exit 1`,
  );
  const ghLog = join(dir, "gh.log");
  const ghRepoLog = join(dir, "gh-repo.log");
  const npmLog = join(dir, "npm.log");
  const env = {
    ...process.env,
    HOME: dir,
    PATH: `${join(dir, "bin")}:${process.env.PATH}`,
    REAL_NODE: process.execPath,
    MOCK_GH_LOG: ghLog,
    MOCK_GH_REPO_LOG: ghRepoLog,
    MOCK_NPM_LOG: npmLog,
    MOCK_STATE: join(dir, "state"),
    MOCK_CHANNEL: join(dir, "dist/release/latest/download/channel.json"),
    MAC_SIGNING_IDENTITY: "test-identity",
    MAC_NOTARY_PROFILE: "test-notary",
    ...options,
  };
  const run = () => spawnSync("sh", [join(dir, "scripts/release/ship.sh")], { cwd: dir, env, encoding: "utf8" });
  const log = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  return { run, gh: () => log(ghLog), ghRepos: () => log(ghRepoLog).trim().split("\n"), npm: () => log(npmLog) };
}
