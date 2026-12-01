#!/usr/bin/env python3
"""Board 940, M0 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, "M0"): the scripted scenarios that
record what ← ("for agents") and its neighbours do on disk, and the export that turns a run into a fixture set.

Each scenario runs the rig of bgmove.py (a real engine in a tmux pty under a scratch home, the model stub, the sminos
plugin) and records, beside the run: every transcript and sidecar under the scratch config's projects/, the jobs' and
tasks' files, the registry, job and transcript facts sampled every 100 ms for the first six seconds after each move and
every 500 ms otherwise (a sample is kept only when it differs from the one before), each watched bridge's state stream,
the answers the bridges gave, the stub's requests, and the screen at each step. The run's report is report.json.

    scenarios.py list
    scenarios.py run <scenario> [<scenario>...]
    scenarios.py export <run dir> <fixture name> [--report-only]
    scenarios.py fixtures [<fixture name>...]     run and export each committed fixture set (FIXTURE_SETS)

`export` writes spikes/protocol-probe/fixtures/uxwave/bg-move/<fixture name>/: run.json (the report, the recorder's
times in ms after the first move, a bridge's own `t` as it sent it, paths rewritten), config/ (the scratch config's projects/, jobs/ and tasks/; a symbolic link kept as
<name>.symlink.json, the place it points to), work/.claude/ (the folder's scheduled tasks) and sminos/sheet/ (the
question sheet's records), paths rewritten in names and contents; with --report-only, run.json alone. It refuses to write a file that still names a
machine path, the account or the machine.

The environment is bgmove.py's (BGMOVE_ENGINE, BGMOVE_ROOT, BGMOVE_SMINOS).
"""
import glob, json, os, random, re, shutil, socket, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import bgmove as bg  # noqa: E402

FIXTURES = os.path.join(HERE, "..", "fixtures", "uxwave", "bg-move")
DENSE_S = 6.0


def slug(path):
    """The engine's project folder name for a working folder."""
    return re.sub(r"[^A-Za-z0-9]", "-", path)


class Stream:
    """A bridge's state stream (GET /events), each line kept with the time it arrived."""

    def __init__(self, sock):
        self.sock, self.lines, self.error = sock, [], None
        self.conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            self.conn.connect(self.sock)
            self.conn.sendall(b"GET /events HTTP/1.1\r\nHost: bridge\r\nConnection: keep-alive\r\n\r\n")
            buf, head, chunked = b"", None, False
            while True:
                data = self.conn.recv(65536)
                if not data:
                    break
                buf += data
                if head is None:
                    if b"\r\n\r\n" not in buf:
                        continue
                    head, buf = buf.split(b"\r\n\r\n", 1)
                    chunked = b"chunked" in head.lower()
                if chunked:
                    body = b""
                    while True:
                        if b"\r\n" not in buf:
                            break
                        size_line, rest = buf.split(b"\r\n", 1)
                        size = int(size_line.split(b";")[0] or b"0", 16)
                        if len(rest) < size + 2:
                            break
                        body += rest[:size]
                        buf = rest[size + 2:]
                    self.pending = getattr(self, "pending", b"") + body
                else:
                    self.pending = getattr(self, "pending", b"") + buf
                    buf = b""
                while b"\n" in self.pending:
                    line, self.pending = self.pending.split(b"\n", 1)
                    if line.strip():
                        text = line.decode("utf8", "replace")
                        try:
                            self.lines.append({"t": time.time(), "line": json.loads(text)})
                        except ValueError:
                            self.lines.append({"t": time.time(), "raw": text})
        except OSError as e:
            self.error = str(e)
        self.lines.append({"t": time.time(), "closed": self.error or "eof"})

    def close(self):
        try:
            self.conn.close()
        except OSError:
            pass


