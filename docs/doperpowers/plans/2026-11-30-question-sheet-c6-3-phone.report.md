# Question sheet C6.3, the phone: execution report (2026-12-01)

Execution document: `docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md` (its Progress, the "As built" notes under each milestone, the walk, the "As run" table and Outcomes & Retrospective carry the detail; this report is the account of the execution around them). Composite: `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child C6.3, parent pin `758fe96ac`. Board #901 (under #871). Pull request #931.

## Status

Done. M1 to M7 closed, the branch review at high closed, the owner's yes on the built screens and the real-phone sitting recorded (2026-12-01, "Yes, ship it (Recommended)"). The landing's merge is the landing architect's.

## How it ran

Controller over doperpowers:subagent-driven-execution: one executor per milestone, a task review at each dependency frontier (M1 before M2 before M3 before M4; M5 after M1 and M2), fixes resumed on the executor, the execution document kept by the controller alone and committed at each milestone.

| Milestone | Commits | Review |
|---|---|---|
| M1 the binding, the phone's part, the machine side | `7127f6e77`, fix `d7d39c61e` | clean after one round |
| M2 the endpoint opens the sheet to the class | `427ae23e9`..`b559d3324`, fixes `00c3189bb`..`805350995` | clean after three rounds |
| M3 the count and the push | `0fad5117c`..`2a75f87cc`, fixes `e85080834`..`dc9f899d2` | closed after two rounds and a confirmation |
| M4 the walk | `191ed3320`..`ba94979ff`, fixes `2467a8053`..`5b9bb5500` | closed after two rounds and a confirmation |
| M5 the page | `811cea20d`..`c8a910ff0`, fixes `d20ad0853`, `b96cfd606` | closed after one round and a confirmation |
| Branch review (high) | fixes `cdfb533bc`..`c5e1693dc`, `00481c4ee`..`ce7b89cb2`, `398a8996d` | three rounds; the last proven by real-path tests and gates under the dispatcher's stopping rule |
| M6 the screens rig and look kit | `60884fb0a`, `aab84a6c4`; the owner's look `329c602b9`..`29d6f09f8`, review fix `bbd40f3cc` | look change reviewed at medium, one P2 fixed |
| M7 live on the second Mac | `5f4211d11`..`e31c09c0f` | steps 1 to 11 passed in one run |

Master merges: `5e0f62e09` (before M1), `3bad410a8` (master `4efa31910`: C5, Task Board B3, C6.2), `8f7c67de8` (master `5e5b51731`: #930 and an assistant-ink timeout), `8950bf10d` (master `b4ab04ad2`: #935, #936, #937). `WIRE_MINOR` 71 (C5 68, B3 69, the panel hold 70); `RL2_PROTOCOL.minor` 20 (master 19).

## Decisions taken during execution (each checked with the dispatcher, each in the document or the tracker)

- A named binding read that throws after readiness answers `class` for the class, as §2's lists do (V1's addendum).
- The sheet-driven join only while a question waits and the session qualifies for a hub listing: the scope of §6's count and push (composite writer item 3, taken in #929).
- The phone's cards page waits on the door's first location for at most 5 s; the warm state's time in a first answer is logged, no eager probe.
- `sheet.cards` gained `fresh`: a stale cut had invited a double answer under new keys.
- Hand-off marks move only at trusted transitions; their reads are pure; a session whose bindings cannot be read reads as handed off.
- The receipt's cut mark is drawn only where MAWS holds the whole text; nothing sminos writes changed; a record's `receiptCut` is not taken.

## Live work and spend

All on the second Mac, from private clones, scratch homes under `/tmp` asserted before each run, Haiku through the loopback gateway, no credential moved. M7: six runs, US$0.031 in all, the rig's own guard holding the cap. The real-phone sitting: eight short Haiku turns. Nothing left running there; the scratch roots removed. One deploy worktree stays on the coordinator's machine until the owner drops the sitting's machine from staging.

Staging deploys (the owner's exception, 2026-12-01): `465c50cb1`, then `b453b3ca2` with the look changes; production read unchanged before and after each (`hub@05ac7753`).

## Environment friction and slips

- An M2 executor's test run installed packages on the coordinator's machine, against the brief; removed, and no test ran there again.
- The coordinator's machine shut down mid-M5; the uncommitted work was snapshotted to a ref and the executor resumed without loss.
- The staging worker ran one no-op install in another checkout (reported at once).
- A private scratch daemon exits after ten idle minutes; the sitting kept it with a status poll rather than a unit, whose listener would have collided with the owner's.
- The class 1a runner pool had no runners; every gate used `--class1a linux`.

## Gates on the landing head

`scripts/ci-gate.sh <worktree> --gates all --class1a linux` on `8f7c67de8`, run 46620696924; see the hand-over in #931's thread for the final reading. Earlier: run 46597106706 on `6bf3853cd` green on its second attempt (attempt 1: C4's `serve.test.ts:436` slow-reader stall and `e2e:browser-comment`'s known hidden-view row, neither in this change's reach).

## Residue (for the dispatcher to register)

In #931's Residue section: once per ask held to the hub's relay, not the phone (a per-push id at the hub); placed-nowhere sheets loaded once per endpoint start; C5's `e2e/support/sheet-live.ts` still kills pids (takes `test/live/support/process-tree.ts` at its next live run); the class 1a pool. Registered already by the dispatcher: #932 (a short approval window for permissions and the sheet), #933 (the relay's 5 to 6 s "Connecting…").
