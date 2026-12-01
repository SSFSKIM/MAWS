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

# Task Board B3, second landing (B3b, M4 and M5): execution report

## Scope and result

B3b is M4 (the waker) and M5 (the live run on the Mac runner, the built pictures, the starts turned on), on `task-board-b3b`, cut from B3a's head f1f7ddcb6 and merged with master three times (B3a's landing #924, 4efa31910, 5e5b51731). Both milestones are done: M4 reviewed clean at the high rung, M5's one paid run accepted, the pictures standing, and `BOARD_WAKE_DEFAULT_ON` true in the last code commit. The whole-branch review at the high rung ended with one fix. The landing waits for class 1a and the Mac groups on its head, then MAWS's master-landing-architect.

## How it was run

Subagent-driven: one task executor per milestone (M5's first was lost when the Mac shut down at about 01:40Z on 12-01; a fresh one took the partial work over from a safety copy), a task reviewer at each frontier (M4 at the high rung), fixes resumed on the executor that wrote the code. Nothing of MAWS ran on the MacBook. Class 1a ran on GitHub-hosted Linux (`--class1a linux`); the Mac runs (dry, paid and the Mac groups) went through CI-opt's manual gate, at the coordinator's request.

## M4, the waker

Reviewed clean at the high rung after three rounds (17, 6 and 3 findings). Thirteen of round 1's were fixed, three recorded as tracker rows (a start on a load that must yield; a sminos replaced by an older one between the probe and a read; a door call under way at the release's notice) and one settled by HR6, the holder's `locateCommand` export. §20's "As built" is the record.

## M5, the live run

The rig is the gate group `board-app-live`. It took eight rounds of fixes, each with a class-1a run, against seven dry runs and one paid run:

