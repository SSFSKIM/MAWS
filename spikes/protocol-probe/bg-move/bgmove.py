#!/usr/bin/env python3
"""What ← ("for agents") does to a terminal session, as a plugin and the sminos bridge see it.

A real engine in a tmux pty, isolated HOME and SMINOS_HOME, a scripted model stub (stub.py). probe-m logs every hook
and command result, with its module instance, session id and process, to <root>/run/events.jsonl; the sminos plugin is
loaded too, to see where its bridge child runs.

Every machine path comes from the environment:
  BGMOVE_ENGINE  the engine binary to run (required)
  BGMOVE_ROOT    a scratch directory the rig may fill (required): runs/<run>/, each with the plugin's copy and run/
  BGMOVE_SMINOS  the sminos plugin directory of a doperpowers checkout (required unless --no-sminos)

usage: bgmove.py [--no-sminos]
"""
import json, os, re, shlex, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import stub as p2  # noqa: E402  (the model stub, beside this file)


def need(name):
    value = os.environ.get(name)
    if not value:
        raise SystemExit("%s is not set (see this file's header)" % name)
    return value


P = os.path.abspath(need("BGMOVE_ROOT"))
SMINOS = os.environ.get("BGMOVE_SMINOS")  # the sminos plugin directory


def stage(root):
    """The plugin and its command pipe, copied into the run's directory: the plugin finds run/ and cmdpipe.py beside
    its own directory, and the engine writes its generated types into the copy, never into the repository. Each run
    has its own copy, so a process a run left behind can write nothing into the next run's record."""
    shutil.copytree(os.path.join(HERE, "probe-m"), os.path.join(root, "probe-m"))
    shutil.copy(os.path.join(HERE, "cmdpipe.py"), os.path.join(root, "cmdpipe.py"))


