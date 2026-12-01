# Task Board B2, landing B2a (M1 to M4): the execution report

The run of `2026-11-28-task-board-b2-local-page.md` for its first landing, by the plan-executor controlling doperpowers:subagent-driven-execution. M5 was not started.

## Outcome

M1 to M4 built, each reviewed clean at its boundary, plus one task after M4 (the re-pin of the published set from version 3 to version 5, as P16 says and the composite's writer ruled). The whole-branch review at high converged after one fix wave and a two-line follow-up. Master merged in twice (the second for the Spaces-order fix). It landed as #918, master a1fbca71d, merged by the master-landing-architect after its own merged-tree gate (run 46343850697).

Commit range: `d99055aae..a3d6bb821` (the document's first commit e28548b55; the run's first commit ea74f04e9).

## The milestones

| | built | fix rounds | the review's main findings |
|---|---|---|---|
| M1 | ea74f04e9..ce0fd908e | 1 | a line that threw instead of being refused; a deadline that did not bound finding the command; a replay that took a changed `wake`; `examples/state.json` unheld |
| M2 | f8f743fe2..f7a2280aa | 2 | the switch asked in `bind()`, holding the sheet's bind, then after the home's discovery; the board's removal outside stop()'s bound; the registrations' confinement copied (became H6), and H6's first form changing two sheet outcomes |
| M3 | 9ae60da3f..e87c9b751 | 2 | a card's currency judged by its id, then a tie at one `seq` won by the later answer; kept lines outliving their verdict and pairing; a second `seen` in one viewing; reads outliving the Closed tab and a hidden tab |
| M4 | 23728fb70..454f28a05 | 2 | K13 claiming a wake the record did not establish; a closed card losing a retry; `seen` acknowledging the wrong read and outliving its viewing and pairing; a narrow deep link blank on a failed read; the fixture's teardown signalling by name (became H7); the Markdown's deny-list copied (became H8) |
| re-pin | aed1e8a0c..7659fdc73 | 0 | clean |
| branch review | 4131e6a15, ca444d56f | 1 + 1 | P1: an act could start after an unpair during the command's discovery; P2/P3 on what a card reports of the sending, the Closed list's failure, `/tasks/`, a tag with no closed match |

Every decision and interface as built is written into the document (§7 to §15, P12, the look's notes, Progress, Outcomes & Retrospective), and what this child makes false in the composite is the document's last section (entries 1 to 13; entry 14 left the list with the re-pin; entries 2 and 11 updated for version 5 and `tell`).

## The holder's code

H1 to H5 as accepted. Three more, each from a review finding, each the holder's yes relayed by the coordinator and built in the holder's form: H6 (`confined-file.ts`, the registrations' confinement shared), H7 (the page's rig ends its daemon's detached engine host; about 40 lines in `rig.ts`, mostly the board fixture's code moved over, with the lock's start time and scratch profile checked before any signal), H8 (a provider in `transcript/view/context.tsx` that replaces the Markdown's ambient actions; SheetMarkdown and TaskMarkdown use it). The holder's tests stand unedited.

## Gates and environmental friction

- Nothing was built or run on the MacBook. One executor ran a `node -e` once to compute two punycode expectations (no product code); recorded at M1's review.
- The ci-kit pool stopped starting jobs on 2026-11-29. A run sat queued four hours (46298691768, cancelled). From then: class 1a and e2e:sheet-page / e2e:desk-web on GitHub-hosted ubuntu-24.04 with `--class1a linux` (both e2e groups do run there), the Mac groups through CI-opt's manual mini lines.
- One executor's gate wait missed its run's end (it polled a log); the coordinator spotted it and it was resumed with the run id.
- The page's rig leaked each daemon's engine host (about 100 MB a case), which OOM-killed e2e:sheet-page once M4's cases joined; fixed as H7.
- Flakes outside the branch: `artifact-tools.test.ts:425` (a tie of two creation times; fixed on master by 3e6922fcd, merged in), `src/services/index/source.test.ts:513` (logged), `assistant-ink.test.tsx` (a 5 s timeout on the hosted runner), `held-host.test.ts` (one red on the final head; green on the unit rerun 46342239084).

## Final evidence

On the head a3d6bb821:
- `scripts/ci-gate.sh a3d6bb821 --gates static,unit,probes,e2e:sheet-page,e2e:desk-web --class1a linux`: run 46339442148: static, probes, unit 1/4 and 2/4, e2e:sheet-page, e2e:desk-web green; unit 3/4 (`assistant-ink.test.tsx`, a 5 s timeout) and unit 4/4 (`held-host.test.ts`) red, one case each, outside the branch.
- The unit rerun, `--gates unit --class1a linux`: run 46342239084, unit 1/4 to 4/4 all green.
- The manual mini gate by CI-opt, a3d6bb821, 2/2 PASS: e2e:lane-a (32 passed) and e2e:supervisor-daemon (28 passed), `--host-only`.

Not yet seen: the holder's read of the eight files (How it lands, step 2); M5's live run.

## Recorded, not fixed

Tracker rows added by this landing: P22's 32 MiB bound; the switch set only in the login shell; the artifact-tools tie (now fixed on master); a closed Updated task not markable seen from its row; an unanswered `seen` not replayed under its key; TaskBoard's passive unmount cleanup; `source.test.ts:513`. Also in the PR's Unresolved Review Findings: the first board registration written twice when the switch answers before the home; the stand-in's limit across a write.

## Residue

None.

## Pictures

The built board's pictures (12 PNGs, from `shots.spec.ts` on a hosted Linux runner, run 46339085729 of a throwaway commit on no branch) are outside the repository with the coordinator, for the owner.

# Landing B2b (M5): the execution report

M5 was built by one executor and task-reviewed at every fix round, from the rig's first build (three rounds, converged at a51651c06) to its last fix (0115a0f0b). It was accepted by paid run 4 on the Mac. The default was then turned on, master was merged in (B3a, 65c0b72f7), and the branch was reviewed at high.

## The live runs

All runs went through CI-opt's gate tool on the mini. Each paid run had the owner's yes and a cap.

| Run | Head | Result | Spend |
|---|---|---|---|
| paid 1 `2f7d2cff367e-20261130T080727Z` | 2f7d2cff3 | red at step 0: the plugins' commands ran from the clone's own directories, while the check expected the cache copy | US$0.0028 |
| paid 2 `6580611d95fe-20261130T095148Z` | 6580611d9 | red at step 9: the wake's environment was judged from a pre-started worker's `ps -E`; MAWS's login-shell capture of `SHELL=/bin/sh` had reordered PATH; a `/tmp/cc-daemon` entry was left | US$0.0051 |
| paid 3 `f8fe95d60f50-20261130T123600Z` | f8fe95d60 | red at step 9: the start line was read as `hook_additional_context`, while the engine records plain hook stdout as `hook_success`; it was read once, with no wait | US$0.0052 |
| paid 4 `0115a0f0bb12-20261130T153136Z` | 0115a0f0b | **green, accepted**: steps 0 to 11, containment held | US$0.0059 |

Six dry runs (`BOARD_LIVE_DRY=1`, no `--live`) went green, one before each paid run that followed a setup or teardown change. Each spent US$0.

The engine facts behind the fixes were read from the engine's own code (2.1.332), and the spec's Outcomes "B2b" states them:
- a directory marketplace's commands run from its source;
- `claude --bg` goes through a per-configuration transient daemon whose environment carries the route;
- the session runs in a spare that receives its environment over a socket;
- the daemon's directory is `/tmp/cc-daemon-<uid>/<hash>`;
- `claude daemon stop` also stops an installed launchd service;
- SessionStart stdout is recorded as a `hook_success` row.

## Reviews

- Every fix round of the rig was task-reviewed until clean. One round found a critical issue, the teardown's `claude daemon stop --any`, and it was fixed (the daemon is now ended by its proven identity) before any paid run reached it.
- Dismissed with reasons: socket ownership at the computed daemon entry, where only a hash collision is left; and the engine's own deletion of stale sibling daemon directories, which the run records.
- The branch review at high found one regression from the flip: the spine's no-read case now runs with the switch off. It also found five rig limits, logged in the tracker.
- The landing gate then found four process suites reading the board's first message where they expected the sheet's. Those tests now read past it. One new case, with the switch unset, shows a sheet-only page served one `board` message while its own frames and flow are unchanged. Product code is unchanged: the page's client passes a `board` message to its board and nothing else.

## Gates

The ci-kit pool is down, so class 1a ran on hosted Linux with `--class1a linux`, and the Mac lines on the mini.
- 3495cb1ab: run 46459416784 green (static, unit 1 to 4, probes, e2e:sheet-page, e2e:desk-web).
- 226859cb5: e2e:lane-a on the mini, 41/41 (`226859cb5e2d-20261130T160238Z`).
- One flake: `src/services/index/source.test.ts` read red once in run 46454952078. It is a 20 ms settle, in code the branch doesn't touch.

## Environmental friction

- The pool outage.
- A launcher bug in CI-opt's `--e2e-env` fix (`apply_e2e_env`), which CI-opt fixed.
- A system dialog on the mini that refused one dry attempt; the owner dismissed it.

## Pictures

The 19 files of paid run 4 (pictures, panes, steps.jsonl) were handed to the owner outside the repository.
