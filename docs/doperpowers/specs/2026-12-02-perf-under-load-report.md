# Performance under load: the execution report

Spec: `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md` (board ticket 951). This report covers the executor's stretch from Landing 3's hand-over to Landing 4's head. The spec's Progress, Decision Log and Outcomes & Retrospective are the standing record; this report says what was done, on what evidence, and what is left.

## Status

- **Landing 3:** merged as #1056 (head `30928f384`, master `52f9f2b47`).
- **Landing 4** (M14 with MAWS #974): its head is `d1a9cc7bd8ae8b95a75ed59b74f2ab740bd948e5` (tree `bd53aa240bff07b8ede5197c30769ab30e3e6c3e`), merged with master `c3c3e4016` and pushed to `ux-wave/perf-under-load`. Its pull request is the UX wave's to open.
- **Pending:** the measured groups, `e2e:prestart-engine` and `e2e:daemon-idle`, wait for a quiet macOS lane. The spec and the PR draft hold a `MEASURED_RESULT` placeholder for them.

## Landing 3's hand-over

- **First class 1a, at `b24d775b4`** (run 47471850951, tree checked): one unit test failed outside the diff, `apps/desk-hub/test/deploy/o15-tools.test.ts`. The test counts the worker's process-wide timers, so a timer from elsewhere in the worker moves its count. Nothing under `apps/` changed, and the next two runs were green: 47473943405 at `cdfef1b8e` and 47475372682 at `a3c1aaaee`.
- **The stress scene's first run** (`654ad3caca79-20261205T033031Z`) was void at setup.
  - A project's sidebar group draws at most eight sessions, ranked by the priority sort, and opening a tab marks its session read.
  - The scene tabbed the eight new sessions it made last, assuming they were the eight drawn. The first of them stood ninth, so its row was never drawn.
  - The 10-session scenes make only eight new sessions, all drawn, which is why they pass.
  - The harness fix is `fd1df83de`: each tab goes to a session the group draws, and the tabbed roles follow the order the tabs opened.
  - Its rerun at `a3c1aaaee` was green.
- **DL-59:** `LOAD_BASELINE` is deferred to MAWS #1050. The residue tickets #1045 to #1050 are recorded in §9 and Outcomes.
- **The hand-over head:** `30928f384`, docs-only on `a3c1aaaee`. Class 1a run 47477834752, tree checked.

## Landing 4

1. **#974's Mac proof** (`6917abb3d`): three Mac rounds were red, each on a fault in the test itself, and the fourth was green.
   - 974-c: the status text read the old 10-minute default, the windows were never focused, and the scratch repo was untrusted.
   - 974-d: the stub engine's resume looked for a journal under the wrong name, and one test met a child process caught mid-exec.
   - 974-e: the stub's resume replayed a fixed message id.
   - 974-f, at `80a9afc0a`: green (run 47471761800).
2. **Landing 3 merged into M14** (`2ad66b51d`): 29 files conflicted, about 74 hunks. Both sides carried M14's `shown` half: Landing 3's reviewed copy and M14's older one. The resolution rule was:
   - Landing 3's code is authoritative for everything it built.
   - M14's `attended`, idle release and #974's work go on top of it, at their own minor.
   - The automatic merge had broken `src/endpoint/rl10/members.ts`: two `#setApp` methods, and Fleet View's "done" signal inside #974's deferred judging. The unit tests caught it; the resolution merges the two methods with a `keep` flag and puts "done" back at the end of `restated()`.
3. **Medium review of the resolutions:** one finding. `SPECULATIVE_ACQUIRE_MINOR` had stayed at 74 since the branch's first master merge, so a Landing 3 daemon would have read a keystroke's speculative acquire as a real one. It was fixed in the master merge `339faf2ac`:
   - Master had given wire minor 78 to the Peers spec's M4, so M14's two gates (`attended` and the speculative acquire) moved to 79.
   - A test pins the speculative gate to `INTEREST_ATTENDED_MINOR`, and checks that daemons at 74, 77 and 78 refuse it.
   - The supervisor-notices conflict kept master's exported `LAUNCHES` and M14's `isLaunch`.
4. **The whole Mac set at `339faf2ac`:**
   - The hosted groups: green, run 47547189413, 43 jobs, `e2e:cross-build` against `e2c77e993`.
   - On the macOS lane: `e2e:discover` (13) and `e2e:connectors-oauth` (5) green. `e2e:default` was green on its rerun (102 passed). Its first run's guest stopped bringing up a window from its 192nd test on.
   - The measured groups: pending.
5. **Outcomes** (`de067eac3`):
   - §10: V1 restated as built for Landing 4; V9 added.
   - M14's Progress: the merges and the Mac set.
   - M15: the final-head line ticked with Landing 3's stress and Mac results.
   - Landing 4's Outcomes: its numbers, reviews and lessons.
6. **Master merge** (`d1a9cc7bd`, master `c3c3e4016`): no conflicts.
   - Since the last merge, the two sides overlap only in `docs/tech-debt-tracker.md` and `src/renderer/src/settings-tab/copy.ts`, with disjoint hunks.
   - Master stays at wire minor 78, so the branch keeps 79.
   - The manifest regenerated from master's matches the branch's.
   - Class 1a run 47576299985: green, tree checked.

## Evidence

| Claim | Command | Result |
|---|---|---|
| Landing 4's head gates green | `scripts/ci-gate.sh <worktree> --gates static,unit,probes,e2e:desk-web --label l4-land` | run 47576299985 success; its headSha's tree `bd53aa240` equals the head's |
| The pre-merge head's Mac set | CI-opt's whole set at `339faf2ac` | hosted run 47547189413 green; macOS lane discover, connectors-oauth, and default (on rerun) green |
| The wire is consistent | `MAWS_WIRE_MANIFEST_WRITE=1 vitest run src/shared/ipc/wire.test.ts src/shared/ipc/wire-fingerprint.test.ts`, then without the write | 49 of 49, both times; `WIRE_MINOR`, `INTEREST_ATTENDED_MINOR` and `SPECULATIVE_ACQUIRE_MINOR` all 79 |
| The merge's focused units | `vitest run` on the wire, speculative-acquire, interest, mawsd daemon, thread-standing and routes tests | 146 of 146 |

## Environmental friction

- **A blocked push:** auto mode blocked a push of the Landing 3 head after an earlier hold, and the appeal was upheld because the release was only restated. The UX wave pushed it.
- **The merge executor's typecheck:** under a load average of 220 to 290 it ran the type checks one at a time. The web typecheck's two errors came from a symlinked `node_modules`; class 1a's static gate is green.

## Residue

None new. Landing 3's residue is #1045 to #1050. #974's seven rare orderings are rows in `docs/tech-debt-tracker.md`.
