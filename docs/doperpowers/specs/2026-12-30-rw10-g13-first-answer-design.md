# RW10 G13: an opening that doesn't grow with the conversation

Child G13 of [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), taken on by G4's owner. It continues [RW5's current view](2026-12-24-rw5-current-view-design.md) and stands on [G4's places](2026-12-30-rw10-g4-long-conversations-design.md) (X9).

## Purpose

Somebody opens a session to see what it is doing now. That takes the same time whether it began an hour ago or has run for a week. Today it doesn't: the opening carries every event of the launch in a light form, every stage before the page works on all of it, and past 16 MiB of light form it is given up for reading the whole history (21 s at 100 MB dense, 68 s at 300 MB ordinary). On the owner's Mac, half of the conversations worked in over more than a day are past 36 MB.

## The decision

**The old part of an opening becomes sparse.** An opening is still a list of the launch's own events, in order, taken by the same reducers. From a place `from` on, it has every event, as today. Before `from`, it has only the events that still count now. The rest is paged when somebody goes there.

Why events and not a summary of state: twelve or so readers fold a launch, each in its own way, and a summary would need a second form of each fold, on the host, kept equal to the first for ever. An event that still counts is folded by the code that folds it today. The rule for "still counts" is one table on the host, by kind of event, that doesn't compile when a kind is missing, like the light form's `RULES`. The window already has rows it folds and doesn't draw: the light ones whose content it hasn't read. The sparse part takes that same standing.

What was turned down: sending the rest behind the first paint (the bytes still grow with the conversation, on every opening, for rows nobody scrolls to); taking older pages from the transcript through X9 (a transcript's rows have other ids and lack what only the stream said, so the two can't be joined exactly inside a launch).

## What crosses

`session.opening` with `first: true` answers an opening with:

- **`from`**: a place in the launch (row, place in the row). Every event from there to the end (`lastSeq`, `lastIdx`) is in it, light or whole by RW5's rules. Absent: the launch is all there, as today. It falls at the beginning of a turn, except where the newest turn alone passes the bound; then it falls inside it.
- **the events before `from` that still count**, first in the list, in order, light. A reader tells them from the rest by their place.
- **`short`**: the classes below of which not everything had room.
- **`counts`**: whole numbers over the launch up to its end: agents and tasks by how they ended, auto-mode reviews and flags, blocked calls, prompts. The window goes on counting from live events. They are not touched when a page arrives.

`earlier` (the transcript before the launch) is absent when `from` is there: it isn't known yet and isn't waited for (today up to 50 ms of every opening).

**The bound.** `FIRST_ANSWER_BYTES` = 384 KiB of JSON: up to 128 KiB of events that still count, the rest for the newest, of which 128 KiB may be whole as today. It fits one page of a remote snapshot (512 KiB), which packs it to about a tenth to a third. An event too large for its room stands as its head. Nothing else that grows with the launch comes down before the first paint: the newest content (`session.recentContent`) isn't asked with a first answer, since what that brings is what the 128 KiB whole already are; content past those is asked after the paint, as RW5's read ahead does.

**Older pages.** `session.earlier {appSessionId, launchId, before, maxBytes}` answers the launch's events just before a place, light, complete, with their own `from`; at the launch's beginning it says so and gives the transcript's cursor (`earlier`, `olderMessage`) as an opening does today. A cursor is a place in the launch and nothing the host remembers. `null`: that launch isn't the one here. Cut content is read by `session.content`, as today.

## What still counts

Kept as of the opening's end, not as of `from`: an agent that began before `from` and ended after it isn't kept, and its end, of an agent the window doesn't know, changes nothing about the present. In order of what gives way last:

| Class | Kept | Most |
|---|---|---|
| The open turn | its start and its prompt | 1 |
| What waits | requests, plans, questions, dialogs not answered; open asks and open sheet questions; prompts written and not begun | 100 |
| Work under way | calls without a result, with a child agent's; agents, tasks and workflows not ended: what started them, their newest progress | 500 |
| The branch | the target of every rewind that is itself after `from`, so that what it took back is hidden | those |
| Now | newest `session.init`, state, working folder; each plugin's status line and last log, the newest pane list, load issues already told | 64 plugins |
| Standing | jobs not deleted (the call and its result); blocked calls not approved since; the newest list of teammates | 100 each |
| What the person last did | the newest prompt a person wrote, the newest turn a person asked for, the last message to the person (which also decides the view) | 1 each |
| Names | what started an agent, and the newest message of a peer, for names used from `from` on or by anything kept | 200 |
| Made | the newest call for each file written, each artifact and deliverable | 300 |

A kept event of a turn that is over brings the turn's start and end, so nobody takes that turn for one at work. A class past its number or the room keeps its newest and is named in `short`. In 13 real conversations of 30 to 887 MB (counted, not read) the largest numbers were 553 agents, 24 jobs, 215 files and 15 denials over a whole conversation, so in practice only "Made" gives way.

**Not in it, because nothing folds them from the launch:** the mode, model, effort, usage and context, the queue, and the task checklist. They come beside the opening (`status`, `queue`, `pendingItems`, `catalog`) or from the digest and the task files, each whole as it is now, and stay so.

**How the host keeps it.** One table, `Standing`, beside the light form, takes each event once, as it passes, live or in the fold of an adopted launch's journal. It holds the place of what counts by what it is of (a call's id, an agent's, a plugin's name) and lets go at what ends it: a result, an end, an answer, a newer one, a retraction. What an opening costs is then its own size: the newest events from the end of the held list, and the table. No journal and no walk of the launch.

