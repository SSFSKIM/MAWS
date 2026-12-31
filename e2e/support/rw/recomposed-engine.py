#!/usr/bin/env python3
"""RW10's recomposition: a terminal session that works as `<state>/plan.json` says, by what a message holds.

The process, its inbox and its real sminos bridge are life-engine.py's; what an engine and its mod would do in
a turn is played here: the rows on disk, the bridge's events, and the engine's own record of being busy.
    {"<words of a message>": [act, ...]}, an act one of
    {"say": text}  {"fill": rows, "of": bytes}  {"permit": command}  {"ask": question, "options": [...]}
    {"job": id, "command": text, "lines": n}  {"wait": name}   (until <state>/go-<name>)
    {"end": id}    (that job's own end, told as the engine tells it)
What its person types at the terminal goes to <state>/<session>.typed. What happened stands in <state>/<session>.did, a JSON line each.
"""
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import threading
import time
import uuid

spec = importlib.util.spec_from_file_location("life_engine", Path(__file__).resolve().with_name("life-engine.py"))
life = importlib.util.module_from_spec(spec)
spec.loader.exec_module(life)
import terminal

terminal.CAPS["ops"] = ["ping", "steer", "interrupt", "deliver", "read"]


class Mod(life.Mod):
    @property
    def marker(self):  # any words, as an engine takes them
        return self.context.command.get("text") or " "

    def _entry(self, cmd, reply):
        before = self.last
        super()._entry(cmd, reply)
        if cmd["op"] == "deliver" and self.last != before:
            self.job.frames.put({"entered": cmd["text"]})


