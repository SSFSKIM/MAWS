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
question sheet's records), paths rewritten in names and contents, every release as x.y.z; with --report-only, run.json alone
(bgexport.py). A run keeps the releases it ran under, read at its start, in its own folder alone (private.json). The
export refuses a file whose name or contents still names a machine path, the account, the machine or a release. The
question sheet's evidence for the C8 scenarios is sheetevidence.py's.

The environment is bgmove.py's (BGMOVE_ENGINE, BGMOVE_ROOT, BGMOVE_SMINOS), and BGMOVE_SMINOS_OLD: a sminos plugin
from before C8, whose daemon the `sheet-cleanup` set runs as an earlier one.
"""
import glob, json, os, random, re, shutil, socket, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import bgmove as bg  # noqa: E402
import bgexport  # noqa: E402
from sheetevidence import (  # noqa: E402
    SHEET_TOOL, Surface, Watch, answer, cleared_notes, daemon_files, deliveries, dismiss, door,
    fenced, holding, inbox_lines, iso, key_row, landed, lever_held, lines_of, log_events, ms, perl_fails, perl_shim,
    probe, put, record_files, refs_of, rig_key, row_time, sheet_lines, sheets, show, show_text, sminos, state_of,
    transcripts_of, unfenced, waits_seen)

FIXTURES = os.path.realpath(os.path.join(HERE, "..", "fixtures", "uxwave", "bg-move"))
DENSE_S = 10.0      # a move delayed by a running turn parks about 6 s after the keypress
DENSE_STEP = 0.05   # the sampler's step inside a dense window; 0.5 s outside it
WATCH_STEP = 0.005  # the watcher's step inside a dense window; 0.1 s outside it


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
            "stubDropped": len(self.stub.dropped),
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


def question(text, header, *labels, refs=()):
    q = {"question": text, "header": header, "options": [{"label": l, "description": "the option %s" % l} for l in labels]}
    if refs:
        q["references"] = [{"path": p} for p in refs]
    return q


REF = "probe-reference.txt"   # a file in the working folder a question names, so the record captures its body
Q1 = question("Which probe option should the session take?", "Probe", "Alpha", "Beta")
Q1R = question("Which probe option should the session take?", "Probe", "Alpha", "Beta", refs=(REF,))
Q2 = question("Which second probe option should the session take?", "Second", "Gamma", "Delta")
QC = question("Which closing probe option should the session take?", "Closing", "Kappa", "Lambda")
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


def surface(r):
    return Surface(r)


def asked(r, *questions, prompt="RUN-ASK ask the person"):
    """The session asks `questions` on its sheet; the record's state after."""
    if any(q.get("references") for q in questions):
        with open(os.path.join(r.rig.work, REF), "w") as f:
            f.write("".join("reference line %d of the probe's question\n" % i for i in range(1, 9)))
    r.stub.scripts["ASK"] = asking(*questions)
    r.prompt(prompt, seconds=40)
    r.quiet(2.0)
    r.mark("asked", sheets=sheets(r))


def witness(r, sid):
    """The record's identity minted (`sminos sheet witness`, as a /clear's witness mints it: a fresh record has none),
    so that its `.incarnation` before the move can be held against the one after."""
    sminos(r, "sheet", "witness", "--session", sid)
    return record_files(r)["incarnations"].get(sid)


def snapshot(r, sid):
    """A record as a comparison reads it: its state.json, its .incarnation and its captured bodies."""
    return {"state": state_of(r, sid), "incarnation": record_files(r)["incarnations"].get(sid),
            "refs": refs_of(r, sid)}


def moved(r, how="left", keys=(), adopts=True):
    """The move, with the record watched from just before the key: (Y, the first state that names Y, the watch).
    X's state just before the key is kept (`r.before_move`, and the mark `before-move`): a lever's record is held
    against it. With a lever holding the adoption back (`adopts` false), nothing is waited for."""
    r.before_move = state_of(r, r.x)
    r.mark("before-move", state=r.before_move)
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


def to_line(r, y, keys, starts):
    """For each name, the ms from its command's start (`starts`, ms after the first move) to the timestamp of the first
    row of Y's transcript that delivers its key: the row's own time, not when the rig saw it."""
    out = {}
    for name, key in keys.items():
        row = key_row(r, y, key)
        out[name] = None if row is None else row - starts[name]
    return out


