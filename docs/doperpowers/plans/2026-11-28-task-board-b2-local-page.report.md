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