class Recorder:
    def __init__(self, scenario, allow=(), env=None):
        self.stub = bg.p2.Stub(60, False, 1)
        self.rig = bg.Rig(bg.need("BGMOVE_ENGINE"), self.stub, True, allow=allow, extra_env=env)
        self.scenario = scenario
        self.cfg = self.rig.cfg
        self.timeline, self.samples, self.streams, self.answers = [], [], {}, []
        self.t0 = None
        self.dense_until = 0
        self.stop, self.kick = threading.Event(), threading.Event()
        self.x = None
        threading.Thread(target=self.sample_loop, daemon=True).start()

    # --- the record -------------------------------------------------------------------------------------------------
    def mark(self, what, **details):
        entry = {"t": time.time(), "what": what}
        entry.update(details)
        entry["screen"] = [l.rstrip() for l in self.rig.screen().rstrip().splitlines() if l.strip()][-14:]
        self.timeline.append(entry)
        print("%7.2f %s %s" % (entry["t"] - (self.t0 or entry["t"]), what, json.dumps(details)[:200]), file=sys.stderr)
        return entry

    def files(self):
        mtimes = {}
        for f in glob.glob(os.path.join(self.cfg, "sessions", "*.json")) + glob.glob(os.path.join(self.cfg, "jobs", "*", "state.json")) \
                + glob.glob(os.path.join(self.cfg, "projects", "*", "*.jsonl")):
            try:
                mtimes[os.path.relpath(f, self.cfg)] = os.stat(f).st_mtime_ns // 1000000
            except OSError:
                pass
        reg = {}
        for f in sorted(glob.glob(os.path.join(self.cfg, "sessions", "*.json"))):
            try:
                reg[os.path.basename(f)] = json.load(open(f))
            except (OSError, ValueError) as e:
                reg[os.path.basename(f)] = "unreadable: %s" % e
        jobs = {}
        for f in sorted(glob.glob(os.path.join(self.cfg, "jobs", "*", "state.json"))):
            try:
                jobs[f.split("/")[-2]] = json.load(open(f))
            except (OSError, ValueError) as e:
                jobs[f.split("/")[-2]] = "unreadable: %s" % e
        trs = {}
        for f in sorted(glob.glob(os.path.join(self.cfg, "projects", "*", "*.jsonl"))):
            try:
                data = open(f, "rb").read()
            except OSError:
                continue
            cont = []
            for line in data.split(b"\n"):
                if b'"continued-in"' in line:
                    try:
                        row = json.loads(line)
                        if row.get("type") == "continued-in":
                            cont.append(row.get("continuedInSessionId"))
                    except ValueError:
                        pass
            trs[os.path.basename(f)[:-6]] = {"size": len(data), "rows": data.count(b"\n"), "continuedIn": cont}
        side = sorted(os.path.relpath(p, os.path.join(self.cfg, "projects"))
                      for p in glob.glob(os.path.join(self.cfg, "projects", "*", "*", "**"), recursive=True) if os.path.isfile(p))
        tasks = sorted(os.path.relpath(p, self.cfg) for p in glob.glob(os.path.join(self.cfg, "tasks", "**"), recursive=True) if os.path.isfile(p))
        return {"registry": reg, "jobs": jobs, "transcripts": trs, "sidecars": side, "tasks": tasks, "mtimes": mtimes}

    def sample_loop(self):
        last = None
        while not self.stop.is_set():
            now = time.time()
            state = self.files()
            if state != last:
                self.samples.append(dict(state, t=now))
                last = state
            self.kick.wait(0.1 if now < self.dense_until else 0.5)
            self.kick.clear()

    def events(self):
        return self.rig.events()

    # --- driving -----------------------------------------------------------------------------------------------------
    def type_line(self, text):
        self.rig.keys(text, literal=True)
        self.rig.keys("Enter")

    def wait(self, pred, seconds, step=0.1):
        end = time.time() + seconds
        while time.time() < end:
            value = pred()
            if value:
                return value
            time.sleep(step)
        return None

    def idle_after(self, since, sid=None, seconds=30):
        """The probe plugin's session.state idle for sid (any session when None) after since."""
        return self.wait(lambda: next((e for e in self.events() if e.get("ev") == "session.state"
                                       and (e.get("e") or {}).get("status") == "idle" and e.get("at", 0) / 1000 >= since
                                       and (sid is None or e.get("sid") == sid)), None), seconds)

    def start(self, warm="WARMUP hello"):
        if not self.rig.wait(lambda e: e.get("ev") == "session.start", 40):
            raise SystemExit("no session.start:\n" + self.rig.screen())
        time.sleep(3.0)
        self.x = next(e.get("sid") for e in self.events() if e.get("ev") == "session.start")
        self.mark("started", sid=self.x)
        self.stream("old", self.x)
        if warm:
            self.prompt(warm)

    def prompt(self, text, sid=None, seconds=30):
        since = time.time()
        self.type_line(text)
        done = self.idle_after(since, sid, seconds)
        self.mark("prompted", text=text, idle=bool(done))
        return done

    def sock(self, sid):
        return os.path.join(self.rig.smh, "bridge", "%s.sock" % sid)

    def stream(self, name, sid):
        self.wait(lambda: os.path.exists(self.sock(sid)), 15)
        self.streams[name] = {"sid": sid, "stream": Stream(self.sock(sid))}

    def deliver(self, sid, seq, text, wait_ms=5000, writer="hub/m1"):
        body = {"op": "deliver", "key": {"writer": writer, "seq": seq}, "text": text}
        if sid and sid != self.x:
            self.wait(lambda: os.path.exists(self.sock(sid)), 15)     # a successor's bridge starts with its worker
        entry = {"t": time.time(), "to": sid, "key": body["key"], "text": text}
        try:
            status, answer = bg.bridge_call(self.sock(sid), "POST", "/command?wait=%d" % wait_ms, body)
            entry.update(status=status, answer=json.loads(answer) if answer else None)
        except (OSError, ValueError) as e:
            entry.update(error=str(e))
        entry["answered"] = time.time()
        self.answers.append(entry)
        print("        deliver %s %s -> %s" % ((sid or "-")[:8], text, json.dumps(entry.get("answer") or entry.get("error"))[:200]), file=sys.stderr)
        return entry.get("answer")

    def deliver_later(self, *args, **kwargs):
        t = threading.Thread(target=self.deliver, args=args, kwargs=kwargs, daemon=True)
        t.start()
        return t

    def status(self, sid):
        try:
            status, body = bg.bridge_call(self.sock(sid), "GET", "/status")
            return json.loads(body) if body else {"http": status}
        except (OSError, ValueError) as e:
            return {"error": str(e)}

    def move(self, how="left"):
        """← in the terminal, or /background typed."""
        now = time.time()
        if self.t0 is None:
            self.t0 = now
        self.dense()
        self.mark("move", how=how)
        if how == "left":
            self.rig.keys("Left")
        else:
            self.type_line(how)

    def dense(self):
        self.dense_until = time.time() + DENSE_S
        self.kick.set()

    def parked(self):
        """(the parked record, its job id) when the registry holds one."""
        for name, rec in self.files()["registry"].items():
            if isinstance(rec, dict) and rec.get("parkedJobId"):
                return rec, rec["parkedJobId"]
        return None, None

    def successor(self, seconds=15):
        """The session the move went to: the parked record's job's, else the one X's `continued-in` row names (a
        terminal that exits at the move leaves no parked record)."""
        def find():
            files = self.files()
            _, job = self.parked()
            state = files["jobs"].get(job) if job else None
            if isinstance(state, dict) and state.get("sessionId"):
                return state["sessionId"]
            named = (files["transcripts"].get(self.x) or {}).get("continuedIn") or []
            return named[-1] if named else None
        y = self.wait(find, seconds)
        self.mark("successor", sid=y)
        return y

    def bridge_moved(self, seconds=15):
        """The old bridge's stream names the successor."""
        lines = self.streams["old"]["stream"].lines
        got = self.wait(lambda: next((l for l in lines if "closed" in l or (isinstance(l.get("line"), dict) and l["line"].get("type") == "session"
                                      and l["line"].get("phase") == "moved" and l["line"].get("successor"))), None), seconds)
        self.mark("bridge-moved", named=bool(got))
        return got

    def quiet(self, seconds=5.0, limit=60):
        """Until no transcript under projects/ has changed size for `seconds`."""
        end = time.time() + limit
        last, since = None, time.time()
        while time.time() < end:
            sizes = {k: v["size"] for k, v in self.files()["transcripts"].items()}
            if sizes != last:
                last, since = sizes, time.time()
            elif time.time() - since >= seconds:
                self.mark("quiet", seconds=seconds)
                return True
            time.sleep(0.2)
        self.mark("not-quiet", seconds=seconds)
        return False

    def cli(self, *args):
        env = dict(self.rig.env)
        r = subprocess.run(["env", "-i"] + ["%s=%s" % kv for kv in env.items()] + [self.rig.engine] + list(args),
                           cwd=self.rig.work, capture_output=True, text=True, timeout=120)
        self.mark("cli", argv=list(args), code=r.returncode, out=(r.stdout + r.stderr)[-1500:])
        return r

    def holders_of(self, marker):
        """Which transcripts hold a string, and which of the stub's main requests (by the session they came from)."""
        found = sorted(os.path.basename(f)[:-6] for f in glob.glob(os.path.join(self.cfg, "projects", "*", "*.jsonl"))
                       if marker in open(f, encoding="utf8", errors="replace").read())
        return found

    def unique(self, tag):
        return "UNIQ-%s-%06d" % (tag, random.randrange(10 ** 6))

    # --- the end -----------------------------------------------------------------------------------------------------
    def finish(self, extra=None):
        self.mark("end")
        time.sleep(0.6)
        self.stop.set()
        self.kick.set()
        for s in self.streams.values():
            s["stream"].close()
        out = os.path.join(self.rig.root, "collected")
        for part in ("projects", "jobs", "tasks"):
            src = os.path.join(self.cfg, part)
            if os.path.isdir(src):
                # symlinks=True: the background host links a running agent's file into the successor's folder
                shutil.copytree(src, os.path.join(out, "config", part), symlinks=True, dirs_exist_ok=True)
        sched = os.path.join(self.rig.work, ".claude", "scheduled_tasks.json")
        if os.path.exists(sched):
            os.makedirs(os.path.join(out, "work", ".claude"), exist_ok=True)
            shutil.copy(sched, os.path.join(out, "work", ".claude", "scheduled_tasks.json"))
        sheet = os.path.join(self.rig.smh, "sheet")
        if os.path.isdir(sheet):
            shutil.copytree(sheet, os.path.join(out, "sminos", "sheet"), ignore=shutil.ignore_patterns("*.lock"),
                            dirs_exist_ok=True)
        report = {
            "scenario": self.scenario,
            "engine": os.path.basename(self.rig.engine),
            "paths": {"root": self.rig.root, "work": self.rig.work, "sminosHome": self.rig.smh, "engine": self.rig.engine,
                      "sminos": bg.SMINOS, "scratch": bg.P, "home": os.path.expanduser("~")},
            "t0": self.t0, "old": self.x,
            "timeline": self.timeline, "samples": self.samples, "answers": self.answers,
            "streams": {k: {"sid": v["sid"], "lines": v["stream"].lines} for k, v in self.streams.items()},
            "stub": [{"t": t, "kind": kind, "markers": sorted(set(re.findall(r"(?:UNIQ-[A-Z0-9-]+|MK[A-Z0-9]+|RUN-[A-Za-z0-9]+)", raw)))}
                     for t, kind, raw in self.stub.requests],
        }
        if extra:
            report.update(extra)
        path = os.path.join(self.rig.root, "report.json")
        with open(path, "w") as f:
            json.dump(report, f, indent=1, ensure_ascii=False)
        return path

    def close(self):
        self.stop.set()
        self.rig.close()
        self.stub.release.set()


