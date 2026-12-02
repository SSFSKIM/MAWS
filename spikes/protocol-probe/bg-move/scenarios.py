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
question sheet's records), paths rewritten in names and contents, the engine's release as x.y.z; with --report-only, run.json alone.
It refuses to write a file that still names a machine path, the account, the machine or the engine's release.

The environment is bgmove.py's (BGMOVE_ENGINE, BGMOVE_ROOT, BGMOVE_SMINOS), and BGMOVE_SMINOS_OLD: a sminos plugin
from before C8, whose daemon the `sheet-cleanup` set runs as an earlier one.
"""
import glob, json, os, random, re, shutil, socket, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import bgmove as bg  # noqa: E402

FIXTURES = os.path.realpath(os.path.join(HERE, "..", "fixtures", "uxwave", "bg-move"))
DENSE_S = 10.0      # a move delayed by a running turn parks about 6 s after the keypress
DENSE_STEP = 0.05   # the sampler's step inside a dense window; 0.5 s outside it
WATCH_STEP = 0.005  # the watcher's step inside a dense window; 0.1 s outside it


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
    def __init__(self, scenario, allow=(), env=None, terminal=True):
        self.stub = bg.p2.Stub(60, False, 1)
        self.rig = bg.Rig(bg.need("BGMOVE_ENGINE"), self.stub, True, allow=allow, extra_env=env, terminal=terminal)
        self.scenario = scenario
        self.cfg = self.rig.cfg
        self.timeline, self.samples, self.streams, self.answers = [], [], {}, []
        self.t0 = None
        self.dense_until = 0
        self.stop, self.kick, self.kick_watch = threading.Event(), threading.Event(), threading.Event()
        self.x = None
        self.watch = []
        threading.Thread(target=self.sample_loop, daemon=True).start()
        threading.Thread(target=self.watch_loop, daemon=True).start()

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
        """A sample is kept when it differs from the one before; `prev` is the poll before it, so what a sample shows
        first appeared after `prev` and by `t`."""
        last, prev = None, None
        while not self.stop.is_set():
            now = time.time()
            state = self.files()
            if state != last:
                self.samples.append(dict(state, t=now, prev=prev))
                last = state
            prev = now
            self.kick.wait(DENSE_STEP if now < self.dense_until else 0.5)
            self.kick.clear()

    def facts(self, seen):
        """The few facts whose order a move is about, cheap enough to read every few ms: each registry record's
        identity (its session, kind, spare, parked job, job), each job's state naming its session, each transcript's
        existence, and the `continued-in` rows at the end of X's transcript. `seen` keeps a file's last facts when a
        read catches it half-written."""
        out = set()
        for f in glob.glob(os.path.join(self.cfg, "sessions", "*.json")):
            try:
                rec = json.load(open(f))
                fact = "record:%s:%s%s%s%s" % (rec.get("sessionId"), rec.get("kind"), ":spare" if rec.get("spare") else "",
                                                ":parked=%s" % rec["parkedJobId"] if rec.get("parkedJobId") else "",
                                                ":job=%s" % rec["jobId"] if rec.get("jobId") else "")
                seen[f] = fact
            except FileNotFoundError:
                continue
            except (OSError, ValueError):
                fact = seen.get(f)
            if fact:
                out.add(fact)
        for f in glob.glob(os.path.join(self.cfg, "jobs", "*", "state.json")):
            try:
                st = json.load(open(f))
                fact = "job:%s:%s:%s" % (f.split("/")[-2], st.get("sessionId"), st.get("state"))
                seen[f] = fact
            except FileNotFoundError:
                continue
            except (OSError, ValueError):
                fact = seen.get(f)
            if fact:
                out.add(fact)
        for f in glob.glob(os.path.join(self.cfg, "projects", "*", "*.jsonl")):
            sid = os.path.basename(f)[:-6]
            out.add("transcript:%s" % sid)
            if sid == self.x:
                try:
                    with open(f, "rb") as fh:
                        fh.seek(max(0, os.fstat(fh.fileno()).st_size - 16384))
                        tail = fh.read()
                except OSError:
                    continue
                for y in re.findall(rb'"type":"continued-in"[^\n]*?"continuedInSessionId":"([0-9a-f-]{36})"', tail):
                    out.add("continued-in:%s:%s" % (sid, y.decode()))
                    # read after the row was seen: does X's registry record still exist? A positive observation that
                    # the row was on disk while X was still registered (only a record read whole and naming X counts)
                    if self.registered(sid):
                        out.add("continued-in-while-registered:%s:%s" % (sid, y.decode()))
        return out

    def registered(self, sid):
        for f in glob.glob(os.path.join(self.cfg, "sessions", "*.json")):
            try:
                if json.load(open(f)).get("sessionId") == sid:
                    return True
            except (OSError, ValueError):
                pass
        return False

    def watch_loop(self):
        """Each fact's first and last observation, to a few ms inside a dense window: an entry says what appeared and
        what went between the poll `prev` and the poll `t`."""
        last, prev, seen = set(), None, {}
        while not self.stop.is_set():
            now = time.time()
            facts = self.facts(seen)
            if facts != last:
                # `t` is the poll's start and `end` its end: a fact first seen in this poll reached disk by `end`
                self.watch.append({"t": now, "end": time.time(), "prev": prev, "appeared": sorted(facts - last),
                                   "gone": sorted(last - facts)})
                last = facts
            prev = now
            self.kick_watch.wait(WATCH_STEP if now < self.dense_until else 0.1)
            self.kick_watch.clear()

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
        """← in the terminal, or /background typed; the move's moment is the key that makes it (← or Enter)."""
        if how != "left":
            self.rig.keys(how, literal=True)
        self.dense()
        self.mark("move", how=how)
        if self.t0 is None:
            self.t0 = time.time()   # after the mark's screen capture: the instant before the key is sent
        self.rig.keys("Left" if how == "left" else "Enter")

    def dense(self):
        self.dense_until = time.time() + DENSE_S
        self.kick.set()
        self.kick_watch.set()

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
    def debug_turns(self):
        """Each engine process's `[engine] turn` lines, by the session whose bridge it posted to: the terminal's own
        log (debug.log) and each other process's (debug/<id>.txt, CLAUDE_CODE_DEBUG_LOGS_DIR)."""
        out = {}
        for f in [self.rig.debug] + sorted(glob.glob(os.path.join(self.rig.root, "debug", "*.txt"))):
            try:
                text = open(f, encoding="utf8", errors="replace").read()
            except OSError:
                continue
            turns = re.findall(r"^(\S+) \[DEBUG\] \[engine\] (turn \d+ (?:start|end).*)$", text, re.M)
            if not turns:
                continue
            owner = re.search(r"/bridge/([0-9a-f-]{36})\.sock", text)
            out[os.path.basename(f)] = {"session": owner.group(1) if owner else None,
                                        "turns": [{"at": at, "line": line} for at, line in turns]}
        return out

    def finish(self, extra=None):
        self.mark("end")
        # each watched bridge's /status at the end (an exited terminal's bridge answers nothing: its error is kept)
        statuses = {name: {"sid": v["sid"], "status": self.status(v["sid"])} for name, v in self.streams.items()}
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
                      "sminos": bg.SMINOS, "scratch": bg.P, "home": os.path.expanduser("~"),
                      "sminosOld": os.environ.get("BGMOVE_SMINOS_OLD")},
            "t0": self.t0, "old": self.x,
            "timeline": self.timeline, "samples": self.samples, "watch": self.watch, "answers": self.answers,
            "statuses": statuses, "debugTurns": self.debug_turns(),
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


def iso(stamp):
    import datetime
    return datetime.datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc).timestamp()


