# Peers: the plan executor's report

Spec: [2026-12-04-peer-sessions-design.md](2026-12-04-peer-sessions-design.md). Branch `peer-sessions`, cut from master `6a2b64130`; the landing session (master-landing-architect) landed each milestone on master. This report covers the whole execution, S1 and M0 to M5.

## Status

All milestones are done: S1 in doperpowers, then M0 to M5 in MAWS. Every acceptance item passed (Progress, M5). The acceptance text is unchanged. Three rulings read an observable differently from its words: Decision Log 52 (proven by tests), 54 (item 10's listing clause) and 55 (item 17 by a closed drill-in). The branch's closing review ran at the xhigh rung (Decision Log 8, 46): 29 findings, fixed in two rounds of workers with a medium check after each, the rest in the tech-debt tracker; the account is under the spec's Outcomes, and the per-finding dispositions are in the commits from `673c40d3d` to `db5a8b2fb`.

## What landed

| Part | Landed as | Review |
|---|---|---|
| S1 (doperpowers): the published edge and the guarded send | `2e9bc4130` (sminos 1.83.0), `7f65ec72e` (1.84.0) | high, closed under Decision Log 50 |
| M0: facts observed | spec "Answers so far" | — |
| M1: the listing in mawsd, the projection in main | `58879d340` | medium, three rounds |
| M2: the Peers tool | `b884eb0ab` | medium |
| M3: drill-in, peer input, Open in tab | `1eb1499b3` | medium |
| M4: waking a stopped thread | `e2c77e993` (WIRE_MINOR 78) | medium |
| M5: acceptance | fixes `26ae5ae53` (Open in tab), `3e92ad0a2` (a released row reads Stopped); the landing session's `8cc53e0a4` (first show, Decision Log 53) | medium per fix |

## M5 in brief

The owner did items 1 and 2. An agent drove the owner's app for 3 to 11, 18, 19, 5 (a) and (b), Part C (items 4 and 11's cloud half) on a leased VM, and 15 by sampling `mawsd`'s child processes. The live wake file passed on the mini in its fourth run, `2d3951730`, with both cases green. The per-item results, with times and builds, are in the spec's Progress. Raw evidence is outside the repo, under `~/.local/share/maws-architect/m5-gui/` and `~/.local/share/peers-m5/`.

Three VMs were leased. The first two went unused, 0.65 USD each; the third ran Part C. All three are removed.

## Findings handed on

- MAWS 1092: wake another Mac's stopped thread (open, P1, needs design).
- MAWS 1099: idle release on a lane A record (closed by its owner).
- doperpowers 801: first snapshot of a cloud seat takes about 14 minutes. 802: a cloud seat wakes late. 803: no retire of another machine's seat.
- Tech-debt tracker rows (2026-12-06): drill-in lines lag one read; the refilled seat's earlier session is missing from Ended; one change costs four reads; a pasted frame settles a receipt.

## Friction routed around

- The live file's first three runs failed on the environment: the scratch directory was untrusted for `claude --bg`, the mini's gateway was holding every model call, and the test counted tool calls the seat made beyond its own steps. The test then trusted and untrusted its scratch repository in the person's config; since the closing review it runs its seats under an engine config of its own in the scratch directory and writes nothing of the person's config (its engines share the person's keychain sign-in, as their own engines do). It grants permissions through the repository's own project settings (the landing session rejected bypassPermissions), counts only its own steps, and keeps its transcripts when a case fails.
- WIRE_MINOR could not move on the branch alone, because the manifest gate compares against master's minor. It moved in the merge onto master.
- The owner-trust refusal test failed on Linux CI, where `/Users` does not exist. It now refuses a missing directory before realpath.
- The closing review: every Peers commit was already on master, mixed in with merges, so merge-base..HEAD held docs only. A synthetic pair stands in for it. The base `87bbd2112` is today's master with the code of the 120 Peers commits reverse-applied, and six conflicted shared files were reverted by hand. The head `afe19e903` is the tree of `320aeda71`. The ref `peers-closing-review` is local only and never lands. WIRE_MINOR's number is outside that diff.

## Not run here

Per the brief, nothing was typechecked, run in Electron e2e or run through the full unit suite on the MacBook. Gates ran on GitHub Actions through `scripts/ci-gate.sh`. Mac-only lanes ran on the mini through CI-opt.
