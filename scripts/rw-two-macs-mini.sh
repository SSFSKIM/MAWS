#!/usr/bin/env bash
# The app Mac's half of RW8's check between two Macs (docs/doperpowers/specs/2026-12-29-rw8-two-macs-proposal.md).
# scripts/rw-two-macs.sh puts it here with the built tree and starts it in this Mac's queue:
#   mini-run --name "<session>: two-Mac check" --limit <min> --alone -- /bin/bash rw-two-macs-mini.sh <root> <min>
# When its turn comes it says so (<root>/turn) and waits for the other Mac (<root>/go) before anything runs. Everything
# it writes is under <root>, or in a /tmp directory whose name is in <root>/running until it is gone.
set -euo pipefail
umask 077
root=$1 limit=$2
shift 2
tree=$root/tree
export PATH=$HOME/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export LANG=en_US.UTF-8 SHELL=/bin/zsh CI=true MAWS_E2E_QUIET=1
export RW_MAWS_PIN RW_SMINOS_PIN RW_SMINOS_ROOT=$root/sminos
RW_MAWS_PIN=$(git -C "$tree" rev-parse HEAD)
RW_SMINOS_PIN=$(git -C "$root/sminos" rev-parse HEAD)
node_ts=(node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types)

child=''
end() {
  local status=$?
  trap - EXIT
  trap '' TERM INT HUP # the clean-up is not to be cut short by a second signal
  if [[ -n $child ]] && kill -0 "$child" 2>/dev/null; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
  fi
  "${node_ts[@]}" "$tree/test/support/rw/two-macs-run.ts" clear "$root/running" || status=1
  echo "$status" >"$root/done"
  exit "$status"
}
trap end EXIT
trap 'exit 143' TERM INT HUP

echo $$ >"$root/job.pid"
"$HOME/actions-runner-maws/ci-kit/hooks/desktop-check.sh"
(cd "$tree/node_modules" && ELECTRON_RUN_AS_NODE=1 "./electron/dist/$(cat electron/path.txt)" -e '' && test -x node-pty/prebuilds/darwin-arm64/spawn-helper)
touch "$root/turn"
for _ in $(seq 60); do # five minutes for the other Mac to notice
  [[ -e $root/go ]] && break
  sleep 5
done
[[ -e $root/go ]] || { echo 'the other Mac did not come' >&2; exit 2; }
cd "$tree"
"${node_ts[@]}" test/support/rw/two-macs-run.ts run "$root" --minutes "$((limit - SECONDS / 60 - 3))" "$@" &
child=$!
wait "$child"
