"""The question sheet's evidence for the C8 scenarios of scenarios.py (docs/doperpowers/plans/2026-12-02-question-sheet-
c8-moved-conversation.md, M5): the sminos door, the stand-in surface and the levers, the records and the files beside
them, the envelopes every transcript row carries, the module's debug lines, and a watch of a record's state.

Each function takes the scenario's Recorder `r` (its rig, its clock `t0`, its `mark`). Nothing here starts a scenario.
"""
import datetime, glob, hashlib, json, os, re, shlex, shutil, subprocess, threading, time

import bgmove as bg

SHEET_TOOL = "mcp__sminos__AskUserQuestion"
MOVED_HEAD = "[sheet v1] Your question sheet, after this conversation moved to a new session."   # the adoption's context
UNBOUND = "sheet: no session is bound in this process: nothing is drained or handed over from here"
ENVELOPE = re.compile(r"<sheet-delivery>(.*?)</sheet-delivery>", re.S)


def iso(stamp):
    return datetime.datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc).timestamp()


def ms(r, t):
    """A time (epoch seconds) as the recorder keeps it in a mark: ms after the first move."""
    return None if t is None else round((t - (r.t0 or t)) * 1000)


# --- the door --------------------------------------------------------------------------------------------------------
def sminos(r, *args, stdin=None, plugin=None):
    env = dict(r.rig.env)
    cmd = os.path.join(plugin or bg.SMINOS, "skills/sminos/scripts/sminos")
    p = subprocess.run(["env", "-i"] + ["%s=%s" % kv for kv in env.items()] + [cmd] + list(args), cwd=r.rig.work,
                       input=stdin, capture_output=True, text=True, timeout=60)
    r.mark("sminos", argv=list(args), code=p.returncode, out=(p.stdout + p.stderr)[-1500:])
    return p


def door(p):
    """What the door answered: its exit, the JSON object on standard output (or None), and its standard error."""
    try:
        out = json.loads(p.stdout)
    except ValueError:
        out = None
    return {"exit": p.returncode, "out": out, "err": p.stderr.strip()[-400:]}


def show(r, sid):
    p = sminos(r, "sheet", "show", "--session", sid, "--json")
    try:
        return json.loads(p.stdout) if p.returncode == 0 else {"exit": p.returncode, "err": p.stderr.strip()[-300:]}
    except ValueError:
        return {"exit": p.returncode, "out": p.stdout[-300:]}


def show_text(r, sid):
    """`sminos sheet show` as the terminal prints it."""
    p = sminos(r, "sheet", "show", "--session", sid)
    return {"exit": p.returncode, "text": (p.stdout + p.stderr)[-3000:]}


def probe(r, sid):
    """The probe a successor's module makes, asking for a move (`--move`, no wait): its role and the move's `due`,
    `why` and `waits`, read without the lock."""
    p = sminos(r, "sheet", "probe", "--session", sid, "--move")
    try:
        return json.loads(p.stdout)
    except ValueError:
        return {"exit": p.returncode, "err": p.stderr.strip()[-300:]}


def answer(r, sid, handle, pick):
    """`sminos sheet answer` under an address: its key, the result, and the door's whole answer (whose `session` is the
    session asked)."""
    p = sminos(r, "sheet", "answer", "--session", sid, handle, "--pick", pick)
    d = door(p)
    try:
        res = d["out"]["results"][0]
        return res["key"], dict(res, door=d)
    except (TypeError, KeyError, IndexError):
        return None, {"door": d}


def dismiss(r, sid, qid):
    """`sminos sheet dismiss` under an address: a dismissal is an outcome that opens no route by itself (only an
    answer wakes the idle one), so it stays pending until a turn's route carries it, or a move finds it pending."""
    p = sminos(r, "sheet", "dismiss", "--session", sid, qid)
    d = door(p)
    try:
        res = d["out"]["results"][0]
        return res["key"], dict(res, door=d)
    except (TypeError, KeyError, IndexError):
        return None, {"door": d}


RIG_KEYS = iter(range(1, 1 << 30))


