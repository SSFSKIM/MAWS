#!/usr/bin/env bash
# RW12, Linux only. Ship a shallow, pinned fixture checkout, never a working sminos home.
# From a clean MAWS commit next to doperpowers: pnpm e2e:rw-cuts [part].
# 'build' publishes just the plain product for repeat plays. RW_CUTS_BUILD=<job>
# reuses it only if the product inputs still match; test files can change.
# before: kill A with an outstanding unsent press. after: reuse RW8 for a lost reply
# and SIGKILL after entry, and Stop/answer through reply loss (both lanes).
# controls: two answerers and a late Stop. wake: idle exit, not archive.
# waits: four invalidations of a queued send. drafts: two-device recoveries.
# copies: redaction, old backups, sign-out, signed-out local work and machine removal.
# checks: G2's intentional stop, re-enrollment, and the key/diff functional check.
# again, between: RW10's recomposition (e2e/rw.recomposed.ts), each over both routes; pictures in test-results/pictures.
# The engine provider and terminal mod are scripted. No native Mac or speed verdict.
set -euo pipefail
cd "$(dirname "$0")/.."
part=${1:-all}
case $part in
  all|build|acts|before|after|controls|wake|waits|drafts|copies|checks|again|between) ;;
  *) echo 'pnpm e2e:rw-cuts [all|build|acts|before|after|controls|wake|waits|drafts|copies|checks|again|between]' >&2; exit 2 ;;
esac
pin=2d32ec152b2eea36e81b40f2292e075630b7f800
scratch=$(mktemp -d)
if [[ -z ${DEVCLOUD_CORES:-} ]]; then
  sibling=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/../doperpowers
  archive=$(mktemp "$PWD/.rw-cuts.XXXXXXXX")
  trap 'rm -rf "$scratch"; rm -f "$archive"' EXIT
  git init -q --bare "$scratch/fixture"
  git -C "$scratch/fixture" fetch -q --depth=1 --no-tags "${DOPERPOWERS_ROOT:-$sibling}" "$pin"
  taropts=()
  if [[ $(uname) == Darwin ]]; then taropts=(--no-mac-metadata --no-xattrs); fi
  COPYFILE_DISABLE=1 tar "${taropts[@]}" -C "$scratch/fixture" -cf "$archive" objects shallow
  options=()
  if [[ $part == again || $part == between ]]; then options=(--out test-results/pictures); fi
  if [[ $part == build ]]; then options=(--out out)
  elif [[ -n ${RW_CUTS_BUILD:-} ]]; then options+=(--after "$RW_CUTS_BUILD:out" --env RW_CUTS_BUILT=1); fi
  job=$(devcloud run --detach --os linux --cores 3 --gb 9 --limit 30m --name maws-rw-cuts "${options[@]}" \
    --env "RW_CUTS_INPUT=${archive##*/}" -- "pnpm e2e:rw-cuts $part")
  rm -f "$archive"
  echo "RW12 cuts: pool job $job"
  devcloud logs -f "$job"
  exit
fi
trap 'rm -rf "$scratch"' EXIT
[[ $(uname) == Linux ]] || { echo 'The Linux pool only' >&2; exit 2; }
if [[ -z ${DISPLAY:-} ]]; then
  xvfb-run -a -s '-screen 0 1920x1080x24' bash scripts/rw-cuts.sh "$part"
  exit
