#!/usr/bin/env bash
# RW8's journey between two machines on one Mac (e2e/rw.proof.ts), from a clean checkout with its plain e2e build. It
# fetches the pinned sminos, whose real daemon and bridge carry the terminal sessions, and for the setting `old` builds
# the machine's older MAWS beside this one.
#   RW_PROOF_SETTING=relay|direct|slow|load|old [RW_PROOF_ONLY=<regexp over step names>] scripts/rw-proof.sh
# Exit 1 when a step was not right. The account is in test-results/rw-proof-<setting>/journey.md.
set -euo pipefail
cd "$(dirname "$0")/.."
beside=$(mktemp -d "${TMPDIR:-/tmp}/rw-proof.XXXXXX")
beside=$(cd "$beside" && pwd -P)
trap 'git worktree remove --force "$beside/old" 2>/dev/null || true; rm -rf "$beside"' EXIT
export GIT_TERMINAL_PROMPT=0 RW_SMINOS_ROOT=$beside/sminos RW_SMINOS_PIN=${RW_SMINOS_PIN:-0b6fd3009aa4b8c458932ef5fa9ea96d2beae605}
RW_MAWS_PIN=$(git rev-parse HEAD)
export RW_MAWS_PIN
git init -q "$RW_SMINOS_ROOT"
git -C "$RW_SMINOS_ROOT" fetch -q --no-tags --depth=1 https://github.com/SSFSKIM/doperpowers.git "$RW_SMINOS_PIN"
git -C "$RW_SMINOS_ROOT" checkout -q --detach "$RW_SMINOS_PIN"
if [[ ${RW_PROOF_SETTING:-relay} == old ]]; then
  # the small baseline's build, from before the one runtime, the one opening and the one intention (RW4 to RW7)
  export RW_OLD_PIN=${RW_OLD_PIN:-0b381a4de6419dbcd43b8c821685f9f49cbab556} RW_OLD_ROOT=$beside/old
  git cat-file -e "$RW_OLD_PIN^{commit}" 2>/dev/null || git fetch -q --no-tags --depth=1 origin "$RW_OLD_PIN"
  git worktree add -q --detach "$RW_OLD_ROOT" "$RW_OLD_PIN"
  (cd "$RW_OLD_ROOT" && pnpm install --frozen-lockfile --prefer-offline >/dev/null && MAWS_HARNESS=0 node_modules/.bin/electron-vite build >/dev/null)
fi
for bin in /Library/Frameworks/Python.framework/Versions/3.12/bin "${RUNNER_TOOL_CACHE:-/none}"/Python/3.12.*/"$(uname -m)"/bin; do
  if [[ -x $bin/python3 ]]; then export PATH="$bin:$PATH"; break; fi
done
python3 -I -c 'import sys; sys.exit(None if sys.version_info[:2] == (3, 12) else "Python 3.12 needed, found " + sys.version)'
# A Linux runner has no window manager: a window shown without activating it draws one frame a second there
if [[ $(uname) == Linux ]]; then export MAWS_E2E_FOREGROUND=1; else export MAWS_E2E_QUIET=1; fi
node_modules/.bin/playwright test -c e2e/rw.config.ts e2e/rw.proof.ts