def rig_key():
    """A line's key of the rig's own, known before the put: a counter, unique in a pass (a random hex string here
    reads to the repository's secret scan as a credential)."""
    return "rig-line-%d" % next(RIG_KEYS)


def put(r, sid, qid, pick, *extra, wait=True):
    """A line put through the door under an address with a key of the rig's own, known before the put: the key, and
    the door's answer with the argv it was given."""
    key = rig_key()
    line = {"v": 1, "key": key, "kind": "answer", "id": qid, "revision": 1, "picks": [pick], "by": "cli"}
    args = ["sheet", "put", "--session", sid] + ([] if wait else ["--no-wait"]) + list(extra)
    return key, dict(door(sminos(r, *args, stdin=json.dumps(line) + "\n")), argv=args)


# --- the records -----------------------------------------------------------------------------------------------------
def sheet_dir(r, sid=None):
    return os.path.join(r.rig.smh, "sheet", *([sid] if sid else []))


def sheets(r):
    """Each sheet record under the scratch sminos home: its state, as `sminos sheet show --json` reads it."""
    out = {}
    for d in sorted(glob.glob(os.path.join(sheet_dir(r), "*", ""))):
        sid = os.path.basename(os.path.dirname(d))
        if sid == "surfaces":
            continue
        try:
            out[sid] = json.load(open(os.path.join(d, "state.json")))
        except (OSError, ValueError) as e:
            out[sid] = "unreadable: %s" % e
    return out


def state_of(r, sid):
    """A record's state.json as it is on disk, or None."""
    try:
        return json.load(open(os.path.join(sheet_dir(r, sid), "state.json")))
    except (OSError, ValueError):
        return None


def inbox_lines(r, sid):
    try:
        return sum(1 for l in open(os.path.join(sheet_dir(r, sid), "inbox.jsonl")) if l.strip())
    except OSError:
        return 0


def refs_of(r, sid):
    """A record's captured reference bodies (refs/<sha256>): each name, its size and the sha256 of its bytes."""
    out = {}
    for f in sorted(glob.glob(os.path.join(sheet_dir(r, sid), "refs", "*"))):
        with open(f, "rb") as fh:
            body = fh.read()
        out[os.path.basename(f)] = {"size": len(body), "sha256": hashlib.sha256(body).hexdigest()}
    return out


def record_files(r):
    """What sheet/ holds beside the records: the pointers (.keepers/<session>: the storage session it names), the
    fallback's evidence (.today/<session>), each record's .incarnation and captured bodies."""
    root = sheet_dir(r)

    def listing(d):
        try:
            return sorted(os.listdir(os.path.join(root, d)))
        except OSError:
            return []
    pointers = {}
    for name in listing(".keepers"):
        try:
            pointers[name] = open(os.path.join(root, ".keepers", name)).read()
        except OSError:
            pass
    incarnations = {}
    for d in glob.glob(os.path.join(root, "*", ".incarnation")):
        try:
            incarnations[d.split("/")[-2]] = open(d).read()
        except OSError:
            pass
    records = sorted(n for n in listing("") if re.fullmatch(r"[0-9a-f-]{36}", n))
    return {"pointers": pointers, "today": listing(".today"), "incarnations": incarnations, "records": records,
            "refs": {sid: refs_of(r, sid) for sid in records if refs_of(r, sid)}}


def daemon_files(r):
    """The daemon's files under the scratch sminos home: run.lock (the running daemon's pid) and sheet.json (written
    by a daemon that judges a moved record by its keeper, N9)."""
    out = {}
    for name in ("run.lock", "sheet.json"):
        try:
            out[name] = open(os.path.join(r.rig.smh, "daemon", name)).read().strip()
        except OSError:
            out[name] = None
    return out


