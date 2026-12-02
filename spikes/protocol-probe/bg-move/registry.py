#!/usr/bin/env python3
"""Board 940: what the holder registry (sessions/<pid>.json), the jobs dir and the projects dir hold before ←, after it,
after a delivery to the successor and after the return; and each bridge's /status. Reuses bgmove.py's rig, and takes
the same environment (BGMOVE_ENGINE, BGMOVE_ROOT, BGMOVE_SMINOS). The report is written into the run's directory."""
import glob, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bgmove as bg  # noqa: E402  (the rig, beside this file)

def state(rig):
    cfg = rig.cfg
    reg = {}
    for f in sorted(glob.glob(os.path.join(cfg, "sessions", "*.json"))):
        try:
            reg[os.path.basename(f)] = json.load(open(f))
        except Exception as e:
            reg[os.path.basename(f)] = "unreadable: %s" % e
    tr = {}
    for f in sorted(glob.glob(os.path.join(cfg, "projects", "*", "*.jsonl"))):
        rows = [json.loads(l) for l in open(f) if l.strip()]
        tr[os.path.basename(f)[:8]] = {"rows": len(rows), "types": [r.get("type") for r in rows][:6],
                                       "continuedIn": [r.get("continuedInSessionId") for r in rows if r.get("type") == "continued-in"]}
    jobs = {}
    for f in sorted(glob.glob(os.path.join(cfg, "jobs", "*", "state.json"))):
        j = json.load(open(f))
        jobs[f.split("/")[-2]] = {k: j.get(k) for k in ("state", "sessionId", "resumeSessionId", "template", "interactiveLineage", "linkScanPath")}
    bdir = os.path.join(rig.smh, "bridge")
    socks = sorted(os.listdir(bdir)) if os.path.isdir(bdir) else []
    status = {}
    for s in socks:
        if s.endswith(".sock"):
            try:
                st, body = bg.bridge_call(os.path.join(bdir, s), "GET", "/status")
                b = json.loads(body) if body else None
                status[s[:8]] = {"http": st, "session": (b or {}).get("session"), "launch": (b or {}).get("launch"), "pid": (b or {}).get("pid"),
                                 "bridge": (b or {}).get("bridge"), "moved": (b or {}).get("moved"), "keys": sorted((b or {}).keys())}
            except Exception as e:
                status[s[:8]] = "error %s" % e
    return {"at": time.time(), "registry": reg, "transcripts": tr, "jobs": jobs, "bridges": socks, "status": status,
            "screen": [l for l in rig.screen().rstrip().splitlines() if l.strip()][-4:]}

def main():
    engine = bg.need("BGMOVE_ENGINE")
    stub = bg.p2.Stub(60, False, 1)
    rig = bg.Rig(engine, stub, True)
    rep = {"root": rig.root}
    try:
        if not rig.wait(lambda e: e.get("ev") == "session.start", 40):
            raise SystemExit("no session.start")
        time.sleep(3.0)
        rig.keys("WARMUP hello", literal=True); rig.keys("Enter")
        rig.wait(lambda e: e.get("ev") == "turn.start", 20); time.sleep(4.0)
        rep["before"] = state(rig)
        old = next((e.get("sid") for e in rig.events() if e.get("ev") == "session.start"), None)
        rep["old"] = old
        rig.keys("Left"); time.sleep(3.0)
        rep["moved_3s"] = state(rig)
        time.sleep(9.0)
        rep["moved_12s"] = state(rig)
        sock = os.path.join(rig.smh, "bridge", "%s.sock" % old)
        rep["deliver_old"] = bg.bridge_call(sock, "POST", "/command?wait=5000", {"op": "deliver", "key": {"writer": "hub/m1", "seq": 1}, "text": "MKAFTER words"})
        succ = json.loads(rep["deliver_old"][1]).get("successor")
        rep["successor"] = succ
        st, ev = bg.bridge_call(sock, "GET", "/events", read_first_line=True)
        rep["old_snapshot_session_info"] = json.loads(ev.split("\n", 1)[0]).get("sessionInfo") if ev else None
        if succ:
            rep["deliver_succ"] = bg.bridge_call(os.path.join(rig.smh, "bridge", "%s.sock" % succ), "POST", "/command?wait=5000", {"op": "deliver", "key": {"writer": "hub/m1", "seq": 2}, "text": "MKSUCC words"})
            time.sleep(4.0)
        rep["delivered"] = state(rig)
        rig.keys("Enter"); time.sleep(8.0)
        rep["returned"] = state(rig)
    finally:
        rig.close()
        stub.release.set()
    out = os.path.join(rig.root, "registry.json")
    json.dump(rep, open(out, "w"), indent=1, ensure_ascii=False)
    print(out)

if __name__ == "__main__":
    main()
