# Task Board B3, first landing (B3a, M1 to M3): execution report

The execution document is `docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md`; its Progress, its "As built" paragraphs (§17 to §19), §22 and Outcomes & Retrospective carry what a later reader needs. This report is the account of the run: what was done, the evidence, and what was decided along the way.

## Scope and result

- **Scope:** B3a, M1 to M3, as "How it lands" defines it. M4 (the waker) and M5 (the live run) are B3b's. M4 was blocked on the question sheet's C5, which landed on master during this run (#917) and is now merged into the branch, so M4 can start once B3a lands.
- **Branch:** `task-board-b3`. It was dispatched at `136087929`; the code head is `6a8e2706f`, holding master `99caf19e2`. The wire is at `WIRE_MINOR` 69, a stand-in over master's 68 (C5's). The commits after the code head are this report and the document's Progress.
- **Result:** M1, M2 and M3 are each reviewed clean at their frontier. The whole-branch review (doperpowers:review-code, medium) converged after two fix rounds, and its last verdict was "correct".

## How it was run

The run used subagent-driven execution: a fresh executor for each milestone, a task review at each frontier, and the fixes resumed on the executor that wrote the code. One fixer took the whole-branch review's findings. Nothing of MAWS was built or run on the machine the session ran on. Every claim of a test rests on a hosted gate (`scripts/ci-gate.sh … --class1a linux`, with ci-kit's Linux pool down). The Electron groups ran on the project's Mac runner through CI-opt's manual gate.

## Milestones

| | review rounds | what the reviews changed |
|---|---|---|
| M1, the wire and the watch | 1, then clean | The stamp is read every 500 ms, whatever read is under way. `board` and `closed` are budgeted for two runs, since they queue behind B2's coalescer. A remote caller's refusal is asserted as `not-offered`, the result the endpoint actually gives (the spec was corrected). B2's daemon suite counts the watch's startup read on its own. |
| M2, the place | 2, then clean | Q5's generation follows the machine link (the local machine's `capabilities`), not `host.status`. §18's same-seq rule is kept, with the e2e fixtures' `seq` made to rise. There is one task-read lane per window. The no-count case goes through the stand-in's door. A true relaunch proves the stored page. A choice made behind an act's readback is still read. |
| M3, the mark | 1, then clean | Board items are published and never persisted. The Overview reads "Task for you" for a terminal-held session, and its listed branch draws the task lines. WaitingCard offers Open only where an opener is registered. |
| Branch review | 2, then clean | Main refuses an act while no daemon is welcomed, and only that refusal counts as unsent. Such a line is answered as refused whole, so the card rebuilds it from the re-read card. The addressed task is read when the list fails. A failed Closed read is retried. The listed hover card, the waiting count's words and the compact waiting line were fixed. HR5 is in. |

## Decisions the executing session made, each checked with the spec's owner

- Q5's link is the local machine's capabilities in `machines.list` and `machines.changed`. Accepted.
- The app's store copies the local page store's `cardOf` and serial reader, because M2 may not touch the local page. Accepted; B2's holder will make the two one primitive.
- §19, two statements revised. First, board items are published and never persisted. Second, a spine stop leaves the marks to the next load, with the limit stated. Accepted.
- §17/M1's Proves: a remote caller meets `not-offered`. The `NO_RULE` rows (HR1) stand behind it for B4, which also needs a target that places a session or machine-grade floors to reach them.
- The wire moved to 69 at the merge of C5's 68.
- The instant-reconnect window is shipped with and logged (see below). Accepted.

## The holder's requests

- HR1, as granted: five `NO_RULE` rows in a block of B3's own in `src/endpoint/by-effect.ts`, and their own list in `test/endpoint/by-effect.test.ts`. A new file, `test/endpoint/task-board-remote.test.ts`, asserts `not-offered` for all five over a real channel. Nothing else under `src/endpoint/` was edited.
- HR5, the holder's request accepted during the branch review: sheet items are not persisted either (`durable()` in `src/services/attention/service.ts`), with a case in `service.test.ts`.

## Evidence

- Class 1a per milestone, hosted Linux, green: M1 run 46355829711; M2 run 46374880920; M3 run 46396915982, with `e2e:desk-web`.
- The branch head after the first master merge, `7d7f83199`: run 46401555690, green, with `e2e:desk-web`, `e2e:sheet-page` and the hosted `e2e:cross-build`.
- The fix rounds: run 46405518533 and run 46417155625. The only red in either is `assistant-ink.test.tsx`'s "Test timed out in 5000ms", hosted noise.
- `9671ad733` (master's C5 merged): run 46422785088 passed static, probes, unit 1, 2 and 4 and every e2e group; unit 3/4 failed in its runner's apt setup. Run 46425539632 passed unit 1 and 2 and every e2e group, `e2e:desk-web-hub` included; unit 3/4 hit the `assistant-ink` timeout and unit 4/4 failed in its setup action.
- The code head, `6a8e2706f`: run 46431247919, attempt 2, success (static, unit 1 to 4, probes, `e2e:desk-web`, `e2e:desk-web-hub`, `e2e:sheet-page`, `e2e:cross-build`). Attempt 1's two reds were in files this branch does not touch: `McpServersSettings.test.tsx`, which passed on `9671ad733`, and the `assistant-ink` timeout. The failed jobs were rerun.
- The manual mini gate by CI-opt: on `b16539f0d` (M1), `e2e:lane-a` passed (32), `e2e:supervisor-daemon` passed (28), and `e2e:cross-build` passed against an installed peer (6 passed, 41 skipped). On `a67596bfc` (M2's first cut), `e2e:lane-a` passed (39, the seven board cases among them) and `e2e:supervisor-daemon` passed (28). On `9671ad733`: `e2e:supervisor-daemon` passed (30), `e2e:c7` passed (71), `e2e:transcript` passed (54) and `e2e:layout` passed (27). `e2e:lane-a` failed one case, B3's own: the Overview stayed open over the board after its card's Open, and its header took the click on a task's row. That was a defect, fixed at `6a8e2706f` (a page opened from inside the Overview closes it). On `6a8e2706f`: `e2e:lane-a` passed, 41 of 41, and `e2e:default` passed, 323 passed and 392 skipped. That is the usual 390 plus C5's two new supervisor cases, so no B3 spec is skipped. `e2e:cross-build` on `9671ad733` is in the pull request.

## Recorded, not fixed

- `boardStamp` reads every failed `stat` as "no store", so an inaccessible store reads as an empty board. It is B2's helper, §17 designs the watch to trust the stamp, and the case is rare. It is in the tech-debt tracker.
- An act across an instant reconnect: main welcomes a new daemon before the window has heard the old link go down. In the tracker, with what closes it.
- `test/endpoint/task-board-remote.test.ts` repeats the fixture of the holder's `grades.test.ts`. Sharing it means editing the holder's file. Cosmetic.
- Minor: the lane-A board setup could move to `e2e/support`. `stageOn` replaces the acted task whole, a history the door cannot produce, though each line's assertion stands.

## Environment friction routed around

- ci-kit's Linux pool was down, so every class-1a run went to GitHub-hosted runners (`--class1a linux`). Two kinds of hosted noise appeared: a 5 s test timeout, and one apt fetch failure in a runner's setup.
- The Mac groups could only run through CI-opt's manual gate. They were batched: once at M1, once at M2's first cut, and once on the landing's head.
- Nothing ran locally. The executors wrote RED commits kept off the branch and used `--affected` runs to keep test-first workable.
