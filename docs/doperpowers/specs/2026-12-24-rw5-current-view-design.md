# The current view of an app session

> **Parent:** RW5 of [One workstation across machines](2026-12-20-remote-workstation-design.md), the view half of contract X4. **Status:** what a person sees was approved by the owner on 2026-12-26 ("Yes, everywhere": sessions on this Mac and on other machines). The mechanism below replaced the one in that draft (`0207a4817d`) the same day, after a second review; nothing the owner was asked about changed. **Evidence:** [the open study](../ledgers/2026-12-24-rw4-open-study.md), "Cut by weight". The [baseline](../ledgers/2026-12-26-rw3-small-baseline.md) does not price it: its sessions are short.

## Purpose

Opening an app session should cost the same whether its agent has worked for a minute or a week. Today the cost grows with the launch: every open carries everything since the process started, three times over for a remote session, and rebuilds it from disk once the host's memory no longer holds it. The person sees one screen of it.

**What changes for the person.** The latest work, what is running, and what waits for them are drawn at the same speed however long the agent has worked. "Loading earlier work" can stand above the first row for a moment. A very large result shows its beginning and its size, and the rest loads when they open it. Scrolling up works as it does now.

**Scope.** Launches the engine host has: a running one, and one that ended and is still kept there. A session read from its transcript (released, or held by a terminal) already opens by its newest page and keeps that path.

## Design

### Cut by weight, not by time

A launch is heavy because of its text, not because of how much happened in it. On this Mac's journals the largest launch, 47.8 MB, has a structure of 0.9 MB, 150 KB compressed.

**[binding]** An opening carries **every event of the launch**, in order, each whole or *light*. Only its content can be missing, and an event with missing content says so.

- The newest events are whole, up to 128 KB of those a cut would shorten, and so is the call that a whole result belongs to.
- Older ones are light: each string over a small bound (256 characters to start) is cut to its head and its length. Ids, numbers, flags, links and times are never cut, nor is anything said to or by MAWS's own tools (questions, answers, deliveries), since the reader takes facts from that text. The same holds for the other words a reader recognises something by, and for what a later row reads of an earlier event: how a task or an agent ended, what an agent or an artifact is called, whom a message reached, the line a plugin shows now, the frame around a message from another session. `src/shared/graph/light-event.ts` has the rule for every kind and field.
- The lists an engine names at each init (commands, tools, skills, agents, plugins, servers, capabilities) are left out, and marked so: an empty list in a light event never means that there are none. They were over half of a short launch's light form, and no reader takes them from the events: the slash menu reads the session's catalogue.
- A finished text block keeps its first piece, which places it in time, and its finished form; the pieces between are left out. An interrupted block keeps all of them.
- Requests to the plugin surface are left out. They are dead after 5 s and no view draws them. They were 40,028 of one launch's 40,563 events.

So the reader derives what is running, waiting, abandoned or finished exactly as it does from a whole launch, because it holds the whole launch's structure. It needs no list of what was open and no rule for events that name something from before.

*Weighed, and tried in two drafts:* a window of the newest rows, first with the original events still open, then with a record of what is outstanding. Each review found further cases where a reader that lacks the beginning draws a wrong present: a late end that closes the wrong turn, a task that outlives its call, a rewind past the window, a summary that undoes a restart. The cut was the cause. *Also weighed:* finished rows from the host. Exact as well, but it moves the whole transcript model across a version boundary.

*Its limit:* the opening still grows, by some 2–3% of a large launch's weight. A launch ten times the largest here would open with about 1.5 MB compressed.

### What a person is shown

Rows whose events are whole are drawn. Above them stands "Loading earlier work", and no light row is drawn as if it were complete: its text, its counts, how calls are grouped and what came of them can depend on what was cut. A turn's summary shows no total until the turn's content is held. Status, approvals and running work do not wait for content.

After the first paint the client asks for the content of the running turn, up to 1 MB, at background priority. The rest waits for a scroll or a search. Content comes by position in the launch, from memory or from the journal starting at its nearest checkpoint, and replaces the light event of the same id. At the launch's first row, paging goes on into the transcript as today.

A view that opens with less than a pane of rows stands on the pane's bottom, so that nothing moves when the rest comes.

A single result too large for the newest part travels light there too, with a larger head. Its row says how large it is, claims no outcome the head cannot show, and fetches the rest when it is opened.

### One opening instead of three reads

Opening a session is one subscription: today's stream from the launch's first event, with light events. Its answer also carries the app's own rows (side threads), which were fetched beside it. The session's record is asked for in the same exchange, by its own call: what it says depends on who reads it. The events travel compressed, a whole launch as one text that nobody on its way reads; its last reader checks its size and then every event, before any is used.

Main holds the view for the machine's session. The transcript and the agents panel read it from there, and neither asks the host for the launch. A local session opens the same way from the engine host, so there is one path to keep right.

**[binding]** The host ends an opening, and every resume, with a **ready mark**, sent after the events and after each part of the state that changed meanwhile, side threads included. Only then is the view current and are its actions offered; a request answered elsewhere during the opening is gone by then. A part the host could not read is sent as unknown, and what depends on it stays closed. The cursor is kept from the events themselves, as today.