def turns_open(turns):
    """The turn numbers a process's debug log shows started and not yet ended."""
    open_ = []
    for t in turns:
        m = re.match(r"turn (\d+) (start|end)", t["line"])
        if m and m.group(2) == "start":
            open_.append(m.group(1))
        elif m and m.group(1) in open_:
            open_.remove(m.group(1))
    return open_


def completion(r, moved_at, y, seconds=90):
    """The stated point of completion of spec M0's question 4: the turn running at the move has ended in the debug log
    of the terminal's process (its last turn begun before the move, and that turn's end), no turn the worker's process
    began is still open in its log, and then five seconds pass with no write to either transcript; the logs are read
    again after the quiet, so a turn begun during it starts the wait over. Marked `completion` with `proven` and the
    lines it rests on; on a timeout `proven` is false and the run's findings may not settle on it."""
    end = time.time() + seconds
    while time.time() < end:
        logs = r.debug_turns()
        term = logs.get(os.path.basename(r.rig.debug), {"turns": []})["turns"]
        before = [t for t in term if iso(t["at"]) < moved_at and re.match(r"turn \d+ start", t["line"])]
        running = re.match(r"turn (\d+)", before[-1]["line"]).group(1) if before else None
        x_end = next((t for t in term if running and t["line"].startswith("turn %s end" % running)), None)
        worker = next((v for v in logs.values() if y and v["session"] == y), {"turns": []})["turns"]
        if x_end and not turns_open(worker):
            quiet = r.quiet(5.0, limit=max(1.0, end - time.time()))
            after = r.debug_turns()
            worker_after = next((v for v in after.values() if y and v["session"] == y), {"turns": []})["turns"]
            if quiet and len(worker_after) == len(worker):
                r.mark("completion", proven=True, terminalEnd=x_end, workerTurns=worker)
                return True
            continue
        time.sleep(0.3)
    r.mark("completion", proven=False, terminalTurns=r.debug_turns().get(os.path.basename(r.rig.debug)),
           workerTurns=next((v for v in r.debug_turns().values() if y and v["session"] == y), None))
    return False


def busy_move(r, prompt, wait_s):
    """A turn started by `prompt` and running at the move, judged at the stated point of completion (`completion`);
    then a prompt to the successor."""
    r.start()
    since = time.time()
    r.type_line(prompt)
    r.wait(lambda: any(e.get("ev") == "turn.start" and e.get("at", 0) / 1000 >= since for e in r.events()), 10)
    time.sleep(wait_s)
    if r.stub.streaming:
        # the reply's first part was sent this long before the move; the rest is held back
        r.mark("streaming", sentBefore=round(time.time() - r.stub.streaming[-1], 3))
    moved_at = time.time()
    y = after_move(r)
    if y:
        r.stream("new", y)
    completion(r, moved_at, y)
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
def busy_wait(r):
    """Q4: a turn waiting on the model at the move: the stub answers after 8 s, sending nothing before."""
    return busy_move(r, "SLOW 8", 2.5)


@scenario
def busy_stream(r):
    """Q4: a reply being streamed at the move: the stub sends its first part, holds the rest back for 8 s."""
    return busy_move(r, "STREAM 8", 2.5)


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


# --- the question sheet across a move ---------------------------------------------------------------------------------
# Q14 recorded what a move did to a sheet on sminos 1.71.1. The question sheet's C8 (MAWS's
# docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M5; findings-qsheet-c8.txt) records it
# under the sminos that follows a moved conversation (BGMOVE_SMINOS at its merge commit): the successor adopts the
# record, an answer under either address reaches it once, the old process is fenced, and the levers below hold a
# transition back or make a search fail. Each lever is a file in the scratch, never a switch in sminos, and a scenario
# records the state its lever made (the probe's `waits`, a held key) before what follows is read as its consequence.
SHEET_TOOL = "mcp__sminos__AskUserQuestion"
MOVED_HEAD = "[sheet v1] Your question sheet, after this conversation moved to a new session."   # the adoption's context
UNBOUND = "sheet: no session is bound in this process: nothing is drained or handed over from here"


def question(text, header, *labels):
    return {"question": text, "header": header, "options": [{"label": l, "description": "the option %s" % l} for l in labels]}


Q1 = question("Which probe option should the session take?", "Probe", "Alpha", "Beta")
Q2 = question("Which second probe option should the session take?", "Second", "Gamma", "Delta")
Q4 = question("Which fourth probe option should the session take?", "Fourth", "Eta", "Theta")
QY = question("Which option should the successor take?", "Successor", "Epsilon", "Zeta")


def asking(*questions):
    """A script that calls the sheet's tool once in the run with `questions` (the sheet's own schema, sminos's
    sheet-model.tsx INPUT_SCHEMA), and says it asked already where a later request repeats the prompt that ran it: a
    successor's request carries the copied prompt, which must not ask again."""
    fired = []

    def step():
        if fired:
            return {"type": "text", "text": "asked already"}
        fired.append(True)
        return tool(SHEET_TOOL, ask=list(questions))
    return [step]


# Kept for the 1.71.1 recording's reader: the one question Q14 asked.
ASK = asking(Q1)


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


def sminos(r, *args, stdin=None, plugin=None):
    env = dict(r.rig.env)
    cmd = os.path.join(plugin or bg.SMINOS, "skills/sminos/scripts/sminos")
    p = subprocess.run(["env", "-i"] + ["%s=%s" % kv for kv in env.items()] + [cmd] + list(args), cwd=r.rig.work,
                       input=stdin, capture_output=True, text=True, timeout=60)
    r.mark("sminos", argv=list(args), code=p.returncode, out=(p.stdout + p.stderr)[-1500:])
    return p


class Surface:
    """A question sheet's surface, registered as MAWS registers one (`$SMINOS_HOME/sheet/surfaces/<name>.json`, its
    heartbeat kept under 30 s by this process, whose pid it names): without an alive surface sminos asks in the
    terminal and keeps no sheet record. Beside it, `<name>.keepers` holds the same pid: this surface reads a record's
    keeper (C8's N27), written before the registration. The marker lever: `take()` removes the marker while the
    registration stays alive, so a move's transitions wait on it; `give()` puts it back; `stop()` ends the
    registration and the marker, as a surface's own stop does."""

    def __init__(self, r, name="mawsd"):
        self.r, self.stopped = r, threading.Event()
        self.path = os.path.join(r.rig.smh, "sheet", "surfaces", name + ".json")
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
        self.r.mark("surface-stopped")


def surface(r):
    return Surface(r)


def perl_shim(root):
    """The failing `perl` lever: a script named `perl` first on the engine's PATH, which exits 2 while the flag file
    beside it exists and runs the real one otherwise; the module's landing search is one perl program, so with the
    flag the search fails (exit 2) and nothing it would settle is settled. Returns (the PATH, the flag's path)."""
    real = shutil.which("perl", path=os.environ["PATH"])
    shim = os.path.join(root, "perl-shim-%d" % int(time.time() * 1000))
    os.makedirs(shim)
    with open(os.path.join(shim, "perl"), "w") as f:
        f.write('#!/bin/sh\n[ -e "%s/fails" ] && exit 2\nexec %s "$@"\n' % (shim, real))
    os.chmod(os.path.join(shim, "perl"), 0o755)
    path = ":".join(p for p in os.environ["PATH"].split(":") if "cmux" not in p)
    return shim + ":" + path, os.path.join(shim, "fails")


def perl_fails(r, on):
    if on:
        open(r.perl_flag, "w").close()
    elif os.path.exists(r.perl_flag):
        os.unlink(r.perl_flag)
    r.mark("perl", fails=on)


def unfenced(r, sid):
    """The receipt lever: `fence` taken out of a session's start receipt, so it reads as the receipt of a module before
    this sminos's (N8) while its process runs; the receipt as it reads after."""
    path = os.path.join(r.rig.smh, "sheet", ".staging", sid, ".start-receipt.json")
    receipt = json.load(open(path))
    receipt.pop("fence", None)
    with open(path + ".tmp", "w") as f:
        json.dump(receipt, f)
    os.replace(path + ".tmp", path)
    after = json.load(open(path))
    r.mark("receipt", session=sid, fence="fence" in after)
    return after


