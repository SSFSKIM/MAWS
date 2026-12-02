# The continued session (board 940): execution report

The spec is `docs/doperpowers/specs/2026-12-01-continued-session-design.md`. It is owner-approved and records the build as it was made. Its `Progress`, its as-built paragraphs under Interfaces and Dependencies, Decision Log 10 and 11, and Outcomes & Retrospective say what was built. This report covers how the run went: the evidence, the friction, and what is left.

Branch `ux-wave/continued-session`, from `7b7924038`. No PR was opened by this run: the dispatching session writes it. The hand-over head merges master `95b186f35` in `c626631f8`. The commits above it change only docs.

## What landed

| Milestone | Commits | Review |
|---|---|---|
| M0, the move on disk | `2e9b682c6`..`f87f30b80` | clean after two fix rounds |
| M1, the wire's shapes and the engine host's facts | `17ef7b9b1`..`010074502` | clean after two fix rounds |
| M2, the index: one record, re-pointed | `fff8e2259`..`38ecb01eb` | clean after three fix rounds |
| M3, the transcript across the seam | `ada8b5e7e`, `351e981a4`..`f7dc1a8a2` | clean after two fix rounds |
| M4, lane A across the move | `0c4c76e3d`..`b3d9cdaa1` | clean after two fix rounds |
| M5, the window and the move end to end | `69bfaaeff`..`47d961911` | clean after four fix rounds |
| Whole-branch xhigh panel (run by the dispatching session) | `175ae9bb6..378e35f40` | 34 findings: 9 fixed (`3fffe8787`..`422decb0f`), 9 ship-with groups, 1 dismissed (Decision Log 11) |

## Validation evidence

- Class 1a and `e2e:desk-web` ran through `scripts/ci-gate.sh <worktree> --gates static,unit,probes,e2e:desk-web`:
  - the master merge `2ee7d29f0`: GitHub run 46808808878, green;
  - `9f6727ead`: run 46840072774, green;
  - `47d961911`: run 46843131361, green;
  - the panel's fix head `422decb0f`: run 46853785185, green. That run also included `e2e:cross-build` for the wire minor. It tested ci-gate's commit `5ef7a1a8`, which has the same tree.
  - the confirming round's fix head `cb79ca441`: run 46863563236, green, `e2e:cross-build` included;
  - the hand-over merge of master `95b186f35`, `c626631f8`: run 46867775750, green, `e2e:cross-build` included.
- `unit:darwin --runner macos`: green on `2ee7d29f0` (run 46808828745) and on the hand-over merge `c626631f8` (run 46867808923). The fix waves touched no macOS-guarded file.
- Electron e2e on the Mac, run by the dispatching session (this MacBook cannot run it):
  - `e2e:remote`: green 35/35 on `8ef2782a3`, and green on `8a6cbc281`.
  - `e2e:lane-a`: on `6c296befa`, 45 passed and 2 failed. One failure was a product bug: carried sends were not settled while the lane was gated, fixed by `settlePlaces`. The other was a wrong selector. Both were fixed through `47d961911`.
  - At `47d961911`, the M5 head before the panel's fixes: `e2e:lane-a` 48/48 with its three move cases, and `e2e:remote` 35/35.
  - At the hand-over head: the dispatching session queues `e2e:lane-a` and `e2e:remote` on `c626631f8`.
- The panel's fix wave was test-first. With the six product files reverted, the eleven new tests showed 10 failing and 1 passing. The one that passed guards a rule the fix keeps: a retry answered `moved` after a lost post proves nothing. With the fixes, 11 of 11 pass.
- A confirming medium review ran over the fix range `dd5e922c0..422decb0f`. Five findings were resolved, four partly, and it found two regressions. The coordinator ruled two items to fix: the replayed-status guard now runs after the drain (`56d3696f5`), and a kept send's lane stays shown until it settles (`cb79ca441`). Both were fixed test-first. Four items were shipped with, as lines on the tracker rows. The coordinator then read `166e26022..cb79ca441` itself and closed the review loop.

