# Session tabs: report

The spec is [2026-12-22-session-tabs-design.md](2026-12-22-session-tabs-design.md), on `ux-session-tabs`, which starts from `ux-attention` and goes into `ux-renewal`.

## Tests whose promise changed, and tests deleted

Each line is a promise an older test held, and what holds now, under the binding item (B) or line of the spec that changed it. The [appendix](#appendix-every-changed-and-deleted-test) names every test.

**Going to a session (B2, B5)**
- A click on a session, in the sidebar, Overview, palette or a notification, replaced the tab in front, after asking that tab's guard. It now goes to the session's own space; nothing is replaced and nothing is asked.
- "Open", "Open in new tab" and "Open in split" are now "Go to session", "Open here, in the main space" and "Open here, in the right sidebar". ⌘-click and a middle click open here.
- A sidebar click on a row that asks something uncovers the chat. One on a finished, failed or unread row shows the space as it was left.
- The right sidebar's cards and tools follow the shown session. They followed the pane with the keyboard.

**The session's own chat (B3, B4)**
- A session's tab could be closed, by its button, a middle click or ⌘W. Its own chat now cannot; ⌘W on it goes to the session shown before, then to the home space.
- An empty main area was possible. It now is not, while the space has a tab.
- A tab named its project when a row mixed projects. The line above a guest's conversation names it now, with "Go to session".

**Moves (B1)**
- "Show in panel" handed an artifact to the Artifacts tool, and a file moved to the main area became another tab, each asking the view that gave it up. The tab itself now moves, with its view, and nothing is asked.
- A file opened or moved in one session left every other session's list. It now stays there.
- A moved PDF, video or framed page was read again. It keeps its frame.
- A tool with no record, and any side tab, could not be dragged to the main area. Only a chat with nothing beside it is refused now, and the menu says so.
- A move was several stored writes in order. It is one write (B7).

**Opens for a session that is not shown (B6)**
- An agent, a command or a pinned tool asked for by session B brought B forward. It now lands in B's space, and a pinned tool changes when B is shown.
- A file or link in a conversation opened in the shown row. It opens in the space of the session it belongs to.

**Stored layout and the older build (B7, B8)**
- Several stored strips became one, with a notice. Each tab now goes to its session's space, with no notice.
- What the older build stacked, pinned or put in front came back that way. Only a tab opened there joins now; the rest is as this build left it.

**Keys, closing, new chats (the spec's "The rest of the behavior")**
- ⌃Tab stepped through the tabs of a row. It lists recent sessions; ⌥⌘] and ⌥⌘[ step the row.
- Back and Forward went through tabs and panes. They go through spaces and pages.
- ⇧⌘T kept one history of closed tabs. Each space has its own.
- A new chat was a tab, a draft was discarded when something took its place, and the row's "+" made one. It is now a space, nothing discards a draft by itself, and "+" adds a tool or another session.
- Archiving the shown session closed its tab. The app now leaves its space, which is kept.

**Mods (the owner's rule of 2026-12-22)**
- A pane's tab closed when its session's process ended, and a restored one closed by itself. It now stays until the engine, awake, says the pane is gone, or the person closes it.

**Deleted, with nothing in their place, because the spec withdraws the promise**
- Placement rules of the artifact hand-over: the record going to its project's session, waiting for that project, refusing by project, asking the other view's guard, and handing over to a panel that already shows it (`shell/transfer`, 15 cases).
- Replacing the tab in front, by its kind, pin and guard (`stores/layout-model` 4, `stores/layout` 10).
- The New chat button of the tab row (`main/MainArea` 3, one end-to-end test).
- Pinning a main tab to the front of the row, and "is offered on artifact tabs only" (`main`, 2).
- `refocused()`, New chat's choice of pane, the length of the log under a failing first write, and a tab's place giving way before its title.

**Deleted, their promise held by another test**: the ordered writes of a move (10, now "a move and the file"), opening and reopening in the layout model (3), the file's two-step move (3), and the panel's half of T1, T5 and T8 (5).

## Acceptance, item by item

"In the app" is [session-tabs.spec.ts](../../../e2e/session-tabs.spec.ts) unless another file is named: the real app in a hidden window over a throwaway profile. The runs are under [Checks](#checks).

1. **Moves lose nothing.** Works. In the app: a counting terminal goes right → main → right by drag, once more by menu, and misses no line, in the same process; a web page with typed text and a scroll position moves with no reload; unsaved edits of a file outlive nine other sessions and the removal of their own. Every tool of the "+" menu (13) is drawn in both places as one view that a move keeps. In unit tests: artifact editors with their state, a deck, a document and a design; a removal made here asks first, in either place and in a space that is not shown.
2. **Each session as it was left.** Works. In the app: A → E → A → E with tabs, fronts and widths, then a relaunch. In unit tests: the same file in two spaces, moved, closed and reopened in one.
3. **The main area is never empty, and the chat stays.** Works. In the app, and in 600 random acts over five seeds with every state checked.
4. **Another session as a tab.** Works. In the app: by drag, menu, "+" and ⌘-click; its draft is its own; "Go to session"; two sessions that both ask, each key answering the one it is pressed in. In unit tests: a hidden guest is no look, and one in view counts as its session's.
5. **An act for B while A is shown changes nothing in A.** Works, in unit tests (browser, terminal, Tasks, Review, a mod's pane) and in the app for Tasks and the terminal ([panel.spec.ts](../../../e2e/panel.spec.ts), [terminal.spec.ts](../../../e2e/terminal.spec.ts)).
6. **The installed build and this one take turns.** Works against a transcription of that build's own reader and writer, twice round and with a write cut short at every key. In the app, `cross-build` does it with the real older build.
7. **The first start.** Works: 60 random strips, and drafts and blank chats with a tool beside them are kept and listed.
8. **One terminal in every session.** Works, in the app: one process, in the place it was given.
9. **⌃Tab, Back and Forward.** Works: ⌃Tab in the app, Back and Forward in unit tests and [ux2-shell.spec.ts](../../../e2e/ux2-shell.spec.ts).
10. **Both themes at 1440 and 900.** Read by eye against the mockup from the pictures below. Names on every tab, menu and drop action are asserted in the unit tests.

## Decisions you might want to reverse

- **Clicking the row of the session already shown changes nothing.** It does not bring its chat forward.
- **The tab row's "+" has no "New chat".** It adds a tool or another session.
- **A key that stops something does nothing when two conversations are in view and neither has the keyboard.** With the keyboard in the session list or toolbar, ⌘. then does nothing.
- **A moved PDF keeps the viewer it had.** One moved from the right sidebar to the main area shows no toolbar of its own, so no Download button; one opened there does. The other choice reads the file again.
- **Removing a session asks about its unsaved files and artifacts first** (Save, Don't save, Cancel). When another window removes it, the file goes to the home space, where ⌘S asks where to save it.
- **A file link on the Tasks page goes to the session that wrote it.** Over a session's space, an open for another session stays out of the way and says "Opened in …".
- **A request opened from a guest's card does not bring that session forward.**
- **The home space is shown again after a restart** if it was shown at the quit.
- **A tool shown in every session is in view in each**, also in one where the sidebar held nothing.
- **An archived session's terminal ends a minute after Undo goes**, unless anything runs in it, a background or stopped job included. Until this branch, archiving ended a busy shell without asking. A shell whose prompt theme keeps a helper process is never ended.
- **In a window under 700 px, going to a chat closes the right sidebar over it**, and it stays closed there.

## Found on the way

- Web pages needed nothing for archiving: main already lets go of a page that has been in no pane for ten minutes, and spares one that was typed into, plays sound or is driven by an agent.
- The hosted docs job was cancelled at five minutes because its partial clone fetched each file by itself. The check now fetches them in one go; `ux-renewal` has it.
- A failed read of the layout used to let a smaller state be written over the file. The app now asks until it is answered, and writes nothing before that.
- A restored Log in the main area was kept with nothing in it.

## Mod panes

- A pane's tab keeps its plugin, id and title in its parameters, and stays when its session's process ends, in either place and in a space that is not shown. It goes when the engine, awake, no longer has the pane, or when the person closes it.
- Until the kept drawing is built, such a tab says "Shows again when the session runs". That line is drawn in one place, the `pane === null` branch of [PaneTool.tsx](../../../src/renderer/src/engine-surface/PaneTool.tsx).
- `mods-client-review` will change when a pane counts as gone after a wake, in [panes.ts](../../../src/renderer/src/engine-surface/panes.ts), once this has merged.

## Checks

On GitHub, 31 groups of app scenes were run on the branch after the review's fixes and the last large merge of `ux-renewal`:

- [Run 51058242364](https://github.com/SSFSKIM/MAWS/actions/runs/51058242364) (`2a30b82fbf`): static, docs, probes and all four unit parts pass. Of 31 app groups 25 pass; six had a scene that failed.
- Five of the six were scenes that still expected the older arrangement, or a test page or stand-in that did: `panel`, `cross-build`, `supervisor-daemon`, `remote`, `design`. They are repaired and pass: `panel` and `terminal` in [run 51069522958](https://github.com/SSFSKIM/MAWS/actions/runs/51069522958), `supervisor-daemon` and `cross-build` in [run 51106291713](https://github.com/SSFSKIM/MAWS/actions/runs/51106291713), which also passes static, unit and probes on `ccc467a325`, `design` and `remote` in [run 51126279403](https://github.com/SSFSKIM/MAWS/actions/runs/51126279403).
- The sixth, `to-human`, had found a fault of this branch: a press on a waiting session's row went to its question and passed over a must-read left before it. It goes to the oldest again. It passes in [run 51133079756](https://github.com/SSFSKIM/MAWS/actions/runs/51133079756), with every unit part.

Here, in the app, over throwaway profiles: [session-tabs.spec.ts](../../../e2e/session-tabs.spec.ts), ten scenes, all pass. The scenes that repaired a failure were each run here first.

## Not verified

- **A first start over a copy of the owner's own profile.** The profile was out of bounds for this work. The first start is held by 60 random strips and by profiles the older build wrote.
- **The older build from the time of stored splits** (the peer most of `cross-build`'s layout scenes ask for). GitHub runs the crossing with the build this branch starts from, so those scenes were rewritten and not run.
- **The keyboard and VoiceOver, tried by a person.** The names and the roles are asserted; nothing was listened to.
- **Two real machines.** The scenes with another machine run two apps on one Mac.
- **The second run of each group on the small hosted Macs.** They were still in the queue when the rest was done, and were stopped.

## Review

The xhigh panel read `ca70a9b5ff..a506130dd2` and returned 42 findings: 7 critical, 35 important, none about the design. 40 are fixed in one wave. Two are logged in `docs/tech-debt-tracker.md`, with four smaller things the wave left; none loses typed text in a removal made in the app. The binding text of the spec was compared with `32a709ff89`: three lines were added and nothing was reduced. They are the row that asks something, the archived space, and the mod's pane.

## Pictures

In `~/.local/share/maws-session-tabs/shots/`, from a throwaway profile, not in the repository:

- `terminal-in-main-*`, `chat-on-the-right-*`, `another-session-as-a-tab-*`: 1440 and 900 wide, light and dark.
- `add-menu`, `chat-alone-menu`, `recent-sessions`, `two-that-ask`.

## Appendix: every changed and deleted test

"R" is `src/renderer/src`. "Rest" is the spec's "The rest of the behavior"; "Lnn" is a line of the spec at the time.

### Changed promises, file by file

#### `shell`, `library`, `artifacts`, `side`

**shell/floating.test.ts**

- the split's card > the focused pane moving to S opens the card: by a sidebar click -> by attention navigation or its tab (Binding 5)
- three presentations > bar/hidden → the session chosen in the sidebar → card: opens -> stays as it was; a visit for the chat opens it (Binding 5)
- Expand folds the right panel > the float ending any other way: S's tab closing -> S's tab moving to the sidebar, and a guest's tab closing (Binding 3)
- same test: S's session removed keeps the same panel -> the next space shows its own; a removed guest keeps it (Binding 2)
- hidden → the split's float ending: S's tab closes -> S's tab moves to the sidebar (Binding 3)

**shell/FloatingPill.test.tsx**

- routes compact interaction: a sidebar selection opens the card -> it leaves it; a visit for the chat opens it (Binding 5)

**shell/SplitCard.test.tsx**

- A's last tab closing…: S's own tab closing -> a guest's tab closing (Binding 3)

**shell/transfer.test.ts**

- T1, T17: the artifact becomes the Artifacts tool's record -> it stays its own tab on the right (Binding 1)
- T2: an Artifacts tab is made after the pins -> the tab itself lands after them (Binding 1)
- T5, T8 (tab already there): one view is asked to close, the other kept -> both stay, unasked; the space's tab comes forward (Binding 1)
- T7, T9, T10: the record goes to the drop point -> any moved tab does; `openRecordInTab` goes to the end (Binding 1)
- T14: a session tab is never taken by the panel -> the chat moves unless alone (owner's ruling, Bindings 1 and 3)
- lands beside the most recently active chat -> stays in its own space, others untouched (Binding 2)
- right edge's offer: a record only -> any tab or session, while something stays beside it (Binding 1)
- S6: a pane move marks a transcript carry -> it marks none (the body moves whole); leaving the space marks it (Binding 1)

**shell/transfer-drag.test.tsx**

- T14 and T19 refused over the panel: a session tab or a project-less artifact -> only a tab that may not move now (Binding 1)
- the list finds no pane target -> every side tab drags, whatever it shows (Binding 1)
- M3: enabled only while it shows a record -> always, except while closing (Binding 1)
- M5: disabled without a project session -> disabled only for a chat alone (Binding 3)
- M4: refusals name artifact or record -> name "no longer open" or "open something else first" (Bindings 1 and 3)

**shell/transfer-file.test.tsx**

- moves to main or side by each way: becomes a `file:` or Files tab -> the same tab and the same editor (Binding 1)
- drops the file's side tabs from every session's list -> leaves another session's tab (Binding 1)
- refuses a file with no session -> it moves in the home space (Binding 1; "Files … opened with no session shown belong to the home space")
- a named video or sound moved: re-read, new token, same position -> the same player, nothing read (Binding 1)
- Reopen beside the chat: takes the file from every session -> from this space only (Binding 1)
- Reopen open nowhere: comes back under A while B is shown -> only in A's space ("⇧⌘T reopens the last tab closed in this space")
- Reopen beside another session's chat: takes that session -> that tab stays, and both show one document (Bindings 1 and 2)
- a move's stored writes: main.tabs first, then the list -> one commit (Binding 7)

**library, artifacts, side**

- library/Library.test.tsx > opens its artifact…: a session chip opens beside the library -> goes to the session, the tab kept in the home space (Binding 5)
- library/Library.test.tsx > a card whose Space's folder is still being added: chat opens behind -> gets its own space, the session in front stays ("A new chat is a space from the start")
- library/ArtifactTab.test.tsx > a session opened over it does not replace it while unsaved -> never replaced, saved or not; if its session is removed it goes home only while unsaved (Bindings 5 and 2)
- library/ArtifactTab.test.tsx > keeps its tab from being replaced while the parked replica holds an edit -> counts as unsaved then (Bindings 5 and 2)
- library/actions.test.ts > showing the main tab that already shows an artifact: any tab in the strip -> the session's own space, in either place (Binding 2)
- artifacts/design-system/DesignSystemBody.test.tsx > the replace verdict -> `artifactUnsaved` (Bindings 5 and 2)
- side/SideTool.test.tsx > the thread view yields to a main tab; is hidden while a main tab shows it -> a tab in either place (Binding 1)
- side/SideTool.test.tsx > ⌘ opens a main tab for the thread: in front -> in the thread's space, the parent staying in front (Binding 6)
- side/BtwCard.test.tsx > opens for the card's session…: ⌘ in the shown main area -> in that session's space (Binding 6)

#### `tools`, `maws`, `peers`

- `register` > replace verdict, "a clean file gives its place; an edited one stays, named": replacing the front tab refused -> another session's space is shown, the edited file stays in its own, nothing asked ("The rest", the ⌘W line; 2, 5)
- `register` > U6f, "…a session opening in its place is refused as being saved": refused -> the other session takes nothing of it and the save goes on ("The rest", same line; 2)
- `viewer` > "opens links and path chips from standalone file Markdown": ⌘-click makes a main file tab -> the holding tab moves to its session's main area, the shown space unchanged (1, 6)
- `viewer` > W2 and S1(d), one tab per machine and path: session B takes the tab -> B's space gets its own tab, only the read entry is shared (1)
- `viewer` > L5 relative chip: opens in the shown strip -> opens in the row's session's space (6)
- `viewer-hold` > "a held key" test, first: key held during a transfer -> entry kept because a space holds the tab (1)
- `viewer-hold` > "a held key" test, second: key held during a transfer -> the view stays mounted across moves (1)
- `files` > ⌘-click on a row: opens a main tab, no side tab -> moves the same tab (1)
- `files` > "a session that goes with/while…" (two tests): main tab not in front -> file goes to the home space, the session shown before is on screen (2)
- `files` > "a file another session's list still holds…": same change (2)
- `tabs` > `placeOpen`, ⌘ row: new main tab -> the holding tab moves (1)
- `tabs` > "⌘ opens a main tab, and the file's side tabs go from every session's list": gone from every list -> the holding tab moves, B's untouched (1, 2)
- `tabs` > transcript path link, ⌘-click: new main tab -> the holding tab moves (1)
- `tabs` > "a relative chip… (L4)": new main tab -> the holding tab moves, B's untouched (1, 2)
- `tabs` > "a session on another machine…": the open brought the session forward -> it does not (6)
- `tabs` > "a session whose record is not loaded…": the open brought the session forward -> it does not (6)
- `tabs` > "W9: the agent's show that retargets a main tab to its own session": retargets A's tab -> touches nothing of A's, read as the agent's when B's space is shown (2, 6)
- `tabs` > "a framed file moved to the main area": new view, same token -> same element, not read again (1)
- `FrameBody` > "a PDF's URL ends in the side tab's fragment…, and a move makes a new element with the other": new element on a move -> fragment follows what draws the file, a move keeps the element (1)
- `editor` > "keeps a dirty file tab… when its session is removed": stays in the strip -> goes to the home space (2)
- `review` > "opens a turn in its originating conversation even while another session is focused": brings A forward -> lands in A's space, B stays shown (6)
- `review` > "a pinned Review retargeted to another session on the same commit…": retargeted at once -> when that session is shown (6)
- `review` > "a pinned Review retargeted to another session reads its scope…": retargeted at once -> when that session is shown (6)
- `artifacts` > "Move to tab…": hand-over by that name -> "Open in its own tab…"; moving is the whole tool's (1)
- `viewers` > relative link in a Markdown file under its session: opens in the shown strip -> in that session's space (6)
- `comment-send-move` > "from the panel to a main tab, and back: the hold handed over": hand-over both ways -> only from the Artifacts tool to its own tab; the way back is the tab's own move, form kept (1)
- `comment-send-move` > T5 "main → panel: the panel's view takes the card": card taken over -> the tab moves, same card, nothing asked (1)
- `comment-send-move` > T8 "panel → main: main's tab takes the card…": card taken over -> the existing tab comes in view, card and text stay with the record (1)
- `comment-send-move` > "a move refused at the re-check…": move refused -> a record isn't opened in a tab while its tool closes; closing the tab with the tool's view open asks nothing (1)
- `comment-send-move` > "a move the source's guard refuses…": guard can refuse -> guard not asked, comment stays where typed (1)
- `document/tab-state` > "asked as a move's, leaves out its own comment…": `moving` option -> "leaves out a comment another view keeps, and still asks about unacknowledged edits" (1)
- `design/comments` > "a move onto a view already showing… hands the card…": hand-over -> its tab's move keeps the same card and text, asks nothing (1)
- `presentation/comments` > the same test: the same change (1)
- `design/comments` > "the tab's close guard…": its "lets a move go" part -> now proved by the move test above (1)
- `presentation/comments` > the same test: the same change (1)
- `tasks` > "a pinned tab on another session carries show_pane's target…": applied at once -> waits for B, nothing A shows changes (6)
- `maws/ask/store` > "an ask opened from a card goes to its session…": session brought forward -> lands in its space, shown space stays, clicked ask kept (6)
- `maws/panes/connect` > "show_pane behind a page" (three tests): B in front behind the page -> opens in B's space, the shown one unchanged (6)
- `peers/drill-in` > "opens its tab from Open in tab as a tab of its own…": a tab beside -> goes to the peer's space, S's space as it was (5)
- `peers/drill-in` > "draws no conversation while a tab of the peer is open": any open tab -> a guest in S's space, in either place; "Go to tab" brings it forward (4)

#### `keymap`, `sidebar`, `overview`, `palette`, `attention`, `sessions`, `projects`, `transcript`

- keymap/places > page closed onto the tab before; tab clicked while on a tab; gone; samePlace; reads the page…; places the page…: places were tabs and panes -> spaces, pages, and the Overview over them (Rest: Back and Forward)
- keymap/visits > takes a closed tab out; step whose tab left the strip: a closed tab leaves the record -> a dropped session's space does (Rest: Back and Forward; Binding 3)
- keymap/visits > reads a close of the tab in front as a new visit: closing the tab -> removing the session shown (same)
- keymap/visits > keyboard moves to the other pane: the entry was re-pointed to that pane's tab -> nothing inside a space is a place (Rest: Back and Forward)
- keymap/visits > lists the sessions and artifacts…: the session gone back to is newest -> its space returns with its artifact in front (Binding 5)
- keymap/visits > gives a pane that only took the keyboard back…: the keyboard returns to the step's pane -> goes to the pane in front, an act in between not undone (Binding 5)
- keymap/visits > reveals the main area under a maximized side column: docks the column -> space shown as left (Binding 5)
- keymap/visits > collapses a sheet…: back to a tab -> back to a space (Rest: Back and Forward)
- keymap/visits.overview > all six changed tests: a step targets a tab or pane of a split -> a space, whose focused pane gets the keyboard (Binding 5)
- keymap/new-chat > adds one tab right after…; no folder on this Mac; gives its place to a new chat…; with a draft typed in it…: a tab in the strip -> a space of its own, the others kept (Rest: new chat)
- keymap/new-chat > added unselected…; page during the wait; Settings during the wait; asked for from an open page: selected or unselected tab -> space shown or not (Rest: new chat)
- keymap/new-chat > closes no empty chat in front; takes the tab out of the strip; puts the tab back (refuses, throws); does nothing for a chat in front: tab -> space (Rest: new chat)
- keymap/new-chat > keeps the chat's side tools until main agrees: closed once main agrees -> a chat with a tool beside it never goes by itself (Rest: new chat)
- keymap/actions-runtime > asks the creator…; with front given…: tab in the focused pane, or opened behind -> its space shown, or left unshown (Rest: new chat)
- keymap/session-navigation > Cmd+Shift+T on one mixed history: one history -> one per space (Rest: ⌘W, ⇧⌘T)
- keymap/shell-navigation > Ctrl+Tab reaches their own pane; keeps session navigation separate: ⌃Tab steps the strip -> goes to the session shown before; ⌥⌘] steps the strip (Rest: ⌃Tab)
- sidebar/Sidebar > ⌃A widens…: ⌘Enter opens a new tab -> a tab beside the session shown (Binding 5)
- sidebar/Sidebar > project "+"; %s brings the project's empty chat to the front; sidebar/registry-new-chat > opens a New chat tab: a tab -> its space (Rest: new chat)
- sidebar/Sidebar, reach > row menus and listed rows: Open, new tab, split -> Go to session, Open here in main or right sidebar; ⌘-click and middle click open it here (Binding 5)
- sidebar/Sidebar > two tests of a picked listed row: follows the tab in front -> the session shown (Binding 5)
- overview/Overview > ⌘-click and ⌘Enter on a card: opens in the split -> a tab of the shown space (Binding 5)
- overview/OverviewPanel > a card shows its session in place of the active tab: replaces it, reopen entry left -> goes to its space, the other kept, nothing closed (Binding 5)
- overview/OverviewPanel > delayed New chat after another tab: unselected tab -> unshown space (Rest: new chat)
- overview/OverviewPanel > card over an unstarted draft: draft discarded once its guard agrees -> keeps its space, nothing asked (Rest: nothing discards it automatically)
- overview/OverviewPanel > ⌘-click on the active session's card: moves into the split -> its chat comes to the front, never a second one (Bindings 4, 5)
- palette/CommandPalette > ⏎ on a session: focused pane -> its space; ⌘⏎: split -> a tab here (Binding 5)
- palette/CommandPalette > ⏎ opens the Channel tab: one tab in the strip -> one in the shown space (Binding 2)
- palette/artifacts > brings forward the main tab that shows it; another machine's artifact: any main tab -> one of the session's space (Binding 2)
- attention/navigation > opens into the focused pane of a split -> the waiting session's own space (Binding 5)
- attention/navigation > another machine's notification click: the opener alone opens it -> its chat is also uncovered (Binding 5)
- attention/navigation > restores main while maximized or floating (4): the one shared column docks -> the waiting space's own column docks (Bindings 2, 5)
- attention/anchor > row clicks (3): click replaces the focused tab -> goes to its space; ⌘ and middle click, own tab -> tab here (Binding 5)
- ipc/events > one-strip notice for merged sets: notice shown -> tabs divided among their sessions, no notice (Binding 8)
- ipc/events > main archived a session; archive heard before hydration: its tabs close -> the app leaves its space, which is kept (Rest: archiving)
- session/visibility > side pane's child with a file tab: file in the one strip -> in its session's space, which must be shown (Binding 2)
- session/visibility > floating card's session: the panel is the focused session's -> the shown space's, the card drawing the guest (Binding 4)
- sessions/useSetupIntent > replace verdict: draft set aside, or the tab kept while starting -> `isBlankChat`, what ⌘W discards unasked (Rest: ⌘W)
- sessions/empty-chats > not closed by a late New chat; first message never went: unselected tab -> unshown space (Rest: new chat)
- sessions/actions, HolderActions > menus: Open in new tab -> Open here, main or right sidebar (Binding 5)
- sessions/remote-openers; resume/ResumeChooser (legend, ⌘Enter): `newTab` -> `here` (Binding 5)
- projects/start > a start that fails after it was taken: tab beside the one shown -> its own unshown space (Rest: new chat)
- channel/open-action > follows the session tab in front: activates its tab -> goes to the session (Binding 5)
- transcript/shell > path chip; engine-surface/SurfaceTree > path outside the folders: file in the shown strip, the chip's naming no session -> in its session's space (Binding 6)

#### `stores`, `shared`, `main` process

**schema/layout.test**

- stores a strip as version 3…: closed history in `main.tabs` -> kept with its space (7)

**menu.test**

- two View menu tests: old labels -> "Move tab to right sidebar" / "Move tab to main space" (rest, moves line)

**rehearsal.test**

- all passing cases (the check itself changed): the stored form reads back with its closed history -> without it (7)

**layout.test**

- hydrating a layout saved with the Overview tab…: all tabs in one strip -> each session's in its own space (8)
- hydrating keeps a file tab of an unknown session…: in the strip -> in the space in front, or the space its open named (8, 2)
- delegates the tab transitions…: a session's tab closes -> the own chat never closes; dropping a session drops its space (3, 2)
- a stored value with several sets…: one merged strip and a notice -> divided by session, no notice (8)
- one project-keyed set…: one strip -> the remembered session's space holds the loose tabs (8)
- a strip written and read back…: one strip -> a space round trip, plus an older split divided (7, 8)
- a tab opened before the read…: into the merged strip -> into the space shown (8, 5)
- a fold stored in a set not showing…: the other session merged in -> in its own space (8)
- a session of another project…: a plain click replaces the front tab -> goes to its space (5, rest ⌘W line)
- selectors: `placeOf` is the front tab -> the space and its front tab (5)
- a tab opened while the snapshot is outstanding: a final open brings A's tab forward -> a visit leaves the space as it was, so the test activates the tab (5)
- settling, drops that machine's tabs…: tabs of one strip -> spaces and guest tabs (2)
- reads a tab saved before the title was kept…: both tabs in one strip -> each in its space (8)

**layout-persist.test**

- hydration writes only the keys…: exact list of two -> only keys that were missing, in one write (7)
- a session or agent tab's opening at once: any agent tab -> sessions that count as open (9)
- tabs opened before hydration…: session beside the saved tabs -> own space, saved tabs stay in the home space (5, 8)
- version-1 `main.tabs`: one strip, closed session kept -> divided; closed files kept, closed session tabs not (8, 3)
- opening Overview… only the regions: `regions` -> `regions` and the space's key (7)
- debounces each key on its own: a write per key -> one write of everything (7)
- drops a pending write of a removed session's key: left to main -> the page takes out both keys (7)
- writes a tab's params to their key: one key -> with the space or pins, and the older build's key (7)
- keeps only the params of tabs that exist…: a not yet placed tab's params stored -> held, stored with the tab (7)
- with no session keeps the pins and a transient selection / keeps only the pins (2 tests): an unpinned tab has no place -> the home space keeps it (rest, home space line; 3)
- a layout written before O6…: ordered key writes -> one write (7)
- deletes another machine's session's key…: only another machine's -> any removed session's two keys (7)
- a first read… writes the three keys: exactly three -> those and the spaces' own (7)
- "a move's ordered writes", whole describe: destination first, file maybe in both lists -> one write, once in every stored state (7, 1)

#### `main`, `panel`, `app`

- main/MainArea > a sidebar click replaces the active session tab…: replaces -> goes to the session's space; ⌘-click and middle-click open one guest (Binding 5)
- main/MainArea > a sidebar click replaces a tab of no session too…: replaces -> leaves what the space before it holds (Binding 2)
- main/MainArea > a sidebar click on a shown unstarted tab…: asks its guard -> asks and drops nothing (Binding 2; new-chat line)
- main/MainArea > a session opened from the sidebar while layout.get is outstanding…: Diagnostics beside it -> in the home space (Binding 8)
- main/MainArea > shows the session glyph… project as its secondary text: on the tab -> in a guest's header (Binding 4; chat's-tab line)
- main/MainArea > ⌘W on the last tab leaves the pane empty: empties the pane -> own chat goes back to the session before, then the empty home space (Binding 3; ⌘W line)
- main/MainArea > the close control and a middle-click close a tab: every tab -> the own chat has no close control (Binding 3)
- main/MainArea > ⌘1…9…, ⌃Tab and ⌃⇧Tab cycle them: ⌃Tab cycles -> ⌥⌘] and ⌥⌘[ step them (⌃Tab line)
- main/MainArea > forty tabs…: ⌃Tab walks -> ⌥⌘] walks (⌃Tab line)
- main/MainArea > Close tabs to the right: menu word "Close tab" -> "Close" (move line)
- main/MainArea > with focus on a tab of pane P cycles pane P: ⌃Tab -> ⌥⌘] (⌃Tab line)
- main/MainArea > cycles nothing from text entry…: ⌃Tab does nothing -> goes to the session before; still nothing under an open menu (⌃Tab line)
- main/MainArea > runAction(tab.next) from a key sink…: cycles the pane -> goes to the session before (⌃Tab line)
- main/Tab > moves the artifact into the panel…: shown in the Artifacts tool -> the same tab moves (Binding 1)
- main/Tab > with no project session, stays disabled: disabled -> moves in the home space while something stays in its main area (Bindings 1, 3; home line)
- main/Tab > with no session to show it beside… is disabled: disabled -> greyed only for a tab with nothing beside it (Binding 3)
- main/Tab > its guard keeping it… / its guard letting go is asked once…: guard asked -> the tool beside is left alone, its guard not asked (Binding 1)
- main/Tab > a file tab's tooltip: the pinned session tab with a Close -> a guest's (Binding 3)
- main/editor-host > a tab closing or being replaced clears its registration: replaced clears -> a space out of sight keeps it, its session's removal clears it (Bindings 1, 2)
- panel/host > single-instance add as a pin for C: applies at once -> when C is shown (Binding 6)
- panel/host > re-targeting a restored single-instance tab: opens the session -> in view in its space, not brought forward (Binding 6)
- panel/host > activate for a target not shown…: opens the session -> brings nothing forward, says where it went (Binding 6)
- panel/host > the barrier with a page or Settings open: brings the session forward -> lands in its space, the page stays (Binding 6)
- panel/host > a pending singleton pin shares its id…: applied at the barrier -> when that session is shown (Binding 6)
- panel/host > a reservation that lands on another reservation's tab…: B's params at once -> when B is shown (Binding 6)
- panel/panel > with no session shown new surfaces are greyed…: "+" greyed -> "+" opens, says tools need a session, offers other sessions (Binding 5)
- panel/panel > the pin glyph keeps a ref across sessions…: chosen from More -> already in view in the next space (Binding 2; decision above)
- panel/panel > onto the other group's strip…: its own strip takes no drop -> its own strip reorders it (move line)
- panel/second-group > offers "Move below"…: a lone tab has no menu -> has one, without a group move (move line)
- panel/TabStrip > "+" offers a single-instance tool…: tools only -> tools, then other sessions (Binding 5)
- panel/surface-lifecycle > selects, pins and hides…: no session with a document in front -> the space's session (Words, "Shown")
- panel/surface-lifecycle > closing the last floated tool tab…: no trace -> an entry for ⇧⌘T (⇧⌘T line)
- panel/surface-model > keeps the active session as the strip's context…: remembered context -> the shown space's session (Words, "Shown")
- panel/surface-model > follows the session in the other pane of a split…: the pane's session -> the space's own, with a guest beside (Bindings 2, 6)
- panel/surface-model > ignores stale contexts… / replays an early icon preference…: the stored context is kept -> read once, then written from the shown space (Bindings 7, 8)
- panel/surface-model > two tabs of one tool… follow live known-session changes: context lost when unknown -> goes when the session is dropped (archiving/removal line)
- app/Shell.panel > dropSession disposes…: the pin unselected, column inert -> the pin in view in the home space (Binding 2; decision above)
- app/Shell.panel > the same call with activate defaulted…: opens the session -> selected in its space, not brought forward (Binding 6)
- app/Shell.panel > an addTool before hydration…: `panel.*` written 250 ms after hydration -> nothing before hydration, then one whole write (Binding 7)
- app/Shell > More… lists the §5.1 submenu: "Open in split" -> no opens for the shown session (Bindings 4, 5)
- app/Shell > ⌘W from focused tab/content…: ⌃Tab cycles -> ⌥⌘] steps (⌃Tab line)
- app/Shell > Delete on an arrow-focused inactive draft tab…: asks to discard -> closes the guest tab, asks nothing, keeps the draft (Binding 4; new-chat line)
- app/Shell > context-menu Close…: "Close tab" -> "Close" (move line)
- app/Shell > in a split, the focused pane's card is the column's foot…: follows focus -> always the space's own session's (Binding 2)
- app/Shell > a session the split's floating card draws…: the column follows focus -> stays; floating either session is covered (Binding 2)
- app/Shell.chrome > keeps one More control…: "Open in split" comes first -> Pin does (Bindings 4, 5)
- app/Shell.chrome > restores left before right…: "New chat" after the row -> "Add a tool" (Binding 5)
- app/shell-view > two sessions: the focused pane's wins -> the shown space's session (Binding 2)
- app/Shell.browser-cover > covers the live main Browser under Session cards…: Browser alone in front -> beside the chat (mockup)
- app/session-actions > the four lists of opens: new tab, split -> here in the main space, here in the right sidebar (Binding 5)

#### End-to-end specs

B = Binding; L = line of the spec.

**shell.spec**

- `a session's row of tabs…` (was `one strip: a project row changes no tab…`): tabs name their project once places mix -> tabs read the title alone, and the line above a guest names its project and has "Go to session" (B4, L49)
- same test: a plain click replaces the front tab, and ⌘⇧T brings it back -> the click goes to the session's own space and the row left is unchanged (B2, B5, L51). Added: a guest at most once (B4); the sidebar marks the space's session (B5).
- `going to a session leaves Settings and Diagnostics where they were…` (was `a session opens in place of Settings or Diagnostics…`): Diagnostics gives its place to the clicked session -> it stays in its space, in front as left (B2, B5)
- same test: "Open in new tab" -> "Open here, in the main space / right sidebar" (B5)
- same test: a pin keeps a session's tab from being replaced -> a tool is "Show in every session" / "Keep only in this session" (B2)
- `a long project name…`: the project is cut inside its tab -> it is cut inside the guest's line and is on no tab (B4, L49)
- `shell: …` (main test): terminal-session row menu "Open, Open in new tab" -> "Go to session" and two "Open here" items (B5)
- same test: ⌃Tab steps tabs -> the strip chords step tabs, and ⌃Tab goes to the session shown before (L50)
- same test: closing the last tab empties the main area, ⌘⇧T twice restores -> the own chat has no close, ⌘W on it goes to the session shown before, ⌘⇧T restores the guest (B3, L51)
- same test: palette Enter activates the session's tab here -> goes to its space (B5)
- same test: palette ⌘Enter opens it in the split -> opens it here, once, bringing forward a tab it already has (B4, B5)
- same test: palette Enter on a session in the split brings that tab forward -> goes to its own space, with the split as left on return (B2, B5)
- same test: list of stored keys -> also the spaces' own keys and the older build's projection (B7)

**ux2-shell.spec**

- `U8b: a narrow strip…`: two tabs both named Terminal -> Terminal 1 and Terminal 2 (L49)
- `Acceptance: overflowing tabs…`: twenty New chats fill the row -> twenty guest sessions fill it, since a new chat is its own space (L52, B5)
- `Acceptance: compact inactive file tabs…`: a compact tab keeps name, extension and Close -> icon, pin and dirty mark only; name and Close are checked in a row with room (L49)
- `U6b-5: Back and Forward…`: tabs are places, and a closed tab leaves the record -> spaces and pages are places; opening, splitting or closing a tab changes nothing in the record (L50)

**layout-transfer.spec**

- `a document's tab moves to the right sidebar and back by drag…`: the document becomes the Artifacts tool's record -> the tab itself moves, same view, both ways (B1)
- `a document's tab dropped beside an Artifacts tool…` (was `a drop onto a panel already showing the document…`): the drop activates the panel's view and closes the source -> the tab moves, both views stay, "Open in its own tab" makes no second one (B1)
- `a comment draft moves…` and `the document margin's tier…`: the record's grip moves it -> the tab itself moves; the first also uses the closed sidebar's edge target (B1, L47)
- `a file moves to the main area and back…`: the main tab is a separate `file:` tab -> it is the same Files tab, named by its file (B1)
- `a side tab dragged onto the other group's strip…`: the label "Move above" -> a line marks the spot (L47)

**sessions.spec**

- `fork in place…`: a second tab -> a space of its own (B5)
- `foreign-live…`: the old open items in the row menu -> "Go to session" and "Open here" (B5). Its old "Hide" was already stale before this change.
- `new chat from … reuses an empty chat…`: one more tab beside the draft's -> another chat in its own space, the draft reached by its sidebar row (L52)
- `New chat from each control…`: one tab after the front one -> a chat in its own space, the three open sessions stay, closing it returns to them (B2, L51, L52)
- `a relaunch brings the space back…` (was `…brings the strip back`): a session pin and the draft chat in one strip -> the shown space with its split and a tool shown in every session, the draft chat in its own space (B2, L52)
- `Open File…`: the moved file's tab is a `file:` id -> it is found by its file name (B1)

**ux-upgrade.rig**

- `ux upgrade…`: both sessions restored as tabs of one strip -> each in its own space, with the drafted one shown (B8); the older build still restores both tabs (B7)

**The others**

- cross-build > (layout, from the peer): a notice about one strip shown once -> no notice, tabs in the space of the session in front (B8)
- cross-build > (layout, to the peer): this build pins a main tab and takes the peer's order and front -> no pin offered on a main tab, the space comes back as this build left it, the peer's own library tab dropped; the pin round trip moved to (layout, from the peer) (B7)
- cross-build > (side column, to the peer): the peer's two stacked surfaces become this build's groups on return -> the column as this build left it (B7)
- cross-build > (side column, to the peer): the session's tab closed to show no session -> Close on the own chat goes to the home space (B3)
- cross-build > (files beside the chat, both ways): the older build's pin of a Files tab shows it in every session -> it stays its own session's, with its file; the file opened there is in front in the first session's space (B7, Acceptance 6)
- cross-build > (an outside file, both ways): a chosen file moved to main is a `file` tab the peer refuses -> it stays the same Files tab and is given to the peer in its side list; the refusal is still proved by (a followed link, both ways) (B1)
- panel > addTool targets a session that is not shown: main switches to the target -> its space gets the tool, the shown session stays (B6)
- panel > a restored singleton … re-targeted: main switches to the target -> its space gets the tool, the shown session stays (B6)
- panel > a pinned tab shows first…: an unpinned tab goes after the session's own -> it stays where it stands (B2)
- panel > with no session shown…: pins wait to be selected -> they are in view in the home space (Acceptance 8)
- panel > cards follow the session in view: cards of the focused pane's session -> cards of the shown session while its chat is in view, a guest brings none (B2, B4)
- library > an artifact main tab's Show in panel: shows the record in the Artifacts tool -> "Move to right sidebar" moves the tab itself, "Move to main space" brings it back (B1)
- remote > main scene, U7 row menu and ⌘-click: "Open" / "Open in new tab", ⌘-click adds a tab to the strip -> "Go to session" / "Open here, in the main space", ⌘-click opens a guest, a plain click goes to the session's space (B5)
- remote > main scene M6: ⌘W closes the session's tab -> ⌘W leaves its own chat for the session shown before, else the home space (B3)
- remote > M8 "acceptance 4": ⌘W closes the tab and the session is let go after the linger -> ⌘W leaves the chat, the session stays followed as one of the last eight; the let-go half is no longer exercised there (B3, B9)
- remote > U9 A8–A10: Fork opens a tab beside the source, Archive closes the tab -> Fork goes to the fork's own space, Archive takes the row and leaves what is shown (B5, "The rest of the behavior")
- remote > U4b Send now…: /fork opens a tab in the strip -> it goes to the fork's space (B5)
- requests > two sessions side by side: a plain click replaced the pane's session -> ⌘-click guest, then split (B4, B5)
- document-standalone > a document a session made…: "no chat shown" is the document's tab in front -> no session shown; inside a session's space the comment goes to that session unnamed (B2)
- code-tools > a PDF is drawn in its tab…: moved to main it gets a new frame -> the same frame and URL (B1)
- code-tools > a file opens beside the chat…: ⌘-click closes the Files tab and opens a `file` tab -> the same tab moves to main (B1)
- terminal > openTerminal runs the attach command: the window switches to that session -> the shown session stays (B6)
- side > 3. …Open as tab…: the thread takes the shown session's place -> a guest in the parent's space, the pane beside it (B5)
- channel > View › Project channel: the tab already open comes forward -> a session's space gets its own (B2)
- remote-latency `openSideBySide`: one strip's tabs and pin -> guests and spaces (B4, B5, mostly (a))
- composer-live > ask rule, focused pane only: one strip's tabs -> a guest beside the chat (B4, B5, mostly (a))
- release-cost: the session is let go by closing its tab -> by leaving it, and it is then released as idle (B3)
- sheet-maws-live.rig `release`: middle click closes the tab -> the session is left by Close, and is then released as idle (B3)
- board-live.rig step 2: the empty chat's × -> ⌘W discards it (B3, line 51)
- load-* harness: sessions kept open are tabs of one strip -> the shown space and those shown last (B9)
- rw harness: ten open tabs; switch by tab; detach by middle click -> ten sessions shown lately; back by the sidebar row; let go by showing nine others (B3, B5, B9)

### Deleted tests, file by file

#### `shell`

**shell/transfer.test.ts**

- uses the artifact metadata project (×2): withdrawn by Binding 1 (placement rules)
- waits for metadata (×2): withdrawn by Binding 1
- Library → artifact → Show in panel (×2): withdrawn by Bindings 1 and 2
- refuses Show in panel with the project-specific reason: withdrawn by Binding 1
- T3; T4; T5 with the tab's guard refusing (C4): withdrawn by Binding 1 ("may ask another editor to close")
- T5 asks the guard then hands over; T5 with the panel retargeted (×2): withdrawn by Binding 1
- a panel showing another machine's artifact is not T5: covered by "another machine's artifact of the same id is not that tab"
- requires an open chat even with a pinned Artifacts tab; T18 and T19: withdrawn by Binding 1; the remaining refusal is covered by "alone in its space stays"
- a panel that came to show another record while the guard asked: withdrawn by Binding 1
- turns the panel's cover from refused to accepted when the machine's load arrives: withdrawn by Binding 1
- main → panel asks for no version; a new Artifacts tab asks for none: covered by "T1" (same held state)
- T8 with main losing its tab; T8 guard refusing; T8 asks the record's guard: withdrawn by Binding 1
- T8 in the same pane counts the index: covered by "the index counts the row as drawn"

**shell/transfer-drag.test.tsx**

- the singleton offers a grip only for a record; the record bar's grip: withdrawn by Binding 1

**shell/transfer-file.test.tsx**

- is one step (×2): covered by "is in one place at every moment of the move"
- opens the session's tab when the main area has none: covered by transfer.test.ts "comes back to the main area when the last tab there leaves it"

#### `keymap`

- keymap/places > refocused: the entry it is at becomes the place…: withdrawn by Rest, Back and Forward (`refocused()` is gone); covered by keymap/visits > what happens inside a space is no place
- keymap/new-chat > moves to the pane asked for when it sits in the other: withdrawn by Rest, "A new chat is a space from the start" (no pane option)

#### `stores`

**layout-model.test**

- openSession with split / how: tab: covered by "openTab, open in pane P…" and "openTab, not open: inserts…"
- a session open anywhere is activated…: covered by spaces.test "opens beside the tab in front, once…"
- reopenClosed: covered by the `popClosed` test and spaces.test "brings the tab closed last back…"
- "replacing the active session" (4 tests: unpinned session tab; pinned tab or empty pane; unpinned tab of any kind; focused pane of a split): withdrawn by the ⌘W line (supersedes I2 and X14's replacement rule)

**layout.test**

- "replacing an unstarted tab" (6) and "replacing a tab of any kind" (4): withdrawn by the same line; what still holds is in "going to a session takes no tab's place"

**layout-persist.test, "a move's ordered writes" (all but the last covered in "a move and the file")**

- to the main area…; beside the chat… (2): "…is one write, which holds both places of it"
- a failed first write…; a failed second write…; the first write failed: …recovers the store (2 orders): "the writes failing: the file keeps its last whole state…"
- a change of a held key waits…; the first write held (2 orders): "the first write held: every stored state holds each tab once…"
- at beforeunload both are sent…; every prefix of what an unload sends (2 orders): "a write still on its way at the unload…"
- a session joining while the first write keeps failing; a session joining while a move holds it; a move that opens its session's tab while another write is in flight: "a session opened while a move's write is on its way or failing…"
- under a failing first write the log grows only by…: withdrawn by Binding 7 (there is no log; each write is the current state)

#### `main`

- main/MainArea > the strip's "+" is greyed with "Not available here"…: withdrawn by Binding 5's "+" menu; New chat's greyed state is covered by MainArea "opens on an empty pane…"
- main/MainArea > the strip's "+" opens an unstarted tab in its pane…: withdrawn by Binding 5; project choice is covered by app/Toolbar "New chat starts in the folder here…" and keymap/new-chat.test
- main/MainArea > the strip's "+" brings an empty chat of the other pane over…: withdrawn by Binding 5 and the new-chat line; reuse is covered by keymap/new-chat.test
- main/MainArea > pins a tab from its context menu, and pinned tabs lead the strip: withdrawn by the move line; order, unpin and tip are covered by main/Tab "keeps a tab pinned before session tabs at the front…" and "offers a tool "Show in every session"…"
- main/Tab > is offered on artifact tabs only: withdrawn by Binding 1 (every tab can move)

#### End-to-end specs

- sessions.spec > `new chat from tab strip reuses an empty chat…`, and the tab row's "+" case in `New chat from each control…`: withdrawn by B5 (L38) and L52, because that "+" is now "Add a tool". The other controls stay covered. (`main` confirmed that the tab row has no New chat.)
- shell.spec > the "place gives way before the title" width measurements in the old `one strip…` test: withdrawn by B4 and L49, since no tab names a place.
- None. One part of a test was removed: remote > main scene, the row's Hide/Unhide, withdrawn by docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md line 79.
### Changed by the review's fixes

Changed:
- keymap/visits: a sheet over the main area closes when Back or Forward brings back its space -> it stays as that space was left (Binding 5)
- panel/host: restored Logs are pruned when their list is first shown -> all go once, from every space and either place, before anything is drawn (the close line; the Log's own rule)
- stores/layout-persist (4): after a layout read that failed, the next change or the next launch puts it right -> the read is asked again until it is answered, and nothing is written before (Binding 7)
- shell/unsaved: an artifact counts as unsaved by its header -> by what its editor holds (Binding 2)
- tools/terminal: an archived session's terminal is kept while a command is in front -> also with a background or stopped job (the archive line)
- app/Shell.panel, a pending single tool replacing a restored pin: asked for session A -> asked for no session, since one for a session that is not shown waits (Binding 6)
- library/ArtifactTab, an artifact an agent deleted: unsaved by the parked replica's own list -> by its editor's state (Binding 2)
- request-card/prompt-keys, the refusal with another pane in use: that pane was missing from the state -> it exists

Deleted:
- shell/FloatingCard > the card's body names the main pane it stands for: the mark had one reader, which now asks `session/in-view.ts`; its promise is held by prompt-keys "a prompt in the floating card, with nothing focused"
- stores/layout-persist (4, one of them a table of cases): what waits, and what is not written, after a failed read: withdrawn, since a failed read no longer ends; covered by the new cases on asking again