class Rig:
    def __init__(self, engine, stub, sminos=True, allow=(), extra_env=None, terminal=True):
        if sminos and not SMINOS:
            raise SystemExit("BGMOVE_SMINOS is not set (or pass --no-sminos)")
        self.engine = engine
        self.sminos = sminos
        self.root = os.path.join(P, "runs", "bgmove-%d" % int(time.time()))
        self.home = os.path.join(self.root, "home")
        self.cfg = os.path.join(self.home, ".claude")
        # The working folder sits outside every home: the engine reads each ancestor's CLAUDE.md (and .claude/CLAUDE.md)
        # into the transcript as project instructions, so a folder under a person's home would copy theirs in.
        stamp = os.path.basename(self.root).split("-")[-1]
        self.work = "/tmp/bgmw%s/work" % stamp
        self.smh = "/tmp/bgm%s" % stamp[-6:]   # short: the bridge's socket path has a 103-byte limit
        self.debug = os.path.join(self.root, "debug.log")
        self.run = os.path.join(self.root, "run")
        self.tmux = ["tmux", "-L", "bgm-%d" % os.getpid(), "-f", "/dev/null"]
        os.makedirs(self.cfg)
        os.makedirs(os.path.join(self.root, "debug"))
        os.makedirs(self.work)
        os.makedirs(self.smh, mode=0o700)
        trusted = {"hasTrustDialogAccepted": True}
        with open(os.path.join(self.cfg, ".claude.json"), "w") as f:
            json.dump({"hasCompletedOnboarding": True, "theme": "light",
                       "projects": {self.work: trusted, os.path.realpath(self.work): trusted}}, f)
        with open(os.path.join(self.cfg, "settings.json"), "w") as f:
            json.dump({"permissions": {"allow": ["Bash(sleep:*)", "Agent"] + list(allow)}}, f)
        subprocess.run(["git", "-c", "init.defaultBranch=main", "init", "-q", self.work], check=True)
        stage(self.root)
        os.makedirs(self.run)
        for name in ("cmd", "events.jsonl"):
            open(os.path.join(self.run, name), "w").close()
        path = ":".join(p for p in os.environ["PATH"].split(":") if "cmux" not in p)
        # USER, DAEMON_HOST (sminos's machine name) and TMPDIR are neutral, so neither the account, the machine nor its
        # per-user temporary folder is written into a transcript or a bridge's answers.
        env = {"PATH": path, "TERM": "xterm-256color", "LANG": os.environ.get("LANG", "en_US.UTF-8"),
               "USER": "probe", "DAEMON_HOST": "probe-host", "HOME": self.home, "CLAUDE_CONFIG_DIR": self.cfg,
               "SMINOS_HOME": self.smh,
               "ANTHROPIC_BASE_URL": "http://127.0.0.1:%d" % stub.port, "ANTHROPIC_AUTH_TOKEN": "stub",
               "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1", "DISABLE_AUTOUPDATER": "1",
               "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "TMPDIR": "/tmp",
               # every process the engine starts (the background host's workers too) writes its debug log here, as
               # <session id>.txt: the evidence of where a turn ended
               "CLAUDE_CODE_DEBUG_LOGS_DIR": os.path.join(self.root, "debug"), "DEBUG_SDK": "1"}
        env.update(extra_env or {})
        self.env = env
        if sminos:
            r = subprocess.run([os.path.join(SMINOS, "skills/sminos/scripts/sminos"), "project", "init", "--name", "bgm"],
                               cwd=self.work, env=env, capture_output=True, text=True)
            print("project init:", r.returncode, r.stderr[-200:], file=sys.stderr)
        dirs = ["--plugin-dir %s" % shlex.quote(os.path.join(self.root, "probe-m"))]
        if sminos:
            dirs.append("--plugin-dir %s" % shlex.quote(SMINOS))
        envs = " ".join("%s=%s" % (k, shlex.quote(v)) for k, v in env.items())
        self.argv_tail = "%s --model claude-haiku-4-5" % " ".join(dirs)
        inner = "cd %s && exec env -i %s %s %s --debug-file %s" % (
            shlex.quote(self.work), envs, shlex.quote(engine), self.argv_tail, shlex.quote(self.debug))
        if terminal:   # without one, the caller starts its own engine (a stream-json session, as MAWS runs one)
            subprocess.run(self.tmux + ["new-session", "-d", "-s", "bgm", "-x", "160", "-y", "45",
                                        "/bin/bash --noprofile --norc -c %s" % shlex.quote(inner)], check=True)

    def events(self):
        out = []
        with open(os.path.join(self.run, "events.jsonl")) as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
        return out

    def wait(self, pred, seconds):
        end = time.time() + seconds
        while time.time() < end:
            for e in self.events():
                if pred(e):
                    return e
            time.sleep(0.1)
        return None

    def screen(self):
        return subprocess.run(self.tmux + ["capture-pane", "-p", "-t", "bgm"], capture_output=True, text=True).stdout

    def keys(self, *ks, literal=False):
        for k in ks:
            # not checked: a terminal that exited (/background frees it) has no pane to send to
            subprocess.run(self.tmux + ["send-keys", "-t", "bgm"] + (["-l"] if literal else []) + [k], capture_output=True)
            time.sleep(0.3)

    def cmd(self, line):
        with open(os.path.join(self.run, "cmd"), "a") as f:
            f.write(line + "\n")

    def procs(self):
        out = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], capture_output=True, text=True).stdout
        rows = []
        for l in out.splitlines():
            if self.root in l or "bgm-%d" % os.getpid() in l:
                rows.append(l.strip()[:260])
        socks = sorted(os.listdir(os.path.join(self.smh, "bridge"))) if os.path.isdir(os.path.join(self.smh, "bridge")) else []
        return rows, socks

    def close(self):
        mine = lambda l: self.root in l or self.smh in l or os.path.dirname(self.work) in l
        out = subprocess.run(["ps", "-axo", "pid=,command="], capture_output=True, text=True).stdout
        # The background host's own directory (/tmp/cc-daemon-<uid>/<hash>/) is named by the workers this rig started;
        # its spares name only it, so they are found by it.
        hosts = {m for l in out.splitlines() if mine(l) for m in re.findall(r"/cc-daemon-\d+/[0-9a-f]{8}/", l)}
        subprocess.run(self.tmux + ["kill-server"], capture_output=True)
        time.sleep(1.0)
        out = subprocess.run(["ps", "-axo", "pid=,command="], capture_output=True, text=True).stdout
        for l in out.splitlines():
            if mine(l) or any(h in l for h in hosts):
                pid = int(l.split()[0])
                if pid != os.getpid():
                    try:
                        os.kill(pid, 15)
                    except OSError:
                        pass
        # the background host's folder for this run's config (/tmp/cc-daemon-<uid>/<first 8 hex of sha256(config)>)
        import hashlib
        host = "/tmp/cc-daemon-%d/%s" % (os.getuid(), hashlib.sha256(self.cfg.encode()).hexdigest()[:8])
        shutil.rmtree(host, ignore_errors=True)


