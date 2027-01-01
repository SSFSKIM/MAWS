#!/usr/bin/env bash
# Build the release, not the branch containing the instruments. The runtime packages are pinned by the same lock.
set -euo pipefail
cd "$(dirname "$0")/.."
pin=58c22de870089966840d58b0cf8cfd27e3575bac
git cat-file -e "$pin^{commit}" 2>/dev/null || git fetch -q --no-tags --depth=1 origin "$pin"
git diff --quiet "$pin" -- pnpm-lock.yaml pnpm-workspace.yaml patches || { echo 'release dependencies differ' >&2; exit 1; }
tree=$PWD/.claude/worktrees/rw-staging-22-$$
git worktree add -q --detach "$tree" "$pin"
trap 'git worktree remove --force "$tree"' EXIT
for path in node_modules apps/*/node_modules; do
  [[ ! -d $path ]] || ln -s "$PWD/$path" "$tree/$path"
done
(
  unset MAWS_E2E_BUILD_CACHE MAWS_E2E_BUILD_KEY MAWS_E2E_BUILD_REQUIRE MAWS_BUILD_RENDERER
  "$tree/scripts/e2e-build.sh" plain
)
[[ -f $tree/out/main/mawsd.js && -f $tree/out/renderer/index.html ]]
rm -rf out
mv "$tree/out" out
digest=$(node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --input-type=module \
  -e 'import {outputDigest} from "./test/support/rw/paired.ts"; console.log(outputDigest(process.cwd()))')
printf '%s %s\n' "$pin" "$digest" >node_modules/.rw-staging-build
echo "Staging 23 $pin, output $digest"