| Run | Head | Result |
|---|---|---|
| dry 1 `8511510fdbb1-20261201T024959Z` | 8511510fd | green, but steps 1 to 7 skipped as "needs a session": too thin for a paid run with no retry, so the dry run was made the paid run with scripted replies (the coordinator's two conditions) |
| dry 2 `e990a3b16185-20261201T032442Z` | e990a3b16 | red at step 0: the project row's New chat looked up under the folder's name, not the sminos project's |
| dry 3 `27e02da5d6b4-20261201T040802Z` | 27e02da5d | red at step 0: the dry script read only the last message, and the engine puts its environment as a trailing `system` message |
| dry 4 `026d4531340a-20261201T051319Z` | 026d45313 | red at step 6, steps 0 to 5 green: the started session never got its notice |
| dry 5 `30ce3cd11ab3-20261201T071657Z` | 30ce3cd11 | red at step 7, step 6 green with a private sminos daemon: the New chat button reselected the empty chat step 2 had left |
| dry 6 `47d1bcb05ba2-20261201T082602Z` | 47d1bcb05 | green, steps 0 to 8 |
| dry 7 `a4a2a36765e6-20261201T094910Z` | a4a2a3676 | green, after the containment and spend pass's three fixes |
| **paid** `a4a2a36765e6-20261201T103957Z` | a4a2a3676 | **green, accepted**, US$0.0082 of the US$1 cap |

Every dry run spent US$0 and forwarded nothing. Reviews of the rig: a task review that ended clean at 27e02da5d (rounds 1 to 3), then, at the coordinator's request before the paid run, one containment and spend pass over rounds 4 to 7, whose three fixes (every engine a scratch process can find is a fail-closed wrapper and sessions may run only the steps' commands; C5's stand-in books usage made whole, since a short usage booked `NaN` and turned the cap off; the private daemon ended through the spawned child) were round 8.

**What the paid run showed.** Every step passed. The real model ran each command as asked; the woken S1's first request held the `SessionStart:resume` hook's start line ("marked t3 done; marked t2 done; marked t1 done") and the notice, it ran `sminos task show t1` and flagged on its own that the owner's note ("logged in with account B") may not match the task. Launch to running 967 ms; the waker's one `tell` applied at its first try; the door's call deferred delivery to the just-started process and the scratch's sminos daemon delivered it 3.9 s after the tell. Step 7's four tells to the hookless S2 were refused `not-addressable`, its outcome unretold and unshown. Containment held: the started processes proven inside the scratch, the private daemon ended through its child, the sweep empty, the runner's cc-daemon entry untouched; CI-opt saw the real homes clean, and the runner's own sminos daemon's census reading the process table, which is no write by the run.

**Why the paid evidence stands after the last two code commits.** The P1 fix makes the last-writer read reject an index path that names an earlier engine session; the run made no /clear or fork, so the row's path already named the current session and the stricter read changes nothing the run exercised. Step 11 flips the default the run set explicitly (`MAWS_TASK_BOARD_WAKE`). The Mac groups on the landing's head cover the rest.

**The pictures** (14, the hover card first) went to the composite's writer, outside the repository, who said they stand. Its three observations: the ◐ in Needs you and the badge is N7's, by design; the sidebar card over a modal and "Peer session" on the board's notice are tracker rows.

## Decisions the executing session made, each checked with the coordinator

- Step 0 proves sminos's plugin runs in the engine MAWS launched by three checks (its skills listed, the session a member of the scratch project, its bridge answering) in place of the start guide, which says nothing on an unenrolled scratch. Accepted; written into Concrete Steps.
- The scratch runs its own sminos daemon (the coordinator's ruling): a machine the board serves runs one, and it delivers what the door's call leaves owed.
- One marked session in the sidebar picture, not three; the OS notification recorded as not observable; the pulse seen by holding a reply at the stand-in.
- Two additions to C5's stand-in (`e2e/support/model-stub.ts`, outside the holder's directories): a held reply may settle to forward with one stoppable hold (`holdOne`), and `usageOf`. The coordinator told the holder of the `NaN` defect, which their own paid rig shares.
- The containment pass's four other findings shipped with (tracker rows): scratch receipt tokens and fixture notes in the evidence; diagnostics forwarding after a failure; the spend line before reservations settle; dry ids by prefix.
- Method: to find dry run 3's cause, the executor ran the bare engine binary on the MacBook against a loopback recorder with a scratch home. No MAWS code ran, and it reached no model and no real home. The coordinator accepted it.

## The holder's requests and edits

- HR2 (`want(reason)`), HR4 (`releasing`) and HR6 (`locateCommand` exported from `src/services/sheet/locate.ts`), as §22 records them.
- `src/services/spine-root.ts`: `currentTranscriptOf`, now the teller's last-writer read too (the branch review's P1); the coordinator told the holder.
- `e2e/support/model-stub.ts`: the held forward, `holdOne`, `usageOf`.

## Evidence

- M4: class 1a green on 9c648e84a (runs 46545145324 and 46547702641).
- M5's rounds, class 1a, full set: 46565951345 (e990a3b16), 46570762556 (27e02da5d), 46577503265 (3d714fc9d), 46581337335 (026d45313, the merge), 46585635449 (5b7e52b1d), 46591162180 (30ce3cd11), 46601426786 (47d1bcb05), 46615593621 (a4a2a3676). Reds were hosted noise rerun with `--failed`: `assistant-ink` 5 s, `serve.test.ts` throughput, `git/service.test.ts` 5 s.
- B2's `e2e:board-live` dry run green on 8511510fd (8511510fdbb1-20261201T025335Z) and e990a3b16 (e990a3b16185-20261201T032855Z), the two heads that changed B2's shared supports.
- The dry and paid runs above.
- The landing's head: class 1a and the Mac groups, named in the pull request.

## Recorded, not fixed

The tracker's B3 rows dated 2026-12-01: a `tell` cut at its deadline; a probe that fails during a plugin update; the rig's step 7 end and step 6's background claim; the rig's evidence, diagnostics and spend line; the sidebar card over a modal; "Peer session" on sminos frames.

## Environment friction routed around

- The MacBook shut down during M5; the executor's partial rig was kept as a diff and an archive outside the repository and checked whole by its successor before anything was committed.
- The Mac runner refuses runs from 06:13 to 07:00Z; dry run 5 was moved to the head that landed in that window.
- The mirrored evidence of dry run 4 carried the runner's host name in sminos's sender; from round 5 on all evidence hides it, and the coordinator raised the old copy with CI-opt.
- Hosted noise, as listed under Evidence.
