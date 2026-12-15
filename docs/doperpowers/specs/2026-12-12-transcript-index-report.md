# Transcript index, Stage 1: execution report

Executor's account of Stage 1 of `docs/doperpowers/specs/2026-12-12-transcript-index-design.md` (M1a, M1b, M1c, the hold, M2, M3 to "ready to land"), run as subagent-driven execution on `ux-wave/switch-back` from base `84f21fe0c`.

## Status

Ready to land. Code at `abcfd73ae`; the commits after it are docs only (spec Progress, Outcomes & Retrospective, this report). Every review loop is closed; the measured load-diag at `abcfd73ae` is green and meets R10's conditions, so the A/B/A at `b52f9bb6e` stands for the landing head. U-6 waits on devcloud's secret store; nothing rests on it.

## Milestones

| Milestone | Commits | Review | Gates |
|---|---|---|---|
| M1a | 84f21fe0c..af0f6cfa0, fix 850016c70..f76065df6 | opus task-reviewer: 2 Important + 4 Minor, all fixed; re-review clean | class 1a RED at a4fa2f19d (TS2322, run 49052695642), GREEN at af0f6cfa0 (run 49053610971), GREEN at f76065df6 (run 49055371792) |
| M1b | c6525d695..9c9bda91e, fix 4f657c729..863d60993 | opus task-reviewer: 2 Important + 7 Minor; 8 fixed, 1 dismissed (vitest hint); re-review clean with 5 Minor (2 carried to M2) | class 1a RED at 6522185cf (unrelated renderer flake), GREEN at 9c9bda91e (run 49074605480), GREEN at 863d60993 (run 49077585284) |
| M2 | d46331e5a..b86a88f57, merge 3b3e6a4e0, fixes 9ff7b5c3b..da7bea69e and da7bea69e..94c100666 | opus task-reviewer: 4 Important + 8 Minor, then 3 Minor, then 3 Minor; all fixed but two recorded (dormant index growth after a budget pass; file growth) and two carried to M2b | class 1a GREEN 49096379719, 49103550626, 49208420539, 49212602057; desk-web 49096389411; unit:darwin 49097610521, 49103541703, 49208407945; hosted load-counts 49097320669, 49202343005 (A13 shadow pass; red only on the known status.out.unchanged row); measured load-diag at 3b3e6a4e0 GREEN (author-booked; switch back 42 ms median) |
| M2b | 24aeded1c..6b6e6f434, fixes 6b6e6f434..de694406a and 00551a6d2 | opus task-reviewer: approved with 7 Minor (6 fixed, 1 recorded), then 2 Minor fixed | class 1a GREEN 49220948112, at de694406a and 00551a6d2 (49233939635); unit:darwin 49220968640; desk-web 49220968442, 49233642567; hosted load-counts 49220948467, 49225881018, 49228908046 (IX-24's first run: rebuild caused by eviction, shadowDiff 0; red only on the known row) |
| M3 | b52f9bb6e (head of record for the measured runs); panel fixes 1fcb21326..8fbb5f02e and 88229ae3c | xhigh panel (Claude-only) 2 Important + 5 Nit, all fixed; confirming review approved; author's read of the last commit | measured load-diag at b52f9bb6e green (switch back 40.9 ms median, cold read 1993 ms, index 29.64 MiB); master's load-diag green (1821 ms, U-2 met at 1.094); acceptance 10: class 1a 49235374847, hosted set 49236738760, self-hosted leftovers 49263572561; at 88229ae3c class 1a 49306752448, desk-web 49306766716, unit:darwin 49306751320, hosted load-counts 49306750105 (known row only) |
| M3, second panel | fixes 0d9d8c580..c88155a4c (wave A: correctness and races; wave B: cost, accounting, diagnostics, privacy); wave C dec75839c..179299178; regressions f20b2e0aa, b2f0ff0ae | cross-model xhigh panel `wf_16ccc443-6f6`: 22 confirmed Important, 19 fixed, 3 to the tracker; confirming review (astra, high) on 88229ae3c..a514946c3: 8 open variants + 1 regression, all fixed (wave C); wave C's review (astra, medium): 2 regressions fixed, 3 variants to the tracker; loop closed by the author's stopping rule | at a514946c3: class 1a 49336405600, desk-web 49336384165 green; at 5587e5691: class 1a 49343536121, desk-web 49343537650, unit:darwin 49343543923 green; at abcfd73ae (tree f684d1ad): class 1a 49346041758, desk-web 49346049264, unit:darwin 49346041423 green, hosted load-counts 49346040948 red only on the known `status.out.unchanged` row; measured load-diag m3-diag-landing green (switch back 43.7 ms median, cold read 2055 ms, U-2 1.13, index 29.64 MiB, Q 29.8, PageCache 1.9 MiB); A/B/A m3-ab at b52f9bb6e green, 57/57 "same" |
| M1c | a5850c9d4..9c65a0d44, fix a09b37c90, bench d46331e5a | opus task-reviewer: 1 Important (firstReadThrough would be the contended build-time read) + 5 Minor; fixed before the measured run; re-review approved | class 1a GREEN 49080858921, 49082365698, 49083228581; unit:darwin 49079944989 (ratio 1.67), 49081779334 (1.686), 49083260117 (index-only 1.384) |

## Gate runs

See the milestone table; every class 1a run named there was read from its result line.

## Decisions and spec revisions

- U-1, U-4 verdicts written (71156e0ab, refreshed 6080e70e7). IX-18 records the author's rulings on M1a's readings (850016c70). M1a ticked (c6525d695).

## Escalations and messages to the spec's author

- M3 (2026-12-14): the second panel's triage came from the author; each fix wave's amendments (§6's re-placement on a moved epoch, B-9's walk past lost windows, §10's `failed` wake and shadow outcomes, acceptance 7's wording) were sent as checkpoints. R10 (whether the A/B/A stands) was the author's ruling, with the overturn condition the landing run then met.

- After M1a: U-6 ready to run (paid engine run, 2 launches, 7 haiku calls, engine 2.1.337); held for the owner's word. The author ruled IX-18.

## Environment friction

- The auto-mode classifier refused the executor's push of 88229ae3c once; it appealed citing the brief's authorization and was granted.
- The self-hosted Mac's lane went down during M1c (link timeout), so the hold ruled on the bench; another lane deleted checkouts during M3's measured run (S-18), after which every figure was read.
- This session's host could not run the astra, sol or antigravity reviewers through M3's first panel; every reviewer there ran on opus. After the host moved to 2.1.346, the confirming reviews ran on astra at the author's direction.
- During wave C two executors ran focused suites at once while the machine's load average reached about 263 on 10 cores; three timing tests failed in one combined run and passed on their own. CI's gates at each head were green.

- `ci-gate.sh --gates e2e:load-counts --runner macos --lane hosted` still adds a copy job on the self-hosted Mac when the change edits that e2e group (gate-plan); two M2 runs did so unintended. Every later e2e run passes gate-plan's flag that suppresses that copy, with its reason. Reported to the spec's author.

- U-6's VM could not be made (2026-12-13): `devcloud vm up` counts every account's VMs strictly against the unconfirmed cap, and the Hetzner account's listing failed with Secret Manager HTTP 403 on its token, so no account could create a VM. Nothing spent; the owner was asked to restore access, approve a Hetzner-less profile, or drop the run.

## Residue

- The resolver delivers one id twice in one log after a bridge row, a fork and a return to the earlier branch (`user.message b2`, `peer.message b2#1`); predates this work; X1 expects unique ids. Registered as SSFSKIM/MAWS#1163 (bug, P3); reproduced by the differential case "a sminos bridge: words into a running turn, an interrupt and its cut, a peer delivered while idle and waiting for the next turn" (`src/engine-host/fs/index-differential-mapping.test.ts`); spec S-16.
