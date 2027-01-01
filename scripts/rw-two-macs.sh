#!/usr/bin/env bash
# RW12's overnight check between two Macs (docs/doperpowers/specs/2026-12-29-rw8-two-macs-proposal.md). Run it on the
# MacBook, from a clean checkout with its plain e2e build. The mini runs the app and a test hub; the MacBook runs the
# sessions' host.
#
#   scripts/rw-two-macs.sh [plan]                         says what it would do and checks what it needs; changes nothing
#   scripts/rw-two-macs.sh run --approved-by-owner [--only <cells>] [--simulated <small-report.json>] [--wait-hours <n>]
#   scripts/rw-two-macs.sh undo [<id>]                    ends and removes a run from its own records, on both Macs
#
# --only selects RW8 cells (four attempts each, e.g. 'A/cold-long') and night exercises (once each, e.g. 'night/history').
# A run always undoes itself, also when it fails or is interrupted. Its result stays in ~/.local/share/rw-two-macs/results;
# the mini's part of it is removed there only once it is here whole.
# `undo` exits 1, and says what it is, when something is left. RW_MINI names the mini's SSH alias (default: mini).
set -euo pipefail
umask 077

here=$(cd "$(dirname "$0")/.." && pwd -P)
home=$HOME/.local/share/rw-two-macs
mini=${RW_MINI:-mini}
hub_port=47952    # on both Macs' 127.0.0.1; on the mini the next one too
direct_port=47960 # the MacBook's tailnet address during direct exercises and throughout both recovery exercises
limit=175         # worst-case occupied minutes, including setup and teardown
release=58c22de870089966840d58b0cf8cfd27e3575bac
need_gb=12
sminos_pin=90410d2b7083d90aedfec1728ff3a14707cf1320 # doperpowers, whose test producer runs the terminal sessions
# One the firewall already lets in, so that no question and no new firewall entry comes of it
node=${RW_NODE:-$HOME/.nvm/versions/node/v22.23.2/bin/node}
firewall=/usr/libexec/ApplicationFirewall/socketfilterfw
tailscale=/Applications/Tailscale.app/Contents/MacOS/Tailscale
gb=$((1024 * 1024))
# The same path on both Macs, and the hub at the same port. Only a rehearsal, one machine as both, needs two of each.
far_home=$home near_hub=$hub_port address=''
if [[ -n ${RW_REHEARSAL:-} ]]; then # scripts/rw-two-macs-rehearse.sh, on a hosted Mac that is thrown away
  [[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || { echo "a rehearsal is for a hosted Mac" >&2; exit 2; }
  far_home=$RW_REHEARSAL/.local/share/rw-two-macs near_hub=$((hub_port + 10)) address=$RW_REHEARSAL_ADDRESS limit=60
fi

say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }
# No shared connection, no agent and no forwarding but the ones named; BatchMode, so it never asks for anything.
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no -o ControlPath=none -o ForwardAgent=no -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
on_mini() { # the script comes on stdin; its arguments pass through the mini's login shell, so they are quoted for it
  local words=''
  (($# == 0)) || words=$(printf ' %q' "$@")
  # shellcheck disable=SC2029 # meant to be expanded here
  ssh "${ssh_opts[@]}" "$mini" "/bin/bash -s --$words"
}
free_gb() { echo $(($(df -k "$1" | awk 'END{print $4}') / gb)); }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true; }
tailnet_address() { if [[ -n $address ]]; then echo "$address"; else "$tailscale" ip -4 2>/dev/null | head -1; fi; }

# ---- plan

problems=0
want() { # want <what> <command...>: one line, and a problem when the command fails
  local what=$1
  shift
  if "$@" >/dev/null 2>&1; then echo "  ok       $what"; else
    echo "  MISSING  $what"
    problems=$((problems + 1))
  fi
}
at_least() { [[ ${1:-0} -ge $2 ]]; }
is_free() { [[ -z $(listening "$1") ]]; }
is_clean() { [[ -z $(git --no-optional-locks -C "$here" status --porcelain) ]]; }
# What the install's own scripts bring, which an install without them leaves out unsaid
has_programs() { [[ -f $1/node_modules/electron/path.txt && -x $1/node_modules/electron/dist/$(<"$1/node_modules/electron/path.txt") && -x $1/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper ]]; }
is_release() {
  local digest
  [[ -f $here/out/main/mawsd.js && -f $here/node_modules/.rw-staging-build ]] || return 1
  digest=$(cd "$here" && "$node" --disable-warning=ExperimentalWarning --experimental-strip-types --input-type=module \
    -e 'import {outputDigest} from "./test/support/rw/paired.ts"; console.log(outputDigest(process.cwd()))') || return 1
  [[ $(<"$here/node_modules/.rw-staging-build") == "$release $digest" ]]
}
firewall_lets_in() {
  local entry
  entry=$("$firewall" --listapps | grep -F -A1 " $node ") || true
  [[ -x $node && ($("$firewall" --getglobalstate) != *enabled* || $entry == *'Allow incoming'*) ]]
}
# What the mini answers for, one key=value a line, read only
mini_facts() {
  on_mini "$hub_port" "$direct_port" <<'REMOTE'
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
busy=''
for port in "$1" "$(($1 + 1))"; do [ -z "$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null)" ] || busy="$busy $port"; done
echo "user=$(id -un)"
echo "desktop=$(stat -f %Su /dev/console)"
echo "arch=$(uname -m)"
echo "free=$(($(df -k "$HOME" | awk 'END{print $4}') / 1048576))"
echo "node=$([ -x "$HOME/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin/node" ] && echo yes)"
echo "check=$([ -x "$HOME/actions-runner-maws/ci-kit/hooks/desktop-check.sh" ] && echo yes)"
echo "dialog=$(sed -n 's/^phase=//p' "$HOME/Library/Logs/ci-kit/dialog-alert.state" 2>/dev/null)"
echo "queue=$([ -x "$HOME/.local/bin/mini-run" ] && echo yes)"
echo "waiting=$("$HOME/.local/bin/mini-run" show 2>/dev/null | grep -cE '^ +[0-9]+ ')"
echo "busy=$busy"
echo "left=$(ls "$HOME/.local/share/rw-two-macs" 2>/dev/null | tr '\n' ' ')"
echo "load=$(sysctl -n vm.loadavg | tr -d '{}')"
REMOTE
}

plan() {
  local facts='' address=$address head
  address=$(tailnet_address)
  head=$(git -C "$here" rev-parse --short=10 HEAD)
  facts=$(mini_facts 2>/dev/null) || true
  fact() { sed -n "s/^$1=//p" <<<"$facts"; }
  cat <<TEXT
RW12, one overnight check between two Macs. Nothing is started, changed or opened by this plan.

Build        Staging 23 (${release:0:10}), instruments $head. Built once, copied to the mini, compared by digest.
On the mini  the app, its window and a test hub, as a job of the mini's queue, alone on the machine for at most $limit min.
On this Mac  the sessions' host: a private daemon with replayed sessions. No window, no model, no real session.
Full night   About 2½ hours plus queue and copy. Five RW8 journeys × two producers × two routes, twice each;
             240+ key echoes at rest and beside each of save, read and diff; long history after relaunch,
             warm switch and older page; route changes, a three-minute process freeze and mixed work on each route.
             No real sleep. Only test processes pause. A temporary idle-sleep assertion here, no settings changed.
Network      127.0.0.1:$hub_port on this Mac leads through SSH to the hub on the mini's 127.0.0.1.
             $direct_port on this Mac's tailnet address is open for direct exercises and throughout both recovery exercises.
Files        ~/.local/share/rw-two-macs/<id> on both Macs, and /tmp directories whose names are written down there.

This Mac
TEXT
  want "a clean checkout" is_clean
  want "Staging 23 build and digest (nice -n 15 scripts/rw-two-macs-build.sh)" is_release
  want "its packages (pnpm install --frozen-lockfile)" test -x "$here/node_modules/.bin/playwright"
  want "their Electron and terminal helper (pnpm run postinstall)" has_programs "$here"
  want "Python 3.12" /Library/Frameworks/Python.framework/Versions/3.12/bin/python3 -I -S -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))'
  want "Node for the host, one the firewall already lets in" firewall_lets_in
  want "a tailnet address" test -n "$address"
  want "$need_gb GB free ($(free_gb "$HOME") now)" at_least "$(free_gb "$HOME")" "$need_gb"
  want "ports $near_hub and $direct_port free" eval "is_free $near_hub && is_free $direct_port"
  echo "  note     load $(sysctl -n vm.loadavg | tr -d '{}'): recorded with each attempt, not waited for"
  echo
  echo "The mini (through SSH, reading only)"
  want "it answers" test -n "$facts"
  want "the same account name here and there" test "$(fact user)" = "$(id -un)"
  want "that account at its screen" test "$(fact desktop)" = "$(id -un)"
  want "the same kind of processor" test "$(fact arch)" = "$(uname -m)"
  want "$need_gb GB free ($(fact free) now)" at_least "$(fact free)" "$need_gb"
  want "its CI runner's Node, only read" test "$(fact node)" = yes
  want "its desktop check" test "$(fact check)" = yes
  want "no system dialog waiting on its screen, which its desktop check would refuse once its turn comes" test "$(fact dialog)" != open
  want "its queue" test "$(fact queue)" = yes
  want "ports $hub_port and $((hub_port + 1)) free" test -z "$(fact busy | tr -d ' ')"
  want "nothing of an earlier run" test -z "$(fact left | tr -d ' ')"
  echo "  note     $(fact waiting) jobs wait in its queue; load $(fact load)"
  echo
  want "nothing of an earlier run on this Mac" test -z "$(find "$home" -mindepth 1 -maxdepth 1 ! -name results 2>/dev/null)"
  echo
  if ((problems)); then
    echo "$problems missing: run would refuse."
    return 1
  fi
  echo "Ready. After the owner's approval: scripts/rw-two-macs.sh run --approved-by-owner"
}