# --- the stub's scripted turns ---------------------------------------------------------------------------------------
def tool(name, **inputs):
    return {"name": name, "input": inputs}


def quick_agent():
    return tool("Agent", description="probe sub", prompt="PROBE-SUB quick", subagent_type="general-purpose")


# --- the scenarios ----------------------------------------------------------------------------------------------------
SCENARIOS = {}


def scenario(fn):
    SCENARIOS[fn.__name__.replace("_", "-")] = fn
    return fn


def after_move(r, how="left"):
    r.move(how)
    y = r.successor()
    r.bridge_moved()
    return y


@scenario
def plain(r, how="left"):
    """Q1, Q2 (the baseline): a lane A send entered before the move; ←; the old bridge refuses a send with `moved`; a
    prompt delivered to the successor; the return (Enter in the agents view)."""
    r.start()
    r.deliver(r.x, 1, "MKBEFORE the person's words before the move")
    r.idle_after(time.time() - 5, r.x)
    r.quiet(2.0)
    y = after_move(r, how)
    r.stream("new", y)
    r.deliver(r.x, 2, "MKREFUSED words for the old bridge after the move")
    since = time.time()
    r.deliver(y, 3, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    if how == "left":
        r.mark("return")
        r.rig.keys("Enter")
        time.sleep(6.0)
        r.quiet(2.0)
    return {"successor": y, "status": {"old": r.status(r.x), "new": r.status(y)}}


@scenario
def slash(r):
    """Q3: /background in place of ←, otherwise the baseline."""
    return plain(r, "/background")


def turn_ended(r, since, seconds=60):
    """A `system`/`turn_duration` row written after `since` to any transcript: the end of a turn, in whichever
    process ran it."""
    def find():
        for f in glob.glob(os.path.join(r.cfg, "projects", "*", "*.jsonl")):
            for line in open(f, encoding="utf8", errors="replace"):
                if '"turn_duration"' in line:
                    row = json.loads(line)
                    stamp = row.get("timestamp", "")
                    if row.get("subtype") == "turn_duration" and stamp and iso(stamp) >= since:
                        return {"sid": os.path.basename(f)[:-6], "uuid": row.get("uuid"), "timestamp": stamp}
        return None
    return r.wait(find, seconds, 0.3)


def iso(stamp):
    import datetime
    return datetime.datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc).timestamp()