def sheet_extra(r, y, watches=(), **more):
    """What every sheet set's run.json adds: the successor, the records and the files beside them, every transcript
    row's envelope and the adoption's context (`evidence`), the module's `sheet:` lines, and each watch's states."""
    out = {"successor": y, "sheets": sheets(r), "files": record_files(r), "evidence": deliveries(r),
           "sheetLines": sheet_lines(r), "watches": {name: w.stop() for name, w in watches}}
    out.update(more)
    return out


def first_held(evidence, key, file_end):
    """The first row (not the engine's echo) of a transcript whose path ends `file_end` that names `key`."""
    return next((d for d in holding(evidence, key) if d["file"].endswith(file_end) and not d["echo"]), None)


def sheet_move(r, how="left", at="x"):
    """H1, H2, H3. X asks q1 (with a reference, so the record captures its body), q2, and q3, which is answered and
    delivered before the move (a verdict and a closed entry); the move; Y's start adopts X's record: one record, under
    X's directory, its state as before but for the keeper, its .incarnation and bodies as before, Y's pointer naming
    it, no directory of Y's; `show` under either address. Then an answer for q1 under X's address (Y's with at="y")
    and a line for q2 put under the same address right after it, without waiting for the first to land; each
    reaches Y's transcript once."""
    surface(r)
    r.start()
    asked(r, Q1R, Q2, QC)
    x = r.x
    kc, closing = answer(r, x, "q3", "Kappa")
    r.wait(lambda: (state_of(r, x) or {}).get("closed", {}).get("q3"), 30)
    landed(r, x, kc, time.time(), 30)
    r.quiet(2.0)
    witness(r, x)
    before = snapshot(r, x)
    settled(r, "populated", closingKey=kc, closing=closing, record=before)
    y, first, w = moved(r, how)
    time.sleep(1.0)
    settled(r, "adopted", recordBefore=before, recordAfter=snapshot(r, x))
    shown = {"x": show(r, x), "y": show(r, y)}
    addr = y if at == "y" else x
    starts = {"q1": ms(r, time.time())}
    k1, a1 = answer(r, addr, "q1", "Alpha")
    starts["q2"] = ms(r, time.time())
    k2, a2 = put(r, addr, "q2", "Gamma")
    for k in (k1, k2):
        landed(r, y, k, time.time())
    took = to_line(r, y, {"q1": k1, "q2": k2}, starts)
    r.quiet(3.0)
    settled(r, "answered", address=addr, keys=[k1, k2], doors={"q1": a1["door"], "q2": a2}, answerToLine=took,
            starts=starts)
    # a turn of the successor's, as Q14 recorded one
    since = time.time()
    r.deliver(y, 1, "MKSUCC the person's words for the successor")
    r.idle_after(since, y)
    r.quiet(3.0)
    settled(r, "prompted-successor")
    return sheet_extra(r, y, [("x", w)], shown=shown, address=addr, keys=[k1, k2], closingKey=kc,
                       answerToLine=took)


@scenario
def sheet(r, how="left"):
    """Q14 and C8's H1, H2, H3 (←): a sheet question open at the move; the successor adopts X's record; an answer
    under X's address, and a line put right after it, reach Y's transcript once."""
    return sheet_move(r, how)


@scenario
def sheet_slash(r):
    """Q14 and C8's H1, H2, H3 with /background in place of ←: the terminal exits at the move."""
    return sheet_move(r, "/background")


@scenario
def sheet_under_y(r):
    """C8's H3 under Y's address: as `sheet`, the answer for q1 and the line for q2 put under Y's address."""
    return sheet_move(r, "left", at="y")


