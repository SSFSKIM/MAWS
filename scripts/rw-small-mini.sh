#!/usr/bin/env bash
# Rounds of the small baseline on the mini, under its queue (test/support/rw/README.md, "On one Mac"):
#   mini-run --name "<session>: small baseline" --limit <min> --alone -- /bin/bash rw-small-mini.sh <run> <sha> <rounds> <min>
# The same <run> goes on where it stopped: its checkout, build and evidence are kept under ~/.local/share/rw-small/<run>
# until someone removes them (`git worktree remove` for the checkout). <min> is the queue's own limit.
set -euo pipefail
run=$1 sha=$2 rounds=$3 limit=$4
repo=$HOME/Developer/GitHub/MAWS dir=$HOME/.local/share/rw-small/$run tree=$HOME/Developer/GitHub/MAWS/.claude/worktrees/rw-small-$run
# As ~/.local/share/maws-measure/mini-measure.sh has it: the runner's Node, and none of the login shell's state.
export PATH=$dir/bin:$HOME/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 LANG=en_US.UTF-8 SHELL=/bin/zsh CI=true
mkdir -p "$dir/bin"
"$HOME/actions-runner-maws/ci-kit/hooks/desktop-check.sh"
if [[ ! -e $dir/built ]]; then
  corepack enable --install-directory "$dir/bin"
  [[ -d $tree ]] || { git -C "$repo" fetch -q origin "$sha"; git -C "$repo" worktree add --detach "$tree" "$sha" >"$dir/checkout.log" 2>&1; }
  cd "$tree"
  node scripts/electron-prefetch.mjs
  pnpm install --frozen-lockfile --prefer-offline >"$dir/install.log" 2>&1
  scripts/e2e-build.sh plain >"$dir/build.log" 2>&1
  touch "$dir/built"
fi
cd "$tree"
[[ $(git rev-parse HEAD) == "$sha" ]] || { echo "run $run is at $(git rev-parse HEAD), not $sha" >&2; exit 2; }
echo "ready after $SECONDS s, load $(sysctl -n vm.loadavg)"
exec scripts/rw-small.sh "$dir" --rounds "$rounds" --minutes "$((limit - SECONDS / 60 - 2))"
