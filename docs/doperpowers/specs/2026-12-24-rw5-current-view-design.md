# The current view of an app session

> **Parent:** RW5 of [One workstation across machines](2026-12-20-remote-workstation-design.md), the view half of contract X4. **Status:** approved by the owner on 2026-12-26 ("Yes, everywhere": sessions on this Mac and on other machines) as of `0207a4817d`. One architectural review was folded in before; what it changed is read once more before building. **Evidence:** [the open study](../ledgers/2026-12-24-rw4-open-study.md). The [baseline](../ledgers/2026-12-26-rw3-small-baseline.md) does not price it: its sessions are short.

## Purpose

Opening an app session should cost the same whether its agent has worked for a minute or a week. Today the cost grows with the launch: every open carries everything since the process started, three times over for a remote session, and rebuilds it from disk once the host's memory no longer holds it. The person sees one screen of it.

**What changes for the person.** The latest work, what is running, and what waits for them are drawn after one exchange with the host. Earlier work arrives behind it, and scrolling up works as it does now.

**Scope.** Sessions whose agent process is running and is MAWS's own. A session read from its transcript (stopped and released, or held by a terminal) already opens by its newest page and keeps that path; when a launch starts, its view starts over from a window, as now.

## Design

### One opening instead of three reads

Opening a session is one subscription. Its answer carries the session's record, its state (status, queue, waiting requests, catalogue), what is **outstanding**, the **window** of rows with the app's own rows among them (side threads), and then live events. Today the record is fetched before the subscription and the rest beside it.

**[proposed as binding]** All of it is true at one point in the session, which the answer names. The view is shown as current, and its cursor is kept, only from that point: a connection that drops between two parts of the answer starts the opening again. A part the host could not read is sent as unknown, not left out.

Main holds that view for the machine's session. The renderer's transcript and agents panel read it from main; neither asks the host for the launch. A local session uses the same opening from the engine host, so there is one path to keep right.

*Weighed:* bounding `session.events` alone. It is smaller, but it leaves the subscription's replay of the whole launch and a second exchange.

### What is outstanding

A window that starts mid-launch cannot say what is still going on, because that may have begun long before. So the host says it: a small record, kept as events pass, of everything **a later event may still name**.

