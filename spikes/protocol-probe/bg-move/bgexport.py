"""The export of a scenarios.py run into a committed fixture set, and the private facts a run keeps for it.

A run's releases (the engine's, each sminos plugin's) are read when the run starts and kept in the run's folder only
(private.json, never exported); the export rewrites each to x.y.z wherever it was written. Machine paths are rewritten
to /scratch/: the run's own folders, the engine's per-account temporary folder (/tmp/claude-<uid>/), and the bridges'
socket folder. The host's OS release, which the engine writes into every transcript ("osVersion":"Darwin <release>" and
" - OS Version: Darwin <release>"), has each digit rewritten to x (Darwin xx.x.x), the same rule as harness.mjs's redact()
and the committed fixtures, so a rewritten file keeps its length. Every file's name and contents are then checked, and
the export refuses a file that still names a machine path, the account, the machine, a release, or the host's OS
release.
"""
import json, os, re, shutil, socket, subprocess

RELEASE = "x.y.z"     # what a release is rewritten to
PRIVATE = "private.json"

# Machine paths a set may not keep once the run's own are rewritten: any absolute path under one of these roots.
MACHINE_PATH = re.compile(r"(?<![A-Za-z0-9_.-])/(?:Users|home|private|tmp|var|Volumes|opt/homebrew)/")
# The host's OS release as the engine reports it, in the JSON field and in prose; each digit becomes x.
OS_RELEASE = re.compile(r"\bDarwin [0-9]+(?:\.[0-9]+)+")
# Rewritten wherever they occur: the engine's per-account temporary folder and the bridges' socket folder.
GENERIC = [(re.compile(r"(?:/private)?/tmp/claude-[0-9]+/"), "/scratch/engine-tmp/"),
           (re.compile(r"(?:/private)?/tmp/cc-socks/"), "/scratch/sockets/")]


def slug(path):
    """The engine's project folder name for a working folder."""
    return re.sub(r"[^A-Za-z0-9]", "-", path)


def release_of(cmd):
    """The release a command names itself, as `--version` prints it."""
    try:
        out = subprocess.run([cmd, "--version"], capture_output=True, text=True, timeout=60).stdout
    except OSError:
        return None
    m = re.match(r"\s*([0-9]+\.[0-9]+\.[0-9]+)\b", out)
    return m.group(1) if m else None


def plugin_release(plugin):
    """A plugin checkout's release, from its manifest."""
    if not plugin:
        return None
    try:
        return json.load(open(os.path.join(plugin, ".claude-plugin", "plugin.json"))).get("version")
    except (OSError, ValueError):
        return None


def capture_private(run_dir, engine, sminos, sminos_old=None):
    """At a run's start: the releases it runs under, kept in the run's folder for the export and the run's report."""
    facts = {"engine": release_of(engine), "sminos": plugin_release(sminos), "sminosOld": plugin_release(sminos_old)}
    with open(os.path.join(run_dir, PRIVATE), "w") as f:
        json.dump(facts, f, indent=1)
    return facts


def rewrites(paths):
    """Each machine path the run used, and its neutral name; the working folder's project slug likewise."""
    pairs = []
    work = paths["work"]
    neutral = {"root": "/scratch/run", "work": "/scratch/work", "sminosHome": "/scratch/sminos-home",
               "engine": "/scratch/engine/" + os.path.basename(paths["engine"]), "sminos": "/scratch/sminos-plugin",
               "scratch": "/scratch/rig", "home": "/scratch/home", "sminosOld": "/scratch/sminos-plugin-old"}
    for key, value in paths.items():
        if not value:
            continue
        for v in {value, os.path.realpath(value)}:
            pairs.append((v, neutral[key]))
    for w in {work, os.path.realpath(work)}:
        pairs.append((slug(w), slug("/scratch/work")))
    for v in {paths["root"], os.path.realpath(paths["root"])}:
        pairs.append((slug(v), slug("/scratch/run")))
    return sorted(set(pairs), key=lambda p: -len(p[0]))


def machine_names():
    host = socket.gethostname()
    names = [host, host.split(".")[0] + ".local"]
    for key in ("ComputerName", "LocalHostName"):
        r = subprocess.run(["scutil", "--get", key], capture_output=True, text=True)
        if r.returncode == 0 and len(r.stdout.strip()) > 2:
            names.append(r.stdout.strip())
    return names


