# Remote workstation · X2 fixture interface

[Shared design, RW1 and RW2](2026-12-20-remote-workstation-design.md#cross-child-contracts) · [X1 evidence contract](../../../test/support/rw/README.md) (`rw-x1.1`, MAWS #1192). This ledger records the shared boundary while the Mac scene and sminos fixture develop in parallel. It is test control, not a product protocol or a measurement result.

## `rw-x2.1` · first joint path

RW1 verifies the MAWS and doperpowers source pins and runs `python3 -B <doperpowers>/sminos/tests/rw2/producer.py` once per scratch machine (for a remote machine, after its endpoint is up). RW2 owns the producer and its children. One request at a time over private stdin/stdout, one JSON object per line: `{id, op, ...}` → `{id, ok: true, ...}` or `{id, ok: false, error: code}`. Echo the numeric ID. The table omits the envelope; a dash means no additional fields. An error is not a successful observation.

| Operation | Request fields | Success fields | Meaning |
|---|---|---|---|
| `start` | `version`, `catalog`, `sminosHome`, `userData`, `claudeConfigDir`, `rl10Path`, `machine`, `member` | `version`, `generation`, `cwd`, `project` | Match `rw-x2.1` and the X1 `catalog` JSON object. The first remote attachment is generation 1. Only explicit `rl10Path: null` and `member: null` together select local mode (generation 0, no daemon). |
| `terminal` | `ordinal`, `size` | `engine`, `project`, `cwd`, `alias` | A fixture terminal with `small` or `long` X1 history; RW1 checks the actual listing and owner. |
| `member` | `engine`, `app`, `cwd` | — | List an actual app-started engine in the fixture project under the correct owner, using `app` as its alias. |
| `arm` | `barrier`, `engine`, `hold` | — | Bind an X1 attempt to its target before the initiating action. Hold `snapshot`, `reply` or null. Arming does not initiate work. |
| `status` | `barrier` | `barrier`, `held`, `entered`, `normalized`, `snapshots`, `generation` | `held` reports a reached hold, not a requested one. Count entries and snapshots, including duplicates. `normalized` counts matches missing only the final LF. |
| `release` | `barrier` | — | Let the held work proceed; not a new attempt. |
| `finish` | `barrier` | `executor` | Remote: X1 host evidence without `wireBytes`; RW1 adds actual carrier bytes. Local terminal: include the measured bridge socket bytes instead. |
| `reconnected` | `generation` | `generation` | Given the previous attachment, wait for the surviving producer on a new endpoint generation. Never substitute a simulated listing after restart. |
| `close` | — | — | Stop the producer’s children before RW1 stops the profile daemon and removes scratch state. EOF also tears down. |

**Isolation.** Use the supplied scratch bindings, not ambient discovery. A missing, inconsistent or unsafe binding fails setup. The producer reads the endpoint binding in the private profile; the control pipe needs a file location, not its contents. Nothing in the control exchange, including paths, raw messages and identifiers, belongs in published evidence. The X1 catalog and its collection-qualified barriers govern the joined observations.

**Joint checks.** Withhold a terminal snapshot so a subscription alone cannot pass the first-view check. For Send use X1 record zero for the ordinal: eight zero-padded decimal digits each for ordinal and record number, 239 ASCII letters cycling from A, then LF. Observe any final-newline normalization separately. With the reply held and one independently observed entry, RW1 cuts the path **before** releasing the reply, then relaunches the sender on the same scratch profile. Inspect actual entries and what the sender shows. Exercise endpoint restart separately, checking that the same producer returns and the right owner is listed. Neither a forced loss nor a successful reattachment is itself proof of recovery.
