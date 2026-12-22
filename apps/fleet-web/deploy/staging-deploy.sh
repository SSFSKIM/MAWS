#!/bin/zsh
# Deploys Fleet Web's STAGING Workers (fleet-frames-staging, then fleet-web-staging) from this clean MAWS checkout: the
# page's build, then `deployment staging` (deploy/deploy.ts), which derives every target from the staging hub's committed
# configuration and the site's host, and writes nothing until Access guards that host. It names staging and takes no
# option: nothing passed here can name a Worker, a host or a configuration. The setup token and the site's host are read
# from staging's secrets directory at run time and never printed. Every wrangler call prints the target it checked
# ("wrangler target …"); the run fails unless there were exactly two: the frame host's, then the site's, each staging's.
#
# Usage: zsh apps/fleet-web/deploy/staging-deploy.sh
# Environment (deploy/README.md, "Staging"): DESK_STAGING_SECRETS, the directory holding CF_ACCESS_SETUP_TOKEN and
# STORE_SITES (the one the hub's staging-deploy.sh reads, the same variable and default); DESK_STAGING_DIR, where the log
# goes; DESK_HEAVY_WRAPPER, a command prefix for the page's build (a slot limiter, say).
readonly SITE_WORKER=fleet-web-staging
readonly FRAMES_WORKER=fleet-frames-staging
D=${0:A:h:h:h:h}
(( $# == 0 )) || { print -r -- "staging-deploy.sh takes no option (it deploys staging, from the checkout it is in): stop"; exit 2; }
OUT=${DESK_STAGING_DIR:-$HOME/.local/state/fleet-web-staging}
[[ $(git -C $D rev-parse --show-toplevel 2>/dev/null) == "${D:A}" ]] || { print -r -- "$D is not the top of a git worktree: stop"; exit 2; }
# The reviewed tree alone: no change to a tracked file, and no untracked file that is not ignored (the build would ship
# a stray script beside an extensionless import, or anything under public/).
[[ -z "$(git -C $D status --porcelain --untracked-files=all)" ]] || { print -r -- "$D has uncommitted changes or untracked files: stop"; exit 3; }
# Nor an ignored file under public/: the build copies it whole, and the upload, which reads no .gitignore, serves it
# (under /icons/ with no Access assertion). Generated directories elsewhere, dist/ among them, stay allowed.
leftovers=$(git -C $D ls-files --others --ignored --exclude-standard -- apps/fleet-web/public)
[[ -z $leftovers ]] || { print -r -- "ignored files under apps/fleet-web/public would ship: $leftovers: stop"; exit 3; }
# Staging's secrets directory: DESK_STAGING_SECRETS, or the default the hub's staging-deploy.sh reads too, under $HOME
# as its data file says (read as text, never run), so both scripts follow one default.
DEFAULT=$D/apps/desk-hub/deploy/staging-secrets-dir
[[ -n $DESK_STAGING_SECRETS || -r $DEFAULT ]] || { print -r -- "no DESK_STAGING_SECRETS, and no $DEFAULT: stop"; exit 2; }
S=${DESK_STAGING_SECRETS:-$HOME/$(<$DEFAULT)}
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
# Exactly two wrangler calls: the frame host's, then the site's, each naming staging's Worker.
calls=("${(@f)$(/usr/bin/grep '^wrangler target ' $LOG)}")
print -r -- "wrangler calls: ${(j:; :)calls}" | tee -a $LOG
print -r -- "log: $LOG"
(( rc == 0 && ${#calls} == 2 )) || exit 1
[[ $calls[1] == "wrangler target $FRAMES_WORKER (config worker $FRAMES_WORKER, "* && $calls[2] == "wrangler target $SITE_WORKER (config worker $SITE_WORKER, "* ]] || exit 1