def cleared_notes(r):
    """The /clear notes under the scratch sminos home (smns-cleared.sh's), by name: each JSON note's session and
    transcript, each `.sheet` witness (the record's identity, dev:ino:nonce)."""
    out = {}
    for f in sorted(glob.glob(os.path.join(r.rig.smh, "cleared", "*"))):
        if not os.path.isfile(f):
            continue
        name = os.path.relpath(f, r.rig.smh)
        try:
            text = open(f, errors="replace").read()
        except OSError:
            continue
        if f.endswith(".json"):
            try:
                note = json.loads(text)
            except ValueError:
                out[name] = {"unreadable": text[-200:]}
                continue
            out[name] = {"session": note.get("session_id"), "transcript": note.get("transcript_path"),
                         "event": note.get("hook_event_name")}
        else:
            out[name] = {"witness": text.strip()}
    return out


def log_events(r):
    """The project log's events that name a sheet (`src` sheet:<storage session>:<id>): the file (its writer), the
    kind and the src, in each file's order."""
    out = []
    for f in sorted(glob.glob(os.path.join(r.rig.smh, "**", "*.jsonl"), recursive=True)):
        if "/sheet/" in f:
            continue
        try:
            lines = open(f, encoding="utf8", errors="replace").read().split("\n")
        except OSError:
            continue
        for line in lines:
            if '"sheet:' not in line:
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if isinstance(e, dict) and str(e.get("src", "")).startswith("sheet:"):
                out.append({"file": os.path.relpath(f, r.rig.smh), "kind": e.get("kind"), "src": e.get("src"),
                            "from": e.get("from")})
    return out


# --- the stand-in surface and the levers ------------------------------------------------------------------------------
class Surface:
    """A question sheet's surface, registered as MAWS registers one (`$SMINOS_HOME/sheet/surfaces/<name>.json`, its
    heartbeat kept under 30 s by this process, whose pid it names): without an alive surface sminos asks in the
    terminal and keeps no sheet record. Beside it, `<name>.keepers` holds the same pid: this surface reads a record's
    keeper (C8's N27), written before the registration. The marker lever: `take()` removes the marker while the
    registration stays alive, so a move's transitions wait on it; `give()` puts it back; `stop()` ends the
    registration and the marker, as a surface's own stop does."""

    def __init__(self, r, name="mawsd"):
        self.r, self.stopped = r, threading.Event()
        self.path = os.path.join(sheet_dir(r), "surfaces", name + ".json")
        self.marker = self.path[:-len(".json")] + ".keepers"
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self.give()
        threading.Thread(target=self.beat, daemon=True).start()
        while not os.path.exists(self.path):
            time.sleep(0.05)

    def beat(self):
        while not (self.r.stop.is_set() or self.stopped.is_set()):
            stamp = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + ".000Z"
            with open(self.path + ".tmp", "w") as f:
                json.dump({"v": 1, "name": "mawsd", "pid": os.getpid(), "url": "http://127.0.0.1:9", "reach": "local",
                           "heartbeatAt": stamp}, f)
            os.replace(self.path + ".tmp", self.path)
            self.stopped.wait(10.0)

    def alive(self):
        """The registration as a reader judges it: present, its pid this process's, its heartbeat under 30 s old."""
        try:
            reg = json.load(open(self.path))
            return reg.get("pid") == os.getpid() and time.time() - iso(reg["heartbeatAt"]) < 30
        except (OSError, ValueError, KeyError):
            return False

    def marked(self):
        try:
            return open(self.marker).read().strip() == str(os.getpid())
        except OSError:
            return False

    def give(self):
        with open(self.marker, "w") as f:
            f.write("%d\n" % os.getpid())
        self.r.mark("marker", present=True)

    def take(self):
        os.unlink(self.marker)
        self.r.mark("marker", present=False)

    def stop(self):
        self.stopped.set()
        time.sleep(0.2)
        for p in (self.path, self.marker):
            try:
                os.unlink(p)
            except OSError:
                pass
        self.r.mark("surface-stopped", alive=self.alive(), marked=self.marked())


