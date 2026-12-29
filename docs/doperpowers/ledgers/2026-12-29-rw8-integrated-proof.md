# RW8, first part: the work played as one

> **Child:** RW8 of [One workstation across machines](../specs/2026-12-20-remote-workstation-design.md). **Setting:** hosted Macs, each playing both machines over a shaped link: 40 ms added, a round trip of 52 ms direct and 55 ms relayed. The check between two real Macs is [its own page](../specs/2026-12-29-rw8-two-macs-proposal.md).

RW4 to RW7 were each proved alone. Here they are played together, as a person would use them, with faults at chosen points. The findings are what this was for.

## Answer

1. **Nothing a person sent was lost, doubled or done to the wrong thing.** Every message, Stop and answer was counted in the other machine's own history, after cut links, restarts of either side and a killed app.
2. **Two of the three long waits are much shorter.** Coming back after a short drop takes about a third of the time, and a long app session opens in less than a quarter.
3. **The third got longer, and is mended here.** RW7's pacing made a long terminal session open about twice as slowly. No test had looked at both pieces of work at once.
4. **The faults were in the seams** between the pieces. Those found are below, with where each was mended.

## What was found and mended

| What a person met | Cause | Mended in |
|---|---|---|
| A long terminal session on another machine opened about twice as slowly as before RW7 | Its first state, 560 KB, went as it was, and RW7 paces what is large in several windows. It now goes deflated | #1357 |
| Stop pressed right after Send stopped nothing: "no turn had started" while the turn went on to run | The button reads Stop a moment before the turn opens, and the Stop named no turn. It now names the message, and stops the turn that message opens | #1361 |
| After the other Mac's MAWS restarted, an open app session there stayed at "Catching up with B…" until this app was restarted | Two waits shared one timer (RW4), and a machine that just started answered "not yours to see" where it meant "not yet" | #1351 |
| "Nothing needs you right now." while a machine hadn't said anything | Silence was drawn as an all-clear. The Attention view now names who hasn't reported | #1350 |
| A message left waiting for an away Mac went by itself after a restart of this app, with nothing on screen to say so or stop it | Its line was drawn only above a composer, and there was none | #1352 |
| What was typed right after Send was lost, a Korean syllable too | The box took no key until the message was taken. It now empties at the press and takes them at once | #1366 |
| Send showed nothing for up to 0.28 s | RW6 waits for the machine's word before it changes anything. The words are now muted in the frame of the press | #1355 |
| (no one: a test) `e2e:remote-latency-check` was red on master since RW5 | It listened for something that no longer happens | #1349 |

## Before and after

Milliseconds from the action to what the person waits for, median / 95th percentile. *Before* is `0b381a4de6`, the build RW3 measured; *after* is `b4d852d42c`, master with RW4 to RW7. Both ran in turns on the same Mac in the same hour. 40 attempts a cell on the direct route in two runs, 20 on the relay in one; for a cold open, 20 of the terminal's and 40 of the app's over the relay. At 20 attempts the 95th percentile is the second worst.

| Journey | What is timed | Terminal, direct | Terminal, relay | App, direct | App, relay |
|---|---|---|---|---|---|
| Open cold, long | newest text and controls | 299 / 491 → 485 / 913 | 338 / 439 → 735 / 1,470 | 1,313 / 1,753 → 278 / 388 | 1,482 / 1,784 → 328 / 577 |
| Switch back | readable | 50 / 131 → 60 / 114 | 59 / 92 → 68 / 134 | 48 / 98 → 40 / 123 | 51 / 71 → 68 / 117 |
| | current | 118 / 229 → 128 / 186 | 146 / 183 → 195 / 252 | 256 / 502 → 98 / 210 | 344 / 560 → 140 / 213 |
| Send | first sign | 104 / 138 → 121 / 172 | 103 / 124 → 131 / 188 | 15 / 26 → 127 / 242 | 15 / 22 → 178 / 277 |
| | the machine has it | 73 / 116 → 92 / 143 | 74 / 103 → 102 / 136 | 77 / 104 → 89 / 135 | 102 / 141 → 108 / 156 |
| Stop | first sign | 91 / 225 → 17 / 28 | 98 / 194 → 16 / 25 | 111 / 192 → 15 / 39 | 146 / 220 → 18 / 33 |
| | the turn is over | 91 / 225 → 116 / 184 | 98 / 194 → 120 / 212 | 111 / 192 → 121 / 192 | 146 / 220 → 154 / 214 |
| Short drop | current and controllable | 1,342 / 1,652 → 321 / 474 | 1,367 / 1,742 → 375 / 575 | 1,316 / 1,784 → 404 / 540 | 1,433 / 1,866 → 535 / 770 |

