# Performance under load: the execution report

Spec: `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md` (board ticket 951). This report covers the stretch from Landing 3's hand-over to Landing 4's pull request: the executor's work, and the review and gates the UX wave ran on it. The spec's Progress, Decision Log and Outcomes & Retrospective are the standing record; this report says what was done, on what evidence, and what is left.

## Status

- **Landing 3:** merged as #1056 (head `30928f384`, master `52f9f2b47`).
- **Landing 4** (M14 with MAWS #974): its final code is `da94e9929d8d0fd2433ed6ada2f87dc794f7b0db` (tree `95626ede3f6832624f0dee59fbccda7040611e03`) on `ux-wave/perf-under-load`: the landing's xhigh panel and two fix rounds (`48c51d4e9`), the measured scene's harness fix (`2679c8741`) and master `ff712a5da` merged. What follows it is this record and master merges. The pull request names the final head.
- **The measured groups** at `da94e9929`: `e2e:prestart-engine` green; `e2e:daemon-idle` valid and 874 KiB over its bound, as master alone is (1,482 over), so the overage is master's (item 11).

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
   - The measured groups: run at the fix head instead (item 10).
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
7. **The landing's xhigh panel** on `c3c3e4016`..`d1a9cc7bd` (119 files): 19 findings from 31 candidates. Nine to fix, eight to the tracker, two dismissed:
   - P1, the reap's last fence: it rechecks the engine session sminos was asked about, so a row that moved on to another engine session is not signalled, and an idle reap's SIGTERM is withheld for it (`b8c6690a7`).
   - P1, the release fallback: it runs no sminos installation that the session's directory leaves disabled, reading `enabledPlugins` merged as the engine merges it (`34b61fb2c`).
   - P1, the restart gap: after an engine-host restart, a released member is joined by the index's current binding and listed in the same pass (`65e8f8247`).
   - Six smaller ones: the budget read again once sminos answers (`ff72b6dcb`); the held reader retries a refused start once the held message is let go (`9d553a2b3`); `held.json` read as a boundary, to the producer's schema, one entry per event (`bad8ff105`); no `release --end` once the ender stopped (`ccacb825b`); no write of an unchanged empty state (`5669d14af`).
   - Tracker rows (`b57ecacd2`): scalpel-1#4, 1#5, 2#3, 3#4, 4#3, 4#4, and 2#5 with 2#6. Each is a rare ordering or a cost bounded by the next pass.
   - Dismissed: a wake trusts sminos's listing of what it holds (the design's contract with sminos), and the budget's stop marks nothing when the home is unknown (deliberate; the budget stops whatever sminos answers, and a test pins it).
