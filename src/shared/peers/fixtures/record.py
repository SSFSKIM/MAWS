#!/usr/bin/env python3
"""Records the rows Peers' tests read (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, M0's last paragraph,
M1's Constraints): `sminos list --org --json` from a real sminos with S1, on a scratch machine, then scrubbed.

    python3 -I src/shared/peers/fixtures/record.py <doperpowers checkout>/sminos src/shared/peers/fixtures

The scratch machine is made as sminos's own tests make one (its tests/test_words.py `Machine`): a HOME, SMINOS_HOME and
MAWS_USER_DATA under one temporary directory, the machine `testhost` of `org-1` cut over to its endpoint, projects made
by `sminos project init`, sessions that are the engine's registry records of live `sleep` processes. Nothing of the
person running it is read, and nothing outside the temporary directory is written but the output.

A seat sminos spawns runs a real engine, so the seats here are live sessions whose machine-held record says what a spawn
writes (`origin: {kind: "sminos-spawn", spawnerSession}`), each with its `joined` in its project's log, in spawn order:

- `lead`, a person's session, in project `work`;
- `helper` and `sibling`, spawned by `lead` in `work`; `elsewhere`, spawned by `lead` into project `other`;
- `sub`, spawned by `helper`;
- `hidden` and its seat `orphan`: `hidden` made private after it spawned, to an audience that does not hold the seat's
  (`orphan`'s spawner reads null under `--org`; `private.json`).

The scrub: the temporary directory's path in any string becomes `/scratch`; the engine's facts, the summary and the
branch are dropped; the output is refused if it holds this machine's host name or the user's name.
"""

import getpass
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time

SMINOS = os.path.abspath(sys.argv[1])
OUT = os.path.abspath(sys.argv[2])
SCRIPTS = os.path.join(SMINOS, "skills", "sminos", "scripts")
TESTS = os.path.join(SMINOS, "tests")

ROOT = tempfile.mkdtemp(prefix="peers-rec.", dir="/tmp")  # short: a Unix socket's path is bounded
for var in ("SMINOS_RL10", "MAWS_USER_DATA", "CLAUDE_CODE_SESSION_ID", "DAEMON_HOME", "AGORA_HOME", "DAEMON_HOST",
            "MAWS_LANE", "SMNS_MEMBER", "SMNS_INTERNAL", "XDG_CONFIG_HOME", "CLAUDE_CONFIG_DIR"):
    os.environ.pop(var, None)
os.environ.update(HOME=os.path.join(ROOT, "h"), SMINOS_HOME=os.path.join(ROOT, "s"), MAWS_USER_DATA=os.path.join(ROOT, "m"),
                  SMINOS_DERIVE_EVERY="0", DAEMON_HOST="testhost")
for d in (os.environ["HOME"] + "/.claude/sessions", os.environ["SMINOS_HOME"] + "/daemon"):
    os.makedirs(d, mode=0o700)
sys.path.insert(0, SCRIPTS)
sys.path.insert(0, TESTS)

import endpoint_standin  # noqa: E402
import sminos  # noqa: E402
import sminos_audience as au  # noqa: E402
import sminos_records as records  # noqa: E402
import sminos_rl10 as rl10  # noqa: E402

A = "a" * 32  # the member who owns every session here
B = "b" * 32
ids = {name: "5eed0000-0000-4000-8000-%012d" % n for n, name in enumerate(
    ("lead", "helper", "sibling", "elsewhere", "sub", "hidden", "orphan"), 1)}
procs = []


def cut_over():
    sminos.write_json(rl10.identity_path(), {
        "org": "org-1", "hub": "http://127.0.0.1:9", "name": "testhost", "former": {}, "ref": "machine-ref-1",
        "enrolled": "2026-10-27T00:00:00.000Z", "cutover": "2026-10-27T00:00:01.000Z", "build": "b"}, mode=0o600)
    au.keep_capabilities(["access", "reach"])
    sminos.forget_caches()


