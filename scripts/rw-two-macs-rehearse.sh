#!/usr/bin/env bash
# Rehearses scripts/rw-two-macs.sh on one hosted Mac that plays both, to find the harness's faults before the owner's
# hour: `run` with each of the twenty cells once, and each once on the
# one-Mac rig, so that what fails there too is not laid to this check; then a run killed outright
# in the middle of an attempt, and `undo` alone. It says nothing about time: one machine, and no load rule.
#
# What stands in for the second Mac:
#   - this user's own sshd on a loopback port, with another HOME, so the two halves share no directory;
#   - 100.64.0.9 on the loopback interface for the tailnet address: the host really binds it and the app dials it;
#   - a mini-run that starts the job at once, and a desktop check that says yes.
# What it cannot show: the hub is on the one loopback, so the host reaches it past SSH. SSH's way to it is opened on
# another port and asked for the hub on its own while the attempts run.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && $(uname) == Darwin ]] || { echo 'for a hosted Mac alone' >&2; exit 2; }
umask 077
out=$PWD/test-results/rw-two-macs
mkdir -p "$out"
far=$(mktemp -d /tmp/far.XXXXXX)
far=$(cd "$far" && pwd -P)
far_node=$far/actions-runner-maws/_work/_tool/node/22.23.3/arm64/bin
mkdir -p "$far_node" "$far/.local/bin" "$far/actions-runner-maws/ci-kit/hooks" "$far/ssh"
ln -s "$(command -v node)" "$far_node/node"
printf '#!/bin/sh\nexit 0\n' >"$far/actions-runner-maws/ci-kit/hooks/desktop-check.sh"
# As the queue runs a command: in a session of its own, whose processes a TERM ends (mini-run, on the mini)
cat >"$far/.local/bin/mini-run" <<'PY'
#!/usr/bin/python3
import os, signal, subprocess, sys, time
if sys.argv[1:2] == ["show"]: sys.exit(print("running  nothing"))
signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
p = subprocess.Popen(sys.argv[sys.argv.index("--") + 1:], start_new_session=True)
try: sys.exit(p.wait())
finally:
    for sig, wait in ((signal.SIGTERM, 60), (signal.SIGKILL, 5)):
        try: os.killpg(p.pid, sig)
        except (ProcessLookupError, PermissionError): break
        end = time.monotonic() + wait
        while p.poll() is None and time.monotonic() < end: time.sleep(0.1)
PY
chmod +x "$far/.local/bin/mini-run" "$far/actions-runner-maws/ci-kit/hooks/desktop-check.sh"

framework=/Library/Frameworks/Python.framework/Versions/3.12/bin
if [[ ! -x $framework/python3 ]]; then
  for bin in "${RUNNER_TOOL_CACHE:-/none}"/Python/3.12.*/arm64/bin; do
    [[ ! -x $bin/python3 ]] || { sudo mkdir -p "$framework" && sudo ln -s "$bin/python3" "$framework/python3"; break; }
  done
fi
ln -s "$framework/python3" "$far_node/python3" # for the one-Mac rig, which every cell is also taken on, as the control

ssh-keygen -q -t ed25519 -N '' -f "$far/ssh/host"
ssh-keygen -q -t ed25519 -N '' -f "$far/ssh/user"
cp "$far/ssh/user.pub" "$far/ssh/keys"
cat >"$far/ssh/sshd_config" <<CONF
Port 2222
ListenAddress 127.0.0.1
HostKey $far/ssh/host
AuthorizedKeysFile $far/ssh/keys
PidFile none
UsePAM no
PasswordAuthentication no
KbdInteractiveAuthentication no
StrictModes no
SetEnv HOME=$far
Subsystem sftp internal-sftp
CONF
/usr/sbin/sshd -D -e -f "$far/ssh/sshd_config" >"$out/sshd.log" 2>&1 &
sshd=$!
mkdir -p ~/.ssh
cat >>~/.ssh/config <<CONF
Host rw-rehearsal
  HostName 127.0.0.1
  Port 2222
  IdentityFile $far/ssh/user
  IdentitiesOnly yes
  UserKnownHostsFile $far/ssh/known
  StrictHostKeyChecking accept-new
CONF
address=100.64.0.9
sudo ifconfig lo0 alias "$address" netmask 255.255.255.255
export RW_REHEARSAL=$far RW_REHEARSAL_ADDRESS=$address RW_MINI=rw-rehearsal RW_NODE
RW_NODE=$(command -v node)
sleep 1
echo "far home: $(ssh -o BatchMode=yes rw-rehearsal "printenv HOME; launchctl managername")"