def busy_move(r, prompt, wait_s):
    """A turn started by `prompt` and running at the move, judged after the turn's end (its `turn_duration` row, in
    whichever transcript) and five quiet seconds; then a prompt to the successor."""
    r.start()
    since = time.time()
    r.type_line(prompt)
    r.wait(lambda: any(e.get("ev") == "turn.start" and e.get("at", 0) / 1000 >= since for e in r.events()), 10)
    time.sleep(wait_s)
    moved_at = time.time()
    y = after_move(r)
    if y:
        r.stream("new", y)
    r.mark("turn-end", row=turn_ended(r, moved_at))
    r.quiet(5.0)
    r.mark("completion")
    if y:
        since = time.time()
        r.deliver(y, 1, "MKSUCC the person's words for the successor")
        r.idle_after(since, y)
        r.quiet(5.0)
    return {"successor": y}


@scenario
def busy(r):
    """Q4: a turn running a tool at the move (the stub's Bash sleep of 8 s)."""
    return busy_move(r, "BUSY 8", 2.5)


@scenario
def busy_stream(r):
    """Q4: a turn waiting on the model at the move (the stub answers after 8 s)."""
    return busy_move(r, "SLOW 8", 2.5)


@scenario
def agent(r):
    """Q4, Q6: a background agent running at the move; the stub lets it finish 12 s after the move."""
    r.start()
    r.prompt("BG-START one agent")
    time.sleep(2.0)
    y = after_move(r)
    if y:
        r.stream("new", y)
    time.sleep(max(0.0, 12.0 - (time.time() - r.t0)))
    r.mark("agent-release")
    r.stub.release.set()
    time.sleep(10.0)
    r.quiet(5.0)
    if y:
        since = time.time()
        r.deliver(y, 1, "MKSUCC the person's words for the successor")
        r.idle_after(since, y)
        r.quiet(5.0)
    return {"successor": y}