class Session(life.Job):
    Mod = Mod

    def did(self, what, **more):
        with open(os.path.join(self.st, self.sid + ".did"), "a") as f:
            f.write(json.dumps({"did": what, "pid": self.pid, "at": time.time(), **more}) + "\n")

    def assistant(self, *content):
        ident = "msg_" + uuid.uuid4().hex
        self.write({"type": "assistant", "requestId": "req_" + uuid.uuid4().hex[:12], "message": {
            "id": ident, "model": "claude-opus-4-5", "role": "assistant", "type": "message", "content": list(content),
            "stop_reason": "tool_use" if content[-1]["type"] == "tool_use" else "end_turn"}})

    def result(self, use, text, **more):
        self.write({"type": "user", "toolUseResult": more, "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": use, "is_error": False, "content": text}]}})

    def raised(self, tool, shown):
        use = "toolu_" + uuid.uuid4().hex[:24]
        appearance = str(uuid.uuid4())
        self.assistant({"type": "tool_use", "id": use, "name": tool, "input": shown})
        self.status("waiting")
        self.mod._post({"type": "raised", "request": use, "appearance": appearance, "tool": tool, "agentId": None, "input": shown})
        self.did("raised", tool=tool, request=use)
        while True:
            answer = self.mod._exchange("/requests/%s/wait?ms=5000&appearance=%s" % (use, appearance))
            if answer:
                break
        decision, by = answer["decision"], answer["by"]
        outcome = "answered" if tool == "AskUserQuestion" and decision["behavior"] == "allow" else decision["behavior"]
        self.mod._post({"type": "settled", "request": use, "appearance": appearance, "winner": "other" if by == "cli" else "web", "outcome": outcome, "by": by})
        self.did("settled", request=use, decision=decision)
        self.status("busy")
        return use, decision

    def act(self, act):
        if "say" in act:
            self.assistant({"type": "text", "text": act["say"]})
        elif "fill" in act:
            for i in range(act["fill"]):
                self.assistant({"type": "text", "text": ("Reading %05d of the survey. " % i) + "The tide stood at mark %05d. " % i * (act["of"] // 32)})
        elif "permit" in act:
            shown = {"command": act["permit"], "description": act.get("why", "")}
            use, decision = self.raised("Bash", shown)
            self.result(use, "ok" if decision["behavior"] == "allow" else "The person said no", stdout="", stderr="", interrupted=False)
        elif "ask" in act:
            question = {"question": act["ask"], "header": act.get("header", "Which"), "multiSelect": False,
                        "options": [{"label": label, "description": ""} for label in act["options"]]}
            use, decision = self.raised("AskUserQuestion", {"questions": [question]})
            answers = (decision.get("updatedInput") or {}).get("answers") or {}
            self.result(use, "The person answered: " + json.dumps(answers), questions=[question], answers=answers)
        elif "job" in act:
            self.job(act)
        elif "end" in act:
            self.ended(act["end"])
        elif "wait" in act:
            self.did("waits", on=act["wait"])
            while not os.path.exists(os.path.join(self.st, "go-" + act["wait"])):
                time.sleep(.05)
        else:
            raise ValueError(act)

    def output(self, task):
        base = os.environ.get("CLAUDE_CODE_TMPDIR") or os.environ["TMPDIR"]
        return os.path.join(base, "claude-%d" % os.getuid(), re.sub("[^A-Za-z0-9]", "-", self.spec["cwd"]), self.sid, "tasks", task + ".output")

    def job(self, act):
        task, use = act["job"], "toolu_" + uuid.uuid4().hex[:24]
        path = self.output(task)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            for i in range(act["lines"]):
                f.write("pile %06d checked, the reading is within a hand of last year's\n" % i)
            f.write("The last pile is done.\n")
        self.assistant({"type": "tool_use", "id": use, "name": "Bash", "input": {"command": act["command"], "description": act["why"], "run_in_background": True}})
        self.uses = getattr(self, "uses", {})
        self.uses[task] = use
        self.result(use, "Command running in background with ID: %s. Output is being written to: %s. You will be notified when it completes." % (task, path),
                    stdout="", stderr="", interrupted=False, isImage=False, backgroundTaskId=task)
        self.did("job", task=task)

    def ended(self, task):
        text = ("<task-notification>\n<task-id>%s</task-id>\n<tool-use-id>%s</tool-use-id>\n<output-file>%s</output-file>\n<status>killed</status>\n"
                "<summary>Background command was stopped</summary>\n</task-notification>") % (task, self.uses.pop(task), self.output(task))
        self.write({"type": "user", "origin": {"kind": "task-notification"}, "message": {"role": "user", "content": text}})

    def typed(self):
        path = os.path.join(self.st, self.sid + ".typed")
        while True:
            if os.path.exists(path):
                text = Path(path).read_text()
                os.unlink(path)
                self.frames.put({"type": "user", "launch": True, "message": {"role": "user", "content": text}})
            time.sleep(.1)

    def serve_turns(self):
        threading.Thread(target=self.typed, daemon=True).start()
        while True:
            frame = self.frames.get()
            self.status("busy")
            self.entry(state="working", status="busy")
            turn = str(uuid.uuid4())
            self.mod.turn = turn
            self.mod._post({"type": "turn", "phase": "start", "turnId": turn, "agentId": None, "text": None})
            text = frame["entered"] if "entered" in frame else self.prompt(frame)
            self.did("took", text=text)
            plan = wake_engine.read_json(os.path.join(self.st, "plan.json")) or {}
            words, acts = next(((words, acts) for words, acts in plan.items() if words in text), (text[:60], [{"say": "Noted."}]))
            if not getattr(self, "named", False):  # the engine names a conversation by itself, in its first turn
                self.named = True
                if '"ai-title"' not in Path(self.spec["transcript"]).read_text():
                    self.write({"type": "ai-title", "aiTitle": words})
            for act in acts:
                self.act(act)
            self.write({"type": "system", "subtype": "turn_duration", "durationMs": 1200, "isMeta": False})
            if self.mod.turn == turn:
                self.mod.turn = None
                self.mod._post({"type": "turn", "phase": "complete", "turnId": turn, "agentId": None, "reason": "completed", "usage": None})
            self.status("shell" if getattr(self, "uses", None) else "idle")  # as the engine writes it while a job goes on
            self.entry(state="done", status="idle")
            self.did("rests")


wake_engine = life.wake_engine
if __name__ == "__main__":
    sys.exit(life.main(Session, __file__))