### What the host keeps

The engine host keeps the light form of each launch it runs, added to as events pass: about 1 MB for the largest here. It is a function of one event at a time, except for the pieces of a finished block. After a restart the pass that already re-reads the journal builds it again. So an open never waits for a journal, on this Mac either. The replay memory for live readers and for older versions stays as it is.

### Coming back to a session

Switching between open tabs keeps an app session's stream, today and here. This is about the views that have none: a terminal session's tab once left, an app session whose last tab was closed, and any view after a lost link.

Main keeps what it held and its cursor in memory, for a bounded number of sessions. Coming back draws it at once as last known and resubscribes from the cursor; a long gap arrives light, by the same rule. What is kept follows the owner's cache ruling: memory only, and gone at sign-out, loss of access or a change of owner. A relaunch or `/clear` starts the view over.

### States a view can be in

*Unknown* (nothing held), *last known* (rows held, no live continuation), *catching up* (before the ready mark), *current* (after it, with a live stream). A connected machine is none of these. The rules are the parent's "Authority versus availability"; the place that states them is [RW4's](2026-12-24-rw4-remote-runtime-design.md).

### Older versions

Light events go only where the client, the machine's service and that machine's engine host all list them; an engine host can be older than the service in front of it, and one can be replaced while a view is open. Otherwise the open is today's. A light event is never sent to a reader that did not ask for one.

## Acceptance

1. A long launch open on the paired rig reaches the parent's target on both routes, by the frame in the page: the latest work readable, the controls right. No journey of the baseline is slower beyond noise.
2. A long history costs nothing a person notices. Launches of 3 MB of every kind open in about the same time as each other, and one of 30 MB as made for the measurement (three times as dense as real ones) in about 2 s at most, direct and relay, on the quick and the impaired profile, and on this Mac. A short launch may be faster, since it has less to draw. (Until 2026-12-27: 0.3, 3 and 30 MB within 20% of each other. The design session changed it after the measurements: closing the rest would slow the short ones or the first paint.) All bytes before the first paint are counted. One case ends in an oversized result and one in tens of thousands of plugin requests.
3. For any launch, at any point and after every later event: turn order and states, the running turn, waiting requests, open questions, the agents panel's tasks and their standing, and which rows are abandoned are what the whole launch gives. Rows drawn as whole equal the whole launch's; with all content held, every row does. Checked over generated launches (late ends, tasks and questions that outlive their call, interrupted blocks, rewinds, restarts of a finished agent) and once over real journals kept private.
4. The link cut at any point of an opening loses and repeats nothing. A request answered on another device before the ready mark is never offered as open; a side thread that changed while the view was away is right after a resume.
5. A relaunch, rewind, `/clear`, lost link and host restart during an open or a content read end in one correct view, or in an explicit gap.
6. Each mix of an old and a new client, service and engine host opens as today, also when one is replaced under an open view.
7. Closing a session's last tab lets its host park on time while its rows are still kept here; opening it again draws them and continues from the cursor.

## Delivery

