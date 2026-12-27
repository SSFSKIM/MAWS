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

MEASUREMENTS

## How it works

- **One stream.** `SessionStreams` (`src/shared/host/stream-catchup.ts`) opens a stream asked for `light` with `session.opening` instead of a journal read and a replay. `subbed` stands at the launch's end; the state that follows carries the events up to there, light, with the app's own rows; then live events; then RW4's ready mark. Nothing before the launch's end is sent after it, so an event told twice, or the last launch's end arriving after the new one's beginning, cannot happen. The reader's two guards (`untold`, `asRead`) are gone.
- **A cursor** is answered with what came since: event by event up to a page of whole events, light by the same rule past that (`opening.after`).
- **A window asks with `session.open` and is told with `session.opened`**, at one place in the session's own events. Main answers from the launch it holds for a session on another machine; the machine's service (`src/mawsd/front-streams.ts`) from the engine host for one here. The window cannot tell which.
- **Main holds** each remote session's launch while its subscription is open (`src/main/lane-b/remote-session.ts`), adds live events to it, and tells windows only what they lack. The transcript, the agents panel, the side card's delivery check and the submit check ask it (`src/renderer/src/lane-b/open-launch.ts`). Content read by range goes to the host, packed.
- **One text.** A whole launch crosses as one text: the host joins the light events it holds, as they are held, and nothing on the way reads them. A tail is a list of events, as before. The text's **last reader checks it**, on this Mac as on another: its size before anything is made of it (`spelled`, `src/shared/graph/light-event.ts`: 16 MB), then every event against the schema, before any is used. For a session here that is the window (`src/renderer/src/ipc/client.ts`); for one on another machine it is main (`RemoteSession`), which makes a text of its own for the window, and the window checks that one too. The machine's service and the endpoint pass it on unread and say so where they do.
- **Packed.** An opening and a content answer go as one deflated message inside the sealed channel (`packMessage` in `apps/org-protocol`), when both ends list `rl2.light-opening`.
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

An opening mixes text of several authors: the person, the agent, web pages, tool output. Compressing them together lets someone who sees the size of a message, and who can place text in it, learn whether their guess matches something else in it. Here the observer would be the relay or the network. Weighed: each opening is one observation, made when a person opens a session and not when the attacker wishes; the newest 128 KB change between two of them; and the live events' own sizes are already visible, one by one, and say more. Between the two ends of a channel nothing changes: the member at the other end may read all of it. Main compresses nothing that it sends to a host. So it is accepted, and only openings and content are packed, never live events, answers to requests or credentials.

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
