#!/usr/bin/env bash
# One hosted Intel Mac, the RW9 F7 arrangement (Actions run 52680704613).
# A and C are native Mac apps. B is a fresh unshared Ubuntu VM. The hub,
# shells, profiles and peer are private to this job. No owner's machines.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && $(uname -s) == Darwin && $(uname -m) == x86_64 && $(sysctl -n kern.hv_support) == 1 ]] ||
  { echo 'Run only on a GitHub-hosted macos-15-intel runner with virtualization' >&2; exit 2; }
df -h /
scratch=$(mktemp -d "$RUNNER_TEMP/busy.XXXXXX")
export PATH="$scratch/bin:$PATH"
cleanup() {
  if [[ -f $HOME/.lima/busy/ssh.config ]]; then limactl stop busy; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
# The runner is disposable. No mounts of its home, no automatic forwards.
pkg=lima-2.3.2-Darwin-x86_64.tar.gz
curl -fsSL --retry 3 "https://github.com/lima-vm/lima/releases/download/v2.3.2/$pkg" -o "$scratch/$pkg"
echo "ee8fdd7001c04ae27056b212cef451a5453fa9533858a2d74773dc8a179f9f6f  $scratch/$pkg" | shasum -a 256 -c -
tar xzf "$scratch/$pkg" -C "$scratch"
limactl create --name=busy --tty=false --vm-type=vz --cpus=2 --memory=5 --disk=20 --mount-none --containerd=none \
  --set '.portForwards=[{"guestIP":"0.0.0.0","guestPortRange":[1024,65535],"ignore":true},{"guestIP":"127.0.0.1","guestPortRange":[1024,65535],"ignore":true}]' template:ubuntu-24.04
limactl start busy
cfg=$HOME/.lima/busy/ssh.config
vm() { ssh -F "$cfg" lima-busy "$@"; }
vm 'set -e; sudo apt-get update -q >/dev/null
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends build-essential git curl python3 libgtk-3-0t64 libnss3 libgbm1 libasound2t64 libatk-bridge2.0-0t64 libcups2t64 zsh unzip >/dev/null'
git archive HEAD | vm 'mkdir ~/maws && tar x -C ~/maws'
# shellcheck disable=SC2016 # Resolve node on the guest, inside pool-run.
vm 'cd ~/maws && devenv/pool-run bash -ec "pnpm install --frozen-lockfile --prefer-offline; sudo ln -s \$(command -v node) /usr/local/bin/node"' | tail -4
# Build once on the app machine; the VM uses these identical JS bytes with
# its own Electron, node-pty and Linux dependencies.
export DOPERPOWERS_ROOT=https://github.com/SSFSKIM/doperpowers.git
guest=$(vm 'printenv HOME')
export MAWS_FAR="{\"ssh\":[\"-F\",\"$cfg\",\"lima-busy\"],\"tree\":\"$guest/maws\",\"source\":\"$guest/fixture\"}"
export RW_LIFE_PYTHON
RW_LIFE_PYTHON=$(command -v python3)
"$RW_LIFE_PYTHON" -I -c 'import sys; assert sys.version_info >= (3,10)'
corepack enable
corepack prepare --activate "$(node -p 'require("./package.json").packageManager')"
bash scripts/rw-busy.sh build
COPYFILE_DISABLE=1 tar -cf - out | vm 'tar x -C ~/maws'
pin=$(sed -n 's/^pin=//p' scripts/rw-busy.sh)
vm "git init -q ~/fixture && cd ~/fixture && git fetch -q --depth=1 --no-tags $DOPERPOWERS_ROOT $pin && git checkout -q --detach $pin"
RW_BUSY_BUILT=1 bash scripts/rw-busy.sh
