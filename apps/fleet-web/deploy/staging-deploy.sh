#!/bin/zsh
# Deploys Fleet Web's STAGING Workers (fleet-frames-staging, then fleet-web-staging) from this clean MAWS checkout: the
# page's build, then `deployment staging` (deploy/deploy.ts), which derives every target from the staging hub's committed
# configuration and the site's host, and writes nothing until Access guards that host. It names staging and takes no
# option: nothing passed here can name a Worker, a host or a configuration. The setup token and the site's host are read
# from staging's secrets directory at run time and never printed. Every wrangler call prints the target it checked
# ("wrangler target …"); the run fails unless there were exactly two, each naming one of staging's two Workers.
#
# Usage: zsh apps/fleet-web/deploy/staging-deploy.sh
# Environment (deploy/README.md, "Staging"): DESK_STAGING_SECRETS, the directory holding CF_ACCESS_SETUP_TOKEN and
# STORE_SITES (the one the hub's staging-deploy.sh reads, the same variable and default); DESK_STAGING_DIR, where the log
# goes; DESK_HEAVY_WRAPPER, a command prefix for the page's build (a slot limiter, say).
readonly SITE_WORKER=fleet-web-staging
readonly FRAMES_WORKER=fleet-frames-staging
D=${0:A:h:h:h:h}
(( $# == 0 )) || { print -r -- "staging-deploy.sh takes no option (it deploys staging, from the checkout it is in): stop"; exit 2; }
# Staging's secrets directory is the hub's staging script's: the same variable, its default read from that script's
# own line, so one line holds it.
eval "$(/usr/bin/grep -m1 '^S=\${DESK_STAGING_SECRETS:-' $D/apps/desk-hub/deploy/staging-deploy.sh)"
[[ -n $S ]] || { print -r -- "no secrets directory: DESK_STAGING_SECRETS, or the default in apps/desk-hub/deploy/staging-deploy.sh: stop"; exit 2; }
OUT=${DESK_STAGING_DIR:-$HOME/.local/state/fleet-web-staging}
[[ $(git -C $D rev-parse --show-toplevel 2>/dev/null) == "${D:A}" ]] || { print -r -- "$D is not the top of a git worktree: stop"; exit 2; }
[[ -z "$(git -C $D status --porcelain --untracked-files=no)" ]] || { print -r -- "$D has uncommitted changes: stop"; exit 3; }
[[ -r $S/CF_ACCESS_SETUP_TOKEN && -r $S/STORE_SITES ]] || { print -r -- "CF_ACCESS_SETUP_TOKEN and STORE_SITES are not readable in $S (DESK_STAGING_SECRETS): stop"; exit 2; }
umask 077
mkdir -p $OUT || exit 2
LOG=$OUT/staging-deploy-$(date -u +%Y%m%dT%H%M%SZ).log
cd $D || exit 2
${=DESK_HEAVY_WRAPPER} pnpm --filter fleet-web build 2>&1 | tail -3
(( ${pipestatus[1]} == 0 )) || { print -r -- "the page's build failed: stop"; exit 5; }
[[ -f $D/apps/fleet-web/dist/index.html ]] || { print -r -- "no build of the page: stop"; exit 5; }
print -r -- "deploying Fleet Web to staging from $(git rev-parse --short=8 HEAD)" | tee $LOG
# The site's host is the hub's STORE_SITES file, one line (a line break is taken as a comma, so two hosts are refused).
printf '%s\n' "CF_ACCESS_SETUP_TOKEN=$(cat $S/CF_ACCESS_SETUP_TOKEN)" "DESK_STORE_SITES=${$(cat $S/STORE_SITES)//$'\n'/,}" \
  | pnpm --filter fleet-web deployment staging 2>&1 \
  | perl -ne 'print if /^wrangler target / || !/token|secret|bearer|eyJ/i' | tee -a $LOG | tail -30
rc=${pipestatus[2]}
print -r -- "deploy exit $rc" | tee -a $LOG
targets=$(/usr/bin/grep -c '^wrangler target ' $LOG)
others=$(/usr/bin/grep '^wrangler target ' $LOG | /usr/bin/grep -v -c -E "^wrangler target ($SITE_WORKER \(config worker $SITE_WORKER|$FRAMES_WORKER \(config worker $FRAMES_WORKER), ")
print -r -- "wrangler calls: $targets, naming another Worker: $others" | tee -a $LOG
print -r -- "log: $LOG"
(( rc == 0 && targets == 2 && others == 0 )) || exit 1
