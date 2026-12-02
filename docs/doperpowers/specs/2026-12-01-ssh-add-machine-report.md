# Add machine… over SSH: the execution report (board 934)

Spec: `docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md`. Branch: `ux-wave/ssh-add-machine`, from `2475aeeee`, with master merged in at each landing point (last: `7a2040eef`, at `9484b119e`). This report is the controller's account. The design and its history are in the spec (Progress, the "As built" paragraphs, Decision Log 38 to 45, Outcomes & Retrospective). It does not repeat them.

## Milestones

| | Commits | Review | Gates |
|---|---|---|---|
| M1 `mawsd`'s side | `c6c97028f`, fix `2f915f7ee` | clean after 1 round | class 1a |
| M2 the packs | `b42360c6c`..`06bb003e7`, `39f6454b6` | clean after 2 rounds | class 1a; packs published, verified, rerun unchanged (run 46713727464) |
| M3 the SSH connection | `01414a3c6`..`2a2ad79ec` (built in parallel on its own branch, merged at `b74bcc7db`) | clean after 4 rounds | class 1a; `unit:darwin` 16/16 real-`sshd` cases |
| M4 check and install | `c8e03595b`..`eeb11de6a`, live `2f84ec2bd` | clean after 6 rounds (A20 closed as "refuse unless established") | class 1a; live 9/9 on a devcloud VM |
| M5 run, enrollment, `ssh.*` | `e316f90c4`..`ed541d944`, fixes to `89abc1d62` | clean after 3 rounds | class 1a; Mac `e2e:machines`, `remote`, `settings` |
| M6 the window | `aeca3a106`..`4eb84cf90`, fixes to `c98405448` | clean after 3 rounds | class 1a, `desk-web`; Mac `ssh-add` 9, `remote` 35, `machines` 2, `settings` 28+1 skipped; rig 32/33 |
| M7 acceptance | packs at `25c305d6d`, `e61a7e86e` and `9484b119e`; live at `9484b119e`; tracker rows | the branch review below | see Validation |

## The branch review

- **The xhigh panel** at `ed0b7a8a8..25c305d6d` returned 29 findings. 25 were fixed, by two executors in parallel worktrees grouped by file set. 3 shipped with tracker rows. 1 was dismissed with its reason.
- **A confirming high round** on the fixes returned 10 more, all fixed (waves A2 and B2).
- **A last medium round** returned 4, all fixed (A3), plus 2 ship-with rows.
- **The coordinator's own read** found one item, a refusal's detail no longer redacted once output was parsed unscrubbed, which I fixed (`635cb1428`).

Rulings and their reasons are in Decision Log 43 to 45. The coordinator ran each panel round from its own session; it kept the triage and findings files outside the repository.

## Validation

On the merged head `9484b119e` and the final head `6c99b1beb` (a test's type fix and docs after it):

- **Acceptance 15.**
  - Recipe: `git push origin HEAD:refs/heads/packs/ssh-add-machine`, wait for the run, `node .github/scripts/mawsd-packs-verify.mjs <sha>`, then `gh run rerun` and a diff of asset ids and digests.
  - Result: run 46834645174 `verified 9484b119e… linux-x64 62153832 linux-arm64 61748581 glibc 2.28`; the rerun's diff was empty, and verify passed again.
  - The same was done at `25c305d6d` (run 46801324900) and `e61a7e86e` (run 46834221188).
- **Acceptance 6, and this Mac's half of 12.**
  - Command: `MAWS_LIVE=1 MAWS_SSH_ADD_LIVE=1 … pnpm exec vitest run --project live test/live/ssh-add.live.test.ts`, against a fresh devcloud VM (Ubuntu 24.04.5, systemd 255, OpenSSH 9.6), with packs older `25c305d6d` and newer `9484b119e`.
  - Result: 9/9 passed in 201 s.
  - On the VM as the scratch account:
    - `readlink current` gave `releases/0.0.0-9484b119-3378242e`;
    - `is-active` gave `active`;
    - Linger was `yes`;
    - the upload directory was empty.
  - Sudo lines for the account after the run's start: 0, where the control before it counted 1.
  - The VM was created within the caps, used, and taken down with `devcloud vm down`, which answered "departed and deleted". It is absent from `devcloud vm ls` afterwards. Its name and the listing are in the hand-back, not here, since this repository is public.
- **Class 1a and `e2e:desk-web`.** Green at each fix head; at the final head `6c99b1beb`, run 46837711840.
- **`unit:darwin` at `6c99b1beb`.** Green, with the real-`sshd` cases (run 46838169394).
- **The macOS lane (CI-opt's manual gate) at `6c99b1beb`.** `e2e:ssh-add` 9 passed, `e2e:remote` 35 passed, `e2e:machines` 2 passed, `e2e:settings` 27 passed and 2 skipped.
- **The rig at `6c99b1beb`.** All 36 `add-machine-` scenes reached, from one build of that head, none stale, `add-machine-menu-greyed` included (missed at `c98405448`).

## Friction routed around

- **Electron e2e.** It cannot run on the authoring MacBook (`e2e/support/processes.ts`'s `ps` hits ENOBUFS). Every Electron group and the rig ran on the Mac mini through the coordinator.
- **Heap exhaustion in the static gate.** Its `typecheck-1` exhausted the 5 GB heap three times on this branch and was rerun. CI-opt raised that step to 8 GB (MAWS #963), which this branch now carries from master.
- **The VM count cap.** It was full at M4 and at the start of M7. M4's VM ran on the owner's relayed yes. M7's waited until a slot was free and needed none.
- **pnpm in this worktree.** It refuses its dependency check because `node_modules` is linked from outside the worktree. Local single-file runs used `node_modules/.bin/vitest` directly.
- **Two failure modes from the Mac guest's Tart NAT teardown.** One was a history read that is never retried, which the coordinator filed as MAWS #952; the other was a known 1-in-15 settings flake. Both were judged infrastructure; the same groups passed at the next head.

## Residue

The rows dated 2026-12-02 in `docs/tech-debt-tracker.md` under board 934, and §14's backlog items, for the dispatching session to register:

- **Ask an admin to add a machine.** A member who may not enroll sends a request that an admin approves (A2). Today the menu item is greyed with its reason.
- **Abort and reconcile an enrollment at the hub.** A run that stops after the key leaves an enrollment only the hub can clear (A34). The same gap exists for the enrollment sheet.
- **Verified provenance and pruning of packs.** Packs are pinned by commit and sha256 but not signed (A25). Old days' releases are never pruned (A24), and pruning would also close the >99-asset manual recovery row.