@scenario
def sheet_parked(r):
    """C8's H4: a line put under X's address half a second after ←, before Y adopts: X's parked module reads that no
    session is bound and drains nothing (its debug line, and the record, its inbox offset included, unchanged until
    Y's start applies the line); no prompt of X's in any transcript; the line reaches Y once."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    key = rig_key()
    r.before_move = state_of(r, x)
    r.mark("before-move", state=r.before_move)
    w = Watch(r, x, [key]).start()
    line = {"v": 1, "key": key, "kind": "answer", "id": "q1", "revision": 1, "picks": ["Alpha"], "by": "cli"}
    out = {}

    def doorstep():
        time.sleep(max(0.0, r.t0 + 0.5 - time.time()))
        out["at"] = round((time.time() - r.t0) * 1000)
        p = sminos(r, "sheet", "put", "--session", x, stdin=json.dumps(line) + "\n")
        out.update(door(p), answered=round((time.time() - r.t0) * 1000))
    r.move("left")
    t = threading.Thread(target=doorstep, daemon=True)
    t.start()
    y = r.successor()
    first = w.keeper(30)
    r.mark("keeper", ms=first and round((first["t"] - r.t0) * 1000))
    t.join(30)
    r.bridge_moved()
    if y:
        r.stream("new", y)
    time.sleep(8.0)
    settled(r, "adopted", put=out, carryingKey=holding(deliveries(r), key))
    took = next_turn(r, y, key, "MKAFTERPARK the person's words after the move")
    settled(r, "answered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], put=out, key=key)


def next_turn(r, y, key, words, seq=1):
    """A turn of Y's that runs a tool (the stub's Bash sleep of 1 s), started by a prompt through Y's bridge as a
    desk's send is: a line the adoption's (or a start's) drain accepted wakes no idle turn, and goes by the first route
    a turn opens. The bridge's prompt is the plugin's own, which raises no prompt hook, so the route is the tool's
    result. Marked `route` when sent. When the key is in Y's transcript: ms after the prompt."""
    since = time.time()
    r.mark("route", key=key)
    r.deliver(y, seq, "BUSY 1 " + words)
    r.idle_after(since, y)
    took = landed(r, y, key, since, 30)
    r.quiet(3.0)
    return took


@scenario
def sheet_busy(r):
    """C8's H5: X asks q1; a turn runs a tool (the stub's Bash sleep of 8 s); q1 answered under X's address while it
    runs; ← during the tool (the move waits for it). The envelope X hands the engine at the tool's end is in X's
    transcript before the row, and Y, which copies it, never sends it again. The order is bracketed by the rows' own
    times: the tool's call, the answer, the key, X's row carrying the key, the `continued-in` row."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    since = time.time()
    r.type_line("BUSY 8")
    r.wait(lambda: any(e.get("ev") == "turn.start" and e.get("at", 0) / 1000 >= since for e in r.events()), 10)
    time.sleep(1.0)
    answered_at = time.time()
    key, res = answer(r, x, "q1", "Alpha")
    time.sleep(max(0.0, since + 3.5 - time.time()))
    moved_at = time.time()
    y, first, w = moved(r, "left", [key])
    completion(r, moved_at, y)
    r.quiet(3.0)
    ev = deliveries(r)
    handed = first_held(ev, key, "/%s.jsonl" % x)
    order = {"toolCall": row_time(r, x, lambda row: row.get("type") == "assistant"
                                  and '"name": "Bash"' in json.dumps(row.get("message") or {})),
             "answered": round((answered_at - r.t0) * 1000), "move": round((moved_at - r.t0) * 1000),
             "handedOver": handed and round((iso(handed["at"]) - r.t0) * 1000),
             "continuedIn": row_time(r, x, lambda row: row.get("type") == "continued-in")}
    settled(r, "answered", key=key, order=order)
    return sheet_extra(r, y, [("x", w)], answered=res, key=key, order=order)


@scenario
def sheet_fork(r):
    """C8's H18: /fork of a session with a question open. The fork's start looks for a move (a record near it), waits
    for a row that never comes, and starts empty: its own record, empty. X's record (its state, .incarnation and
    keeper) is as it was, through the fork's passes (5, 15 and 60 s). How long the fork's start took."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    witness(r, x)
    before = snapshot(r, x)
    w = Watch(r, x).start()
    r.dense()
    r.mark("fork", record=before)
    r.t0 = time.time()
    r.type_line("/fork")
    time.sleep(8.0)
    jobs = {k: v.get("sessionId") for k, v in r.files()["jobs"].items() if isinstance(v, dict)}
    settled(r, "forked", jobs=jobs)
    r.prompt("MKAFTERFORK hello in the terminal after /fork")
    time.sleep(max(0.0, r.t0 + 70 - time.time()))
    r.quiet(2.0)
    fork = next(iter(jobs.values()), None)
    settled(r, "passes-over", record=snapshot(r, x), forkRecord=fork and snapshot(r, fork))
    return sheet_extra(r, None, [("x", w)], fork=fork)


