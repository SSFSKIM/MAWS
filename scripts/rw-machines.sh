#!/usr/bin/env bash
# RW11 H4. Run from a MAWS checkout with its full history. Only a tracked snapshot of sminos travels with it.
# Output: devcloud logs <job> for the figures and devcloud get <job> for the pictures.
set -euo pipefail
cd "$(dirname "$0")/.."
# --mac is a separate leg for a clean hosted account: launchd, the receiving Mac's window and its login shell.
# It needs no real Claude sign-in or org. daemon-service.spec.ts also refuses a profile, unit or wrapper already there.
if [[ ${1:-} == --mac ]]; then
  [[ ${RUNNER_ENVIRONMENT:-} == github-hosted && $(uname) == Darwin ]] || { echo 'for a hosted Mac alone' >&2; exit 2; }
  export MAWS_E2E_FOREGROUND=1
  unset MAWS_MACHINE_READY_LIVE
  node e2e/support/daemon-unit-guard.mjs
  scripts/e2e-build.sh plain
  MAWS_DAEMON_UNIT_E2E=1 node_modules/.bin/playwright test e2e/daemon-service.spec.ts --output=test-results/rw11-service
  MAWS_MACHINE_READY_E2E=1 node_modules/.bin/playwright test e2e/machine-ready.spec.ts --output=test-results/rw11-ready
  scripts/e2e-build.sh harness
  node_modules/.bin/playwright test e2e/org-page.spec.ts -g 'Enroll this Mac|adding Mac offers' --output=test-results/rw11-code
  exit
fi
pin=9c0b0d8b2646489d6f550e73a24e13a38cc804f5
if [[ ${1:-} != --play ]]; then
  sibling=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/../doperpowers
  archive=$(mktemp "$PWD/.rw-machines.XXXXXXXX")
  trap 'rm -f "$archive"' EXIT
  git -C "${DOPERPOWERS_ROOT:-$sibling}" archive "$pin" sminos > "$archive"
  job=$(devcloud run --detach --os linux --cores 3 --gb 12 --name maws-rw-machines --limit 60m --out dist/rw-machines \
    --env "MAWS_SMINOS_ARCHIVE=${archive##*/}" -- 'bash scripts/rw-machines.sh --play')
  rm -f "$archive"
  trap - EXIT
  echo "RW11 H4: pool job $job"
  exec devcloud logs -f "$job"
fi

[[ $(uname) == Linux && -n ${DEVCLOUD_CORES:-} ]] || { echo "The Linux pool only" >&2; exit 2; }
[[ $(git get-tar-commit-id < "${MAWS_SMINOS_ARCHIVE:?missing sminos archive}") == "$pin" ]]
echo "RW11 H4 MAWS $(git rev-parse HEAD) sminos $pin"
scratch=$(mktemp -d)
cleanup() {
  rm -rf "$scratch"
}
trap cleanup EXIT
tar -xf "$MAWS_SMINOS_ARCHIVE" -C "$scratch"
export MAWS_MACHINE_SMINOS="$scratch/sminos" MAWS_MACHINE_JOURNEY=1 MAWS_E2E_FOREGROUND=1
export XDG_CONFIG_HOME="$scratch/config" MAWS_MACHINE_UPDATE_PICTURES="$PWD/dist/rw-machines"
export PLAYWRIGHT_LIST_PRINT_STEPS=1
rm -rf "$MAWS_MACHINE_UPDATE_PICTURES"
mkdir -p "$XDG_CONFIG_HOME" "$MAWS_MACHINE_UPDATE_PICTURES"
if [[ ! -x node_modules/electron/dist/electron || ! -f node_modules/electron/path.txt ]]; then
  env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js
fi
# Chromium on pool hosts needs its sandbox helper. Keep it private to this job, not on pnpm's shared inode.
export CHROME_DEVEL_SANDBOX="$scratch/chrome-sandbox"
sudo install -o root -g root -m 4755 node_modules/electron/dist/chrome-sandbox "$CHROME_DEVEL_SANDBOX"
shift
bash e2e/support/machine-update.sh --retries=0 --workers=1 --reporter=list "$@"