def perl_shim(root):
    """The failing `perl` lever: a script named `perl` first on the engine's PATH, which exits 2 while the flag file
    beside it exists and runs the real one otherwise; the module's landing search is one perl program, so with the
    flag the search fails (exit 2) and nothing it would settle is settled. Returns (the PATH, the flag's path)."""
    real = shutil.which("perl", path=os.environ["PATH"])
    shim = os.path.join(root, "perl-shim-%d" % int(time.time() * 1000))
    os.makedirs(shim)
    with open(os.path.join(shim, "perl"), "w") as f:
        f.write('#!/bin/sh\n[ -e %s ] && exit 2\nexec %s "$@"\n' % (shlex.quote(os.path.join(shim, "fails")),
                                                              shlex.quote(real)))
    os.chmod(os.path.join(shim, "perl"), 0o755)
    path = ":".join(p for p in os.environ["PATH"].split(":") if "cmux" not in p)
    return shim + ":" + path, os.path.join(shim, "fails")


def perl_fails(r, on):
    if on:
        open(r.perl_flag, "w").close()
    elif os.path.exists(r.perl_flag):
        os.unlink(r.perl_flag)
    r.mark("perl", fails=os.path.exists(r.perl_flag))


def receipt_path(r, sid):
    return os.path.join(sheet_dir(r), ".staging", sid, ".start-receipt.json")


def unfenced(r, sid):
    """The receipt lever: `fence` taken out of a session's start receipt, so it reads as the receipt of a module before
    this sminos's (N8) while its process runs; the receipt as it reads after."""
    path = receipt_path(r, sid)
    receipt = json.load(open(path))
    receipt.pop("fence", None)
    with open(path + ".tmp", "w") as f:
        json.dump(receipt, f)
    os.replace(path + ".tmp", path)
    after = json.load(open(path))
    r.mark("receipt", session=sid, fence="fence" in after)
    return after


def fenced(r, sid):
    """Whether a session's start receipt names a fence (None: no receipt)."""
    try:
        return "fence" in json.load(open(receipt_path(r, sid)))
    except (OSError, ValueError):
        return None


def waits_line(storage, why):
    return "sheet: a move from %s waits: %s" % (storage[:8], why)


def waits_seen(r, y, why, due="adopt", seconds=20):
    """Y's module saying the move waits on exactly `why`, and the probe beside it saying the same with the move `due`:
    the lever's state, read before what follows is credited to it. Waited for; a lever not seen holding fails the
    run."""
    want = waits_line(r.x, why)
    lines = r.wait(lambda: [l for l in lines_of(r, y, "waits: ") if l["line"] == want], seconds) or []
    got = probe(r, y)
    move = got.get("move") or {}
    held = bool(lines) and move.get("waits") == why and move.get("due") == due and move.get("storage") == r.x
    r.mark("waits", probe=got, lines=lines, why=why, due=due, held=held)
    if not held:
        raise RuntimeError("the lever was not seen holding the move: want %r (%s), probe %r, lines %r"
                           % (why, due, move, lines_of(r, y, "waits: ")))
    return got


def lever_held(r, y, why, before, due="adopt", **live):
    """Just before a lever is let go: Y's probe and module still wait on exactly `why`, X's record is the state it was
    at the move (`before`), and what keeps the lever (each of `live`, a name and whether it holds) still holds.
    Marked `lever-held`; one that does not hold fails the run."""
    got = probe(r, y)
    move = got.get("move") or {}
    lines = [l for l in lines_of(r, y, "waits: ") if l["line"] == waits_line(r.x, why)]
    now = state_of(r, r.x)
    facts = {"why": why, "due": due, "probe": move, "line": bool(lines), "unchanged": now == before,
             "live": live, "state": now}
    ok = (move.get("waits") == why and move.get("due") == due and bool(lines) and now == before
          and all(live.values()))
    r.mark("lever-held", held=ok, **facts)
    if not ok:
        raise RuntimeError("the lever did not hold before its release: %r" % {k: v for k, v in facts.items()
                                                                             if k != "state"})
    return facts


