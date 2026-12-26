# RW4 study: where a remote open spends its time

> **Child:** RW4 of [One workstation across machines](../specs/2026-12-20-remote-workstation-design.md). **Date:** 2026-12-24. **Status:** findings and candidate designs; the design waits for RW3's baseline. None of these figures is a baseline result.

## Answer

Waits and bytes on the host's side of an open cost more than the network does.

1. **An app session is answered only after its transcript is read.** The rows of a live session are in the engine host's memory, but `session.events` held them for up to 2 s to learn where the older messages begin. On a hosted Mac this was about 900 ms of a 1,350–1,460 ms open. Fixed on branch `rw4-first-page`: the open takes 640–720 ms.
2. **An app session's open carries its whole launch.** The answer grows with the work done since the process started, about 157 KB per 300-delta turn in the bench. In this Mac's own log, launch reads had a median of 292 KB; the largest were 4.2 MB and 6.3 MB, and the 6.3 MB one took 5.7 s.
3. **An open sends that launch three times.** The transcript and the agents panel's task graph (`src/renderer/src/tools/agents/store.ts`) each ask for all of it, and the live subscription replays it from its first event (`from: 'start'`, `src/endpoint/plane-b.ts`), which the transcript then drops as duplicates. The first two were seen in the bench; the third is read from the code, not measured.
4. **The relay is slow with bulk, not with a small open.** At equal history (1.57 MB, asked twice) the open's median is about 1.2 s direct and 2.9 s relayed. Where the answer is small (`cold-long`, 31 KB) the two routes are within about 120 ms.
5. **A terminal session's open is already one exchange.** Its host index is warm in real use, so what is left is the round trip, the 512 KB window and drawing.

## The earlier relay hint was partly an artefact

`e2e:remote-latency` opens the same session first over the direct route, then over the relay, after the direct case has added turns to it. So its relay open reads about five times the history. The figures "relay 4–7× a local open" compared different amounts of work. `CARRIERS` in `test/support/remote-latency.ts` fixes that order; the group's `open to first row` must not be read across routes until each case opens the same history.

## Evidence

### Stages of a cold open