@scenario
def sheet_chain(r):
    """C8's N1 and H19: whether the engine makes a second move of a moved conversation. X asks q1 to q4; Y adopts
    X's record by ←, and q1 answered under X's address reaches it. Then the two forms the engine was not seen to try:
    (1) the return, and /background typed with the terminal a client of Y; (2) Y stopped, X's transcript deleted, Y
    resumed in a second terminal, and ← in it. Which writes a `continued-in` row in Y's transcript; where one does
    (naming Z): Z's start finds the move with X's transcript gone and adopts at generation 2, an answer under X's, Y's
    and Z's address each reaches Z once (each door's answer naming the session asked), and Y resumed again (its
    second terminal ended) takes today's tool."""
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
    r.mark("x-transcript-deleted", gone=not glob.glob(os.path.join(r.cfg, "projects", "*", x + ".jsonl")))
    choice = resumed(r, "second", y)
    prompt_in(r, "second", "MKSECOND hello in the second terminal")
    r.dense()
    r.mark("left-in-second", screen2=screen_of(r, "second"))
    keys_to(r, "second", "Left")
    z = r.wait(lambda: (rows() or [None])[-1], 15)
    time.sleep(5.0)
    form2 = {"rowsInY": rows(), "successor": z, "choice": choice, "screen2": screen_of(r, "second")}
    settled(r, "form-2", **form2)
    keys, receipts = [k1], [{"address": x, "id": "q1", "key": k1, "session": (a1["door"]["out"] or {}).get("session")}]
    if z:
        r.wait(lambda: next((st for st in w.seen if st.get("keeper") == z), None), 30)
        settled(r, "kept-by-z", state=next((st for st in w.seen if st.get("keeper") == z), None))
        for addr, qid, pick in ((x, "q2", "Gamma"), (y, "q3", "Epsilon"), (z, "q4", "Eta")):
            key, res = answer(r, addr, qid, pick)
            keys.append(key)
            receipts.append({"address": addr, "id": qid, "key": key,
                             "session": (res["door"]["out"] or {}).get("session")})
            landed(r, z, key, time.time(), 30)
        r.quiet(3.0)
        settled(r, "answered-in-z", keys=keys, receipts=receipts, probeY=probe(r, y))
        subprocess.run(r.rig.tmux + ["kill-session", "-t", "second"], capture_output=True)
        r.wait(lambda: not r.registered(y), 20)
        again = resumed(r, "third", y)
        settled(r, "y-resumed", choice=again, yRecord=os.path.isdir(os.path.join(r.rig.smh, "sheet", y)))
    return sheet_extra(r, y, [("x", w)], keys=keys, receipts=receipts,
                       forms={"backgroundAfterReturn": form1, "leftInSecond": form2}, third=z)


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


def seams(r, sid):
    """Each pending outcome's seam (the keeper generation it is held at), by key."""
    return {p.get("key"): p.get("seam") for p in (state_of(r, sid) or {}).get("pending") or []}


def seam_held(r, sid, key, gen, what):
    """The perl lever's state, read before what follows is credited to it: `key` pending in `sid`'s record, held at
    the seam of generation `gen`. Marked `seam-held`; a key not held fails the run."""
    got = seams(r, sid)
    held = got.get(key) == gen
    r.mark("seam-held", at=what, key=key, seam=got.get(key), want=gen, held=held, perl=os.path.exists(r.perl_flag))
    if not held:
        raise RuntimeError("the perl lever did not hold %s before %s: seams %r" % (key, what, got))
    return got


@scenario
def sheet_waits(r):
    """C8's H6 and H7. X asks q1 and q2 and q2 is dismissed (an outcome pending at the move: a dismissal wakes no route);
    the receipt lever (`fence` taken out of X's start receipt while its terminal lives) makes Y's adoption wait on
    exactly "an earlier module runs <X8>"; q1 answered under X's address while it waits (X's parked module drains
    nothing; the line stays queued); the lever seen holding (X registered, its receipt unfenced, X's record as at the
    move), the failing perl set, then X's terminal ended: Y adopts at its next pass, q1's answer reaches Y once, and the
    dismissal, held at the seam (its `seam` the generation of the adoption), is in no envelope while the search
    fails, still held after a turn of Y's; with perl working again, the seam's retry settles it and Y's next turn
    carries it once."""
    surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    settled(r, "dismissed", key=k2, door=d2)
    receipt = unfenced(r, x)
    y, first, w = moved(r, "left", [k2], adopts=False)
    why = "an earlier module runs %s" % x[:8]
    lever = waits_seen(r, y, why)
    k1, a1 = answer(r, x, "q1", "Alpha")
    w.keys.append(k1)
    time.sleep(2.0)
    settled(r, "answered-while-waiting", key=k1, door=a1["door"], inbox=inbox_lines(r, x))
    perl_fails(r, True)
    lever_held(r, y, why, r.before_move, xRegistered=r.registered(x), receiptUnfenced=fenced(r, x) is False)
    end_terminal(r)
    first = w.keeper(150)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    failed = r.wait(lambda: lines_of(r, y, "before the move exited 2"), 30)
    settled(r, "held", shown=show(r, y), searchFailed=failed, seams=seams(r, x))
    seam_held(r, x, k2, 1, "Y's turn")
    took = next_turn(r, y, k1, "MKWHILEHELD the person's words while a key is held")
    settled(r, "still-held", q1InY=took, carryingHeld=holding(deliveries(r), k2), seams=seams(r, x))
    # perl works again before the seam's one retry, 30 s after the failed search (N4)
    seam_held(r, x, k2, 1, "perl working again")
    perl_fails(r, False)
    cleared = r.wait(lambda: next((s for s in w.seen if s.get("keeper") and k2 in s.get("pending", [])
                                   and k2 not in s.get("held", [])), None), 45)
    r.mark("cleared", state=cleared and {k: v for k, v in cleared.items() if k != "t"},
           ms=cleared and round((cleared["t"] - r.t0) * 1000))
    took = next_turn(r, y, k2, "MKAFTERHELD the person's words after the hold", 2)
    settled(r, "delivered", heldInY=took)
    return sheet_extra(r, y, [("x", w)], receipt=receipt, lever=lever, dismissed=k2, answered=k1)