**What takes something back.** A rewind or retraction that comes live and names something before `from` that the window doesn't hold: the window asks for a first answer anew, in which the host has already settled it.

## How the parts meet

Inside a launch every event has one place (row, place in the row), given once and the same after an engine host starts again, because it comes from the journal. The parts are cut by place and nothing else:

- **Pages and the first answer:** a page ends just before the `from` it was asked with. Together they are the launch without a gap.
- **Kept events and pages:** a page brings a kept event again. It is the same event, with the same id; the window has it once, now with its neighbours.
- **The first answer and live events:** made in one step of the host at one end, as today. Batches heard before hold only what it tells; those after, only what it doesn't.
- **A lost link:** the reader asks with where it stands. What came since, when that is within the bound, comes as today, event by event or in one telling. When it is more, a first answer comes instead, and the window starts again from it. It doesn't patch: nothing it held is mixed with an answer that has a gap to it. The reader's place, if they were reading above, is found again by its message.
- **The engine host starts again:** same launch, same places, so the window's place, its pages and its cursors hold. The table is made again in the same fold that makes the light form.
- **Another launch:** a page or a content read answers `null`, and the window opens the new one.
- **The launch and the transcript before it:** RW4's seam, unchanged, asked when paging reaches the launch's beginning.
- **X9's far window** is another thing beside the launch and stays so. A place the present holds is gone to in the present; any other opens far. Reading on, the far window meets the present where P4 says, by messages, which works at any `from`. Nothing walks the present back to a message any more, when the host has X9.

## What a reader may rely on

A telling gains a fourth `how` beside `live`, `missed` and `whole`: **`now`**, a launch with `from`. A reader that doesn't say what it does with it doesn't compile.

- Folding a `now` telling gives the same present as folding the whole launch: what is open, at work, waiting, hidden, named and shown now.
- Something absent before `from` is not known to be absent. It may not be said to be gone, zero, or undelivered.
- **A reader waiting for word of something it knows by id** (a relay, a sent prompt) and that finds nothing asks for pages back to where it last heard, and only then says so.
- **A list over the whole launch** (the prompts to rewind to, ended agents, files, sources) shows what it has, takes its number from `counts` where there is one, and says that earlier ones aren't loaded, with the way to load them. The rewind list loads them while it is open.
- **Pages** are told as `more`: everything the window now holds of the launch, in order, live events included. A reader folds that afresh in place of what it had. No reader folds an older event after a newer one. One holder a session in the window does the merging, for all readers.
- Main's copy of another machine's launch, from which it opens further windows, holds the same sparse form and answers by the same function. It is never told as whole.

## Older peers

Capabilities, not numbers: `engine.first-answer` for the host, `rl2.first-answer` for the endpoint, which offers it when the host does.

- **Newer app, older machine:** it isn't asked for `first`; opening is as today, its cliff included, and says "still reading" as today.
- **Older app, newer machine:** it doesn't say `first` and gets the whole light form, or `null` past the bound, as today. It never sees `from`.
- An answer without `from` is a whole one, always.

## Memory

- **Host:** the light form stays in memory as today: about 10% of an ordinary launch and 20% of a dense one, 29 MB at 300 MB (up to twice that as strings). The table adds less than 1 MB. The second pull request moves light events older than the newest 4 MiB to a file with an index by place, which makes a session's memory constant too.
- **Main and the window:** bounded by the first answer, what came live since, and what somebody paged in. Today it is the whole light form in each.

## In two pull requests

1. **The first answer.** The contract, the host's table and pages, the endpoint and main, every reader's `now` and `more`, transcript paging. It removes the cliff and most of the growth.
2. **The rest of the time and memory.** What the page draws before it is seen, the first opening after the app's launch (twice the ordinary one today), the light form's older part on disk. Cut by the per-stage figures taken after the first.

## Acceptance

On the rig of G4's baseline (hosted Macs, 100 Mbit/s, 40 ms, 20 openings a cell), press to newest work on screen, over both routes:

1. 3, 30 and 300 MB in one launch, medians within 100 ms of each other, ordinary and dense. Ordinary 30 and 300 MB at one round trip + 300 ms or within 100 ms of it after the first pull request; the first opening after the app's launch included after the second.
2. The answer's JSON never passes `FIRST_ANSWER_BYTES`, for any launch: tested over generated ones, with one turn of 300 MB, a thousand agents at work and a prompt of 9 MB. What comes down before the paint is the same at 30 and 300 MB within 10%.
3. **The same present:** for generated launches, cut at every place, the fold of a first answer equals the whole launch's for every reader above, and still does after every later event and after every page. This extends RW5's test, which holds the light form to the same.
4. Nothing lost or twice: with batches, pages, a dropped link (short and long) and an engine host that starts again falling in every order, the window's launch equals the host's from its `from` on.
5. Each way of "Older peers", against a peer of today's build.
6. The host's work for one opening is the same at 3 and 300 MB (counted: events touched), and a session's memory at 300 MB is stated.

## Known limits

- An engine host that starts again reads the launch's journal once before it can answer, as today. Opening in those seconds waits.
- A launch that was opened stays loaded as far as it was paged until its tab closes.