@scenario
def race(r):
    """Q5: lane A sends posted to the old bridge between ← and the bridge's `moved` (0.3, 1, 2 and 3 s after the
    keypress), each answered or not within 20 s; and one after."""
    r.start()
    r.quiet(2.0)
    r.move("left")
    pending = []
    for seq, at in enumerate((0.3, 1.0, 2.0, 3.0), 1):
        time.sleep(max(0.0, r.t0 + at - time.time()))
        pending.append(r.deliver_later(r.x, seq, "MKRACE%d the person's words %.1f s after the move" % (seq, at), 20000))
    y = r.successor()
    r.bridge_moved()
    for p in pending:
        p.join(25)
    r.deliver(r.x, 5, "MKLATE the person's words after the bridge said moved")
    if y:
        r.stream("new", y)
    time.sleep(8.0)
    r.quiet(3.0)
    holders = {"MKRACE%d" % i: r.holders_of("MKRACE%d" % i) for i in range(1, 5)}
    r.mark("holders", holders=holders)
    return {"successor": y, "holders": holders}


@scenario
def queued(r):
    """Q5: a lane A send queued in the old engine (its turn busy) at the move."""
    r.start()
    since = time.time()
    r.type_line("BUSY 8")
    r.wait(lambda: any(e.get("ev") == "turn.start" and e.get("at", 0) / 1000 >= since for e in r.events()), 10)
    time.sleep(1.0)
    pending = r.deliver_later(r.x, 1, "MKQUEUED the person's words queued at the move", 20000)
    time.sleep(1.5)
    y = after_move(r)
    if y:
        r.stream("new", y)
    pending.join(25)
    r.idle_after(since + 3, None, 40)
    r.quiet(5.0)
    r.mark("completion", holders=r.holders_of("MKQUEUED"))
    return {"successor": y, "holders": {"MKQUEUED": r.holders_of("MKQUEUED")}}


PREP = [
    tool("ToolSearch", query="select:TaskCreate,CronCreate", max_results=5),
    tool("TaskCreate", subject="probe task before the move", description="made before the move"),
    tool("CronCreate", cron="0 9 * * *", prompt="probe durable cron", recurring=True, durable=True),
    quick_agent(),
    tool("Bash", command="seq 1 150000", description="Print many numbers"),
]
AFTER = [
    tool("ToolSearch", query="select:TaskCreate", max_results=5),
    tool("TaskCreate", subject="probe task after the move", description="made by the successor"),
    quick_agent(),
]


@scenario
def sidecars(r):
    """Q6, Q11: before the move X gets a task, a durable cron, a subagent, a spilled tool result and a custom title;
    after it the successor makes a task and a subagent of its own."""
    r.stub.scripts.update(PREP=PREP, AFTER=AFTER)
    r.start()
    r.prompt("RUN-PREP make the session's sidecars", seconds=60)
    r.quiet(2.0)
    r.type_line("/rename probe-custom-title")
    time.sleep(3.0)
    r.quiet(2.0)
    y = after_move(r)
    r.stream("new", y)
    since = time.time()
    r.deliver(y, 1, "RUN-AFTER the successor's own sidecars")
    r.idle_after(since, y, 60)
    r.quiet(3.0)
    return {"successor": y}


SIDECARS_ALLOW = ("Bash(seq:*)", "TaskCreate", "CronCreate", "ToolSearch")


@scenario
def long(r):
    """Q7: a session of many turns, each writing a file (so the file history grows), then the move and a prompt to
    the successor: where does the successor's first row with a uuid begin?"""
    counter = {"i": 0}

    def write():
        counter["i"] += 1
        body = "".join("line %d of file %d, written to grow the file history\n" % (k, counter["i"]) for k in range(60))
        return tool("Write", file_path=os.path.join(r.rig.work, "f%03d.txt" % counter["i"]), content=body)
    r.stub.scripts["WRITE"] = [write]
    r.start()
    for i in range(int(os.environ.get("BGMOVE_LONG_TURNS", "30"))):
        r.prompt("RUN-WRITE turn %d" % i, seconds=30)
    r.quiet(2.0)
    y = after_move(r)
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(3.0)
    return {"successor": y}


