# Tabs that belong to a session

A session has its own space: a main area and a right sidebar, each with tabs. Whatever is open there belongs to that session. Going to another session shows that session's space, and coming back shows the first one as it was left. Any tab moves between the main area and the right sidebar while it runs, the session's own chat included. Another session can be opened as a tab beside the work it concerns, to read and answer it there.

To see it working: start a test run in session A's terminal, drag that terminal from the right sidebar into the main tabs, go to session E and back. The terminal is in the main area, still counting, and E never showed it.

The approved drawing is [the clickable mockup](../../../mockups/session-tabs.html). It settles behavior and arrangement. The app's own components, tokens and sizes settle the look.

**Owner's rulings (2026-12-22).** Tabs are "relative to each sessions only"; "allow right sidebars to be able to be moved to main space as a tab … both the state of main tab and right sidebar tab is relative to each thread"; the chat can move too; another session's tab shows that session's chat only, and can be answered; "claude threads can exist flexibly, tab-space are relative to sessions"; sessions are switched from the sidebar and by shortcuts. "Build it." This reverses the one strip of 2026-11-12 (U13's O-01, charter §5.2). Record it, with the changes to D-8 and D-10 below, as a dated entry in the charter's Decision Log.

## Progress

- [x] (2026-12-22) Mockup approved by the owner.
- [ ] Architectural review of this document.
- [ ] M1 — one tab, two places.
- [ ] M2 — a space per session.
- [ ] M3 — another session as a tab; moving between sessions.
- [ ] Review, checks on GitHub, pictures.

## Words

- **Space**: what one session shows: its main area, its right sidebar, which tab is in front in each, the split, the sidebar's lower group, its width and whether it is open.
- **Place**: main area or right sidebar.
- **Own chat**: the session's conversation in its own space. **Guest**: another session's conversation as a tab.
- **Home space**: what is shown when no session is.

## Binding

1. **One tab, one live instance.** A tab has one identity within its space and one place at a time. A move changes the place and nothing else. The terminal's process, scrollback and selection, a browser page (no reload), an unsaved file, a composer draft and a scroll position all survive it. A move is never a close followed by an open: it asks no close question and leaves no entry for Reopen closed tab. Every tool that opens in the right sidebar today can move, whether or not it had a main form before. Files and artifacts keep the hand-over they already have.
2. **A space is the session's.** Nothing done in one session's space changes another's, except a tool the person asked to show in every session (today's pin, D-10, which now also records its place). A session with no saved space shows its chat alone in the main area.
3. **The own chat is always present once and cannot be closed.** The main area is never empty while the space has a tab. When its last tab leaves or closes, the chat comes to it. When the chat is what left, the tab that was in front on the right comes. A chat with nothing else open cannot leave the main area, and the menu says so.
4. **A guest is the live conversation, not a copy.** It has the same draft, queue, requests and reading position as in its own space. It shows no tabs of its own. Its header names the session and its project and has "Go to session". A session is in a given space at most once. Seeing a guest counts as looking at it, by the attention rules' own definition of a look; its being a tab somewhere out of sight does not.
5. **Going to a session goes to its space.** The sidebar, Overview, a notification, the palette, a link to a session and Back/Forward all do. Only an explicit act opens a session as a guest: a drag into a tab row or area, its menu's "Open here", the "+" menu, or ⌘-click. The sidebar marks the session whose space is shown, never a guest.
6. **An act on a session's tools lands in that session's space.** When an agent, a mod or a command opens a pane for session B while A is shown, it opens in B's space and does not bring B forward, as the present rules for agents already require. The tools of a guest act on the guest's session, never on the host's.
7. **The other MAWS stays usable, and its data survives.** The owner goes back and forth between this build and the installed one over the same `layout.json`. The installed build rejects a `main.tabs` it cannot read and overwrites it. So `main.tabs` stays a value that build reads (version 3): a projection of the shown space and the recently shown sessions, in tab kinds it knows. The spaces are stored under keys of their own, which that build must be shown to leave alone, by a test against its own reader and writer. A tab opened in the older build while this one was away is not lost at the return. A value this build cannot read costs that one space, never the others.
8. **First start.** Each tab in today's strip goes to the space of the session it belongs to, and keeps its order, pin and front tab. A tab of no session goes to the space that was in front. The right sidebar's stored state is already per session and is kept. No tab is dropped, and no notice is needed.
9. **Cost.** Going to a session is not slower than selecting its tab is today, and an unshown space keeps no more mounted than an unshown tab does today. A window that has visited fifty sessions does not follow fifty transcripts: what counts as open for the engine host's interest and for the inactive sweep (`src/main/layout/open-session-tabs.ts`) is what the shown space holds and the eight sessions shown last. A terminal or a page that is running is unaffected by that count.

## The rest of the behavior

