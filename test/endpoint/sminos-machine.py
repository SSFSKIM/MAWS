"""One machine's sminos, as session-move-sminos.local.test.ts works it: `sminos-machine.py <verb> <JSON>`, in the environment
of that machine (HOME, SMINOS_HOME, MAWS_USER_DATA), SMINOS_TREE the sminos under test. One line of JSON answers.

A session here has no engine: `serve` is its process, registered as the engine registers one, with the inbox sminos
writes to. What arrives there is read at once, as rows of its transcript, except while a file `unread` lies beside the
transcripts. sminos's own daemon, uplink and the steps of a move (sminos_home) are the real ones.
"""
import contextlib
import json
import os
import signal
import socket
import subprocess
import sys
import time

SCRIPTS = os.path.join(os.environ["SMINOS_TREE"], "skills", "sminos", "scripts")
sys.path.insert(0, SCRIPTS)
CLAUDE = os.path.join(os.environ["HOME"], ".claude")
TALKS = os.path.join(CLAUDE, "projects", "p-work")


def transcript(sid):
    return os.path.join(TALKS, sid + ".jsonl")


def add(sid, *rows):
    with open(transcript(sid), "a", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps({"sessionId": sid, **r}) + "\n")


def record(pid):
    return os.path.join(CLAUDE, "sessions", "%d.json" % pid)


def cli(*args, sid=None, text=None):
    env = {**os.environ, **({"CLAUDE_CODE_SESSION_ID": sid} if sid else {})}
    p = subprocess.run([sys.executable, os.path.join(SCRIPTS, "sminos_cli.py"), *args], env=env, input=text,
                       cwd=os.environ["WORK"], capture_output=True, text=True, timeout=60)
    return {"code": p.returncode, "out": p.stdout.strip(), "err": p.stderr.strip()}


# ------------------------------------------------------------ the session's process


def serve(sid, name):
    """The process: named to the engine's registry, ended by TERM. It ends with its machine's folder too."""
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    sock = os.path.join(os.environ["ROOT"], "i-%s-%d" % (sid[:4], os.getpid()))
    srv = socket.socket(socket.AF_UNIX)
    srv.bind(sock)
    srv.listen(8)
    srv.settimeout(0.5)
    with open(record(os.getpid()), "w", encoding="utf-8") as f:
        json.dump({"pid": os.getpid(), "sessionId": sid, "cwd": os.environ["WORK"], "kind": "bg", "name": name,
                   "nameSource": "user", "status": "idle", "messagingSocketPath": sock}, f)
    waiting = []
    try:
        while os.path.isdir(TALKS):
            if waiting and not os.path.exists(os.path.join(TALKS, "unread")):
                add(sid, *waiting)
                waiting = []
            try:
                c, _ = srv.accept()
            except socket.timeout:
                continue
            with c:
                buf = b""
                while chunk := c.recv(65536):
                    buf += chunk
                for line in buf.splitlines():
                    text = json.loads(line)["message"]["content"]
                    waiting.append({"type": "attachment", "attachment": {
                        "type": "queued_command", "prompt": "envelope",
                        "origin": {"kind": "peer", "body": text.partition("\n")[2].rpartition("\n")[0]}}})
                if not os.path.exists(os.path.join(TALKS, "unread")):
                    add(sid, *waiting)
                    waiting = []
    finally:
        for path in (record(os.getpid()), sock):
            with contextlib.suppress(FileNotFoundError):
                os.unlink(path)


def running(sid):
    for n in os.listdir(os.path.join(CLAUDE, "sessions")):
        with contextlib.suppress(OSError, ValueError):
            with open(os.path.join(CLAUDE, "sessions", n), encoding="utf-8") as f:
                r = json.load(f)
            if r["sessionId"] == sid:
                return r["pid"]
    return None


def opened(sid, name):
    os.makedirs(TALKS, exist_ok=True)
    if not os.path.exists(transcript(sid)):
        # `plan`: a stopped one is held for its mode and never woken, since there is no engine to wake it
        add(sid, {"type": "user", "cwd": os.environ["WORK"], "permissionMode": "plan",
                  "message": {"role": "user", "content": "work"}})
    subprocess.Popen([sys.executable, os.path.realpath(__file__), "serve", json.dumps([sid, name])],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)
    until(lambda: running(sid))
    hook(sid, "SessionStart")
    return {"pid": running(sid)}


def hook(sid, event):
    return cli("record", sid=sid, text=json.dumps({"session_id": sid, "cwd": os.environ["WORK"],
                                                   "hook_event_name": event, "transcript_path": transcript(sid)}))


def closed(sid):
    pid = running(sid)
    if pid:
        os.kill(pid, signal.SIGTERM)
        until(lambda: running(sid) is None)
    return {"pid": pid}


def until(pred, bound=20):
    end = time.monotonic() + bound
    while not pred():
        if time.monotonic() > end:
            raise RuntimeError("it did not come")
        time.sleep(0.05)


# ------------------------------------------------------------ sminos


def step(name, *args):
    """A step of the move, or its answer's refusal in its own words."""
    import sminos_home as H
    try:
        return getattr(H, name)(*args)
    except H.Refused as e:
        return {"refused": str(e)}


def told(sid, text):
    """The session sends its human a message, by the message tool, and its turn ends on that call."""
    n = "toolu_%d" % time.time_ns()
    add(sid, {"type": "assistant", "uuid": n, "message": {"role": "assistant", "content": [
        {"type": "tool_use", "id": n, "name": "mcp__to-human__message", "input": {"text": text}}]}},
        {"type": "user", "uuid": n + "-sent", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": n, "content": "Message sent to the human."}]}})
    return hook(sid, "Stop")


def heard(sid):
    """The messages in its conversation here, in order."""
    out = []
    with contextlib.suppress(FileNotFoundError), open(transcript(sid), encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r["type"] == "attachment":
                out.append(r["attachment"]["origin"]["body"])
    return out


def own(sid):
    """What this machine wrote of the session, and what the hub made of it: [[kind, home, taken|refused|waiting]]."""
    import sminos as S
    import sminos_home as H
    p = S.member_project_now(sid) or next(x for x in map(S.known_project, H._logs_here()) if x.name == "app")
    out = [[e["kind"], S.threads_module().home_of(e), H._judged(p, [e])] for e in S._own_events(p, sid)]
    if any(state == "waiting" for *_, state in out):
        H._ask_have(p)   # the hub says what it holds only when it is asked: the next look has it
    return out


def aim(sid, ref):
    """The machine a session went to is an active one from now on: what a `moved` written again after a refusal meets."""
    import sminos as S
    import sminos_marker as marker
    m = marker.read(sid)
    S.write_json(marker.path_of(sid), {**m, "machine": {**m["machine"], "ref": ref}})


def org():
    with contextlib.suppress(OSError, ValueError), \
            open(os.path.join(os.environ["SMINOS_HOME"], "daemon", "org.json"), encoding="utf-8") as f:
        return json.load(f)
    return {}


if __name__ == "__main__":
    verb, args = sys.argv[1], json.loads(sys.argv[2])
    kw = args.pop() if args and isinstance(args[-1], dict) and args[-1].get("kw") else {}
    kw.pop("kw", None)
    got = globals()[verb](*args, **kw)
    print(json.dumps(got, ensure_ascii=False, default=str))