@scenario
def others(r):
    """Q8: /clear, /branch, `--resume`, `--resume --fork-session`: does any write a `continued-in` row?"""
    r.start()
    x = r.x
    r.type_line("/branch")
    time.sleep(6.0)
    r.mark("branched")
    r.prompt("MKBRANCH hello on the branch")
    r.type_line("/clear")
    time.sleep(4.0)
    r.mark("cleared")
    r.prompt("MKCLEAR hello after clear")
    r.quiet(2.0)
    r.cli("-p", "MKRESUME hello", "--resume", x, *r.rig.argv_tail.split())
    r.cli("-p", "MKFORK hello", "--resume", x, "--fork-session", *r.rig.argv_tail.split())
    r.quiet(2.0)
    return {}


@scenario
def forks(r):
    """Q8: /fork (a copy into a new background session, the terminal keeps working) and `claude --bg --resume <id>`
    of a session nobody runs: does either write a `continued-in` row?"""
    r.start()
    x = r.x
    r.type_line("/fork")
    time.sleep(8.0)
    r.mark("forked")
    r.prompt("MKAFTERFORK hello in the terminal after /fork")
    r.type_line("/clear")
    time.sleep(4.0)
    r.mark("cleared")
    r.prompt("MKCLEARED hello after clear")
    r.quiet(2.0)
    r.cli("--bg", "--resume", x, *r.rig.argv_tail.split())
    time.sleep(10.0)
    r.quiet(2.0)
    return {}


def removal(r, how):
    """The job removed after a prompt reached the successor; then a unique prompt typed in the terminal where the
    removal leaves it, and another after Esc ("esc returns to it"). Which transcript receives each is the answer."""
    r.start()
    y = after_move(r)
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    job = r.parked()[1]
    r.dense()
    r.mark("remove", how=how)
    if how.startswith("ctrl-x"):
        for _ in range(2 if how == "ctrl-x-twice" else 1):
            r.rig.keys("C-x")
            time.sleep(3.0)
            r.mark("pressed")
    else:
        r.cli("stop", job)
    time.sleep(5.0)
    r.mark("after-removal")
    u1 = r.unique("REMOVED")
    r.type_line(u1)
    time.sleep(10.0)
    r.mark("typed-after-removal", text=u1, holders=r.holders_of(u1))
    r.rig.keys("Escape")
    time.sleep(5.0)
    r.mark("returned")
    u2 = r.unique("RETURNED")
    r.type_line(u2)
    time.sleep(10.0)
    r.quiet(2.0)
    r.mark("typed-after-return", text=u2, holders=r.holders_of(u2))
    return {"successor": y, "job": job, "holders": {u1: r.holders_of(u1), u2: r.holders_of(u2)}}


@scenario
def remove_ctrlx(r):
    """Q9: the job removed with ctrl+x in the agents view (one press)."""
    return removal(r, "ctrl-x")


@scenario
def remove_ctrlx_twice(r):
    """Q9: ctrl+x pressed twice in the agents view (the second on the stopped job)."""
    return removal(r, "ctrl-x-twice")


@scenario
def remove_stop(r):
    """Q9: the job removed with `claude stop <job>`."""
    return removal(r, "stop")


@scenario
def again(r):
    """Q10: ← pressed again after the return."""
    r.start()
    y = after_move(r)
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    r.mark("return")
    r.rig.keys("Enter")
    time.sleep(5.0)
    u1 = r.unique("RETURNED")
    r.type_line(u1)
    time.sleep(8.0)
    r.mark("typed-after-return", text=u1, holders=r.holders_of(u1))
    r.dense()
    r.mark("move-again")
    r.rig.keys("Left")
    time.sleep(8.0)
    r.mark("moved-again")
    r.rig.keys("Enter")
    time.sleep(5.0)
    u2 = r.unique("AGAIN")
    r.type_line(u2)
    time.sleep(8.0)
    r.quiet(2.0)
    r.mark("typed-after-second", text=u2, holders=r.holders_of(u2))
    return {"successor": y, "holders": {u1: r.holders_of(u1), u2: r.holders_of(u2)}}


def exiting(r, how):
    r.start()
    y = after_move(r)
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    term = r.parked()[0]
    r.dense()
    r.mark("exit", how=how, pid=term and term.get("pid"))
    if how == "ctrl-c":
        r.rig.keys("C-c")
        r.rig.keys("C-c")
    else:
        os.kill(term["pid"], 1)
    time.sleep(8.0)
    r.quiet(2.0)
    alive = subprocess.run(["ps", "-p", str(term["pid"])], capture_output=True).returncode == 0
    r.mark("exited", alive=alive)
    return {"successor": y, "terminal": term and term.get("pid"), "terminalAlive": alive}


@scenario
def exit_ctrlc(r):
    """Q12: the terminal exits after the move (ctrl+c twice in the agents view)."""
    return exiting(r, "ctrl-c")