8. **The confirming review** (the high rung) on `1af8a3ca4`..`b57ecacd2`: seven findings in the fixes. Five fixed:
   - A lagging index binding displaces no engine session already known to be the member's (`b345e73eb`).
   - A late join publishes inside the frame's turn and only while its pairing is still current (`227706d0a`).
   - A record's change reads the binding again for the member it names (`ff7322328`).
   - The release fallback reads its settings bounded, through `src/services/fs/bounded-file.ts`, which `held.json`'s reader now shares (`231a8eab7`).
   - `enabledPlugins` is read as each source's own entries, so a `__proto__` member enables nothing (`3a1de994e`).
   - Two tracker rows (`ae0e9b513`): managed and MDM policy are not read by the fallback, and `held.json`'s 1 MiB bound is the reader's, not a producer limit (SSFSKIM/doperpowers#779 asks sminos to bound the file).
   - The typecheck's two misses (`48c51d4e9`). The UX wave read the last fix diff, `b57ecacd2`..`48c51d4e9`, found it clean, and stopped the loop there.
9. **Gates at `48c51d4e9`:** class 1a green (run 47583459796, tree checked). The hosted Mac groups the fixes reach, green (run 47584903437, tree checked): `e2e:supervisor-daemon` 35 passed, #974's scenes among them; `e2e:cross-build` against `e2c77e993`, 6 passed and 42 skipped; `unit:darwin`. The fix diff touches no e2e spec, no launch path, no IPC schema and no wire file, so the rest of the Mac set at `339faf2ac` stands.
10. **The measured groups at `48c51d4e9`** (`e2e:prestart-engine`, `e2e:daemon-idle`, on the macOS lane in a quiet slot), red on both:
   - `prestart-engine.spec.ts` passed. M16's `release-cost.spec.ts` waited 93 s for the idle release and saw none, at both sizes. Under M14 a session shown in the focused window until its tab closes is due no sooner than the attention grace, two minutes, after the close (DL-16), and the scene runs in the foreground. M14's own scenes in `e2e/supervisor.spec.ts` set `MAWS_E2E_ATTENTION_GRACE_MS`; this one, written for M16 before M14, did not. The fix is `2679c8741`, the harness only.
   - `e2e:daemon-idle` was void on load (6.3, its 30 s pair 4.8).
11. **The final code, `da94e9929`:** the harness fix with master `ff712a5da` merged (237 commits, no conflicts; `members.ts`, `spine-root.ts`, `mawsd/daemon.ts` and `mawsd/clocks.ts` merged by git, master's wire still at 78). Class 1a green (run 47629273734, tree checked). The hosted groups the merge reaches, green (run 47629328076, tree checked): `e2e:supervisor-daemon`, `unit:darwin`, and `e2e:cross-build` against `c0847593f`, the build both Macs then ran. The measured groups:
   - `e2e:prestart-engine` green. A keystroke's prestart: Send to the first row 776 ms with the flag off and 220 ms with it on. A released session's resume: Send to the first row 610 ms at 1 MB and 651 ms at 100 MB (M16 read 675 and 737 before M14), spawn to `initialize` 453 and 504 ms; every resumed request repeats the prefix byte for byte and places its cache markers as the live follow-up does, 5 of 5 at each size.
   - `e2e:daemon-idle` valid (load 7.7, its 30 s pair 3.5) and over acceptance 14's bound: 100,019 KiB against 99,145 (`mawsd` 39,281, the engine host 60,737). Landing 1's head read 98,675.
   - The comparison arm, `e2e:daemon-idle` on master `ff712a5da` alone, in the same lane 23 minutes later: valid and over, 100,627 KiB (`mawsd` 38,497, the engine host 62,129). So the overage is master's. The tracker's acceptance-14 row (owner: the MAWS architect) names a one-session case over the bound in a valid window as its trigger, and records that two valid readings of one build have differed by 3 MiB.

## Evidence

| Claim | Command | Result |
|---|---|---|
| Landing 4's head gates green | `scripts/ci-gate.sh <worktree> --gates static,unit,probes,e2e:desk-web --label l4-land` | run 47576299985 success; its headSha's tree `bd53aa240` equals the head's |
| The pre-merge head's Mac set | CI-opt's whole set at `339faf2ac` | hosted run 47547189413 green; macOS lane discover, connectors-oauth, and default (on rerun) green |
| The wire is consistent | `MAWS_WIRE_MANIFEST_WRITE=1 vitest run src/shared/ipc/wire.test.ts src/shared/ipc/wire-fingerprint.test.ts`, then without the write | 49 of 49, both times; `WIRE_MINOR`, `INTEREST_ATTENDED_MINOR` and `SPECULATIVE_ACQUIRE_MINOR` all 79 |
| The final code gates green | `scripts/ci-gate.sh <worktree> --gates static,unit,probes,e2e:desk-web --label l4-m2` | run 47629273734 success; tree `95626ede3` equals `da94e9929`'s |
| The merge's Mac groups | CI-opt's hosted line at `da94e9929` | run 47629328076 green: `e2e:supervisor-daemon`, `unit:darwin`, `e2e:cross-build` against `c0847593f` |
| The measured groups | CI-opt's macOS lane, `--quiet-slot`, at `da94e9929`, then `e2e:daemon-idle` at master `ff712a5da` | `e2e:prestart-engine` green; `e2e:daemon-idle` 100,019 KiB against master's 100,627, both valid and both over 99,145 |
| The fix head gates green | `scripts/ci-gate.sh <worktree> --gates static,unit,probes,e2e:desk-web --label l4-fix2` | run 47583459796 success; tree `a46430d71` equals the head's |
| The fixes' Mac groups | CI-opt's hosted line at `48c51d4e9` | run 47584903437 green: `e2e:supervisor-daemon` 35 passed, `e2e:cross-build` 6 passed and 42 skipped, `unit:darwin` |
| The fixes' units | `vitest run` over the 23 files the fixes touch and their neighbours, then the confirming round's 13 | 780 of 780; then 235 of 236, the one failure a real-`fs.watch` test the round did not touch, which passed alone three times |
| The merge's focused units | `vitest run` on the wire, speculative-acquire, interest, mawsd daemon, thread-standing and routes tests | 146 of 146 |

## Environmental friction

- **A blocked push:** auto mode blocked a push of the Landing 3 head after an earlier hold, and the appeal was upheld because the release was only restated. The UX wave pushed it.
- **The merge executor's typecheck:** under a load average of 220 to 290 it ran the type checks one at a time. The web typecheck's two errors came from a symlinked `node_modules`; class 1a's static gate is green.

- **The measured groups' wait:** their first try, at `339faf2ac`, stopped before any test, at the quiet check: the macOS lane's `dasd` held 92 to 100% of a core, keeping the idle load near 7 against the check's 5. They ran once the owner restarted it, at the fix head and then at the final code (items 10 and 11).

## Residue

Landing 3's residue is #1045 to #1050. #974's seven rare orderings, the panel's eight findings and the confirming round's two are rows in `docs/tech-debt-tracker.md`. New: SSFSKIM/doperpowers#779, sminos to bound the `held.json` it writes.