# ---- undo

left=0
gone() { # gone <what> <command that must print nothing>
  local what=$1 rest
  shift
  rest=$("$@" 2>/dev/null) || true
  if [[ -z $rest ]]; then echo "  gone     $what"; else
    echo "  LEFT     $what: $(tr '\n' ' ' <<<"$rest" | cut -c1-300)"
    left=1
  fi
}
recorded() { sed -n "s/^$1=//p" "$root/state" 2>/dev/null | tail -1; }
# A process is ended only when it still is the one that was started: its pid and its start time, both written down then.
is_recorded() {
  local pid=${1%% *} since=${1#* }
  [[ -n $1 && $(LC_ALL=C ps -o lstart= -p "$pid" 2>/dev/null | sed 's/ *$//') == "$since" ]]
}
end_recorded() { # end_recorded <name> <seconds to wait>
  local entry pid i
  entry=$(recorded "$1")
  pid=${entry%% *}
  is_recorded "$entry" || return 0
  kill -TERM "$pid" 2>/dev/null || true
  for ((i = 0; i < $2; i++)); do is_recorded "$entry" || return 0; sleep 1; done
  kill -KILL "$pid" 2>/dev/null || true
}
still_recorded() { local entry; entry=$(recorded "$1"); if is_recorded "$entry"; then echo "${entry%% *}"; fi; }
# Everything here that names the run's directory, other than this script and what it runs
# shellcheck disable=SC2009 # pgrep would find by a pattern what has to be found by an exact path, and cannot leave itself out
naming_root() { ps -axww -o pid=,command= | grep -F "$root/" | grep -vE '(^ *[0-9]+ grep )|rw-two-macs\.sh' || true; }

undo_mini() {
  on_mini "$far_root" "$label" "$hub_port" <<'REMOTE'
export PATH=$HOME/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
set -o pipefail
root=$1 label=$2 port=$3 left=0
case $root in "$HOME"/.local/share/rw-two-macs/rw[0-9a-f]*) ;; *) echo "  LEFT     refused to look in $root"; exit 1 ;; esac
mine() { ps -p "$1" -o command= 2>/dev/null | grep -qF "$root/"; }
scratch() { sed -n '/^\/tmp\//p' "$root/running" 2>/dev/null; }
roots=$(scratch)
pid=$(cat "$root/job.pid" 2>/dev/null)
if [ -n "$pid" ] && mine "$pid"; then # the attempts: their own script ends what they started
  kill -TERM "$pid"
  for _ in $(seq 75); do mine "$pid" || break; sleep 1; done