@scenario
def exit_hup(r):
    """Q12: the terminal's process is hung up after the move (its window closed)."""
    return exiting(r, "hup")


@scenario
def stopped_early(r):
    """Q13: the job stopped before any prompt reached the successor; then the return and a prompt typed."""
    r.start()
    y = after_move(r)
    job = r.parked()[1]
    r.dense()
    r.cli("stop", job)
    time.sleep(6.0)
    r.mark("after-stop", successorStatus=r.status(y) if y else None)
    r.rig.keys("Enter")
    time.sleep(5.0)
    r.mark("returned")
    u1 = r.unique("LATER")
    r.type_line(u1)
    time.sleep(10.0)
    r.quiet(2.0)
    r.mark("typed-after-return", text=u1, holders=r.holders_of(u1))
    return {"successor": y, "job": job, "holders": {u1: r.holders_of(u1)}}


# The sheet's own schema (sminos's sheet-model.tsx, INPUT_SCHEMA), which the tool takes once the sheet is on.
ASK = [
    tool("mcp__sminos__AskUserQuestion", ask=[{"question": "Which probe option should the session take?", "header": "Probe",
                                               "options": [{"label": "Alpha", "description": "the first"},
                                                           {"label": "Beta", "description": "the second"}]}]),
]


def sheets(r):
    """Each sheet record under the scratch sminos home: its state, as `sminos sheet show --json` reads it."""
    out = {}
    for d in sorted(glob.glob(os.path.join(r.rig.smh, "sheet", "*", ""))):
        sid = os.path.basename(os.path.dirname(d))
        if sid == "surfaces":
            continue
        try:
            out[sid] = json.load(open(os.path.join(d, "state.json")))
        except (OSError, ValueError) as e:
            out[sid] = "unreadable: %s" % e
    return out


def sminos(r, *args):
    env = dict(r.rig.env)
    cmd = os.path.join(bg.SMINOS, "skills/sminos/scripts/sminos")
    p = subprocess.run(["env", "-i"] + ["%s=%s" % kv for kv in env.items()] + [cmd] + list(args), cwd=r.rig.work,
                       capture_output=True, text=True, timeout=60)
    r.mark("sminos", argv=list(args), code=p.returncode, out=(p.stdout + p.stderr)[-1500:])
    return p


