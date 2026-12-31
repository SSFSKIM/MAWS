#!/usr/bin/env bash
# Rehearse the instruments against a private host and real Electron, not launchd or SSH.
# devcloud run --os linux --cores 4 --gb 9 --limit 30m -- 'scripts/rw-two-macs-rehearse.sh --pool'
set -euo pipefail
umask 077
[[ $(uname) == Linux && -n ${DEVCLOUD_CORES:-} ]] || { echo 'Linux pool only' >&2; exit 2; }
cd "$(dirname "$0")/.."
if [[ -z ${DISPLAY:-} ]]; then exec xvfb-run -a -s '-screen 0 1920x1080x24' bash "$PWD/scripts/rw-two-macs-pool.sh"; fi
root=$(mktemp -d /tmp/rwn.XXXXXX)
node_ts=(node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types test/support/rw/two-macs-run.ts)
# shellcheck disable=SC2329 # invoked by the exit trap
cleanup() {
  local status=$?
  if [[ -n ${host:-} ]]; then
    kill "$host" 2>/dev/null || :
    wait "$host" || status=1
  fi
  for ledger in "$root/running" "$root/hosting"; do "${node_ts[@]}" clear "$ledger" || status=1; done
  if [[ -n ${wm:-} ]]; then kill "$wm" 2>/dev/null || :; fi
  rm -rf "$root"
  exit "$status"
}
trap cleanup EXIT
export GIT_TERMINAL_PROMPT=0 CI=1 NODE_OPTIONS=--max-old-space-size=8192
export RW_MAWS_PIN RW_SMINOS_ROOT=$root/fixture RW_SMINOS_PIN=90410d2b7083d90aedfec1728ff3a14707cf1320
RW_MAWS_PIN=$(git rev-parse HEAD)
git init -q "$RW_SMINOS_ROOT"
git -C "$RW_SMINOS_ROOT" fetch -q --no-tags --depth=1 https://github.com/SSFSKIM/doperpowers.git "$RW_SMINOS_PIN"
git -C "$RW_SMINOS_ROOT" checkout -q --detach "$RW_SMINOS_PIN"
if ! python3 -I -c 'import sys; sys.exit(sys.version_info[:2] != (3,12))'; then
  mkdir "$root/bin"
  ln -s "$(uv python find 3.12)" "$root/bin/python3"
  export PATH="$root/bin:$PATH"
fi
if [[ ! -x node_modules/electron/dist/electron || ! -f node_modules/electron/path.txt ]]; then
  env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js
fi
export CHROME_DEVEL_SANDBOX="$root/chrome-sandbox" XDG_CONFIG_HOME="$root/config"
sudo install -o root -g root -m 4755 node_modules/electron/dist/chrome-sandbox "$CHROME_DEVEL_SANDBOX"
if [[ ${RW_REHEARSAL_BUILT:-} != 1 ]]; then scripts/rw-two-macs-build.sh | tail -2; fi
openbox >/dev/null 2>&1 &
wm=$!
node test/support/rw/paired-stage.cjs two-macs-host.ts "$root/host.cjs"
node - "$root" <<'JS'
const root=process.argv[2], {RW_MAWS_PIN:pin,RW_SMINOS_PIN:sminosPin,RW_SMINOS_ROOT:sminos}=process.env;
// Several rehearsals may share one pool host. Stay off the fixed ports used between the Macs.
const base=require('node:crypto').randomInt(16000,30000);
const run={collection: require('node:crypto').randomBytes(16).toString('hex'), hubPort:base, address:'100.64.0.9', port:base+2,
  socket:root+'/host.sock',rehearsal:process.env.RW_REHEARSAL_CELLS||'.'};
const write=(name,body)=>require('node:fs').writeFileSync(root+'/'+name+'.json',JSON.stringify(body));
write('run',run);write('host',{run,pin,sminos,sminosPin,tree:process.cwd(),ledger:root+'/hosting',minutes:35});
JS
HOME=$root node "$root/host.cjs" "$root/host.json" &
host=$!
for _ in $(seq 30); do [[ ! -S $root/host.sock ]] || break; sleep 1; done
[[ -S $root/host.sock ]]
status=0
"${node_ts[@]}" run "$root" --minutes 30 || status=$?
"${node_ts[@]}" report "$root" || status=$?
mkdir -p test-results/rw-two-macs
cp "$root/report.json" test-results/rw-two-macs/
exit "$status"