fi
export CI=1 MAWS_E2E_FOREGROUND=1 MAWS_ENGINE_REPLAY=1 MAWS_REMOTE_E2E=1
export NODE_OPTIONS=--max-old-space-size=6144 RW_SMINOS_PIN="$pin" RW_SMINOS_ROOT="$scratch/fixture"
unset MAWS_E2E_EXECUTABLE RW_PRODUCT_ROOT RW_PRODUCT_PIN RW_OLD_ROOT RW_OLD_PIN
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
echo "RW12 cuts: $part MAWS $RW_MAWS_PIN sminos $pin"
git init -q "$RW_SMINOS_ROOT"
[[ ${RW_CUTS_INPUT:?run pnpm e2e:rw-cuts beside doperpowers} =~ ^\.rw-cuts\.[a-zA-Z0-9]+$ ]]
# devcloud stages transferred files in the job checkout. Leave the app tree
# exactly at its tested pin; discard only this transport entry from that index.
git restore --staged -- "$RW_CUTS_INPUT"
mv "$RW_CUTS_INPUT" "$scratch/input.tar"
tar -C "$RW_SMINOS_ROOT/.git" -xf "$scratch/input.tar"
if [[ -n $(git status --porcelain) ]]; then git status --short; echo 'RW12 needs a committed checkout' >&2; exit 2; fi
git -C "$RW_SMINOS_ROOT" checkout -q --detach "$pin"
if [[ ! -x node_modules/.bin/playwright ]]; then pnpm install --frozen-lockfile --prefer-offline | tail -4; fi
if [[ ! -x node_modules/electron/dist/electron || ! -f node_modules/electron/path.txt ]]; then
  env -u ELECTRON_SKIP_BINARY_DOWNLOAD node node_modules/electron/install.js
fi
export CHROME_DEVEL_SANDBOX="$scratch/chrome-sandbox" XDG_CONFIG_HOME="$scratch/config"
sudo install -o root -g root -m 4755 node_modules/electron/dist/chrome-sandbox "$CHROME_DEVEL_SANDBOX"
if [[ -n ${RW_CUTS_BUILT:-} ]]; then
  prior=$(cat out/rw-cuts-build)
  git diff --exit-code "$prior" HEAD -- src native apps mods plugins packaging patches build package.json pnpm-lock.yaml electron.vite.config.ts
  echo "Plain product from $prior"
else
  scripts/e2e-build.sh plain 2>&1 | tail -6
  echo "$RW_MAWS_PIN" > out/rw-cuts-build
fi
if [[ $part == build ]]; then exit 0; fi
openbox >"$scratch/openbox.log" 2>&1 &
wm=$!
trap 'kill "$wm" 2>/dev/null || :; rm -rf "$scratch"' EXIT
failed=0
play() {
  local label=$1
  shift
  local report="$scratch/$label.json" expected=1
  if [[ $label == checks ]]; then expected=3; elif [[ $label == again || $label == between ]]; then expected=2; fi
  PLAYWRIGHT_JSON_OUTPUT_NAME="$report" node_modules/.bin/playwright test --retries=0 --workers=1 --reporter=list,json --output="test-results/cuts-$label" "$@" || failed=1
  node -e 'const s = require(process.argv[1]).stats; if (s.expected !== Number(process.argv[2]) || s.skipped || s.unexpected || s.flaky) { console.error(s); process.exit(1); }' "$report" "$expected" || failed=1
}
for selected in before after controls wake waits drafts copies checks again between; do
  [[ $part == all || $part == "$selected" || ( $part == acts && $selected =~ ^(before|after|controls|wake)$ ) ]] || continue
  case $selected in
    after) RW_PROOF_SETTING=relay RW_PROOF_ONLY='^open it for the first time$|^Stop, and the link|^answer a request, and the link|^the app is killed' play after -c e2e/rw.config.ts e2e/rw.proof.ts ;;
    checks)
      play checks e2e/remote.spec.ts -g 'RW10 G2, over the relay route|B dropped from the org'
      MAWS_REMOTE_LATENCY_CHECK=1 play echo e2e/remote-latency.spec.ts -g 'RW9 F5' ;;
    again|between)
      export RW_PICTURES="$PWD/test-results/pictures"
      mkdir -p "$RW_PICTURES"
      play "$selected" -c e2e/rw.config.ts e2e/rw.recomposed.ts -g "RW10 $selected" ;;
    *) play "$selected" -c e2e/rw.config.ts e2e/rw.cuts.ts -g "RW12: $selected" ;;
  esac
done
exit "$failed"
