#!/bin/sh
# Linux, per user. A single compound command: a cut-off pipe can never run part of this file.
{
  set -eu
  umask 077
  export LC_ALL=C
  unset MAWS_USER_DATA MAWS_MAWSD_LABEL
  fail() { printf '%s\n' "$*" >&2; exit 1; }
  get() {
    http=$(curl -q -fsL --proto '=https' --retry 2 --connect-timeout 15 -o "$2" -w '%{http_code}' "$1") || {
      case "$?:$http:$1" in
        22:404:*/releases/download/*) fail 'This MAWS build has no Linux package yet. Try again in a minute, or update MAWS on the Mac that gave you this line.' ;;
        6:*|7:*|28:*|56:*) fail "MAWS couldn’t reach GitHub. Check the connection and try again." ;;
        23:*) fail "MAWS couldn’t save the download. Check the space in your home directory and try again." ;;
        *) fail "$missing" ;;
      esac
    }
  }
  manager='No systemd user manager answered; sign in as the user who will run MAWS and try again.'
  bad='The download did not match its manifest; run this line again.'
  missing='MAWS could not download this build from GitHub. Try again in a minute.'
  unsupported='Use a 64-bit Linux system on x86-64 or ARM64, or install the MAWS app on a Mac.'
  [ "$(uname -s)" = Linux ] || fail "$unsupported"
  case $(uname -m) in
    amd64|x86_64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) fail "$unsupported" ;;
  esac
  libc=$(getconf GNU_LIBC_VERSION 2>/dev/null || :)
  case $libc in
    'glibc '*) libc=${libc#glibc } ;;
    *) fail 'Use a Linux system with glibc; MAWS does not run on musl.' ;;
  esac
  [ "$(getconf LONG_BIT)" = 64 ] || fail "$unsupported"
  systemctl --user show-environment >/dev/null 2>&1 || fail "$manager"
  for tool in tar sha256sum setsid flock; do
    command -v "$tool" >/dev/null || fail "Install $tool and run this line again."
  done
  case "$HOME" in /*) ;; *) fail 'Set HOME to your home directory and run this line again.' ;; esac
  tmp=$(mktemp -d "$HOME/.maws-install.XXXXXXXX") || fail 'Make room in your home directory and try again.'
  trap 'rm -rf -- "$tmp"' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  # Unlike a bare master HEAD, the latest successful master push has both archives published and verified.
  # The app supplies the full commit and UTC day itself, so that path needs no API access.
  # A third word, `update`, is for a machine that is enrolled already: it ends once the new build runs.
  api=https://api.github.com/repos/SSFSKIM/MAWS
  update=
  if [ $# = 3 ] && [ "$3" = update ]; then
    update=yes
    set -- "$1" "$2"
  fi
  case $# in
    0)
      get "$api/actions/workflows/mawsd-packs.yml/runs?branch=master&event=push&status=success&per_page=1" "$tmp/run"
      sha=$(tr ',{' '\n' <"$tmp/run" | sed -n 's/^[[:space:]]*"head_sha":[[:space:]]*"\([0-9a-f]*\)".*/\1/p' | head -1)
      [ "${#sha}" = 40 ] || fail "$missing"
      get "$api/git/commits/$sha" "$tmp/commit"
      day=$(tr ',' '\n' <"$tmp/commit" | awk '/"committer"[[:space:]]*:/ {found=1} found && /"date"[[:space:]]*:/ {print; exit}' | sed -n 's/.*"date":[[:space:]]*"\([0-9-]*\)T.*/\1/p')
      ;;
    2) sha=$1; day=$2 ;;
    *) fail 'Run the install line exactly as shown on the other Mac.' ;;
  esac
  printf '%s\n' "$sha" | grep -Eq '^[0-9a-f]{40}$' || fail "$missing"
  printf '%s\n' "$day" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' || fail "$missing"
  base=https://github.com/SSFSKIM/MAWS/releases/download/mawsd-packs-$day
  file=mawsd-$sha-linux-$arch.tar.gz
  get "$base/mawsd-$sha.json" "$tmp/manifest"

  # The publisher writes JSON.stringify(manifest, null, 2). Accept only its one-field-per-line
  # layout, with one copy of each required field; none of the text is evaluated by sh.
  awk -v target="linux-$arch" -v sha="$sha" -v day="$day" -v file="$file" '
    /^  "version": 1,$/ {v++}
    /^  "commit":/ && $2 == "\"" sha "\"," {id++}
    /^  "committedAt":/ && index($2, "\"" day "T") == 1 {date++}
    /^    "linux-.*": [{]$/ {active=($1=="\"" target "\":"); if(active) count++; next}
    /^    [}],?$/ {if(active) closed++; active=0}
    active && /^      "[a-zA-Z0-9]+": / {
      field=$1; value=$2; gsub(/[":]/,"",field); sub(/,$/,"",value)
      if (field in entry || NF != 2) exit 1
      entry[field]=value
    }
    END {
      if (v!=1 || id!=1 || date!=1 || count!=1 || closed!=1 || $0!="}" ||
          entry["file"]!="\"" file "\"" ||
          entry["sha256"] !~ /^"[0-9a-f]+"$/ || length(entry["sha256"])!=66 ||
          entry["bytes"] !~ /^[1-9][0-9]*$/ || entry["unpackedBytes"] !~ /^[1-9][0-9]*$/ ||
          entry["release"] !~ /^"[0-9A-Za-z][0-9A-Za-z.+_-]*"$/ ||
          entry["glibc"] !~ /^"[0-9]+[.][0-9]+"$/) exit 1
      for (key in entry) gsub(/"/,"",entry[key])
      print entry["sha256"], entry["bytes"], entry["unpackedBytes"], entry["release"], entry["glibc"]
    }
  ' "$tmp/manifest" >"$tmp/fields" || fail "$bad"
  read -r sum bytes unpacked release floor <"$tmp/fields" || fail "$bad"
  awk -v have="$libc" -v need="$floor" 'BEGIN {
    split(have,a,"[.]"); split(need,b,"[.]")
    exit !(have ~ /^[0-9]+[.][0-9]+$/ && (a[1]+0>b[1]+0 || (a[1]+0==b[1]+0 && a[2]+0>=b[2]+0)))
  }' || fail "Update Linux to glibc $floor or newer and try again."

  case ${XDG_CONFIG_HOME:-} in /*) config=$XDG_CONFIG_HOME ;; *) config=$HOME/.config ;; esac
  wrapper=$config/MAWS/mawsd/bin/mawsd
  commit=${release%-*}
  commit=${commit##*-}
  running() {
    "$wrapper" status --json >"$tmp/status" 2>/dev/null &&
      "$node" -e 'const s=JSON.parse(require("fs").readFileSync(0,"utf8")); process.exit(s.running === true && ["any", s.build?.commit].includes(process.argv[1]) ? 0 : 1)' "$commit" <"$tmp/status"
  }
  activate() {
    df -Pk "$tmp" | awk -v size="$bytes" -v unpacked="$unpacked" 'END {exit !($4*1024 >= size + 2*unpacked)}' ||
      fail 'Free space in your home directory for the download and two unpacked copies, then try again.'
    printf 'Downloading MAWS for Linux (%s)…\n' "$arch"
    get "$base/$file" "$tmp/pack"
    [ "$(wc -c <"$tmp/pack" | tr -d ' ')" = "$bytes" ] || fail "$bad"
    actual=$(sha256sum <"$tmp/pack") || fail "$bad"
    [ "${actual%% *}" = "$sum" ] || fail "$bad"
    tar -xzf "$tmp/pack" -C "$tmp" || fail "$bad"
    node=$tmp/$release/runtime/bin/node
    cli=$tmp/$release/out/main/mawsd.js

    # Once activation starts, let it finish (or roll back under the install lock) even on ^C or
    # loss of the controlling terminal. The shell waits before handling a trapped signal.
    if ! setsid -w "$node" "$cli" install --json --unprivileged --if-newer </dev/null >"$tmp/answer" 2>"$tmp/diagnostic"; then
      case $(cat "$tmp/answer") in
        *'"reason":"newer"'*)
          # Joining an org needs no build in common: a newer one that runs goes on to the code as it is. An update has
          # nothing to go on to.
          commit=any
          [ -z "$update" ] && running || fail 'This machine has a newer MAWS; update the other Mac and try again.'
          ;;
        *'"reason":"incomparable"'*|*'"reason":"unknown-release"'*) fail "MAWS can’t compare these builds; use the same build on both machines." ;;
        *'"reason":"no-user-manager"'*) fail "$manager" ;;
        *'"reason":"linger"'*) fail "Ask an admin to run loginctl enable-linger $(id -un) so MAWS can keep running after logout." ;;
        *'"reason":"other-profile"'*) fail 'Another MAWS profile may be in use; check your systemd user service before trying again.' ;;
        *'"reason":"under-way"'*) fail 'MAWS may still be restarting here. Wait a few minutes, then run this line again.' ;;
        *'"reason":"not-running"'*) fail 'MAWS couldn’t start, so it doesn’t run here now; check systemctl --user status mawsd.service and try again.' ;;
        *'"reason":"busy"'*) fail 'Another installation is in progress; wait for it to finish and try again.' ;;
        *) fail "MAWS couldn’t finish installing; check your home directory and try again." ;;
      esac
    fi
  }

  # A second run needs no second download. Whoever comes to an install of this build that ended since restarts nothing
  # either: install --if-newer looks again under its lock, and leaves alone a service that runs this very release.
  current=$HOME/.local/share/maws/mawsd/current
  node=$current/runtime/bin/node
  if [ ! -L "$current" ] || [ ! -x "$node" ] ||
      ! "$node" -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.exit(p.mawsd?.sha === process.argv[2] ? 0 : 1)' "$current/package.json" "$sha" 2>/dev/null ||
      ! systemctl --user is-active --quiet mawsd.service || ! systemctl --user is-enabled --quiet mawsd.service ||
      [ "$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null || :)" != yes ] || ! running; then
    activate
    tries=30
    until running; do
      tries=$((tries - 1))
      [ "$tries" -gt 0 ] || fail 'MAWS doesn’t answer with this build. Check systemctl --user status mawsd.service; if it runs, restart it with systemctl --user restart mawsd.service, then run this line again.'
      sleep 1
    done
  fi
  rm -rf -- "$tmp"
  trap - EXIT HUP INT TERM
  if [ -n "$update" ]; then
    printf 'This machine runs the new MAWS now.\n'
    exit 0
  fi
  if ( : </dev/tty ) 2>/dev/null; then
    exec "$wrapper" enroll </dev/tty
  fi
  # The installer links ~/.local/bin/mawsd only when that directory exists and the name is free.
  case "$wrapper" in
    *[!A-Za-z0-9_./-]*) wrapper=$(printf "'%s'" "$(printf '%s' "$wrapper" | sed "s/'/'\\\\''/g")") ;;
  esac
  printf 'MAWS is installed. In a terminal on this machine, run %s enroll\n' "$wrapper"
}