def show(r, sid):
    p = sminos(r, "sheet", "show", "--session", sid, "--json")
    try:
        return json.loads(p.stdout) if p.returncode == 0 else {"exit": p.returncode, "err": p.stderr.strip()[-300:]}
    except ValueError:
        return {"exit": p.returncode, "out": p.stdout[-300:]}


def probe(r, sid):
    """The probe a successor's module makes, asking for a move (`--move`, no wait): its role and the move's `due` and
    `waits`, read without the lock."""
    p = sminos(r, "sheet", "probe", "--session", sid, "--move")
    try:
        return json.loads(p.stdout)
    except ValueError:
        return {"exit": p.returncode, "err": p.stderr.strip()[-300:]}


def answer(r, sid, handle, pick):
    """`sminos sheet answer` under an address: its key and state (the door's verdict, `queued` where none came)."""
    p = sminos(r, "sheet", "answer", "--session", sid, handle, "--pick", pick)
    try:
        res = json.loads(p.stdout)["results"][0]
        return res["key"], res
    except (ValueError, KeyError, IndexError):
        return None, {"exit": p.returncode, "err": (p.stdout + p.stderr).strip()[-300:]}


RIG_KEYS = iter(range(1, 1 << 30))


def rig_key():
    """A line's key of the rig's own, known before the put: a counter, unique in a pass (a random hex string here
    reads to the repository's secret scan as a credential)."""
    return "rig-line-%d" % next(RIG_KEYS)


def put(r, sid, qid, pick, *extra, wait=True):
    """A line put through the door under an address with a key of the rig's own, known before the put: its exit
    and what the door printed."""
    key = rig_key()
    line = {"v": 1, "key": key, "kind": "answer", "id": qid, "revision": 1, "picks": [pick], "by": "cli"}
    args = ["sheet", "put", "--session", sid] + ([] if wait else ["--no-wait"]) + list(extra)
    p = sminos(r, *args, stdin=json.dumps(line) + "\n")
    try:
        out = json.loads(p.stdout)
    except ValueError:
        out = None
    return key, {"exit": p.returncode, "out": out, "err": p.stderr.strip()[-300:]}


def record_files(r):
    """What sheet/ holds beside the records: the pointers (.keepers/<session>: the storage session it names), the
    fallback's evidence (.today/<session>), and each record's .incarnation."""
    root = os.path.join(r.rig.smh, "sheet")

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
    return {"pointers": pointers, "today": listing(".today"), "incarnations": incarnations,
            "records": sorted(n for n in listing("") if re.fullmatch(r"[0-9a-f-]{36}", n))}


def transcripts_of(r):
    """Every transcript under the scratch config's projects/: a session's by its id, a subagent's as
    <session>/<agent> (a link the background host makes to another session's agent file is not read twice)."""
    out = {}
    for f in glob.glob(os.path.join(r.cfg, "projects", "*", "*.jsonl")):
        out[os.path.basename(f)[:-6]] = f
    for f in glob.glob(os.path.join(r.cfg, "projects", "*", "*", "subagents", "*.jsonl")):
        if not os.path.islink(f):
            out["%s/%s" % (f.split("/")[-3], os.path.basename(f)[:-6])] = f
    return out


def row_kind(row):
    """How a row holding a key came: the plugin's own prompt (the idle route), a hook's context (the result and prompt
    routes: tool.call, prompt.submit), or its type."""
    origin = row.get("origin") if isinstance(row.get("origin"), dict) else {}
    if row.get("type") == "user" and origin.get("kind") == "plugin":
        return "plugin"
    att = row.get("attachment") if isinstance(row.get("attachment"), dict) else {}
    if att.get("type") == "hook_additional_context":
        return att.get("hookName") or "hook"
    return row.get("type")


def carrying(r, *needles):
    """Each transcript's lines that hold each needle (a key, or a text such as the adoption's context head): the
    transcript, the line's place, its uuid, how it came (row_kind), and whether it is past the transcript's own
    `continued-in` row."""
    out = {n: [] for n in needles}
    for name, path in sorted(transcripts_of(r).items()):
        try:
            lines = open(path, encoding="utf8", errors="replace").read().split("\n")
        except OSError:
            continue
        seam = next((i for i, l in enumerate(lines) if '"type":"continued-in"' in l), None)
        for i, line in enumerate(lines):
            hits = [n for n in needles if n in line]
            if not hits:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                row = {}
            for n in hits:
                out[n].append({"transcript": name, "line": i, "uuid": row.get("uuid"), "kind": row_kind(row),
                               "pastRow": seam is not None and i > seam})
    return out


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


class Watch:
    """A record's state.json read every 20 ms in a thread from `start()`: each distinct (seq, keeper, keeperGen,
    inbox offset, the watched keys' verdicts and pending) kept with its time, so the moment the record first names
    a keeper, and what it held before, are observations to the poll."""

    def __init__(self, r, storage, keys=()):
        self.r, self.storage, self.keys = r, storage, list(keys)
        self.seen, self.halt = [], threading.Event()

    def start(self):
        threading.Thread(target=self.loop, daemon=True).start()
        return self

    def loop(self):
        path = os.path.join(self.r.rig.smh, "sheet", self.storage, "state.json")
        last = None
        while not self.halt.is_set():
            try:
                st = json.load(open(path))
                fact = {"seq": st.get("seq"), "keeper": st.get("keeper"), "keeperGen": st.get("keeperGen"),
                        "offset": (st.get("inbox") or {}).get("offset"),
                        "verdicts": {k: (st.get("verdicts") or {}).get(k, {}).get("verdict") for k in self.keys},
                        "pending": [p.get("key") for p in st.get("pending") or []],
                        "held": [p.get("key") for p in st.get("pending") or [] if p.get("seam")]}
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
        t0 = self.r.t0 or 0
        return [dict(s, t=round((s["t"] - t0) * 1000)) for s in self.seen]


def landed(r, sid, key, since, seconds=60):
    """When `key` is first in `sid`'s transcript, waited for: ms after `since`, or None."""
    end = time.time() + seconds
    while time.time() < end:
        for path in glob.glob(os.path.join(r.cfg, "projects", "*", sid + ".jsonl")):
            try:
                if key in open(path, encoding="utf8", errors="replace").read():
                    return round((time.time() - since) * 1000)
            except OSError:
                pass
        time.sleep(0.05)
    return None


def asked(r, *questions, prompt="RUN-ASK ask the person"):
    """The session asks `questions` on its sheet; the record's state after."""
    r.stub.scripts["ASK"] = asking(*questions)
    r.prompt(prompt, seconds=40)
    r.quiet(2.0)
    r.mark("asked", sheets=sheets(r))


def witness(r, sid):
    """The record's identity minted (`sminos sheet witness`, as a /clear's witness mints it: a fresh record has none),
    so that its `.incarnation` before the move can be held against the one after."""
    sminos(r, "sheet", "witness", "--session", sid)
    return record_files(r)["incarnations"].get(sid)


def moved(r, how="left", keys=(), adopts=True):
    """The move, with the record watched from just before the key: (Y, the first state that names Y, the watch).
    With a lever holding the adoption back (`adopts` false), nothing is waited for."""
    w = Watch(r, r.x, keys).start()
    y = after_move(r, how)
    if y:
        r.stream("new", y)
    if not adopts:
        return y, None, w
    first = w.keeper(30)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    return y, first, w


def settled(r, what, **details):
    """A mark of everything the clauses read: the records, the files beside them, and the module's lines so far."""
    r.mark(what, sheets=sheets(r), files=record_files(r), **details)