SUB_ASK = {"ask": [Q1, Q2]}
AGENT = [tool("Agent", description="probe sub", prompt="PROBE-SUB sheet ask the person", subagent_type="general-purpose",
              run_in_background=True)]


@scenario
def sheet_agent(r):
    """C8's H8: a background agent asks q1 and q2 on the sheet and then waits on the model (the stub holds its
    request); q1 answered under X's address about 1.5 s before the move, so X's send to the agent is outstanding at
    it; ←; Y adopts (the agent goes on in Y under its id); q2 answered under Y's address after the adoption; the stub
    lets the agent finish. Where each answer is (the agent's transcript, or the main conversation's), and what the
    record said of each while it went (the watch: its pending marks and its closed entry's delivery)."""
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
    early = Watch(r, x, [k1]).start()
    time.sleep(1.5)
    settled(r, "answered-before", key=k1, door=a1["door"])
    y, first, w = moved(r, "left", [k1])
    time.sleep(3.0)
    settled(r, "adopted")
    k2, a2 = answer(r, y, "q2", "Gamma")
    w.keys.append(k2)
    time.sleep(3.0)
    settled(r, "answered-after", key=k2, door=a2["door"])
    r.mark("agent-release")
    r.stub.release.set()
    time.sleep(10.0)
    r.quiet(5.0)
    r.wait(lambda: holding(deliveries(r), k1), 30)
    r.quiet(3.0)
    settled(r, "released")
    # q1's first landing (a row of its own, not an echo or a link), by the row's time: the record may read it
    # delivered only after this
    rows = [d for d in holding(deliveries(r), k1) if not d["echo"] and not d["link"] and d.get("at")]
    landing = min((round((iso(d["at"]) - r.t0) * 1000) for d in rows), default=None)
    return sheet_extra(r, y, [("x", w), ("early", early)], before=k1, after=k2, q1Landed=landing)


@scenario
def sheet_resumed(r):
    """C8's H9 after an adoption: Y adopts by ←; X's terminal ended; X resumed in a terminal of its own takes today's
    tool and makes no record, the record (state, .incarnation, bodies) the same across the resume; a line put under
    X's address lands in the one record and reaches Y, the keeper still Y."""
    surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    witness(r, x)
    y, first, w = moved(r, "left")
    time.sleep(2.0)
    end_terminal(r)
    before = snapshot(r, x)
    choice = resumed(r, "resumed", x)
    time.sleep(3.0)
    settled(r, "x-resumed", choice=choice, recordBefore=before, recordAfter=snapshot(r, x))
    start = ms(r, time.time())
    key, res = answer(r, x, "q1", "Alpha")
    if key:
        landed(r, y, key, time.time())
    took = to_line(r, y, {"q1": key}, {"q1": start})["q1"] if key else None
    r.quiet(3.0)
    settled(r, "answered", key=key, door=res["door"], keyInY=took, start=start)
    return sheet_extra(r, y, [("x", w)], answered=key)


