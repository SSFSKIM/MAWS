# Task Board, B3 — the board in the MAWS app, and the sessions MAWS runs: execution (2026-11-29)

> **Composite:** `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child **B3** (The MAWS app's board, and sessions MAWS runs). **Parent pin:** doperpowers `5b735a282` (the composite with B1 closed and R17 ruled; the published set at version 3). The child's section in the composite ("### B3: …") is its spec. D5 (a session MAWS runs; the notice carries nothing an agent wrote) and D8 are its design, D4's one door and D5's content rule binding; X1, X2, X3 and X6 are the contracts it consumes. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design. **Ticket:** MAWS board #906 (B2's is #905).
>
> **Written against:** MAWS master `030ef33ca`, whose facts below were read. B2's execution document `docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md` on the branch `task-board-b2` at `ea74f04e9`: B3 imports what B2 builds and uses its names exactly (§7 to §15, P1 to P22, K1 to K18 are B2's). The question sheet's C5 on its branch at `63e321f16`, its M4 done: the teller the waker is built beside. doperpowers `main` at `5b735a282` (sminos 1.67.0): the composite; B1's execution document `docs/doperpowers/plans/2026-11-27-task-board-b1.md`, §1 to §5; the Task Board's published set at version 3 (digest `f0a07977a14eacb0926c57f720d1960c5701238b0f7bba61fad87a96f38b12e3`).
>
> **Read before M1:** in doperpowers, the composite's Terms ("MAWS-run session" above all), D4, D5, D8, D9 and X1 to X3 and X6; B1's document, §1 to §5; the set's `README.md` ("The telling", "The readers") and `grammar/texts.md`. Here, B2's document whole; C3's `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md`, §H and M4 (how an item that is no request is fed, placed and drawn: the model for a board item); and, before M4, the question sheet's C5 document, its "Bringing a session up" fact and §W, with the teller itself, `src/services/sheet/owed.ts` (the sibling that starts a MAWS-run session for a sheet answer), and the set's version 4 as built (doperpowers pull request #675 at `9999d2a9d`, sminos 1.68.0, digest `c2cd06efc101adf202c988f4139192a10a3e74da6ab73cdd3f886b763eff80e8`): its README's "Telling again" and the fixtures whose names begin `tell-`.

After this child the owner's Task Board is a place of the MAWS app. A row "Tasks" in the sidebar carries the count of blocking tasks; it opens the board beside the sidebar, the same list and card the local page draws, and the owner comments, declines or completes a task there. A session that holds an open blocking task says so wherever the app draws it: its glyph on its tree row, on its tab and on its Overview card is the task's mark, it stands in Needs you, and it counts in the dock's badge, whether it is running or stopped. And a session MAWS runs is told what the owner did even when its process is gone: where the act asked for a wake, MAWS starts that session in the background and has the door tell it, since sminos never starts a session MAWS runs and is the one that delivers the board's notice.

Nothing in use today changes for a machine with no task. The app's board is on where B2's switch says the board is on (Q2); the starts are behind a switch of their own, off until M5 has seen one happen with a real session (Q18).

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-29) The look: the board drawn as seven frames by the composite's writer and put to the owner, who took the recommended option at each of the four questions; the two that are this child's (the task's mark replaces the session's glyph; "Tasks" is a row of the sidebar) and what the drawing settled are "The look" (N1 to N12).
- [x] (2026-11-29) This document written against the composite at doperpowers `5b735a282` and MAWS master `030ef33ca`.
- [x] (2026-11-29) The document's adversarial review: twelve findings. Eight stand and are taken: what is quieted after a failed start, a wake the start line does not name, a release under a start, a change that moves no count, the notifier's remote path, ⇧⌘J, the acceptance's Done in M5, and that the waker be built beside the sheet's teller. Four were about a message MAWS wrote into the session it started (whose launch it is, a message the host could only queue, a write into a replaced process, a replay of MAWS's own mark) and went with that message (the next line).
- [x] (2026-11-29) The composite's writer's ruling on the last section's entry 11: MAWS writes nothing into a session. The waker starts the session as the teller does and asks the door to tell it (`tell`, the set's version 4); sminos sends the ordinary notice. "When MAWS starts a session", §20 and M4 are written for it.
- [x] (2026-11-29) The sheet's holder's answers to HR1 to HR3, and its two checks of the waker; B2's document took RB1 to RB7 (§22).
- [x] (2026-11-29) The door's `tell` built (doperpowers #675, sminos 1.68.0, the set at version 4, digest `c2cd06efc101adf202c988f4139192a10a3e74da6ab73cdd3f886b763eff80e8`); this document aligned with it as built: the three refusals and their keys, `retold` on every row, what `tell` reopens.
- [ ] The question sheet's C5 on master, and sminos 1.68.0 on doperpowers' `main`: M4 starts after both.
- [ ] B2's first landing (B2a) on master: the components, the model, the service.
- [ ] M1 — The wire, and the spine's watch.
- [ ] M2 — The place: the Tasks row, the page, the acts.
- [ ] M3 — The mark: a blocking task on its session.
- [ ] Landing B3a (M1 to M3).
- [ ] M4 — The waker: a start for an act that asked for one.
- [ ] M5 — Live on the Mac runner; the built look; the starts turned on.
- [ ] Landing B3b (M4, M5).

## Words this document adds

The composite's Terms define task, the board, asker, thread, target, outcome, notice, the start line, the door, surface, wake and MAWS-run session. B1's document adds the store's steps and the published set; B2's adds the board's service, the snapshot, the stamp, the board's switch, the stand-in, the look, the frames and the holder. Each keeps that meaning here. Added:

- **The app's board** is the board as a window of the MAWS app draws it: B2's components over this machine's `mawsd`.
- **The Tasks row** is the sidebar's row that opens it. **The page** is the app's place beside the sidebar that a row of the sidebar opens over the tabs (a `Destination`, `src/shared/ipc/schema/layout.ts`); Projects and Artifacts are pages today.
- **The watch** is the part of the spine that follows the store's stamp and keeps the last snapshot read (`src/services/task-board/watch.ts`).
- **A board item** is the attention item that stands for one open blocking task on the session that is its target (§19). **The task's mark** is `□` (U+25A1) in the warning tone, named "Task for you".
- **The waker** is the part of the spine that starts a MAWS-run session for an act that asked for a wake (`src/services/task-board/waker.ts`). **A start** is one such bringing-up of one session. **Due** is said of a waiting outcome the waker would start a session for (Q14). **The teller** is the question sheet's part of the spine that starts a session for a sheet answer (`src/services/sheet/owed.ts`).
- **`tell`** is the act of the door (the set's version 4) by which a deliverer has the board's notice sent for outcomes the door sent nothing for; an outcome it reopened is **retold**. **The telling** is that notice, sent and delivered by sminos to a session the waker started.
- **The wake switch** is `MAWS_TASK_BOARD_WAKE` and the constant behind it (Q18).

Interface sections are numbered §16 to §22, on from B2's §7 to §15, so a number names one place across the unit's documents. Decisions are Q1 to Q23; the look's settlements are N1 to N12; the acceptance's clauses are C.a to C.j; what is asked of the sheet's holder is HR1 to HR3 and of B2 RB1 to RB7. `R/` is `src/renderer/src/`.

## Verification

- This document: one read by `doperpowers:adversarial-reviewer`, routed by the composite's writer, before M1. "When MAWS starts a session" is read first: a wrong start launches a session nobody asked to launch, and a missed one leaves the owner's act untold.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 (the wire and the watch every later milestone reads) is reviewed before anything consumes it.
- The branch, landing B3a: doperpowers:review-code at **medium**. It is a window's wire onto a service B2's high review already read, components B2 built, and drawing.
- The branch, landing B3b: doperpowers:review-code at **high**. It holds the waker, the only code of this unit in MAWS that starts a process without a person's press at that moment. The review is given "When MAWS starts a session" and §20 as its contract and is asked for every ordering in which a session is started that should not be, started twice, or not started.
- The look: the owner's eye, on the drawn example (asked 2026-11-29) and on pictures of the built app at M5. No review by an agent stands in for it.

## How it lands

Two landings, each one pull request from the branch `task-board-b3` (Q21): B3a holds M1 to M3, B3b holds M4 and M5.

1. The landing's gates run green on its head (Concrete Steps), and its branch review is clean at the rung Verification names.
2. The hand-over to MAWS's master-landing-architect is one line: `Ready to merge: #<pr> (board #906), task-board-b3 at <sha>, holding master <sha>. Runs green: …`, each run named with its id, and for B3a the wire's minor this branch holds. The architect merges; this branch merges nothing itself.
3. Where master moved under the branch, the branch takes master and the gates run again on the merge. The collisions known: the wire's minor (the constraints below); `src/services/spine-root.ts` (one block beside B2's); `src/main/attention/notifier.ts` and `R/transcript/view/context.tsx`, which the sheet's holder's branches also edit; `src/endpoint/by-effect.ts` (HR1's block) and `src/mawsd/spine-hosts.ts` (HR2's one type). Whoever lands second rebases onto the other's edit.

## Constraints on every milestone

**Binding inheritance** (the composite).

- **One door** (D4, X2). The app changes a task only by lines handed to `sminos task act` through B2's service. It computes no verdict and decides no telling: what became of an act is what the door answered. The waker's `tell` is a line of the same door.
- **The reader, and nothing beside it** (X3). The app draws from `sminos task list --json` and `show --json`, and the waker decides from `sminos task waiting --json`. No code of this child opens `tasks/state.json`; the stamp is a `stat`. A read writes nothing.
- **The child's environment** (D4, X2). B3 starts no `sminos` of its own: every command runs through B2's service, which removes the parent session's variables (B2's P6).
- **One message an act in sminos's hands** (D5). The notice is the door's and its delivery sminos's, for a MAWS-run session whose process runs and for one the waker started alike. B3 writes into no session: no message, no steer, no operation of the engine host.
- **Nothing an agent wrote reaches an agent through this child** (D5, X6). B3 sends no text to any agent. What a started session reads is X6's notice, which is B1's.
- **A session is started only for an act that asked for a wake** (R5).
- **The published set** (X1) is the copy B2 pinned (`test/fixtures/task-board/set/`), never edited. M1 to M3 read it as B2 left it; M4 moves it to the set's version 4, whole, by B2's own rule for a newer version.
- **B2's modules are B2's** (`src/shared/task-board/`, `R/task-board/`, `src/services/task-board/service.ts`, `cli.ts`, the stand-in). B3 imports the first two through their `index.ts` and model files and adds files of its own beside the service; where it must add to a file of B2's (§20 names each), the addition changes nothing B2's tests pin. Anything else B3 needs of them is a request to B2 (§22).

**MAWS's rules.**