# --- the transcripts --------------------------------------------------------------------------------------------------
def transcript_files(r, errors=None):
    """Every .jsonl under the scratch config's projects/, by its path under projects/ (never its basename alone), and
    whether it is a link (the background host links a running agent's file into the successor's folder). A folder
    the walk could not list is added to `errors`."""
    root = os.path.join(r.cfg, "projects")
    out = []

    def failed(e):
        if errors is not None:
            errors.append({"file": os.path.relpath(getattr(e, "filename", root) or root, root),
                           "why": "a folder that could not be listed: %s" % e})
    for dirpath, _, names in os.walk(root, onerror=failed):
        for n in names:
            if n.endswith(".jsonl"):
                p = os.path.join(dirpath, n)
                out.append({"file": os.path.relpath(p, root), "path": p, "link": os.path.islink(p)})
    if not os.path.isdir(root) and errors is not None:
        errors.append({"file": ".", "why": "no projects folder"})
    return sorted(out, key=lambda f: f["file"])


def transcripts_of(r):
    """The sessions' own transcripts (projects/<project>/<session>.jsonl) by session."""
    return {os.path.basename(f["file"])[:-6]: f["path"] for f in transcript_files(r) if f["file"].count("/") == 1}


def row_kind(row):
    """How a row came: the plugin's own prompt (the idle route), a hook's context (the result and prompt routes:
    tool.call, prompt.submit), or its type."""
    origin = row.get("origin") if isinstance(row.get("origin"), dict) else {}
    if row.get("type") == "user" and origin.get("kind") == "plugin":
        return "plugin"
    att = row.get("attachment") if isinstance(row.get("attachment"), dict) else {}
    if att.get("type") == "hook_additional_context":
        return att.get("hookName") or "hook"
    return row.get("type")