- a turn whose end has not been reported, also one already interrupted;
- a task still running, also when the call that started it has returned;
- a question still open, also when the agent went on;
- a call without a result, a running hook, a block still being written with its text so far;
- the latest value of each fact that is replaced whole (a plugin's status line).

Each entry has its original id, its owner's, and enough to draw one row, within a bound for each and for all.

**[proposed as binding]** What is current comes from this record, never from what the held rows seem to say. An event that names something the view does not hold goes to that entry, or waits aside; it never falls to whatever happens to be current. As earlier pages arrive, their rows take the entries' place.

*Weighed:* sending the original events that are still open, with no new vocabulary. It was this draft's first choice, and the review broke it. When a turn is interrupted and the next one starts, the first one's end arrives late; without its turn in view, today's reader closes the turn that is running. The set of events that prevents every such case has no rule but a list. *Also weighed:* the host sending finished rows instead of events. It is the smallest answer and the most exact, but it moves the whole transcript model across a version boundary.

### The window

The newest whole journal rows that fit a byte budget, 128 KB to start. A row comes with the call it belongs to.

A large result travels as its head and its size, and the rest is asked for when the person opens it. This belongs to the first version: results reach 1.3 MB, and one of them alone would fill the budget and show nothing readable.

Left out of a window: requests to the plugin surface, whose time is past, and the pieces of a text block whose finished text is in the window. An interrupted block has no finished text, so its pieces stay. The host's memory keeps its complete replay for older readers.

### Saying what is not there

The window starts mid-turn more often than not. So the reader is told where the hole is, and draws "Loading earlier work" between the prompt and the first row it holds. A turn's summary line does not show a total until the turn is whole.

After the first paint the client asks for the pages before the window, at background priority, until the running turn is whole or 1 MB is held. Anything earlier waits for a scroll or a search.

### Earlier pages

Pages before the window come from the same launch, by position, from memory or from the journal starting at its nearest checkpoint. At the launch's first row they continue into the transcript through the cursor that exists today.

A page belongs to one launch, one conversation and one branch of it. A relaunch or `/clear` starts the view over from a new window, and a page asked for before it is dropped. After a rewind, rows the person went back over are marked as abandoned by the host on every page, so they stay folded even before the message they went back to has been loaded.

*Weighed:* paging from the transcript file straight away. It needs no journal read, but approvals, answered questions and deliveries live only in the journal, so scrolling up would drop rows the live session had shown.

### The agents panel

Running agents and tasks are in the outstanding record. For those finished earlier in the launch, the panel asks the host for its summary while it is open. A filter of task events would not do: their names, output files and reports come from other events. The summary is of a named point and replaces what the panel holds.

### Coming back to a session

Switching between open tabs keeps an app session's stream, today and here. This is about the views that have none: a terminal session's tab once left, an app session whose last tab was closed, and any view after a lost link.

Main keeps the rows it held and their cursor in memory, for a bounded number of sessions. Coming back draws them at once as last known and resubscribes from the cursor. If more than a window has passed, the host answers with a new window instead of a long replay. What is kept follows the owner's cache ruling: memory only, and gone at sign-out, loss of access or a change of owner.

### States a view can be in

*Unknown* (nothing held), *last known* (rows held, no live continuation), *catching up* (an opening or replay on its way), *current* (past the point its answer named, with a live stream). A connected machine is none of these. Actions need *current*. The rules are the parent's "Authority versus availability"; the place that states them is [RW4's](2026-12-24-rw4-remote-runtime-design.md).

### Older versions

The opening is used only where the client, the machine's service and that machine's engine host all list it; an engine host can be older than the service in front of it. Otherwise the open is today's: whole launch, parallel reads. Nothing in an old answer is read as a window.

## Acceptance

1. A long launch open on the paired rig reaches the parent's target on both routes, by the frame in the page and with earlier pages held back: the latest work readable, the controls right. No journey of the baseline is slower beyond noise.
2. Launches of 0.3, 3 and 30 MB open within 20% of each other, direct and relay, on the quick and the impaired profile. All bytes before the first paint are counted, the outstanding record included. One case ends in an oversized result and one has many tasks running.
3. For any launch, any cut, **after every later event and every page**: the running turn, running tasks, open questions and waiting requests are what the whole launch gives, and once all pages are held so is every row. Checked over generated launches that include late ends, tasks and questions that outlive their call, interrupted blocks and rewinds; and once over real journals kept private.
4. The link cut between any two parts of the answer loses and repeats nothing. A request answered on another device during the opening is never offered as open.
5. A relaunch, rewind, `/clear`, lost link and host restart during an open or a page end in one correct view, or in an explicit gap. Nothing abandoned shows as part of the conversation at any step.
6. Each mix of an old and a new client, service and engine host opens as today.
7. Closing a session's last tab lets its host park on time while its rows are still kept here; opening it again draws them and continues from the cursor.

## Open questions

- The budget: 128 KB is about 10 ms at 100 Mbit/s and 100 ms at 10 Mbit/s, but often holds only a few recent calls. Measure 64, 128 and 256 KB on the impaired profile, by what a person can read at first paint.
- How long a page from the journal takes behind a busy engine host, and whether the outstanding record must survive the host's own restart or be rebuilt by its journal fold.
- A tab counts as open in every pane and space, seen or not. Whether a hidden one should let its host park after a while.
- Which other readers of whole launches (the unread preview, the side card's delivery check, launch setup) should take a window or a filtered read.
- Terminal sessions: whether a smaller first snapshot is worth a sminos change. The evidence so far says it matters only on slow links.
