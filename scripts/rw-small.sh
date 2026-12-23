#!/usr/bin/env bash
# The small baseline's one-Mac rounds, from a clean checkout with its plain e2e build (test/support/rw/README.md,
# "On one Mac"): the pinned sminos producer and its Python, then the runner.
#   scripts/rw-small.sh <absolute dir, outside the checkout and /tmp> --rounds <n> --minutes <n>
# Evidence goes to <dir>/evidence and stays there between calls. The exit status is the runner's.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
dir=$1
shift
export RW_SMINOS_PIN=c26fb9d6135d4ca3cb20a5a906c4b76792d0e53e RW_SMINOS_ROOT=$dir/sminos GIT_TERMINAL_PROMPT=0 MAWS_E2E_QUIET=1
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
mkdir -p "$dir"
if [[ $(git -C "$RW_SMINOS_ROOT" rev-parse -q --verify HEAD 2>/dev/null) != "$RW_SMINOS_PIN" ]]; then
  rm -rf "$RW_SMINOS_ROOT"
  git init -q "$RW_SMINOS_ROOT"
  git -C "$RW_SMINOS_ROOT" fetch -q --no-tags --depth=1 https://github.com/SSFSKIM/doperpowers.git "$RW_SMINOS_PIN"
  git -C "$RW_SMINOS_ROOT" checkout -q --detach "$RW_SMINOS_PIN"
fi
for bin in /Library/Frameworks/Python.framework/Versions/3.12/bin "${RUNNER_TOOL_CACHE:-/none}"/Python/3.12.*/"$(uname -m)"/bin; do
  if [[ -x $bin/python3 ]]; then export PATH="$bin:$PATH"; break; fi
done
python3 -I -c 'import sys; sys.exit(None if sys.version_info[:2] == (3, 12) else "Python 3.12 needed, found " + sys.version)'
exec node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
  test/support/rw/small-run.ts "$dir/evidence" "$@"