@scenario
def sheet_resumed_early(r):
    """C8's H9 before any adoption: the marker lever holds Y's adoption back (on exactly "the surface mawsd does not
    read keepers"); X's terminal ended and X resumed: X takes today's tool, the record the same across the resume, and
    delivers nothing (a line put under X's address stays queued, through a turn of Y's); the lever seen holding, Y
    stopped (`claude stop`),
    and the marker put back while no process of Y's runs: nothing adopts. Y started again, resumed in a terminal of
    its own, adopts at that start, and delivers the line once."""
    s = surface(r)
    r.start()
    asked(r, Q1)
    x = r.x
    witness(r, x)
    s.take()
    y, first, w = moved(r, "left", adopts=False)
    why = "the surface mawsd does not read keepers"
    lever = waits_seen(r, y, why)
    end_terminal(r)
    before = snapshot(r, x)
    choice = resumed(r, "resumed", x)
    time.sleep(3.0)
    settled(r, "x-resumed", choice=choice, recordBefore=before, recordAfter=snapshot(r, x))
    key, res = answer(r, x, "q1", "Alpha")
    w.keys.append(key)
    # a turn of Y's while the adoption waits (Y's transcript, which its later resume needs, starts with it): the line
    # queued under X's address goes with no turn of Y's before Y keeps the record
    since = time.time()
    r.deliver(y, 1, "MKYWAITS the person's words while the move waits")
    r.idle_after(since, y)
    time.sleep(5.0)
    settled(r, "answered-before-adoption", key=key, door=res["door"], choice=choice,
            carryingKey=holding(deliveries(r), key), yTranscript=y in transcripts_of(r))
    lever_held(r, y, why, r.before_move, registration=s.alive(), markerAbsent=not os.path.exists(s.marker))
    r.cli("stop", y[:8])
    r.wait(lambda: not r.registered(y), 20)
    r.mark("y-stopped", running=r.registered(y))
    s.give()
    time.sleep(8.0)
    settled(r, "marker-back-y-stopped", yRuns=r.registered(y))
    choice = resumed(r, "y", y)
    if not choice:
        raise RuntimeError("Y resumed made no choice: %r" % screen_of(r, "y"))
    first = w.keeper(90)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    time.sleep(5.0)
    settled(r, "adopted-late", choice=choice, carryingKey=holding(deliveries(r), key))
    since = time.time()
    r.mark("route", key=key)
    prompt_in(r, "y", "BUSY 1 MKAFTERADOPT the person's words after the adoption")
    took = landed(r, y, key, since, 30)
    r.quiet(3.0)
    settled(r, "delivered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], lever=lever, answered=key)


@scenario
def sheet_wake(r):
    """C8's H10: Y adopts by ←. A line for q1 put under Y's address with the nudge dropped (`put --no-wait`) is
    delivered by Y's own check. Y stopped (`claude stop`); a line for q2 put while it is stopped; the return starts Y
    again: the line is accepted at Y's start, applied and pending before any route opens, and starts no idle turn; a
    turn of Y's carries it once."""
    surface(r)
    r.start()
    asked(r, Q1, Q2)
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
    r.mark("restarted", accepted=accepted and round((accepted["t"] - r.t0) * 1000),
           state=accepted and {k: v for k, v in accepted.items() if k != "t"})
    time.sleep(10.0)
    r.quiet(3.0)
    settled(r, "after-start", carryingKey=holding(deliveries(r), k2))
    took = next_turn(r, y, k2, "MKAFTERSTOP the person's words after the restart")
    settled(r, "delivered", keyInY=took)
    return sheet_extra(r, y, [("x", w)], checked=k1, stopped=k2, job=job)


@scenario
def sheet_cleanup(r):
    """C8's H12, then H11. A daemon of the earlier checkout (BGMOVE_SMINOS_OLD) runs, and the marker is taken away:
    Y's adoption waits on the daemon, then (that daemon stopped) on the marker, each seen holding before it is let
    go; the marker put back, Y adopts. Then: X's terminal ended, X resumed and cleared (its note names X), and the
    next `sminos daemon tick` leaves the record; with X's process gone and X's transcript deleted (the record's
    state.json dated two hours back, past the sweep's quiet), the tick leaves it; `sminos sheet remove` naming X
    leaves it; Y stopped, resumed in a terminal and cleared (its note names Y, its witness the record's identity):
    the record goes."""
    s = surface(r)
    old = subprocess.Popen(["env", "-i"] + ["%s=%s" % kv for kv in r.rig.env.items()]
                           + [os.path.join(bg.need("BGMOVE_SMINOS_OLD"), "skills/sminos/scripts/sminos"), "daemon", "run"],
                           cwd=r.rig.work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    r.wait(lambda: daemon_files(r)["run.lock"], 20)
    r.mark("old-daemon", pid=old.pid, files=daemon_files(r))
    try:
        return cleanup(r, s, old)
    finally:
        if old.poll() is None:
            old.kill()
            old.wait(20)


def cleanup(r, s, old):
    r.start()
    asked(r, Q1)
    x = r.x
    witness(r, x)
    s.take()
    y, first, w = moved(r, "left", adopts=False)
    daemon_why = "an earlier sminos daemon runs"
    both = waits_seen(r, y, daemon_why)
    lever_held(r, y, daemon_why, r.before_move, daemonRuns=old.poll() is None,
               lockNamesIt=(daemon_files(r)["run.lock"] or "").startswith("pid %d " % old.pid))
    old.terminate()
    old.wait(20)
    r.mark("old-daemon-stopped", files=daemon_files(r))
    surface_why = "the surface mawsd does not read keepers"
    surface_only = waits_seen(r, y, surface_why, seconds=30)
    lever_held(r, y, surface_why, r.before_move, registration=s.alive(), markerAbsent=not os.path.exists(s.marker))
    s.give()
    first = w.keeper(90)
    r.mark("keeper", state=first and {k: v for k, v in first.items() if k != "t"},
           ms=first and round((first["t"] - r.t0) * 1000))
    key, res = answer(r, x, "q1", "Alpha")
    landed(r, y, key, time.time(), 30)
    r.quiet(3.0)
    incarnation = record_files(r)["incarnations"].get(x)
    settled(r, "adopted", key=key, incarnation=incarnation)
    # H11: X's process gone; X resumed, and a /clear in it (its note names X)
    end_terminal(r)
    resumed(r, "resumed", x)
    keys_to(r, "resumed", "/clear", literal=True)
    keys_to(r, "resumed", "Enter")
    time.sleep(8.0)
    notes = cleared_notes(r)
    tick = sminos(r, "daemon", "tick")
    settled(r, "x-cleared", code=tick.returncode, notes=notes, notesAfterTick=cleared_notes(r), xRuns=r.registered(x))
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
    settled(r, "swept", code=tick.returncode, notes=cleared_notes(r))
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
    return sheet_extra(r, y, [("x", w)], waits={"both": both, "surface": surface_only}, job=job,
                       incarnation=incarnation)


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
    return sheet_extra(r, y, [("x", w)], events=log_events(r), answered=key)


def refused_put(r, x):
    """A put under X's address after the fallback: the door's answer, and X's record and inbox before and after it."""
    before = {"state": state_of(r, x), "inbox": inbox_lines(r, x)}
    later, refused = put(r, x, "q1", "Alpha")
    after = {"state": state_of(r, x), "inbox": inbox_lines(r, x)}
    settled(r, "refused", door=refused, key=later, before=before, after=after)
    return later, refused


@scenario
def sheet_fallback_asked(r):
    """C8's H17, Y having asked, and §T8's earlier daemon holding the fallback back: a daemon of the earlier checkout
    (BGMOVE_SMINOS_OLD) runs and the marker is taken away; X asks q1 and q2 and q2 is dismissed (pending at the move);
    ←; Y asks a question of its own: the move is then due to fall back, and waits on the earlier daemon, seen holding
    before it is stopped, then on the marker, seen holding before it is put back; Y's next pass falls back. q1 reads
    withdrawn with its reason, the dismissal not delivered, under `show --json` and as the terminal prints `show`, the
    same after X's terminal ended and X resumed; a later put under X's address is refused naming Y, and appends
    nothing."""
    s = surface(r)
    old = subprocess.Popen(["env", "-i"] + ["%s=%s" % kv for kv in r.rig.env.items()]
                           + [os.path.join(bg.need("BGMOVE_SMINOS_OLD"), "skills/sminos/scripts/sminos"), "daemon", "run"],
                           cwd=r.rig.work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    r.wait(lambda: daemon_files(r)["run.lock"], 20)
    r.mark("old-daemon", pid=old.pid, files=daemon_files(r))
    try:
        return fallback_asked(r, s, old)
    finally:
        if old.poll() is None:
            old.kill()
            old.wait(20)


def fallback_asked(r, s, old):
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    s.take()
    y, first, w = moved(r, "left", [k2], adopts=False)
    daemon_why = "an earlier sminos daemon runs"
    lever = waits_seen(r, y, daemon_why)
    r.stub.scripts["ASKY"] = asking(QY)
    since = time.time()
    r.deliver(y, 1, "RUN-ASKY ask as the successor")
    r.idle_after(since, y)
    r.quiet(2.0)
    settled(r, "y-asked", probe=probe(r, y))
    waits_seen(r, y, daemon_why, due="fallback")
    lever_held(r, y, daemon_why, r.before_move, due="fallback", daemonRuns=old.poll() is None,
               lockNamesIt=(daemon_files(r)["run.lock"] or "").startswith("pid %d " % old.pid))
    old.terminate()
    old.wait(20)
    r.mark("old-daemon-stopped", files=daemon_files(r))
    why = "the surface mawsd does not read keepers"
    waits_seen(r, y, why, due="fallback", seconds=30)
    lever_held(r, y, why, r.before_move, due="fallback", registration=s.alive(),
               markerAbsent=not os.path.exists(s.marker))
    s.give()
    fell = r.wait(lambda: lines_of(r, y, "fell back"), 90)
    r.quiet(2.0)
    settled(r, "fell-back", lines=fell, shownX=show(r, x), shownY=show(r, y), textX=show_text(r, x))
    end_terminal(r)
    choice = resumed(r, "resumed", x)
    time.sleep(3.0)
    settled(r, "x-resumed", choice=choice, shownX=show(r, x), textX=show_text(r, x))
    later, refused = refused_put(r, x)
    return sheet_extra(r, y, [("x", w)], lever=lever, dismissed=k2, refused=refused, later=later)


@scenario
def sheet_fallback_today(r):
    """C8's H17, Y having taken today's tool: X asks q1 and q2 and q2 is dismissed; the receipt lever, and the surface's
    registration stopped (with no registration alive the marker holds nothing back); ←: Y's choice is today's tool,
    which writes .today/<Y>, and the move, due to fall back, waits on X's module, seen holding before X's terminal
    ends; Y's next pass falls back. q1 reads withdrawn, the dismissal not delivered, under `show --json` and as the
    terminal prints `show`, the same after X is resumed; a later put under X's address is refused naming Y, and
    appends nothing."""
    s = surface(r)
    r.start()
    asked(r, Q1, Q2)
    x = r.x
    k2, d2 = dismiss(r, x, "q2")
    time.sleep(2.0)
    receipt = unfenced(r, x)
    s.stop()
    y, first, w = moved(r, "left", [k2], adopts=False)
    why = "an earlier module runs %s" % x[:8]
    lever = waits_seen(r, y, why, due="fallback")
    settled(r, "y-today", choice=lines_of(r, y, "sheet: today"))
    lever_held(r, y, why, r.before_move, due="fallback", xRegistered=r.registered(x),
               receiptUnfenced=fenced(r, x) is False, noRegistration=not s.alive())
    end_terminal(r)
    fell = r.wait(lambda: lines_of(r, y, "fell back"), 90)
    r.quiet(2.0)
    settled(r, "fell-back", lines=fell, shownX=show(r, x), textX=show_text(r, x))
    choice = resumed(r, "resumed", x)
    time.sleep(3.0)
    settled(r, "x-resumed", choice=choice, shownX=show(r, x), textX=show_text(r, x))
    later, refused = refused_put(r, x)
    return sheet_extra(r, y, [("x", w)], receipt=receipt, lever=lever, dismissed=k2, refused=refused, later=later)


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
    # the releases this run runs under, read now and kept in the run's folder alone (private.json): the export
    # rewrites each, and they are never written into a set
    bgexport.capture_private(r.rig.root, r.rig.engine, bg.SMINOS, os.environ.get("BGMOVE_SMINOS_OLD"))
    try:
        extra = SCENARIOS[name](r) or {}
        path = r.finish(extra)
    finally:
        r.close()
    print(os.path.dirname(path))
    return path


# --- export ----------------------------------------------------------------------------------------------------------
def export(run_dir, name, report_only=False):
    """The set `name` (one of FIXTURE_SETS) from the run at run_dir (bgexport.export)."""
    if name not in {n for n, _, _ in FIXTURE_SETS}:
        raise SystemExit("refused: %r is not a fixture set (FIXTURE_SETS)" % name)
    out = os.path.join(FIXTURES, name)
    if os.path.dirname(os.path.realpath(out)) != FIXTURES:
        raise SystemExit("refused: %s is not a set folder of %s" % (out, FIXTURES))
    bgexport.export(run_dir, out, report_only)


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
