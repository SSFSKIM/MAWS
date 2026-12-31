#!/usr/bin/env python3
"""RW10 G8: wake_engine's real background process also holds a sminos bridge.
Only the engine and its mod are stand-ins; the bridge child is the installed
code of the job's version. Its parent is the same pid that owns the inbox.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

tests = Path(os.environ["LIFE_ROOT"]) / "sminos/tests"
sys.path[:0] = [str(tests), str(tests / "rw2")]
import wake_engine
from terminal import Terminal, CLI


class Mod(Terminal):
    # RW2's owner delivery: one key, an actual append, then the row's uuid.
    @property
    def marker(self):
        text = self.context.command.get("text")
        return text if text in ("life-owner-marker", "life-resume-marker") else "unexpected"


class Job(wake_engine.Helper):
    mod = None
    Mod = Mod

    def turns(self):
        hook = {"hook_event_name": "SessionStart", "session_id": self.sid,
                "source": "startup" if self.spec["message"] is not None else "resume",
                "transcript_path": self.spec["transcript"], "cwd": self.spec["cwd"]}
        subprocess.run([sys.executable, "-IB", str(CLI), "record"], input=json.dumps(hook),
                       text=True, check=True, timeout=15)
        mod = self.Mod(os.environ, os.getcwd(), self.sid, 0, "small", lambda *_: None)
        # Do not call Terminal.start: that would seed unrelated transcript rows.
        mod.proc = subprocess.Popen([sys.executable, "-IB", str(CLI), "bridge",
                                     "--session", self.sid, "--launch=" + mod.launch],
                                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
        hello = json.loads(mod.proc.stdout.readline())
        assert hello["op"] == "hello" and hello["socket"] == mod.sock
        mod.nonce = hello["nonce"]
        mod.last = hello["seed"].get("main")
        mod.delivered = hello["kept"]["delivered"]
        mod.job = self
        mod._spawn(mod._commands)
        mod._resync()
        self.mod = mod
        self.serve_turns()

    def serve_turns(self):
        super().turns()

    def write(self, row):
        row["parentUuid"] = self.mod.last
        super().write(row)
        self.mod.last = row["uuid"]
        self.mod._post({"type": "row-seen", "uuid": row["uuid"], "door": "append", "agentId": None})

    def cleanup(self, *_):
        if self.mod:
            self.mod.close()
        super().cleanup()


def main(job, here):
    wake_engine.HERE = str(Path(here).resolve())
    wake_engine.Helper = job
    settings = wake_engine.value(sys.argv, "--settings")
    if settings and "--bg" in sys.argv:
        os.environ["SMINOS_LAUNCH"] = json.loads(Path(settings).read_text())["env"]["SMINOS_LAUNCH"]
    if "--bg" in sys.argv and "hold-another-call" in sys.argv[-1]:
        state = Path(wake_engine.state())
        (state / "waiting").touch()
        until = time.monotonic() + 90
        while (state / "hold").exists() and time.monotonic() < until:
            time.sleep(.02)
        (state / "waiting").unlink()
    status = wake_engine.main(sys.argv[1:])
    if sys.argv[1] == "stop" and status == 0:
        # The real supervisor writes this for both a halt and a person's
        # stop. sminos alone knows which one it asked for (sminos_press).
        path = wake_engine.row_path(sys.argv[2])
        row = wake_engine.read_json(path)
        wake_engine.write_json(path, dict(row, state="stopped", detail="stopped"))
    return status


if __name__ == "__main__":
    sys.exit(main(Job, __file__))