- **Nothing is built or run on the owner's MacBook**, not a focused test file either. A commit is verified by `scripts/ci-gate.sh <worktree> --gates …`, which tests the committed head on GitHub Actions and the project's runners; a call naming no gates is refused. Class 1a is `static,unit,probes`; an Electron group runs on the macOS lane. The live steps (M5) run on the project's Mac runner, driven by a rig.
- **An e2e red on the macOS lane is checked with CI-opt before it is believed.** The Mac runner's file-event service is degraded (MAWS #891), and suites that wait on a file event can fail there on plain master. For the same reason **no bound of this child rests on a file watch**: the watch polls (Q4).
- **Landing goes through MAWS's master-landing-architect**, by the steps and the hand-over line of "How it lands".
- **Another holder's live work is not touched**: `src/renderer/src/sheet/`, `src/services/sheet/`, `src/shared/sheet/`, `src/endpoint/`, `src/engine-host/`, `src/services/sessions/`. B3 calls what those export as it stands and edits none of the six. A change B3 needs there is a request to the sheet's holder; §22 holds the three that were asked and what was answered, and the only edits B3 makes in or beside the six are the two the holder granted (HR1's rows, HR2's type).
- **The wire moves once, in M1** (Q3). The holder's C5 and C6.1 both take `WIRE_MINOR` 67, and RL2 18 to 19 is theirs. B3 follows whatever master holds when it lands: on the branch its minor is a stand-in one above master's, renumbered at each merge of master, and the hand-over line says which number this branch holds. B3 changes nothing of RL2, and M4 moves no wire.
- **Both repositories are public.** No file, test, fixture, document, commit message or pull request carries a hostname, an address, an account, a path under anyone's home, a secret's name or value, or the version of software installed on the owner's machines. Fixtures use the set's own stand-in ids and invented text. Pictures of the built app are kept outside the repository.
- Light theme is the default and components use tokens only (`test/support/tokens-guard.test.ts`). Shapes and colours are today's. Copy lives in a `copy.ts` beside its module under the word cut's rules (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`). Charter D-1 (the engine is unmodified) binds. Board ticket 711 (no user-role message carries an agent's text) binds as a rule not to start: nothing here sends a message.

**Facts of the code**, each read at MAWS master `030ef33ca`.

- **A page is a `Destination`.** `DestinationSchema` (`src/shared/ipc/schema/layout.ts`) is a strict union of three kinds (`customize` with `view` and `show`, `library`, `projects`), stored under the layout key `destination` while a page is open. `PageBody` in `R/destination/DestinationPage.tsx` switches on the kind, keyed by it, so a change of a kind's fields keeps the page mounted. The page's name is `DESTINATION.names` (`R/destination/copy.ts`), drawn in the title bar beside Back for a kind in `NAMED_PAGES` (`R/app/Toolbar.tsx`). `layout.set` carries its value as `unknown`, so a new kind moves no wire.
- **The sidebar's destinations are written out** in `SidebarDestinations` (`R/sidebar/Sidebar.tsx`): New chat, Projects, Artifacts, Customize. `R/main/artifacts.ts` is the one way to open the library and the pattern for an opener.
- **An attention item's shape is closed across builds.** `AttentionItemSchema` (`src/shared/graph/attention.ts`) is strict and its `kind` is the enum `ATTENTION_KINDS` (`src/shared/graph/enums.ts`); `attention.changed` carries a session's whole list as an array of that schema. A kind an older app, an older daemon or another machine does not know fails that session's whole list there, not the one item.
- **A kind's line** (its character, tone and words) is `ATTENTION_HEADINGS` (`src/shared/attention/headings.ts`), typed by kind. `ACTIONABLE_KINDS` (`src/shared/attention/kinds.ts`) is shared by the renderer's Needs you, main's notifier and dock badge, and the counts a phone is told; `async_input` is in it.
- **The sheet's items are the model.** `feedSheetItems` (`src/services/sheet/attention.ts`) writes a session's fifth list through `AttentionService.setSheetItems(appSessionId, items, silent)` (`src/services/attention/service.ts`), a live projection never restored from the store, wired in `src/services/spine-root.ts` where the index is at hand (`index.sessions.getByEngineId`, `get`, `onChange`). A sheet item is of kind `async_input`, told apart by its id's prefix (`isSheetItem`, `src/shared/attention/sheet-item.ts`), which reads a bare id and the address a window holds alike.
- **Who tells a sheet item apart today**: `src/main/attention/notifier.ts`; `src/shared/attention/waiting.ts` (`waitingForms`, `placeWaiting`) and `kinds.ts` (`waitingByCall`); `R/attention/derive.ts` (`calmWaiting`) and `glyph.ts`; `R/overview/SessionCard.tsx`; `R/channel/Waiting.tsx` and `project.ts`; `R/request-card/WaitingCard.tsx` and `show-waiting.ts` (through `questionOfItem`).
- **Calm is for sheet questions alone.** `calmWaiting` holds only when every waiting item of a session is a sheet item, and `waitingTone` only when every counted row is calm. An item that is no sheet item makes its session's row, its project's count and the toolbar's badge read in the warning tone with no change there.
- **The session's glyph** is `glyphFor(record, digest, pending, listed)` (`R/attention/glyph.ts`), one derivation for the tree row, the tab, the Overview card, the hover card and the palette. It has the digest. Its inner `waitingGlyph(open)` has not, and ends with a rule that any open actionable item reads `◐` "Needs approval"; an `async_input` item reads `?` in the info tone before that. Sheet items are dropped from its input unless they are all there is.
- **What lists and what places.** `waitingRequests` lists every item for which `waitsOnAnswer` holds (it waits and its `request.requestId` is not null): the "Waiting for you" card. `placeWaiting` and `waitingForms` put a request in a transcript and raise the jump pill; they skip a sheet item.
- **The one way to a waiting item from outside its transcript** is `showWaiting` (`R/request-card/show-waiting.ts`): a Needs you row's `open` (`R/sidebar/NeedsYou.tsx`), a notification's button, ⇧⌘J. Its callers bring the session to the front first: ⇧⌘J's `openItem` (`R/attention/navigation.ts`) opens the session's tab in the focused pane and only then shows the item. An item a window holds is named by an address, which carries its machine. For a sheet item it calls the transcript actions' `openSheet`. A Needs you row writes `ATTENTION_HEADINGS[row.oldest.kind].text` as its reason and draws the list's `◐`.
- **The dock's badge** counts the sessions in Needs you that have a waiting actionable item (`updateBadge` in the notifier, through `port.badge`, `src/main/client/electron-port.ts`). An item that arrives in a list's `silent` ids is told by no notice on this machine; another machine's items reach the notifier by a path of its own (its `post`, and the loop over a machine's snapshot and live changes), which reads no `silent` and tells every new actionable item.
- **A wire namespace is registered in eight places**: `src/shared/ipc/schema/<ns>.ts`, `schema.ts` (the commands, the events, `MACHINE_EVENTS`), `names/<ns>.ts`, `grades/<ns>.ts`, `wire.ts` (the minor and its history), `src/services/command-budgets.ts`, `src/main/machines/link-surface.ts` (an event to this machine's own app), and, for a command graded by effect, a row of `BY_EFFECT` in `src/endpoint/by-effect.ts`, which `test/endpoint/by-effect.test.ts` requires. A bridged command cannot be graded `internal` (`src/shared/ipc/grades.test.ts`).
- **MAWS's launch loads the person's plugins.** `src/engine-host/launch.ts` passes `--setting-sources user,project,local`, so a session MAWS launches runs the SessionStart shell hook of a sminos installed at user scope: `sminos task remind` prints the start line at a resume and marks its outcomes shown.
- **A start line alone starts no turn.** On a resumed launch a classic SessionStart hook's context rides the next prompt (the question sheet's carriers round, recorded in C5's document). A session that is brought up and that nothing prompts sits idle with the start line unread.
- **Bringing a session up.** `SessionService.acquire(appSessionId, reason, options)` (`src/services/sessions/service.ts`) resumes a session and resolves an `AcquireOutcome` (`src/shared/sessions/setup.ts`): `ready` with `launched` and `joined`, `needs_trust`, `relay_unreachable`, `held`, `archived`, `missing_directory`, `invalid`, `refused`, or `failed`. With `requireEmptyMessage` it refuses (`refused`, reason `busy`, `PENDING_MESSAGE_REFUSAL` in `start-guards.ts`) a start that would send a message the person left waiting. An acquisition that finds a run under way with the same options joins it (`joined: true`), and one that finds a ready process answers `launched: false`: `ready` says a process holds the session, not who launched it. A record's `holder.kind` is `none` when no process holds the session, and `readRecordedRoute(record.gateway)` (`src/shared/engine/route.ts`) is null for a session MAWS only discovered and never launched.
- **A spine that may not wake the host.** `mawsd` loads the spine for a command, for the endpoint, or for the engine host's events; a load that only events caused dispatches nothing to a parked engine host (`src/mawsd/spine-seam.ts`, `spine-hosts.ts`). C5's M4, done on its branch and not on master, adds `want(reason: 'sheet')` to that adapter, which marks the load wanted and resolves at a welcome, within `WANT_WAIT_MS` (60 s).
- **The sheet's teller** (C5's M4, `src/services/sheet/owed.ts`) starts a session with no process that MAWS ran last, with nothing sent: the record, the recorded route and the transcript's last writer (`lastEntrypoint`, `src/services/sheet/last-writer.ts`, against `OWN_ENTRYPOINT`) first, then `want`, then the welcome's capability, then `acquire` with `requireEmptyMessage`, with a ladder of retries (`START_RETRIES_MS`). It is not counted by the root's `Work`.
- **What the root waits for.** `SpineRoot.settled()` waits for what its parts track in a `Work` (`src/services/work.ts`) before a release or a yield stops the parts and closes the index. A part that works on its own schedule and tracks nothing can be running when the index closes.
- **What enters a session from elsewhere is read once**, by `src/shared/engine/arrival.ts`, for the live normaliser, the backfill and the reader of another machine's rows. A peer's frame is an arrival of class `peer` and draws no person's bubble: the `tasks` notice in a running session is one. The person's own prompt is never an arrival, but for MAWS's own texts, read whole (`personsText`: its answer envelope, its consent message). A session MAWS runs receives a peer's frame through sminos's delivery for its lane, which settles when the session's observer admits a model request that holds it (the composite's baseline 5).
- **The Electron suites run with the page off**, and the board with it (`launchEnvironment`, `e2e/support/scratch-env.ts`; B2's §11). `e2e/support/launch.ts` gives each launch a scratch sminos home, and `e2e/lane-a.spec.ts` drives a terminal session's stand-in there, with C3's seeded records.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section. Shapes and constants are in §16 to §21.

**Where the board lives in the app.**

- **Q1 · The board is a page, the destination kind `taskBoard`, and it carries the chosen task.** `{ kind: 'taskBoard', task: <id> | null }`: `null` is the list, an id the list with that task's card, as `customize` carries `view` and `show`. The field is what "Open" on a session's card, a Needs you row and a line of "Waiting for you" set, and it is B2's "the chosen task and a way to choose one" for the app. A page and not a tab, because the owner chose a row of the sidebar that opens beside it as Projects does (N1, N3). The Closed tab and a chosen tag are the view's state and are not stored, as on the local page (B2's P17). A stored page of this kind is read by an older build as no page: its union is strict, and hydration falls back to the tabs.
- **Q2 · One switch turns the board on, B2's.** The spine asks B2's `boardOn` (`src/services/task-board/on.ts`) once, at its start. Off: `taskBoard.state` answers `{ on: false }`, the watch never runs, no board item is fed, the sidebar draws no Tasks row, and the other commands answer what B2's service answers them. So the app's board appears on a machine at the landing that turns the local page's on, or under `MAWS_TASK_BOARD=1`, and never before the service under it has run against the real command. A second switch for the app alone was weighed and not taken: two switches for one board can disagree, and a terminal's line would then name a board the app does not show.
- **Q3 · The app reaches the service over a namespace of its own, `taskBoard`.** Five commands owned by `machine` and one event (§16). A window never opens a socket to `mawsd` or a file under the sminos home. Each command is graded by effect with a `no-rule` row (HR1), as `sheet.*` is: callable by a window on this machine and refused to every caller the endpoint carries, until B4 reads what each does for a remote one. `taskBoard.act` takes the lines as the text a window wrote, and the service's own reading of them (B2's P10) is the only one: nothing between a window and the door parses a line and writes it again.
- **Q4 · The spine watches the stamp by a poll and reads when it moves; a window is its own clock while it shows the board.** The watch reads the stamp every 500 ms (B2's P7, and the same reason: no bound rests on a file event) for as long as the spine is loaded and the board is on, since a session's mark must be right when no board is on screen. A moved stamp is one `sminos task list --json` and, when it is answered, one `taskBoard.changed`, which carries the store's `seq`: a write that moves no count (a `shown`, a `seen`, a comment) is still a change a window must read for, since a card on screen draws what it wrote. With no store the stamp says so and no command runs: an absent store is an empty board. For what changes with no write (a session stopping, a thread ending) the watch reads again every 30 s, and a window whose page is on screen and visible reads `taskBoard.board` every 4 s (B2's P8). The watch's reads and the windows' share the service's rule that a caller is answered by a run started after it asked (B2's P9).
- **Q5 · A new press needs a card read since the window last lost this Mac.** B2's P21 for the app: the store's generation starts when the window's link to its own machine's daemon is ready, a task is current once a read that carries it, started in that generation, has been applied, and a link that leaves ready makes every task not current, the board staying on screen. `host.current` answers from it. A line already pressed is offered again as it was.
- **Q6 · Opening the board at a task is an address, and writes nothing.** "Open" on another surface of the app sets the destination's `task`. B2's rule stands as it is (P13): `seen` goes at a press of the task's row or at the first press or key inside its card. A second rule for the app (an Open is a deliberate act, so it clears "Updated") was weighed and not taken: the mark would be cleared before the card was read, which is the failure C3's S14 names.
- **Q7 · Whether a gone MAWS-run asker gets the wake's box is read with the board.** The app's host answers `wakesMawsSessions` from the last read's `wakesMaws` (B2's optional field on a read), which the service fills from the waker: true only where the wake switch is on and the waker runs. Until then the card draws its sentence without the box and the line carries `wake: false` (B2's P12), so nothing is stored that the waker would act on later: an outcome whose `wake` is false is never due (the predicate's first row), whenever it was stored.

**How a blocking task marks its session.**

- **Q8 · A board item is an attention item of the existing kind `async_input`, told apart by its id.** Its id is `board:<task id>`; `isBoardItem` reads it bare and as an address. No kind is added to `ATTENTION_KINDS`: the item's schema is closed and travels in whole lists, so a new kind would empty the attention of every session that holds a task in an older app on this machine and in every window on another machine. C3 made the same choice for the same reason (its S10). The cost is the one C3 paid: every place that would read the kind's words or tone for an item reads it through one function (`headingOf`, §19), and a build that does not know the prefix reads a task as "Question waiting" and opens its session, which is what such a build reads of a sheet question today.
- **Q9 · The session marked is the task's target, and only for an open blocking task whose target has not ended.** The target (X3) is who would be told, so after a `/clear` the mark moves to the successor with the task. A task whose target's state is `ended` marks nobody; one that is `running`, `stopped`, `gone` or `unknown` marks its session. The item is fed only where the index holds a session with that engine id, and never for an archived one. A needed or an optional task marks no session. A session the app has no record of has no row to mark: its tasks are on the board alone.
- **Q10 · Board items are a sixth list of the attention service, projected from the watch's snapshot, and silent.** Never restored from the attention store, built again from the first snapshot after a start. MAWS's notifier tells none, in the app or to the system: the machine's notification for a new blocking task is the asker's mod's (D8; B1's M4), and a second one from MAWS would announce the same task twice. Two things make it so. Every board item is given as silent at every projection, which quiets this machine's; and the notifier passes over a board item's id before it posts anything, on its local path and on its path for another machine's items, which reads no `silent`. The item counts in the dock's badge and in Needs you, as every `async_input` item does.
- **Q11 · The task's mark takes the glyph only when nothing else in the session waits.** `glyphFor` reads the open actionable items without the board items first; whatever that gives (a question, a plan, an error, an approval, a sheet question standing alone) is the glyph. With none, an open board item gives `□` in the warning tone, labelled "Task for you", pulsing while the digest's phase is `working` or `starting`, and for a listed row while its word is `busy`. A sheet question beside a task gives the task's mark: C3's L5 draws the calm glyph only when sheet questions are all that waits. The Needs you row keeps the list's `◐`, in the warning tone.
- **Q12 · A board item of this machine opens the board at its task, and nothing else.** `showWaiting`, the Needs you row, ⇧⌘J, a notification's button, the line in "Waiting for you", the Overview card's and the channel card's line and the hover card all end in `openTaskBoard(task)`, and they get there before any session is brought to the front: a way in that opens the session's tab first and the item second (⇧⌘J today) is given the board item first and moves no tab. The item's machine is read from its address: another machine's `t7` is another store's task and never opens this machine's `t7`; until B4 it goes where that machine's session goes, with no board. It mounts no request card, no form and no sheet, raises no jump pill and marks no call: `waitingForms`, `placeWaiting` and `waitingByCall` pass over it. Nothing is closed from a line. Where a surface has no board of this machine to open (desk-web; a window drawing another machine's session), the line reads the same and offers no Open; B4 gives it one.
- **Q13 · A board item changes nothing of the session it marks.** It is in no digest (a session with a blocking task that is working reads working, and its glyph pulses for that), holds no process, is in no table of the engine host, and has no request view (`attention.request` answers none). A board item carries no agent: a task a subagent assigned marks the session, never the subagent's row.

**The start.**

- **Q14 · The waker starts a session for an outcome that waits, asked for a wake, was sent nothing, was not retold, and is less than three days old, in a session MAWS ran last and can resume.** Exactly: a row of `waiting --json` whose `wake` is true, whose target's `runner` is `maws` and `state` is `gone`, whose `send` is null or `{ state: 'none' }`, whose `retold` is null, and whose `at` is within three days; and the index holds a record for the target's session that is not archived, whose `holder.kind` is `none`, that MAWS has launched (`readRecordedRoute` not null), and whose transcript MAWS wrote last. Five parts of it are this child's.
  - *Sent nothing.* An act that found the session running was answered `now`, and a notice was written for it (`send` is `due` or `sent`); the session read it, or sminos held it. That outcome still waits until a start line names it, and its `wake` is still true. Starting the session for it when its process later goes, which in MAWS is every idle session sooner or later, would launch a session to say what it has already read. `send` null with `wake` true is what the door writes for `told: maws`; `none` is a sending that could write nothing. `due` is the door's to resolve and is looked at again at the next pass.
  - *Three days.* The composite gives a terminal thread three days in which a wake that was asked may still arrive (D7). Past them the owner's act is old news: it is named at the session's next start and starts nothing. Without a horizon, the first load after this child lands would start a session for every such outcome the store ever kept.
  - *A session MAWS can resume.* Lane B says a session's controller is the MAWS app; it does not say this daemon's index holds it, or that it was not archived or deleted there. For any other session nothing is started, and its start line stands.
  - *MAWS ran it last.* The reader's `runner` is the controller's lane as sminos recorded it; the teller asks the transcript itself who wrote last. The two can disagree for a session MAWS launched once and a terminal resumed since, and a session a terminal ran last is not MAWS's to start. The waker holds to both (the holder's check).
  - *None was asked for yet.* An outcome the door already reopened (`retold`) is never due again, whatever became of that notice, a sending that ended `none` because the session stopped included: this is what ends a wake, and it is in the store, so it holds across a restart. The first, third and this part are also exactly what `tell` reopens (`wake` true, not shown, `send` null or `none`), so the waker starts for nothing the door would pass over. Whether the session is a member of a project is not part of the test: membership can land after the launch, and the door answers `not-addressable` until it has.
- **Q15 · MAWS starts the session and writes nothing into it; the door tells it.** Having brought the session up, the waker hands the door one `tell` line a task, naming the session and that task's due keys. The door reopens those sendings and sends the board's ordinary notice to the target as it stands, by sminos's delivery for a session MAWS runs, which is the path the acceptance already names for a running one. The notice opens the session's turn; the start line, where sminos's hook ran in the launch, is in that prompt's context. Why not a message of MAWS's own, which this document first built: a second deliverer of the same news needs everything a deliverer needs (to own the launch, to bind its write to it, to know the write was made before marking anything, to mark through the door), and sminos has all of that for every notice already. The cost is that the door needed an act it did not have, which the composite's writer adds (the set's version 4), and that a session in no project cannot be told this way: it is started, asked for along the ladder, and given up quietly (the start's second table).
- **Q16 · An outcome is told by `tell` once, and a session can be started twice only across a death.** The waker keeps nothing on disk; the door's `retold` is the record. What a death leaves: before the launch, nothing, and the next load starts the session; after the launch and before `tell`, a session that is up and untold, due again once its process goes, so it is started a second time and told once; after `tell`, nothing: the outcome is retold and never due. A second `tell` for a key reopens nothing.
- **Q17 · Any `ready` is told, and one start runs at a time.** The waker does not ask whose launch it is: sminos delivers to the session by its id, to whatever process holds it, so a launch the app or the sheet's teller made in the same moment is told as the waker's own would be. The start is refused where it would send a message the person left waiting (`requireEmptyMessage`). MAWS marks nothing `shown`: the start line does, where it runs, and where it does not the outcome stays unshown, is no longer due, and is named at a later start (D9: nothing proves a read).
- **Q18 · The starts are behind a switch of their own, and happen only while the spine is loaded.** `MAWS_TASK_BOARD_WAKE=1` turns the waker on and `0` off; with neither, the constant `BOARD_WAKE_DEFAULT_ON` decides, false until M5 sets it true after its live steps pass. Off, the waker reads nothing and starts nothing, and `wakesMaws` is false, so no surface offers the box; the same under a sminos that does not know `tell`. The waker is a part of the spine: an act made while no spine is loaded (the app closed, no page asked for) is acted on at the next load, within Q14's three days. `mawsd` loading a cold spine at every change of the store was weighed and not taken: it would load the services for every task of every terminal session on a machine where MAWS runs none.
- **Q19 · A parked engine host is woken through the teller's `want`, and nothing but a resume is asked of the host.** The start calls `host.want('board')` before the acquisition, on the same host object the teller is handed; M4's pull request widens the reason's type (HR2), and M4 starts after C5 is on master. The waker reads no capability of the welcome: an engine host of before this child is launched on as a new one is.
- **Q20 · Nothing is drawn for the telling.** It is the board's notice, a peer's arrival, and the transcript draws it in a session the waker started as in any other. An arrival class and a recognised sentence, which this document carried while MAWS wrote the message, are gone with it, and HR3 with them.
- **Q22 · The waker is the teller's sibling, and quiets an attempt, never a session.** "Built on the teller" says what is taken from `owed.ts` and where the waker differs. Its own rule for failure: the keys a failed start was for are tried again on the teller's ladder and then at a recheck every ten minutes, for as long as they are due; a due key that was not among them begins at once; a welcome of the host and a change of the session's index row begin again without waiting.
- **Q23 · A release cancels a start that has not launched and waits for one that has.** The waker's passes are tracked by the root's `Work`. Before the acquisition is called a stop ends the pass at once; after, the launch and one `tell` run to their bounded end ("Release").

**The landings.**

- **Q21 · Two landings.** B3a is M1 to M3: the app's board and the mark, each provable on the gates over B2's stand-in, on under B2's switch. B3b is M4 and M5: the waker, off by default until its live run, reviewed at high as a diff of its own, after C5 is on master.

## The look

The composite fixes where each thing is and how it behaves; it does not fix appearance, and it leaves to the owner how a blocking task marks its session. This repository settles appearance for a new surface as the question sheet's children did: a drawn example goes to the owner with questions, and the answers are recorded verbatim. That is done, once for B2 and B3 together.

**The drawn example** is one static page of seven frames at real size, in the app's light-theme tokens and today's shapes, with invented names and text. It is kept outside the repository with its generator by the composite's writer, who hands it to M2's and M3's executors with the milestone; nothing of it is copied in. The owner saw the frames and objected to none, so the drawn example is the look: where this document's words and a frame differ on spacing, emphasis or what recedes, the frame holds; where a rule below is later than the frames, the rule holds, and "What the frames do not show" lists each such place. B2's document lists the seven. Two are this child's own:

- Frame 1, where the board lives in the app: a row of the sidebar (taken), a button in the title bar, a section of the sidebar.
- Frame 6, how a session with an open blocking task is marked: the task's mark in the glyph's place (taken), a badge beside the glyph, Needs you and the counts only; and under them what is the same in every option, the session's own "Waiting for you" card, and a task whose asker has ended.

Frame 2 is the page B3 mounts (B2's components at 1200 px, under the title bar's Back and "Tasks"), and frame 5's MAWS-run asker is the card B3 turns the box on for. Frames 3, 4 and 7 bind nothing here.

**The owner's answers** (2026-11-29, on the drawn example), verbatim, each the recommended option:

1. Frame 6, how a session with an open blocking task shows it (its sidebar row, tab and Overview card): "The task mark replaces the glyph (Recommended)".
2. Frame 1, where the board lives: "A 'Tasks' row in the sidebar (Recommended)".
3. Frame 2, how the list and card are arranged: "List beside the card (Recommended)".
4. Frame 5, the wake choice for a stopped asker: "A checkbox on the card (Recommended)".

The first two are B3's alone. The third and fourth are the shared components' (B2's K1 and K9), which the app draws as B2 built them.

**Settled**, each with the milestone it lands in. What the drawing settled without a question the owner saw and did not object to.

| | what is settled | by | lands in |
|---|---|---|---|
| N1 | **"Tasks" is a row of the sidebar**, among its destinations, under New chat and above Projects, in that row's shape with an icon of its own (a ticked box). It reads as current while the board's page is open. | the owner (answer 2) | M2, `TasksRow.tsx` |
| N2 | **The row's count.** The number of open blocking tasks, at the row's right, with the task's mark, in the warning tone. With none blocking, the number of open tasks, muted, with no mark. With none open, nothing. | the drawing | M2; the counts M1 |
| N3 | **The board opens as a page beside the sidebar**, as Projects does: the title bar reads Back and "Tasks", and the page takes everything beside the sidebar. In it, B2's list of 340 px with the chosen task's card beside it; below 900 px of the page's own width the list stands alone and a task opens in its place (K1). | the owner (answers 2 and 3) | M2 |
| N4 | **The task's mark takes the glyph's place.** `□` (U+25A1, the weight of today's `○` and `●`) in the warning tone, named "Task for you", on the session's tree row, its tab and its Overview card, from the moment the task is assigned until it is closed. Nothing is added to a row. | the owner (answer 1) | M3, `glyph.ts` |
| N5 | **It pulses while the session is still working.** | the owner (answer 1) | M3 |
| N6 | **A request inside the session keeps the glyph until it is answered**: an approval, a question, a plan, an error. The task's mark returns when nothing else waits. | the owner (answer 1) | M3 (Q11) |
| N7 | **The session stands in Needs you** under the list's usual `◐`, in the warning tone, running or stopped, and counts in the Overview button's badge and the dock's. A session whose only waiting items are sheet questions stays calm (the sheet's L5 is untouched). | the drawing | M3 |
| N8 | **A needed or an optional task marks no session.** A task whose asker has ended marks and counts no session; it keeps its place on the board, and the Tasks row counts it. | the drawing | M3 (Q9); the count M1 |
| N9 | **The Overview card** of such a session: the mark; "Task for you" where its activity word stands; its last line as today; then one line a blocking task in a bordered row: the id faint, the title, and "Open" at the line's end, which shows the board at that task. Nothing is closed from there. | the drawing | M3, `SessionCard.tsx` |
| N10 | **In "Waiting for you"** a task is one line: the mark, the title cut with an ellipsis, "waiting" and its age, among the session's other lines by age. Choosing it shows the board at that task. A task raises no jump pill in the transcript, as a sheet question raises none. | the drawing | M3, `WaitingCard.tsx` |
| N11 | **A session the app has no record of** is on the board alone: no mark, no Needs you row. | the drawing's author, from the code | M3 (Q9) |
| N12 | **A MAWS-run asker that is not running gets the same wake checkbox** as any stopped one, ticked on a blocking task, over B2's sentence for it (K9, K10), once MAWS acts on such a wake. | the drawing; when, by this document | M4 (Q7), on at M5 |

**What the frames do not show, and what is built there.**

- **A session MAWS started** draws the board's notice as it draws any message from the program `tasks`; nothing is built for it (Q20).
- **The sidebar's hover card** for a session whose shown item is a task: the mark, "Task for you" and the title, and its button opens the board at the task.
- **The project channel's "Waiting on you"** section: a task is N9's bordered line, once an item.
- **The Needs you row's reason** reads "Task for you" where an approval's reads "Approval needed".
- **The Tasks row when the board cannot be read** (no sminos, an old one, an unreadable store): the row with no count; the page says why in the words B2's components have for it (K16). While the board is off the row is not drawn (Q2).
- **A surface with no board to open** (Q12): the line without Open.
- **Frame 6's sidebar** draws the sheet's calm row beside the task rows; nothing of the sheet's drawing changes.
- Not drawn at all: the dark theme, keyboard focus, the OS notification (B1's), the terminal's line, the phone (B4). Tokens and the components' own focus outline carry the first two.

**The built look.** M5 photographs the built surfaces on the Mac runner (the sidebar with the Tasks row and three marked sessions, a tab strip, an Overview card, "Waiting for you", the page at 1200 px, a MAWS-run asker's card with its box, the notice in a started session's transcript) to a directory outside the repository, and hands the pictures to the composite's writer for the owner, the hover card first, since no frame shows it.

## When MAWS starts a session

The waker is concurrency-shaped: the owner acts from any surface, the door writes, the hook marks, a person, the app or the sheet's teller can start the same session, the spine can be released, and `mawsd` can die between any two steps. Its events, what it keeps, its predicate, the order of a start and what each case leaves are fixed here, before any code.

**MAWS writes nothing into a session** (the composite's writer's ruling, 2026-11-29). The waker brings the session up, as the sheet's teller does, and asks the door to tell it: `tell`, an act of the door beside `shown`, reopens the sending of the outcomes it names and sends the board's ordinary notice to the target as it stands then. The notice has one deliverer, sminos, for a session that was running when the owner acted and for one MAWS started for the act alike. What an earlier form of this section built so that MAWS could write the message itself, and what the document's review found in it (whose launch it is, a message the host could only queue, a write into a replaced process, a replay of MAWS's own mark), is gone with the write: sminos addresses a session by its id and delivers to the process that holds it, whoever launched it.

`tell` and the outcome's `retold` are the set's version 4 (its README, "Telling again"; the fixtures `tell-*`), read as built. A `tell` line names one task, the session that is its target, and outcome keys. The door resolves the target afresh in the tell's step. It refuses the line, changing no outcome, as `not-target` (the session is not the task's target), `not-running` (no process holds the target) or `not-addressable` (the target runs and is a member of no project); each refusal is kept under its key, and a new key may ask again. Otherwise it reopens each named key of that task whose outcome is not shown, whose `wake` is true and for which nothing was appended (`send` null, as the door's `maws` decision leaves it, or `none`): `send` is made `due` and `retold` set, in that step. A key that is shown, `due`, `sent` or no-wake is passed over. The verdict is `applied`, `told: "now"`, with `keys` the keys reopened, possibly none. The door then resolves each reopened sending as any due one: a running target is sent the notice; one that stopped since ends `none`. `retold` stays whatever the sending became.

### Built on the teller

The question sheet's teller (`src/services/sheet/owed.ts`, C5's M4) already starts a session MAWS ran last that has no process, with nothing sent, and it meets the same sessions. The waker is written as its sibling, in its own file.

**Taken as it stands.** One pass at a time, a trigger during a pass owing one more. The order of a start: everything that needs no host first (the record, the route, the transcript's last writer), then the statement of need (`want`), then what is due read again, then the acquisition, with what is due derived again in the stretch before the launch. The test that MAWS ran the session last, by the teller's own reader (`lastEntrypoint`, `OWN_ENTRYPOINT`). The acquisition itself, `acquire(appSessionId, 'resume', { requireEmptyMessage: true })`, how each of its outcomes is read, and that any `ready` will do: whoever launched the process, the deliverer finds it. The ladder for a start that may pass (`START_RETRIES_MS`, imported). A stop that is checked after every await.

**Where the waker differs, and why.**

- *After the launch it asks the door to tell.* The teller's deliverer is inside the session and is rung by the engine host, so the teller's start ends at `ready`. The board's deliverer is sminos, outside, and sends when the door is asked: the start ends with one call of the door.
- *It tells the host no table and reads no capability.* The teller needs a host that knows `engine.sheetOwed`. The waker asks nothing of the engine host but a resume, which every host has, so after `want` it launches on whatever host is welcomed, an older one as a new one.
- *What is quieted is an attempt, never a session.* The teller leaves a session whose retries ran out until that session's next change. For a wake that is too long: a new act of the owner's on another task of the same session must start it, and a host that comes back must be tried. The waker quiets the keys the failed attempt was for, rechecks them at a low frequency, and begins at once for a key that was not among them.
- *Its work is counted by the root.* The waker's passes are tracked by a `Work` the root's `settled()` waits for, so the index is not closed under a start.
- *What ends a wake is in the store.* The teller remembers what it tried for one load of the spine. The waker need not: the door marks an outcome `retold` when it reopened its sending, a retold outcome is never due, and that holds across a restart.

### Who acts, and on what

One waker, on the spine, started where the board's service is when the board is on, the wake switch is on, the attention list and the index are available. It reads `waiting --json`, the index and a transcript's last writer. It causes two things and nothing else: a launch (`acquire`) and `tell` lines through the door. It sends no message, claims no operation of the host, marks nothing `shown`, and hears no event of a session.

### What is kept

In memory, for one load of the spine, and nothing on disk:

- `refused`: by engine session, the keys settled by an answer that is final until the person acts. Cleared for a session when its index row changes.
- `attempt`: by engine session, `{ keys, failures, timer }`: the due keys the last failed start was for, how many starts for them failed, and the retry armed.
- `waiting`: the sessions refused for a message the person left waiting. Cleared for a session when its index row changes, and by the recheck.

What a start achieved is not kept here: it is the outcome's `retold`, in the store.

### The predicate

A row of `waiting --json` is **due** for the session `row.target.session` when all hold:

| | condition | read from |
|---|---|---|
| 1 | `row.wake === true` | the row |
| 2 | `row.target.runner === 'maws'` and `row.target.state === 'gone'` | the row's target, computed at that read |
| 3 | `row.send === null`, or `row.send.state === 'none'` | the row |
| 4 | `row.retold === null` | the row: always present from the set's version 4, null where unset |
| 5 | the read's time minus `row.at` is at most `WAKE.horizonMs` | the row; the waker's clock |
| 6 | `row.key` is not in `refused` for that session | memory |

A session is a **candidate** when a row is due for it, it is not in `waiting`, and either it has no `attempt`, or its `attempt`'s timer has fired, or a row is due for it whose key is not among `attempt.keys` (a new act: the attempt is dropped and the sequence begins again). A row whose `send.state` is `due` is not due: the door or the daemon resolves it, and the next pass reads what it became. Rows 1, 3 and 4 are what `tell` itself reopens, so the waker starts for no outcome the door would pass over. Whether the target is a member of a project is not read here: a session's membership can land after its process starts, so it is `tell`'s to say (`not-addressable`).

**A sminos that does not know `tell`.** From the set's version 4 every `waiting` row carries `retold`. A read whose rows carry none is a sminos of before it. Under it the waker starts nothing, `running()` is false, and no surface offers the box: a session started there could not be told.

### What moves the waker

One pass at a time; a trigger during a pass owes one more. The triggers: the waker's start; the watch's stamp moving; the watch's 30 s read; a change of the index; a welcome of the engine host; a retry's timer; and the recheck, every `WAKE.recheckMs`, which clears `waiting` and fires every `attempt` whose ladder ran out, for as long as either holds anything. After `stop()` no trigger is admitted and every timer is cancelled.

A pass:

1. `waiting()`. Not answered (`ok: false`): the pass ends; the next trigger reads again.
2. The candidates, ordered by their oldest due row's `seq`.
3. For each, in order, one at a time: the start.

### The start

For one candidate session. **D** is its due keys, by task. Nothing of the host is touched before step b, nothing is launched before step d, and the waker stops at the first step that says so.

- a. **What needs no host.** `sessions.byEngineId(session)`: none, or archived, or `readRecordedRoute(record.gateway)` null: D joins `refused`, one log line, stop. `holder.kind` not `none`: stop (MAWS holds a process the reader did not see yet). The transcript's last writer is not `OWN_ENTRYPOINT`, or there is no transcript: D joins `refused`, one log line, stop. That last test is the teller's and is held to as well as the reader's `runner`: sminos reads the controller's lane, and a session MAWS launched once and a terminal resumed since could read `maws` there while a terminal ran it last.
- b. **The host.** `await host.want('board')`, where the spine has it. It rejects: a failure that may pass.
- c. **The read that decides.** `waiting()` again, and from it D again: empty (a start line showed it, the session is no longer gone, the door retold it): stop. The record's `holder.kind` is read again in the same synchronous stretch as step d's call: not `none`, stop.
- d. **The launch.** `acquire(appSessionId, 'resume', { requireEmptyMessage: true })`, and by its outcome (the first table below). Any `ready` goes on, launched by this call, joined, or found already there.
- e. **The telling.** `board.tell(...)`: one `tell` line a task of D, naming the session and that task's due keys. By the door's verdict for each line (the second table below). A line refused `not-running` or `not-addressable` is asked again, as a new line under a new key, after each of `WAKE.tellAgainMs`: the door reads the engine's own record of the process and the session's membership at the tell's step, and either can land a moment after the launch.
- f. The `attempt` is dropped when every line was applied; otherwise this start is a failed attempt for the keys not retold.

| `acquire` answers | what it means | what follows |
|---|---|---|
| `ready`, however it came to be | a process holds the session | e, f |
| `refused`, reason `busy`, `PENDING_MESSAGE_REFUSAL` | a start here would send a message the person left waiting | the session joins `waiting`: the person's own continuation starts it |
| `needs_trust`, `missing_directory`, `archived`, `invalid` | final until the person acts | D joins `refused`; one log line |
| `held` | another process has taken the session | D joins `refused`; the next read finds its runner or state changed |
| `relay_unreachable`; `failed`; `refused` for any other reason; a thrown error; `want` rejected | may pass, or cannot be told apart | a failed attempt for D: a pass after the next of `START_RETRIES_MS`; after the third, at each recheck |

| the door answers a `tell` line | what it means | what follows |
|---|---|---|
| `applied`, `told: "now"`, `keys` the task's due keys | the door reopened them, marked them `retold`, and sends the notice to the target as it stands | nothing more: a retold outcome is never due again, and the delivery is sminos's |
| `applied`, with a due key not among `keys` | the door passed it over: it was shown, sent or made due meanwhile | nothing: the next read shows it not due |
| `refused`, `not-running` | no process holds the target at the tell's step; no outcome changed; the refusal is kept under that key | the same task's line again, under a new key, after the next of `WAKE.tellAgainMs`. After the last: a failed attempt for those keys. The session is up and untold, and is due again once its process has gone |
| `refused`, `not-addressable` | the target runs and is a member of no project yet; no outcome changed; kept under that key | the same ladder, under new keys. After the last the waker gives up quietly: those keys join `refused`, one log line, no failed attempt. The start line names the act |
| `refused`, `not-target` | the task's target is another session now (a `/clear` since the read); no outcome changed | nothing: the next pass reads the store, and the new target is judged by the predicate |
| any other verdict (`unknown`, `refused` for a reason this build does not know) | the door will not tell these | D's keys of that task join `refused`; one log line |
| the call not answered, `busy` or `failed` | no verdict was heard | `tell` itself sends the same bytes again (§20); still unanswered, a failed attempt |

**Where a start is decided.** At step c's read and the holder read before the launch. After the launch the waker decides nothing: which process the notice reaches, whether it is live and whether it starts a turn are sminos's delivery, as for any notice.

**What the start line does.** Where sminos's start hook runs in the launch, it names the session's waiting outcomes in the start context and marks them `shown`, as at any start; that context is read with the session's next prompt, which the notice is. Where it does not run, a retold outcome stays unshown: it is no longer due, the notice was sent for it, and a later start names it. Nothing proves a read (D9).

### Release

The spine can be released or yield while a pass runs. Every pass is run inside `work.track`, so `SpineRoot.settled()` waits for it and the index is not closed under it. `stop()` is called when the release begins, before the root's parts stop.

- **Before the acquisition is called** (steps a to c, an await in `want` or in a read): the start is cancelled. The pass ends at `stop()` without waiting for what it stood on; nothing is launched.
- **Once the acquisition is called**: its answer is waited for, and for a `ready` the first `tell` is sent and its answer waited for. A session brought up and not told is the one thing a release should not leave. A `not-running` or a `not-addressable` then is not asked again: the pass ends, and the next load finds the outcome due once that process has gone. Each wait is bounded (the acquisition by the session service's own bounds, `tell` by the door's), so the release waits a bounded time.

### What each case leaves

| the case | what the owner sees | what the session is told |
|---|---|---|
| a Done with the box ticked, the process gone | the session starts in the background within a few seconds | the board's notice, by sminos, which opens its turn; where the hook ran, the start line in that prompt's context and the outcomes shown |
| the same, no hook in the launch | the same | the notice, if sminos can deliver to that launch; the outcome retold and unshown, named at a later start |
| a Done with the box cleared; a needed task's Done with the box untouched | nothing starts | named at its next start |
| a Done while the session ran, its process gone later | nothing starts | the notice then; named again at its next start |
| two acts on two tasks of one gone session, seconds apart | one start | two notices where the second landed before step c's read. Landed after the process ran, the second is the door's own notice (`now`). Landed in between, it is due and its session running: nothing more starts, and it is due again once the process has gone |
| the app's own Start, or the sheet's teller, acquires the session in the same moment | one process | the waker tells whoever's launch it is: the notice goes to the session, not to a launch |
| the session's queue came back paused, or holding entries | the session is up; its queue is as the person left it | the notice is in the session's inbox, and is read as sminos's delivery to a session MAWS runs has it read |
| the conversation cleared, or the task's target moved, between the read and the telling | the session that was started stays up | nothing by that `tell` (`not-target`); the new target by the predicate |
| the door does not see the process after the last retry (`not-running`) | the session is up | nothing yet; the outcome is due again once that process has gone, on the attempt's ladder |
| the started session is a member of no project through the last retry (`not-addressable`) | the session is up | nothing by a notice; the waker starts it no more in this load; named by its start line |
| the session stops between the tell's step and the door's sending | it was up for a moment | the sending ends `none` and the outcome stays retold: the waker starts no more for it, and a later start names it |
| five outcomes of one session asked for a wake | one start | five notices, one an outcome; whatever the start line named is its own count and marks |
| a wake-asked outcome the start line did not name (it names twenty) | one start | the notice, by `tell`; retold, so no start is made for it again, in this load or a later one |
| three starts failed (the relay down, the host not coming) | nothing starts; a line in the log each time | a recheck every ten minutes within the three days; a new act on another task of that session starts the sequence again at once |
| the session archived, deleted, never launched by MAWS, or run last by a terminal | nothing starts; the local page's card had offered the box (a limit, logged) | named at its next start, if it has one |
| a message the person left waiting in the session | nothing starts until the person sends or discards it | named at that start where the hook runs |
| the spine released during a start | before the launch, nothing happened; after it, the release waits for the first `tell` | as the first row, or due again later |
| `mawsd` dies after the launch, before `tell` | the session is up and idle | nothing yet; due again once its process has gone, so a second start is possible and a second notice is not |
| `mawsd` dies after `tell` | nothing more | retold: never due again |
| the app closed and no spine loaded when the owner acts from a terminal | nothing starts until MAWS's services next load, within three days | then, as the first row |
| a sminos of before the set's version 4 | no box on any card; nothing starts | named at its next start |
| an engine host of before this child | as the first row | as the first row: nothing new is asked of it |
| the wake switch off | no box on any card; nothing starts | named at its next start |

## Interfaces and Dependencies

Paths are from the repository's root. A name given here is the name that must exist at the end of the milestone that makes it; where an executor finds a better shape, it reports it and the controller rewrites this section.

### §16 · The wire (M1)

    src/shared/ipc/schema/task-board.ts
    src/shared/ipc/names/task-board.ts        exactly the keys of the schema module
    src/shared/ipc/grades/task-board.ts

    commands, each `owner: 'machine'`:
      'taskBoard.state'    input {}                    output BoardStateSchema
      'taskBoard.board'    input {}                    output B2's schema for BoardRead      // sminos task list --json
      'taskBoard.closed'   input {}                    output B2's schema for BoardRead      // list --closed --json
      'taskBoard.task'     input { task: string }      output B2's schema for TaskRead       // show <id> --json
      'taskBoard.act'      input { lines: string[] }   output B2's schema for BoardActResult // each string one line of the door, as the window wrote it
    event, to every window of this machine:
      'taskBoard.changed'  BoardStateSchema

    BoardStateSchema = { on: false }
                     | { on: true,
                         seq: number | null,                                  // the store's `seq` at the last snapshot read; null: no read was answered
                         counts: { open: number, blocking: number } | null,   // B2's boardCounts of that snapshot; null: the board could not be read
                         why: BoardUnreadable | null,                         // B2's word for it; null with counts
                         wakesMaws: boolean }                                 // Q7

`counts` is over every open task of the last snapshot, whatever its asker's state (N8). `seq` is what makes a change a change: the store's `seq` moves at every write, a `shown` and a `seen` among them, so a window knows to read again where no count moved. `taskBoard.act` has no bound on its count in the schema: more than fifty lines, a line `readLine` refuses and a `shown` are the service's refusals, answered as `{ ok: false, why: 'refused' }` (B2's §8), since a refusal is an answer and not a malformed input.

Grades: the four reads `{ floor: 'view', byEffect: true }`; `taskBoard.act` `{ floor: 'approve', byEffect: true }`, since a Done is the owner's word that something was done in the world and can start a session, nearer an approval than a message. Each has a `NO_RULE` row in `BY_EFFECT`, in a block of B3's own under the holder's comment, apart from the sheet's rows, and `test/endpoint/by-effect.test.ts` names the five in a list of its own beside the sheet's (HR1, as the holder answered it). `taskBoard.act`'s budget in `src/services/command-budgets.ts` is `BOARD_TIMING.actMs` and five seconds. `taskBoard.changed` joins `MACHINE_EVENTS` and the events `link-surface.ts` gives this machine's own app. `WIRE_MINOR` moves by one from whatever master holds, with its history's words: "the Task Board's B3 (M1): the taskBoard namespace, taskBoard.state, taskBoard.board, taskBoard.closed, taskBoard.task, taskBoard.act and taskBoard.changed".

### §17 · The spine's side (M1)

    src/services/task-board/
      watch.ts       BOARD_WATCH = { stampMs: 500, idleMs: 30_000 }
                     watchBoard(deps): BoardWatch
      register.ts    registerTaskBoard(service, watch, register): void          // the five commands

    export interface BoardWatchDeps {
      service: Pick<TaskBoardService, 'board'>; home: Promise<string>; on: Promise<boolean>;
      wakes(): boolean;                                   // false until M4 gives the waker's answer
      emit(state: BoardState): void;
      clock?: { now(): number; every(ms: number, run: () => void): () => void };   // the tests' clock
    }
    export interface BoardWatch {
      state(): BoardState;                                // what taskBoard.state answers; { on: false } while off or before `on` resolved false
      snapshot(): BoardSnapshot | null;                   // the last one read; null before the first and while unreadable
      onRead(listener: (snapshot: BoardSnapshot | null) => void): () => void;      // after every read the watch made; the feed (§19)
      onStamp(listener: () => void): () => void;          // the stamp moved; the waker (§20)
      stop(): void;
    }

The stamp is read with B2's `boardStamp(home)` (`src/services/task-board/stamp.ts`), over the sminos home, and the counts are B2's `boardCounts`. A stamp that says "no store" sets the snapshot to the empty board with no command run. A moved stamp, and each `idleMs`, is one `service.board()`; its answer sets the snapshot and the state, calls `onRead`, and emits `taskBoard.changed` when the state differs from the last one emitted in anything, its `seq` included. So every write to the store is one event, whether or not a count moved, and a read that finds nothing written is none. A read not answered (`ok: false`) sets `counts` null with its `why`, keeps no snapshot, and is tried again at the next stamp or interval. `taskBoard.board`, `closed`, `task` and `act` call the service directly; a `taskBoard.board` answered also feeds the watch, so a window's own clock keeps the marks fresh while a board shows.

In `src/services/spine-root.ts`: beside B2's service, `boardOn` (`src/services/task-board/on.ts`) asked once (Q2); when on, the watch is made and started, `registerTaskBoard` is called, and the watch is stopped with the spine's parts. When off, `registerTaskBoard` is still called over a watch that answers `{ on: false }` and starts no timer.

### §18 · The window (M2)

    src/shared/ipc/schema/layout.ts     DestinationSchema gains
                                        z.strictObject({ kind: z.literal('taskBoard'), task: z.string().regex(/^t[1-9][0-9]*$/).nullable() })
    R/destination/copy.ts               DESTINATION.names.taskBoard = 'Tasks'
    R/app/Toolbar.tsx                   NAMED_PAGES gains 'taskBoard'
    R/destination/DestinationPage.tsx   PageBody: 'taskBoard' → <TaskBoardPage task={destination.task} />
    R/main/task-board.ts                openTaskBoard(task: string | null = null): void        // the one way in, as artifacts.ts is the library's
    R/stores/task-board.ts              useTaskBoard: the state, the snapshot, the closed tasks, one task read, the BoardMemory, the generation (Q5)
                                        BOARD_SHOWN_MS = 4_000
    R/task-board-app/                   the app's side; not under R/task-board/, which is B2's portable tree and may not import the app
      TaskBoardPage.tsx                 B2's TaskBoard over the store and the host
      host.ts                           appTaskBoardHost(client: MawsBridge = ipc): TaskBoardHost
      TasksRow.tsx                      N1, N2
      copy.ts
    R/sidebar/Sidebar.tsx               <TasksRow /> in SidebarDestinations, after the New chat row
    R/styles                            the Tailwind `@source` for R/task-board, if the app's styles do not already walk it

The store reads `taskBoard.state` once the window's link to its machine is ready and at each `taskBoard.changed`. While the page is open it reads `taskBoard.board` at its opening, at each `taskBoard.changed`, and every `BOARD_SHOWN_MS` while the window is visible; `taskBoard.closed` while the Closed tab shows, at its showing and at each `taskBoard.changed`; `taskBoard.task` for the destination's task whenever the open snapshot does not hold it (a closed task's card), at its choosing and again at each `taskBoard.changed`, and after an act on a task was answered. A `taskBoard.changed` whose `seq` is the one the store already applied reads nothing. So a closed card left open in one window draws what another surface, the hook or the waker wrote (an outcome shown, a task reopened) without a count having moved. One read of a kind is in flight and one queued; an answer older than one applied is dropped. With the page closed it reads no snapshot: the row draws from the state's counts alone.

`appTaskBoardHost`: `newKey` is `crypto.randomUUID()`; `act(line)` calls `taskBoard.act` with `[lineText(line)]` and resolves the result for that one line, a call that fails or passes its budget as `{ ok: false, why: 'failed' }`; `current(task)` is the store's (Q5), and a new line for a task that is not current makes no call; `wakesMawsSessions` is the state's `wakesMaws`; `openLink` opens an `http` or `https` address in the system's browser by the app's existing way and nothing else.

`TaskBoardPage` gives B2's `TaskBoard` the snapshot, the closed tasks, `chosen` (`destination.task`), `onChoose` (`openDestination({ kind: 'taskBoard', task })`, `null` for the list), the memory and its updater from the store, and the host. It gives no `hrefOf`: the app has no address for a task. It calls `opened` nowhere (Q6; B2's §13).

### §19 · The board item, and what draws it (M3)

    src/shared/attention/board-item.ts
      export const BOARD_ITEM_PREFIX = 'board:'
      export const isBoardItem = (id: string): boolean                    // a bare id and an address alike, through isAddress and bareOf
      export const boardItemId = (task: string): AttentionId
      export const taskOfItem = (id: string): string | null               // 't7', or null for any other item
      export const localTaskOf = (id: string, local: MachineRef): string | null   // 't7' for a bare id, or an address whose machine is `local`; null for another machine's
      export const BOARD_HEADING = { char: TASK_MARK, tone: 'warning', text: 'Task for you' } as const   // TASK_MARK is B2's, src/shared/task-board/counts.ts
      export function boardItemsOf(snapshot: BoardSnapshot, appSessionOf: (engineSession: string) => AppSessionId | null): Map<AppSessionId, AttentionItem[]>
    src/shared/attention/headings.ts
      export const headingOf = (item: Pick<AttentionItem, 'id' | 'kind'>) => (isBoardItem(item.id) ? BOARD_HEADING : ATTENTION_HEADINGS[item.kind])
    src/services/attention/service.ts
      setBoardItems(appSessionId: AppSessionId, items: AttentionItem[]): void        // the sixth list; every item silent
    src/services/task-board/attention.ts
      feedBoardItems(watch: Pick<BoardWatch, 'onRead' | 'snapshot'>, set, sessions: { byEngineId, archived, onChange }): () => void
    R/transcript/view/context.tsx
      TranscriptActions gains openTaskBoard(task: string): void           // a no-op in NO_ACTIONS; the app's is R/main/task-board.ts's

One item for each task of the snapshot whose `state` is `open`, whose `class` is `blocking`, whose `target.state` is not `ended`, and for whose `target.session` the index holds a session that is not archived (Q9): kind `async_input`; `sessionId` the target's session; `request: { requestId: <task id>, toolUseId: null, taskId: null, agentId: null }`; `summary` the task's title; `createdAt` and `stateChangedAt` the task's `createdAt`; state `pending`; no expiry; no anchor. The title is text an agent wrote, shown to the person as text, as a row of the board shows it.

`feedBoardItems` projects at every read of the watch and at every change of the index (a session that appears, is archived or unarchived), sets each app session's list, and clears the list of a session that no longer has one. A snapshot of null (unreadable) leaves the lists as they were: a board that cannot be read for a moment does not unmark every session. The watch going off, or stopping, clears them.

What tells a board item apart, each by `isBoardItem` or `taskOfItem`:

| where | what it does for a board item |
|---|---|
| `src/shared/attention/waiting.ts`: `waitingForms`, `placeWaiting` | passes over it (no form, no end card, no jump pill); `waitingRequests` lists it |
| `src/shared/attention/kinds.ts`: `waitingByCall` | passes over it (it names no call) |
| `R/attention/glyph.ts`: `glyphFor`, `listedGlyph` | Q11: the others first; then `BOARD_HEADING`'s glyph, pulsing while working |
| `R/attention/derive.ts` | nothing: `calmWaiting` already reads it as not calm. A test pins it |
| `R/sidebar/NeedsYou.tsx` | the row's reason is `headingOf(row.oldest).text`; `open` for a row whose item is this machine's board item calls `openTaskBoard(task)` and moves no tab |
| `R/attention/navigation.ts`: `openItem` (⇧⌘J, a notice's button) | this machine's board item is dispatched first: `openTaskBoard(task)`, with no session opened in any pane. Another machine's goes on as any item of that machine's session does |
| `R/request-card/show-waiting.ts` | `openTaskBoard(task)` through the registered actions for this machine's, before anything of a transcript; nothing for another machine's |
| `R/request-card/WaitingCard.tsx` | N10's line; choosing it calls `openTaskBoard(task)` |
| `R/overview/SessionCard.tsx` | N9: the mark and "Task for you" come from the glyph; one bordered line a board item, with Open |
| `R/channel/Waiting.tsx`, `project.ts` | N9's line in place of a request card; a session's board items make no sheet card and are not counted among its sheet questions |
| the sidebar's hover card | the heading, the title, and a button that opens the board at the task |
| `src/main/attention/notifier.ts` | tells none. A board item's id is passed over before anything is posted, in `post` and in the loop over another machine's snapshot and live changes, which reads no `silent`; the badge's count is untouched, so its session counts there |

"This machine's" is `localTaskOf` with the window's own machine, everywhere a line or a row offers Open (Q12).

Every other read of `ATTENTION_HEADINGS[<an item>.kind]` in `R/` and `src/main/` becomes `headingOf(<the item>)`; the sweep is the executor's, and each site that draws words for an item has a test with a board item in it.

### §20 · The waker (M4)

Added to B2's modules, each beside what is there and changing nothing B2's tests pin. `tell` and `retold` are the set's version 4, as built ("When MAWS starts a session"):

    test/fixtures/task-board/set/      moved to the set's version 4 (digest c2cd06ef…80e8) or later, by B2's own rule for a newer version: copied whole from its merge commit, the provenance's digest moved
    src/shared/task-board/model.ts     BoardWaitingSchema's row, and a reader's outcome, gain `retold`: a time or null from version 4; absent only from a sminos of before it
                                       BoardTellLineSchema: the pin's act-line's `tell` member, closed: { v: 1, key, act: 'tell', task, session, keys }
                                       BoardVerdictSchema reads a `tell`'s verdicts: `applied` with `told: 'now'` and `keys`; `refused` with `reason` (`not-target`, `not-running`, `not-addressable`; any other string is read and treated as unknown)
                                       WaitingRead = { ok: true; waiting: BoardWaiting } | { ok: false; why: BoardUnreadable; detail: string }
    src/shared/task-board/lines.ts     tellLine(key, task, session, keys): BoardTellLine
    src/services/task-board/service.ts TaskBoardService gains
                                       waiting(): Promise<WaitingRead>             // sminos task waiting --json; B2's P9, a run of its own; exits read as §8's reads
                                       tell(entries: readonly { task: string; session: string; keys: readonly string[] }[]): Promise<BoardActResult>
                                       and board() answers `wakesMaws` (B2's optional field) from the waker's `running()`
    test/support/fake-sminos-board.mjs `task waiting --json` rows carry `retold` (absent under a knob that plays an older sminos); a `tell` line replays the pin's `tell-*` steps, their `world` included

**`tell` sends one prepared batch, and resends only what was not answered.** One call builds its lines once, one a task, each under a UUID minted then, in the compact form `lineText` gives, and hands that text to the door as `act` does. Where the door does not answer, or answers `busy` or `failed`, the call sends the same bytes again, twice more, `WAKE.doorAgainMs` apart, and only then returns what it last heard; the door answers a line it already took with its first verdict. A verdict that was heard is final for its key, a refusal too (the door keeps `not-running`, `not-addressable` and `not-target` under the key that asked): the waker's retry after one is a new call, new lines, new keys. `tell` is the only sender of a `tell` line. `act` goes on refusing one from a window, as it refuses a `shown` (B2's P10), and nothing of this child sends a `shown`.

    src/services/task-board/waker.ts
      export const WAKE = { horizonMs: 3 * 24 * 3_600_000, recheckMs: 600_000, tellAgainMs: [2_000, 5_000, 15_000], doorAgainMs: 2_000 } as const
      export const BOARD_WAKE_DEFAULT_ON = false               // true from M5, once its live steps pass (Q18)
      export function wakeOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean>
        // env.MAWS_TASK_BOARD_WAKE '1' or '0' decides; else the login shell's, when it is '1' or '0'; else the constant
      export interface BoardWakerDeps {
        board: Pick<TaskBoardService, 'waiting' | 'tell'>;
        watch: Pick<BoardWatch, 'onStamp' | 'onRead'>;
        sessions: { byEngineId(session: string): SessionRecord | null;
                    onChange(listener: (appSessionId: AppSessionId) => void): () => void;
                    transcriptOf(appSessionId: AppSessionId): Promise<string | null>;                       // as the teller is given it
                    acquire(appSessionId: AppSessionId, reason: 'resume', options: { requireEmptyMessage: true }): Promise<AcquireOutcome> };
        host: { onWelcome(listener: () => void): () => void;
                want?(reason: 'board'): Promise<void> };
        lastWriter?: (transcript: string) => Promise<string | null>;                                        // the tests' seam; defaults to the teller's lastEntrypoint
        work: Work;                                                                                         // the root's: every pass is tracked by it (Q23)
        clock?: { now(): number; after(ms: number, run: () => void): () => void };                          // the tests' clock: the horizon, every retry, the recheck
        log(line: string): void;
      }
      export function startBoardWaker(deps: BoardWakerDeps): { running(): boolean; stop(): void; idle(): Promise<void> /* the tests' wait */ }

`running()` is true once the waker has started and a read has shown rows that carry `retold`; false before, after `stop()`, and under a sminos that does not know `tell`.

Started in `startSpine` after the session service and the teller, only when the board is on, `wakeOn` answered true, and the attention list and the index are available; given the root's `Work`; stopped when a release begins, before the root's parts stop. `sessions.acquire` is `SessionService.acquire`, as it stands; `byEngineId` is `index.sessions.getByEngineId`; `transcriptOf` is what the teller's wiring passes; `host.want` is the same `hosts.want` the teller is handed (HR2); `onWelcome` is the link's streaming. The retries' ladder is the teller's `START_RETRIES_MS`, imported. A log line names a session by its app id and outcomes by their keys, and never a title or a note.

### §21 · Withdrawn

Nothing is built for a started session's transcript. What it receives is the board's notice from sminos, a peer's arrival, which the transcript draws as it draws that notice in any running session. The number is kept so that §22 keeps its own.

### §22 · What B3 asks, and what was answered

**Of the sheet's holder**, answered 2026-11-29; each answer binds.

| | where | what | the holder's answer |
|---|---|---|---|
| HR1 | `src/endpoint/by-effect.ts`; `test/endpoint/by-effect.test.ts` | five `NO_RULE` rows for the `taskBoard` commands | yes, and B3 makes the edit: in a block of its own under the holder's comment, not beside the sheet's rows (C6.1 rewrote those lines); in the test, a list of its own beside the sheet's |
| HR2 | `src/mawsd/spine-hosts.ts` (the adapter's `want`, bounded by `WANT_WAIT_MS`, 60 s) | `want`'s reason takes `'board'` | yes, after C5 lands: M4's pull request widens `want(reason: 'sheet')` to `'sheet' \| 'board'` and hands the same host to the waker in `startSpine`. **M4 lands after C5** |
| HR3 | `src/engine-host/normalizer.ts`, `fs/backfill.ts` | a branch each for a new carried arrival class | withdrawn by this document: MAWS writes no message, so there is none to carry |

Two checks the holder asked of the waker, and what it does:

- **MAWS ran the session last, by the transcript.** Taken: step a holds the waker to the teller's own test beside the reader's `runner`, since the two can disagree for a session MAWS launched once and a terminal resumed since.
- **An older engine host.** The teller launches nothing on a host that does not list its capability. The waker has none to read: it asks the host for a resume and nothing else. It launches on an older host as on a new one.

B3 depends on these as they stand and edits none: `SessionService.acquire` and its `requireEmptyMessage`; `AcquireOutcome`, `PENDING_MESSAGE_REFUSAL`; `readRecordedRoute`; `lastEntrypoint` and `START_RETRIES_MS` (C5's); `OWN_ENTRYPOINT`; `index.sessions.getByEngineId`, `get`, `summaryOf` and `onChange`; `isAddress`, `bareOf` and `machineOf`. The waker uses nothing of the engine host's commands, its queue or its operation ledger.

**Of B2.** B3 asked seven things (RB1 to RB7); B2's document took all seven as its own interfaces (at `ea74f04e9`), and B3 uses these names:

| | what B3 uses | where B2 has it |
|---|---|---|
| RB1 | `wakesMaws`, optional, on `BoardRead`'s success member; the page's host reads `wakesMawsSessions` from the last read | B2's §7, §12 |
| RB2 | `BoardWaitingSchema` | B2's §7 |
| RB3 | `boardStamp(home)`, in `src/services/task-board/stamp.ts` | B2's §8 |
| RB4 | `boardOn(env, login)` and `TASK_BOARD_DEFAULT_ON`, in `src/services/task-board/on.ts` | B2's §8, §11 |
| RB5 | `boardCounts(tasks) → { open, blocking }` and `TASK_MARK` (`□`), in `src/shared/task-board/counts.ts` | B2's §7 |
| RB6 | `TaskBoard`'s `chosen` prop, its `onChoose(task \| null)`, and the optional `hrefOf(task)`; it measures its own box | B2's §13 |
| RB7 | the stand-in's `task waiting --json`, and its replay of the pin's door steps | B2's §14 |

One thing B2 should know and need not build: M4 moves B2's pin to the set's version 4 and adds `retold` to the waiting row B2's schema reads, since B2's model drops a field it does not know and the waker's predicate reads this one.

**Of the composite's writer**: the door's `tell`. Built: doperpowers #675, sminos 1.68.0, the set's version 4.

## The acceptance, by clause

The composite's acceptance for this child (its B3 section, and A10), cut into the clauses a milestone can prove. "The stand-in" is B2's `sminos`; "live" is M5's real sessions and real `sminos` on the Mac runner.

| clause | what it says | proven in |
|---|---|---|
| C.a | the board as a native place in the app; its board lists what the store holds, the same tasks `sminos task list` lists | M1 (the snapshot over the wire is the command's), M2 (the row, the page, the rows in the command's order), M5 (beside the command's own output) |
| C.b | and acts through the door | M1 (a window's line reaches the command as the bytes it wrote; a `shown` from a window is refused), M2 (a card's Done hands the door one line), M5 |
| C.c | a MAWS-run session that runs receives the notice by sminos's delivery, as it receives any peer's frame; MAWS adds nothing to that path. A10: a task assigned by a MAWS-run session, completed in the app while that session runs, reaches it as the notice | M4 (no start and no `tell` for a running target, and none for an outcome a notice was sent for), M5 (a Done while its asker runs: the notice in the session's transcript, a turn started, the task closed, and nothing started or written by MAWS) |
| C.d | for one whose process is gone, whether or not sminos holds a thread record for it, MAWS finds the outcomes that wait and asked for a wake (`sminos task waiting --json`, whatever their task's state or age) and brings the session up. A10: completed with a wake while its process is gone, a closed task among them | M4 (the predicate's rows, a target with and without a thread, a closed task's outcome; over the real seam, a launch), M5 (a background start, seen) |
| C.e | for those alone (R5) | M4 (an outcome with `wake: false` starts nothing, alone and beside a due one of another session), M5 (a Done with the box cleared) |
| C.f | the session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown | M4 (the waker marks nothing; what the launch marked is no concern of `tell`), M5 (the start line in the context of the prompt the notice opened; `show --json` names the session) |
| C.g | and where it does not, by MAWS's own steer of the same words, after which MAWS marks them through the door (`shown`, a task and its session a line). As the composite's writer ruled it (2026-11-29; the last section, entry 3): MAWS steers nothing and sends no `shown`; the door's `tell` has sminos send the notice | M4 (one `tell` line a task with its due keys, after `ready`; no message, no `shown`), M5 (the `tasks` notice addressed to the started session in the project's log, and no message of MAWS's; a launch with no hook) |
| C.h | so each is acted on once | M4 (a retold key is never due, in the same load and after a restart; one start for several keys; a key the start line did not name is told and not started for again), M5 (one new process and one notice in the minutes after) |
| C.i | how a blocking task marks its session in the app is settled with the owner on drawn frames before it is built | done ("The look"); built in M3 (N4 to N11); the built pictures to the owner at M5 |
| C.j | (A10, whole) on one Mac with the released plugins, each line seen | M5 |

## Plan of Work

Five milestones in two landings (Q21). M1 is the wire and the watch, and waits on B2's first landing. M2 and M3 both wait on M1 and not on each other; M3's "Open" needs M2's opener, so M2 goes first. M4 waits on M1 and lands after the question sheet's C5 (Q19). M5 is the live gate.

### M1 — The wire, and the spine's watch

**At its end.** A window of the app can ask its own machine's `mawsd` for the board's state, its snapshot, its closed tasks and one task, and hand it lines for the door; every window is told when the board changed. On the spine a watch follows the store's stamp while the board is on and keeps the last snapshot. A remote caller is refused each command. Nothing draws any of it yet, and with the board off a spine runs no timer and no command for it.

**Touches.** `src/shared/ipc/schema/task-board.ts`, `names/task-board.ts`, `grades/task-board.ts` (new); `src/shared/ipc/schema.ts`, `names.ts`, `grades.ts`, `wire.ts`; `src/services/command-budgets.ts`; `src/main/machines/link-surface.ts`; `src/services/task-board/watch.ts`, `register.ts` (new) and their tests; `src/services/spine-root.ts` (one block beside B2's); `src/endpoint/by-effect.ts` (HR1's block, and nothing else of that file) and `test/endpoint/by-effect.test.ts` (a list of its own).

**Interfaces.** Exposes §16, §17. Consumes B2's §7 and §8 as landed: the service, `boardStamp`, `boardOn`, `boardCounts`.

**Decisions.** Q2, Q3, Q4. The watch's first read is at its start, when the stamp says a store is there. A `taskBoard.changed` is emitted only for a state that differs from the last emitted, its `seq` included, so a board read every 30 s with nothing written tells no window and every write tells each once. The process-level proof follows `src/mawsd/process-sheet-page-sheets.test.ts`: a real daemon in the test's process over a scratch profile and a scratch sminos home, the stand-in named in `MAWS_SMINOS_CLI`, the switch set.

**Does not touch.** The renderer. The attention service. Anything of B2's but the import of what it exports. The page server.

**Proves.**

- C.a: `taskBoard.board` answers the snapshot the stand-in prints for the seeded store, and `taskBoard.closed` its closed tasks; `taskBoard.state`'s counts are that snapshot's open and open blocking tasks, a task whose target has ended among them.
- C.b: a line handed to `taskBoard.act` reaches the stand-in as the bytes the caller sent; each line of the pin's `examples/rejected.json` and a `shown` line answer `refused` and no command runs; with `CLAUDE_CODE_SESSION_ID` in the daemon's environment and its login shell an act is applied (the stand-in exits 3 on seeing it).
- Within a second of the store's replace, on the tests' clock and by the poll alone, one `taskBoard.changed` with the new counts; two replaces between two polls are one event; **a write that moves no count** (the stand-in applies a `seen`, and a `shown`) is one event whose `seq` is the new one and whose counts are the old; a read every `idleMs` with nothing written emits none; a target that changes in the stand-in's targets with no write is in the snapshot after the next interval.
- With no store: `{ on: true, seq: 0, counts: { open: 0, blocking: 0 }, … }` and the stand-in was never run. With the board off: `{ on: false }`, no timer, no command. A read that fails: `counts: null` with its `why`, and the next stamp reads again.
- Each of the five commands is refused to a caller of the endpoint (`no-rule`), and `gradeOf` gives the floors of §16.

**Gate.** Class 1a; `e2e:lane-a` and `e2e:supervisor-daemon`, unchanged and green; `e2e:cross-build`, since the wire moved.

### M2 — The place: the Tasks row, the page, the acts

**At its end.** With the board on, the sidebar has a row "Tasks" with its count. It opens the board as a page beside the sidebar, under Back and "Tasks": the open tasks in the command's order, the chosen task's card beside the list or in its place, the Closed tab, and the three acts, each one line through the door. The page follows the store and the askers with no reload. With the board off the app is as master's.

**Touches.** `src/shared/ipc/schema/layout.ts` (the kind, its tests); `R/destination/copy.ts`, `DestinationPage.tsx`; `R/app/Toolbar.tsx`; `R/main/task-board.ts`, `R/stores/task-board.ts`, `R/task-board-app/` (new) and their tests; `R/sidebar/Sidebar.tsx`; the app's styles (the `@source`); `e2e/lane-a.spec.ts` and its supports (the switch, the stand-in, a seeded store).

**Interfaces.** Exposes §18. Consumes §16, and B2's §13 through its `index.ts`.

**Decisions.** Q1, Q5, Q6, Q7 (the host reads `wakesMaws`, false until M4), N1 to N3, with the frames in hand. The e2e cases join `e2e/lane-a.spec.ts`, whose launch already has a scratch sminos home and a stand-in command; they set `MAWS_TASK_BOARD=1` and `MAWS_SMINOS_CLI` through the launch's environment and seed the store from a pinned fixture's side. A case judges a read or an act by what the stand-in was handed and by the store's bytes, never by a wait on a file event.

**Does not touch.** `R/task-board/` and `src/shared/task-board/` (B2's; a fault found there is reported and fixed where it lives). The attention list, the glyph, any session's row. `R/sheet/`. The local page.

**Proves.** In `e2e:lane-a`, over the stand-in, and in the renderer's unit tests.

- C.a: the Tasks row is drawn under New chat with the count of open blocking tasks and the mark, in the warning tone; with none blocking, the open count, muted; with none open, no count (N2). It opens the page; the title bar reads "Tasks" beside Back; the rows are the snapshot's in `boardOrder` under their headings (N3). Back, Esc and a tab's choice close it as they close Projects. A task added by a replace of the store is drawn within two seconds with no reload, and the row's count moves with it. An asker that stops in the stand-in's targets, with no write, reads stopped on the row and the open card within five seconds.
- C.b: Done with a typed note for a running asker hands the stand-in exactly one line: `done`, the card's task and revision, the note, a fresh UUID, `wake: null`. A comment, and a decline with its reason, each one line. An act the stand-in was told to fail is offered again and its second line is byte for byte the first.
- The destination: `openTaskBoard('t7')` shows the board with that card; choosing a row sets the destination's task and keeps the page mounted; a stored `taskBoard` destination reopens at its task at the next launch; the same stored value read by the schema of before this child parses as no page.
- **A change that moves no count reaches an open card** (§18): two windows, the second on the Closed tab with a done task's card open; a `shown` for that task's outcome is staged through the stand-in (the pin's `shown-by-a-deliverer` step) and no count moves; within two seconds the second window has read `taskBoard.task` and `taskBoard.closed` again and the card's line for that act reads as shown. A task reopened from outside leaves the Closed tab and its open card reads open.
- An address writes nothing (Q6): opened at a task that reads Updated, the card keeps "Updated", and after ten seconds the stand-in was handed no `act`; one press inside the card then hands it one `seen`.
- Q5: with the window's link to its daemon lost and found again and its first board read held, the card's three acts cannot be pressed and `taskBoard.act` is not called; the read released, they can. A line pressed before the loss and never answered is offered again as it was.
- For a MAWS-run asker that is gone the card draws its sentence and no box, and a Done carries `wake: false` (Q7; B2's P12).
- With the board off: no Tasks row, no board read, and `openTaskBoard` shows the page with the words for a board that is off.

**Gate.** Class 1a; `e2e:lane-a` with the new cases; the Electron groups that run `e2e/shell.spec.ts` and `e2e/ux1-sidebar.spec.ts` (the workflow names them: `CLASS1_E2E` in `.github/workflows/gate.yml`), unchanged and green.

### M3 — The mark: a blocking task on its session

**At its end.** A session the app knows that is the target of an open blocking task shows the task's mark where its glyph stands, pulsing while it works; it stands in Needs you in the warning tone and counts in the badges, running or stopped; its "Waiting for you" card, its Overview card and the project channel's waiting section each carry one line for the task that opens the board at it. A request inside the session takes the glyph while it waits. A needed task, an optional one, and a task whose asker has ended mark nobody. MAWS announces no task.

**Touches.** `src/shared/attention/board-item.ts` (new), `headings.ts`, `waiting.ts`, `kinds.ts`; `src/services/attention/service.ts`; `src/services/task-board/attention.ts` (new) and `src/services/spine-root.ts`; `R/attention/glyph.ts` and `derive.ts`'s tests; `R/sidebar/NeedsYou.tsx` and the hover card; `R/attention/navigation.ts`; `R/request-card/WaitingCard.tsx`, `show-waiting.ts`; `R/overview/SessionCard.tsx`; `R/channel/Waiting.tsx`, `project.ts`; `R/transcript/view/context.tsx` and where the app's actions are composed; `src/main/attention/notifier.ts` (the two places it posts from, and its tests); every other read of a heading by an item's kind; `e2e/lane-a.spec.ts`.

**Interfaces.** Exposes §19. Consumes §17's watch and §18's `openTaskBoard`.

**Decisions.** Q8 to Q13, N4 to N11, with frame 6 in hand. The e2e cases use the lane-a support's terminal session as the asker (the seeded task's target is that session's engine id, as C3's cases give it a record's), and the stand-in's targets to move its state. Where the frames and "The look" give no words, the string is the executor's own, marked so in `copy.ts`.

**Does not touch.** `ATTENTION_KINDS`, `AttentionItemSchema` and every schema under `src/shared/ipc/` (Q8). The session's digest. `src/shared/attention/sheet-item.ts` and anything a sheet item draws. The six directories.

**Proves.**

- C.i, in `e2e:lane-a`: a blocking task whose target is the terminal session marks its tree row and its tab with `□`, labelled "Task for you"; the session is in Needs you under `◐` in the warning tone and the Overview button's count holds it; within two seconds of the store's replace, by the poll. Its "Waiting for you" card lists the task with the mark, and choosing the line shows the board at that task; so does the Needs you row, with no tab moved, and "Open" on the Overview card. The task done through the board, the mark and the row go. A needed task marks nothing. With the target `ended` in the stand-in's targets, nothing is marked and the Tasks row still counts the task. With the target `stopped`, the mark and the Needs you row stand.
- Unit: `boardItemsOf` gives one item for an open blocking task with a living target in a session the index holds, and none for a needed one, a closed one, an ended target, an archived session or a session the index does not hold; after a `/clear`'s pair the item is the successor's. The glyph: a board item alone is `□`, warning, "Task for you", pulsing for `working` and `starting` and not for `idle` or a stopped session; beside a permission prompt, a question, a plan and an error it is that item's glyph; beside a sheet question alone it is the task's. `calmWaiting` is false for a session with a board item and a sheet question, and a project's count and the toolbar's badge over it read the warning tone. `waitingRequests` lists a board item, bare and as an address; `waitingForms`, `placeWaiting` and `waitingByCall` pass over it, so with only a task waiting the jump pill is the plain arrow. `headingOf` gives the board's line for a board item and the kind's for every other.
- The notifier: a board item arriving, and one already there at the start, make no `notify` and no `attention.notified`, focused or not; its session counts in the dock's badge, and no longer once the item goes. **Another machine's board item** makes none either: in a live update of that machine's session after its first snapshot, and in a first snapshot that arrives after the startup's silence has passed; that machine's session counts in the badge as it does for any item.
- **⇧⌘J and a notice's button** (`openItem`): with a session whose oldest item is this machine's board item next in Needs you, the board opens at that task and no tab is opened or moved in any pane; with that session behind a page, the same. **Another machine's `t7`**: an item whose address names another machine, whose task id this machine's store also holds, opens that machine's session as today and never the local board, from the Needs you row, ⇧⌘J, `showWaiting` and a line's Open (which it does not offer).
- The feed: an unreadable board leaves the marks as they were; the board turned off clears them; the list is not restored from the attention store at a start; an archive clears a session's items and an unarchive brings them back.
- A surface with no board (the transcript actions' default) draws the line without Open, in desk-web's test project.

**Gate.** Class 1a; `e2e:lane-a`; `e2e:c7` (which runs `e2e/requests.spec.ts`), `e2e:transcript` and `e2e:desk-web`, unchanged and green. On landing B3a's head, Concrete Steps' whole line.

### M4 — The waker: a start for an act that asked for one

**At its end.** With the wake switch on, an act that asked for a wake and found a MAWS-run session with no process starts that session in the background and has the door tell it: sminos sends the board's ordinary notice to the session, which opens its turn. MAWS writes no message into any session. An act that did not ask, an act a notice was sent for, an act the door already retold, an act older than three days, a session MAWS cannot resume and one a terminal ran last start nothing. A started session that is a member of no project is asked for along the ladder and then left to its start line. A card for a gone MAWS-run asker offers the wake's box, in the app and on the local page. With the switch off, which is the default until M5, or under a sminos that does not know `tell`, none of this exists.

**Starts after** two things are on their mains: the question sheet's C5 (the holder's answer to HR2: the teller's `lastEntrypoint`, `OWN_ENTRYPOINT`, `START_RETRIES_MS` and the adapter's `want`), and sminos 1.68.0 with the set's version 4 (doperpowers #675: `tell`, `retold`).

**Touches.** `test/fixtures/task-board/` (the pin moved to version 4, its provenance); `src/shared/task-board/model.ts`, `lines.ts` and their tests; `src/services/task-board/service.ts` (`waiting`, `tell`; `board()` fills `wakesMaws`), `waker.ts` (new) and its tests; `test/support/fake-sminos-board.mjs`; `src/services/spine-root.ts`; `src/mawsd/spine-hosts.ts` and `spine-seam.ts` (HR2: the reason's type, and nothing else); a process-level suite in `src/mawsd/process-spine.test.ts`'s way; `docs/tech-debt-tracker.md`.

**Interfaces.** Exposes §20. Consumes §17's watch, B2's service and stand-in, and the session service, the index, the teller's exports and the hosts as they stand.

**Decisions.** Q14 to Q20, Q22, Q23, and "When MAWS starts a session" whole: the predicate, the order of a start, the two tables and "Release" are the contract, and a case the tables do not name is reported before it is built. The door's lines and verdicts are the pin's, never written from sminos's code: the model is held to every `tell-*` fixture's `stdin` and `stdout` (`tell-sends-now`, `tell-again`, `tell-after-none`, `tell-passes-over-no-wake`, `tell-not-the-target`, `tell-not-running`, `tell-not-addressable`, `tell-new-key-after-not-running`). The executor reads `owed.ts` first and keeps the waker's pass, its re-derivations and its stop checks in that file's shape, so one reader can hold both. Limits logged in `docs/tech-debt-tracker.md`, one row each: a session can be started twice after a daemon's death between the launch and `tell`, and is told once (Q16); the waker runs only while the spine is loaded (Q18); the local page offers the box for a session this MAWS cannot resume; a session in no project is started and told by no notice; a sminos older than the set's version 4, resolving a first sending at the very moment a `tell` reopens it, can overwrite the reopened one (the set's README, "A sending's identity"); a launch where sminos's hook does not run leaves a retold outcome unshown until a later start; a build that does not know a board item reads it as "Question waiting".

**Does not touch.** The door's decision of what to send, and to whom. Any message into any session: no `session.send`, no steer, no claimed op. `shown`. The transcript. The six directories, beyond HR2's one type. Every schema under `src/shared/ipc/`. `BOARD_WAKE_DEFAULT_ON`, which stays false.

**Proves.** In `waker.test.ts`, on a fake session service, the stand-in door and the tests' clock; then over the real seam.

- C.d, the predicate, row by row: a row with `wake: true`, runner `maws`, state `gone`, `send: null` and `retold: null` is due, with a project on its target and with none, and so is one with `send.state` `none`, for a target with a thread and one with none, for an open task (a comment) and a closed one (a done, a decline). Not due: `send.state` `sent` or `due`; a `retold` time, whatever its `send` became (`sent`, or `none`); a runner `terminal`; a state `running`; an `at` older than `horizonMs`. A due row for a session the index does not hold, an archived one, one MAWS never launched, one with no transcript and one whose transcript a terminal wrote last start nothing, reach no host (`want` is not called) and are refused; a record whose holder is not `none` starts nothing.
- C.e: a row with `wake: false` starts nothing; with a due row of another session beside it, only that other session is started.
- C.c: for a running target nothing is launched and the door is handed no `tell`, whatever its rows.
- C.g, the telling: after `ready`, the stand-in is handed one call whose lines are one `tell` a task of D, each naming the target's session and that task's due keys and no other key, a non-wake row's and a sent row's among those left out; each line parses as the pin's `tell` line and differs from `tell-sends-now`'s only in its key, task, session and keys. The fake session service saw no send, no steer and no operation, and the stand-in no `shown`.
- **Any `ready` is told**: the acquisition answering `launched: true`, `launched: true, joined: true` and `launched: false` each ends in the same one `tell`.
- C.h: after an applied `tell` the stand-in's rows carry `retold` and another pass starts nothing, in the same waker and in a new one over the same store (a restart); two due rows of one task make one line with both keys, two tasks one call with two lines, and one start; a due row that appears for a session mid-start is not a second `acquire`.
- **A wake the start line did not name**: twenty-one outcomes wait and the only due one is last by `seq`; the fake's launch marks the first twenty shown, as the hook would; the `tell` names the twenty-first alone; the launch is stopped and its target read `gone`; another pass starts nothing, and that outcome is retold and unshown in the store.
- **`not-running`** (the pin's `tell-not-running`, then `tell-new-key-after-not-running`): the stand-in refuses the first `tell` so and applies the second: a new line under a new key after `tellAgainMs[0]`, never the refused key again, the outcome retold once, the attempt dropped. Refused through the last of `tellAgainMs`: no more lines, a failed attempt for those keys, nothing in `refused`; the target read `gone` again, the ladder starts it again and tells it.
- **`not-addressable`** (the pin's `tell-not-addressable`): asked again on the same ladder under new keys, and applied once the stand-in's world gives the session a project. Refused through the last: the keys join `refused`, one log line, no failed attempt and no retry armed; with the target read `gone` again, another pass starts nothing in this load.
- **`applied` with no key** (the pin's `tell-again`, `tell-passes-over-no-wake`): nothing more is sent and nothing is refused. **A sending that ended `none`** after an applied `tell` (the stand-in's world stops the session between the step and the sending): the row reads retold, and no pass starts for it again.
- **`not-target`** (the pin's `tell-not-the-target`): nothing more is sent for that task, nothing is refused, and the next pass judges the new target by the predicate. Any other refusal: that task's keys are refused, logged.
- **The door not answering** (§20): the stand-in applies the first sending and its answer is dropped; the call's second sending is byte for byte the first, the door answers the first verdict, and the store holds one `retold` an outcome. Three sendings unanswered: a failed attempt.
- **Quieting and recovery** (Q22): three failed starts for a session's key arm no fourth retry; with the index unchanged, a second act on another task of that session is started at once; with nothing new, the recheck starts the first again after `recheckMs` once the fake's failure is lifted, and a welcome of the host does so without waiting for it; a failure that outlives the horizon is never started.
- Each row of the acquisition's table, with the session service's real shapes: a retained message (refused, the message still retained, the session in `waiting` until its own change or the recheck); `needs_trust`, `missing_directory`, `archived`, `invalid` and `held` (refused, logged, and tried again after that session's index row changes); `failed` and `relay_unreachable` then recovery through the ladder; `want` rejecting.
- Step c: a row shown, retold, or a target no longer gone, between the first read and the second starts nothing.
- **Release** (Q23), each with the tracked `Work` read: `stop()` while the start awaits `want`, and while it awaits step c's read: `settled()` resolves without waiting for either, `acquire` is never called, and a retry's timer that would have fired does not. `stop()` while `acquire` is unanswered: `settled()` does not resolve until the acquisition answered and one `tell` was answered, and then does; a `not-running` or a `not-addressable` then arms no retry. No trigger arriving after `stop()` begins a pass.
- **A sminos of before version 4**: with the stand-in's rows carrying no `retold`, nothing is started, `running()` is false and `taskBoard.state.wakesMaws` is false.
- The switch: off, `startBoardWaker` is not called, `taskBoard.state.wakesMaws` is false and a read carries no `wakesMaws`; on, over rows that carry `retold`, both are true and B2's card draws the box for a gone MAWS-run asker, ticked on a blocking task, a Done carrying `wake: true`.
- No log line holds a title, a note or an alias.
- Over the real seam, a real daemon over the built bundles and a scratch profile whose index holds a session MAWS launched and wrote last, with no process: a due outcome staged in the stand-in's store wakes a parked host through `want`, starts that session, and the stand-in is handed one `tell` for it; the session's journal holds no message MAWS wrote. The same with `wake: false`, with the switch off, and for a session whose transcript a terminal wrote last, starts nothing and leaves the host parked.

**Gate.** Class 1a; `e2e:supervisor-daemon` and `e2e:lane-a`, green.

### M5 — Live on the Mac runner; the built look; the starts turned on

**At its end.** The composite's A10 is seen with real MAWS-run sessions, a real model and the released plugins on the project's Mac runner. `BOARD_WAKE_DEFAULT_ON` is true, set after the live steps passed. Pictures of the built app are with the composite's writer. What was accepted as a limit is in the tracker.

**Touches.** `e2e/board-live.rig.ts` and its config `e2e/board-live.config.ts` (new; the config is its whole selection, so no gate runs it), built on the live supports C3's driver uses; `src/services/task-board/waker.ts` (the constant, and its test); `docs/tech-debt-tracker.md`; this document's Progress and Outcomes.

**Decisions.**

- **The run has an engine configuration of its own, with the plugins installed in it.** A session MAWS launches or resumes loads the plugins its configuration home has installed, never a `--plugin-dir` of the rig's (B1's M2 found the same of a terminal's background wake; B2's M5 repeats it). So the rig makes a scratch home whose engine configuration holds the sminos plugin and the `task` plugin, installed at user scope from the doperpowers checkout's own marketplace and enabled, at sminos 1.68.0 (the set's version 4) or later on `main`. The app, its `mawsd`, the profile, the sminos home and the project are scratch, and the daemon is a private one: never the runner's own daemon, home or configuration. The model's credentials are the runner's, as the sheet's live runs had them; none is named in the repository.
- **A start is evidence only once it is shown to have run inside that scratch.** Before step 6 counts, the rig reads from the started process itself: its engine configuration home and its `SMINOS_HOME` are the scratch ones, and its transcript lies under the scratch configuration. A session that started under any other configuration is a fault of the setup, reported as that.
- **Nothing two parties race for is left to timing, and no step waits on a file event.** The rig waits on what a command prints (`sminos task list`, `show --json`, `waiting --json`, `chat --since`) and on what the app draws. A count of notices is read with `sminos chat --since`, B2's method, since a plain read of the log's window can hide them.
- **Every session the run started is in its teardown**, the ones the waker started among them.
- The constant is turned on in the landing's last commit, after the steps passed and after the composite's writer has said the built pictures stand. If a live step fails and is not fixed, the landing closes with the constant false.

**Does not touch.** Anything a milestone before it built, but for a fault the live run finds, fixed where it lives and reported. `TASK_BOARD_DEFAULT_ON` and every setting of any session.

**Proves.** C.a to C.j, by the steps quoted under Concrete Steps, in addition to the gates of M1 to M4 on the landing's head.

**Gate.** Class 1a, `e2e:lane-a` and `e2e:supervisor-daemon` on the landing's head; the live steps on the Mac runner.

## Concrete Steps

A gate tests the committed head. All commands are run from the worktree's root; nothing here builds or runs the product on the owner's MacBook. The executor corrects this section to what was built.

**The gates.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:supervisor-daemon,e2e:cross-build      # M1
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a                                           # M2, with the two groups M2 names
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:c7,e2e:transcript,e2e:desk-web         # M3
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:c7,e2e:transcript,e2e:desk-web,e2e:sheet-page,e2e:supervisor-daemon,e2e:cross-build     # landing B3a's head, with the two groups M2 names
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:supervisor-daemon     # M4, and landing B3b's head

A red Electron group on the macOS lane is taken to CI-opt before anything is changed for it (MAWS #891).

**What M1's wire answers**, as its process-level suite asks and as M5 reads it in the running app:

    taskBoard.state    {}                           { "on": true, "seq": 31, "counts": { "open": 9, "blocking": 3 }, "why": null, "wakesMaws": false }
    taskBoard.board    {}                           { "ok": true, "board": { "v": 1, "seq": …, "tasks": […] } }
    taskBoard.task     { "task": "t7" }             { "ok": true, "seq": …, "task": { … } }
    taskBoard.act      { "lines": ["<a pinned comment line>"] }      { "ok": true, "verdicts": [{ "v": 1, "key": …, "act": "comment", "verdict": "applied", … }] }
    taskBoard.act      { "lines": ["<a shown line>"] }               { "ok": false, "why": "refused", … }; no command ran
    the same commands from a caller of the endpoint                 refused, `no-rule`

**The waker's line**, as M4 hands it to the door, and what the started session then receives from sminos (the line's shape is the set's version 4, confirmed when M4 starts):

    {"v":1,"key":"<uuid>","act":"tell","task":"t7","session":"<the target's session>","keys":["t7.3"]}
    [tasks v1] The human marked t7 done, a task you assigned. Read it: sminos task show t7

**M5.** On the Mac runner, with the tree built from the landing's head. The rig drives the app with Playwright's Electron and leaves one picture or text file and one line of evidence a step in a new directory outside the checkout. The app is launched over the scratch M5's Decisions describe, with `MAWS_TASK_BOARD=1` and `MAWS_TASK_BOARD_WAKE=1`. `S1` and `S2` are sessions the rig starts in the app, in the scratch project, so MAWS runs them. Each step asserts what the store, the transcript and the app show.

0. **The setup, checked before anything is read off it.** The scratch configuration lists the sminos and `task` plugins as installed at user scope and enabled. `S1`, started in the app, shows sminos's start guide in its start context, and `sminos` run from its shell is the installed plugin's.
1. `S1` is asked to run, in one Bash call, `task assign-human --class blocking --title "Log in to the console" …` with a body that says when it is done, `task assign-human --class needed --title "Rotate the key"` and `task assign-human --class blocking --title "Confirm the billing address"`. Each prints an id (`t1`, `t2`, `t3`). From a terminal that is no session, `sminos task list` prints the three, `t1` first, and `sminos task list --json` gives each a target whose `runner` is `maws` and whose `state` is `running` (C.j). Whether the machine raised a notification for `t1` and `t3` is written down as seen (the last section, entry 8).
2. The sidebar's Tasks row reads `□2`. It opens the page, which lists the three tasks under their headings with what `sminos task list` prints for each (C.a). `S1`'s tree row and tab carry `□`, pulsing while its turn runs and at rest after; `S1` is in Needs you; its Overview card reads "Task for you" with `t1`'s line, and Open shows the board at `t1`; ⇧⌘J from another session shows the board at `t1` and opens no tab (C.i). Pictures.
3. **A task completed while its asker runs** (A10's first half; C.b, C.c). `S1`'s process alive and its turn ended: Done on `t3`'s card with a note. The door applied it and the verdict's `told` is `now`; `sminos task list --closed` holds `t3`, done, and the Tasks row reads `□1`. `S1`'s transcript gains the notice `[tasks v1] The human marked t3 done, a task you assigned. Read it: sminos task show t3` as a peer's arrival and a turn starts; `sminos task show t3 --json` shows the outcome's `send` as `sent`, how `notice`. Between the press and that turn's end MAWS wrote no message into the session, the door was handed no `tell`, and no process was started.
4. `S1`'s process is ended from the app. The rig waits until `sminos task list --json` gives `t1`'s target the `state` `gone`, its `runner` still `maws`. `t1`'s card reads B2's sentence for a MAWS-run asker that is not running, with the box ticked; `t2`'s, with the box clear (N12). `S1`'s mark and its Needs you row still stand (N7). For three minutes nothing starts `S1`: `t3`'s outcome waits and asked for a wake (a blocking task's default), and a notice was sent for it, so it is not due (Q14). Pictures.
5. **What waits, waits** (C.e). Done on `t2`, the box untouched: the line carries `wake: false`, the verdict `next-start`. For sixty seconds no process holds `S1`'s session and `sminos task waiting` still lists `t2.1`.
6. **A start** (A10's second half; C.d, C.f, C.g, C.h). **The rig takes a cursor in the project's log** first, by B2's method: the `tasks` notices `sminos chat --since <a time just before the press> --json` holds. Done on `t1` with the note "logged in with account B", the box untouched: the line carries `wake: true`, the verdict's `told` is `maws`. Then the setup's check on the started process (M5's Decisions), and only if it holds: a process holds `S1`'s session, started in the background, the window not brought forward; past the cursor the project's log holds exactly one new `tasks` notice, `[tasks v1] The human marked t1 done, a task you assigned. Read it: sminos task show t1`, addressed to `S1`'s session, and the note's text is nowhere in the log; that notice is the first thing in the started session's new turn, as a peer's arrival, with the start line (naming `t3`'s, `t2`'s and `t1`'s acts) in the same prompt's context, neither with a title or the note; **MAWS sent no message of its own**: the session's journal holds no prompt MAWS wrote in that turn. `sminos task show t1 --json` shows the outcome with `retold` a time, its `send` as `sent`, how `notice`, and `shown` naming `S1`'s session; `t2`'s and `t3`'s outcomes are shown by the same start; `sminos task waiting` lists none of the three. `t1` was closed by the Done: a closed task's outcome started the session. In the three minutes after, no second process, no second notice and no second `tell`. `S1`'s mark is gone. Picture of the transcript.
7. **A launch with no hook** (C.g, as ruled). `S2` assigns a blocking task `t4` and its process is ended. The rig disables the sminos plugin in the scratch configuration and names the same command in `MAWS_SMINOS_CLI`, so MAWS keeps its door and a session it launches runs no start hook; the app is restarted over the same scratch. Done on `t4`, the box ticked: `S2` starts once; the door was handed one `tell`, or several under new keys where it first answered `not-running` or `not-addressable`, and `sminos task show t4 --json` shows the outcome with `retold` a time and `shown` null, or, if every `tell` was refused, `retold` null; MAWS wrote no message. Whether the notice reached a session with no sminos in its launch is written down as seen and asserted neither way. For three minutes after `S2`'s process is ended again, nothing starts it. The plugin is enabled again, `S2` is opened in the app, and its start line names the act.
8. **The switch.** The app restarted with `MAWS_TASK_BOARD_WAKE=0`: a gone MAWS-run asker's card has no box, a Done on a new blocking task of `S1`'s carries `wake: false`, and nothing starts, then or when the app is restarted with the switch on.
9. The teardown: every session the run started is ended, the ones steps 6 and 7 started among them, and the scratch removed.
10. The rig's pictures copied off the runner outside the repository, to the composite's writer.
11. Once the steps passed and the pictures stand: `BOARD_WAKE_DEFAULT_ON` set true with its test, and the landing's gate on that commit.

If step 0 fails, or step 6's session does not start in the background inside the scratch, the run stops there and is reported: A10 is seen, not inferred from a verdict.

## Outcomes & Retrospective

Pending: written when the child closes.

## For the composite's writer

Each entry is a sentence of the composite this child's work makes false or incomplete, with the replacement proposed.

1. **B3's Status, and the Tracking Map's row.** Proposed: "its execution document is `docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md` in MAWS, on the branch `task-board-b3`"; whether it reads dispatched is the writer's to say.
2. **B3's Edges.** B2's document already proposes "blocked-by: … B2 (its first landing)". To add: "`external:` the question sheet's C5, for the waker alone: it is built beside C5's teller, uses its test of who ran a session last and its `want`, and lands after it (the sheet's holder's answer)."
3. **B3's Acceptance, "The session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown; and where it does not, by MAWS's own steer of the same words, after which MAWS marks them through the door (`shown`, a task and its session a line), so each is acted on once".** Ruled by the composite's writer (2026-11-29): MAWS writes nothing into the session. Two things made the sentence wrong as it stood: a start line alone starts no turn in a session MAWS runs (a start hook's context rides the next prompt), and a steer of MAWS's own is a second deliverer of the notice. Proposed: "MAWS brings the session up and asks the door to tell it (`tell`, a task and its session a line, with the outcomes that authorized the start): the door reopens their sending, marks them retold, and sminos delivers the board's ordinary notice, which opens the session's turn. Where sminos's start hook runs in MAWS's launch the start line is in that prompt's context and marks the outcomes shown; where it does not, they stay unshown and are named at a later start. A retold outcome is never started for again, so each is acted on once." D5's paragraph "A session MAWS runs" and its table's row take the same change; D4 gains the act, which is the writer's.
4. **B3's Acceptance, "the outcomes that wait and asked for a wake".** As written it also names an outcome the session was sent a notice for while it ran: it waits until a start line names it, and its `wake` is true. MAWS would start every such session when its process next goes, to say what it has read (Q14). Proposed: "the outcomes that wait, asked for a wake, for which the door sent nothing (`send` null, or `none`) and which it has not retold, less than three days old". The three days are D7's, applied to MAWS's start; without them the first load after B3 lands starts a session for every old such outcome.
5. **D5's table, "MAWS-run, its process gone … MAWS brings the session up when the act asked for a wake (B3)".** Three limits the sentence does not carry (Q14, Q18). Proposed to add: "while MAWS's services are loaded on the machine, an act made while they are not being acted on when they next load; only for a session MAWS's own index holds and can resume (not archived, not deleted, launched by it), and that MAWS ran last, by its transcript; and only while MAWS's wake switch is on and the machine's sminos knows `tell`."
6. **Terms, "MAWS-run session … Lane is the test".** Lane says whose the session is, not that this MAWS can start it. The card cannot know the difference on the local page, where the box is offered for any gone MAWS-run asker once the waker is on. And the reader's `runner` is the controller's lane as sminos recorded it, which can still read `maws` for a session a terminal resumed since; MAWS holds the start to its own test of who wrote the transcript last, as the sheet's teller does. Proposed to add: "That MAWS can start one, and that MAWS ran it last, are MAWS's own records' to say (B3)."
7. **D8, "The MAWS app: a native board of its own; how a blocking task marks its session there is the owner's, on drawn frames".** Settled (2026-11-29). Proposed: "a 'Tasks' row of the sidebar with the count of blocking tasks, which opens the board as a page beside it; a session that is the target of an open blocking task shows the task's mark (□, 'Task for you') in its glyph's place until the task closes, unless a request inside it waits, and stands in Needs you and the badges, running or stopped."
8. **D8, "A notice to the human: a new blocking task raises a notification on the machine … (`$.ui.notify` from the asker's session, when its mod sees its own new blocking task)".** MAWS announces no task itself, so that a task is not announced twice (Q10). Whether the mod's notification is raised for a session MAWS runs rests on the mod being loaded in MAWS's launch, which nothing here shows; M5's step 1 will see it. If it is not raised there, a new blocking task of a MAWS-run session is announced nowhere, and the sentence needs "in a session MAWS runs, by MAWS's own notifier", which B3 would then build.
9. **X2, `shown` and `tell`.** B2 proposes "A surface that draws the board for a human sends no `shown`; it is a deliverer's." With the ruling, MAWS sends no `shown` at all: the deliverer the composite named for it (D4: "MAWS, where its launch does not run sminos's start hook") no longer exists, and the act has no sender but a future one. To add for `tell`: "sent by MAWS's waker alone, one line a task, after the session it started is ready; a surface that draws the board sends none."
10. **Cross-Child Contracts.** B2 proposes X8 for the board's components. To add to it: "B3 adds to the service the reader `waiting` and the deliverer's `tell`, and over it the wire `taskBoard.*` (state, board, closed, task, act; the event `changed`), which B4 gives remote rules." And to X1: B3's M4 is the first consumer of the set's version 4; B2's pin moves to it then.
11. **D4 and X2, the `tell` act, as built** (doperpowers #675, the set's version 4). The composite does not carry it yet; the text is the writer's. What B3 rests on, for that text to keep: `tell` reopens only an outcome whose `wake` is true, that is not shown, and whose `send` is null or `none`; a `sent` or `due` sending is never reopened; `retold` stays whatever the sending became, and is on every reader's outcome and every `waiting` row; the three refusals change nothing and are kept by key, a new key asking again. For D9, two limits to add: "A session MAWS started for a wake and that stopped before the door's sending is not started again for that act: the outcome is retold, its sending `none`, and its start line names it"; and "an older sminos on the same machine, resolving a first sending at the very moment a `tell` reopens it, can overwrite the reopened one (the set's README, 'A sending's identity')."
12. **A10, "MAWS brings the session up and it is told at its start, once", against a session with no sminos in its launch and a session in no project.** Neither is told by the wake's notice. The first is started and retold where sminos can address it, and named at a later start where the hook runs (D9). The second is started, refused `not-addressable` along the waker's ladder, and given up quietly. Proposed for D9: "A session MAWS runs is told of a wake by the board's notice alone: one in no project is started and reads of the act in its start line, and one whose launch runs no sminos hook reads of it at a later start."