fi
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null
for _ in $(seq 95); do launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 || break; sleep 1; done
roots="$roots $(scratch)" # it may have made more until it ended
if [ -e "$root/running" ]; then
  node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
    "$root/tree/test/support/rw/two-macs-run.ts" clear "$root/running" 2>&1 | sed 's/^/  /' ||
    { echo "  LEFT     its last attempt: clearing it up failed"; left=1; }
fi
gone() { if [ -z "$2" ]; then echo "  gone     $1"; else echo "  LEFT     $1: $2"; left=1; fi; }
gone "the mini's job" "$(launchctl print "gui/$(id -u)/$label" 2>/dev/null | head -1)"
gone "its processes" "$(ps -axww -o pid=,command= | grep -F "$root/" | grep -vE 'grep |bash -s' | cut -c1-120 | tr '\n' ' ')"
gone "its ports" "$(lsof -nP -iTCP:"$port" -iTCP:"$((port + 1))" -sTCP:LISTEN -t 2>/dev/null | tr '\n' ' ')"
gone "its scratch in /tmp" "$(for d in $roots; do [ ! -e "$d" ] || echo "$d"; done | tr '\n' ' ')"
# The files go last, and stay while something runs: they are what says whose it is. The results wait for `drop_mini`.
if [ "$left" = 0 ]; then
  rm -rf "$root/tree" "$root/sminos"
  gone "its copy of the build" "$(ls -d "$root/tree" "$root/sminos" 2>/dev/null | tr '\n' ' ')"
