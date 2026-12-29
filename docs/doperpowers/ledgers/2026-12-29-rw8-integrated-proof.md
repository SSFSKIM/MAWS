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
| A session opened just as the other Mac's MAWS restarted, or its link was lost, named no folder and no branch until it was opened anew | The window asked for them once; a Mac that just started refuses until it can tell whose its sessions are, and nothing asked again | #1368 |
| The Files of a session said "B is not reachable" for good, though B was back a moment later | The same refusal. #1368 was the third reader to learn to ask again, and every new one would have had to. Now the machine that just started holds a read or a subscription until it can tell, up to 5 s | #1370 |
| What was typed right after Send was lost, a Korean syllable too | The box took no key until the message was taken. It now empties at the press and takes them at once | #1366 |
| Send showed nothing for up to 0.28 s | RW6 waits for the machine's word before it changes anything. The words are now muted in the frame of the press | #1355 |
| (no one: a test) `e2e:remote-latency-check` was red on master since RW5 | It listened for something that no longer happens | #1349 |

## Before and after

Milliseconds from the action to what the person waits for, median / 95th percentile. *Before* is `0b381a4de6`, the build RW3 measured; *after* is `b4d852d42c`, master with RW4 to RW7. Both ran in turns on the same Mac in the same hour. 40 attempts a cell on the direct route in two runs, 20 on the relay in one; for a cold open, 20 of the terminal's and 40 of the app's over the relay. At 20 attempts the 95th percentile is the second worst.

| Journey | What is timed | Terminal, direct | Terminal, relay | App, direct | App, relay |
|---|---|---|---|---|---|
| Open cold, long | newest text and controls | 299 / 491 → 485 / 913 † | 338 / 439 → 735 / 1,470 † | 1,313 / 1,753 → 278 / 388 | 1,482 / 1,784 → 328 / 577 |
| Switch back | readable | 50 / 131 → 60 / 114 | 59 / 92 → 68 / 134 | 48 / 98 → 40 / 123 | 51 / 71 → 68 / 117 |
| | current | 118 / 229 → 128 / 186 | 146 / 183 → 195 / 252 | 256 / 502 → 98 / 210 | 344 / 560 → 140 / 213 |
| Send | first sign | 104 / 138 → 121 / 172 | 103 / 124 → 131 / 188 | 15 / 26 → 127 / 242 | 15 / 22 → 178 / 277 |
| | the machine has it | 73 / 116 → 92 / 143 | 74 / 103 → 102 / 136 | 77 / 104 → 89 / 135 | 102 / 141 → 108 / 156 |
| Stop | first sign | 91 / 225 → 17 / 28 | 98 / 194 → 16 / 25 | 111 / 192 → 15 / 39 | 146 / 220 → 18 / 33 |
| | the turn is over | 91 / 225 → 116 / 184 | 98 / 194 → 120 / 212 | 111 / 192 → 121 / 192 | 146 / 220 → 154 / 214 |
| Short drop | current and controllable | 1,342 / 1,652 → 321 / 474 † | 1,367 / 1,742 → 375 / 575 † | 1,316 / 1,784 → 404 / 540 | 1,433 / 1,866 → 535 / 770 |

**† Read in coarse steps.** The test waited for a terminal's text, and for its controls, with Playwright's own waits. Those look after 20, 50, 100 and 100 ms and from then on only every half second (or every second), so a time over about 0.3 s could be read up to half a second late. That was found at the end, between the two real Macs. It holds for before and after alike, and for the terminal openings in the next table and in the targets below. The figures are left as they were read. Sums of single openings can't be corrected afterwards, and no gain is claimed from the finer waits the test has now. An app session's text was always looked for in every frame.

**No attempt failed in what it did.** In the first run the *measuring* of a terminal's cold open failed in 8 of 20 attempts on both builds: the sidebar's hover card covered the row the observer looked for. That was mended and the cell measured again, so its first figures are left out. A second relay run was planned and not made.