def strings(value):
    """Every string a parsed row holds, at any depth."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from strings(v)


def payloads(row):
    """What a row delivered to the model: its message's content (a string, or each text block and each tool result's
    text) and a hook's attachment's content. Other members of a row (a plugin prompt's own copy of its text, say)
    repeat a payload and are not deliveries."""
    out = []
    msg = row.get("message") if isinstance(row.get("message"), dict) else {}
    content = msg.get("content")
    if isinstance(content, str):
        out.append(content)
    elif isinstance(content, list):
        for block in content:
            if not isinstance(block, dict):
                continue
            if isinstance(block.get("text"), str):
                out.append(block["text"])
            inner = block.get("content")
            if isinstance(inner, str):
                out.append(inner)
            elif isinstance(inner, list):
                out += [b["text"] for b in inner if isinstance(b, dict) and isinstance(b.get("text"), str)]
    att = row.get("attachment") if isinstance(row.get("attachment"), dict) else {}
    if isinstance(att.get("content"), str):
        out.append(att["content"])
    elif isinstance(att.get("content"), list):
        out += [c for c in att["content"] if isinstance(c, str)]
    return out


def read_rows(path, tries=5):
    """A transcript's rows, parsed. A last line still being written (no newline yet) is read again a few times; a
    line that never parses is returned as unreadable, never skipped."""
    for attempt in range(tries):
        with open(path, encoding="utf8") as f:
            text = f.read()
        lines = text.split("\n")
        rows, bad = [], []
        for i, line in enumerate(lines):
            if not line.strip():
                continue
            try:
                rows.append((i, json.loads(line)))
            except ValueError:
                bad.append(i)
        if not bad or attempt == tries - 1:
            return rows, bad
        time.sleep(0.05)


def deliveries(r):
    """The sheet's evidence in every transcript: each envelope (<sheet-delivery>{...}) a row delivered, read from the
    row's payloads (`payloads`) and kept once for each time it occurs there, with its exact keys parsed; and each row
    that carries the adoption's context, with its text. An envelope is kept with its file (its path under projects/),
    whether that file is a link, its row's session, uuid, type and route (row_kind), whether it is past its file's
    `continued-in` row, and whether its row is the engine's echo of a request (an `api-request-blob` row, which
    repeats the request's text, wherever in the row). What could not be read is listed in `unreadable`: a folder or
    file that could not be read, a line or an envelope that does not parse, and an envelope found in a row outside its
    payloads; a reader takes any of them as evidence incomplete."""
    rows, contexts, unreadable = [], [], []
    for f in transcript_files(r, unreadable):
        try:
            parsed, bad = read_rows(f["path"])
        except (OSError, UnicodeDecodeError) as e:
            unreadable.append({"file": f["file"], "why": str(e)})
            continue
        unreadable += [{"file": f["file"], "line": i, "why": "not JSON"} for i in bad]
        seam = next((i for i, row in parsed if row.get("type") == "continued-in"), None)
        for i, row in parsed:
            echo = row.get("type") == "api-request-blob"
            base = {"file": f["file"], "link": f["link"], "line": i, "session": row.get("sessionId"),
                    "uuid": row.get("uuid"), "type": row.get("type"), "kind": row_kind(row), "echo": echo,
                    "pastRow": seam is not None and i > seam, "at": row.get("timestamp")}
            texts = list(strings(row)) if echo else payloads(row)
            found = [m.group(1) for t in texts for m in ENVELOPE.finditer(t)]
            if not echo and not found and any(ENVELOPE.search(t) for t in strings(row)):
                unreadable.append({"file": f["file"], "line": i, "why": "an envelope outside the row's payloads"})
            for n, raw in enumerate(found):
                try:
                    env = json.loads(raw)
                except ValueError:
                    unreadable.append({"file": f["file"], "line": i, "why": "an envelope that is not JSON"})
                    continue
                rows.append(dict(base, occurrence=n, keys=list(env.get("keys") or []),
                                 answered=[a.get("id") for a in env.get("answered") or []],
                                 dismissed=[d.get("id") if isinstance(d, dict) else d for d in env.get("dismissed") or []]))
            context = next((t for t in texts if MOVED_HEAD in t), None)
            if context is not None:
                contexts.append(dict(base, text=context[context.index(MOVED_HEAD):][:3000]))
    return {"rows": rows, "contexts": contexts, "unreadable": unreadable}


def holding(evidence, key):
    """The rows whose envelope names `key` exactly."""
    return [d for d in evidence["rows"] if key in d["keys"]]


def landed(r, sid, key, since, seconds=60):
    """When an envelope naming `key` exactly is first in a row of `sid`'s own transcript (not the engine's echo),
    waited for: ms after `since`, or None. An upper bound: the rig polls every 50 ms, so this is the time to its first
    observation of the row; `key_row` gives the row's own timestamp."""
    end = time.time() + seconds
    while time.time() < end:
        for path in glob.glob(os.path.join(r.cfg, "projects", "*", sid + ".jsonl")):
            try:
                parsed, _ = read_rows(path, tries=1)
            except (OSError, UnicodeDecodeError):
                continue
            for _, row in parsed:
                if row.get("type") == "api-request-blob":
                    continue
                if any(key in (json.loads(m.group(1)).get("keys") or [])
                       for s in payloads(row) for m in ENVELOPE.finditer(s) if _json(m.group(1))):
                    return round((time.time() - since) * 1000)
        time.sleep(0.05)
    return None


def _json(text):
    try:
        json.loads(text)
        return True
    except ValueError:
        return False


def key_row(r, sid, key):
    """The timestamp of the first row of `sid`'s own transcript that delivers an envelope naming `key` exactly (not
    the engine's echo), ms after the first move; None when there is none."""
    def keys(raw):
        try:
            return json.loads(raw).get("keys") or []
        except (ValueError, AttributeError):
            return []

    def delivers(row):
        return row.get("type") != "api-request-blob" and any(
            key in keys(m.group(1)) for t in payloads(row) for m in ENVELOPE.finditer(t))
    return row_time(r, sid, delivers)


def row_time(r, sid, pred):
    """The first row of `sid`'s transcript that `pred` holds for: its timestamp, ms after the first move."""
    for path in glob.glob(os.path.join(r.cfg, "projects", "*", sid + ".jsonl")):
        parsed, _ = read_rows(path)
        for _, row in parsed:
            if pred(row) and row.get("timestamp"):
                return ms(r, iso(row["timestamp"]))
    return None


