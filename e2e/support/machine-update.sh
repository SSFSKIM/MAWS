#!/usr/bin/env bash
# e2e/machine-update.spec.ts on a Linux system of its own (RW11 H5): two builds of MAWS one commit apart, and namespaces in
# which the other machine is a real one, a user manager with its units, an sshd, its own home and a tailnet address, while
# what runs there reaches nothing beyond this computer. GitHub's two names lead to a server of the spec's own, and studio.local to its way to the machine.
#
#   e2e/support/machine-update.sh [playwright's arguments]
#   MAWS_MACHINE_JOURNEY=1 runs H4 through the same rig; the first build then predates RW11 (scripts/rw-machines.sh).
#
# Needs passwordless sudo (for the namespaces alone), a systemd user manager with lingering, sshd, curl and openssl, and an
# Xvfb where there is no display. Whatever it starts ends with it: it lives in a process namespace.
#
# The older build is HEAD's first parent, called 1.21.3, the newer one, which the app is, HEAD, called 1.24.0; what isn't
# committed is in neither. They are built once into MAWS_MACHINE_UPDATE_STAGE (dist/machine-update), and again only for
# another HEAD, unless that names a directory with builds in it that somebody brought along (`ready`).
# MAWS_MACHINE_UPDATE_PICTURES: a folder that gets the pictures as files. MAWS_MACHINE_UPDATE_BUILD_ONLY=1 stops there.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
cd "$root"
[ "$(uname -s)" = Linux ] || { echo 'machine-update: Linux only' >&2; exit 2; }
stage=${MAWS_MACHINE_UPDATE_STAGE:-$root/dist/machine-update}

# the installed packages, each folder of links the clone's own, so that what is linked to this repository is the clone's
links() { # <clone>
  local dir
  find . -name node_modules -prune -not -path './dist/*' | while IFS= read -r dir; do
    [ -d "$1/$(dirname "$dir")" ] || continue
    rm -rf "${1:?}/$dir"
    mkdir -p "$1/$dir"
    find "$dir" -mindepth 1 -maxdepth 1 -not -name .pnpm -exec cp -a {} "$1/$dir/" \;
  done
  ln -s "$root/node_modules/.pnpm" "$1/node_modules/.pnpm"
}
build() { # <older|newer> <commit> <version>
  local at=$stage/$1 host
  git clone -q --shared --no-checkout "$root" "$at"
  git -C "$at" checkout -q --detach "$2"
  git -C "$at" update-ref refs/remotes/origin/master "$head" # a build's place is counted on master's line alone
  links "$at"
  sed -i "0,/\"version\": \"[^\"]*\"/s//\"version\": \"$3\"/" "$at/package.json"
  ( cd "$at"
    NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=8192} MAWS_HARNESS=0 MAWS_BUILD_RENDERER=$([ "$1" = newer ] && echo 1 || echo 0) node_modules/.bin/electron-vite build >"$stage/$1.log" 2>&1 || { tail -40 "$stage/$1.log" >&2; exit 1; }
    # each its own build of the terminal service too, which is named by what is in it: the smaller of the two hosts
    host=$(find out/main -maxdepth 1 -name 'index-*.js' -printf '%s %p\n' | sort -n | head -1 | cut -d' ' -f2-)
    printf '\n// %s\n' "$1" >>"$host"
    node scripts/mawsd-pack.mjs --no-build --no-page --out "$stage/packs/$1" >"$stage/$1.pack" )
}
head=$(git rev-parse HEAD)
older="$head^"
if [ "${MAWS_MACHINE_JOURNEY:-}" = 1 ]; then
  older=719452d339a74170194c09192e9a095efa5d5ab1 # RW11's baseline, before a machine could state its parts
fi
if [ ! -f "$stage/ready" ] || { [ -z "${MAWS_MACHINE_UPDATE_STAGE:-}" ] && [ "$(cat "$stage/ready")" != "$head $older" ]; }; then
  rm -rf "$stage"
  mkdir -p "$stage"
  build older "$older" 1.21.3
  build newer "$head" 1.24.0
  pack=$(cat "$stage/newer.pack")
  tar -czf "$stage/newer.tar.gz" -C "$(dirname "$pack")" "$(basename "$pack")"
  echo "$head $older" >"$stage/ready"
fi
[ -e "$stage/newer/node_modules/.pnpm/node_modules" ] || links "$stage/newer"
[ "${MAWS_MACHINE_UPDATE_BUILD_ONLY:-}" != 1 ] || exit 0

run=$(mktemp -d /tmp/mu.XXXXXX) # short: the sockets of a machine there fit a Unix socket's bound
trap 'rm -rf "$run"' EXIT
chmod 755 "$run"
mkdir "$run/ssh" "$run/m" "$run/n" "$run/etc"
me=$(id -un)
for key in host user; do ssh-keygen -q -t ed25519 -N '' -C "$key" -f "$run/ssh/$key"; done
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=machine-update' -keyout "$run/ssh/ca.key" -out "$run/ssh/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj '/CN=github.com' -keyout "$run/ssh/github.key" -out "$run/ssh/github.csr" 2>/dev/null
openssl x509 -req -in "$run/ssh/github.csr" -CA "$run/ssh/ca.pem" -CAkey "$run/ssh/ca.key" -CAcreateserial -days 2 -out "$run/ssh/github.pem" \
  -extfile <(printf 'subjectAltName=DNS:github.com,DNS:raw.githubusercontent.com,DNS:api.github.com') 2>/dev/null
