#!/usr/bin/env python3
"""A scripted model stub for the bg-move rig: an HTTP server that answers the engine's /v1/messages with fixed
replies, so a real engine runs with no paid model. The engine is pointed at it with ANTHROPIC_BASE_URL."""
import http.server, json, re, socketserver, sys, threading, time


def event(t, data):
    d = {"type": t}
    d.update(data)
    return "event: %s\ndata: %s\n\n" % (t, json.dumps(d))


def sse(mid, model, blocks, stop):
    usage = {"input_tokens": 1, "output_tokens": 1, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
    out = event("message_start", {"message": {"id": mid, "type": "message", "role": "assistant", "model": model,
                                              "content": [], "stop_reason": None, "stop_sequence": None, "usage": usage}})
    for i, b in enumerate(blocks):
        if b["type"] == "text":
            out += event("content_block_start", {"index": i, "content_block": {"type": "text", "text": ""}})
            for part in b.get("parts") or [b["text"]]:
                out += event("content_block_delta", {"index": i, "delta": {"type": "text_delta", "text": part}})
        else:
            out += event("content_block_start", {"index": i, "content_block": {"type": "tool_use", "id": b["id"], "name": b["name"], "input": {}}})
            out += event("content_block_delta", {"index": i, "delta": {"type": "input_json_delta", "partial_json": json.dumps(b["input"])}})
        out += event("content_block_stop", {"index": i})
    out += event("message_delta", {"delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 1}})
    return out + event("message_stop", {})


def split_sse(text):
    """The events through the first text delta, and the rest."""
    cut = text.index("event: content_block_delta")
    cut = text.index("\n\n", cut) + 2
    return text[:cut], text[cut:]


def text_of(content):
    if isinstance(content, str):
        return content
    parts = []
    for b in content or []:
        if b.get("type") == "text":
            parts.append(b.get("text", ""))
        elif b.get("type") == "tool_result":
            parts.append("[tool_result %s]" % b.get("tool_use_id"))
    return "\n".join(parts)


class Stub:
    def __init__(self, hold, busy_sub=False, agents=1):
        self.busy_sub = busy_sub
        self.sub_ask = False
        self.sub_sheet = None       # a "PROBE-SUB sheet" agent's call of the question sheet's tool, then a held request
        self.end_with_message = False
        self.long_reply = False
        self.asked = False
        self.agents = agents
        self.requests = []          # (time, kind, raw)
        self.lock = threading.Lock()
        self.release = threading.Event()
        self.hold = hold
        self.n = 0
        self.agent_tool = None
        # Scripted turns: a prompt holding "RUN-<name>" is answered with scripts[name]'s tool calls, one per request,
        # then the text "done <name>". A call's id carries the prompt's place in the conversation, so a script run
        # again in a later turn starts over.
        self.scripts = {}
        self.bg_started = False     # BG-START launches its agents once: a later request can repeat the prompt's text
        self.tools = None
        self.pauses = {}            # id(blocks) -> seconds to pause after the first text delta (STREAM n)
        self.streaming = []         # when a paused reply's first part was sent
        self.dropped = []           # when a held reply found its request given up (the engine closed the connection)
        stub = self

        class H(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                self._json(200, {"ok": True})

            def _json(self, status, body):
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                n = int(self.headers.get("content-length", "0"))
                raw = self.rfile.read(n).decode("utf8", "replace")
                path = self.path.split("?")[0]
                if path.endswith("/count_tokens"):
                    return self._json(200, {"input_tokens": 1})
                if not path.endswith("/v1/messages"):
                    return self._json(404, {"type": "error", "error": {"type": "not_found_error", "message": "stub"}})
                body = json.loads(raw)
                blocks, stop = stub.answer(body, raw)
                pause = stub.pauses.pop(id(blocks), None)
                with stub.lock:
                    stub.n += 1
                    mid = "msg_stub_%d" % stub.n
                if body.get("stream") and pause:
                    # part of the reply, then a pause, then the rest: a reply being streamed, not a request waiting.
                    # The body is ended by closing the connection.
                    head, rest = split_sse(sse(mid, body.get("model"), blocks, stop))
                    self.send_response(200)
                    self.send_header("content-type", "text/event-stream")
                    self.send_header("connection", "close")
                    self.end_headers()
                    self.wfile.write(head.encode())
                    self.wfile.flush()
                    stub.streaming.append(time.time())
                    time.sleep(pause)
                    self.wfile.write(rest.encode())
                    self.wfile.flush()
                    self.close_connection = True
                elif body.get("stream"):
                    data = sse(mid, body.get("model"), blocks, stop).encode()
                    try:
                        self.send_response(200)
                        self.send_header("content-type", "text/event-stream")
                        self.send_header("content-length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    except (BrokenPipeError, ConnectionResetError):
                        # the engine gave up the request while its reply was held (a request cut at a move): the reply
                        # has no reader, which is what the scenario made; it is counted, not raised
                        stub.dropped.append(time.time())
                        self.close_connection = True
                else:
                    self._json(200, {"id": mid, "type": "message", "role": "assistant", "model": body.get("model"),
                                     "content": blocks, "stop_reason": stop, "stop_sequence": None,
                                     "usage": {"input_tokens": 1, "output_tokens": 1}})

        class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
            daemon_threads = True

        self.server = S(("127.0.0.1", 0), H)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def answer(self, body, raw):
        t = time.time()
        tools = [x.get("name") for x in body.get("tools") or []]
        msgs = body.get("messages") or []
        if not ("Bash" in tools or "Read" in tools):
            with self.lock:
                self.requests.append((t, "side", raw))
            return [{"type": "text", "text": "ok"}], "end_turn"
        first = text_of(msgs[0].get("content")) if msgs else ""
        if "PROBE-SUB sheet" in first and self.sub_sheet is not None:
            with self.lock:
                self.requests.append((t, "sub", raw))
            if "toolu_subask" not in raw:
                return [{"type": "tool_use", "id": "toolu_subask", "name": "mcp__sminos__AskUserQuestion",
                         "input": self.sub_sheet}], "tool_use"
            self.release.wait(self.hold)
            return [{"type": "text", "text": "sub done"}], "end_turn"
        if "PROBE-SUB quick" in first:
            with self.lock:
                self.requests.append((t, "sub", raw))
            return [{"type": "text", "text": "sub done"}], "end_turn"
        if "PROBE-SUB" in first:
            with self.lock:
                self.requests.append((t, "sub", raw))
            if self.sub_ask and not self.asked:
                self.asked = True
                return [{"type": "tool_use", "id": "toolu_ask%d" % int(t * 1000), "name": "Bash",
                         "input": {"command": "touch probe-asked-file", "description": "sub asks"}}], "tool_use"
            if self.busy_sub and not self.release.is_set():
                time.sleep(0.5)
                return [{"type": "tool_use", "id": "toolu_s%d" % int(t * 1000), "name": "Bash",
                         "input": {"command": "sleep 2", "description": "sub sleep"}}], "tool_use"
            self.release.wait(self.hold)
            return [{"type": "text", "text": "sub done"}], "end_turn"
        with self.lock:
            self.requests.append((t, "main", raw))
        if self.agent_tool is None:
            self.agent_tool = "Agent" if "Agent" in tools else ("Task" if "Task" in tools else None)
            schema = [x for x in body.get("tools") if x.get("name") == self.agent_tool]
            if schema:
                print("agent tool %s props %s" % (self.agent_tool, list(schema[0].get("input_schema", {}).get("properties", {}).keys())), file=sys.stderr, flush=True)
        if self.tools is None:
            self.tools = tools
        last = msgs[-1] if msgs else {}
        lt = text_of(last.get("content"))
        has_result = "[tool_result" in lt
        scripted = self.scripted(msgs, raw)
        if scripted:
            return scripted
        if "BG-START" in lt and not has_result and not self.bg_started:
            self.bg_started = True
            return [{"type": "tool_use", "id": "toolu_bg%d" % i, "name": self.agent_tool,
                     "input": {"description": "probe sub %d" % i, "prompt": "PROBE-SUB hold %d" % i, "subagent_type": "general-purpose",
                               "run_in_background": True}} for i in range(self.agents)], "tool_use"
        m2 = re.search(r"BUSYTWO (\d+)", raw)
        if m2 and "toolu_two_b" not in raw:
            step = "a" if "toolu_two_a" not in raw else "b"
            return [{"type": "tool_use", "id": "toolu_two_%s" % step, "name": "Bash",
                     "input": {"command": "sleep %s" % m2.group(1), "description": "probe sleep %s" % step}}], "tool_use"
        m = re.search(r"STREAM (\d+)", lt)
        if m and not has_result:
            blocks = [{"type": "text", "text": "STREAMED begun, then the rest", "parts": ["STREAMED begun", ", then the rest"]}]
            self.pauses[id(blocks)] = int(m.group(1))
            return blocks, "end_turn"
        m = re.search(r"SLOW (\d+)", lt)
        if m and not has_result:
            time.sleep(int(m.group(1)))
            return [{"type": "text", "text": "slow ok"}], "end_turn"
        m = re.search(r"BUSY (\d+)", lt)
        if m and not has_result:
            return [{"type": "tool_use", "id": "toolu_busy%d" % t, "name": "Bash",
                     "input": {"command": "sleep %s" % m.group(1), "description": "probe sleep"}}], "tool_use"
        if self.long_reply and "WARMUP" in lt and not has_result:
            return [{"type": "text", "text": "\n".join("line %d of a long answer the person scrolls through" % i for i in range(400))}], "end_turn"
        if self.end_with_message and "mcp__to-human__message" in tools and "toolu_msg" not in lt and not (has_result and "toolu_msg" in raw[-3000:]):
            return [{"type": "tool_use", "id": "toolu_msg%d" % int(t * 1000), "name": "mcp__to-human__message",
                     "input": {"text": "done", "final": True}}], "tool_use"
        return [{"type": "text", "text": "ok"}], "end_turn"

    def scripted(self, msgs, raw):
        for i in range(len(msgs) - 1, -1, -1):
            content = msgs[i].get("content")
            if msgs[i].get("role") != "user" or "[tool_result" in text_of(content):
                continue
            m = re.search(r"RUN-([A-Za-z0-9]+)", text_of(content))
            if not m or m.group(1) not in self.scripts:
                return None
            name = m.group(1)
            steps = self.scripts[name]
            prefix = "toolu_%s%d_" % (name, i)
            done = len(set(re.findall(re.escape(prefix) + r"\d+", raw)))
            if done >= len(steps):
                return [{"type": "text", "text": "done %s" % name}], "end_turn"
            step = steps[done]
            if callable(step):
                step = step()
            if step.get("type") == "text":
                return [step], "end_turn"
            return [{"type": "tool_use", "id": prefix + str(done), "name": step["name"], "input": step["input"]}], "tool_use"
        return None

    def first_main_with(self, marker, since):
        with self.lock:
            for t, kind, raw in self.requests:
                if t >= since and kind == "main" and marker in raw:
                    return t
        return None