## Friction routed around

- **The doperpowers checkout was stale.** The local doperpowers main was at 1.70.0 and held a dirty file that was not this work's. I read the skills from a detached worktree of origin/main (1.71.1), which is still at `~/.local/share/maws-ux-wave/bg-move-m0/doperpowers-main`. It can be removed with `git worktree remove`.
- **pnpm fails in this worktree**, whose `node_modules` is a symlink. Local focused runs used `./node_modules/.bin/vitest` directly. The gates ran on GitHub Actions.
- **Electron e2e cannot run on this MacBook.** Every Mac e2e run was relayed through the dispatching session, by full sha and group.
- **M3's fixes ran while M4 was being built.** They were made in a side worktree, then cherry-picked as `351e981a4`, `00102bf29` and `f7dc1a8a2`. The worktree and its branch were removed afterwards.
- **The wire minor moved.** Master took `WIRE_MINOR` 72 for the Task Board's B6 while this branch held 72. The merge resolved the conflict to 73 and regenerated the manifest from master's. Git's auto-merge of the manifest had to be undone first, by checking master's manifest out before regenerating. #951's M14 will also bump the minor, so whichever branch merges second regenerates it.
- **The first review package was 19 MB.** It was rebuilt without the fixtures and the wire manifest.
- **The local machine was loaded.** Local `tsc` timed out, and nine timing-bound unit tests failed locally in files no fix touched. The gates' runs passed them, so the gates are the evidence.

## Findings outside this work

- **The job-state schema could not read 2.1.333's state files.** `JobStateSchema` rejected the ISO `updatedAt` that engine 2.1.333 writes, so the registry read every job's state as unreadable. M1 fixed it, since this work depends on reading the job state. The bug predates this branch, and anything else reading job states on that engine was affected.
- **Unattributed scratch from before M0.** M0 removed the 112 `/tmp/bgm*` and `/tmp/bgmw*` folders its own runs made. It left nine `/tmp/cc-daemon-501` hash folders and nine `/tmp/bgm<n>` folders, from 30 November or early 1 December, that it could not tie to its runs. The macOS sweep will remove them.
- **A sheet answer given on the old session's record is lost.** In M0's answer 14 (fixture set `spikes/protocol-probe/fixtures/uxwave/bg-move/sheet/`, sminos 1.71.1), the answer stays `taken: false` and reaches no transcript. This belongs to the question sheet's owners. The dispatching session took it to file on the doperpowers board.
- **The stream-json engine refuses `/background`.** On 2.1.333 it answers that the command "isn't available in this environment", so only a terminal can make that move.

## Residue

- **The `ai-title` carry, idle-job retirement and workflow files were not observed.** In M0 no run's X had an `ai-title`, no idle job retired, and no workflow wrote. So the carry of an engine title, what happens to a retired job, and how workflow files cross the move are designed from the engine's code alone. A probe run with each would settle them.
- **Nine ship-with groups from the panel** are rows in `docs/tech-debt-tracker.md` dated 2026-12-02: restart and closed-app ordering, custody edges, a split's agent and sidecar views, inherited agent files across a worktree move, the follow's rebind at phase 2, the index's holds and drain timing, the exact reads' robustness, a second move inside the first's window, and confinement checked by realpath. Two of them, the oversized row parsed whole and the full listing per exit, are known costs handed to ticket 951 (performance).
- **Other machines' viewers** are a ticket of their own (Decision Log 8). §7 keeps what is known as that ticket's input.
- **The panel fixer's two concerns.** (a) If MAWS stops between the registry's fact and X's `continued-in` row, and X is later resumed and moved again, X's divergence is never read from the file. That follows from the rule that an estimated seam is never evidence. (b) The custody fence on X lapses at `PARK_RESOLVE_MS`. If the index takes longer than that to re-point, a guard about X reads it as released.