def sheet_extra(r, y, watches=(), keys=(), **more):
    """What every sheet set's run.json adds: the successor, the records and the files beside them, each transcript's
    lines holding a key or the adoption's context, the module's `sheet:` lines, and each watch's states."""
    out = {"successor": y, "sheets": sheets(r), "files": record_files(r),
           "carrying": carrying(r, MOVED_HEAD, *[k for k in keys if k]), "sheetLines": sheet_lines(r),
           "watches": {name: w.stop() for name, w in watches}}
    out.update(more)
    return out


def sheet_move(r, how="left", at="x"):
    """H1, H2, H3: X asks q1; the move; Y's start adopts X's record (one record, under X's directory, its session and
    .incarnation as before, naming Y keeper at generation 1, Y's pointer naming it, no directory of Y's); `show` under
    either address; an answer under X's address (Y's with at="y") reaches Y's transcript once; with at="y", a second
    line put right after it ends the same way."""
    surface(r)
    r.start()
    if at == "y":
        asked(r, Q1, Q2)
    else:
        asked(r, Q1)
    x = r.x
    before = witness(r, x)
    y, first, w = moved(r, how)
    time.sleep(1.0)
    settled(r, "adopted", incarnationBefore=before)
    shown = {"x": show(r, x), "y": show(r, y)}
    since = time.time()
    key, res = answer(r, y if at == "y" else x, "q1", "Alpha")
    keys = [key]
    took = {"q1": landed(r, y, key, since) if key else None}
    if at == "y":
        since2 = time.time()
        key2, res2 = put(r, y, "q2", "Gamma")
        keys.append(key2)
        took["q2"] = landed(r, y, key2, since2)
    r.quiet(3.0)
    settled(r, "answered", keys=keys, answerToLine=took)
    # a turn of the successor's, as Q14 recorded one
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(3.0)
    settled(r, "prompted-successor")
    return sheet_extra(r, y, [("x", w)], keys, shown=shown, answered=res, answerToLine=took)


@scenario
def sheet(r, how="left"):
    """Q14 and C8's H1, H2, H3 (←): a sheet question open at the move; the successor adopts X's record; an answer
    under X's address reaches Y's transcript once."""
    return sheet_move(r, how)


@scenario
def sheet_slash(r):
    """Q14 and C8's H1, H2, H3 with /background in place of ←: the terminal exits at the move."""
    return sheet_move(r, "/background")


@scenario
def sheet_under_y(r):
    """C8's H3 under Y's address: X asks q1 and q2; ←; q1 answered under Y's address, then a line for q2 put under
    Y's address right after; each reaches Y's transcript once."""
    return sheet_move(r, "left", at="y")