1. **The host's light form**, kept and checked against the whole launch, sent to nobody.
2. **The reader:** light events, the "Loading earlier work" line, content on demand. Behind the capability, not yet listed. The ready mark exists: [RW4's second delivery](2026-12-24-rw4-remote-runtime-design.md) built it on the stream (`ready`, behind `rl2.ready-mark`; `src/endpoint/subscriptions.ts`), at the end of each opening and each resume, naming in `unknown` the parts the host could not read. A light opening ends with the same one, and its view is read from RW4's record.
3. **One opening** for local and remote sessions, with the transcript and the agents panel fed from main. Then the capability is listed.
4. **Coming back** from what main kept.

Each lands on its own, after `doperpowers:review-code` at `high`; the third gets the panel (`xhigh`), since every app session passes through it. The first two do not depend on RW4; the third takes its view states from it.

## Progress

- 2026-12-26: approved; the mechanism replaced after the second review and a check over real journals.
- 2026-12-26: delivery 1 built ([report](2026-12-24-rw5-light-report.md)). The largest launch here (47.8 MB) opens with 1.0 MB, 183 KB compressed; one of 13 MB, nearly all plugin requests, with 33 KB compressed; launches of 0.3 to 1.7 MB with 15 to 77 KB. The two turns whose closing time differed in the study were opened by an answer to MAWS's own question: cut, it was read as the person's message. No dropped piece was involved.
- 2026-12-27: delivery 2 built, switched off ([report](2026-12-24-rw5-reader-report.md), with what each reader of the transcript does). Rows are drawn from the last event whose content has not come on, and only a call or its result stands as a cut row; a message too large for a page is read by itself. RW4 built the ready mark on the stream; the reader takes it with delivery 3's subscription, and over today's read the end of the first read is what it was.
- 2026-12-27: delivery 3 built, and the capability listed ([report](2026-12-24-rw5-opening-report.md), with the measurements, the bounds, and the rule for whoever reads a launch in the window). The whole part stays 128 KB: 64 KB saves 25 ms on the impaired link and 256 KB costs 185, and neither changes that the newest work of four in nine real launches draws less than half a pane. Reading the running turn's content with the open is delivery 4's first step.
- 2026-12-28: delivery 4 built ([report](2026-12-24-rw5-back-report.md), with who keeps what and for how long, the measurements, and what a saved copy needs). Its first part landed as #1330: the newest content is asked with the opening. Main keeps other machines' sessions; this Mac's come from the window and the engine host, and the reader's place is kept for all of them.
- 2026-12-29: delivery 5 built, the encrypted saved copy of sessions on other machines ([report](2026-12-29-rw5-saved-report.md), with what a copy holds field by field, when it is written, shown and taken away, and the measurements). It follows the owner's first decision under "Trust and late delivery" in the parent.

## Outcomes & Retrospective

**Delivery 5, the saved copy (2026-12-29).** After a start the recent conversation with a session on another machine is there in about 0.3 s from the window's first frame, whether that machine is awake or not; before, it took 0.55 s with the machine there and never came with it away. A session of this Mac's own takes 0.4 s. The parent hoped for 0.1 s once the window is ready; no tab does that today, and the time is the window's own start.

- The copy is a transcript of its own that names no session, and is let go whole once the machine's own is there. Delivery 4's faults came from readers that took a kept view for the present; with nothing to read, that kind did not come back.
- What a copy may hold is easy to get wrong at the edges of a message, not in the tools. An approval quotes the call it allows, a relay carries another session's words, and a paste looks like typing. The readers that draw those rows already knew the person's own part; the copy asks them.
- The moment of the change needed a look at every frame. Tests of each part passed while the place was lost, the view that takes over was still loading, and the cards pushed the text aside.

**Delivery 4, coming back (2026-12-28).** Acceptance 7 holds: the last tab's close ends the subscription, and a tab that comes back draws what was kept and goes on from the cursor. On a slow route what the window no longer had is on screen in about 0.1 s, where it took 0.3 s, and current in 0.3 s. Acceptance 4 and 5 hold for a return as for an opening: nothing is offered before the ready mark, and a relaunch, `/clear` or a lost cursor gives a fresh view, checked in tests that play both. Acceptance 6 holds: a session of a host without light openings opens as before, checked against a build of master.

- Four reviews found most of their faults in one place, the moment between a kept view and its machine's first word: each part of the window that reads something of its own (the side card, a transcript read beside the opening, the task list) had to be told that nobody vouches for it yet. One field on RW4's view, read by all, was the right cure; the places that did not read it were the faults.
- "In the place it was left" was the harder half. A row's position changes with every row measured above it, some rows change their id when a session is read again, and a long gap hides rows for a moment. The place is a row that keeps its id, held until the reader moves. Master brought a scrolled-up reader back to a neighbouring row about half the time, and nobody had measured it.

**Delivery 3, one opening (2026-12-27).** An app session's latest work is on screen in 0.2 s on this Mac, 0.3 to 0.4 s on a quick route and 0.5 s on a slow one, at 3 MB of any kind, where it took up to 34 s ([the measurements](2026-12-24-rw5-opening-report.md#measured)). Acceptance 1 holds, at the edge of the target in two cells. Acceptance 2 holds between launches of 3 MB of every kind and not at 30 MB, which takes 0.7 to 2.1 s; the design session ruled that good enough to land. Acceptance 4, 5 and 6 hold in tests that play made-up launches through the front and a real link, with cuts, relaunches, `/clear` and an older engine host in between at points drawn at random, and in the cross-build gate, whose other side is a build of master.

- One place in the session's stream made the two guards of delivery 2 unnecessary, as hoped. The mistakes moved to the readers: most of the panel's 24 findings came from readers in the window that heard live events and not what a lost link had held back. One seam that asks each reader both questions, and that nothing may go around, fixed them together.
- What a person can read at first paint is not a matter of bytes. The newest 128 KB can be one line of calls. Measure rows, not weight, before a bound is chosen.

**Delivery 2, the reader (2026-12-27).** Acceptance 3 holds for the reader over generated launches whose content comes in any order between live events: the rows drawn equal the whole launch's, and with all content held so do every row and the state. Acceptance 5 holds for a relaunch, `/clear`, a rewind and a failed read; a cut link is delivery 3's, since nothing here streams an opening.

- Keeping the structure whole paid off: what runs, what waits and the agents came out right without a rule of their own. What went wrong was at the edge of what is drawn: a run of calls whose first part is missing, and one row that the transcript has in two turns.
- The most serious mistake was between the opening and the live stream, not in the light form: events that streamed while the opening was made were applied twice. Delivery 3's one stream should make that impossible rather than guard against it.

## Open questions

- A tab counts as open in every pane and space, seen or not. Whether a hidden one should let its host park after a while.
- Which other readers of whole launches (the unread preview, the side card's delivery check, launch setup) should take light events.
- Terminal sessions: whether a smaller first snapshot is worth a sminos change. The evidence so far says it matters only on slow links.
