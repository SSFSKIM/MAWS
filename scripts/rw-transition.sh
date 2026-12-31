#!/usr/bin/env bash
# RW12. devcloud run --os linux --cores 4 --gb 9 --limit 25m -- 'bash scripts/rw-transition.sh'
# The installed machine's launchd job and login Keychain stay Mac-only checks. This runs private daemons,
# real apps, a real shell, a stand-in engine and door, and a Worker on loopback. Nothing uses a real sign-in.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname) == Linux && -n ${DEVCLOUD_CORES:-} ]] || { echo 'The Linux pool only' >&2; exit 2; }
for tool in xvfb-run Xvfb xauth sudo; do command -v "$tool" || { echo "Missing $tool"; exit 2; }; done
if [[ -z ${DISPLAY:-} ]]; then exec xvfb-run -a -s '-screen 0 1920x1080x24' bash scripts/rw-transition.sh "$@"; fi
pin=${RW_OUTGOING:-700945310f70951ac78573158d6f0b620f308a7c} # the installed build, Staging 21; its commit has to be in this checkout's history
echo "RW12: $pin <-> $(git rev-parse HEAD)"
scratch=$(mktemp -d)
peer="$PWD/.claude/worktrees/rw12-peer-$$"
git worktree add --quiet --detach "$peer" "$pin"
cleanup() { git worktree remove --force "$peer"; rm -rf "$scratch"; }
trap cleanup EXIT
export CI=1 MAWS_E2E_FOREGROUND=1 MAWS_ENGINE_REPLAY=1 RW_TRANSITION=1 MAWS_CROSS_BUILD_E2E=1 MAWS_E2E_PEER_ROOT="$peer"
export NODE_OPTIONS=--max-old-space-size=6144
unset MAWS_E2E_EXECUTABLE MAWS_E2E_BUILD_CACHE MAWS_E2E_BUILD_KEY MAWS_E2E_BUILD_REQUIRE RW_HUB_ROOT RW_MACHINE RW_CLIENT
# A checkout reused after another job can have its install marker but no root toolchain.
if [[ ! -x node_modules/.bin/vitest || ! -x node_modules/.bin/playwright ]]; then pnpm install --frozen-lockfile --prefer-offline | tail -4; fi
(cd "$peer"; ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile --prefer-offline | tail -4)
# Its assertions are the forms Staging 21 and earlier write; a later build writes this one's
if git merge-base --is-ancestor "$pin" 700945310f70951ac78573158d6f0b620f308a7c; then node scripts/rw-transition-stores.mjs "$peer"; fi
for tree in "$PWD" "$peer"; do
  (cd "$tree"; if [[ ! -x node_modules/electron/dist/electron || ! -f node_modules/electron/path.txt ]]; then
    env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js
  fi)
done
export CHROME_DEVEL_SANDBOX="$scratch/chrome-sandbox" XDG_CONFIG_HOME="$scratch/config"
sudo install -o root -g root -m 4755 node_modules/electron/dist/chrome-sandbox "$CHROME_DEVEL_SANDBOX"
case ${1:-} in
  '') scripts/e2e-build.sh plain | tail -4; (cd "$peer"; scripts/e2e-build.sh plain | tail -4) ;;
  --built)
    # Reuse only a named product build with no changes to application inputs.
    current=$(git rev-parse --verify "${2:?supply the product build commit}^{commit}")
    git diff --exit-code "$current" -- src native apps mods plugins packaging patches build package.json pnpm-lock.yaml electron.vite.config.ts
    cp -R test-results/stage20 "$peer/out"
    grep -qRF "$pin" "$peer/out/main"
    grep -qRF "$current" out/main
    echo "RW12 built pair: $pin <-> $current"
    ;;
  *) echo 'Usage: scripts/rw-transition.sh [--built <commit>]' >&2; exit 2 ;;
esac

failed=0
check() {
  echo "RW12 $1"
  local report="$scratch/$1.json"
  PLAYWRIGHT_JSON_OUTPUT_NAME="$report" node_modules/.bin/playwright test e2e/cross-build.spec.ts -g "$2" --reporter=list,json --retries=0 --workers=1 --output="test-results/transition-$1" || failed=1
  node -e 'const s = require(process.argv[1]).stats; if (s.expected !== Number(process.argv[2]) || s.skipped || s.unexpected || s.flaky) { console.error(s); process.exit(1); }' "$report" "${3:-1}" || failed=1
}
check local 'update\)|downgrade\)' 2
RW_TRANSITION=cut check interrupted 'update\)|downgrade\)' 2
remote='a video, the peer’s app'
check prior-app "$remote"
RW_CLIENT=current RW_MACHINE=prior check prior-machine "$remote"
RW_CLIENT=current RW_HUB_ROOT="$peer" check prior-hub "$remote"
RW_MACHINE=prior check current-hub "$remote"
exit "$failed"
