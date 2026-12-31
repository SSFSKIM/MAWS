# RW12: every scene group, on Linux and on hosted Macs

31 December 2026. What the rule in [the roadmap](../specs/2026-12-20-remote-workstation-design.md#tracking-map) asks before anything is installed: every end-to-end group green on a hosted Mac once, on the integrated master. The release commit is `191b1ff1c9` (IPC 154, RL2 1.68, sminos 1.166.3).

## What ran

| Where | On | Result |
|---|---|---|
| Linux pool, 62 groups with the real app under Xvfb | `406b99842b` | What was red was Linux itself (no Dock, no traffic lights, no render runtime), a stale test, or one of the four faults below (#1508) |
| Hosted Macs, the first half of the groups, `cross-build` against an installed-era peer, `packaged` | `cd676a35a3` | Green but for what is below ([52894494250](https://github.com/SSFSKIM/MAWS/actions/runs/52894494250), ended by hand once master had moved) |
| Hosted Macs, the other half, `remote` included | `2fd261a7db` | Green but for `transcript` and `panel` ([52904973244](https://github.com/SSFSKIM/MAWS/actions/runs/52904973244)), green since ([52912284746](https://github.com/SSFSKIM/MAWS/actions/runs/52912284746)) |
| Hosted Macs, `default`'s own scenes | `4d260cd302` | 37 passed, 5 skipped by design ([52910606677](https://github.com/SSFSKIM/MAWS/actions/runs/52910606677)) |
| Hosted Macs, the remote plays: the day in its eight parts, the proof on both routes, folders, Spaces, a machine's page, restart, update, setup, and launchd over SSH | `48ae758db7`, then the fixes | Green ([52897528092](https://github.com/SSFSKIM/MAWS/actions/runs/52897528092), [52900727921](https://github.com/SSFSKIM/MAWS/actions/runs/52900727921), [52903337554](https://github.com/SSFSKIM/MAWS/actions/runs/52903337554)) |
| The release commit's own gate (static, unit, probes, `packaged`, `cross-build`, `lane-a`, `to-human`) and plays; on Linux the switch from the installed Staging 21 and back | `191b1ff1c9` | [52914379441](https://github.com/SSFSKIM/MAWS/actions/runs/52914379441), [52914391359](https://github.com/SSFSKIM/MAWS/actions/runs/52914391359); pool 24301. One packaged shard needed a second run: a drawing's clock beside one that floods (`e2e/mod-client.spec.ts:199`) ticked too slowly once, its code unchanged since it was green the same morning |

## Faults of the app it found, all mended

- A new chat's answer stopped streaming, the line of a message left to go later was lost after a restart, "Sending…" could stay, and an extension's Options page didn't open (#1508).
- An open file and a folder's rows were emptied when a read was under way as the link was lost; now they stand and are read again when it is back (#1512).
- A request of this Mac's own terminal session, answered in the terminal, left its card without a word. Made by the final review's own mend a few hours before (#1514).
- A session floated into its card could show a message further on than the one being read, where the text wraps shorter there (#1518).
- Where a machine had no first answer to give, a long conversation's events went unpacked beside the replay, so the newest rows came late on a slow link (#1517).

## What it says of the tests

A stand-in that leaves out a field the real program always sends proves nothing of what depends on the field: the receipt's scene was green in every place where it couldn't fail. The stand-in for sminos names the raise it settles now.

## Not covered

- `connectors-oauth` and `discover` need secrets or a home that only the owner's mini has, and it takes no jobs now. Both were green on Linux on `406b99842b`, but for two sign-ins that need a Mac.
- The key beside a transfer: the usual key costs 14 to 36 ms more on hosted Macs, the second slowest of 32 up to 148 ms, over the 100 ms target. The scene holds the median to the target and the slowest to 300 ms; the target itself is judged between two real Macs.
- Not here, since no runner has them: a real sign-in, Touch ID, sleep, the hub that is really deployed, daily use.