fi
exit "$left"
REMOTE
}
drop_mini() { # after `undo_mini` and `fetch`
  on_mini "$far_root" <<'REMOTE'
rm -rf "$1"
if [ -e "$1" ]; then echo "  LEFT     its files: $1"; exit 1; fi
rmdir "$(dirname "$1")" 2>/dev/null
echo "  gone     its files"
REMOTE
}
# The mini's evidence and its log, brought into result/. It succeeds only when every file of the evidence is here as it is
# there, or when there is none.
fetch() {
  local files='find evidence -type f -exec shasum -a 256 {} + | LC_ALL=C sort' ours theirs
  theirs=$(on_mini "$far_root" <<<"set -o pipefail; cd \"\$1\" 2>/dev/null || exit 0; [ ! -e evidence ] || $files") || return 1
  [[ -n $theirs ]] || return 0
  mkdir -p "$root/result" || return 1
  # Standalone undo may be the first fetch. Without this run's selection the report can't read its evidence.
  cp "$root/run.json" "$root/result/" || return 1
  scp -q -r "${ssh_opts[@]}" "$mini:$far_root/evidence" "$mini:$far_root/job.log" "$root/result/" || return 1
  ours=$(cd "$root/result" && eval "$files") || return 1
  [[ $ours == "$theirs" ]]
}

write_report() {
  # Parsing damaged evidence can echo its contents. Only the report itself belongs in the log.
  (cd "$here" && "$node" --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
    test/support/rw/two-macs-run.ts report "$root/result" "$@") 2>/dev/null
}

