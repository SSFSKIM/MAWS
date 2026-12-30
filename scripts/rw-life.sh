#!/usr/bin/env bash
# RW10 G8, e2e/rw.life.ts. On the Linux pool: take the two sminos pins
# along, even for an unpublished build. In each doperpowers checkout:
#   devcloud run --os linux --out test-results/g8.git -- 'git clone -q --no-local --bare --depth=1 . test-results/g8.git'
# (old.git instead of g8.git for the pre-G8 one). Then in MAWS:
#   devcloud run --os linux --cores 4 --gb 8 --limit 10m --name rw-life \
#     --after OLD_JOB:test-results/old.git --after NEW_JOB:test-results/g8.git \
#     -- 'RW_SMINOS_PIN=... scripts/rw-life.sh'
# The two old pins are the last combination exercised before this change.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${RW_SMINOS_PIN:?name the full commit of the new sminos}"
export RW_SMINOS_PIN
export RW_SMINOS_OLD_PIN=${RW_SMINOS_OLD_PIN:-91062b52a1bbead839fbc70948f50d0c16e4ee85}
export RW_OLD_PIN=${RW_OLD_PIN:-7331c3b33eefde45d7258d0ae054a9ef24fd14c5}
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
export NODE_OPTIONS=--max-old-space-size=6144

# Playwright clears test-results at start. Keep the pinned sources, the
# built counterpart and all fixture processes outside that directory.
scratch=$(mktemp -d)
export RW_SMINOS_ROOT="$scratch/current" RW_LIFE_OLD_ROOT="$scratch/old"
export RW_OLD_ROOT="$PWD/.claude/worktrees/life-prior-$$"
added=
cleanup() {
  if [[ -n "$added" ]]; then git worktree remove --force "$RW_OLD_ROOT"; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
git -c advice.detachedHead=false clone -q test-results/old.git "$RW_LIFE_OLD_ROOT"
git -c advice.detachedHead=false clone -q test-results/g8.git "$RW_SMINOS_ROOT"
git worktree add --detach "$RW_OLD_ROOT" "$RW_OLD_PIN"
added=yes
build() {
  if [[ ! -f node_modules/electron/path.txt ]]; then
    env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js
  fi
  pnpm build:main-preload > "$scratch/build.log" || { tail -40 "$scratch/build.log"; exit 1; }
  sha1sum out/main/mawsd.js
}
(cd "$RW_OLD_ROOT" && pnpm install --frozen-lockfile && build)
build
node_modules/.bin/playwright test -c e2e/rw.life.config.ts "$@"
