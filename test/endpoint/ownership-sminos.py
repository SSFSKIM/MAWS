"""P6 local fixture: the real sminos statement on a disposable RL10 link.
Only ownership is served; no daemon or session runs. The test supplies
a scratch HOME, SMINOS_HOME and endpoint via MAWS_USER_DATA.
"""
import json
import os
from pathlib import Path
import sys
import time
import uuid

sys.path.insert(0, str(Path(os.environ["SMINOS_TREE"]) / "skills/sminos/scripts"))
import sminos
import sminos_records as records
import sminos_rl10 as rl10
import sminos_threads as threads

home = Path(os.environ["SMINOS_HOME"])
(home / "daemon").mkdir(parents=True, exist_ok=True)
(Path.home() / ".claude/sessions").mkdir(parents=True, exist_ok=True)
info = rl10.find()
link = rl10.Connection.dial(info["socket"])
identity = rl10.welcomed(link.handshake(rl10.hello_frame(info["token"], "test", {"read_only": False, "ceiling": "settings"})))
project = sminos.machine_project(identity["org"], identity["name"])
owner, other = sys.argv[1:]
ids = {}


def joined(sid, **fields):
    sminos.log_append(project, identity["name"] + "/" + sid, "joined", session=sid,
                      **{**sminos.joined_fields("a", "user", str(Path.home())), **fields})


for case in ("terminal", "app", "never", "missing", "other", "both", "named", "provisional", "unread", "atRest", "moved"):
    sid = ids[case] = str(uuid.uuid4())
    if case == "never":
        continue
    if case == "provisional":
        launch = records.new_launch()
        records.write_pending(launch, {**records.default_provenance("launch"), "owners": [other], "principal": other})
        # The session did not get the launch binding, so the claim cannot supply evidence.
        assert records.claim(launch, sid) is None
        records.establish(sid, records.default_provenance())
    elif case not in ("missing", "named"):
        prov = records.hook_provenance(case == "app", env={})
        if case in ("other", "both", "app"):
            prov["owners"] = {"other": [other], "both": ["@machine", other], "app": [owner]}[case]
        records.establish(sid, prov)
    joined(sid, owners=[other] if case == "named" else ["@machine"])
    if case != "atRest":
        sminos.lifecycle(project, sid, "retired", by="", reason="moved" if case == "moved" else "ended")

    if case == "unread":
        Path(records.record_path(sid)).write_text("{broken")

# Give the real thread lookup a few hundred independent on-disk histories.
seed = str(uuid.uuid4())
t = threads.ensure(seed, project=None)
directory = Path(threads.store_dir())
sample = (directory / (t["thread"] + ".json")).read_text()
for _ in range(299):
    tid = str(uuid.uuid4())
    (directory / (tid + ".json")).write_text(sample.replace(t["thread"], tid).replace(seed, str(uuid.uuid4())))


def disk():
    return {p: p.read_bytes() for p in home.rglob("*") if p.is_file()}


before = disk()
print(json.dumps(ids), flush=True)
link.write(b'{"t":"restated"}\n')
elapsed = []
while (line := link.read_line(30)) is not None:
    frame = json.loads(line)
    if frame["t"] == "ownerships?":
        answer = {"t": "ownerships", "id": frame["id"], "held": records.ownerships(frame["sessions"]),
                  "otherStores": len(sminos.engine_dirs_whole()) > 1}
        link.write((json.dumps(answer) + "\n").encode())
    if frame["t"] == "ownership?":
        start = time.perf_counter()
        statement = records.ownership(frame["session"])
        elapsed.append((time.perf_counter() - start) * 1000)
        link.write((json.dumps({**frame, "t": "ownership", **statement}) + "\n").encode())
assert before == disk(), "an ownership read changed the session or its records"
print(json.dumps(elapsed))