def leaks(text, paths, releases):
    """What a file's name or contents still names that a set may not: a machine path, the account, the machine, a
    release."""
    user = os.path.basename(paths["home"])
    bad = [paths["home"], "/var/folders/"] + machine_names() + list(releases)
    found = [b for b in bad if b and b in text]
    found += sorted(set(m.group(0) for m in MACHINE_PATH.finditer(text)))
    found += sorted(set(m.group(0) for m in OS_RELEASE.finditer(text)))
    found += [m for m in re.findall(r'"(?:user|USER|userName|username|LOGNAME)"\s*:\s*"([^"]*)"', text) if m == user]
    return found


def export(run_dir, out, report_only=False):
    """The set at `out` from the run at run_dir: written whole into a staging folder beside it, every file's name and
    contents checked, and only then put in place of the old set."""
    report_path = os.path.join(run_dir, "report.json")
    private_path = os.path.join(run_dir, PRIVATE)
    if not os.path.isfile(report_path):
        raise SystemExit("refused: %s holds no report.json" % run_dir)
    if not os.path.isfile(private_path):
        raise SystemExit("refused: %s holds no %s (the releases read at the run's start)" % (run_dir, PRIVATE))
    report = json.load(open(report_path))
    private = json.load(open(private_path))
    if not private.get("engine") or not private.get("sminos"):
        raise SystemExit("refused: the run's releases were not read at its start, so they could not be rewritten")
    releases = sorted({v for v in private.values() if v}, key=len, reverse=True)
    pairs = rewrites(report["paths"]) + [(v, RELEASE) for v in releases]
    stage = os.path.join(os.path.dirname(out), ".staging-" + os.path.basename(out))
    shutil.rmtree(stage, ignore_errors=True)

    def clean(text):
        for a, b in pairs:
            text = text.replace(a, b)
        for pattern, b in GENERIC:
            text = pattern.sub(b, text)
        return OS_RELEASE.sub(lambda m: re.sub(r"[0-9]", "x", m.group(0)), text)

    def put(rel, text):
        for what, value in (("name", rel), ("contents", text)):
            problems = leaks(value, report["paths"], releases)
            if problems:
                raise SystemExit("refused: %s's %s still names %s" % (rel, what, problems[:5]))
        dest = os.path.realpath(os.path.join(stage, rel))
        if not dest.startswith(os.path.realpath(stage) + os.sep):
            raise SystemExit("refused: %s leaves the set's folder" % rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "w", encoding="utf8") as f:
            f.write(text)

    t0 = report["t0"] or report["timeline"][0]["t"]

    def ms(entry, *keys):
        # the recorder's own clock (seconds) only: a bridge's line keeps its own `t` (epoch ms) as it sent it
        for k in keys:
            if isinstance(entry.get(k), (int, float)):
                entry[k] = round((entry[k] - t0) * 1000)
        return entry
    body = {k: v for k, v in report.items() if k not in ("paths", "t0")}
    for key in ("timeline", "samples", "stub", "watch"):
        body[key] = [ms(dict(e), "t", "prev", "end") for e in body.get(key, [])]
    body["answers"] = [ms(dict(e), "t", "answered") for e in body["answers"]]
    body["streams"] = {k: dict(v, lines=[ms(dict(l), "t") for l in v["lines"]]) for k, v in body["streams"].items()}
    for probe in (body.get("probes") or {}).values():
        for key in ("lines", "stderr"):
            probe[key] = [ms(dict(e), "t") for e in probe[key]]
    body["note"] = ("Recorded by spikes/protocol-probe/bg-move/scenarios.py (%s); the recorder's times (t, prev, "
                    "answered) are ms after the first move (or the run's first step); paths are rewritten to "
                    "/scratch/, and every release to %s." % (report["scenario"], RELEASE))
    try:
        put("run.json", clean(json.dumps(body, indent=1, ensure_ascii=False)) + "\n")
        collected = os.path.join(run_dir, "collected")
        for dirpath, _, names in ([] if report_only else os.walk(collected)):
            for n in names:
                src = os.path.join(dirpath, n)
                rel = clean(os.path.relpath(src, collected))
                if os.path.islink(src):
                    # a link (the background host links a running agent's file into the successor's folder) is kept
                    # as a note of where it points
                    put(rel + ".symlink.json", clean(json.dumps({"symlink": os.readlink(src)})) + "\n")
                    continue
                with open(src, "rb") as f:
                    data = f.read()
                try:
                    text = data.decode("utf8")
                except UnicodeDecodeError:
                    raise SystemExit("refused: %s is not text" % rel)
                put(rel, clean(text))
    except BaseException:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    shutil.rmtree(out, ignore_errors=True)
    os.rename(stage, out)
    print(out)
