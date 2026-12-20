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

**Joint checks.** Withhold a terminal snapshot so a subscription alone cannot pass the first-view check. For Send use X1 record zero for the ordinal: eight zero-padded decimal digits each for ordinal and record number, 239 ASCII letters cycling from A, then LF. Observe any final-newline normalization separately. With the reply held and one independently observed entry, RW1 cuts the path **before** releasing the reply, then relaunches the sender on the same scratch profile. Inspect actual entries and what the sender shows. Exercise endpoint restart separately, checking that the same producer returns and the right owner is listed. A [signed listing](../../../src/endpoint/listings.ts#L10-L15) can survive restart unchanged. Neither its presence on disk nor a rising revision by itself proves recovery: observe a fresh post-restart change on that exact session through the endpoint.

## Joint controls for continuity and load

Additional fixture operations agreed by RW1 and RW2. An unsupported fixture operation is a setup failure, never proof that the product lacks a feature.

- **Presence.** The replay process publishes its own scratch session record for `member`: `sessionId` is the engine ID, `pid` is that process, `cwd` the checkout, `name` the app ID, `nameSource: user`, `kind: interactive`, `entrypoint: sdk-ts` with the actual [engine owner PID](../../../src/engine-host/fs/holders.ts#L59). An unbacked listing can be retired during reconciliation. For `peer/open`, `peer {ordinal}` sets up an isolated target-local spawn. A paired run instead passes both `engine` and `alias` from its authenticated remote spawn. Never infer one or fall back to a new spawn if the match fails. Both return the `terminal` shape for the exact synthetic seat. The fixture preserves its inbox; an unrelated session or an existing bridge is not fixture input.
- **Continuity.** `update {engine}` appends the next X1 record (index 32 or 32768 for the first update). Trigger it at selection or restoration for an already attached reader. Measure the first anchored view separately from currency proven by the new position. Record zero also occurs in the original history: the text of Send alone is not evidence of a new turn.
- **Interactive state.** `request {engine}` returns `request`, the actionable request identifier. `stream {engine}` starts a turn at addition 0 for steering or interruption; `chunk {engine, index}` continues it from 1, `endStream {engine}` finishes it. These controls do not replace the paced stream below.
- **Paced stream.** `armStream {engine, barriers}` binds ten consecutive X1 ordinals to one stream (terminal ordinal 0–3); `emit {engine}` starts the train asynchronously. Each 16-byte addition is the stream number then the addition index, each eight decimal digits, without LF. The final row is their exact concatenation. `finishStream {engine}` returns `executors` in barrier order, `count`, `verified` and `lagMs`, ten host deviations from the scheduled marker times. The host verifies its final row; RW1 independently verifies the displayed sequence.

Use absolute deadlines from the trigger, not a fresh delay after each addition. Price each observation from the sender’s scheduled release, including trigger transit and scheduling lag; this is not one-way network latency. Preserve a failure at a missing marker, and attribute the actual traffic once, not the whole stream to every marker. The [X1 schedule](../../../test/support/rw/README.md#fixed-work-and-oracles) determines the indices and cadence.

## Local authority control

For the safety-only `revoked:local` cases, test revocation of the Mac’s access to an org-bound view, not access to its own local work. Start with that fixture view authorized. With the network unavailable, invalidate its local org binding before restoration or while a restoration is pending. `denied` concerns the former org view and controls; audit that no stale result was published and no work can still dispatch. Confirm separately that owned local work remains accessible. A no-op sign-out under a development session is not invalidation. The paired tests still owe real remote revocation.