def surface(r):
    """A question sheet's surface, registered as MAWS registers one (`$SMINOS_HOME/sheet/surfaces/<name>.json`, its
    heartbeat kept under 30 s by this process, whose pid it names): without an alive surface sminos asks in the
    terminal and keeps no sheet record."""
    path = os.path.join(r.rig.smh, "sheet", "surfaces", "mawsd.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)

    def beat():
        while not r.stop.is_set():
            stamp = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + ".000Z"
            with open(path + ".tmp", "w") as f:
                json.dump({"v": 1, "name": "mawsd", "pid": os.getpid(), "url": "http://127.0.0.1:9", "reach": "local",
                           "heartbeatAt": stamp}, f)
            os.replace(path + ".tmp", path)
            r.stop.wait(10.0)
    threading.Thread(target=beat, daemon=True).start()


@scenario
def sheet(r):
    """Q14: a sheet question open at the move (the async AskUserQuestion of sminos); which sheet record holds it after,
    and where an answer given on the old record is delivered."""
    r.stub.scripts["ASK"] = ASK
    surface(r)
    r.start()
    r.prompt("RUN-ASK ask the person", seconds=40)
    r.quiet(2.0)
    r.mark("asked", sheets=sheets(r))
    y = after_move(r)
    if y:
        r.stream("new", y)
    time.sleep(3.0)
    r.mark("moved", sheets=sheets(r))
    sminos(r, "sheet", "show", "--session", r.x, "--json")
    sminos(r, "sheet", "answer", "--session", r.x, "q1", "--pick", "Alpha")
    time.sleep(10.0)
    r.quiet(3.0)
    r.mark("answered", sheets=sheets(r))
    if y:
        sminos(r, "sheet", "show", "--session", y, "--json")
        # a turn of the successor's: the boundary at which sminos hands a session its answers
        since = time.time()
        r.deliver(y, 1, "MKSUCC the person's words for the successor")
        r.idle_after(since, y)
        r.quiet(3.0)
        r.mark("prompted-successor", sheets=sheets(r))
    return {"successor": y, "sheets": sheets(r)}


ALLOWS = {"sidecars": SIDECARS_ALLOW, "long": ("Write",)}


# sminos opens a sheet for a terminal session's question only with the setting on and a surface alive (sheet-model.tsx,
# `chooseStart`); MAWS sets the first for the sessions it shows and registers the second.
ENVS = {"sheet": {"SMINOS_QUESTION_SHEET": "1"}}


def run(name):
    r = Recorder(name, allow=ALLOWS.get(name, ()), env=ENVS.get(name))
    try:
        extra = SCENARIOS[name](r) or {}
        path = r.finish(extra)
    finally:
        r.close()
    print(os.path.dirname(path))
    return path


# --- export ----------------------------------------------------------------------------------------------------------
def rewrites(paths):
    """Each machine path the run used, and its neutral name; the working folder's project slug likewise."""
    pairs = []
    work = paths["work"]
    neutral = {"root": "/scratch/run", "work": "/scratch/work", "sminosHome": "/scratch/sminos-home",
               "engine": "/scratch/engine/" + os.path.basename(paths["engine"]), "sminos": "/scratch/sminos-plugin",
               "scratch": "/scratch/rig", "home": "/scratch/home"}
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


def leaks(text, paths):
    host = socket.gethostname()
    names = [host, host.split(".")[0] + ".local"]
    for key in ("ComputerName", "LocalHostName"):
        r = subprocess.run(["scutil", "--get", key], capture_output=True, text=True)
        if r.returncode == 0 and len(r.stdout.strip()) > 2:
            names.append(r.stdout.strip())
    bad = ["/Users/", "/var/folders/", paths["home"]] + names
    user = os.path.basename(paths["home"])
    found = [b for b in bad if b and b in text]
    found += [m for m in re.findall(r'"(?:user|USER|userName|username)"\s*:\s*"([^"]*)"', text) if m == user]
    return found


def export(run_dir, name, report_only=False):
    report = json.load(open(os.path.join(run_dir, "report.json")))
    pairs = rewrites(report["paths"])
    out = os.path.join(FIXTURES, name)
    shutil.rmtree(out, ignore_errors=True)

    def clean(text):
        for a, b in pairs:
            text = text.replace(a, b)
        return text

    def put(rel, text):
        problems = leaks(text, report["paths"])
        if problems:
            raise SystemExit("refused: %s still names %s" % (rel, problems))
        dest = os.path.join(out, rel)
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
    for key in ("timeline", "samples", "stub"):
        body[key] = [ms(dict(e), "t") for e in body[key]]
    body["answers"] = [ms(dict(e), "t", "answered") for e in body["answers"]]
    body["streams"] = {name: dict(s, lines=[ms(dict(l), "t") for l in s["lines"]]) for name, s in body["streams"].items()}
    body["note"] = ("Recorded by spikes/protocol-probe/bg-move/scenarios.py (%s); times are ms after the first move "
                    "(or the run's first step); paths are rewritten to /scratch/." % report["scenario"])
    put("run.json", clean(json.dumps(body, indent=1, ensure_ascii=False)) + "\n")
    collected = os.path.join(run_dir, "collected")
    for dirpath, _, names in ([] if report_only else os.walk(collected)):
        for n in names:
            src = os.path.join(dirpath, n)
            rel = clean(os.path.relpath(src, collected))
            if os.path.islink(src):
                # a link (the background host links a running agent's file into the successor's folder) is kept as
                # a note of where it points
                put(rel + ".symlink.json", clean(json.dumps({"symlink": os.readlink(src)})) + "\n")
                continue
            with open(src, "rb") as f:
                data = f.read()
            try:
                text = data.decode("utf8")
            except UnicodeDecodeError:
                raise SystemExit("refused: %s is not text" % rel)
            put(rel, clean(text))
    print(out)


# The committed fixture sets: (name, scenario, run.json alone). `scenarios.py fixtures [<name>...]` makes each again.
FIXTURE_SETS = [
    ("plain", "plain", False), ("plain-r2", "plain", True), ("plain-r3", "plain", True),
    ("slash", "slash", False),
    ("busy-tool", "busy", False), ("busy-stream", "busy-stream", False), ("busy-stream-r2", "busy-stream", False),
    ("agent", "agent", False),
    ("queued", "queued", False), ("race", "race", False),
    ("sidecars", "sidecars", False),
    ("long", "long", False),
    ("others", "others", False), ("forks", "forks", False),
    ("remove-ctrlx", "remove-ctrlx", False), ("remove-stop", "remove-stop", False),
    ("again", "again", False),
    ("exit-ctrlc", "exit-ctrlc", False), ("exit-hup", "exit-hup", False),
    ("stopped-early", "stopped-early", False),
    ("sheet", "sheet", False),
]


def fixtures(names):
    for name, scen, report_only in FIXTURE_SETS:
        if names and name not in names:
            continue
        export(os.path.dirname(run(scen)), name, report_only)


def main():
    args = sys.argv[1:]
    if not args or args[0] == "list":
        for k, fn in SCENARIOS.items():
            print("%-14s %s" % (k, " ".join(fn.__doc__.split())))
    elif args[0] == "run":
        for name in args[1:]:
            run(name)
    elif args[0] == "fixtures":
        fixtures(args[1:])
    elif args[0] == "export":
        export(args[1], args[2], "--report-only" in args)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
