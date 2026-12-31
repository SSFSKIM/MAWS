#!/usr/bin/env bash
# One play per initial route, on the Linux pool or a hosted runner. Like rw-cuts,
# ship a shallow fixture from the sibling repo; never a working sminos home.
set -euo pipefail
cd "$(dirname "$0")/.."
part=${1:-both}
case $part in both|direct|relay|build) ;; *) echo 'pnpm e2e:rw-busy [both|direct|relay|build]' >&2; exit 2 ;; esac
pin=90410d2b7083d90aedfec1728ff3a14707cf1320
scratch=$(mktemp -d)
scratch=$(cd "$scratch" && pwd -P)
if [[ -z ${DEVCLOUD_CORES:-} && -z ${MAWS_FAR:-} ]]; then
  sibling=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/../doperpowers
  archive=$(mktemp "$PWD/.rw-busy.XXXXXXXX")
  trap 'rm -rf "$scratch"; rm -f "$archive"' EXIT
  git init -q --bare "$scratch/fixture"
  git -C "$scratch/fixture" fetch -q --depth=1 --no-tags "${DOPERPOWERS_ROOT:-$sibling}" "$pin"
  opts=(-C "$scratch/fixture")
  if [[ $(uname) == Darwin ]]; then opts=(--no-mac-metadata --no-xattrs "${opts[@]}"); fi
  COPYFILE_DISABLE=1 tar "${opts[@]}" -cf "$archive" objects shallow
  options=(--env "RW_BUSY_INPUT=${archive##*/}")
  if [[ $part != build ]]; then options+=(--out test-results); fi
  if [[ $part == build ]]; then options+=(--out out)
  elif [[ -n ${RW_BUSY_BUILD:-} ]]; then options+=(--after "$RW_BUSY_BUILD:out" --env RW_BUSY_BUILT=1); fi
  job=$(devcloud run --detach --os linux --cores 4 --gb 9 --limit 25m --name maws-rw-busy "${options[@]}" \
    -- "pnpm e2e:rw-busy $part")
  rm -f "$archive"
  echo "RW12 busy: pool job $job"
  devcloud logs -f "$job"
  exit
fi
trap 'rm -rf "$scratch"' EXIT
export CI=1 MAWS_E2E_FOREGROUND=1 MAWS_REMOTE_E2E=1 NODE_OPTIONS=--max-old-space-size=6144
export RW_SMINOS_PIN="$pin" RW_SMINOS_ROOT="$scratch/fixture" XDG_CONFIG_HOME="$scratch/config"
unset MAWS_E2E_EXECUTABLE RW_PRODUCT_ROOT RW_PRODUCT_PIN RW_OLD_ROOT RW_OLD_PIN
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
echo "RW12 busy: $part MAWS $RW_MAWS_PIN sminos $pin"
git init -q "$RW_SMINOS_ROOT"
if [[ -n ${RW_BUSY_INPUT:-} ]]; then
  [[ "$RW_BUSY_INPUT" =~ ^\.rw-busy\.[a-zA-Z0-9]+$ ]]
  git restore --staged -- "$RW_BUSY_INPUT"
  mv "$RW_BUSY_INPUT" "$scratch/input.tar"
  tar -C "$RW_SMINOS_ROOT/.git" -xf "$scratch/input.tar"
else
  git -C "$RW_SMINOS_ROOT" fetch -q --depth=1 --no-tags "${DOPERPOWERS_ROOT:?}" "$pin"
fi
git -C "$RW_SMINOS_ROOT" checkout -q --detach "$pin"
if [[ -n $(git status --porcelain) ]]; then git status --short; echo 'RW12 needs a committed checkout' >&2; exit 2; fi
pnpm install --frozen-lockfile --prefer-offline | tail -4
if [[ ! -f node_modules/electron/path.txt ]]; then env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js; fi
if [[ -n ${RW_BUSY_BUILT:-} ]]; then
  prior=$(cat out/rw-busy-build)
  git diff --exit-code "$prior" HEAD -- src native apps mods plugins packaging patches build package.json pnpm-lock.yaml electron.vite.config.ts
  echo "Plain product from $prior"
else
  scripts/e2e-build.sh plain 2>&1 | tail -6
  echo "$RW_MAWS_PIN" > out/rw-busy-build
fi
if [[ $part == build ]]; then exit 0; fi
cmd=(node_modules/.bin/playwright test --reporter=list -c e2e/rw.config.ts e2e/rw.busy.ts)
if [[ $part != both ]]; then cmd+=(-g "$part"); fi
if [[ $(uname) == Linux ]]; then
  export CHROME_DEVEL_SANDBOX="$scratch/chrome-sandbox"
  sudo install -o root -g root -m 4755 node_modules/electron/dist/chrome-sandbox "$CHROME_DEVEL_SANDBOX"
  # shellcheck disable=SC2016 # The nested shell owns this window manager and its argv.
  xvfb-run -a -s '-screen 0 1920x1080x24' bash -ec 'openbox >/dev/null 2>&1 & wm=$!; trap "kill $wm 2>/dev/null || :" EXIT; "$@"' - "${cmd[@]}"
else
  [[ -n ${MAWS_FAR:?run only on the hosted Mac with a scratch Linux VM} ]]
  export MAWS_E2E_QUIET=1
  "${cmd[@]}"
fi