@scenario
def sheet_parked(r):
    """C8's H4: a line put under X's address half a second after ←, before Y adopts: X's parked module reads that no
    session is bound and drains nothing (its debug line, and the record unchanged until Y's start applies the line);
    no prompt of X's in any transcript; the line reaches Y once."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    key = rig_key()
    w = Watch(r, x, [key]).start()
    line = {"v": 1, "key": key, "kind": "answer", "id": "q1", "revision": 1, "picks": ["Alpha"], "by": "cli"}
    out = {}

    def door():
        time.sleep(max(0.0, r.t0 + 0.5 - time.time()))
        out["at"] = round((time.time() - r.t0) * 1000)
        p = sminos(r, "sheet", "put", "--session", x, stdin=json.dumps(line) + "\n")
        out.update(exit=p.returncode, printed=p.stdout.strip()[-400:], answered=round((time.time() - r.t0) * 1000))
    r.move("left")
    t = threading.Thread(target=door, daemon=True)
    t.start()
    y = r.successor()
    first = w.keeper(30)
    r.mark("keeper", ms=first and round((first["t"] - r.t0) * 1000))
    t.join(30)
    r.bridge_moved()
    if y:
        r.stream("new", y)
    time.sleep(8.0)
    settled(r, "adopted", put=out, carryingKey=carrying(r, key)[key])
    took = next_turn(r, y, key, "MKAFTERPARK the person's words after the move")
    settled(r, "answered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], [key], put=out, key=key)


def next_turn(r, y, key, words, seq=1):
    """A turn of Y's that runs a tool (the stub's Bash sleep of 1 s), started by a prompt through Y's bridge as a
    desk's send is: a line the adoption's (or a start's) drain accepted wakes no idle turn, and goes by the first route
    a turn opens. The bridge's prompt is the plugin's own, which raises no prompt hook, so the route is the tool's
    result. When the key is in Y's transcript: ms after the prompt."""
    since = time.time()
    r.deliver(y, seq, "BUSY 1 " + words)
    r.idle_after(since, y)
    took = landed(r, y, key, since, 30)
    r.quiet(3.0)
    return took


@scenario
def sheet_busy(r):
    """C8's H5: X asks q1; a turn runs a tool (the stub's Bash sleep of 8 s); q1 answered under X's address while it
    runs; ← during the tool (the move waits for it). The envelope X hands the engine at the tool's end is in X's
    transcript before the row, and Y, which copies it, never sends it again."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    since = time.time()
    r.type_line("BUSY 8")
    r.wait(lambda: any(e.get("ev") == "turn.start" and e.get("at", 0) / 1000 >= since for e in r.events()), 10)
    time.sleep(1.0)
    key, res = answer(r, x, "q1", "Alpha")
    time.sleep(max(0.0, since + 3.5 - time.time()))
    moved_at = time.time()
    y, first, w = moved(r, "left", [key])
    completion(r, moved_at, y)
    r.quiet(3.0)
    settled(r, "answered", key=key)
    return sheet_extra(r, y, [("x", w)], [key], answered=res, key=key)


@scenario
def sheet_fork(r):
    """C8's H18: /fork of a session with a question open. The fork's start looks for a move (a record near it), waits
    for a row that never comes, and starts empty; X's record and keeper are as they were, through the fork's passes
    (5, 15 and 60 s). How long the fork's start took."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    w = Watch(r, x).start()
    r.dense()
    r.mark("fork")
    r.t0 = time.time()
    r.type_line("/fork")
    time.sleep(8.0)
    jobs = {k: v.get("sessionId") for k, v in r.files()["jobs"].items() if isinstance(v, dict)}
    settled(r, "forked", jobs=jobs)
    r.prompt("MKAFTERFORK hello in the terminal after /fork")
    time.sleep(max(0.0, r.t0 + 70 - time.time()))
    r.quiet(2.0)
    settled(r, "passes-over")
    fork = next(iter(jobs.values()), None)
    return sheet_extra(r, None, [("x", w)], fork=fork)


@scenario
def sheet_chain(r):
    """C8's N1 and H19: whether the engine makes a second move of a moved conversation. X asks q1 to q4; Y adopts
    X's record by ←, and q1 answered under X's address reaches it. Then the two forms the engine was not seen to try:
    (1) the return, and /background typed with the terminal a client of Y; (2) Y stopped, X's transcript deleted, Y
    resumed in a second terminal, and ← in it. Which writes a `continued-in` row in Y's transcript; where one does
    (naming Z): Z's start finds the move with X's transcript gone and adopts at generation 2, an answer under X's, Y's
    and Z's address each reaches Z once, and Y resumed again (its second terminal ended) takes today's tool."""
    r.stub.scripts["ASK"] = asking(Q1, Q2, QY, Q4)
    surface(r)
    r.start()
    r.prompt("RUN-ASK ask the person", seconds=40)
    r.quiet(2.0)
    x = r.x
    y, first, w = moved(r, "left")
    k1, a1 = answer(r, x, "q1", "Alpha")
    landed(r, y, k1, time.time())
    r.quiet(3.0)
    settled(r, "adopted")
    rows = lambda: (r.files()["transcripts"].get(y) or {}).get("continuedIn") or []
    # (1) the return, then /background typed in the terminal, now a client of Y
    r.mark("return")
    r.rig.keys("Enter")
    time.sleep(5.0)
    r.prompt("MKRETURNED hello after the return")
    r.dense()
    r.mark("background-after-return")
    r.rig.keys("/background", literal=True)
    r.rig.keys("Enter")
    time.sleep(10.0)
    r.quiet(2.0)
    form1 = {"rowsInY": rows(), "registered": r.registered(y), "holders": r.holders_of("MKRETURNED")}
    settled(r, "form-1", **form1)
    # (2) Y stopped, X's transcript deleted (Z must find the move without it), Y resumed in a terminal of its own, ←
    r.cli("stop", y[:8])
    r.wait(lambda: not r.registered(y), 20)
    for f in glob.glob(os.path.join(r.cfg, "projects", "*", x + ".jsonl")):
        os.unlink(f)
    choice = resumed(r, "second", y)
    prompt_in(r, "second", "MKSECOND hello in the second terminal")
    r.dense()
    r.mark("left-in-second", screen2=screen_of(r, "second"))
    keys_to(r, "second", "Left")
    z = r.wait(lambda: (rows() or [None])[-1], 15)
    time.sleep(5.0)
    form2 = {"rowsInY": rows(), "successor": z, "choice": choice, "screen2": screen_of(r, "second")}
    settled(r, "form-2", **form2)
    keys = [k1]
    if z:
        r.wait(lambda: next((st for st in w.seen if st.get("keeper") == z), None), 30)
        settled(r, "kept-by-z", state=next((st for st in w.seen if st.get("keeper") == z), None))
        for addr, qid, pick in ((x, "q2", "Gamma"), (y, "q3", "Epsilon"), (z, "q4", "Eta")):
            key, _ = answer(r, addr, qid, pick)
            keys.append(key)
            landed(r, z, key, time.time(), 30)
        r.quiet(3.0)
        settled(r, "answered-in-z", keys=keys, probeY=probe(r, y))
        subprocess.run(r.rig.tmux + ["kill-session", "-t", "second"], capture_output=True)
        r.wait(lambda: not r.registered(y), 20)
        again = resumed(r, "third", y)
        settled(r, "y-resumed", choice=again, yRecord=os.path.isdir(os.path.join(r.rig.smh, "sheet", y)))
    return sheet_extra(r, y, [("x", w)], keys, forms={"backgroundAfterReturn": form1, "leftInSecond": form2},
                       third=z)


def terminal(r, name, *args):
    """Another engine terminal in the rig's tmux server, started as the rig starts its own: the same environment and
    plugins, `args` after them, its debug log debug-<name>.log beside the run's."""
    import shlex
    envs = " ".join("%s=%s" % (k, shlex.quote(v)) for k, v in r.rig.env.items())
    debug = os.path.join(r.rig.root, "debug-%s.log" % name)
    # the shell outlives the engine a moment, so an engine that exits at once leaves its last words on the screen
    inner = "cd %s && env -i %s %s %s %s --debug-file %s; echo engine exited $?; sleep 30" % (
        shlex.quote(r.rig.work), envs, shlex.quote(r.rig.engine), r.rig.argv_tail, " ".join(shlex.quote(a) for a in args),
        shlex.quote(debug))
    subprocess.run(r.rig.tmux + ["new-session", "-d", "-s", name, "-x", "160", "-y", "45",
                                 "/bin/bash --noprofile --norc -c %s" % shlex.quote(inner)], check=True)
    r.mark("terminal", name=name, args=list(args))


def keys_to(r, name, *ks, literal=False):
    for k in ks:
        subprocess.run(r.rig.tmux + ["send-keys", "-t", name] + (["-l"] if literal else []) + [k], capture_output=True)
        time.sleep(0.3)


def prompt_in(r, name, text, seconds=30):
    since = time.time()
    keys_to(r, name, text, literal=True)
    keys_to(r, name, "Enter")
    done = r.idle_after(since, None, seconds)
    r.mark("prompted", terminal=name, text=text, idle=bool(done))


def screen_of(r, name):
    out = subprocess.run(r.rig.tmux + ["capture-pane", "-p", "-t", name], capture_output=True, text=True).stdout
    return [l.rstrip() for l in out.rstrip().splitlines() if l.strip()][-14:]


def dismiss(r, sid, qid):
    """`sminos sheet dismiss` under an address: a dismissal is an outcome that opens no route by itself (only an
    answer wakes the idle one), so it stays pending until a turn's route carries it, or a move finds it pending."""
    p = sminos(r, "sheet", "dismiss", "--session", sid, qid)
    try:
        res = json.loads(p.stdout)["results"][0]
        return res["key"], res
    except (ValueError, KeyError, IndexError):
        return None, {"exit": p.returncode, "err": (p.stdout + p.stderr).strip()[-300:]}


def end_terminal(r):
    """X's terminal ended (SIGHUP, as a closed window sends): its process gone, and with it its registry record."""
    rec, _ = r.parked()
    pid = (rec or {}).get("pid")
    if pid:
        try:
            os.kill(pid, 1)
        except OSError:
            pass
    r.wait(lambda: not r.registered(r.x), 20)
    r.mark("terminal-ended", pid=pid, gone=not r.registered(r.x))


def waits_seen(r, y, seconds=20):
    """Y's module saying a move waits, and the probe's `waits` read beside it: the lever's state, read before what
    follows is credited to it."""
    r.wait(lambda: lines_of(r, y, "waits: "), seconds)
    got = probe(r, y)
    r.mark("waits", probe=got, lines=lines_of(r, y, "waits: "))
    return got


def resumed(r, name, sid, seconds=40):
    """`sid` resumed in a terminal of its own (`claude --resume <sid>`): its start's `sheet:` lines once its choice is
    made."""
    since = time.time()
    terminal(r, name, "--resume", sid)
    r.wait(lambda: any(e.get("ev") == "session.start" and e.get("sid") == sid and e.get("at", 0) / 1000 >= since
                       for e in r.events()), seconds)
    got = r.wait(lambda: [l for l in sheet_lines(r).get("debug-%s.log" % name, {}).get("lines", [])
                          if re.match(r"sheet: (sheet|today|none)\b", l["line"])], seconds)
    r.mark("resumed", terminal=name, session=sid, choice=got and got[0]["line"])
    return got


@scenario
def sheet_waits(r):
    """C8's H6 and H7. X asks q1 and q2 and q2 is dismissed (an outcome pending at the move: a dismissal wakes no route);
    the receipt lever (`fence` taken out of X's start receipt while its terminal lives) makes Y's adoption wait; q1
    answered under X's address while it waits (X's parked module drains nothing; the line stays queued); the failing
    perl set, then X's terminal ended: Y adopts at its next pass, q1's answer reaches Y once, and the dismissal, held at
    the seam, is in no envelope while the search fails; with perl working again, the seam's retry settles it and Y's
    next turn carries it once."""
    surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    settled(r, "dismissed", key=k2, door=d2)
    receipt = unfenced(r, x)
    y, first, w = moved(r, "left", [k2], adopts=False)
    lever = waits_seen(r, y)
    k1, a1 = answer(r, x, "q1", "Alpha")
    w.keys.append(k1)
    time.sleep(2.0)
    settled(r, "answered-while-waiting", key=k1, door=a1)
    perl_fails(r, True)
    end_terminal(r)
    first = w.keeper(150)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    held = r.wait(lambda: lines_of(r, y, "before the move exited 2"), 30)
    settled(r, "held", shown=show(r, y), searchFailed=held)
    took = next_turn(r, y, k1, "MKWHILEHELD the person's words while a key is held")
    settled(r, "still-held", q1InY=took, carryingHeld=carrying(r, k2)[k2])
    # perl works again before the seam's one retry, 30 s after the failed search (N4)
    perl_fails(r, False)
    cleared = r.wait(lambda: next((s for s in w.seen if s.get("keeper") and k2 in s.get("pending", [])
                                   and k2 not in s.get("held", [])), None), 45)
    r.mark("cleared", state=cleared and {k: v for k, v in cleared.items() if k != "t"},
           ms=cleared and round((cleared["t"] - r.t0) * 1000))
    took = next_turn(r, y, k2, "MKAFTERHELD the person's words after the hold", 2)
    settled(r, "delivered", heldInY=took)
    return sheet_extra(r, y, [("x", w)], [k1, k2], receipt=receipt, lever=lever, dismissed=k2, answered=k1)


SUB_ASK = {"ask": [Q1, Q2]}
AGENT = [tool("Agent", description="probe sub", prompt="PROBE-SUB sheet ask the person", subagent_type="general-purpose",
              run_in_background=True)]


@scenario
def sheet_agent(r):
    """C8's H8: a background agent asks q1 and q2 on the sheet and then waits on the model (the stub holds its
    request); q1 answered under X's address before the move, so X's send to the agent is outstanding at it; ←; Y adopts
    (the agent goes on in Y under its id); q2 answered under Y's address after the adoption; the stub lets the agent
    finish. Where each answer is: q2's in the agent's transcript once; q1's, sent by X's module and taken by the engine
    as delivered while the agent's request waited, in no transcript (the agent's request is cut at the move and goes on
    in Y without it)."""
    r.stub.sub_sheet = SUB_ASK
    r.stub.scripts["AGENT"] = AGENT
    surface(r)
    r.start()
    r.prompt("RUN-AGENT start the agent", seconds=40)
    asked_by = r.wait(lambda: next((s for s in sheets(r).values() if isinstance(s, dict) and len(s.get("questions") or []) >= 2), None), 30)
    r.quiet(2.0)
    settled(r, "agent-asked", questions=asked_by and [(q.get("id"), q.get("asker")) for q in asked_by["questions"]])
    x = r.x
    k1, a1 = answer(r, x, "q1", "Alpha")
    time.sleep(1.5)
    settled(r, "answered-before", key=k1, door=a1)
    y, first, w = moved(r, "left", [k1])
    time.sleep(3.0)
    settled(r, "adopted")
    k2, a2 = answer(r, y, "q2", "Gamma")
    w.keys.append(k2)
    time.sleep(3.0)
    settled(r, "answered-after", key=k2, door=a2)
    r.mark("agent-release")
    r.stub.release.set()
    time.sleep(10.0)
    r.quiet(5.0)
    landed(r, y, k1, time.time(), 30)
    r.quiet(3.0)
    settled(r, "released")
    return sheet_extra(r, y, [("x", w)], [k1, k2], before=k1, after=k2)


@scenario
def sheet_resumed(r):
    """C8's H9 after an adoption: Y adopts by ←; X's terminal ended; X resumed in a terminal of its own takes today's
    tool and makes no record; a line put under X's address lands in the one record and reaches Y, the keeper still Y."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    y, first, w = moved(r, "left")
    time.sleep(2.0)
    end_terminal(r)
    choice = resumed(r, "resumed", x)
    settled(r, "x-resumed", choice=choice)
    since = time.time()
    key, res = answer(r, x, "q1", "Alpha")
    took = landed(r, y, key, since) if key else None
    r.quiet(3.0)
    settled(r, "answered", key=key, door=res, keyInY=took)
    return sheet_extra(r, y, [("x", w)], [key], answered=key)


@scenario
def sheet_resumed_early(r):
    """C8's H9 before any adoption: the marker lever holds Y's adoption back; X's terminal ended and X resumed: X takes
    today's tool (its own transcript ends in a row naming Y) and delivers nothing (a line put under X's address stays
    queued); the marker put back, Y adopts at its next pass and delivers the line once."""
    s = surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    s.take()
    y, first, w = moved(r, "left", adopts=False)
    lever = waits_seen(r, y)
    end_terminal(r)
    choice = resumed(r, "resumed", x)
    key, res = answer(r, x, "q1", "Alpha")
    w.keys.append(key)
    time.sleep(8.0)
    settled(r, "answered-before-adoption", key=key, door=res, choice=choice, carryingKey=carrying(r, key)[key])
    s.give()
    first = w.keeper(90)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    time.sleep(5.0)
    settled(r, "adopted-late", carryingKey=carrying(r, key)[key])
    took = next_turn(r, y, key, "MKAFTERADOPT the person's words after the adoption")
    settled(r, "delivered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], [key], lever=lever, answered=key)


@scenario
def sheet_wake(r):
    """C8's H10: Y adopts by ←. A line for q1 put under Y's address with the nudge dropped (`put --no-wait`) is
    delivered by Y's own check. Y stopped (`claude stop`); a line for q2 put while it is stopped; the return starts Y
    again: the line is accepted at Y's start and starts no idle turn; a prompt to Y carries it once."""
    surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    y, first, w = moved(r, "left")
    time.sleep(3.0)
    since = time.time()
    k1, p1 = put(r, y, "q1", "Alpha", wait=False)
    took = landed(r, y, k1, since, 30)
    r.quiet(3.0)
    settled(r, "checked", key=k1, door=p1, keyInY=took)
    job = r.parked()[1]
    r.dense()
    r.cli("stop", job)
    r.wait(lambda: not r.registered(y), 20)
    r.mark("stopped", job=job, running=r.registered(y))
    k2, p2 = put(r, y, "q2", "Gamma")
    w.keys += [k1, k2]
    time.sleep(2.0)
    settled(r, "put-while-stopped", key=k2, door=p2)
    r.mark("return")
    r.rig.keys("Enter")
    r.wait(lambda: r.registered(y), 30)
    accepted = r.wait(lambda: next((s for s in w.seen if s.get("verdicts", {}).get(k2)), None), 30)
    r.mark("restarted", accepted=accepted and round((accepted["t"] - r.t0) * 1000))
    time.sleep(10.0)
    r.quiet(3.0)
    settled(r, "after-start", carryingKey=carrying(r, k2)[k2])
    took = next_turn(r, y, k2, "MKAFTERSTOP the person's words after the restart")
    settled(r, "delivered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], [k1, k2], checked=k1, stopped=k2, job=job)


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


@scenario
def sheet_cleanup(r):
    """C8's H12, then H11. A daemon of the earlier checkout (BGMOVE_SMINOS_OLD) runs, and the marker is taken away:
    Y's adoption waits on each until the daemon is stopped and the marker put back. Then, with X's terminal ended and
    X's transcript deleted (the record's state.json dated two hours back, past the sweep's quiet), `sminos daemon tick`
    leaves the record Y keeps; `sminos sheet remove` naming X leaves it; a /clear in a resumed X and the next tick leave
    it; a /clear in Y (Y stopped and resumed in a terminal) closes it."""
    s = surface(r)
    old = subprocess.Popen(["env", "-i"] + ["%s=%s" % kv for kv in r.rig.env.items()]
                           + [os.path.join(bg.need("BGMOVE_SMINOS_OLD"), "skills/sminos/scripts/sminos"), "daemon", "run"],
                           cwd=r.rig.work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    r.wait(lambda: daemon_files(r)["run.lock"], 20)
    r.mark("old-daemon", pid=old.pid, files=daemon_files(r))
    r.start()
    asked(r, Q1)
    x = r.x
    s.take()
    y, first, w = moved(r, "left", adopts=False)
    both = waits_seen(r, y)
    old.terminate()
    old.wait(20)
    r.mark("old-daemon-stopped", files=daemon_files(r))
    time.sleep(2.0)
    surface_only = probe(r, y)
    r.mark("waits", probe=surface_only)
    s.give()
    first = w.keeper(90)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    key, res = answer(r, x, "q1", "Alpha")
    landed(r, y, key, time.time(), 30)
    r.quiet(3.0)
    settled(r, "adopted", key=key)
    # H11: X's process gone; X resumed, and a /clear in it (its note names X, the record's predecessor)
    end_terminal(r)
    resumed(r, "resumed", x)
    keys_to(r, "resumed", "/clear", literal=True)
    keys_to(r, "resumed", "Enter")
    time.sleep(8.0)
    notes = cleared_notes(r)
    tick = sminos(r, "daemon", "tick")
    settled(r, "x-cleared", code=tick.returncode, notes=notes, xRuns=r.registered(x))
    subprocess.run(r.rig.tmux + ["kill-session", "-t", "resumed"], capture_output=True)
    r.wait(lambda: not r.registered(x), 20)
    # X's transcript deleted, and the record's state dated past the sweep's hour of quiet: judged by X, it would go
    for f in glob.glob(os.path.join(r.cfg, "projects", "*", x + ".jsonl")):
        os.unlink(f)
    state = os.path.join(r.rig.smh, "sheet", x, "state.json")
    past = time.time() - 7200
    os.utime(state, (past, past))
    r.mark("x-gone", transcripts=sorted(transcripts_of(r)), stateAgeS=round(time.time() - os.stat(state).st_mtime),
           xRuns=r.registered(x))
    tick = sminos(r, "daemon", "tick")
    settled(r, "swept", code=tick.returncode)
    removal = sminos(r, "sheet", "remove", "--session", x)
    settled(r, "remove-x", code=removal.returncode, out=(removal.stdout + removal.stderr).strip()[-300:])
    # a /clear in Y: Y stopped, resumed in a terminal of its own, and cleared there
    job = y[:8]
    r.cli("stop", job)
    r.wait(lambda: not r.registered(y), 20)
    resumed(r, "y", y)
    keys_to(r, "y", "/clear", literal=True)
    keys_to(r, "y", "Enter")
    gone = r.wait(lambda: not os.path.exists(os.path.join(r.rig.smh, "sheet", x)), 40)
    if not gone:
        sminos(r, "daemon", "tick")
        gone = r.wait(lambda: not os.path.exists(os.path.join(r.rig.smh, "sheet", x)), 20)
    settled(r, "y-cleared", gone=bool(gone), notes=cleared_notes(r))
    return sheet_extra(r, y, [("x", w)], [key], waits={"both": both, "surface": surface_only}, job=job)


def cleared_notes(r):
    """The /clear notes under the scratch sminos home (smns-cleared.sh's), by name."""
    out = {}
    for f in glob.glob(os.path.join(r.rig.smh, "cleared", "*")):
        if os.path.isfile(f):
            try:
                out[os.path.relpath(f, r.rig.smh)] = open(f, errors="replace").read()[-300:]
            except OSError:
                pass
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



@scenario
def sheet_log(r):
    """C8's H16: X asks q1 (its question event under X's writer); ← and Y adopts; Y asks a question of its own on the
    record it keeps (q2: its event under Y's writer, src the storage session's); q1 answered under X's address (its
    closing event goes where q1's question went). Each event once."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    time.sleep(2.0)
    r.mark("logged-before", events=log_events(r))
    y, first, w = moved(r, "left")
    time.sleep(2.0)
    r.stub.scripts["ASKY"] = asking(QY)
    since = time.time()
    r.deliver(y, 1, "RUN-ASKY ask as the successor")
    r.idle_after(since, y)
    r.quiet(3.0)
    settled(r, "y-asked", events=log_events(r))
    key, res = answer(r, x, "q1", "Alpha")
    landed(r, y, key, time.time(), 30)
    r.quiet(5.0)
    settled(r, "answered", events=log_events(r))
    return sheet_extra(r, y, [("x", w)], [key], events=log_events(r), answered=key)


@scenario
def sheet_fallback_asked(r):
    """C8's H17, Y having asked: X asks q1 and q2 and q2 is dismissed (pending at the move); the marker lever holds Y's
    adoption back; ←; Y asks a question of its own; the marker put back: Y's next pass falls back. q1 reads withdrawn
    with its reason, the dismissal not delivered; a later put under X's address is refused naming Y."""
    s = surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    s.take()
    y, first, w = moved(r, "left", [k2], adopts=False)
    lever = waits_seen(r, y)
    r.stub.scripts["ASKY"] = asking(QY)
    since = time.time()
    r.deliver(y, 1, "RUN-ASKY ask as the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    settled(r, "y-asked", probe=probe(r, y))
    s.give()
    fell = r.wait(lambda: lines_of(r, y, "fell back"), 90)
    r.quiet(2.0)
    settled(r, "fell-back", lines=fell, shownX=show(r, x), shownY=show(r, y))
    text = sminos(r, "sheet", "show", "--session", x)
    later, refused = put(r, x, "q1", "Alpha")
    settled(r, "refused", door=refused, text=text.stdout[-1500:])
    return sheet_extra(r, y, [("x", w)], [k2, later], lever=lever, dismissed=k2, refused=refused)


@scenario
def sheet_fallback_today(r):
    """C8's H17, Y having taken today's tool: X asks q1 and q2 and q2 is dismissed; the receipt lever, and the surface's
    registration stopped (with no registration alive the marker holds nothing back); ←: Y's choice is today's tool,
    which writes .today/<Y>; X's terminal ended: Y's next pass falls back. q1 reads withdrawn, the dismissal not
    delivered, still after X is resumed; a later put under X's address is refused naming Y."""
    s = surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    receipt = unfenced(r, x)
    s.stop()
    y, first, w = moved(r, "left", [k2], adopts=False)
    lever = waits_seen(r, y)
    settled(r, "y-today", choice=lines_of(r, y, "sheet: today"))
    end_terminal(r)
    fell = r.wait(lambda: lines_of(r, y, "fell back"), 90)
    r.quiet(2.0)
    settled(r, "fell-back", lines=fell, shownX=show(r, x))
    choice = resumed(r, "resumed", x)
    time.sleep(3.0)
    text = sminos(r, "sheet", "show", "--session", x)
    settled(r, "x-resumed", choice=choice, shownX=show(r, x), text=text.stdout[-1500:])
    later, refused = put(r, x, "q1", "Alpha")
    settled(r, "refused", door=refused)
    return sheet_extra(r, y, [("x", w)], [k2, later], receipt=receipt, lever=lever, dismissed=k2, refused=refused)


def stream_json(r, label, argv, lines, wait_s=20.0):
    """An engine run as MAWS runs its own sessions (`claude -p --output-format stream-json`), its stdout recorded line
    by line; `lines` are written to its stdin one by one, each after the result of the one before. Returns what it
    printed, whether and when it exited, and its session id."""
    env = dict(r.rig.env)
    cmd = ["env", "-i"] + ["%s=%s" % kv for kv in env.items()] + [r.rig.engine] + argv + r.rig.argv_tail.split()
    piped = "--input-format" in argv
    p = subprocess.Popen(cmd, cwd=r.rig.work, stdin=subprocess.PIPE if piped else subprocess.DEVNULL,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
    out, err = [], []

    def pump(stream, into):
        for line in stream:
            entry = {"t": time.time(), "raw": line.rstrip("\n")[:4000]}
            try:
                entry["line"] = json.loads(line)
                entry.pop("raw")
            except ValueError:
                pass
            into.append(entry)
    threading.Thread(target=pump, args=(p.stdout, out), daemon=True).start()
    threading.Thread(target=pump, args=(p.stderr, err), daemon=True).start()
    results = lambda: [e for e in out if (e.get("line") or {}).get("type") == "result"]
    sid = None
    for i, text in enumerate(lines):
        if p.poll() is not None:
            break
        if text.startswith("/background") and r.x:
            r.dense()
            r.t0 = r.t0 or time.time()
        r.mark("%s-send" % label, text=text)
        if piped:
            p.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": text}}) + "\n")
            p.stdin.flush()
        r.wait(lambda: len(results()) > i or p.poll() is not None, wait_s)
        sid = sid or next((e["line"].get("session_id") for e in out if (e.get("line") or {}).get("session_id")), None)
        if r.x is None and sid:
            r.x = sid
    if piped:
        time.sleep(wait_s / 2)
        r.mark("%s-stdin-closed" % label, running=p.poll() is None)
        try:
            p.stdin.close()
        except OSError:
            pass
    code = None
    try:
        code = p.wait(timeout=wait_s)
    except subprocess.TimeoutExpired:
        pass
    exited = code is not None
    if not exited:
        p.terminate()
        try:
            p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            p.kill()
    r.mark("%s-done" % label, exitedByItself=exited, code=code)
    return {"argv": argv, "lines": out, "stderr": err, "exitedByItself": exited, "code": code, "session": sid}


@scenario
def stream_json_background(r):
    """/background sent to an engine run as MAWS runs its sessions: `claude -p --input-format stream-json
    --output-format stream-json` after one turn; then the same line as the text prompt of `claude -p --resume`. Does
    the engine move (a `continued-in` row, a job, a worker's record), and does its process exit?"""
    a = stream_json(r, "stream-json", ["-p", "--input-format", "stream-json", "--output-format", "stream-json",
                                       "--verbose"], ["WARMUP hello", "/background"])
    r.quiet(3.0)
    time.sleep(5.0)
    r.mark("after-stream-json")
    first = r.x
    r.x = None
    w = stream_json(r, "text-warm", ["-p", "--output-format", "stream-json", "--verbose", "WARMUP hello again"], [""])
    r.x = w["session"]
    b = stream_json(r, "text", ["-p", "--output-format", "stream-json", "--verbose", "--resume", w["session"] or "",
                                "/background"], ["/background"])
    r.quiet(3.0)
    time.sleep(5.0)
    r.mark("after-text")
    r.x = first
    return {"probes": {"stream-json": a, "text-warm": w, "text": b}}


ALLOWS = {"sidecars": SIDECARS_ALLOW, "long": ("Write",)}


# sminos opens a sheet for a terminal session's question only with the setting on and a surface alive (sheet-model.tsx,
# `chooseStart`); MAWS sets the first for the sessions it shows and registers the second. C8's scenarios (every name
# that begins `sheet`) also run with the failing `perl` lever on the PATH, passing through until its flag is set.
SHEET_SETS = {name for name in SCENARIOS if name.startswith("sheet")}
NO_TERMINAL = {"stream-json-background"}


def run(name):
    env, flag = None, None
    if name in SHEET_SETS:
        path, flag = perl_shim(bg.P)
        env = {"SMINOS_QUESTION_SHEET": "1", "PATH": path}
    r = Recorder(name, allow=ALLOWS.get(name, (SHEET_TOOL,) if name in SHEET_SETS else ()), env=env,
                 terminal=name not in NO_TERMINAL)
    r.perl_flag = flag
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


# The engine's release is not written into a set: the export rewrites it, wherever the engine wrote it (each
# transcript row's `version`, a job's, the bridge's capabilities), to this.
ENGINE_VERSION = "x.y.z"


def engine_version(engine):
    """The release the engine names itself, as `--version` prints it."""
    try:
        out = subprocess.run([engine, "--version"], capture_output=True, text=True, timeout=60).stdout
    except OSError:
        return None
    m = re.match(r"\s*([0-9]+\.[0-9]+\.[0-9]+)\b", out)
    return m.group(1) if m else None


def leaks(text, paths, also=()):
    host = socket.gethostname()
    names = [host, host.split(".")[0] + ".local"]
    for key in ("ComputerName", "LocalHostName"):
        r = subprocess.run(["scutil", "--get", key], capture_output=True, text=True)
        if r.returncode == 0 and len(r.stdout.strip()) > 2:
            names.append(r.stdout.strip())
    bad = ["/Users/", "/var/folders/", paths["home"]] + names + list(also)
    user = os.path.basename(paths["home"])
    found = [b for b in bad if b and b in text]
    found += [m for m in re.findall(r'"(?:user|USER|userName|username)"\s*:\s*"([^"]*)"', text) if m == user]
    return found


def export(run_dir, name, report_only=False):
    """The set `name` (one of FIXTURE_SETS) from the run at run_dir: written whole into a staging folder beside the
    sets, every file checked, and only then put in place of the old set."""
    if name not in {n for n, _, _ in FIXTURE_SETS}:
        raise SystemExit("refused: %r is not a fixture set (FIXTURE_SETS)" % name)
    report_path = os.path.join(run_dir, "report.json")
    if not os.path.isfile(report_path):
        raise SystemExit("refused: %s holds no report.json" % run_dir)
    report = json.load(open(report_path))
    pairs = rewrites(report["paths"])
    version = engine_version(report["paths"]["engine"])
    if version is None:
        raise SystemExit("refused: the engine's release could not be read, so it could not be rewritten")
    pairs.append((version, ENGINE_VERSION))
    out = os.path.join(FIXTURES, name)
    stage = os.path.join(FIXTURES, ".staging-" + name)
    for path in (out, stage):
        if os.path.dirname(os.path.realpath(path)) != FIXTURES:
            raise SystemExit("refused: %s is not a set folder of %s" % (path, FIXTURES))
    shutil.rmtree(stage, ignore_errors=True)

    def clean(text):
        for a, b in pairs:
            text = text.replace(a, b)
        return text

    def put(rel, text):
        problems = leaks(text, report["paths"], (version,))
        if problems:
            raise SystemExit("refused: %s still names %s" % (rel, problems))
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
                    "/scratch/, and the engine's release to %s." % (report["scenario"], ENGINE_VERSION))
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


# The committed fixture sets: (name, scenario, run.json alone). `scenarios.py fixtures [<name>...]` makes each again.
FIXTURE_SETS = [
    ("plain", "plain", False), ("plain-r2", "plain", True), ("plain-r3", "plain", True),
    ("slash", "slash", False),
    ("busy-tool", "busy", False), ("busy-stream", "busy-stream", False), ("busy-stream-r2", "busy-stream", False),
    ("busy-wait", "busy-wait", False), ("busy-wait-r2", "busy-wait", False),
    ("agent", "agent", False),
    ("queued", "queued", False), ("race", "race", False),
    ("sidecars", "sidecars", False),
    ("long", "long", False),
    ("others", "others", False), ("forks", "forks", False),
    ("remove-ctrlx", "remove-ctrlx", False), ("remove-stop", "remove-stop", False),
    ("again", "again", False),
    ("exit-ctrlc", "exit-ctrlc", False), ("exit-hup", "exit-hup", False),
    ("stopped-early", "stopped-early", False),
    ("sheet", "sheet", False), ("sheet-slash", "sheet-slash", False),
    ("sheet-under-y", "sheet-under-y", False), ("sheet-parked", "sheet-parked", False),
    ("sheet-busy", "sheet-busy", False), ("sheet-waits", "sheet-waits", False), ("sheet-agent", "sheet-agent", False),
    ("sheet-resumed", "sheet-resumed", False), ("sheet-resumed-early", "sheet-resumed-early", False),
    ("sheet-wake", "sheet-wake", False), ("sheet-cleanup", "sheet-cleanup", False), ("sheet-log", "sheet-log", False),
    ("sheet-fallback-asked", "sheet-fallback-asked", False), ("sheet-fallback-today", "sheet-fallback-today", False),
    ("sheet-fork", "sheet-fork", False), ("sheet-chain", "sheet-chain", False),
    ("slash-r2", "slash", False), ("slash-r3", "slash", False),
    ("stream-json-background", "stream-json-background", False),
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