- New tools open in the right sidebar of the shown session, and the shortcut icons and ⌘J, ⇧⌘D, ⇧⌘F first bring forward a tab that is already open in either place. With the right sidebar closed, those icons and the summary cards stand where they stand today.
- A move is made by dragging between rows (a line marks the spot), by dropping on the other area, or from the tab's menu: "Move to main space", "Move to right sidebar", "Show in every session", "Close". With the right sidebar closed, a drag shows a target at the right edge. Every move can be made from the keyboard through the menu, and keeps the keyboard on the moved tab.
- The main split (D-8, ⌘\\), the sidebar's lower group and the floating chat stay as they are, now per space.
- The chat's tab reads the session's title with its status mark. In a tight row, tools behind the front one show their icon alone, with their name as a tooltip and accessible name. Two tabs of one tool are numbered.
- ⌃Tab and ⌃⇧Tab hold a list of recently shown sessions, newest first, and going there happens on release; Escape cancels. The tabs of the focused place are stepped with the chords the strip already has (⌥⌘] and ⌥⌘[), and ⌘1–9 select main tabs. Back and Forward (⌘[ ⌘]) step through the spaces and pages shown.
- ⌘W closes the front tab of the focused place. On an own chat it goes back to the session shown before; an unstarted chat with nothing in it is discarded as today. ⇧⌘T reopens the last tab closed in this space, where it was.
- A new chat is a space from the start, with its unstarted chat in it, and keeps that space when it begins.
- Archiving or completing a session keeps its space for its return. Deleting the conversation or removing the session drops it, and its guest tabs in other spaces with it, choosing the next front tab as a close does.
- Windows narrower than two areas allow keep today's sheet for the right sidebar.
- Files, artifacts and channels opened with no session shown belong to the home space.

## Direction, not binding

`stores/layout-model.ts` holds one `Strip` of pure transitions; a strip per space, with the shown one selected, keeps most of it. The panel host already keeps tool instances outside React (`panel/host.ts`), which is what a move needs. The risk is the two owners of tab identity (`TabRef` in main, `PanelTabRef` on the right): a main tab that names a panel instance is a smaller step than a new union, but prefer whichever leaves one place that says where a tab is, so that no pair of writes can lose or double it. About eighty renderer files read the strip through the model's helpers; keep those helpers' meaning ("the shown space") and most need no change. `shell/transfer.ts` states the rules moves already obey; its artifact hand-over and the browser cover during a drag have to keep working. Terminal and browser views are native or canvas-like and must be re-parented, not remounted; a probe of those two first will tell whether the design holds.

## Acceptance

1. A terminal printing a counter, moved right → main → right by drag and once by menu, misses no line and keeps its process. A page with typed text and a set scroll does the same without a reload. So does an unsaved file, and each remaining tool of the "+" menu moves and works in both places.
2. A holds chat and terminal in main, review on the right. E holds a page in main, its chat on the right. Going A → E → A → E shows each as it was, front tabs and widths included, and again after a restart.
3. The main area is never empty, for each way its last tab can leave (moved, closed, session removed, tool closing itself), and the own chat has no way to close.
4. B is opened in A by drag, by menu, by "+" and by ⌘-click. A draft typed there is in B's own space, a reply sends to B, and a permission asked in B is answered there. B's needs-attention state changes as if B itself had been looked at. "Go to session" shows B's space.
5. An agent in B opening a browser pane while A is shown changes nothing in A, and the pane is in B's space.
6. The installed build's reader opens a layout written by this build with usable tabs; after it has written its own, this build still has every space.
7. A layout written by today's build with several sessions, files, an artifact and a split comes up with every tab in its session's space.
8. A terminal set to show in every session is seen in each space, in the place it was given, as one process.
9. ⌃Tab reaches the last shown session in one press and release; Back and Forward walk the spaces.
10. Both themes, about 1440 and 900 wide: matches the mockup's arrangement; no clipped row, no overlap with the sidebar or cards; keyboard and screen-reader names on every tab, menu and drop action.

**Review.** One architectural read of this document, then `doperpowers:review-code` at xhigh on the branch and one round of fixes.

## Plan of Work

**M1 — one tab, two places.** Every right-sidebar tool moves to the main area and back inside today's one strip, with drag, menu, keyboard and edge target; items 1 and 3. It begins with the probe of the terminal and the browser page. Not released alone.

**M2 — a space per session.** The stored form, the projection for the older build, the first start, navigation, close and reopen, pins with places, the interest rule; items 2, 5 to 8.

**M3 — another session as a tab, and moving between sessions.** Guests, their ways in, the recent-session list, Back and Forward, the visual pass; items 4, 9, 10.

## Concrete Steps

Work in `.claude/worktrees/ux-session-tabs`, on `ux-session-tabs`, which starts from `ux-attention`; merge that branch as it moves. The Mac runs one heavy process at a time across all MAWS work (`mkdir /tmp/maws-ux-heavy.lock` before, `rmdir` after): single test files with `--maxWorkers=1`, one app run. Types, lint, the whole unit suite, probes and the wide e2e groups run on GitHub through `scripts/ci-gate.sh "$PWD" --gates … --lane hosted`; read the run, not the wrapper's exit code. App runs use a throwaway profile and home, hidden and unfocused, never `~/Library/Application Support/MAWS` or `~/.claude`, and never touch an installed or staging MAWS.

## Outcomes & Retrospective

To be written at the finish.
