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

---

# Transcript index, Stage 2: execution report

Executor's account of Stage 2 of `docs/doperpowers/specs/2026-12-12-transcript-index-design.md`: M4's entry decision, M4a (added by IX-29), M4 and M5. It ran as subagent-driven execution on `ux-wave/index-stage2`, cut from master `19d7580e6`, with master merged at `7b5484046` (1e8d13e81) and `4ac0cbe2d` (99da83cfb).

## Status

Ready to land. Acceptance 10's self-hosted leftovers are green at `fbd65f8aa` (run 49897745411). Product code is at `fbd65f8aa`; the commits after it are docs only. The author's cross-model xhigh panel ran on `99da83cfb..c70126834`; its fix wave and the two review rounds after it closed by the stopping rule. On the measured lane: the A/B/A at `9fdc429b6` reads `same` on all 57 rows and stands for `fbd65f8aa` under R10 (met); IX-31 is met at 1.354 under the relaxed bar of 1.5.

## Milestones

| Milestone | Commits | Review | Gates |
|---|---|---|---|
| M4's entry | `36db62b13` (acceptance 9, failing first), U-5's reading, `50104df70` | The author ruled IX-27, IX-28 and IX-29 | class 1a RED at `2cdac870c` (TS2339 in the U-5 figures test, run 49437970409); fixed at `50104df70` |
| M4a | `30cbeefab..e5928a8d8` | opus task-reviewer: 2 Important (a stale second sleep split a wake from its owed calls; a rejected first wake stat lost its retry), fixed at `e5928a8d8`; 1 Minor to the tracker; the author read it and accepted | class 1a and desk-web GREEN at `e5928a8d8` (run 49440922020, tested tree its own) |
| M4 | `ee7a16dcf..7dcefd152`, master merged at `4ac0cbe2d`; waves `a0cb6801b`, `cfdad2a1f`, `7dcefd152` | Round 1: 5 Important, 2 Minor (wave 1). Round 2: 4 Important (wave 2). Round 3: 2 Important (wave 3). Final diff-only review approved; variants to the tracker by the stopping rule | class 1a and desk-web GREEN 49449577695 (`2bd45b68e`), 49456710328 (`4ac0cbe2d`), 49462755839 (`cfdad2a1f`), 49467406630 (`f82df4089`); hosted load-counts (A13) 49456753862 (39 checks, 0 diff), 49462801810 (41/0), 49467347397 (42/0, the disk session's reads `match`), each red only on the known `status.out.unchanged` row |
| M5 | Event arm `efa5a2da9`, profile `5dbe71619`; IX-31's field `dbe88d107`, `3349dcc5e`; IX-31's measure `1a0f09567` and the master port `8b5c20821`; §5's retry bound `6501037ab`, `ca647d041`; the keep switch `a16b90ddd`; the tail pin `9fdc429b6` | IX-31's field step: 1 Critical (the disk tab would not open), fixed at `3349dcc5e`, re-review approved. §5's bound: medium review, 2 Important (1 fixed at `ca647d041`, 1 dismissed), 1 Nit fixed. Tail pin: medium review, 1 Important and 1 Nit, both dismissed. Branch: the author's cross-model xhigh panel on `99da83cfb..c70126834`, 23 findings: IX-35 ruled for the first-window interleavings; 22 fixed in one wave (1 Critical, 20 Important, 1 Nit) (`8e313c997..b0dda1bb0`, two lanes), 1 to the tracker. The wave's high review: 5 Important, 2 fixed (holes in IX-35 (a)), 3 variants to the tracker; the last diff-only review (medium) found nothing | unit:darwin 49468790720 (history on/off 1.304 median; B-16 0.998), 49469120789 (event arm 1.688), 49471856764 (profile); acceptance 10's hosted class-1 set at `f82df4089` 49468847183 (50 green, 8 skipped, 0 failed); class 1a and desk-web 49474875951 (`3349dcc5e`), 49529970200 (`ca647d041`), 49529397175 (master port), 49557183179 (`9fdc429b6`); hosted load-counts 49474927710, 49529398670 (the page recorder's first live run), 49557181597 (`9fdc429b6`: 38 checks, 0 diff), each red only on the known row. Measured lane, all green: run 1 at `ca647d041`, run 2 at `8b5c20821`; `e2e:load-diag` at `9fdc429b6` (the launch regression fixed) and the A/B/A there (57 rows `same`); `e2e:load-diag` at `fbd65f8aa` (R10 met) and at the port `d28b70101` (IX-31 met, 1.354). At `fbd65f8aa`: class 1a and desk-web 49823212928; hosted load-counts 49823228377 (41 checks, 0 diff); the port `d28b70101` class 1a and desk-web 49806158880 |

## Decisions and spec revisions

- IX-27 to IX-29 at M4's entry; B-14 amended (acceptance 7's one exception); IX-30 and its two amendments (the `jsonFloor` charge, the per-follow bound) during M4; §5's failed first-window retry with two exits, and its bound (2026-12-15).
- IX-31 three times: no product change, decided by attribution; then head against master, like for like (the within-head confirmation dropped, since delivery is common to both builds); then the event-follow bar relaxed to 1.5 with the profile's attribution.
- IX-32 (the tail-first window placed from a pin; its bar lowered to one read inside the head start), IX-33 (32 MiB kept; no refusals measured), IX-34 (the A/B/A at the fixed head, and the signals that hold it), IX-35 (the first window as one queue step; exceptional exits restart, bounded). S-20, S-21.
- IX-31 once more: a run with a restarted open gives no verdict.

## Escalations and messages to the spec's author

- M4's entry decision (acceptance 9's routes, U-5, the follower's syncs) went to the author, who ruled IX-27 to IX-29.
- The pin's budget (IX-30) and its charge, the failed first-window read's exits, and a reload during a read were brought as questions during M4's review waves and ruled.
- The event arm missed U-2's 1.25 (1.688). The executor profiled it before changing product code; the author ruled IX-31.
- The hang (2026-12-15): the measured lane's machine was switched off by its owner during the `f82df4089` load-diag. A read-only pass for runaways found one real growth path (sends held behind a first window that stays unreadable), which the author had fixed (§5's bound).
- Run 1's two launch-time regressions (`newestWindowReads`, `firstReadThrough`) went to the author with their diagnosis before any product change. The author ruled fix (1) (IX-32), the keep switch and its Actions condition, IX-33 and IX-34.
- The panel's triage and IX-35 came from the author; IX-35's checkpoint (both invariants held; the deadline and the overflow kept on IX-18's read-again) and the restart bound went back and forth before the rest of the wave.
- The fix head's `firstReadThrough` and Q moved; I first read it as the wave's regression and the author agreed to a fix, but the kept lines placed it in a launch race both builds share (S-21), and the author withdrew the fix.

## Environment friction

- `pnpm vitest` refuses the worktree's symlinked `node_modules`; `./node_modules/.bin/vitest run <file>` works.
- An executor started the 300 MiB bench on this MacBook once and stopped it. The author then narrowed the local rule: only unit files with no darwin guard, no bench switch and no 300 MiB scene.
- The ci-gate calls lost their verdicts for about an hour on 2026-12-15 while the measured lane's machine was off; two `ci/` branches were left behind and later removed.
- Run 1's probe lines were removed with its scene root before collection; the keep switch (`a16b90ddd`) fixes that for later runs.
- My `git commit --amend` once landed on an executor's commit made in between in the shared worktree; I split the two back apart with their contents unchanged. Later commits in the shared worktree were checked with `git log -1` first.
- This laptop's load average ran from 37 to 120 during the unit reproductions, so they are read as ratios.
- I ran the panel's fix wave in two parallel lanes, and each ran the node project's whole typecheck; the two runs (about 5.5 and 3.3 GB) were the largest consumers when this machine ran out of memory. From then on one worker ran at a time, with one local typecheck at most and the whole-project check on CI.
- Local `tsc` in the worktrees reports missing `org-protocol` exports in files Stage 2 does not touch: the symlinked `node_modules` resolves that package to the main checkout's build. CI's static gate is green.
- My edit closing two tracker rows put the note outside the last cell, and the docs gate failed at `635400e3d`; fixed at `653f84d96`.

## Residue

- For SSFSKIM/MAWS#951 (the author registers it at landing): the event follow's and the tail's first-read cost over master (the tail's newest-window read 110.6 ms against master's 40.4 at `9fdc429b6`, its index encode). That is the encoder, the pin's per-event `jsonFloor` and `record` during the read, and GC; beside that micro-tuning, the structural route is a stored index, so that a cold open after the first skips the parse.
- For #951, with the item above (the author registers it at landing): keep the event follow's index across a resume, turning the `Follow` quiet at the unfollow instead of dropping it, so a resumed session's launch read is not discarded partway and read again (S-21).
- On the same ticket, as a measurement note: make the load scene order a resume's unfollow and the seam's ask in a fixed order, so `firstReadThrough` and Q stop swinging with S-21's race; the next measured comparison needs it.