**With the slow opening mended** (before, master, mended; first openings of a terminal session whose text deflates as real text does):

| Median / worst, 12 a cell † | Before | Master `97541d4d2c` | With #1357 |
|---|---|---|---|
| Direct | 267 / 370 | 380 / 594 | 276 / 422 |
| Relay | 284 / 340 | 427 / 1,054 | 432 / 548 |
| KB received | 548 | 565 | 136 |

On the direct route it is as fast as before again. Over the relay the slow openings are halved, but the median gained nothing and was 150 ms behind.

So the relay was measured again, with a record of every window the pacing sent ([run 52450214901](https://github.com/SSFSKIM/MAWS/actions/runs/52450214901)): 300 / 393 before (12 openings), 337 / 508 on master `a5a12c3899` with #1357 (24). **The gap is about 40 ms, not 150**; the first figure was the spread of 12 openings on one Mac. A build whose window never shrinks when nothing filled it gave 329 / 583, so the pacing isn't what is left. Nothing was changed: the median is inside a round trip and 300 ms, which is what was asked for.

**With the first sign of a Send mended** (#1355), on master `97541d4d2c`, 12 a cell, median / worst: 12 / 20 and 12 / 23 for a terminal session (direct, relay), 13 / 20 and 11 / 20 for an app session.

## Against the owner's targets

| Target (95th percentile) | Result |
|---|---|
| A warm session readable in 100 ms | Missed by 14 to 34 ms in all four cells (114 to 134). Before this work: 71 to 131. So this work didn't make the first text faster; the median is 40 to 68. On a calmer Mac it was met; see "Why two targets are missed" |
| An uncached session's newest text and controls in a round trip + 300 ms (about 355) | The terminal's figures are read in coarse steps (†), and its test session was never made ready ahead as a person's is; see "Between two real Macs". App: missed by about 35 ms direct (388) and 220 ms over the relay (577), with medians inside it (278, 328). Terminal: missed by about 560 and 1,115 ms before #1357. With it, the worst of 12 is over by 70 ms direct; over the relay the median is 337 and the second worst of 24 is 490, over by 135 |
| An unopened session's request seen in a round trip + 250 ms (about 305) | Met in the journey: 268 ms. One sight of it in a play, not a percentile |
| After a wake, who needs you within 2 s of the link's return | Met in the journey for a lost link: 899 ms. A Mac's real sleep wasn't tried here |
| First sign of Send and Stop in 100 ms | Stop: met (25 to 39). Send: missed by 72 to 177 ms as RW4 to RW7 left it, met since #1355 (worst 23) |
| The machine's receipt in a round trip + 100 ms (about 155) | Met but for two cells, missed by 1 ms (Send, app, relay) and 8 ms (Stop, app, relay) |
| Current and controllable 1 s after a short drop | Met in all four (474 to 770) |
| Typing, editing, previews under a transfer | Not measured here. RW7 measured its own part |
| Ten times less avoidable delay on the slow paths | Not reached. Short drop: 3 to 4 times. An app session's cold open: 4.5 times |

## Between two real Macs

On 30 December 2026 the same journeys were played between the owner's two Macs: the app and a test hub on the mini, the sessions' host on the MacBook at its ordinary load (3 to 8), both on the home Wi-Fi. Commit `2c40c30d52`. **Each was played once,** since the run ended before its second round. So these are single sights, not percentiles, and nothing here says how often.

**All twenty did what was asked.** Nothing was lost, doubled or done to the wrong session. The round trip was 8 to 19 ms, with single ones of 34, 86 and 92.

The test says a time up to 200 ms after the frame that shows it. A miss by less than that isn't shown to be the app's.

| Milliseconds | Target | Terminal, direct | Terminal, relay | App, direct | App, relay | |
|---|---|---|---|---|---|---|
| Open cold, long | round trip + 300, about 310 | 465 † | 924 † | 316 | 336 | App: met or within a few ms. Terminal: played again below |
| Switch back, readable | 100 | 147 | 110 | 103 | 70 | Within the test's own lag |
| Switch back, a new line in it | none was set | 217 | 180 | 273 | 473 | Holds the test's own request to the MacBook for that line; played again below |
| Send, first sign | 100 | 196 | 82 | 189 | 122 | Within the test's own lag |
| Send, the machine's receipt | round trip + 100 | 230 | 121 | 223 | 153 | Within it; the other Mac itself took 1 to 8 |
| Stop, first sign | 100 | 89 | 84 | 82 | 89 | Met |
| Stop, the machine's receipt | round trip + 100 | 145 | 170 | 150 | 206 | Within it |
| Short drop, current and controllable | 1,000 | 270 | 386 | 258 | 491 | Met |

### The two slow sights, played again

The terminal session's opening over the relay (924 ms) and the app session's return (current after 473) were each one sight, and that run kept nothing between the MacBook's answer and the end. So both were played again between the same two Macs, four times on each route, with every moment on the way written down: 16 of 16 right, commit `783aedc1cb` (this report's harness with a trace that never lands). *Drawn* is the frame that shows it, which is what a person waits for. *The test's done* is what all figures above were read by.

| Milliseconds from the press | Direct | Relay |
|---|---|---|
| Terminal's first long opening, drawn | 404, 498, 501, 505 | 403, 427, 477, 830 |
| The test's done | 490, 916, 942, 955 | 900, 916, 924, 933 |
| A new line in an open app session, drawn, from the request for it | 61, 96, 105, 106 | 75, 90, 130, 185 |

**The 924 was mostly the test's own.** It looked for the text only every half second by then, so anything drawn between about 0.4 and 0.9 s was read as 0.9. The relay is no slower than the direct route. The test looks in every frame now; on a hosted Mac its *done* came 140 and 200 ms after the drawing, instead of up to 480. The earlier figures carry that lateness on both sides of every comparison, so the change is no gain in the app.

**The return isn't slow either.** Its text was drawn 56 to 84 ms after the press. *Current* is something else: only then does the test ask the MacBook for a small turn and wait for its new line. That is the time in the last row, with the request, the stand-in's turn, the way and the drawing in it.

**Where an opening's 400 to 500 ms went**, the same on both routes:

| Part | ms |
|---|---|
| From the press to the MacBook | 36 to 78, twice 135 and 174 |
| **sminos builds the session's first state** | **247 to 308** |
| Packing it (524 KB of conversation become 29) | 10 to 13, once 28 |
| The way: the Wi-Fi | 17 to 101, once 320 |
| Unpacking and handing it to the window | 7 to 12 |
| Drawing | 45 to 63 |

The 830 was the Wi-Fi: all four pieces had left the MacBook by 444 ms and came between 543 and 760, with round trips of 95 ms in the middle at that moment. Our own pacing held back the last 5 KB of two of the eight openings, which cost about 6 and 17 ms.

**A person's opening doesn't pay for the largest part.** To show a long session, sminos reads its whole transcript once and indexes each row, here 18.7 MB and 32,768 rows. It does that ahead for every live session of an open project, within a few seconds of first seeing it, and keeps it in memory and on disk. The test writes such a session and opens it seconds later, before that is done. Shown three ways:

- sminos's own bench on this MacBook at low priority, a still session of the same length: opened after 1.5 s it takes 1.4 s, after 8 s it takes 0.01.
- On a hosted Mac, every other opening ten seconds later ([run 52599037370](https://github.com/SSFSKIM/MAWS/actions/runs/52599037370)): sminos's part 0.10 to 0.23 s with the index ready (four), 0.40 to 1.16 without (three). An eighth attempt never started, since its direct connection didn't come up on a Mac at load 17.
- On this MacBook in daily use, 474 openings in sminos's log: 460 found the index ready, 6 loaded it from disk, 7 started from nothing, none of those longer than 1,126 rows.

**Against the target** (round trip + 300 ms, about 315): missed by 90 to 190 ms as measured, but for the 830. With the index ready, some 230 ms fall away and the same openings would take about 165 to 275, inside it. That last step is a calculation, not a measured opening between the two Macs.

**Typing in a remote terminal wasn't timed.** The terminal opened on the MacBook and showed its prompt; the test's own look at it there never found it. RW7 measured typing on one Mac.

## Why two targets are missed

Looked at on master `d355abd646`, with a record of each frame and a processor profile of each attempt ([run 52492952768](https://github.com/SSFSKIM/MAWS/actions/runs/52492952768), [run 52499355515](https://github.com/SSFSKIM/MAWS/actions/runs/52499355515)). Nothing was changed.

**Returning to a session.** All of it is the window's own drawing; nothing is asked of the other Mac first. A slow return does the same work as a usual one, only slower (69 against 48 ms under the profile), and no function stands out. The slow ones came in one round, a hosted Mac's first minutes: 126 ms at the 95th percentile there, 67 to 72 in the four other rounds, on either route. Over both runs it was 113 (72 returns) and 72 (48). So this is the shared hosted Mac and not something to mend; the two-Mac check says how it is on a real one.

**An app session's first opening over the relay.** Median 334 and 281 ms, 95th percentile 478 and 554. Two parts of about the same size:

- *Until this Mac has the text:* about 180 ms, of which 60 to 75 are the other Mac's reading and one round trip is 55. In the slow ones the other Mac took 145 to 190.
- *Drawing it:* about 140 ms of the window's own work, first the pane, then the conversation in a second pass. In the slowest this takes two to three times as long, again spread over everything.

Here too, two machines share one processor of three cores. A mend would be to draw pane and conversation in one pass when the text is already there, which could save perhaps 30 to 60 ms of each opening. It changes how a pane is put together, so it is work of its own and not a small mend.

## The journey

One play is about 40 steps: start the app, open, read back, send, Stop, answer, lose the link at each side of B's acceptance, leave and return during a 16 MB transfer, a request from a session nobody opened that a second device answers, B's MAWS restarted, the app killed, a message left waiting over a restart, eighteen other sessions opened and the first returned to, and the app started with B away. App and terminal sessions both. It counts what became of each act in B's history, and records what the window showed, frame by frame.

Played on master with the mends above, each setting on its own hosted Mac:

| Setting | Whole play | What was not right |
|---|---|---|
| Direct | [52446195389](https://github.com/SSFSKIM/MAWS/actions/runs/52446195389), [52454110692](https://github.com/SSFSKIM/MAWS/actions/runs/52454110692) | A session opened as B's MAWS restarted got no branch back: mended in #1368, and right with it over both routes ([52474401331](https://github.com/SSFSKIM/MAWS/actions/runs/52474401331)). The first play also had three faults of the journey's own, mended |
| Relay | [52449296934](https://github.com/SSFSKIM/MAWS/actions/runs/52449296934) | One fault of the journey's own, mended; the step is right since ([52452188913](https://github.com/SSFSKIM/MAWS/actions/runs/52452188913)) |
| A slow link: 100 ms added each way, 10 Mbit/s | [52452177943](https://github.com/SSFSKIM/MAWS/actions/runs/52452177943) | Nothing |
| Three busy programs beside it | [52470781795](https://github.com/SSFSKIM/MAWS/actions/runs/52470781795) | Nothing |
| The other Mac on the build before RW4 | [52449296934](https://github.com/SSFSKIM/MAWS/actions/runs/52449296934) | The branch of a terminal session after that machine's MAWS restarts ("Left as it is") |

In every play each message was once in B's conversation, each Stop reached B's engine once, each answer was taken once, and nothing that waited went without being asked where a turn had come between.

How to play it: `test/support/rw/README.md`, "RW8's journey". **No part of it is a gate.** It takes about 20 minutes on a Mac, both machines share that Mac, and every fault it found now has a small test beside the code that had it.

### What the person saw on the way

From the plays on the direct route and over the relay. The window is read once a frame.

- **Opening for the first time.** An app session's text came 0.7 s after the click, a terminal's after 0.35 to 0.5 s; on the slowest Mac met, 2.6 s for the app session. Until then the pane says "Opening on B…" or "Reading the conversation"; no wait was without words.
- **Going through eighteen other sessions**, each showed its text after 90 to 260 ms. Back in the first: 40 to 70 ms.
- **Send** empties the box in the frame of the press, and what is typed next stays.
- **The link is lost.** "Catching up with B…" stands about a second after the cut, then "Reconnecting to B…". The text stays. The line comes in above the text; a person at the end stays at the end, one reading further up stays at their row.
- **Leaving and returning during a 16 MB transfer:** text after 55 to 150 ms (up to 0.5 s on the slowest Mac), at the place that was left.
- **A request from a session nobody opened** was in A's list after 0.12 to 0.26 s. When the second device had answered, it left that list 0.4 to 2.1 s after the click on that device, whose own page is part of that time. The session was never opened here, and the machine that never answered stayed named beside "nothing needs you".
- **The app started again with B away:** the kept copy was there about 1.8 s after the start. After B's return its own text took over in 0.5 s and nothing moved.
- **After a restart of the app** a pane can be empty for 0.3 to 0.6 s with no words. That is the app's own start.
- **The window stood still** for more than 100 ms mainly as it drew a long conversation for the first time (up to 0.6 s on these Macs) and as the app started.

### What could not be checked

- **A Mac's real sleep.** A cut link stands in for it.
- **A real input method.** The composition is played by the browser's own input events.
- **The internet, and two Macs that don't share one processor.** That is the two-Mac check.
- **A Stop pressed right after Send in a terminal session.** Its button offers no Stop before the turn runs, so there is no such moment.
- **Typing and previews while a transfer runs**, beyond what RW7 measured.

## The tests on master

The groups that RW4 to RW7 touch were run on master as merged, on hosted Macs. All are green.

| Groups | Run |
|---|---|
| `static`, `unit`, `e2e:remote`, `c7`, `supervisor-daemon`, `transcript`, `machines`, `render-host`, `artifacts`, `side`, on master `60d0e58d98` with this branch's test files | [52452680822](https://github.com/SSFSKIM/MAWS/actions/runs/52452680822) |
| `e2e:composer` | [52450203536](https://github.com/SSFSKIM/MAWS/actions/runs/52450203536) |
| `e2e:lane-a` | [52427528155](https://github.com/SSFSKIM/MAWS/actions/runs/52427528155) |
| Earlier, on master before the mends above: `unit:darwin`, `probes`, `packaged`, `desk-web`, `fleet-web`, `sheet-page`, `cross-build`, `remote-latency-check`, `daemon-unit`, `terminal`, `to-human`, `code`, `scm`, `browser-comment`, `ssh-add`, `voice` | green |

**Not run:** `discover`, `connectors-oauth` and `default` as groups, since they need the mini. The specs of `default` passed on their own.

## Left as it is

- **One unbroken paragraph of more than 20 KB, still being written, keeps the window busy**, since it is read anew at each piece. Under load it kept everything else waiting for a minute. Only the stand-in wrote that way; ordinary paragraphs at the same pace stay at 60 frames a second under the same load ([run 52465645471](https://github.com/SSFSKIM/MAWS/actions/runs/52465645471)).
- **An older MAWS on the other Mac.** After it restarts, the branch and files of an open terminal session there don't come back until this app is restarted. The mend is in the newer MAWS on that Mac (#1351), so an update ends it. A copy isn't kept for such a machine either, by design (RW5); its terminal tab then says "Reading the conversation" beside "B doesn't answer".
- **A connection that found the relay first stays there** though the direct route works (14 of 80 after a short drop). It was made so, and those attempts met the target too.
- **After a kill, the place it brings a person back to can be up to a minute old**, since the copy is written once a minute.
- **The other machine takes a message 15 to 20 ms later than before.** It first writes down that it has it, which is what makes a lost answer safe.
