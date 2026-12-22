# Tabs that belong to a session

A session has its own space: a main area and a right sidebar, each with tabs. Whatever is open there belongs to that session. Going to another session shows that session's space, and coming back shows the first one as it was left. Any tab moves between the main area and the right sidebar while it runs, the session's own chat included. Another session can be opened as a tab beside the work it concerns, to read and answer it there.

To see it working: start a test run in session A's terminal, drag that terminal from the right sidebar into the main tabs, go to session E and back. The terminal is in the main area, still counting, and E never showed it.

The approved drawing is [the clickable mockup](../../../mockups/session-tabs.html). It settles behavior and arrangement. The app's own components, tokens and sizes settle the look.

**Owner's rulings (2026-12-22).** Tabs are "relative to each sessions only"; "allow right sidebars to be able to be moved to main space as a tab … both the state of main tab and right sidebar tab is relative to each thread"; the chat can move too; another session's tab shows that session's chat only, and can be answered; "claude threads can exist flexibly, tab-space are relative to sessions"; sessions are switched from the sidebar and by shortcuts. "Build it." This reverses the one strip of 2026-11-12 (U13's O-01, charter §5.2). Record it, with the changes to D-8 and D-10 below, as a dated entry in the charter's Decision Log.

## Progress

- [x] (2026-12-22) Mockup approved by the owner.
- [x] (2026-12-22) Architectural review of this document: the two places are sound, the shown strip is not a safe authority for lifetime. Eight findings, all folded in.
- [x] (2026-12-22) M1 — the move, proved apart from the shell: a running terminal, a page with typed text and an editor moved three times with one mount and nothing lost but the scroll position, which the move now carries.
- [x] (2026-12-22) M2 — a space per session, with the move in it.
- [x] (2026-12-22) M3 — another session as a tab; moving between sessions.
- [x] (2026-12-23) Review with one wave of fixes (42 findings, two logged), checks on GitHub, pictures.

## Words

- **Space**: what one session shows: its main area, its right sidebar, which tab is in front in each, the split, the sidebar's lower group, its width and whether it is open.
- **Place**: main area or right sidebar.
- **Own chat**: the session's conversation in its own space. **Guest**: another session's conversation as a tab.
- **Home space**: what is shown when no session is.
- **Retained**: every space kept, shown or not, with every pin. **Shown**: the one space on screen. **Focused**: the one view that has the keyboard. These are three different questions, and code that today asks “the strip” has to be told which it means.

## Binding

1. **One tab, one live instance.** A tab has one identity within its space and one place at a time. A move changes the place and nothing else. The terminal's process, scrollback and selection, a browser page (no reload), an unsaved file, a composer draft and a scroll position all survive it. A move is never a close followed by an open: it asks no close question and leaves no entry for Reopen closed tab. Every tool that opens in the right sidebar today can move, whether or not it had a main form before. 

   What keeps a tab's work alive is that some retained space or pin holds it, never that it is shown, recent, or in “the strip”. The viewer store, the artifact registry and the panel host each drop what the strip and side lists no longer name, dirty files and shells included, so all three have to ask the retained spaces, with no moment during a move in which nothing holds the tab.

   A tab's identity names its space; a file or artifact it shows is named apart from that. The same file can be open in two spaces, and moving, closing, reopening or repairing one of them never touches the other. The hand-over of editor state that files and artifacts have today stays; its placement rules, which drop the file's view in every session and may ask another editor to close, do not.
