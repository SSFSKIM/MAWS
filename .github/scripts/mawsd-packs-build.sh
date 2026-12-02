#!/usr/bin/env bash
# One Linux pack of this checkout for .github/workflows/mawsd-packs.yml (board ticket 934,
# docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A23 and A26), for the runner's own architecture, after
# `pnpm install`, `pnpm build:main-preload` and the sheet page's build on the runner:
#
#   .github/scripts/mawsd-packs-build.sh <out dir>
#
# 1. In the manylinux_2_28 image (AlmaLinux 8, glibc 2.28: the pinned Node's own floor, so no older image could raise
#    the pack's reach), node-pty is built again with node-gyp from its pinned source against the pinned Node, and
#    `pnpm mawsd:pack --no-build` assembles the pack there, its own smoke checks included (the runtime, node:sqlite,
#    type stripping, node-pty's load, the session host's --version). `describe` then archives it into <out dir> with
#    its fragment, and reads the floor from every loadable binary in it.
# 2. Outside that image, the archive is unpacked and proven in debian:11 (glibc 2.31): the pack's runtime loads the
#    pack's node-pty and runs a command on a pty with it, and the session host answers. A pack that fails is no pack.
#
# The images are pinned by digest: the compiler that builds what runs on someone's server is not a moving tag.
# Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
set -euo pipefail

case $(uname -m) in
x86_64) arch=x64 image=quay.io/pypa/manylinux_2_28_x86_64:2026.11.27-1@sha256:138aa47510791068def4919c447e639cbcf5b40ccd70950015782bfda3f0503f ;;
aarch64) arch=arm64 image=quay.io/pypa/manylinux_2_28_aarch64:2026.11.27-1@sha256:e54f92a88be36c7a085264875afa7d21251f20dd9dccc9e2fbddaa554f45ba82 ;;
*) echo "mawsd-packs-build: no pack for $(uname -m)" >&2; exit 2 ;;
esac
debian=debian:11

if [[ ${1:-} == --inside ]]; then
  out=$2
  py=/opt/python/cp312-cp312/bin/python3
  command -v git >/dev/null || dnf -y -q install git
  git config --global --add safe.directory "$PWD" # the checkout is the runner's user's, and this is root
  version=$("$py" -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' packaging/mawsd/node.json)
  sum=$("$py" -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["sha256"][sys.argv[2]])' packaging/mawsd/node.json "linux-$arch")
  file=node-v$version-linux-$arch.tar.gz
  # the pinned Node, checked before it runs: node-gyp's headers and the pack script's interpreter, and, put in the pack
  # script's download cache, the runtime the pack carries
  mkdir -p dist/mawsd/.downloads
  curl -fsSL --retry 3 "https://nodejs.org/dist/v$version/$file" -o "dist/mawsd/.downloads/$file"
  echo "$sum  dist/mawsd/.downloads/$file" | sha256sum -c --quiet
  tar -xzf "dist/mawsd/.downloads/$file" -C /opt
  node_dir=/opt/node-v$version-linux-$arch
  export PATH=$node_dir/bin:$PATH
  echo "mawsd-packs-build: $(ldd --version | head -1); $(gcc --version | head -1); Node $(node --version)" >&2
  (cd node_modules/node-pty && PYTHON=$py node ../node-gyp/bin/node-gyp.js rebuild --nodedir="$node_dir")
  pack=$(node scripts/mawsd-pack.mjs --no-build --out dist/mawsd | tail -n 1)
  node .github/scripts/mawsd-packs-publish.mjs describe "$pack" "$out"
  chown -R "$HOST_UID:$HOST_GID" dist "$out" node_modules/node-pty
  exit 0
fi

(($# == 1)) || { echo "usage: mawsd-packs-build.sh <out dir>" >&2; exit 2; }
out=$1
mkdir -p "$out"
out=$(cd "$out" && pwd)
case $out in "$PWD"/*) ;; *) echo "mawsd-packs-build: <out dir> must be inside the checkout, which the image sees" >&2; exit 2 ;; esac
docker run --rm -v "$PWD:$PWD" -w "$PWD" -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" "$image" \
  bash .github/scripts/mawsd-packs-build.sh --inside "$out"

archive=$(ls "$out"/mawsd-*-linux-"$arch".tar.gz)
unpacked=$(mktemp -d)
tar -xzf "$archive" -C "$unpacked"
release=$(ls "$unpacked")
cat >"$unpacked/pty-check.cjs" <<'EOF'
// the pack's runtime, the pack's node-pty: a command on a pty, its output and its exit
const pty = require('/pack/node_modules/node-pty');
const child = pty.spawn('/bin/sh', ['-c', 'echo pty-ok'], { cols: 80, rows: 24 });
let out = '';
child.onData((data) => { out += data; });
child.onExit(({ exitCode }) => {
  if (exitCode !== 0 || !out.includes('pty-ok')) { console.error(`node-pty: exit ${exitCode}, output ${JSON.stringify(out)}`); process.exit(1); }
  console.log(`node-pty loads and runs a pty under Node ${process.versions.node}`);
});
EOF
docker run --rm -v "$unpacked/$release:/pack:ro" -v "$unpacked/pty-check.cjs:/pty-check.cjs:ro" "$debian" sh -ec \
  'echo "debian $(cat /etc/debian_version): $(ldd --version | head -1)"; /pack/runtime/bin/node /pty-check.cjs; /pack/bin/maws-session-host --version'
rm -rf "$unpacked"
cat "$archive.json"
