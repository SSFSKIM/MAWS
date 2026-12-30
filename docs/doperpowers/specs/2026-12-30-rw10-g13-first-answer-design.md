# RW10 G13: an opening that doesn't grow with the conversation

Child G13 of [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), taken on by G4's owner. It continues [RW5's current view](2026-12-24-rw5-current-view-design.md) and stands on [G4's places](2026-12-30-rw10-g4-long-conversations-design.md) (X9).

## Purpose

Somebody opens a session to see what it is doing now. That takes the same time whether it began an hour ago or has run for a week. Today it doesn't: the opening carries every event of the launch in a light form, every stage before the page works on all of it, and past 16 MiB of light form it is given up for reading the whole history (21 s at 100 MB dense, 68 s at 300 MB ordinary). On the owner's Mac, half of the conversations worked in over more than a day are past 36 MB.

## Progress

- [x] Approved by RW10's coordinator (2026-12-30, at `dbdbf9791e`), with Find's row and local openings.
- [x] The first pull request is built: contract, host, endpoint, main, window, paging. Three reviews (11, 17 and 13 findings) and a generated test of the whole chain (200 orders of 40 steps) are worked in.
- [x] After-figures of the opening and of paging, on the baseline's rig (Outcomes).
- [x] The second pull request is not built: the figures leave too little to win (2026-12-30, agreed with RW10's coordinator).

**What the build settled.** Most faults the reviews found were of two sorts, and each now has one place that rules it out. *Which opening is this of?* One value, `OpeningBasis` (session, launch, the host's build), is made where an answer is received and nowhere else; everything that was read of a launch holds it, and it is compared there alone. *Was nothing there, or could it not be read?* Every read of a launch answers what was read, that it is gone, or that it failed, and an answer covers a stretch only where it says so.

**Beside the text below.** A page's content is up to 192 KiB of it, and a longer single text stays a head until it is opened. With the host's build known, the newest content is read by its place (`session.content`). Numbers from the tally stand beside "Earlier ones aren't loaded", also where nothing of the sort is loaded at all; for agents, reviews count with them. Of what the host leaves out, jobs and blocked calls are said; turns, waits and teammates never came near their bounds. Reading two screens ahead holds for every transcript, and only for somebody who moves up.

## The decision

**The old part of an opening becomes sparse.** An opening is still a list of the launch's own events, in order, taken by the same reducers. From a place `from` on, it has every event, as today. Before `from`, it has only the **witnesses**: the events that what is open now, or anything from `from` on, can't be read rightly without. The rest is paged when somebody goes there.

**What makes an event a witness is one rule, not a list of cases.** Every event is *of* some things: a turn, a call, an agent or task, an ask, a sheet, a request, a block, a plugin, a peer. One table on the host says of which, by kind of event (`thingsOf`); it doesn't compile when a kind is missing, like the light form's `RULES`. The host keeps, for each thing, the places of the events that made it what it is. An answer carries, for every thing it names or that is open, all of those. So an end never comes without its beginning, an answer never without its question, and an agent never as started without the end it had.

Why events and not a summary of state: twelve or so readers fold a launch, each in its own way, and a summary would need a second form of each fold, on the host, kept equal to the first for ever.

What was turned down: sending the rest behind the first paint (the bytes still grow with the conversation, on every opening, for rows nobody scrolls to); taking older pages of the launch from the transcript through X9 (a transcript's rows have other ids and lack what only the stream said, so the two can't be joined exactly inside a launch).

It holds for this Mac's own sessions too: one path, and a long local conversation has the same page and memory costs.

## What crosses

`session.opening` asked with `first: true` answers one of three, and says which: `whole` (short launches, as today), `after` (what came since a place, as today), or `first`:

- **`from`**: every event from there to the end (`lastSeq`, `lastIdx`) is in it, light or whole by RW5's rules. It is a turn's beginning, except where the newest turn alone passes the bound.
- **the witnesses**, first in the list, in order, light. Their place before `from` tells them apart.
- **`short`**: of which sort not everything had room, with how many there are.
- **`olderMessage`**: whether anything before `from`, in this launch or before it, holds a message to the person. Yes, no, or not known yet; then it is told once it is. It no longer hangs on the transcript's cursor.
- **`build`**: the engine host's. Places are good for the build that gave them (below).

`earlier` (the transcript before the launch) is absent: it isn't waited for any more (up to 50 ms of every opening today).

**The bound.** `FIRST_ANSWER_BYTES` = 384 KiB of JSON for the events: at most 128 KiB of witnesses, the rest for the newest, of which 128 KiB may be whole as today. Every kind has a smallest form of at most 2 KiB with all its ids, so an answer and every page always get past any one event. (An event that can't be made that small, which no real kind is, would be left out and counted in `short`.) That includes MAWS's own question tools, which the light form never cuts today: a question that crosses cut is read whole before its card takes an answer. The app's own rows (side threads) come from `from`'s time on, at most 64 KiB, and the older ones with the pages of their time. So what comes before the paint is these two, and state that doesn't grow with the conversation.

**The newest content** (`session.recentContent`) isn't asked with a first answer any more. It fills a first screen whose whole part went into few rows; that is read after the paint, as RW5's read ahead does, and measured as a time of its own (acceptance 1).

**Older pages.** `session.earlier {appSessionId, launchId, build, before, maxBytes}` answers the launch's events just before a place, with their own `from`, and the witnesses *that part* needs. The newest of them come with their content, up to 256 KiB, so that a screen takes one exchange. At the launch's beginning it says so and gives the transcript's cursor as an opening does today, placed by all of the launch's messages, which the host holds. A page's place is in the launch and nothing the host remembers; the transcript's cursor behind it stays as RW4 made it.

**The tally** is one more part beside `status`, `queue` and `pendingItems`, replaced whole when it changes: agents and tasks by how they ended, auto-mode reviews and flags, blocked calls, prompts. The window never counts on from it: whether an agent that starts is new or one that had failed is known to the host alone.

## What is open

As of the opening's end. In order of what gives way last:

| Sort | Things | Most |
|---|---|---|
| Turns | the open one; one stopped whose end hasn't come | all |
| What waits | requests, plans, questions, dialogs; asks and sheet questions; prompts written and not begun | 100 |
| Work | calls without a result, a child agent's too; agents, tasks and workflows not ended, and those ended since a person last asked something | 500 |
| Now | the newest state, folder and init; each plugin's status line and last log, the newest pane list, load issues told | 64 plugins |
| Standing | jobs not deleted; blocked calls not approved since; the newest list of teammates | 100 each |
| What the person last did | the newest prompt a person wrote, the newest turn a person asked for, the last message to the person | 1 each |
| Names | the start of an agent and the newest message of a peer named by anything in the answer | 200 |

In 13 real conversations of 30 to 887 MB (counted, not read) the largest numbers were 553 agents and 24 jobs over a whole conversation, so in practice nothing gives way.

**Not in it, because nothing folds them from the launch:** the mode, model, effort, usage and context, the queue, and the task checklist (the plan). They come beside the opening, or from the digest and the task files, each whole as it is now, and stay so.

**How the host keeps it.** Each event is entered once, as it passes, live or in the fold of an adopted launch's journal: its place under each of its things, and the thing opened or closed. Nothing is deleted. A rewind marks the turns it hides, a retraction or supersession the messages it takes back, and "the newest" is the newest not marked, so what was replaced by something taken back is found again. An opening looks up: the newest events from the end of the held list, the open things, the things those name. No journal, no walk of the launch.

## What takes something back

A rewind, a retraction or a supersession can bring back what only the host knows. So in a launch with `from`, the window doesn't settle a live rewind or retraction by itself: it asks for a first answer anew, what is drawn staying until it is there. A supersession is settled in the window when all it names is past `from`, and asked about otherwise. The same goes for main's copy.

## How the parts meet

Inside a launch every event has one place (row, place in the row), given once, by the journal. The parts are cut by place and nothing else.

- **Pages and the first answer:** a page ends just before the `from` it was asked with. Together they are the launch without a gap.
- **Witnesses and pages:** a page brings a witness again as itself, same id; the window has it once, now with its neighbours. Until then it is folded and never drawn, never counted, and never a row the far window can join at.
- **The first answer and live events:** made in one step of the host, as today. Batches heard before hold only what it tells; those after, only what it doesn't.
- **An end whose beginning isn't here** (live, from a turn long gone) ends nothing. Today the reducer takes such an end for the current turn's; in a launch with `from` it may not.
- **A lost link:** the reader asks with where it stands. What came since, when it is within the bound, comes as today. When it is more, a first answer comes instead and the window starts again from it; nothing it held is mixed with an answer that has a gap to it. The place of someone reading above is found again by its message.
- **The engine host starts again:** same launch and, for the same build, the same places: places, pages and cursors hold. Another build may make other events of the same rows, so an ask with another `build` is answered with a first answer.
- **The other end can't do it any more** (a machine went back a version while a window was open): the reader drops what is sparse and opens as with an older machine.
- **Another launch:** a page or a content read answers `null`, and the window opens the new one.
- **X9's far window** stays a thing beside the launch. A place the present holds and draws is gone to there; any other opens far. Nothing walks the present back to a message any more, when the host has X9.

## What a reader may rely on

A telling gains a fourth `how` beside `live`, `missed` and `whole`: **`first`**. A reader that doesn't say what it does with it doesn't compile. A page is told as `more`: everything the window now holds of the launch, in order, live events included, folded afresh in place of what was. One holder a session in the window does the merging. Nobody folds an older event after a newer one.

- Folding a `first` telling gives the present the whole launch would give: what is open, at work, waiting, hidden, named and shown now. Where `short` names a sort, its reader says how many more there are.
- **What is absent before `from` isn't known to be absent.** It may not be said to be gone, zero or undelivered. A reader waiting for word of something it knows by id (a relay, a sent prompt) asks for pages back to where it last heard, and only then says so.
- **A turn that `from` cuts is partial** until it is paged through its start, whether or not any text in it is cut. Its line says when it began and what the engine measured, and withholds what is added up over its events, as RW5's partial line does. An act on the whole turn (copy it, review its files) reads it through first.

**What takes the whole conversation**, and what it does with a part:

| | With the first pull request |
|---|---|
| Find in the conversation | Matches in what is loaded; "Search earlier messages" is G4's Find, which asks the host from where the loaded part begins. An older machine that can't is paged back, as before. (Planned to land after this; it landed before) |
| The prompts to rewind to | Loads back to the launch's beginning while it is open, and says that it does |
| Stepping from prompt to prompt, ↑ recall | Stepping pages back at the top as today; recall has the history list already |
| Fork, edit and resend, rewind | By the message's id, on the host; not by what is loaded |
| Ended agents, sources, files and documents made | What is loaded, the number from the tally where it has one, and "Earlier ones aren't loaded" with a way to load them |
| A saved copy of a session | As before: it was always the newest part alone. It ends where the first answer's own rows begin, so no witness gets into it |

The build looks for more of these before it starts (whatever reads the store's turns outside the transcript's view) and adds them here.

## Scrolling up

It is what people do most after opening. Above the first whole row stands "Loading earlier work", as today. The page is asked while the reader is still two screens below it. When it comes, the row under the reader's eyes stays where it is, though rows appear above it and between it and what was a witness; a turn that was cut grows upwards only.

## Older peers

Capabilities, not numbers: `engine.first-answer` for the host, `rl2.first-answer` for the endpoint, which offers it when the host does. Every hop has to say it.

- **Newer app, older machine:** isn't asked for `first`; opens as today, its cliff included.
- **Older app, newer machine:** doesn't say `first`, and gets the whole light form, or `null` past the bound, as today. It never sees `from`.

## Memory

- **Host:** the light form stays in memory as today: about 10% of an ordinary launch and 20% of a dense one, 29 MB at 300 MB (up to twice that as strings). The table of places adds 9 MB of heap at 300 MB ordinary and 22 MB dense, more than the few MB this design expected. So that a page far back doesn't read the journal from its start, the host also writes where the reading stood, every 2,500 rows, to its scratch folder: 5 and 46 MB at 300 MB. Moving light events older than the newest 4 MiB to a file would save most of that, and isn't built.
- **Main and the window:** the first answer, what came live since, and what somebody paged in. Today it is the whole light form in each.

## In one pull request

The contract, the host's table, pages and tally, the endpoint and main, every reader's `first` and `more`, paging. A second one was to follow for the rest of the time and memory: what the page draws before it is seen, the first opening after the app's launch, the light form's older part on disk, documents made in the tally. It was to be cut by the per-stage figures, and those say to leave it (Outcomes).

## Acceptance

On the rig of G4's baseline (hosted Macs, 100 Mbit/s, 40 ms, 20 a cell), over both routes:

1. **Opening.** 3, 30 and 300 MB in one launch, press to newest work on screen: medians within 100 ms of each other, ordinary and dense; ordinary 30 and 300 MB at one round trip + 300 ms or within 100 ms of it. The first opening after the app's launch is held to it too. A first screen filled with whole rows is measured beside it and doesn't grow either.
2. **Paging back.** The next screen of older work within one round trip + 300 ms of the ask at the median, the same at 3, 30 and 300 MB and as far back as somebody goes; the row under the reader's eyes doesn't move by a pixel when it comes.
3. **The bound.** The events never pass `FIRST_ANSWER_BYTES`: generated launches, with one turn of 300 MB, a thousand agents at work, a prompt of 9 MB, a question of a megabyte. What comes down before the paint is the same at 30 and 300 MB within 10%.
4. **The same present.** Launches generated from every real event kind (the generator fails when a kind has no case), cut at every place: the fold of a first answer equals the whole launch's for every reader, and still does after every later event, live rewind and retraction, and page. Where `short` isn't empty, nothing false is said. **Each rule of the table is taken out once, and the test fails**; that run is kept with the test.
5. **The seams.** Batches, pages, a dropped link (short and long), an engine host that starts again (same build and another) and a machine that goes back a version, falling in every order: the window's launch equals the host's from its `from` on, nothing lost or twice.
6. Each way of "Older peers", against a peer of today's build.
7. The host's work for one opening is the same at 3 and 300 MB, counted in events touched. A session's memory at 300 MB is stated.

## Known limits

- An engine host that starts again reads the launch's journal once before it can answer, as today. Opening in those seconds waits, any session on that Mac for the longest ones: about 9 s with 660 MB held, a third of a second with 60 MB.
- What was paged in stays in the window until its tab closes.
- A page scrolled back costs more the more is already here, since every page makes the rows anew.

## Outcomes & Retrospective

Hosted Macs, 100 Mbit/s and 40 ms, 24 launches a route, 288 of 288 openings (runs 52707327818 and 52707897794, at `4029a1ba3a`):

| Acceptance | Measured |
|---|---|
| 1. Opening, 3 to 300 MB | direct 136 to 146 ms at the median, relay 247 to 301 ms, dense and ordinary: met. It was 230 to 423 ms at 3 MB, 678 to 1,351 at 30 MB dense, and 73 s at 300 MB ordinary |
| 1. The first after the app's launch | direct 175 ms: met. **Relay 412 ms against 340: not met to the letter.** The Mac that ran the relay's cells was slower in every stage; the way itself adds about 20 ms |
| 2. Paging back at 300 MB | 102 to 153 ms at the median; the row being read never moved |
| 2. As far back as somebody goes | the far machine answers a page in 17 to 29 ms at any depth. **Drawing it grows with what is here:** about 70 ms at first, 230 ms after 100 pages, 1.2 s after 550 (a pool machine under heavy load, job 22415). Read to the very first prompt: none missing, none twice, nothing moved |
| 3 to 7 | as the tests named in the pull request say; a session's memory as under Memory |

Before and after taking turns on one pool machine (24 a cell, jobs 22556 and 22479), direct: 3 MB 189 to 215 ms before, 156 to 161 after; 30 MB 488 to 916 before, 157 to 162 after. The relay's are the same within 10 ms. An engine host that ended under a reader: 16 of 16 went on from where they were, with a quarter of a megabyte, where it had been 64 to 77 MB.

**Why there is no second pull request.** Of a direct opening's 143 ms, 45 to 70 are the way here and about 70 the drawing, on a slow hosted Mac: 30 to 50 ms are left to win, which nobody sees. The light form's older part on disk would save 29 MB (up to twice that as strings) for a session of 300 MB, and 3 MB for one of 30 MB. The cost of a page far back is the one worth building should somebody meet it; a jump and Find read back in one step and don't have it.

**What it taught.** Hand-picked cases found few of the faults that mattered. The generated test of the whole chain did (40 of 56 short runs failed on code two reviews had passed), and so did the scenes in the real app: the pool's own found a row that ended 31 px off after a cut link, which no figure had shown. For a protocol that several processes play in any order, that generator belongs at the beginning, not after the reviews.
