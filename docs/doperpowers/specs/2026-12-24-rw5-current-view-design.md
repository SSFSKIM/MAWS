# The current view of an app session

> **Parent:** RW5 of [One workstation across machines](2026-12-20-remote-workstation-design.md), the view half of contract X4. **Status:** DRAFT, not chosen and not approved. RW3's baseline is read first, and the owner decides, since this changes how every app session opens. **Evidence:** [the open study](../ledgers/2026-12-24-rw4-open-study.md).

## Purpose

Opening an app session should cost the same whether its agent has worked for a minute or a week. Today the cost grows with the launch: every open carries everything since the process started, three times over for a remote session, and rebuilds it from disk once the host's memory no longer holds it. The person sees one screen of it.

**What changes for the person.** The latest work, what is running, and what waits for them are drawn after one exchange with the host. Earlier work arrives behind it, and scrolling up works as it does now.

## Design

### One opening instead of three reads

Opening a session is one subscription. Its answer carries, in this order: the state parts it already carries (status, queue, waiting requests, catalogue), then the **window**, then live events from the window's end. The same stream makes the window and what follows it, so nothing falls between them and nothing is sent twice.

Main holds that view for the machine's session. The renderer's transcript and agents panel read it from main; neither asks the host for the launch. A local session uses the same window from the engine host, so there is one path to keep right.

*Weighed:* bounding `session.events` alone. It is smaller, but it leaves the subscription's replay of the whole launch and a second exchange.

### The window

The newest whole journal rows that fit a byte budget, 128 KB to start, plus the events before them that are **still open**:

- the running turn and its prompt, and prompts not yet begun;
- calls without a result, running hooks, and running tasks with their latest progress;
- unanswered requests;
- the latest value of each fact that is replaced whole (the session's start, a plugin's status line).

**[proposed as binding]** They are the original events with their own ids, not a new summary. The reader needs no new vocabulary, an older page that later contains one simply takes its place, and a client cannot be told something the journal does not say. The host keeps the open set as events pass, so an answer costs the window and not the launch.

Some events never belong in a window: requests to the plugin surface, whose time is past, and the deltas of a finished block except the first. They also stop taking room in the host's memory, where they now push real history out.

A single row over the budget is sent alone when it is the newest, up to the channel's bound; past it, today's "too large" bar stands. Sending the head of a large result and the rest on demand is a later step. It needs a new event field, and it matters mostly for images.

A rewind whose target lies before the window starts the window at the rewind, because everything between is abandoned.

### Saying what is not there

The window starts mid-turn more often than not. So the reader is told where the hole is, and draws "Loading earlier work" between the prompt and the first row it holds. A turn's summary line does not show a total until the turn is whole.

After the first paint the client asks for the pages before the window, at background priority, until the running turn is whole or 1 MB is held. Anything earlier waits for a scroll or a search.

### Earlier pages

Pages before the window come from the same launch, by position (`launch`, `seq`), from memory or from the journal starting at its nearest checkpoint. At the launch's first row they continue into the transcript through the cursor that exists today. A relaunch or a rebind loses the cursor, and the view starts over from a new window, as now.

*Weighed:* paging from the transcript file straight away. It needs no journal read, but approvals, answered questions and deliveries live only in the journal, so scrolling up would drop rows the live session had shown.

### The agents panel

Running tasks are in the window and the status; finished ones come from the sidecar files the panel already reads. What neither holds (the usage and outcome of a task finished earlier in this launch) is asked for only while the panel is open, as a read of task events alone.

### Coming back to a session

Leaving a tab closes the subscription, as now, so nothing keeps a host awake. Main keeps the rows it held and their cursor in memory, for a bounded number of sessions. Coming back draws them at once as last known and resubscribes from the cursor. If more than a window has passed, the host answers with a new window instead of a long replay. This holds for terminal sessions too, whose plane already replays from a cursor.

What is kept follows the owner's cache ruling: this is memory only, and it goes at sign-out, loss of access or a change of owner.

### States a view can be in

*Unknown* (nothing held), *last known* (rows held, no live continuation), *catching up* (a window or replay on its way), *current* (the window is whole and its stream is live). A connected machine is none of these. Actions need *current*. The rules are the parent's "Authority versus availability"; the place that states them is [RW4's](2026-12-24-rw4-remote-runtime-design.md).

### Older machines

A host that supports this lists a capability, `rl2.window`. Without it on either side the open is today's: whole launch, parallel reads. Nothing in an old answer is read as a window.

## Acceptance

1. The five baseline journeys, matched against RW3: `cold-long` for an app session reaches the parent's target on both routes, and no other journey is slower beyond noise.
2. Launches of 0.3, 3 and 30 MB open within 20% of each other, direct and relay, on the quick and the impaired profile; bytes sent before the first paint stay within the budget plus the carried events.
3. For any launch and any cut, the window and its pages reduce to exactly what the whole launch reduces to. Before the pages arrive, the running turn, running calls and waiting requests are already right. Checked over generated launches, and once over real journals kept private.
4. Events written while the window is read are drawn once each; so is a request answered on another device meanwhile.
5. A relaunch, rewind, `/clear`, lost link and host restart during an open or a page end in one correct view, or in an explicit gap.
6. An old client with a new host, and the reverse, open as today.
7. Leaving a session lets its host park on time while its rows are still kept here.

## Open questions

- Does the baseline show opening as the largest wait? If switching or reconnecting is worse, "Coming back to a session" goes first; it does not depend on the window.
- The budget: 128 KB is about 10 ms at 100 Mbit/s and 100 ms at 10 Mbit/s, but often holds only a few recent calls. Measure 64, 128 and 256 KB on the impaired profile, by what a person can read at first paint.
- How long a page from the journal takes behind a busy engine host, and whether the open set must survive the host's own restart or be rebuilt by its journal fold.
- Which other readers of whole launches (the unread preview, the side card's delivery check, launch setup) should take a window or a filtered read.
- Terminal sessions: whether a smaller first snapshot is worth a sminos change. The evidence so far says it matters only on slow links.