2. **A space is the session's.** Nothing done in one session's space changes another's, except a tool the person asked to show in every session (today's pin, D-10, which now also records its place). A session with no saved space shows its chat alone in the main area. Before a space is dropped, what is unsaved in it is asked about, or moved to the home space where the removal cannot be refused.
3. **The own chat is always present once and cannot be closed.** The main area is never empty while the space has a tab. When its last tab leaves or closes, the chat comes to it. When the chat is what left, the tab that was in front on the right comes. A chat with nothing else open cannot leave the main area, and the menu says so.
4. **A guest is the live conversation, not a copy.** It has the same draft, queue, requests and reading position as in its own space. It shows no tabs of its own. Its header names the session and its project and has "Go to session". A session is in a given space at most once. Seeing a guest counts as looking at it, by the attention rules' own definition of a look; its being a tab somewhere out of sight does not. A conversation has one live message box across its own space, guests, the side thread and the floating chat. Keys that act on a conversation (stop, answer, approve, send) go to the focused view's conversation, never to the space's owner because it is the owner. With the focus in neither, a key that would answer or stop something does nothing when two conversations are in view.
5. **Going to a session goes to its space.** The sidebar, Overview, a notification, the palette, a link to a session and Back/Forward all do. Only an explicit act opens a session as a guest: a drag into a tab row or area, its menu's "Open here", the "+" menu, or ⌘-click. The sidebar marks the session whose space is shown, never a guest. A plain visit shows the space as it was left. A visit for something in particular (a notification, Show waiting, a link to a message) also uncovers that thing where the chat is, opening the right sidebar if it is there, without moving the chat or making a second one. The sidebar row of a session that asks something (a question, a permission, a plan) is such a visit; the row of one that finished, failed or has something new to read is a plain one (settled 2026-12-22).
6. **An act on a session's tools lands in that session's space.** When an agent, a mod or a command opens a pane for session B while A is shown, it opens in B's space and does not bring B forward. Today it does switch (the host's activation and the terminal's selection both open the target session), so this changes X5's activation rule: record it. It holds for tools shown in every session too: a request for B through a pinned Tasks or Review changes nothing A shows, and applies when B is shown. The tools of a guest act on the guest's session, never on the host's.
7. **The other MAWS stays usable, and its data survives.** The owner goes back and forth between this build and the installed one over the same `layout.json`. The installed build rejects a `main.tabs` it cannot read and overwrites it. So `main.tabs` stays a value that build reads (version 3): a projection of the shown space and the recently shown sessions, in tab kinds it knows. The spaces are stored under keys of their own, which that build must be shown to leave alone, by a test against its own reader and writer. The spaces are complete by themselves (places, tool parameters, order), and depend on no key the older build repairs or filters. This build remembers the last projection it wrote, so at the return it can tell a tab the person really opened in the older build, which joins its session's space, from its own projection coming back, which adds nothing. An interrupted write leaves the last complete state. A value this build cannot read costs that one space, never the others.
8. **First start.** Each tab in today's strip goes to the space of the session it belongs to, and keeps its order, pin and front tab. A tab of no session goes to the space that was in front. The right sidebar's stored state is already per session and is kept. No tab is dropped, and no notice is needed.
9. **Cost.** Going to a session is not slower than selecting its tab is today, and an unshown space keeps no more mounted than an unshown tab does today. A window that has visited fifty sessions does not follow fifty transcripts: what counts as open for the engine host's interest and for the inactive sweep (`src/main/layout/open-session-tabs.ts`) is what the shown space holds and the eight sessions shown last. A terminal or a page that is running is unaffected by that count.

## The rest of the behavior

