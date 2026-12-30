#!/usr/bin/env bash
# bash scripts/rw-rollback.sh /absolute/stopped/profile [--accept-offline MACHINE_REF]...
# Exit 0 clear or explicitly accepted, 1 action needed, 2 remote answer needed, 3 cannot check.
# Keep the compiled reader in the pipe: nothing is written to the profile or to a temporary file.
set -u
cd "$(dirname "$0")/.." || exit 3
node_modules/.bin/esbuild scripts/rw-rollback.mjs --bundle --platform=node --alias:@shared=./src/shared --log-level=silent | node - "$@"
status=("${PIPESTATUS[@]}")
if [[ ${status[0]} != 0 || ${status[1]} -gt 3 ]]; then echo '{"tools":1}'; exit 3; fi
exit "${status[1]}"