# --- the module's debug lines ----------------------------------------------------------------------------------------
def sheet_lines(r):
    """Each engine process's `sheet:` debug lines (the module's), by the sessions whose bridges it named: the
    terminal's own log (debug.log), any other terminal's (debug-<name>.log), and each background process's
    (debug/<id>.txt). `t` is ms after the first move."""
    out = {}
    files = [r.rig.debug] + sorted(glob.glob(os.path.join(r.rig.root, "debug-*.log"))) \
        + sorted(glob.glob(os.path.join(r.rig.root, "debug", "*.txt")))
    for f in files:
        try:
            text = open(f, encoding="utf8", errors="replace").read()
        except OSError:
            continue
        found = re.findall(r"^(\S+) \[DEBUG\] \[sminos\] \$\.ui\.log \(to debug\): (sheet: .*)$", text, re.M)
        if not found:
            continue
        out[os.path.basename(f)] = {
            "sessions": list(dict.fromkeys(re.findall(r"/bridge/([0-9a-f-]{36})\.sock", text))),
            "first": first_line(text, r.t0),
            "lines": [{"t": round((iso(at) - (r.t0 or iso(at))) * 1000), "line": line[:500]} for at, line in found]}
    return out


def first_line(text, t0):
    """The time of a debug log's first stamped line, ms after the first move: about when its process began."""
    m = re.search(r"^(\d{4}-\d\d-\d\dT\S+Z) ", text, re.M)
    return m and t0 and round((iso(m.group(1)) - t0) * 1000)


def lines_of(r, sid, needle=""):
    """The `sheet:` lines of the processes that ran `sid`, in time order."""
    out = []
    for v in sheet_lines(r).values():
        if sid in v["sessions"]:
            out += [l for l in v["lines"] if needle in l["line"]]
    return sorted(out, key=lambda l: l["t"])


# --- a record watched ------------------------------------------------------------------------------------------------
class Watch:
    """A record's state.json read every 20 ms in a thread from `start()`: each distinct (seq, keeper, keeperGen,
    inbox offset, the watched keys' verdicts, the pending keys and their seams, the closed entries' delivery) kept
    with its time, so the moment the record first names a keeper, and what it held before, are observations to the
    poll."""

    def __init__(self, r, storage, keys=()):
        self.r, self.storage, self.keys = r, storage, list(keys)
        self.seen, self.halt = [], threading.Event()

    def start(self):
        threading.Thread(target=self.loop, daemon=True).start()
        return self

    def loop(self):
        path = os.path.join(sheet_dir(self.r, self.storage), "state.json")
        last = None
        while not self.halt.is_set():
            try:
                st = json.load(open(path))
                pending = st.get("pending") or []
                fact = {"seq": st.get("seq"), "keeper": st.get("keeper"), "keeperGen": st.get("keeperGen"),
                        "offset": (st.get("inbox") or {}).get("offset"),
                        "verdicts": {k: (st.get("verdicts") or {}).get(k, {}).get("verdict") for k in self.keys},
                        "pending": [p.get("key") for p in pending],
                        "held": [p.get("key") for p in pending if p.get("seam")],
                        "seams": {p.get("key"): p.get("seam") for p in pending if p.get("seam")},
                        "marks": {p.get("key"): sorted(set(p) - {"key", "kind", "id", "revision", "by", "at",
                                                                  "acceptedAt", "recipient", "question", "picks",
                                                                  "text", "images"})
                                  for p in pending if p.get("key") in self.keys},
                        "delivered": {c.get("key"): c.get("deliveredAt") for c in (st.get("closed") or {}).values()
                                      if isinstance(c, dict) and c.get("key") in self.keys}}
            except (OSError, ValueError):
                fact = {"gone": True}
            if fact != last:
                self.seen.append(dict(fact, t=time.time()))
                last = fact
            self.halt.wait(0.02)

    def keeper(self, seconds=30):
        """The first state that names a keeper other than the storage session, waited for."""
        end = time.time() + seconds
        while time.time() < end:
            got = next((s for s in self.seen if s.get("keeper") and s["keeper"] != self.storage), None)
            if got:
                return got
            time.sleep(0.02)
        return None

    def stop(self):
        self.halt.set()
        return [dict(s, t=ms(self.r, s["t"])) for s in self.seen]