**No attempt failed in what it did.** In the first run the *measuring* of a terminal's cold open failed in 8 of 20 attempts on both builds: the sidebar's hover card covered the row the observer looked for. That was mended and the cell measured again, so its first figures are left out. A second relay run was planned and not made.

**With the slow opening mended** (before, master, mended; first openings of a terminal session whose text deflates as real text does):

| Median / worst, 12 a cell | Before | Master `97541d4d2c` | With #1357 |
|---|---|---|---|
| Direct | 267 / 370 | 380 / 594 | 276 / 422 |
| Relay | 284 / 340 | 427 / 1,054 | 432 / 548 |
| KB received | 548 | 565 | 136 |

On the direct route it is as fast as before again. Over the relay the slow openings are halved, but the median gained nothing and is still about 150 ms behind. @PACER@

**With the first sign of a Send mended** (#1355), on master `97541d4d2c`, 12 a cell, median / worst: 12 / 20 and 12 / 23 for a terminal session (direct, relay), 13 / 20 and 11 / 20 for an app session.

## Against the owner's targets

| Target (95th percentile) | Result |
|---|---|
| A warm session readable in 100 ms | Missed by 14 to 34 ms in all four cells (114 to 134). Before this work: 71 to 131. So this work didn't make the first text faster; the median is 40 to 68, and what makes the slow ones slow wasn't looked into |
| An uncached session's newest text and controls in a round trip + 300 ms (about 355) | App: missed by about 35 ms direct (388) and 220 ms over the relay (577), with medians inside it (278, 328). Terminal: missed by about 560 and 1,115 ms before #1357. With it, the worst of 12 is over by 70 ms direct and by 190 ms over the relay |
| An unopened session's request seen in a round trip + 250 ms (about 305) | Met in the journey: 268 ms. One sight of it in a play, not a percentile |
| After a wake, who needs you within 2 s of the link's return | Met in the journey for a lost link: 899 ms. A Mac's real sleep wasn't tried here |
| First sign of Send and Stop in 100 ms | Stop: met (25 to 39). Send: missed by 72 to 177 ms as RW4 to RW7 left it, met since #1355 (worst 23) |
| The machine's receipt in a round trip + 100 ms (about 155) | Met but for two cells, missed by 1 ms (Send, app, relay) and 8 ms (Stop, app, relay) |
| Current and controllable 1 s after a short drop | Met in all four (474 to 770) |
| Typing, editing, previews under a transfer | Not measured here. RW7 measured its own part |
| Ten times less avoidable delay on the slow paths | Not reached. Short drop: 3 to 4 times. An app session's cold open: 4.5 times |

## The journey

One play is about 40 steps: start the app, open, read back, send, Stop, answer, lose the link at each side of B's acceptance, leave and return during a 16 MB transfer, a request from a session nobody opened that a second device answers, B's MAWS restarted, the app killed, a message left waiting over a restart, eighteen other sessions opened and the first returned to, and the app started with B away. App and terminal sessions both. It counts what became of each act in B's history, and records what the window showed, frame by frame.

@PLAYS@

How to play it: `test/support/rw/README.md`, "RW8's journey". **No part of it is a gate.** It takes about 20 minutes on a Mac, both machines share that Mac, and every fault it found now has a small test beside the code that had it.

### What the person saw on the way

@SAW@

### What could not be checked

@UNCHECKED@

## The tests on master

@GROUPS@

## Left as it is

@LEFT@