def bridge_call(sock, method, url, body=None, read_first_line=False):
    import socket as _s
    c = _s.socket(_s.AF_UNIX, _s.SOCK_STREAM)
    c.settimeout(10)
    c.connect(sock)
    data = b"" if body is None else json.dumps(body).encode()
    req = "%s %s HTTP/1.1\r\nHost: bridge\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n" % (method, url, len(data))
    c.sendall(req.encode() + data)
    buf = b""
    try:
        while True:
            chunk = c.recv(65536)
            if not chunk:
                break
            buf += chunk
            if read_first_line and b"\r\n\r\n" in buf and b"\n" in buf.split(b"\r\n\r\n", 1)[1]:
                break
    except OSError:
        pass
    c.close()
    head, _, rest = buf.partition(b"\r\n\r\n")
    return head.split(b"\r\n", 1)[0].decode(), rest.decode("utf8", "replace")


def main():
    engine = need("BGMOVE_ENGINE")
    sminos = "--no-sminos" not in sys.argv
    stub = p2.Stub(60, False, 1)
    rig = Rig(engine, stub, sminos)
    report = {"root": rig.root}

    def snap(label):
        rows, bridges = rig.procs()
        report[label] = {"screen": [l for l in rig.screen().rstrip().splitlines() if l.strip()][-8:], "procs": rows, "bridges": bridges}

    def ask(label, *lines):
        mark = len(rig.events())
        for l in lines:
            rig.cmd(l)
        time.sleep(4.0)
        report[label + "_events"] = rig.events()[mark:]

    try:
        if not rig.wait(lambda e: e.get("ev") == "session.start", 40):
            raise SystemExit("no session.start:\n" + rig.screen())
        time.sleep(3.0)
        rig.keys("WARMUP hello", literal=True)
        rig.keys("Enter")
        rig.wait(lambda e: e.get("ev") == "turn.start", 20)
        time.sleep(3.0)
        snap("before")
        ask("before", "info b1", "submit s1 MKBEFORE words before the move")
        time.sleep(2.0)
        old_sid = next((e.get("sid") for e in rig.events() if e.get("ev") == "session.start"), None)
        old_sock = os.path.join(rig.smh, "bridge", "%s.sock" % old_sid)
        report["old_sid"] = old_sid
        report["deliver_before"] = bridge_call(old_sock, "POST", "/command?wait=5000", {"op": "deliver", "key": {"writer": "hub/m1", "seq": 1}, "text": "MKVIABEFORE the person's words"})
        time.sleep(3.0)
        # the move
        mark = len(rig.events())
        rig.keys("Left")
        time.sleep(8.0)
        snap("moved")
        # the daemon's processes under this rig: argv and environment of each engine it started
        out = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], capture_output=True, text=True).stdout
        rows = [l.split(None, 2) for l in out.splitlines() if l.strip()]
        daemons = [int(r[0]) for r in rows if (rig.root in r[2] or os.path.dirname(rig.work) in r[2]) and "daemon run" in r[2]]
        tree, frontier = [], list(daemons)
        while frontier:
            pid = frontier.pop()
            for r in rows:
                if int(r[1]) == pid:
                    tree.append(int(r[0]))
                    frontier.append(int(r[0]))
        report["daemon_tree"] = []
        for pid in tree:
            cmd = subprocess.run(["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
            envs = subprocess.run(["ps", "eww", "-o", "command=", "-p", str(pid)], capture_output=True, text=True).stdout
            keys = sorted({w.split("=", 1)[0] for w in envs.split() if "=" in w and w.split("=", 1)[0].isupper()})
            vals = {w.split("=", 1)[0]: w.split("=", 1)[1][:80] for w in envs.split() if "=" in w and w.split("=", 1)[0] in ("CLAUDE_CODE_SESSION_KIND", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_BG_BACKEND", "CLAUDE_BG_SOURCE", "CLAUDE_CODE_AGENT", "CLAUDE_CODE_SESSION_NAME")}
            report["daemon_tree"].append({"pid": pid, "cmd": cmd[:300], "envkeys": [k for k in keys if k.startswith(("CLAUDE", "SMINOS", "CC_", "BG"))], "vals": vals})
        report["move_events"] = rig.events()[mark:]
        time.sleep(8.0)   # a heartbeat or two: the bridge notices, and sminos names the successor
        report["deliver_after"] = bridge_call(old_sock, "POST", "/command?wait=5000", {"op": "deliver", "key": {"writer": "hub/m1", "seq": 2}, "text": "MKVIAAFTER the person's words"})
        succ = json.loads(report["deliver_after"][1]).get("successor")
        if succ:
            report["deliver_successor"] = bridge_call(os.path.join(rig.smh, "bridge", "%s.sock" % succ), "POST", "/command?wait=5000", {"op": "deliver", "key": {"writer": "hub/m1", "seq": 3}, "text": "MKVIASUCC the person's words"})
            time.sleep(3.0)
        status, text = bridge_call(old_sock, "GET", "/events", read_first_line=True)
        report["old_snapshot_session_info"] = json.loads(text.split("\n", 1)[0]).get("sessionInfo") if text else None
        ask("moved", "info m1")
        sids = sorted({e.get("sid") for e in rig.events() if isinstance(e.get("sid"), str) and len(e.get("sid")) == 36})
        report["sids"] = sids
        # back: Enter on the agent view ("enter to return")
        mark = len(rig.events())
        rig.keys("Enter")
        time.sleep(8.0)
        snap("returned")
        report["return_events"] = rig.events()[mark:]
        ask("returned", "info r1", "submit s3 MKRETURNED words after the return")
        time.sleep(3.0)
        snap("end")
        env = dict(os.environ, SMINOS_HOME=rig.smh, HOME=rig.home)
        who = os.path.join(SMINOS, "skills/sminos/scripts/sminos") if sminos else None
        for sid in report.get("sids", []) if who else []:
            r = subprocess.run([who, "who", "--session", sid], cwd=rig.work, env=env, capture_output=True, text=True)
            report.setdefault("who", {})[sid] = (r.stdout + r.stderr)[-600:]
        report["stub_main_markers"] = [(round(t, 2), [m for m in ("MKBEFORE", "MKVIABEFORE", "MKVIAAFTER", "MKVIASUCC", "MKRETURNED") if m in raw])
                                       for t, kind, raw in stub.requests if kind == "main"]
    finally:
        rig.close()
        stub.release.set()
    out = os.path.join(rig.root, "report.json")
    with open(out, "w") as f:
        json.dump(report, f, indent=1, ensure_ascii=False)
    print(out)


if __name__ == "__main__":
    main()