- New tools open in the right sidebar of the shown session, and the shortcut icons and ⌘J, ⇧⌘D, ⇧⌘F first bring forward a tab that is already open in either place. With the right sidebar closed, those icons and the summary cards stand where they stand today.
- A move is made by dragging between rows (a line marks the spot), by dropping on the other area, or from the tab's menu: "Move to main space", "Move to right sidebar", "Show in every session", "Close". With the right sidebar closed, a drag shows a target at the right edge. Every move can be made from the keyboard through the menu, and keeps the keyboard on the moved tab.
- The main split (D-8, ⌘\\), the sidebar's lower group and the floating chat stay as they are, now per space.
- The chat's tab reads the session's title with its status mark. In a tight row, tools behind the front one show their icon alone, with their name as a tooltip and accessible name. Two tabs of one tool are numbered.
- ⌃Tab and ⌃⇧Tab hold a list of recently shown sessions, newest first, and going there happens on release; Escape cancels. The tabs of the focused place are stepped with the chords the strip already has (⌥⌘] and ⌥⌘[), and ⌘1–9 select main tabs. Back and Forward (⌘[ ⌘]) step through the spaces and pages shown.
- ⌘W closes the front tab of the focused place. On an own chat it goes back to the session shown before; an unstarted chat with nothing in it, and nothing beside it, is discarded as today. This, and going to a space in place of today's replacing the front tab, supersede I2 and X14's replacement rule: record it. ⇧⌘T reopens the last tab closed in this space, where it was.
- A new chat is a space from the start, with its unstarted chat in it, and keeps that space when it begins. An unstarted chat with a draft, or with any other tab, is always reachable: it has a row in the sidebar's Working section, titled by its draft, until it is sent or discarded. Nothing discards it automatically; only a chat with nothing in it and nothing beside it goes by itself.
- Archiving or completing a session keeps its space for its return. A restart keeps it too (2026-12-23): the start's list of sessions leaves archived ones out, so the window opens with the space of a session no list names, the session is then asked for by itself, and its space goes only when its machine says it does not have it. No answer, or a failed one, is not that. Deleting the conversation or removing the session drops it, and its guest tabs in other spaces with it, choosing the next front tab as a close does.
- An archived session's space is kept as it was, but does not keep running what nobody can see (added 2026-12-22, after the approval). Once Undo is no longer offered, a terminal with nothing running in it ends and a web page is let go (but not one that was typed into or is playing sound), both with their tabs, places and order kept; on return the terminal starts again in its folder and the page loads its address, as after a restart. A terminal with a command running is left running. A completed or snoozed session keeps what runs.
- A mod's pane keeps its tab when its session's process ends, by a stop, an idle stop, a crash or a restart of the app, in either place and in a space that is not shown. The tab goes when the engine, awake again, no longer has the pane, or when the person closes it (the owner, 2026-12-22: a mod's drawing stays on screen while its session rests, and a press on it wakes the session). The kept drawing and the wake are built apart from this, in `engine-surface/`; until then such a tab says that it shows again when the session runs.
- Windows narrower than two areas allow keep today's sheet for the right sidebar.
- Files, artifacts and channels opened with no session shown belong to the home space.

## Direction, not binding

`stores/layout-model.ts` holds one `Strip` of pure transitions; a strip per space, with the shown one selected, keeps most of it. The panel host already keeps tool instances outside React (`panel/host.ts`), which is what a move needs. The risk is the two owners of tab identity (`TabRef` in main, `PanelTabRef` on the right): a main tab that names a panel instance is a smaller step than a new union, but prefer whichever leaves one place that says where a tab is, so that no pair of writes can lose or double it. About eighty renderer files read the strip through the model's helpers; readers that draw the shown space need little change, but every reader that decides what may be dropped, closed or followed has to be found and moved to the retained spaces first (see Words). `shell/transfer.ts` states the rules moves already obey; its artifact hand-over and the browser cover during a drag have to keep working. Terminal and browser views are native or canvas-like and must be re-parented, not remounted; a probe of those two first will tell whether the design holds.

## Acceptance

1. A terminal printing a counter, moved right → main → right by drag and once by menu, misses no line and keeps its process. A page with typed text and a set scroll does the same without a reload. So does an unsaved file, and each remaining tool of the "+" menu moves and works in both places. A file with unsaved changes and an artifact being edited, in either place, survive going to nine other sessions and back. Removing their session does not lose them.
2. A holds chat and terminal in main, review on the right. E holds a page in main, its chat on the right. Going A → E → A → E shows each as it was, front tabs and widths included, and again after a restart. The same file open in A and E is moved and closed in A with E's unchanged.
3. The main area is never empty, for each way its last tab can leave (moved, closed, session removed, tool closing itself), and the own chat has no way to close.
4. B is opened in A by drag, by menu, by "+" and by ⌘-click. A draft typed there is in B's own space, a reply sends to B, and a permission asked in B is answered there. B's needs-attention state changes as if B itself had been looked at. "Go to session" shows B's space. With A and B both asking and both in view, each key reaches the focused one only; a hidden guest registers no look.
5. An agent in B opening a browser pane while A is shown changes nothing in A, and the pane is in B's space. The same through a Tasks and a Review tab shown in every session. A notification about B's question, with B's chat in its closed right sidebar, shows the question.
6. The installed build's reader opens a layout written by this build with usable tabs; after a main tab and a side file have been opened and written there, this build comes back with every space, its parameters and those two tabs in their sessions, and nothing doubled or returned from the dead. It holds a second time round, and after a write cut short.
7. A layout written by today's build with several sessions, files, an artifact and a split comes up with every tab in its session's space. Two unsent drafts and a blank chat with a terminal are there and reachable after the first start and after a restart.
8. A terminal set to show in every session is seen in each space, in the place it was given, as one process.
9. ⌃Tab reaches the last shown session in one press and release; Back and Forward walk the spaces.
10. Both themes, about 1440 and 900 wide: matches the mockup's arrangement; no clipped row, no overlap with the sidebar or cards; keyboard and screen-reader names on every tab, menu and drop action.

**Review.** One architectural read of this document, then `doperpowers:review-code` at xhigh on the branch and one round of fixes.

## Plan of Work

**M1 — the move, proved apart from the shell.** A probe that moves a live terminal, a browser page and an unsaved editor between two containers and shows that nothing restarts, reloads or is lost. It settles how a tab names a tool instance and who holds it. Nothing of it is stored, and the shell's strip does not take moved tools yet: that strip replaces its front tab on a plain click, which would put a running tool at risk.

**M2 — a space per session, with the move in it.** Retained ownership first (what may be dropped asks every space), then the stored form with the projection for the older build, the first start, navigation, close and reopen, pins with places, drafts' rows, the interest rule, and then the moves by drag, menu and keyboard; items 1 to 3 and 5 to 8.

**M3 — another session as a tab, and moving between sessions.** Guests, their ways in, the recent-session list, Back and Forward, the visual pass; items 4, 9, 10.

## Concrete Steps

Work in `.claude/worktrees/ux-session-tabs`, on `ux-session-tabs`, which starts from `ux-attention`; merge that branch as it moves. The Mac runs one heavy process at a time across all MAWS work (`mkdir /tmp/maws-ux-heavy.lock` before, `rmdir` after): single test files with `--maxWorkers=1`, one app run. Types, lint, the whole unit suite, probes and the wide e2e groups run on GitHub through `scripts/ci-gate.sh "$PWD" --gates … --lane hosted`; read the run, not the wrapper's exit code. App runs use a throwaway profile and home, hidden and unfocused, never `~/Library/Application Support/MAWS` or `~/.claude`, and never touch an installed or staging MAWS.

## Outcomes & Retrospective

Every session has its own space: its chat, its tools and other sessions as tabs, in the main area and the right sidebar, each as it was left. A tab goes between the two places by drag, menu or key with one live body, so a terminal, a page and an unsaved file go over as they are. The build before this one reads the file this one leaves, and the other way round. What works against each acceptance item, what was not checked and what the owner might reverse is in the [report](2026-12-22-session-tabs-report.md); what was left has its rows of 2026-12-22 in `docs/tech-debt-tracker.md`.

Not yet done: a first start over a copy of the owner's own profile, and the keyboard and screen reader tried by a person.

What the work taught:

- Moving was the small part. A body drawn into an element of its own, which the two places pass between them, settled it in the first milestone. Most of the review's serious faults were about lifetime: what may let go of a tool, a file or a terminal that no place on screen shows. Each such act has to ask every space, and one that a person made asks them first.
- "Shown" stopped being one question. Which conversation is in view, which has the keyboard, whose space a tab stands in and whom an act is for were one answer while a window had one strip, and code written then read whichever was near. They now have one place each to ask (`session/in-view.ts`, `stores/spaces.ts`).
- Two builds that take turns on one file need more than a reader for the older form: each has to tell what the other changed from what it merely left. A failed read is not an empty layout, and writing before the answer came was the way to lose one.
- The cheapest new kind of tab is a registered tool: both places, the moves, the "+" menu, the stored form and what the older build reads come with it. One that is not a tool adds a member to the stored tab, its name and icon and a body in `main/TabBody.tsx`, and has to say what an older build finds in its place.
