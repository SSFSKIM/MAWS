#!/usr/bin/env bash
# RW10 G12. pnpm e2e:rw-day on a clean hosted checkout. The default includes four
# ten-minute quiet stretches. RW_DAY_PART narrows a replay after a failure.
set -euo pipefail
cd "$(dirname "$0")/.."
part=${RW_DAY_PART:-all}
case ${1:-} in
  '') build=1 ;;
  --built) build=0 ;; # pool: same pin's plain build, passed with --after
  *) echo "Usage: scripts/rw-day.sh [--built]" >&2; exit 2 ;;
esac
case "$part" in
  all|before|old-app|old-host|current|supervision|work|peers|life) ;;
  *) echo "Unknown RW_DAY_PART: $part" >&2; exit 2 ;;
esac
unset ELECTRON_SKIP_BINARY_DOWNLOAD RW_PRODUCT_ROOT RW_PRODUCT_PIN RW_OLD_ROOT RW_OLD_PIN
export CI=1 MAWS_REMOTE_E2E=1 GIT_TERMINAL_PROMPT=0
export NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=8192}
if [[ ! -f node_modules/electron/path.txt ]]; then node node_modules/electron/install.js; fi
if [[ $(uname) == Linux ]]; then
  export MAWS_E2E_FOREGROUND=1
  if [[ -z ${DISPLAY:-} ]]; then exec xvfb-run -a -s '-screen 0 1920x1080x24' bash "$PWD/scripts/rw-day.sh" "$@"; fi
else
  export MAWS_E2E_QUIET=1
fi
for bin in /Library/Frameworks/Python.framework/Versions/3.12/bin "${RUNNER_TOOL_CACHE:-/none}"/Python/3.12.*/"$(uname -m)"/bin; do
  if [[ -x $bin/python3 ]]; then export PATH="$bin:$PATH"; break; fi
done

scratch=$(mktemp -d)
scratch=$(cd "$scratch" && pwd -P)
added=()
cleanup() {
  for tree in "${added[@]:-}"; do
    if [[ -n $tree ]]; then git worktree remove --force "$tree"; fi
  done
  rm -rf "$scratch"
}
trap cleanup EXIT
export XDG_CONFIG_HOME="$scratch/config"
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
export RW_SMINOS_PIN=${RW_SMINOS_PIN:-2ae079c5912046f2f28463ffc3a7040c6869649b} RW_SMINOS_ROOT="$scratch/new"
export RW_SMINOS_OLD_PIN=b92a1cd3ee6d498b55e0dd96d5b984c24c187ea5 RW_FATE_OLD_ROOT="$scratch/before"
echo "RW10 G12 $(uname) $part MAWS $RW_MAWS_PIN sminos $RW_SMINOS_PIN"
source_at() {
  local src="$PWD/test-results/$1.git"
  if [[ ! -d $src ]]; then src=https://github.com/SSFSKIM/doperpowers.git; fi
  git init -q "$2"
  git -C "$2" fetch -q --no-tags --depth=1 "$src" "$3"
  git -C "$2" checkout -q --detach "$3"
}
prior() {
  export RW_OLD_ROOT="$PWD/.claude/worktrees/rw10-g12-$1-$$" RW_OLD_PIN=$2
  git cat-file -e "$RW_OLD_PIN^{commit}" 2>/dev/null || git fetch -q --no-tags --depth=1 origin "$RW_OLD_PIN"
  git worktree add -q --detach "$RW_OLD_ROOT" "$RW_OLD_PIN"
  added+=("$RW_OLD_ROOT")
  (
    cd "$RW_OLD_ROOT"
    pnpm install --frozen-lockfile --prefer-offline > "$scratch/install.log" || { tail -40 "$scratch/install.log"; exit 1; }
    if [[ $1 == life ]]; then pnpm build:main-preload; else MAWS_HARNESS=0 node_modules/.bin/electron-vite build; fi
  )
}
plays() {
  local phase=$1
  shift
  node_modules/.bin/playwright test --retries=0 --workers=1 --reporter=list --output="test-results/day-$phase" "$@"
}
wants() { [[ $part == all || $part == "$1" ]]; }

if [[ $build == 1 ]]; then scripts/e2e-build.sh plain; fi
if [[ $part != supervision && $part != work ]]; then
  python3 -I -c 'import sys; sys.exit(None if sys.version_info[:2] >= (3, 10) else "Python 3.10+ needed, found " + sys.version)'
  source_at day "$RW_SMINOS_ROOT" "$RW_SMINOS_PIN"
  if [[ $part != current && $part != life ]]; then source_at old "$RW_FATE_OLD_ROOT" "$RW_SMINOS_OLD_PIN"; fi
fi
if wants before || wants old-host || wants old-app; then
  prior before 1778c5c78bd4460faa8c3f9abb7eaf04244e902c
  for arm in before old-host old-app; do
    if wants "$arm"; then
      rest=0
      if [[ $arm == before ]]; then rest=1; fi
      RW_DAY=$arm RW_REST=$rest plays "$arm" -c e2e/rw.config.ts e2e/rw.day.ts
    fi
  done
  unset RW_OLD_ROOT RW_OLD_PIN
fi
if wants current; then RW_DAY=current RW_REST=1 plays current -c e2e/rw.config.ts e2e/rw.day.ts; fi
if wants supervision; then
  # Hold a stale Stop, answer or dismissal across a precise change of launch or request;
  # the actual cut/restart scenes below cannot pick that instant deterministically.
  pnpm exec vitest run --maxWorkers=2 src/main/lane-{a,b}/remote.test.ts test/endpoint/session-acts.test.ts
  RW_DAY=current plays supervision e2e/remote.spec.ts -g 'G1: a terminal|G12: one request|RW10 G[2378]|Find it: both|the right sidebar of B’s terminal'
fi
if wants work; then
  plays work -c e2e/rw.config.ts e2e/rw.{media,read,results,controls,reads,side}.ts -g 'attachments|quick|RW10 G10'
fi
if wants peers; then plays peers -c e2e/rw.config.ts e2e/rw.peer.ts e2e/rw.fate.ts; fi
if wants life; then
  # The previous peer here must already know G7: it is the pair just before lifecycle actions.
  export RW_SMINOS_OLD_PIN=91062b52a1bbead839fbc70948f50d0c16e4ee85 RW_LIFE_OLD_ROOT="$scratch/life"
  source_at life "$RW_LIFE_OLD_ROOT" "$RW_SMINOS_OLD_PIN"
  prior life 7331c3b33eefde45d7258d0ae054a9ef24fd14c5
  RW_LIFE_PYTHON="$(command -v python3)" plays life -c e2e/rw.life.config.ts
fi