def project(name):
    root = os.path.join(ROOT, name)
    subprocess.run(["git", "-c", "init.defaultBranch=main", "init", "-q", root], check=True)
    subprocess.run([sys.executable, "-B", os.path.join(SCRIPTS, "sminos.py"), "project", "init", "--name", name],
                   cwd=root, check=True, capture_output=True)
    smns = os.path.join(root, ".smns")
    d = json.load(open(smns))
    d["hub"] = {"url": "http://127.0.0.1:9", "org": "org-1"}
    json.dump(d, open(smns, "w"))
    sminos.forget_caches()
    p = sminos.resolve_project(root)
    sminos.project_path(p, "log")
    return p


def session(p, alias):
    proc = subprocess.Popen(["sleep", "600"])
    procs.append(proc)
    rec = {"pid": proc.pid, "sessionId": ids[alias], "name": alias, "nameSource": "derived", "cwd": p.root,
           "kind": "interactive", "status": "idle"}
    json.dump(rec, open(os.path.join(os.environ["HOME"], ".claude", "sessions", "%d.json" % proc.pid), "w"))
    sminos.forget_caches()


def audience(sid, owners, members=None, rev=0):
    assert au.keep_audience({"t": "audience", **endpoint_standin.audience_frame(sid, owners, members, rev)})


def joined(p, alias):
    sid = ids[alias]
    sminos.lifecycle(p, sid, "joined", **sminos.joined_fields(alias, "derived", p.root))
    t = sminos.now(ms=True)
    while sminos.now(ms=True) == t:  # one joined to a millisecond: their order is first_joined's
        time.sleep(0.0005)


def start(p, alias, spawner=None):
    """A session as a person opens one, or as a spawn by `spawner` records one, live and joined."""
    origin = {"kind": "terminal"} if spawner is None else {"kind": "sminos-spawn", "spawnerSession": ids[spawner]}
    records.establish(ids[alias], {**records.default_provenance("launch"), "owners": [A], "origin": origin})
    audience(ids[alias], [A], None, 0)
    session(p, alias)
    joined(p, alias)


def listed(p, *flags):
    env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_SESSION_ID"}
    got = subprocess.run([sys.executable, "-B", os.path.join(SCRIPTS, "sminos.py"), "list", "--org", "--json", *flags],
                         cwd=p.root, env=env, capture_output=True, text=True, timeout=120)
    if got.returncode != 0:
        raise SystemExit("sminos list failed: " + got.stderr)
    return json.loads(got.stdout)


def scrub(value):
    if isinstance(value, str):
        return value.replace(ROOT, "/scratch").replace(os.path.realpath(ROOT), "/scratch")
    if isinstance(value, list):
        return [scrub(v) for v in value]
    if isinstance(value, dict):
        return {k: scrub(v) for k, v in value.items() if k not in ("engine", "summary", "branch")}
    return value


def written(name, rows, note):
    text = json.dumps({"_note": note, "sminos": version, "rows": scrub(rows)}, indent=1, sort_keys=True) + "\n"
    for secret in {platform.node(), platform.node().split(".")[0], getpass.getuser(), os.path.expanduser("~")} - {""}:
        if secret.lower() in text.lower():
            raise SystemExit("refused: %s holds a name of this machine or its user" % name)
    with open(os.path.join(OUT, name), "w") as f:
        f.write(text)


try:
    version = json.load(open(os.path.join(SMINOS, ".claude-plugin", "plugin.json")))["version"]
    cut_over()
    work, other = project("work"), project("other")
    start(work, "lead")
    start(work, "helper", "lead")
    start(work, "sibling", "lead")
    start(other, "elsewhere", "lead")
    start(work, "sub", "helper")
    written("live.json", listed(work), "recorded by record.py: sminos list --org --json, S1's sminos, a scratch machine")
    start(work, "hidden")
    start(work, "orphan", "hidden")
    records.set_policy(ids["hidden"], lambda _a, s: ("private", s))  # made private after it spawned
    audience(ids["hidden"], [A], [A, B], 1)  # and its audience does not hold the seat's (the whole org)
    written("private.json", [r for r in listed(work) if r.get("alias") in ("hidden", "orphan")],
            "recorded by record.py: a spawner made private after it spawned, the seat outside its audience")
finally:
    for proc in procs:
        proc.kill()
    shutil.rmtree(ROOT, ignore_errors=True)
