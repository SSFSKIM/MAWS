# One opening: report

Delivery 3 of [the current view of an app session](2026-12-24-rw5-current-view-design.md). An app session, here or on another machine, now opens with one exchange, whatever its agent has done, and the host lists it.

## What a person sees at each step of an open

1. **They press the session.** Its tab opens at once, as before.
2. **One exchange later**, the latest work is drawn: about the newest 128 KB of it whole, what runs, what waits, the agents panel, the side threads. The composer and the approvals are right from the same moment, when the ready mark is in. Above the first row stands "Loading earlier work" if there is more. Where that is less than a pane of rows, it stands on the pane's bottom, just above the composer, so what comes later fills the room above it and neither the latest row nor the composer moves.
3. **The page is idle:** the running turn's content comes, and the line moves up. Nothing on screen moves.
4. **They scroll up, search or jump:** the content they come to is read then, from the launch and past its start from the transcript, as before.
5. **They open a large result:** the finished card, with the head of the result in it and a line that says the rest is loading. The rest takes its place in the same card.
6. **A link drops and comes back:** what came since is added after what they see. Where that was long, its older part comes light, and the first few steps of its content are read without being asked for.
7. **The launch ended, or the machine runs an older version:** the session opens as it did.

## Measured

Hosted Macs, 2026-12-27, 20 opens a cell, none dropped. Milliseconds from the press to the frame in the page that shows the latest work, median / 90th percentile. "Quick" is 40 ms there and back with no limit on the rate; "slow" is 10 Mbit/s and 200 ms. Before is master at `581e939a7d`; after is `79adf2e2d3`, with RW7's paced channel in ([run](https://github.com/SSFSKIM/MAWS/actions/runs/52095551685)). What came later on this branch is a merge of master that touches nothing on the opening's path, and documents.

| Route | | 0.3 MB | 3 MB | 3 MB, ends in a 2 MB result | 3 MB and 20,000 plugin requests | 30 MB |
|---|---|---|---|---|---|---|
| This Mac | before | 201 / 282 | 379 / 509 | 723 / 1263 | 1586 / 2086 | 2574 / 4221 |
| | **after** | 136 / 199 | 201 / 341 | 217 / 357 | 245 / 365 | 689 / 1111 |
| Direct, quick | before | 273 / 427 | 639 / 1165 | 1639 / 2545 | 2892 / 4313 | 5598 / 6799 |
| | **after** | 248 / 328 | 334 / 446 | 318 / 475 | 380 / 560 | 997 / 1510 |
| Direct, slow | before | 860 / 938 | 6375 / 6651 | 15137 / 15688 | 19278 / 19600 | 47269 / 88710 |
| | **after** | 358 / 465 | 491 / 586 | 498 / 709 | 525 / 622 | 1906 / 2013 |
| Relay, quick | before | 520 / 727 | 2040 / 3353 | 3907 / 5009 | 10367 / 15302 | 14299 / 17688 |
| | **after** | 195 / 326 | 349 / 566 | 302 / 454 | 286 / 440 | 1471 / 1784 |
| Relay, slow | before | 956 / 1158 | 7118 / 7496 | 33834 / 34601 | 24541 / 36667 | 51954 / 72700 |
| | **after** | 344 / 513 | 463 / 661 | 464 / 620 | 465 / 562 | 2128 / 2387 |