RW harness `cold-long` (32,768 records), +40 ms round trip, five attempts per cell on a hosted Mac, medians in ms from the press ([before](https://github.com/SSFSKIM/MAWS/actions/runs/51502868386), [after](https://github.com/SSFSKIM/MAWS/actions/runs/51517135241); the stage stamps are on throwaway branches).

| App session | direct, before | direct, after | relay, before | relay, after |
|---|---|---|---|---|
| History asked by the app | 125 | 148 | 153 | 144 |
| History answered | 1,223 | 502 | 1,310 | 607 |
| App events answered | 1,319 | 288 | 1,437 | 372 |
| First frame with the latest row | **1,349** | **639** | **1,463** | **721** |
| The harness's `cold` mark | 1,510 | 885 | 1,604 | 1,016 |

The second row's saving is the transcript wait. App events were asked after the history, a second round trip; they now go beside it.

| Terminal session | direct | relay |
|---|---|---|
| Subscription sent | 33 | 27 |
| Subscription accepted | 87 | 109 |
| First of three snapshot pages (508 KB) | 553 | 604 |
| Last page | 582 | 629 |
| First frame with the latest row | **700** | **703** |
| The harness's `cold` mark | 974 | 997 |

The 450–500 ms before the first page is the host parsing a transcript it has never seen. That is the fixture's case. In the sminos logs of this Mac and the mini, 559 of 591 opens found the index warm, with medians of 20 and 30 ms and a 90th percentile of 80 and 60 ms.

### Harness overhead

The `cold` mark follows several Playwright checks, so it lands 140–300 ms after the row is on screen. It cancels in a before/after comparison. It does not cancel against "one round trip + 300 ms". RW3's report should state it, and a check against the absolute target needs the in-page frame time.

### Bulk by route

[Equal history, eight alternating opens per route](https://github.com/SSFSKIM/MAWS/actions/runs/51518167388), ten turns, 1,573,810 bytes per read, two reads per open. Open to first row: direct 721–2,114 ms, relay 2,085–3,482 ms. The hub here is a loopback worker, not Cloudflare, so the size of the relay's penalty in the field is unknown.

### Real use

From the timing lines in this Mac's `main.log`, 2026-11 to 2026-12: 15 launch reads, median 410 ms, slowest 5.7 s. It is a small sample from one person's use.

The host's own log covers the same reads for local opens. Of these, 190 rebuilt a launch from its journal's first row, because memory no longer held all of it: median 0.8 s, 90th percentile 2.0 s, slowest 10.8 s (2026-11-12 to 2026-12-23). A bounded open helps local sessions as well.

### What a launch is made of

The 20 journals on this Mac, normalised by the engine host's own code (sizes and counts only). Four launches are 13, 30, 34 and 48 MB.

| Kind | Share of bytes | Needed in a first view |
|---|---|---|
| `tool.result` | 47% | the newest ones; one launch holds 46 MB of them, single results reach 1.3 MB |
| `plugin.ask` | 29% | no: a request to the window, dead after 5 s. A plugin reads the prompt every 30 s, so an idle launch gathers tens of thousands |
| `assistant.block.delta` | 13% | only of a block still streaming; the finished block repeats the text |
| `assistant.block.complete` | 5% | the newest ones |
| everything else | 6% | the newest ones |

One turn can be 45 MB, so a window cannot be cut at turn boundaries alone.

### A window can start mid-launch

The transcript's own reducer was given the last 128 KB of a launch, plus the original events that were still open before the cut (the turn and its prompt, calls without a result, running tasks, unanswered requests, plugin status lines), and compared with the same reducer given the whole launch. 12 points in each launch, 88 of them cut.

- The running turn and the set of waiting requests were right at all 88.
- The events carried from before the cut were 3 in the median and 10 at most; 1.4 KB in the median, 113 KB at most (one large call), beside the session's own start event.
- 581 of the 661 rows both drew were identical. The first row after the cut can be half a group of calls (4 differed).
- Most of the rest is one thing: a turn's summary line counts only the calls the window holds. It must not be shown as the turn's total. Two rows of running subagents read "started" where the whole launch read "working", because their progress came before the cut. With each running task's latest progress carried too, no subagent status differed in the one launch that has subagents (12 points; 4 events carried in the median, 14 at most).
- Dropping a finished block's deltas moved its row's time, until its first delta was kept.

This is a sample, not a rule for what to carry. The later review of the draft named cases these points did not hold, the clearest being an interrupted turn whose end arrives after the next turn started. The draft no longer relies on carried events for what is current.

### Cut by weight

2026-12-26, the same journals, sizes and counts only. Instead of a window, every event is kept, and before the newest 128 KB each string is cut to 256 characters. Plugin requests are left out, and so are a finished block's pieces after its first.

**Size.** The launches over 0.25 MB:

| Launch | Events, plugin requests among them | Events kept | Light form | Compressed |
|---|---|---|---|---|
| 47.8 MB | 4,473 (1,320) | 1,334 | 896 KB | 149 KB |
| 33.5 MB | 67,789 (49,310) | 1,655 | 991 KB | 161 KB |
| 13.0 MB | 40,563 (40,028) | 186 | 122 KB | 24 KB |
| 1.7 MB | 450 (64) | 279 | 263 KB | 41 KB |
| seven of 0.3–1.0 MB | 199–879 | 73–302 | 62–170 KB | 15–30 KB |

These also keep only the latest of each fact that is replaced whole, such as the session's command list.

**What the app's own reader makes of it,** against the whole launch, at 12 points in each launch, 76 of them past 128 KB:

- Turn order, every turn's state, the running turn and the waiting requests: the same at all 76.
- The agents panel's tasks: the same at all 206 points, with no field different.
- Rows that lie wholly in the newest part: 421 of 434 the same. The other 13 are mostly calls that began just before the cut, which is why a call and its result are cut together.
- Older rows differ in their text, and in what is worked out from it: lines added, a call's outcome, how calls are grouped (at 17 of the 76 points), a turn's file counts. So none is drawn as complete before its content is there. Two turns' closing times differed too, not explained yet.

The journals hold few questions, rewinds and interrupted turns, so generated launches have to cover those.

## Connecting

What RW4's own clauses find in the code today. The launch order, the discarded pause, the record's retry and the history wait were checked line by line; the rest is one read-only pass. Only the discarded pause was reproduced; the rest was not run.

| Clause | Today |
|---|---|
| One connection per machine | Holds. No view dials for itself. Each consumer has its own retry timer, up to 30 s, and the link coming up does not reset it. |
| Route choice on wake | Holds: cached addresses and the relay race, with 2 s limits. |
| Route choice at launch, and after a loss that is not a wake | Serial (`connect`, `src/main/machines/remote/link.ts`): the hub's address record (up to 2 s, even with a valid cached one), the direct dial (up to 1 s), the direct handshake (up to 10 s for each reply), and only then the relay. An unreachable direct route costs up to 3 s; one that opens and stalls costs 10 s or more. |
| Old packets and callbacks | Hold: only a probe's own echo settles it, and a replaced channel's messages are dropped. |
| Replacement | Session streams resume from their cursors. A relay-to-direct switch closes the old channel at once, so file and terminal byte streams end. |
| Failure words | "Offline" covers a sleeping host, a stalled route, refused hub credentials, an incompatible version and a device revoked while away. |
| A hanging host | Does not hold up another, by reading. No test with two hosts was found. |
| Whether a view is current | No one place says it. When the host ends a terminal session's subscription while the link is up, main says `paused` and the page drops it for the main transcript (`src/renderer/src/lane-a/watches.ts`), so the tab looks live while main retries, up to 30 s apart. Reproduced in a test over a scripted link; fixed by #1263. |
| Bulk against urgent traffic | Streams share a window in turns. Call results, such as history pages of up to 4 MB, and uploads do not. RW7 owns this. |

Also: a visible session's history waits until every app session open on that machine has answered, or 2 s.

**Real use.** In this Mac's log, a reconnect with no failed attempt took 1.1 s direct (27) and 1.7 s relayed (14) in the median. 88 of 143 reconnects followed a channel that stopped answering, with medians of 25 s direct and 17 s relayed. The log cannot tell a sleeping host from slow software, so that is a lead and not a finding.

## Candidate designs for the spec

The draft of candidates 1–3 is [the current view of an app session](../specs/2026-12-24-rw5-current-view-design.md). The connection half is [one remote runtime](../specs/2026-12-24-rw4-remote-runtime-design.md).

In the order the evidence supports:

1. **A bounded newest window for a live session.** The first answer carries the latest rows within a byte budget (128–256 KB to start), the state needed to draw them, and a cursor for what is before. Older rows page on demand, from the ring or journal first and then the transcript. This caps the open whatever the launch's length, removes most of the relay's bulk cost, and helps local opens too. The hard part is that a reducer started mid-launch needs open turns, tool calls and running agents stated, not inferred from missing rows.
2. **One read, many views.** The agents panel's graph is fed from the same window plus a small host-side summary of the launch's agents, not from a second whole-launch read. Main is where the views of one session should meet: it already holds the subscription and its cursor.
3. **Keep the subscription when a tab is left.** Leaving a terminal tab closes its subscription, so coming back takes a fresh snapshot. Holding it makes the switch back local, but the parent spec rules out a viewer held only for caching, and a held one keeps the host from parking. Keeping the rows and the cursor on the client, and resubscribing from the cursor, gets the same paint without that cost.
4. **A smaller first window for terminal sessions.** 512 KB is about 40 ms at 100 Mbit/s and 400 ms at 10 Mbit/s, for a screen that shows a few KB.
5. **Fewer calls beside the open.** An app open makes about 25 calls, among them the record and the status twice each. They run in parallel, so they cost bytes and host time more than round trips.

Not supported by this evidence: replacing the relay, or a new transport.

## Open questions

- The relay's bulk rate on the deployed hub.
- What reading a real 50–200 MB transcript costs the engine host's one thread while it answers the open. The wait is gone, the work is not.
- How the first window behaves on the impaired profile (10 Mbit/s, +200 ms), where bytes matter most. The small baseline does not include it.