cat /etc/ssl/certs/ca-certificates.crt "$run/ssh/ca.pem" >"$run/etc/certs"
{ cat /etc/hosts; echo '127.0.0.1 github.com raw.githubusercontent.com api.github.com studio.local'; } >"$run/etc/hosts"
: >"$run/ssh/config"
password=$(openssl rand -hex 8)
echo "$password" >"$run/ssh/password"
hash=$(openssl passwd -6 "$password")
cgroup=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/mu-$$ # this job's own, so its bounds hold for what the machines run
mkdir "$cgroup"
cat >"$run/ssh/password.conf" <<CONF
Port 2223
ListenAddress 127.0.0.1
HostKey $run/ssh/host
PidFile none
UsePAM no
PasswordAuthentication yes
KbdInteractiveAuthentication no
PubkeyAuthentication no
AllowUsers $me
PermitUserRC no
PrintLastLog no
SetEnv HOME=$run/m/h XDG_RUNTIME_DIR=$run/m/r
CONF

cat >"$run/etc/enter" <<'ENTER'
set -euo pipefail
own="uid=$MU_UID,gid=$MU_GID"
mount -t tmpfs -o "size=3g,mode=755,$own" tmpfs "$MU_RUN/m"
mount -t tmpfs -o "size=2g,mode=755,$own" tmpfs "$MU_RUN/n"
mount --bind "$MU_RUN/etc/hosts" /etc/hosts
mount --bind "$MU_RUN/etc/certs" /etc/ssl/certs/ca-certificates.crt
mount --bind "$MU_RUN/ssh/config" /etc/ssh/ssh_config
[ ! -d "$HOME/.ssh" ] || mount -t tmpfs -o "size=1m,mode=700,$own" tmpfs "$HOME/.ssh" # nobody's keys, and nobody's hosts
awk -F: -v OFS=: -v me="$MU_USER" -v hash="$MU_HASH" '$1 == me {$2 = hash} {print}' /etc/shadow >"$MU_RUN/etc/shadow"
chown root:shadow "$MU_RUN/etc/shadow"; chmod 640 "$MU_RUN/etc/shadow"
mount --bind "$MU_RUN/etc/shadow" /etc/shadow
ip link set lo up
ip link add ts0 type dummy
ip address add 100.101.102.105/32 dev ts0
ip link set ts0 up
sysctl -qw net.ipv4.ip_unprivileged_port_start=22
/usr/sbin/sshd -D -e -f "$MU_RUN/ssh/password.conf" 2>"$MU_RUN/ssh/password.log" &
unset MU_HASH
exec setpriv --reuid "$MU_UID" --regid "$MU_GID" --init-groups bash "$MU_RUN/etc/play" "$@"
ENTER
cat >"$run/etc/play" <<'PLAY'
command -v openbox >/dev/null && [ -n "${DISPLAY:-}" ] && { openbox & sleep 1; }
# not exec'd: this shell is the system's first process, and takes in those whose parent went, as node wouldn't. An ended
# supervisor nobody took in would count as one that holds its lock.
code=0
if [ "${MAWS_MACHINE_JOURNEY:-}" = 1 ]; then
  set -- e2e/machine-{journey,lifetime,faults,bridge,org}.spec.ts "$@"
else
  set -- e2e/machine-update.spec.ts "$@"
fi
node_modules/.bin/playwright test "$@" || code=$?
exit "$code"
PLAY
export MAWS_MACHINE_UPDATE_E2E=1 MAWS_MACHINE_UPDATE_STAGE=$stage MAWS_MACHINE_UPDATE_RUN=$run MAWS_MACHINE_UPDATE_CGROUP=$cgroup
[ -z "${MAWS_MACHINE_UPDATE_PICTURES:-}" ] || export MAWS_MACHINE_RESTART_PICTURES=$MAWS_MACHINE_UPDATE_PICTURES
inside=(sudo --preserve-env unshare --mount --net --pid --fork --mount-proc --kill-child
  env "PATH=$PATH" "HOME=$HOME" "USER=$me" "TMPDIR=${TMPDIR:-/tmp}" "MU_RUN=$run" "MU_UID=$(id -u)" "MU_GID=$(id -g)" "MU_USER=$me" "MU_HASH=$hash" bash "$run/etc/enter" "$@")
code=0
if [ -n "${DISPLAY:-}" ]; then "${inside[@]}" || code=$?; else xvfb-run -a --server-args='-screen 0 1920x1200x24' "${inside[@]}" || code=$?; fi
find "$cgroup" -depth -type d -exec rmdir {} \; 2>/dev/null || true
sudo rm -f "$run/etc/shadow"
exit "$code"