undo() {
  root=$home/$1 far_root=$far_home/$1 label=maws.$1
  [[ $1 =~ ^rw[0-9a-f]{8}$ ]] || { echo "not a run's id: $1" >&2; return 2; }
  [[ -f $root/state ]] || { echo "no records of $1 on this Mac" >&2; return 2; }
  left=0
  local scratch
  say "undoing $1"
  echo "This Mac"
  scratch=$(sed -n '/^\/tmp\//p' "$root/running" 2>/dev/null) || true
  end_recorded host 90 # it ends its own daemon, hosts and producer
  end_recorded tunnel 5
  end_recorded awake 2
  scratch+=" $(sed -n '/^\/tmp\//p' "$root/running" 2>/dev/null)" || true # it may have made more until it ended
  if [[ -e $root/running ]]; then
    "$node" --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
      "$here/test/support/rw/two-macs-run.ts" clear "$root/running" 2>&1 | sed 's/^/  /' ||
      { echo "  LEFT     its last attempt: clearing it up failed"; left=1; }
  fi
  gone "the host" still_recorded host
  gone "the SSH connection" still_recorded tunnel
  gone "the keep-awake" still_recorded awake
  gone "what names its files" naming_root
  gone "its ports" eval "listening $near_hub; listening $direct_port"
  # shellcheck disable=SC2016 # expanded by the inner shell
  gone "its scratch in /tmp" /bin/bash -c 'for d in $1; do [ ! -e "$d" ] || echo "$d"; done' _ "$scratch"
  gone "a firewall entry of its own" eval "\"$firewall\" --listapps | grep -F \"$root\""
  if [[ $(recorded mini) == yes ]]; then
    echo "The mini"
    local stopped=yes
    undo_mini || stopped='' left=1
    if [[ $(recorded results) != copied ]] && ! fetch; then
      echo "  LEFT     its results, not copied whole: they stay on the mini in $far_root/evidence"
      left=1
    elif [[ -n $stopped ]]; then
      record results=copied
      drop_mini || left=1
    fi
  fi
  if ((left)); then
    say "not all of it is gone. The records stay in $root; after a look: scripts/rw-two-macs.sh undo $1"
    return 1
  fi
  if [[ -d $root/result ]]; then
    if [[ -d $root/result/evidence && ! -s $root/result/report.md ]]; then
      # An incomplete report exits 1, as expected after an interruption. Keep the evidence even if unreadable.
      local status=0
      write_report >"$root/result/report.md" || status=$?
      if ((status > 1)); then say "could not make the report; keeping the recovered evidence"; fi
    fi
    if ! mkdir -p "$home/results" || [[ -e $home/results/$1 ]] || ! mv "$root/result" "$home/results/$1"; then
      say "the result could not be moved to $home/results/$1: it stays in $root/result"
      return 1
    fi
    say "the result is in $home/results/$1"
  fi
  if ! rm -rf "$root" || [[ -e $root ]]; then say "not all of $root could be removed"; return 1; fi
  say "undone: nothing of $1 is left on either Mac but its result"
}

# ---- run

# From the checkout: the root's own directories, then the named ones of the checkout under tree/. Links keep their targets.
pack() {
  local from=$1
  shift
  COPYFILE_DISABLE=1 nice -n 15 tar -cf - -s '|^\./|tree/|S' -C "$from" tree sminos -C "$from/far" run.json -C "$PWD" "$@"
}
record() { printf '%s\n' "$1" >>"$root/state"; }
record_pid() { record "$1=$2 $(LC_ALL=C ps -o lstart= -p "$2" | sed 's/ *$//')"; }

finish() {
  local status=$?
  trap - EXIT
  trap '' INT TERM HUP
  exec 9>&- # the SSH connection's stdin: it ends by itself, had this script died instead
  undo "$id" || status=1
  exit "$status"
}

