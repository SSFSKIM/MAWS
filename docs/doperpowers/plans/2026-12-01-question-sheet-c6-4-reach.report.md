# Question sheet C6.4: reach, and a session under SSH. The execution report

The account of executing `docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md`, child C6.4 of the composite `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, MAWS board #902. The execution document holds the record: Progress, the "As built" paragraphs in §S3 and §S4, "As run", and the retrospective. This report says how the work went and where the evidence is. The final head's gates and its last live run are in the pull request's body, because they name this report's own head.

## Status

DONE. M1 merged in doperpowers. M2 and M3 are on this branch, each reviewed clean, and the branch's medium review and its one narrow re-review are closed. No escalation was needed.

## The milestones

| milestone | commits | review | gates |
|---|---|---|---|
| Refresh | `f20256e0e`, then re-pins at `ab1d34282` and `8e04c911a` | none | none |
| M1 (doperpowers) | PR #702, merged as `d2e1c5e9f`. Branch `d92fc80fb`..`70da26475`, with two fix waves | task review and medium branch review, both closed after the waves | bare `ci-gate` GREEN on `70da26475`: run 46711146086 |
| M2 | `be8da7231`..`0a03aeace`, fix `1f90da33c` | task review, then one fix wave and a re-review | class 1a run 46748961091; e2e run 46748982435 (remote, lane-a); daemon-idle-enrolled valid on `187bf583e` (run 46725506192) |
| M3 | `86eea852a`..`6a31a9489`, fixes `4f04692ff`..`e0284830a` and `099cad559` | task review and whole-branch medium review in one fix wave, then a narrow re-review of each | class 1a run 46788828480 and e2e run 46789199032 on `e0284830a`, the head of the run of record |

## What the reviews found, and what was done

- **M1, fixed. Each case where the facts did not fail closed:**
  - a pending launch claimed between the record's read and the pending file's read;
  - the 5 s bound raised as an `Exception`, which a resolver's own `except Exception` swallowed;
  - an inaccessible record, binding, pending file or stream catalogue read as absent;
  - a dangling pending link read as a claim;
  - a version-2 file not named `<name>.json`.

  Also fixed: the live check's SSH case failing rather than skipping, and the missing R11 test.
- **M1, recorded.** On `/clear`, with the classic hook first, the facts are erased until the next step, and the line falls to `sminos sheet show` meanwhile. This is in PR #702's Unresolved Review Findings.
- **M2, fixed:**
  - a hub attempt that ended during its own project replay still told `welcome`, which set `connected` back to true and kept the file renewed;
  - the schema helper now checks every keyword, under `items` too, before it reads the value;
  - an explicit test that no sink means no file.
- **M3 and the branch, fixed:**
  - a yield withdraws the cards file from the moment it begins, not only at `yielded` (R6 and §S4 rewritten);
  - the rig's assertions on step 4's receipt and reply, step 5's dialog and cancellation, and step 9's 1 s listing;
  - the admission's refusal of a model that is not Haiku, a gateway off loopback, or a malformed cutoff;
  - process identity checked for every root the teardown ends, the hop's listener included;
  - step 0 naming R14's fallback;
  - pane environment names checked.
- **M3 and the branch, recorded in `docs/tech-debt-tracker.md`:**
  - an RL10 connection replaced behind a frame in flight keeps the old project list until that frame settles;
  - a development daemon's cold spine, with a bundle rebuilt in place, keeps the file renewed.
- **Not taken:** the hop's `sshd` warnings kept apart in the log. They are cosmetic.

## Environment

- Nothing was installed, built or run on the executor's machine. Every test ran through ci-kit (doperpowers) or `scripts/ci-gate.sh … --class1a linux` (MAWS). The one local command beyond reading was the set's generator in write mode, which the dispatcher allowed.
- The Linux class 1a runners often cancelled jobs at their 30-minute limit. Each such run was completed by rerunning the timed-out jobs.
- `e2e:daemon-idle-enrolled` was ruled invalid three times on `1f90da33c` because of the Mac's load (5.7, 6.4 and 5.9). It measured validly on `187bf583e` and again on `e0284830a`.
- The `docs` job ran only on docs-only trees until master's #949. Before that, the tracker's cells were checked by reading the rule. Since then, class 1a runs it with static (run 46777845594 onward).
- On the second Mac, everything durable sits in the task's directory under the account's `.local/share`: the clone at the run's head, built; the doperpowers checkouts at `d2e1c5e9f` and `7802e4bc9`; the run script; the build and run logs; and every run's `steps.jsonl`. Each run's scratch, `TMPDIR` and output were under `/tmp`, as the rig's `assertScratch` requires, and were removed at the run's end. The owner's profile, home, sminos home, `~/.ssh` and system `sshd` were not touched.

## Spend

US$0.0310 of the US$0.25 cap over seven runs to `e0284830a` (Progress has each run). The last run, on the head handed over, is in the pull request.

## Residue

- The live check's `ssh-reach` case in sminos (`sminos/tests/mods/live-sheet-check.py`) has not been run. It is sminos's own smaller check and needs a live engine. This branch's M3 proves the same path end to end.
- C6.3's live rig (`test/live/sheet-phone.live.test.ts`) moved its shared pieces to `test/live/support/cards-phone.ts`. It was type-checked and linted, not run live again. Its next live run is the first proof of the move.
- The live rigs reuse C6.3's Playwright browsers directory on the second Mac. If it is cleaned, a run needs `playwright install chromium` first.