**Corrected 2026-12-30 (RW10 G4):** "quick" had 40 ms there and back and no limit on the rate, before and after alike; the same setting carries about 2.5 Gbit/s. "Slow" was limited as written. At a real 100 Mbit/s and 40 ms, with master of 30 December (`1778c5c78b`), 20 opens a cell, median / 90th percentile: 3 MB dense 423 / 738 directly and 414 / 611 over the relay, 3 MB of ordinary density 330 / 637 and 368 / 663; 30 MB dense 1351 / 1840 and 1475 / 2162, ordinary 837 / 1046 and 1082 / 1830 ([direct](https://github.com/SSFSKIM/MAWS/actions/runs/52670679953), [relay](https://github.com/SSFSKIM/MAWS/actions/runs/52670714489)). The rate explains little of it: without the limit, on the same build and rig, 3 MB dense takes 333 and 402, 30 MB dense 1277 and 1399. So one round trip and 300 ms is met at the median for 3 MB of ordinary density directly, and not at 30 MB.

**Against the targets**

- **One round trip and 300 ms on the quick route (about 345 ms):** met at the median for 3 MB directly (334), for the large result (318 and 302) and over the relay with plugin requests (286); at the edge over the relay for 3 MB (349) and directly with plugin requests (380). Before, 0.6 to 10.4 s.
- **The same speed however long the launch, within 20%:** held at 3 MB of every kind on every route but two: this Mac, where the plugin requests take 44 ms more (245 against 201), and the quick relay, where 3 MB took 349 against 286. **Not held at 30 MB**, which takes 0.7 s here, 1.0 to 1.5 s on the quick route and 1.9 to 2.1 s on the slow one. Main ruled that good enough to land. A launch of 0.3 MB brings less than the newest part holds, so it is faster, as ruled; nothing is slowed for it.
- **Why 30 MB takes longer:** its light form comes to 630 KB compressed, against 100 KB at 3 MB, and the page reads all of it. The made-up launch is about three times as dense in events as real ones: real launches of 33 to 48 MB here come to 183 to 190 KB.
- **Controls** (composer, approvals) are right after 45 to 60 ms here, 120 to 180 ms on the quick route and 280 to 320 ms on the slow one, and stay right up to 3 MB (one open of 320 lost them for a moment). At 30 MB, over a machine link, they were right at first and then closed until the launch had come: on the slow route in every open, on the quick one in 21 of 40.
- **Bytes to the app before the latest work:** 3 MB, 7.8 MB before and 0.1 MB after; 30 MB, 70 MB before and 0.63 MB after.

**What the paced channel (RW7) costs an opening.** The same cells before and after taking it in, over the relay: 3 MB on the slow route 535 to 491 ms, quick 368 to 357. 30 MB on the slow route 1723 to 2135 ms: the scheduler starts with 96 KB on the way and opens up with each round trip, so 600 KB takes a few more. A larger start would cost the keystroke it protects.

**Everything else a person does**, median, before to after:

| | This Mac | Direct, quick |
|---|---|---|
| Switch to an open session | 56 to 39 ms | 92 to 52 ms |
| Send, until the message is drawn | 67 to 49 ms | 148 to 98 ms |
| Send, until the reply's first words | 70 to 52 ms | 152 to 99 ms |
| Stop, until the button is Send again | 70 to 45 ms | 111 to 81 ms |
| Link back after a short drop, until current | | 334 to 338 ms |
| Frames over 25 ms in 4 s of streaming, at the end | 1 to 0 | 1 to 1 |
| Frames over 25 ms in 9 s of streaming, scrolling up | 57 to 50 | 45 to 18 |
| Longest frame, scrolling up | 41 to 61 ms | 47 to 64 ms |
| Window with ten 3 MB sessions opened (private memory) | 186 to 172 MB | 207 to 174 MB |
| Main with the same | 79 to 76 MB | 157 to 95 MB |

Nothing is slower beyond noise but the longest frame while scrolling up, by some 20 ms once in nine seconds, where a step of older content is put in. The reader gets as far in that time (27,500 px against 28,100).


## How it works

- **One stream.** `SessionStreams` (`src/shared/host/stream-catchup.ts`) opens a stream asked for `light` with `session.opening` instead of a journal read and a replay. `subbed` stands at the launch's end; the state that follows carries the events up to there, light, with the app's own rows; then live events; then RW4's ready mark. Nothing before the launch's end is sent after it, so an event told twice, or the last launch's end arriving after the new one's beginning, cannot happen. The reader's two guards (`untold`, `asRead`) are gone.
- **A cursor** is answered with what came since: event by event up to a page of whole events, light by the same rule past that (`opening.after`).
- **A window asks with `session.open` and is told with `session.opened`**, at one place in the session's own events. Main answers from the launch it holds for a session on another machine; the machine's service (`src/mawsd/front-streams.ts`) from the engine host for one here. The window cannot tell which.
- **Main holds** each remote session's launch while its subscription is open (`src/main/lane-b/remote-session.ts`), adds live events to it, and tells windows only what they lack. The transcript, the agents panel, the side card's delivery check and the submit check ask it (`src/renderer/src/lane-b/open-launch.ts`). Content read by range goes to the host, packed.
- **One text.** A whole launch crosses as one text: the host joins the light events it holds, as they are held, and nothing on the way reads them. A tail is a list of events, as before. The text's **last reader checks it**, on this Mac as on another: its size before anything is made of it (`spelled`, `src/shared/graph/light-event.ts`: 16 MB), then every event against the schema, before any is used. For a session here that is the window (`src/renderer/src/ipc/client.ts`); for one on another machine it is main (`RemoteSession`), which makes a text of its own for the window, and the window checks that one too. The machine's service and the endpoint pass it on unread and say so where they do.
- **Packed.** An opening and a content answer go as one deflated message inside the sealed channel (`packMessage` in `apps/org-protocol`), when both ends list `rl2.light-opening`. Since RW8 a terminal session's opening does too.
- **Paced.** On a channel that RW7's scheduler paces, the opening of the session on screen goes `live` and one behind it `bulk`, by its subscription's `as`; content goes `bulk`, as older history does. What is packed is cut into parts there like any message, and inflated once it is whole.

## What was decided here

- **The record is not in the stream.** The spec wanted it in the opening's answer. What `session.get` says depends on who reads it, with access steps of its own, so it is still a call, made in the same exchange as the subscription. It costs bytes and no round trip.
- **A session its record says nobody runs** has its transcript asked for beside the opening, so opening an idle session costs no exchange more than before.
- **A child agent's own transcript** still reads its slice with `session.events {agentId}`. The rename dialog, the unread preview and store diagnostics read as before: they want a few events or run without a view.
- **What is whole stays 128 KB.** Measured at 64, 128 and 256 KB on direct: impaired 427, 453 and 638 ms, quick 264, 298 and 390 ms. In nine real launches here (1 to 29 MB; counts only, nothing kept), 128 KB fills one to three panes in five and less than half a pane in four: their newest work is a few calls with long results, which draw as one line. 256 KB does not cure that and costs the slow link 185 ms. Main decided: 128 KB, and a first content read sent with the open becomes the first thing delivery 4 does.
- **A list that opens short stands on the pane's bottom** until it is left, also when the work that came does not fill the pane. A session that opened with all it has stands at the top, as before.
- **`session.opening`'s `lastIdx` is optional** on the wire, since an engine host of delivery 2 answers without it.

### Bounds, and what a person meets past them

| Bound | Past it |
| --- | --- |
| A packed message inflates to at most 4 MB, stopped while inflating. The same schema and size checks follow as for a message that came unpacked. | The channel refuses it, as any malformed message, and connects again. A host that keeps to its own bound sends none. |
| A state put together from parts is at most 64 million characters (an opening, a full queue and the catalog fit) | The subscription is given up and opened once more without the light form, as before this delivery. |
| An opening is at most 16 MB on the host | The host says it has none, and the session opens as before. |
| The one text is at most 16 MB for its reader too, and every event in it has to read | From another machine: main says there is no opening, and the session opens as before, at once. On this Mac the window drops the telling and opens the session as before after waiting 10 s. The host holds to the same bound, so a person meets this only if one of the two is wrong. An event of a kind this version does not know, from a newer machine, is a gap line in the session, and the rest is shown. |
| Main holds one launch per open session | It goes when the session's last tab closes, when the engine says it runs no more, at sign-out, and when access goes. |

### Compression beside secrets

An opening mixes text of several authors: the person, the agent, web pages, tool output. Compressing them together lets someone who sees the size of a message, and who can place text in it, learn whether their guess matches something else in it. Here the observer would be the relay or the network. Weighed: each opening is one observation, made when a person opens a session and not when the attacker wishes; the newest 128 KB change between two of them; and the live events' own sizes are already visible, one by one, and say more. Between the two ends of a channel nothing changes: the member at the other end may read all of it. Main compresses nothing that it sends to a host. So it is accepted, and only openings (since RW8 a terminal session's too, for the same reasons) and content are packed, never live events, answers to requests or credentials.

## The rule for whoever reads a launch in the window

A launch goes on in four ways: **live** (a batch), **missed** (after a lost link, one telling, light where long), **whole** (some reader asked for all of it, and the window hears it), or by none of these, when it has to be read again. The first version of this delivery told the second and third to the transcript and the agents panel alone. Open questions, turn activity, an open child agent and nine others kept showing the state from before the gap. The panel found it.

So there is one place, `listenToLaunch` in `src/renderer/src/lane-b/open-launch.ts`, and nothing else in the window may listen to `session.eventBatch` or `session.opened` (`test/lane-b/renderer-guards.test.ts` fails). A new reader answers both of a `LaunchReader`, or it does not compile:

- `events`: what each telling does to what it keeps. A cut event is marked: its ids, numbers, flags, names, questions and answers are whole, its long texts are not, so no text is compared as if it were.
- `readAgain`: how what it keeps comes right without having heard what happened. Empty only where the whole launch, told next to whoever asks for it, does that; the reader says so there.

Who only plays what is new (a sound, a toast, a move of the screen) gives `playsNew` instead and hears live alone.

| Reader | Missed | Whole | Read again |
| --- | --- | --- | --- |
| Transcript | goes on | asks for its own | reads again |
| A child agent's slice | taken; read again if its events are cut | asks for its own | reads again |
| Agents panel | taken | asks for its own | reads again |
| Relay receipts | taken | what is past the last one heard | by the whole launch |
| Delivery checks | taken | taken | asks again |
| Open questions | taken | taken; a question already held is not opened again | reads the host's table |
| Turn activity, mod status and log lines, a rewind on its way | taken | taken | by the whole launch |
| Plugin panes | the last roster in it | the last roster in it | reads the roster (this Mac) |
| Plugin drawings, look, live edit | drawn again | not needed | drawn again |
| A mod's selection | taken | not needed | dropped if a prompt was sent since |
| Store diagnostics | taken | not needed | nothing |
| Sounds, toasts, plugin asks, focus and scroll | not heard | not heard | not heard |

## Kept only for older hosts, and for sessions nobody runs

- `readHistory` in `src/renderer/src/transcript/source/ipc.ts` (`session.events` and `session.appEvents`), with the wait for a session the host does not know yet and the tail read of a transcript. It is also the path of a session nobody runs, so it stays when the last older host is gone; its handling of a **live** launch (dropping what was told twice, batches held while a long read runs) does not have to.
- The full journal read and replay in `SessionStreams.#open`, and `packed: false` on the channel.
- The legacy half of the agents panel's client.

## The review

The panel (`xhigh`) read `581e939a7d..491eef8b7e` and found 24 things. Most came from one cause, the gaps and whole launches that only two readers heard, which became the rule above. All were fixed but one, accepted: a launch whose light form passes 16 MB (about 800 MB of journal) opens as before. A second, narrow read of the rule and of what main replays (`reviewer-high`, `491eef8b7e..1f99b52580`) found six more and a small one, fixed. A third, of what came after that (`reviewer-medium`: the one text, the short list's place, the last fixes), found four, all fixed: a state cut before the ready mark was taken as current, a launch that grew past 16 MB while main held it was promised and never came, the text's size was counted in characters, and a message to another session whose text came cut kept its box closed.

Known limits, in the tech debt tracker:

- A message to a child agent, sent before its session's first state is known here, waits for the next event that settles it.
- Only the first event of an opening that does not read gets a gap line.
- An opening of this Mac that does not read waits 10 s before the session opens the old way.

## For delivery 4 (coming back from what main kept)

- **First: the content read of the running turn sent with the open**, not after the first paint. Four of nine real sessions open with less than half a pane drawn, and the rest comes when the page is idle and one more round trip has passed.

- `RemoteSession` holds the launch as light events, the content read, and the stream's cursor. Today it lets go of them with the subscription. Keeping it is a matter of who calls that: a subscription opened with a cursor is already answered with a tail, and a window that asks (`session.open`) is already told from what is held.
- A reader you add in the window joins by the rule above. A session drawn from what was kept is a *whole* telling followed by a *missed* one; both exist.
- What is held before the new subscription answers is *last known*, not current: do not answer `session.open` from it without saying so. `session.opened` has no field for that yet.
- The bound on the number of sessions kept is not there. One launch is up to about 1 MB of events for the largest here.
- `access-forget.ts` and sign-out drop it already.

## For RW6 (a statement about the session in the same state)

- A part of the state is one row in `READS` and `StreamPart` (`stream-catchup.ts`): it is read beside the opening, replaced whole, read again when marked dirty, and named in the ready mark's `unknown` when it could not be read. `rows` (the side threads) is the newest example, and the one that is sent only to a reader that takes light openings.
- A reader of the launch that you add in the window joins by the rule above.
- A window reads the remote state from RW4's record; the launch comes by `session.opened` alone. Put the statement in the record, not in the opening.