selected_limit() {
  # Reserve every diagnostic's whole slot, plus five minutes to start, three to clear and one for rounding.
  # RW8 keeps its 25-minute allowance for a pair of cells; allow two minutes per attempt beyond that.
  (cd "$here" && "$node" --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --input-type=module -e '
    import { nightSlots, pairCells, MOST } from "./test/support/rw/two-macs.ts";
    const pattern = process.argv[1], cells = pairCells(pattern).length, slots = nightSlots(pattern);
    const minutes = (cells ? 25 + Math.max(0, cells - 2) * MOST * 2 : 9) + slots.reduce((n, s) => n + s.minutes, 0);
    if (!cells && !slots.length) { console.error("--only matched no cells or exercises"); process.exit(2); }
    if (minutes > Number(process.argv[2])) { console.error("--only exceeds the overnight limit; select fewer exercises"); process.exit(2); }
    console.log(minutes);
  ' -- "$1" "$limit")
}

run() {
  local approved='' simulated='' hours=4 only=''
  while (($#)); do
    case $1 in
      --approved-by-owner) approved=yes ;;
      --only) only=$2; shift ;;
      --simulated) simulated=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2"); shift ;;
      --wait-hours) hours=$2; shift ;;
      *) echo "unknown: $1" >&2; exit 2 ;;
    esac
    shift
  done
  [[ $approved == yes ]] || { echo "This starts programs on two Macs. It needs the owner's approval, given as --approved-by-owner." >&2; exit 2; }
  [[ -z $simulated || -f $simulated ]] || { echo "no report at $simulated" >&2; exit 2; }
  [[ $hours =~ ^[0-9]+$ ]] || { echo "--wait-hours takes a number" >&2; exit 2; }
  [[ $only =~ ^[a-zA-Z/:|.-]*$ ]] || { echo "--only takes a plain pattern" >&2; exit 2; }
  if [[ -n $only && -z ${RW_REHEARSAL:-} ]]; then limit=$(selected_limit "$only") || exit 2; fi
  in_window() {
    [[ -z ${RW_REHEARSAL:-} ]] || return 0
    local now
    now=$(TZ=Asia/Seoul date +%H%M)
    # Leave a quarter hour after the maximum slot for fetching evidence and undo.
    ((10#${now:0:2} * 60 + 10#${now:2} < 8 * 60 - limit - 15)) || { say "too late to finish before 08:00 KST"; exit 2; }
  }
  in_window
  plan || exit 2

  id=rw$(openssl rand -hex 4)
  root=$home/$id far_root=$far_home/$id label=maws.$id
  mkdir -p "$home"
  mkdir "$root"
  : >"$root/state"
  trap finish EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  say "run $id"
  # a mark on this folder that goes with it, so no backup takes it in; the mini's gets one too, before it is filled
  tmutil addexclusion "$root" >/dev/null || { say "Time Machine did not take $root as left out"; exit 1; }

  local head address=$address collection digest it
  head=$(git -C "$here" rev-parse HEAD)
  address=$(tailnet_address)
  collection=$(openssl rand -hex 16)
  digest=$(awk '{print $2}' "$here/node_modules/.rw-staging-build")
  mkdir "$root/far"
  for it in "$root/run.json $root" "$root/far/run.json $far_root"; do # each Mac's own path to the socket
    printf '{"build":{"release":"%s","output":"%s","instruments":"%s","producer":"%s"},"collection":"%s","hubPort":%d,"address":"%s","port":%d,"socket":"%s"%s}\n' \
      "$release" "$digest" "$head" "$sminos_pin" "$collection" "$hub_port" "$address" "$direct_port" "${it#* }/host.sock" "${only:+,\"only\":\"$only\"}${RW_REHEARSAL:+,\"rehearsal\":\"${RW_REHEARSAL_CELLS:-.}\"}" >"${it%% *}"
  done

  say "the terminal producer and a one-commit copy of the checkout"
  export GIT_TERMINAL_PROMPT=0
  git init -q "$root/sminos"
  git -C "$root/sminos" fetch -q --no-tags --depth=1 https://github.com/SSFSKIM/doperpowers.git "$sminos_pin"
  git -C "$root/sminos" checkout -q --detach "$sminos_pin"
  git clone -q --depth=1 --no-tags "file://$here" "$root/tree"
  [[ $(git -C "$root/tree" rev-parse HEAD) == "$head" ]]
  "$node" "$here/test/support/rw/paired-stage.cjs" two-macs-host.ts "$root/host.cjs"
  printf '{"run":%s,"tree":"%s","pin":"%s","sminos":"%s","sminosPin":"%s","ledger":"%s","minutes":%d}\n' \
    "$(<"$root/run.json")" "$here" "$head" "$root/sminos" "$sminos_pin" "$root/running" "$((limit + 10))" >"$root/host.json"

  say "copying the built tree to the mini (about 1.5 GB)"
  record mini=yes
  # shellcheck disable=SC2029 # the paths are this script's own
  ssh "${ssh_opts[@]}" "$mini" "umask 077; mkdir -p '$far_home' && mkdir '$far_root' && tmutil addexclusion '$far_root' >/dev/null && nice -n 15 tar -xf - -C '$far_root'" \
    < <(cd "$here" && pack "$root" ./node_modules ./out ./apps/*/node_modules)
  rm -rf "$root/tree"
  digest='import {outputDigest} from "./test/support/rw/paired.ts"; import {verifyPin} from "./test/support/rw/x2.ts"; verifyPin(process.cwd(),process.argv[1]); console.log(outputDigest(process.cwd()))'
  local ours theirs
  ours=$(cd "$here" && "$node" --disable-warning=ExperimentalWarning --experimental-strip-types --input-type=module -e "$digest" "$head")
  theirs=$(on_mini "$far_root" "$head" "$digest" <<'REMOTE'
cd "$1/tree" && "$HOME/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin/node" --disable-warning=ExperimentalWarning --experimental-strip-types --input-type=module -e "$3" "$2"
REMOTE
  )
  [[ -n $ours && $ours == "$theirs" && $(<"$here/node_modules/.rw-staging-build") == "$release $ours" ]] || { say "the build on the mini is not this one"; exit 1; }
  say "the same build on both: ${ours:0:12}"

  # A job of the mini's desktop session, as the small baseline's were: started from a file in <root>, with no login item.
  on_mini "$far_root" "$label" "$limit" <<'REMOTE'
set -eu
root=$1 label=$2 limit=$3
shift 3
{
  echo '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
  echo "<plist version=\"1.0\"><dict><key>Label</key><string>$label</string><key>ProgramArguments</key><array>"
  for word in "$HOME/.local/bin/mini-run" --name 'remote-workstation: RW12, mini and MacBook' --alone --limit "$limit" -- \
    /bin/bash "$root/tree/scripts/rw-two-macs-mini.sh" "$root" "$limit" "$@"; do echo "<string>$word</string>"; done
  echo '</array><key>RunAtLoad</key><true/><key>ProcessType</key><string>Interactive</string><key>ExitTimeOut</key><integer>90</integer>'
  echo "<key>EnvironmentVariables</key><dict><key>HOME</key><string>$HOME</string></dict>"
  echo "<key>StandardOutPath</key><string>$root/job.log</string><key>StandardErrorPath</key><string>$root/job.log</string></dict></plist>"
} >"$root/job.plist"
plutil -lint -s "$root/job.plist"
launchctl bootstrap "gui/$(id -u)" "$root/job.plist"
REMOTE
  caffeinate -i -w $$ &
  record_pid awake $!

  say "in the mini's queue; nothing is open on this Mac until its turn comes (at most $hours h)"
  local state until=$((SECONDS + hours * 3600)) misses=0
  mini_state() { # turn, done, waiting, or lost when the job is gone without a word
    on_mini "$far_root" "$label" <<'REMOTE'
if [ -e "$1/done" ]; then echo "done $(cat "$1/done")"
elif ! launchctl print "gui/$(id -u)/$2" >/dev/null 2>&1; then echo lost
elif [ -e "$1/turn" ]; then echo turn
else echo waiting; fi
REMOTE
  }
  while :; do
    in_window
    state=$(mini_state) || state=unreachable
    [[ $state == waiting || $state == unreachable ]] || break
    ((SECONDS < until)) || { say "its turn did not come in $hours h"; exit 1; }
    sleep 30
  done
  [[ $state == turn ]] || { say "the mini's job ended before it began ($state)"; on_mini "$far_root" <<<"tail -5 \"\$1/job.log\"" || true; exit 1; }

  say "its turn: starting the host here"
  # SIGTERM, its time, or the end of this script ends it, with all it started
  env -i HOME="$root" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    "$node" "$root/host.cjs" "$root/host.json" >"$root/host.log" 2>&1 &
  record_pid host $!
  local i
  for ((i = 0; i < 90; i++)); do
    if grep -q ' ready$' "$root/host.log"; then break; fi
    sleep 1
  done
  grep -q ' ready$' "$root/host.log" || { say "the host did not start"; tail -5 "$root/host.log"; exit 1; }
  # One connection, with a command so that both ends send small writes at once: the hub's port to here, the host's socket
  # to there. IPQoS=none, since SSH would otherwise mark it as background traffic for the Wi-Fi.
  mkfifo "$root/tunnel.in"
  ssh "${ssh_opts[@]}" -o IPQoS=none -o ExitOnForwardFailure=yes \
    -L "127.0.0.1:$near_hub:127.0.0.1:$hub_port" -R "$far_root/host.sock:$root/host.sock" "$mini" 'echo open; exec cat >/dev/null' \
    <"$root/tunnel.in" >"$root/tunnel.log" 2>&1 9>&- &
  local tunnel=$!
  exec 9>"$root/tunnel.in"
  record_pid tunnel "$tunnel"
  for ((i = 0; i < 30; i++)); do
    if grep -q '^open$' "$root/tunnel.log"; then break; fi
    sleep 1
  done
  grep -q '^open$' "$root/tunnel.log" || { say "the SSH connection did not open"; tail -5 "$root/tunnel.log"; exit 1; }
  on_mini "$far_root" <<<"touch \"\$1/go\""
  say "attempts are being made (limit $limit min); the mini's log is in $far_root/job.log there"

  while :; do
    sleep 20
    state=$(mini_state) || state=unreachable
    if [[ $state == turn ]]; then misses=0; elif [[ $state != unreachable ]]; then break; elif ((++misses > 30)); then say "the mini has not answered for ten minutes"; break; fi
    kill -0 "$tunnel" 2>/dev/null || { say "the SSH connection ended"; break; }
  done
  say "the mini says: $state"

  mkdir -p "$root/result"
  cp "$root/host.log" "$root/result/"
  [[ $state == done* ]] || exit 1 # undo stops it before fetching and reporting on the final evidence
  if ! fetch; then
    say "the mini's evidence was not copied whole. The undo tries again and reports what it recovers."
    exit 1
  fi
  record results=copied
  [[ -d $root/result/evidence ]] || { say "the mini made no attempt"; on_mini "$far_root" <<<"tail -5 \"\$1/job.log\"" || true; exit 1; }
  local report_status=0
  write_report ${simulated:+--simulated "$simulated"} | tee "$root/result/report.md" || report_status=$?
  if ((report_status > 1)); then say "could not make the requested report; check the evidence and any simulated input"; fi
  ((report_status == 0)) || exit "$report_status"
  [[ $state == 'done 0' ]] || exit 1
}

command=${1:-plan}
(($# == 0)) || shift
case $command in
  plan) plan ;;
  run) run "$@" ;;
  undo)
    ids=${1:-$(cd "$home" 2>/dev/null && ls -d rw* 2>/dev/null || true)}
    [[ -n $ids ]] || { echo "no run to undo on this Mac"; exit 0; }
    status=0
    for id in $ids; do undo "$id" || status=1; done
    exit "$status"
    ;;
  *) sed -n '2,14s/^# \{0,1\}//p' "$0" >&2; exit 2 ;;
esac
