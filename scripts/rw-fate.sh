#!/usr/bin/env bash
# What became of a message between two machines (RW10 G7; e2e/rw.fate.ts), from a clean checkout with its plain e2e
# build: a real hub, two real machine endpoints and each machine's real sminos daemon, from the commits named here.
#   RW_SMINOS_PIN=<commit with `sminos fate`> RW_SMINOS_OLD_PIN=<one before it> scripts/rw-fate.sh
# Exit 1 when a step was not right. The account is in test-results/rw-fate/account.md.
set -euo pipefail
cd "$(dirname "$0")/.."
beside=$(mktemp -d "${TMPDIR:-/tmp}/rw-fate.XXXXXX")
beside=$(cd "$beside" && pwd -P)
trap 'rm -rf "$beside"' EXIT
export GIT_TERMINAL_PROMPT=0 RW_SMINOS_ROOT=$beside/sminos RW_FATE_OLD_ROOT=$beside/old
export RW_SMINOS_PIN=${RW_SMINOS_PIN:-9a79437be767ad46817100741724c6aba5d0fee8} RW_SMINOS_OLD_PIN=${RW_SMINOS_OLD_PIN:-b92a1cd3ee6d498b55e0dd96d5b984c24c187ea5}
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
for pair in "$RW_SMINOS_ROOT $RW_SMINOS_PIN" "$RW_FATE_OLD_ROOT $RW_SMINOS_OLD_PIN"; do
  read -r root pin <<<"$pair"
  git init -q "$root"
  git -C "$root" fetch -q --no-tags --depth=1 https://github.com/SSFSKIM/doperpowers.git "$pin"
  git -C "$root" checkout -q --detach "$pin"
done
for bin in /Library/Frameworks/Python.framework/Versions/3.12/bin "${RUNNER_TOOL_CACHE:-/none}"/Python/3.12.*/"$(uname -m)"/bin; do
  if [[ -x $bin/python3 ]]; then export PATH="$bin:$PATH"; break; fi
done
python3 -I -c 'import sys; sys.exit(None if sys.version_info[:2] >= (3, 10) else "Python 3.10 needed, found " + sys.version)'
node_modules/.bin/playwright test -c e2e/rw.config.ts e2e/rw.fate.ts