home=$HOME/.local/share/rw-two-macs
faults=0
expect() { # expect <what> <command...>
  local what=$1
  shift
  if "$@"; then echo "rehearsal: ok: $what"; else echo "rehearsal: FAULT: $what"; faults=$((faults + 1)); fi
}
keep() { # the logs of a run that is still there, before anything removes them
  local root to=$out/$1
  mkdir -p "$to"
  for root in "$home"/rw[0-9a-f]* "$far"/.local/share/rw-two-macs/rw[0-9a-f]*; do
    [[ ! -d $root ]] || for file in host.log tunnel.log job.log state evidence tree/test-results; do [[ ! -e $root/$file ]] || cp -R "$root/$file" "$to/"; done
  done
  for file in /tmp/mrb-*/p/mawsd/mawsd.log; do [[ ! -e $file ]] || cp "$file" "$to/$(cut -d/ -f3 <<<"$file").log"; done
}
leftovers() {
  ls -d /tmp/mrb-* /tmp/mws-* /tmp/rw2-* "$home"/rw[0-9a-f]* "$far"/.local/share/* 2>/dev/null || true
  lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | grep -E ':479[56][0-9] ' || true
}
nothing_left() { local rest; rest=$(leftovers); [[ -z $rest ]] || { echo "$rest"; return 1; }; }
in_results() { (cd "$home/results" && "$@"); }
hub_through_ssh() {
  for _ in $(seq 240); do
    [[ $(curl -s -m 3 -o /dev/null -w '%{http_code}' -H 'x-desk-standin-user: owner@example.com' http://127.0.0.1:47962/api/me) != 200 ]] || { echo yes >"$out/hub-through-ssh"; return; }
    sleep 3
  done
}

echo "== a whole run"
hub_through_ssh &
probe=$!
(while sleep 15; do keep whole || true; done) 2>/dev/null &
keeper=$!
status=0
scripts/rw-two-macs.sh run --approved-by-owner ${RW_REHEARSAL_CELLS:+--only "$RW_REHEARSAL_CELLS"} 2>&1 | tee "$out/whole.log" || status=$?
kill "$keeper" "$probe" 2>/dev/null || true
expect "it ended well" test "$status" = 0
# Times are not judged: a loaded hosted Mac misses targets, and that is no fault of the harness
# A direct drop that came back over the relay is a return all the same (two-macs.ts, `otherWay`)
expect "each attempt made and done as asked" in_results node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
  --experimental-strip-types --input-type=module -e 'import { readdirSync as ls, readFileSync as read } from "node:fs";
  const { otherWay } = await import(process.argv[1]);
  const at = ls(".").map((id) => id + "/evidence/"), made = at.flatMap((d) => ls(d).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(read(d + f))));
  const bad = made.filter((a) => (a.attempt?.outcome !== "ok" || a.attempt.violations.some((v) => v !== "text-loss")) && otherWay(a) === null);
  for (const { key, attempt, error } of bad) console.log(key, attempt?.outcome, attempt?.violations, error);
  console.log(made.length + " attempts");
  process.exit((process.env.RW_REHEARSAL_CELLS ? made.length > 0 : made.length === 20) && bad.length === 0 ? 0 : 1);' "$PWD/test/support/rw/two-macs.ts"
expect "the hub answered through SSH" test -e "$out/hub-through-ssh"
expect "nothing is left of it" nothing_left
cp -R "$home/results" "$out/" 2>/dev/null || true

echo "== a run killed in the middle of an attempt, then undo alone"
scripts/rw-two-macs.sh run --approved-by-owner ${RW_REHEARSAL_CELLS:+--only "$RW_REHEARSAL_CELLS"} >"$out/killed.log" 2>&1 &
run=$!
for _ in $(seq 120); do
  [[ -z $(sed -n '/^\/tmp\/rw2-/p' "$home"/rw[0-9a-f]*/running 2>/dev/null) ]] || break # the host has a producer: an attempt is on
  sleep 5
done
expect "an attempt was running" test -n "$(sed -n '/^\/tmp\/rw2-/p' "$home"/rw[0-9a-f]*/running 2>/dev/null)"
kill -KILL "$run"
sleep 2
keep killed || true
leftovers | sed 's/^/  there before the undo: /'
status=0
scripts/rw-two-macs.sh undo 2>&1 | tee "$out/undo.log" || status=$?
expect "undo ended well" test "$status" = 0
expect "nothing is left of it" nothing_left

sudo ifconfig lo0 -alias "$address"
kill "$sshd" 2>/dev/null || true
find "$out" -name '*.sock' -delete
((faults == 0))
