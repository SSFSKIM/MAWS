# RW12: the final integration review

31 December 2026. The [parent design](../specs/2026-12-20-remote-workstation-design.md) asks for a scoped cross-repository review of the built whole and a lineage check before it closes. Read: MAWS master `788ff4e003` with #1503, and sminos as it will be released (doperpowers #1112 and #1115). Three reviewers by area, reading only; every finding was then reproduced with a failing test before it was fixed.

## Lineage

30 later revisions of the parent's and its parts' binding text, each checked in code or tests against the children dispatched before it. None is unbuilt. What stays open is the run of every scene group on Macs.

## Found and fixed

| What a person could meet | Fix |
|---|---|
| A terminal on another machine ran Enter without the words typed before it, after that machine's service restarted or a write's answer was lost | #1506: input counts as sent only when it leaves; without the machine's word (`rl2.pty-input`) the whole uncertain batch is dropped and said |
| A draft already sent and cleared on another device came back | #1506: a retry keeps the revision it was made against |
| A Send, a first message or an answer went out later than allowed, most of all after sleep | #1506: judged by the clock when the way comes back; no answer waits for a connection |
| An update or handover cut a setup list off in the middle, perhaps between removing a connector and adding it | #1506: the handover waits for the item, and the question says a list is running |
| An automatic handover went ahead on a full disk | #1506: the same check as a requested one |
| "Answered elsewhere" for a permission that was withdrawn | #1506 |
| A terminal's request closed as answered though nobody had answered and it still waited | #1504: late requests reach open watches; a press is judged against what the card showed |
| "Nothing needs you right now" while a machine couldn't know what its terminals ask | #1504: `rl2.terminal-coverage` |
| "A newer MAWS is needed" after an update that had worked | #1504: `rl2.live-offers` |
| Attention from a machine silent until the next reconnection after very many tabs | #1504: attention, summaries and status keep a place |
| An old choice of model shown for an idle terminal session | #1504 |
| "Nothing of yours runs there now" though another Mac's terminal did | #1504: says only what is known here |
| "Not delivered" for a message sminos still delivers | [doperpowers #1117](https://github.com/SSFSKIM/doperpowers/pull/1117), not released |

Left, with its reason in the tech-debt tracker: a crash at one moment of a save, followed within five seconds by another program's edit that is a beginning of the saved text.

## Walked and found sound

Removal, re-adding and replacement of machines and devices; grants that change under a prepared or running act; the hub with older clients; what is kept after sign-out or loss of access; wakes, the 24-hour queue, cancellation against dispatch, uploads; Stop bound to its turn; the setup change's swap and repair.

Not covered by reading: sleep of a real Mac, a real deployed hub, old session mods as they activate.
