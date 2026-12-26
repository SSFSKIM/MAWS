# The reconnect: report

Delivery 1 of [One remote runtime](2026-12-24-rw4-remote-runtime-design.md), built on `rw4-reconnect`.

## What changed for a person

- After a 2 s drop, an open session on another machine can be used again about 0.3–0.5 s after the route returns. It was 1.4–1.7 s.
- At launch and after any loss, a direct route or a hub that is broken or hangs no longer holds up the one that works.
- Work under way is not cut because a better route appeared, after a wake either. A quiet terminal does move.

## Acceptance 1: before and after

Hosted Macs, 2026-12-26, one app per cell. The time runs from the route's return to the first frame that shows what was missed, with the message box usable and no word of a lost link. The page, the app and the test read one clock (`Date.now`). The drops of one app were 14 s apart, because the listener gives one handshake back each 12 s. Milliseconds, median / 95th percentile / longest.

| Session, route, how the route failed | Before (`78a29d722b`, 20 each) | After (`e306d1b5ef`, 30 each) |
|---|---|---|
| Terminal session, direct, refuses | 1441 / 1731 / 1814 | 325 / 401 / 447 |
| Terminal session, direct, accepts and drops | 1362 / 1646 / 1843 | 323 / 474 / 475 |
| Terminal session, relay, refuses | 1483 / 1886 / 1908 | 369 / 444 / 499 |
| Terminal session, relay, accepts and drops | 1399 / 1914 / 1952 | 421 / 557 / 558 |
| App session, direct, refuses | 1606 / 2075 / 2184 | 411 / 592 / 928 |
| App session, direct, accepts and drops | 1540 / 1984 / 2009 | 537 / 990 / 1000 |
| App session, relay, refuses | 1692 / 2180 / 2189 | 534 / 728 / 767 |
| App session, relay, accepts and drops | 1653 / 2331 / 2479 | 540 / 930 / 973 |

- Runs: before [51957530401](https://github.com/SSFSKIM/MAWS/actions/runs/51957530401), after [51965755350](https://github.com/SSFSKIM/MAWS/actions/runs/51965755350).
- An earlier run of 160 drops on `6760f29f6e` ([51957489457](https://github.com/SSFSKIM/MAWS/actions/runs/51957489457)) also had every cell's 95th percentile under 1 s. One drop in it took 2024 ms (terminal session, relay, accepts and drops), its link up at 1629 ms. The cause is not known: the runs with the link's log on, 240 drops, did not show it again.
- The link itself is up in 0.2–0.4 s. The rest of an app session's time is its view being read again.
- When the direct route accepts and drops, the relay often wins the race (14 of 30), and the link moves back to direct later.

**Wakes** were already raced; the bound is 2 s. An hour's sleep was told to the app with both routes dead, and the route came back 0.2–0.8 s later:

| Session, route | Before | After |
|---|---|---|
| Terminal session, direct | 292 / 373 / 405 | 362 / 464 / 469 |
| Terminal session, relay | 328 / 461 / 557 | 374 / 450 / 494 |
| App session, direct | 501 / 651 / 753 | 512 / 724 / 740 |
| App session, relay | 549 / 843 / 910 | 596 / 944 / 982 |

The relay rows are 30 each, from a second pair of runs ([before](https://github.com/SSFSKIM/MAWS/actions/runs/51967779501), [after](https://github.com/SSFSKIM/MAWS/actions/runs/51967772915)). The first pair showed 378 against 681 ms for the app session over the relay. The second shows that it was the hosted Mac: the link came up at 263 ms before and 236 ms after. The direct rows are the first pair's, 20 each, the "after" on `6760f29f6e`.

## The other acceptance items

- **2, no route delays the other; 3, nothing under way is cut; 9, late callbacks:** `src/main/machines/remote/link.test.ts`, "every connection races its routes", "the winner stays", and the older cases on aborted attempts and replaced channels. They run on a fake clock with fake routes. No hosted run holds a file transfer open while the direct route returns.
- **The timer explanation held.** With only the tests committed (`da29527f6e`), the four short drops came back 1000 ms after the route did, and 15 new cases failed while all others passed ([51938042140](https://github.com/SSFSKIM/MAWS/actions/runs/51938042140)).
- **The harness** judges a restore by the channels the link took, not by the dials it made. An app restarted with its route cut has its links' changes recorded from their creation.

Gates on `e306d1b5ef`: static, unit and `e2e:remote`, green ([51960718153](https://github.com/SSFSKIM/MAWS/actions/runs/51960718153)).

## What the spec left open, and what was decided

- **The window of a launch or a loss is the links' own** (`reach.links`). The hub's feed and the project sockets still see only wakes and network changes.
- **The pace.** An attempt nobody answered is made again after 250 ms, jittered by 20 %, and is not counted. One that was answered and refused backs off as before. The serial path behind it tries every second while nobody answers.
- **The attempt limit.** A lane past its six counted attempts goes on every 2 s while the other lane still seeks. Both past it: the serial path at once, as before.
- **The listener's allowance.** With no channel, the direct lane may spend the last handshake, with the older 10 s deadlines, and with none left it waits for the next. A move made by choice always leaves one.
- **What would be lost by a move:** a byte stream, an unanswered call, a copy of an act without its answer or the ledger's word, an act bound to the channel, a request the machine made of this Mac, a page's lease and a pending sign-in. Subscriptions move.
- **A terminal** opens its stream again from its own offset after any loss: the machine's ring holds 512 KiB of what it printed, and input is numbered. So it may move once it has had no bytes either way for 250 ms, its input is taken, its opening's output has come and nothing is held back for want of credit.
- **A forwarded connection never moves,** idle or not: nothing opens it again.
- **A direct channel that is ready** waits at most 2 s for a quiet moment, then is let go and made again later. If the relay is lost meanwhile, it is taken at once.
- **Channels that each end within 10 s** are paced, in the lanes and past them.

## For the second delivery

- `RemoteLink.keepChannel()` is how a consumer says that the channel must stay. Anything new that would lose something by a move must take it, or be a stream, call or act.
- `carriesWork` in `link.ts` is the one place that decides, and `onChannel` tells of every channel taken and lost.
- An app session waits 0.2–0.4 s after its link is up before its view is right. That is now the larger half of its reconnect.
- The consumers' own retry timers are unchanged.

## Left as it is

- A terminal that prints several times a second is never quiet, so it stays on the relay until it pauses. RW7 may drain it instead.
- The 2.0 s drop above.
- `main.log` gets a `[reach] … reachable` line for each retry while a route accepts and drops, about eight a second for at most 10 s (in the tech debt tracker).
