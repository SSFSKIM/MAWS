# Task Board, B3 — the board in the MAWS app, and the sessions MAWS runs: execution (2026-11-29)

> **Composite:** `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child **B3** (The MAWS app's board, and sessions MAWS runs). **Parent pin:** doperpowers `5b735a282` (the composite with B1 closed and R17 ruled; the published set at version 3). The child's section in the composite ("### B3: …") is its spec. D5 (a session MAWS runs; the notice carries nothing an agent wrote) and D8 are its design, D4's one door and D5's content rule binding; X1, X2, X3 and X6 are the contracts it consumes. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design. **Ticket:** MAWS board #906 (B2's is #905).
>
> **Written against:** MAWS master `030ef33ca`, whose facts below were read. B2's execution document `docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md` on the branch `task-board-b2` at `40d608621`: B3 imports what B2 builds and uses its names exactly (§7 to §15, P1 to P22, K1 to K18 are B2's). doperpowers `main` at `5b735a282` (sminos 1.67.0): the composite; B1's execution document `docs/doperpowers/plans/2026-11-27-task-board-b1.md`, §1 to §5; the Task Board's published set at version 3 (digest `f0a07977a14eacb0926c57f720d1960c5701238b0f7bba61fad87a96f38b12e3`).
>
> **Read before M1:** in doperpowers, the composite's Terms ("MAWS-run session" above all), D4, D5, D8, D9 and X1 to X3 and X6; B1's document, §1 to §5; the set's `README.md` ("The telling", "The readers") and `grammar/texts.md`. Here, B2's document whole; C3's `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md`, §H and M4 (how an item that is no request is fed, placed and drawn: the model for a board item); and, before M4, the question sheet's C5 document on its branch, its "Bringing a session up" fact and §W (the sibling that starts a MAWS-run session for a sheet answer).

After this child the owner's Task Board is a place of the MAWS app. A row "Tasks" in the sidebar carries the count of blocking tasks; it opens the board beside the sidebar, the same list and card the local page draws, and the owner comments, declines or completes a task there. A session that holds an open blocking task says so wherever the app draws it: its glyph on its tree row, on its tab and on its Overview card is the task's mark, it stands in Needs you, and it counts in the dock's badge, whether it is running or stopped. And a session MAWS runs is told what the owner did even when its process is gone: where the act asked for a wake, MAWS starts that session in the background and tells it, since sminos never starts a session MAWS runs.

Nothing in use today changes for a machine with no task. The app's board is on where B2's switch says the board is on (Q2); the starts are behind a switch of their own, off until M5 has seen one happen with a real session (Q18).

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-29) The look: the board drawn as seven frames by the composite's writer and put to the owner, who took the recommended option at each of the four questions; the two that are this child's (the task's mark replaces the session's glyph; "Tasks" is a row of the sidebar) and what the drawing settled are "The look" (N1 to N12).
- [x] (2026-11-29) This document written against the composite at doperpowers `5b735a282`, MAWS master `030ef33ca` and B2's document at `40d608621`.
- [ ] The document's adversarial review, routed by the composite's writer, its first focus "When MAWS starts a session".
- [ ] The answers this document waits on: the sheet's holder's to HR1 to HR3, and B2's to RB1 to RB7 (§22).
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
- **The waker** is the part of the spine that starts a MAWS-run session for an act that asked for a wake (`src/services/task-board/waker.ts`). **A start** is one such bringing-up of one session. **Due** is said of a waiting outcome the waker would start a session for (Q14).
- **The telling** is the one message MAWS writes into a session it started: the start line's `acted` sentence of the set's grammar, built from ids and outcome words.
- **The wake switch** is `MAWS_TASK_BOARD_WAKE` and the constant behind it (Q18).

Interface sections are numbered §16 to §22, on from B2's §7 to §15, so a number names one place across the unit's documents. Decisions are Q1 to Q21; the look's settlements are N1 to N12; the acceptance's clauses are C.a to C.j; what is asked of the sheet's holder is HR1 to HR3 and of B2 RB1 to RB7. `R/` is `src/renderer/src/`.

## Verification

- This document: one read by `doperpowers:adversarial-reviewer`, routed by the composite's writer, before M1. "When MAWS starts a session" is read first: a wrong start launches a session nobody asked to launch, and a missed one leaves the owner's act untold.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 (the wire and the watch every later milestone reads) is reviewed before anything consumes it.
- The branch, landing B3a: doperpowers:review-code at **medium**. It is a window's wire onto a service B2's high review already read, components B2 built, and drawing.
- The branch, landing B3b: doperpowers:review-code at **high**. It holds the waker, the only code of this unit in MAWS that starts a process and writes a message into a session without a person's press at that moment. The review is given "When MAWS starts a session" and §20 as its contract and is asked for every ordering in which a session is started that should not be, started twice, or not started.
- The look: the owner's eye, on the drawn example (asked 2026-11-29) and on pictures of the built app at M5. No review by an agent stands in for it.

## How it lands

Two landings, each one pull request from the branch `task-board-b3` (Q21): B3a holds M1 to M3, B3b holds M4 and M5.

1. The landing's gates run green on its head (Concrete Steps), and its branch review is clean at the rung Verification names.
2. The hand-over to MAWS's master-landing-architect is one line: `Ready to merge: #<pr> (board #906), task-board-b3 at <sha>, holding master <sha>. Runs green: …`, each run named with its id, and for B3a the wire's minor this branch holds. The architect merges; this branch merges nothing itself.
3. Where master moved under the branch, the branch takes master and the gates run again on the merge. The collisions known: the wire's minor (the constraints below); `src/services/spine-root.ts` (one block beside B2's); `src/main/attention/notifier.ts`, `R/transcript/view/context.tsx` and `src/shared/engine/arrival.ts`, which the sheet's holder's branches also edit; `src/mawsd/spine-hosts.ts`, where C5 adds `want` (HR2). Whoever lands second rebases onto the other's edit.

## Constraints on every milestone

**Binding inheritance** (the composite).

- **One door** (D4, X2). The app changes a task only by lines handed to `sminos task act` through B2's service. It computes no verdict and decides no telling of an asker that runs: what became of an act is what the door answered. The waker's `shown` is a line of the same door.
- **The reader, and nothing beside it** (X3). The app draws from `sminos task list --json` and `show --json`, and the waker decides from `sminos task waiting --json`. No code of this child opens `tasks/state.json`; the stamp is a `stat`. A read writes nothing.
- **The child's environment** (D4, X2). B3 starts no `sminos` of its own: every command runs through B2's service, which removes the parent session's variables (B2's P6).
- **One message an act in sminos's hands** (D5). For a MAWS-run session whose process runs, B3 adds nothing: the notice is the door's and its delivery sminos's. B3 writes to a session only where the composite gives MAWS the telling: a session it started for a wake that was asked.
- **Nothing an agent wrote reaches an agent through this child** (D5, X6). The telling is the set's `acted` sentence, built from task ids and the three outcome words. No title, body, comment, alias, agent's name, tag or note of the owner's is in it.
- **A session is started only for an act that asked for a wake** (R5).
- **The published set** (X1) is the copy B2 pinned (`test/fixtures/task-board/set/`), never edited and not copied a second time.
- **B2's modules are B2's** (`src/shared/task-board/`, `R/task-board/`, `src/services/task-board/service.ts`, `cli.ts`, the stand-in). B3 imports the first two through their `index.ts` and model files and adds files of its own beside the service; where it must add to a file of B2's (§20 names each), the addition changes nothing B2's tests pin. Anything else B3 needs of them is a request to B2 (§22).

**MAWS's rules.**

- **Nothing is built or run on the owner's MacBook**, not a focused test file either. A commit is verified by `scripts/ci-gate.sh <worktree> --gates …`, which tests the committed head on GitHub Actions and the project's runners; a call naming no gates is refused. Class 1a is `static,unit,probes`; an Electron group runs on the macOS lane. The live steps (M5) run on the project's Mac runner, driven by a rig.
- **An e2e red on the macOS lane is checked with CI-opt before it is believed.** The Mac runner's file-event service is degraded (MAWS #891), and suites that wait on a file event can fail there on plain master. For the same reason **no bound of this child rests on a file watch**: the watch polls (Q4).
- **Landing goes through MAWS's master-landing-architect**, by the steps and the hand-over line of "How it lands".
- **Another holder's live work is not touched**: `src/renderer/src/sheet/`, `src/services/sheet/`, `src/shared/sheet/`, `src/endpoint/`, `src/engine-host/`, `src/services/sessions/`. B3 calls what those export as it stands and edits none of the six. A change B3 needs there is a request to the sheet's holder, in §22, answered before any code depends on it.
- **The wire moves once, in M1** (Q3). `WIRE_MINOR` 66 to 67 and RL2 18 to 19 are taken by the holder's branches. B3 takes the minor after the one master holds when its M1 is written, as a stand-in; whoever lands second renumbers, and the hand-over line says which number this branch holds. B3 changes nothing of RL2.
- **Both repositories are public.** No file, test, fixture, document, commit message or pull request carries a hostname, an address, an account, a path under anyone's home, a secret's name or value, or the version of software installed on the owner's machines. Fixtures use the set's own stand-in ids and invented text. Pictures of the built app are kept outside the repository.
- Light theme is the default and components use tokens only (`test/support/tokens-guard.test.ts`). Shapes and colours are today's. Copy lives in a `copy.ts` beside its module under the word cut's rules (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`). Charter D-1 (the engine is unmodified) binds. Board ticket 711 (no user-role message carries an agent's text) binds M4: the telling is the first message this unit has MAWS write, and its content rule above is that ticket's.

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
- **The one way to a waiting item from outside its transcript** is `showWaiting` (`R/request-card/show-waiting.ts`): a Needs you row's `open` (`R/sidebar/NeedsYou.tsx`), a notification's button, ⇧⌘J. For a sheet item it calls the transcript actions' `openSheet`. A Needs you row writes `ATTENTION_HEADINGS[row.oldest.kind].text` as its reason and draws the list's `◐`.
- **The dock's badge** counts the sessions in Needs you that have a waiting actionable item (`updateBadge` in the notifier, through `port.badge`, `src/main/client/electron-port.ts`). An item that arrives in a list's `silent` ids is told by no notice.
- **A wire namespace is registered in eight places**: `src/shared/ipc/schema/<ns>.ts`, `schema.ts` (the commands, the events, `MACHINE_EVENTS`), `names/<ns>.ts`, `grades/<ns>.ts`, `wire.ts` (the minor and its history), `src/services/command-budgets.ts`, `src/main/machines/link-surface.ts` (an event to this machine's own app), and, for a command graded by effect, a row of `BY_EFFECT` in `src/endpoint/by-effect.ts`, which `test/endpoint/by-effect.test.ts` requires. A bridged command cannot be graded `internal` (`src/shared/ipc/grades.test.ts`).
- **MAWS's launch loads the person's plugins.** `src/engine-host/launch.ts` passes `--setting-sources user,project,local`, so a session MAWS launches runs the SessionStart shell hook of a sminos installed at user scope: `sminos task remind` prints the start line at a resume and marks its outcomes shown.
- **A start line alone starts no turn.** On a resumed launch a classic SessionStart hook's context rides the next prompt (the question sheet's carriers round, recorded in C5's document). A session MAWS brings up and writes nothing to sits idle with the start line unread.
- **Bringing a session up.** `SessionService.acquire(appSessionId, reason, options)` (`src/services/sessions/service.ts`) resumes a session and resolves an `AcquireOutcome` (`src/shared/sessions/setup.ts`): `ready` with `launched` and `joined`, `needs_trust`, `relay_unreachable`, `held`, `archived`, `missing_directory`, `invalid`, `refused`, or `failed`. With `requireEmptyMessage` it refuses (`refused`, reason `busy`, `PENDING_MESSAGE_REFUSAL` in `start-guards.ts`) a start that would send a message the person left waiting. A record's `holder.kind` is `none` when no process holds the session, and `readRecordedRoute(record.gateway)` (`src/shared/engine/route.ts`) is null for a session MAWS only discovered and never launched.
- **A spine that may not wake the host.** `mawsd` loads the spine for a command, for the endpoint, or for the engine host's events; a load that only events caused dispatches nothing to a parked engine host (`src/mawsd/spine-seam.ts`, `spine-hosts.ts`). C5's M4, not on master, adds `want(reason)` to that adapter, which marks the load wanted and resolves at a welcome.
- **What enters a session from elsewhere is read once**, by `src/shared/engine/arrival.ts`, for the live normaliser, the backfill and the reader of another machine's rows. A peer's frame is an arrival of class `peer` and draws no person's bubble: the `tasks` notice in a running session is one. The person's own prompt is never an arrival, but for MAWS's own texts, read whole (`personsText`: its answer envelope, its consent message). An entry of a class a build does not know passes as it was sent.
- **The Electron suites run with the page off**, and the board with it (`launchEnvironment`, `e2e/support/scratch-env.ts`; B2's §11). `e2e/support/launch.ts` gives each launch a scratch sminos home, and `e2e/lane-a.spec.ts` drives a terminal session's stand-in there, with C3's seeded records.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section. Shapes and constants are in §16 to §21.

**Where the board lives in the app.**

- **Q1 · The board is a page, the destination kind `taskBoard`, and it carries the chosen task.** `{ kind: 'taskBoard', task: <id> | null }`: `null` is the list, an id the list with that task's card, as `customize` carries `view` and `show`. The field is what "Open" on a session's card, a Needs you row and a line of "Waiting for you" set, and it is B2's "the chosen task and a way to choose one" for the app. A page and not a tab, because the owner chose a row of the sidebar that opens beside it as Projects does (N1, N3). The Closed tab and a chosen tag are the view's state and are not stored, as on the local page (B2's P17). A stored page of this kind is read by an older build as no page: its union is strict, and hydration falls back to the tabs.
- **Q2 · One switch turns the board on, B2's.** The spine asks B2's `boardOn` (RB4) once, at its start. Off: `taskBoard.state` answers `{ on: false }`, the watch never runs, no board item is fed, the sidebar draws no Tasks row, and the other commands answer what B2's service answers them. So the app's board appears on a machine at the landing that turns the local page's on, or under `MAWS_TASK_BOARD=1`, and never before the service under it has run against the real command. A second switch for the app alone was weighed and not taken: two switches for one board can disagree, and a terminal's line would then name a board the app does not show.
- **Q3 · The app reaches the service over a namespace of its own, `taskBoard`.** Five commands owned by `machine` and one event (§16). A window never opens a socket to `mawsd` or a file under the sminos home. Each command is graded by effect with a `no-rule` row (HR1), as `sheet.*` is: callable by a window on this machine and refused to every caller the endpoint carries, until B4 reads what each does for a remote one. `taskBoard.act` takes the lines as the text a window wrote, and the service's own reading of them (B2's P10) is the only one: nothing between a window and the door parses a line and writes it again.
- **Q4 · The spine watches the stamp by a poll and reads when it moves; a window is its own clock while it shows the board.** The watch reads the stamp every 500 ms (B2's P7, and the same reason: no bound rests on a file event) for as long as the spine is loaded and the board is on, since a session's mark must be right when no board is on screen. A moved stamp is one `sminos task list --json` and, when it is answered, one `taskBoard.changed`. With no store the stamp says so and no command runs: an absent store is an empty board. For what changes with no write (a session stopping, a thread ending) the watch reads again every 30 s, and a window whose page is on screen and visible reads `taskBoard.board` every 4 s (B2's P8). The watch's reads and the windows' share the service's rule that a caller is answered by a run started after it asked (B2's P9).
- **Q5 · A new press needs a card read since the window last lost this Mac.** B2's P21 for the app: the store's generation starts when the window's link to its own machine's daemon is ready, a task is current once a read that carries it, started in that generation, has been applied, and a link that leaves ready makes every task not current, the board staying on screen. `host.current` answers from it. A line already pressed is offered again as it was.
- **Q6 · Opening the board at a task is an address, and writes nothing.** "Open" on another surface of the app sets the destination's `task`. B2's rule stands as it is (P13): `seen` goes at a press of the task's row or at the first press or key inside its card. A second rule for the app (an Open is a deliberate act, so it clears "Updated") was weighed and not taken: the mark would be cleared before the card was read, which is the failure C3's S14 names.
- **Q7 · Whether a gone MAWS-run asker gets the wake's box is read with the board.** The app's host answers `wakesMawsSessions` from the last read's `wakesMaws` (RB1), which the service fills from the waker: true only where the wake switch is on and the waker runs. Until then the card draws its sentence without the box and the line carries `wake: false` (B2's P12), so nothing is stored that the waker would act on later: an outcome whose `wake` is false is never due (the predicate's first row), whenever it was stored.

**How a blocking task marks its session.**

- **Q8 · A board item is an attention item of the existing kind `async_input`, told apart by its id.** Its id is `board:<task id>`; `isBoardItem` reads it bare and as an address. No kind is added to `ATTENTION_KINDS`: the item's schema is closed and travels in whole lists, so a new kind would empty the attention of every session that holds a task in an older app on this machine and in every window on another machine. C3 made the same choice for the same reason (its S10). The cost is the one C3 paid: every place that would read the kind's words or tone for an item reads it through one function (`headingOf`, §19), and a build that does not know the prefix reads a task as "Question waiting" and opens its session, which is what such a build reads of a sheet question today.
- **Q9 · The session marked is the task's target, and only for an open blocking task whose target has not ended.** The target (X3) is who would be told, so after a `/clear` the mark moves to the successor with the task. A task whose target's state is `ended` marks nobody; one that is `running`, `stopped`, `gone` or `unknown` marks its session. The item is fed only where the index holds a session with that engine id, and never for an archived one. A needed or an optional task marks no session. A session the app has no record of has no row to mark: its tasks are on the board alone.
- **Q10 · Board items are a sixth list of the attention service, projected from the watch's snapshot, and silent.** Never restored from the attention store, built again from the first snapshot after a start. Every board item is given as silent at every projection, so MAWS's notifier tells none, in the app or to the system: the machine's notification for a new blocking task is the asker's mod's (D8; B1's M4), and a second one from MAWS would announce the same task twice. The item counts in the dock's badge and in Needs you, as every `async_input` item does.
- **Q11 · The task's mark takes the glyph only when nothing else in the session waits.** `glyphFor` reads the open actionable items without the board items first; whatever that gives (a question, a plan, an error, an approval, a sheet question standing alone) is the glyph. With none, an open board item gives `□` in the warning tone, labelled "Task for you", pulsing while the digest's phase is `working` or `starting`, and for a listed row while its word is `busy`. A sheet question beside a task gives the task's mark: C3's L5 draws the calm glyph only when sheet questions are all that waits. The Needs you row keeps the list's `◐`, in the warning tone.
- **Q12 · A board item opens the board at its task, and nothing else.** `showWaiting`, the Needs you row, the line in "Waiting for you", the Overview card's and the channel card's line and the hover card all end in `openTaskBoard(task)`. It mounts no request card, no form and no sheet, raises no jump pill and marks no call: `waitingForms`, `placeWaiting` and `waitingByCall` pass over it. Nothing is closed from a line. Where a surface has no board of this machine to open (desk-web; a window drawing another machine's session), the line reads the same and offers no Open; B4 gives it one.
- **Q13 · A board item changes nothing of the session it marks.** It is in no digest (a session with a blocking task that is working reads working, and its glyph pulses for that), holds no process, is in no table of the engine host, and has no request view (`attention.request` answers none). A board item carries no agent: a task a subagent assigned marks the session, never the subagent's row.

**The start.**

- **Q14 · The waker starts a session for an outcome that waits, asked for a wake, was sent nothing, and is less than three days old, in a session MAWS can resume.** Exactly: a row of `waiting --json` whose `wake` is true, whose target's `runner` is `maws` and `state` is `gone`, whose `send` is null or `{ state: 'none' }`, and whose `at` is within three days; and the index holds a record for the target's session that is not archived, whose `holder.kind` is `none`, and that MAWS has launched (`readRecordedRoute` not null). Three parts of it are this child's.
  - *Sent nothing.* An act that found the session running was answered `now`, and a notice was written for it (`send` is `due` or `sent`); the session read it, or sminos held it. That outcome still waits until a start line names it, and its `wake` is still true. Starting the session for it when its process later goes, which in MAWS is every idle session sooner or later, would launch a session to say what it has already read. `send` null with `wake` true is what the door writes for `told: maws`; `none` is a sending that could write nothing. `due` is the door's to resolve and is looked at again at the next pass.
  - *Three days.* The composite gives a terminal thread three days in which a wake that was asked may still arrive (D7). Past them the owner's act is old news: it is named at the session's next start and starts nothing. Without a horizon, the first load after this child lands would start a session for every such outcome the store ever kept.
  - *A session MAWS can resume.* Lane B says a session's controller is the MAWS app; it does not say this daemon's index holds it, or that it was not archived or deleted there. For any other session nothing is started, and its start line stands.
- **Q15 · The telling starts the turn, always, and the start hook's part is the mark.** Having brought the session up, the waker writes one message: the set's `acted` sentence naming every outcome that waits for that session, the first twenty by `seq` (`The human acted on tasks you assigned: marked t7 done; declined t9. Read one: sminos task show t7`). It is written whether or not sminos's start hook ran in the launch, because a start line starts no turn in a session MAWS runs (the facts above): a session brought up and told nothing would sit idle, and the wake the owner asked for would do nothing. Where the hook ran, the model reads the same sentence twice in one prompt, once as the hook's context; the composite already accepts an act named twice (D9). After the message is taken, the waker marks the named outcomes through the door (`shown`, one line a task, naming the session); the door passes over those the hook marked. The alternative weighed: MAWS only brings the session up and asks sminos to send the notice to the now running session. It needs a verb the door does not have and a session that is a member of a project, so MAWS's own message would remain for the rest; it is listed for the composite's writer.
- **Q16 · A start is made at least once for a due outcome, and the door's `shown` is what ends it.** The waker keeps nothing on disk. Within one load of the spine it keeps, a session, the keys it has acted on (`spent`). What a death leaves: before the launch, nothing, and the next load starts the session; after the launch and before the telling, a session that is up and untold, whose outcomes are marked if the hook ran (they then ride the person's next prompt) and due again once its process goes if it did not; after the telling and before `shown`, the same without the hook, so that session can be started and told a second time. A journal that would make it at most once was weighed: it would turn a daemon's death at the wrong moment into an act that is never told, and the composite takes the other side of that trade for the door itself ("late and not lost"; "one act can be named by two notices").
- **Q17 · One start at a time, in a fixed order, and a launch nobody else made.** "When MAWS starts a session" fixes the order and what each outcome of `acquire` leaves. The start is refused where it would send a message the person left waiting (`requireEmptyMessage`). The telling is written only when this `acquire` launched the process (`launched`): a session someone else brought up in the same moment was started by their act, and is not interrupted by the waker's.
- **Q18 · The starts are behind a switch of their own, and happen only while the spine is loaded.** `MAWS_TASK_BOARD_WAKE=1` turns the waker on and `0` off; with neither, the constant `BOARD_WAKE_DEFAULT_ON` decides, false until M5 sets it true after its live steps pass. Off, the waker reads nothing and starts nothing, and `wakesMaws` is false, so no surface offers the box. The waker is a part of the spine: an act made while no spine is loaded (the app closed, no page asked for) is acted on at the next load, within Q14's three days. `mawsd` loading a cold spine at every change of the store was weighed and not taken: it would load the services for every task of every terminal session on a machine where MAWS runs none.
- **Q19 · A parked engine host is woken through C5's `want`, where the spine has it.** The start calls `host.want?.('board')` before `acquire` (HR2). On a master without it, a start on a load that may not wake the host fails as a failure that may pass, and is tried again by the retries. Nothing else of the waker depends on C5.
- **Q20 · The telling is read as MAWS's own text and drawn as a notice, not as the person's bubble.** `src/shared/engine/arrival.ts` reads a person's-origin prompt that is, whole, an `acted` sentence as an arrival of a new class, `board` (§21), as it reads MAWS's answer envelope and consent message; the transcript draws one quiet line for it. A person who types the very sentence gets the same line. If either projection needs an edit under `src/engine-host/` for a new carried class, that edit is HR3 and, until it is answered, the telling draws as a bubble and the limit is logged.

**The landings.**

- **Q21 · Two landings.** B3a is M1 to M3: the app's board and the mark, each provable on the gates over B2's stand-in, on under B2's switch. B3b is M4 and M5: the waker, off by default until its live run, reviewed at high as a diff of its own.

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

- **The telling in the transcript** (Q20). No frame draws a session MAWS started. Built as one quiet notice line in the form of the transcript's other arrivals' lines, at the head of the turn it opened: "The Task Board: t7 done" and, for several, "The Task Board: t7 done, t9 declined", each id opening the board at that task. The words are the executor's own, marked so in `copy.ts`, for the owner's eye at M5.
- **The sidebar's hover card** for a session whose shown item is a task: the mark, "Task for you" and the title, and its button opens the board at the task.
- **The project channel's "Waiting on you"** section: a task is N9's bordered line, once an item.
- **The Needs you row's reason** reads "Task for you" where an approval's reads "Approval needed".
- **The Tasks row when the board cannot be read** (no sminos, an old one, an unreadable store): the row with no count; the page says why in the words B2's components have for it (K16). While the board is off the row is not drawn (Q2).
- **A surface with no board to open** (Q12): the line without Open.
- **Frame 6's sidebar** draws the sheet's calm row beside the task rows; nothing of the sheet's drawing changes.
- Not drawn at all: the dark theme, keyboard focus, the OS notification (B1's), the terminal's line, the phone (B4). Tokens and the components' own focus outline carry the first two.

**The built look.** M5 photographs the built surfaces on the Mac runner (the sidebar with the Tasks row and three marked sessions, a tab strip, an Overview card, "Waiting for you", the page at 1200 px, a MAWS-run asker's card with its box, the telling's line) to a directory outside the repository, and hands the pictures to the composite's writer for the owner, the telling's line and the hover card first, since no frame shows them.

## When MAWS starts a session

The waker is concurrency-shaped: the owner acts from any surface, the door writes, the hook marks, a person or the sheet's teller can start the same session, and `mawsd` can die between any two steps. Its events, what it keeps, its predicate, the order of a start and what each case leaves are fixed here, before any code.

### Who acts, and on what

One waker, on the spine, started where the board's service is when the board is on, the wake switch is on, the attention list and the index are available. It reads `waiting --json` and the index. It writes nothing but, through others: a launch (`acquire`), one message into a session it launched, and `shown` lines through the door. It hears no event of a session.

### What is kept

In memory, for one load of the spine, and nothing on disk:

- `spent`: a session's keys the waker has finished with, by engine session id. A key in it is not due again in this load.
- `retry`: a session's place in the retries after a failure that may pass, and the timer armed for it.
- `quiet`: the sessions for which only a change of their own begins again (after the third retry; after a refusal for a waiting message).

A change of a session's index row clears its `quiet` and, for a row that left `archived`, its `spent`.

### The predicate

A row of `waiting --json` is **due** for the session `row.target.session` when all hold:

| | condition | read from |
|---|---|---|
| 1 | `row.wake === true` | the row |
| 2 | `row.target.runner === 'maws'` and `row.target.state === 'gone'` | the row's target, computed at that read |
| 3 | `row.send === null`, or `row.send.state === 'none'` | the row |
| 4 | the read's time minus `row.at` is at most `WAKE.horizonMs` | the row; the waker's clock |
| 5 | `row.key` is not in that session's `spent` | memory |

A session is a **candidate** when a row is due for it and it is not in `quiet` with no change since. A row whose `send.state` is `due` is not due: the door or the daemon resolves it, and the next pass reads what it became.

### What moves the waker

One pass at a time; a trigger during a pass owes one more. The triggers: the waker's start; the watch's stamp moving; the watch's 30 s read; a change of the index; one of its own retries. A pass:

1. `waiting()`. Not answered (`ok: false`): the pass ends; the next trigger reads again.
2. The candidates, ordered by their oldest due row's `seq`.
3. For each, in order, one at a time: the start.

### The start

For one candidate session. Nothing is launched before step d.

- a. **The record.** `sessions.byEngineId(session)`. None, or `readRecordedRoute(record.gateway)` null: the due keys join `spent`, one log line, stop. Archived: the same. `holder.kind` not `none`: stop, nothing spent (MAWS holds a process the reader did not see yet; the next pass reads again).
- b. **The host.** `await host.want?.('board')`. It rejects: a failure that may pass.
- c. **The read that decides.** `waiting()` again. No row is due for the session any more (a start line showed it, the session is no longer gone, the person started it): stop, nothing spent. Otherwise the **named rows** are every row of this read whose target is the session, wake or not, by `seq`, the first twenty; `more` counts the rest.
- d. **The launch.** `acquire(appSessionId, 'resume', { requireEmptyMessage: true })`, and by its outcome (the table below).
- e. **The telling.** Only for `ready` with `launched: true`: `sessions.send(appSessionId, actedLine(named, more))`. Not taken: tried again twice, two seconds apart, the session being up; still not taken: the due keys join `spent`, one log line, stop.
- f. **The mark.** `board.told(...)`: one `shown` line a task among the named rows, naming the session and that task's named keys. `busy` or `failed`: the same lines again, the same door keys, twice more; then one log line.
- g. The named rows' keys join `spent`.

| `acquire` answers | what it means | the due keys | what follows |
|---|---|---|---|
| `ready`, `launched: true` | this start brought the session up | spent at g | e, f, g |
| `ready`, `launched: false` | someone else's act brought it up in the same moment | not spent | nothing is written; the next pass finds the session running, and its outcomes shown where the hook ran |
| `refused`, reason `busy`, for a message the person left waiting | a start here would send that message | not spent | the session joins `quiet`: the person's own continuation starts it |
| `needs_trust`, `missing_directory`, `archived`, `invalid` | final until the person acts | spent | one log line |
| `held` | another process has taken the session | spent | the next read finds its runner or state changed |
| `relay_unreachable`; `failed`; `refused` for any other reason; a thrown error; `want` rejected | may pass, or cannot be told apart | not spent | a pass after the next of `WAKE.retriesMs`; after the third, the session joins `quiet` |

**Where a start is decided.** At step c's read, immediately before the launch. A session with no process cannot be written to and reads nothing, so between that read and the launch only another start can change what is due, and steps d's `launched` and the door's `shown` tell that case.

### What each case leaves

| the case | what the owner sees | what the session is told |
|---|---|---|
| a Done with the box ticked, the process gone, the hook installed | the session starts in the background within a few seconds; the card's history reads the act as read at a start | the telling opens its turn; the start line is in that prompt's context; each outcome shown once |
| the same, no hook in the launch | the same | the telling alone; `shown` by the waker's line |
| a Done with the box cleared; a needed task's Done with the box untouched | nothing starts | named at its next start |
| a Done while the session ran, its process gone later | nothing starts | the notice then; named again at its next start |
| two acts on two tasks of one gone session, seconds apart | one start | one telling naming both where the second landed before step c's read. Landed after the process ran, the second is the door's own notice (`now`). Landed in between, it is due and its session running: nothing more starts, this launch's hook names it where it ran in time, and otherwise a later start does once the process has gone |
| the session archived, deleted, or never launched by MAWS | nothing starts; the board's card had offered the box on the local page (a limit, logged) | named at its next start, if it has one |
| a message the person left waiting in the session | nothing starts until the person sends or discards it | named at that start where the hook runs |
| `mawsd` dies after the launch, before the telling | the session is up and idle | Q16 |
| `mawsd` dies after the telling, before `shown` | a second start of that session is possible once its process goes | the telling twice, across two starts; never where the hook ran |
| the app closed and no spine loaded when the owner acts from a terminal | nothing starts until MAWS's services next load, within three days | then, as the first row |
| the wake switch off | no box on any card; nothing starts | named at its next start |
| the sheet's teller starts the same session at the same moment | one process | one of the two `acquire`s launched it; the waker writes its telling only if it was the waker's |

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
                         counts: { open: number, blocking: number } | null,   // null: the board could not be read
                         why: BoardUnreadable | null,                         // B2's word for it; null with counts
                         wakesMaws: boolean }                                 // Q7

`counts` is over every open task of the last snapshot, whatever its asker's state (N8). `taskBoard.act` has no bound on its count in the schema: more than fifty lines, a line `readLine` refuses and a `shown` are the service's refusals, answered as `{ ok: false, why: 'refused' }` (B2's §8), since a refusal is an answer and not a malformed input.

Grades: the four reads `{ floor: 'view', byEffect: true }`; `taskBoard.act` `{ floor: 'approve', byEffect: true }`, since a Done is the owner's word that something was done in the world and can start a session, nearer an approval than a message. Each has a `NO_RULE` row in `BY_EFFECT` (HR1). `taskBoard.act`'s budget in `src/services/command-budgets.ts` is `BOARD_TIMING.actMs` and five seconds. `taskBoard.changed` joins `MACHINE_EVENTS` and the events `link-surface.ts` gives this machine's own app. `WIRE_MINOR` moves by one, with its history's words: "the Task Board's B3 (M1): the taskBoard namespace, taskBoard.state, taskBoard.board, taskBoard.closed, taskBoard.task, taskBoard.act and taskBoard.changed".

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

The stamp is read with B2's reader of it (RB3), over the sminos home. A stamp that says "no store" sets the snapshot to the empty board with no command run. A moved stamp, and each `idleMs`, is one `service.board()`; its answer sets the snapshot and the state, calls `onRead`, and emits `taskBoard.changed` when the state differs from the last one emitted. A read not answered (`ok: false`) sets `counts` null with its `why`, keeps no snapshot, and is tried again at the next stamp or interval. `taskBoard.board`, `closed`, `task` and `act` call the service directly; a `taskBoard.board` answered also feeds the watch, so a window's own clock keeps the marks fresh while a board shows.

In `src/services/spine-root.ts`: beside B2's service, `boardOn` asked once (Q2); when on, the watch is made and started, `registerTaskBoard` is called, and the watch is stopped with the spine's parts. When off, `registerTaskBoard` is still called over a watch that answers `{ on: false }` and starts no timer.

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

The store reads `taskBoard.state` once the window's link to its machine is ready and at each `taskBoard.changed`. While the page is open it reads `taskBoard.board` at its opening, at each `taskBoard.changed`, and every `BOARD_SHOWN_MS` while the window is visible; `taskBoard.closed` while the Closed tab shows, at its showing and at each change; `taskBoard.task` for the destination's task when the snapshot does not hold it, and after an act on a task was answered. One read of a kind is in flight and one queued; an answer older than one applied is dropped. With the page closed it reads no snapshot: the row draws from the state's counts alone.

`appTaskBoardHost`: `newKey` is `crypto.randomUUID()`; `act(line)` calls `taskBoard.act` with `[lineText(line)]` and resolves the result for that one line, a call that fails or passes its budget as `{ ok: false, why: 'failed' }`; `current(task)` is the store's (Q5), and a new line for a task that is not current makes no call; `wakesMawsSessions` is the state's `wakesMaws`; `openLink` opens an `http` or `https` address in the system's browser by the app's existing way and nothing else.

`TaskBoardPage` gives B2's `TaskBoard` the snapshot, the closed tasks, the chosen task (`destination.task`), a way to choose one (`openDestination({ kind: 'taskBoard', task })`, `null` for the list), the memory and its updater from the store, and the host. It calls `opened` nowhere (Q6; B2's §13).

### §19 · The board item, and what draws it (M3)

    src/shared/attention/board-item.ts
      export const BOARD_ITEM_PREFIX = 'board:'
      export const isBoardItem = (id: string): boolean                    // a bare id and an address alike, through isAddress and bareOf
      export const boardItemId = (task: string): AttentionId
      export const taskOfItem = (id: string): string | null               // 't7', or null for any other item
      export const BOARD_HEADING = { char: '□', tone: 'warning', text: 'Task for you' } as const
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
| `R/sidebar/NeedsYou.tsx` | the row's reason is `headingOf(row.oldest).text`; `open` for a row whose item is a board item calls `openTaskBoard(task)` and moves no tab |
| `R/request-card/show-waiting.ts` | `openTaskBoard(task)` through the registered actions, before anything of a transcript |
| `R/request-card/WaitingCard.tsx` | N10's line; choosing it calls `openTaskBoard(task)` |
| `R/overview/SessionCard.tsx` | N9: the mark and "Task for you" come from the glyph; one bordered line a board item, with Open |
| `R/channel/Waiting.tsx`, `project.ts` | N9's line in place of a request card; a session's board items make no sheet card and are not counted among its sheet questions |
| the sidebar's hover card | the heading, the title, and a button that opens the board at the task |
| `src/main/attention/notifier.ts` | tells none (they arrive silent); a test pins that a board item makes no `notify` and no `attention.notified`, and that its session counts in the badge |

Every other read of `ATTENTION_HEADINGS[<an item>.kind]` in `R/` and `src/main/` becomes `headingOf(<the item>)`; the sweep is the executor's, and each site that draws words for an item has a test with a board item in it.

### §20 · The waker (M4)

Added to B2's modules, each beside what is there and changing none of it:

    src/shared/task-board/model.ts     BoardWaitingSchema (RB2, if B2 has not written it): the pin's waiting.schema.json, read openly as B2 reads a target
                                       BoardToldLineSchema: the pin's act-line's `shown` member, closed
                                       WaitingRead = { ok: true; waiting: BoardWaiting } | { ok: false; why: BoardUnreadable; detail: string }
    src/shared/task-board/lines.ts     toldLine(key, task, session, keys): BoardToldLine
    src/shared/task-board/texts.ts     ACTED_MAX = 20
                                       actedLine(named: readonly { kind: 'done' | 'declined' | 'comment'; task: string }[], more: number): string
                                       readActed(text: string): { named: { kind; task }[]; more: number } | null      // the whole text or nothing
    src/services/task-board/service.ts TaskBoardService gains
                                       waiting(): Promise<WaitingRead>             // sminos task waiting --json; B2's P9, a run of its own; exits read as §8's reads
                                       told(entries: readonly { task: string; session: string; keys: readonly string[] }[]): Promise<BoardActResult>
    test/support/fake-sminos-board.mjs `task waiting --json`: every outcome of the store whose `shown` is null, each with its target as the stand-in gives targets

`actedLine` is the grammar's `acted`, word for word (`grammar/texts.md`): `The human acted on tasks you assigned: ` then each word (`marked <id> done`, `declined <id>`, `commented on <id>`) joined by `; `, then ` (and <n> more: sminos task waiting --mine)` when `more` is above zero, then `. Read one: sminos task show <id>`, the id the first named row's task. A test holds it to every `acted` example of the pin's `grammar/texts.examples.json` and `readActed` to the same examples read back.

`told` builds its lines itself, one a task, each under a fresh UUID, in the compact form `lineText` gives, and hands them to the door as `act` does; it is the only caller that sends a `shown`, and `act` goes on refusing one (B2's P10). A retry of step f hands `told` nothing new: the waker keeps the lines' text from the first call and sends those bytes again, so the door answers the first verdict.

    src/services/task-board/waker.ts
      export const WAKE = { horizonMs: 3 * 24 * 3_600_000, retriesMs: [5_000, 30_000, 120_000], tellAgainMs: 2_000 } as const
      export const BOARD_WAKE_DEFAULT_ON = false               // true from M5, once its live steps pass (Q18)
      export function wakeOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean>
        // env.MAWS_TASK_BOARD_WAKE '1' or '0' decides; else the login shell's, when it is '1' or '0'; else the constant
      export interface BoardWakerDeps {
        board: Pick<TaskBoardService, 'waiting' | 'told'>;
        watch: Pick<BoardWatch, 'onStamp' | 'onRead'>;
        sessions: { byEngineId(session: string): SessionRecord | null;
                    onChange(listener: (appSessionId: AppSessionId) => void): () => void;
                    acquire(appSessionId: AppSessionId, reason: 'resume', options: { requireEmptyMessage: true }): Promise<AcquireOutcome>;
                    send(appSessionId: AppSessionId, text: string): Promise<boolean> };     // one message, as a prompt; true: the host took it
        host: { want?(reason: 'board'): Promise<void> };
        clock?: { now(): number; after(ms: number, run: () => void): () => void };          // the tests' clock: the horizon and every retry
        log(line: string): void;
      }
      export function startBoardWaker(deps: BoardWakerDeps): { running(): boolean; stop(): void; idle(): Promise<void> /* the tests' wait */ }

Started in `startSpine` after the session service, only when the board is on, `wakeOn` answered true, and the attention list and the index are available; stopped before the index closes. `sessions.acquire` is `SessionService.acquire`, as it stands; `byEngineId` is `index.sessions.getByEngineId`; `send` is the host's `session.send` for that session, dispatched through the spine's hosts with the text as its content, true for either disposition the host answers. The watch's `wakes()` (§17) is the waker's `running()`. A log line names a session by its app id and outcomes by their keys, and never a title or a note.

### §21 · The telling in the transcript (M4)

    src/shared/engine/arrival-schema.ts   Arrival gains { class: 'board'; named: { kind: 'done' | 'declined' | 'comment'; task: string }[]; more: number }, a carried class
    src/shared/engine/arrival.ts          personsText: a person's-origin prompt whose whole text `readActed` reads is that one arrival
    R/transcript/                         a turn a `board` arrival opened is headed by one notice line (the look, "What the frames do not show"); no bubble

It is read by its words alone, whole: a prompt that holds the sentence among other text is the person's. Its turn's origin is the engine's, as every arrival's but the person's own. desk-web, which bundles the rows, draws the same line with ids that open nothing (Q12). A build that does not know the class is sent it as it was and draws the prompt as it draws any.

### §22 · What B3 asks

**Of the sheet's holder.** Each is an edit in, or a use of, the holder's live work. HR1 blocks M1's wire; HR2 and HR3 are M4's and block nothing if declined.

| | where | what | if it is declined |
|---|---|---|---|
| HR1 | `src/endpoint/by-effect.ts` | five rows, `'taskBoard.state'`, `'taskBoard.board'`, `'taskBoard.closed'`, `'taskBoard.task'`, `'taskBoard.act'`, each `NO_RULE`, under a comment naming this document; made by the holder on its branch, or by B3 with the holder's yes. `test/endpoint/by-effect.test.ts`, outside the six, gains the five names where it lists the sheet's | M1 has no wire: the test fails on a by-effect name the table lacks, and no other grade refuses a remote caller |
| HR2 | `src/mawsd/spine-hosts.ts`, `spine-seam.ts` (C5's M4, when it lands) | `want`'s reason takes `'board'` beside `'sheet'`, and `SpineHosts` exposes it to the waker as it does to the teller | Q19: without it a start fails on a load that may not wake the host, and is retried |
| HR3 | `src/engine-host/normalizer.ts`, `fs/backfill.ts` | only if a new carried arrival class does not pass through them as it is: whatever one branch each needs to carry `board` on `user.message.arrival` | Q20: the telling draws as a bubble; logged |

B3 depends on these as they stand and edits none: `SessionService.acquire` and its `requireEmptyMessage`; `AcquireOutcome`; `readRecordedRoute`; `index.sessions.getByEngineId`, `get` and `onChange`; the host command `session.send`; `isAddress` and `bareOf`.

**Of B2**, which the composite's writer holds beside this child. Each is something B3 needs of B2's interfaces that B2's document does not offer at `40d608621`.

| | what | why |
|---|---|---|
| RB1 | `BoardRead`'s `ok: true` member carries an optional `wakesMaws: boolean`, absent in everything B2 builds, and the page's host reads `wakesMawsSessions` from the last read (absent: false) instead of holding a constant | the fact is the daemon's and moves at run time (Q7, Q18). With a constant, turning the box on is an edit under `apps/sheet-page/`, and a page served by a daemon whose waker is off would offer a box nobody acts on |
| RB2 | `model.ts` carries `BoardWaitingSchema`, the pin's `waiting.schema.json` | B2's pin test already promises to hold every `examples/*.json` to the model, and `examples/waiting.json` is one; B3 reads `waiting --json` with it |
| RB3 | the stamp's reader is one exported function outside the page server's chunk (`src/services/task-board/stamp.ts`: `boardStamp(home)`), which `board-live.ts` imports | the spine's watch reads the same stamp (Q4) and cannot import `src/mawsd/sheet-page/` |
| RB4 | `TASK_BOARD_DEFAULT_ON` and `boardOn` live where the spine can import them (`src/services/task-board/on.ts`), imported by the page server's `board.ts` | one switch for the page and the app (Q2) |
| RB5 | `src/shared/task-board/` exports the open and blocking counts of a snapshot (`boardCounts(tasks)`) and the task mark's character, used by the page's tab title (K18) and the Blocking heading (K3) | the Tasks row and the tab's title count alike, and the mark is one character in one place (N2, N4) |
| RB6 | `TaskBoard` takes its width from its own box (K1's "the board's own width"), takes the chosen task as a prop and reports a choice by a callback, `null` for the list | the app's page is narrower than the window by the sidebar, and its chosen task is the destination's (Q1) |
| RB7 | the stand-in answers `task waiting --json`, and replays the pin's `shown-by-a-deliverer` step as it replays any `task act` step | M4's tests; B3 adds the first itself if B2 does not (§20) |

## The acceptance, by clause

The composite's acceptance for this child (its B3 section, and A10), cut into the clauses a milestone can prove. "The stand-in" is B2's `sminos`; "live" is M5's real sessions and real `sminos` on the Mac runner.

| clause | what it says | proven in |
|---|---|---|
| C.a | the board as a native place in the app; its board lists what the store holds, the same tasks `sminos task list` lists | M1 (the snapshot over the wire is the command's), M2 (the row, the page, the rows in the command's order), M5 (beside the command's own output) |
| C.b | and acts through the door | M1 (a window's line reaches the command as the bytes it wrote; a `shown` from a window is refused), M2 (a card's Done hands the door one line), M5 |
| C.c | a MAWS-run session that runs receives the notice by sminos's delivery, as it receives any peer's frame; MAWS adds nothing to that path. A10: a task assigned by a MAWS-run session, completed in the app while that session runs, reaches it as the notice | M4 (no start and no message for a running target, and none for an outcome a notice was sent for), M5 (the notice in the session's transcript, a turn started, and no message of MAWS's) |
| C.d | for one whose process is gone, whether or not sminos holds a thread record for it, MAWS finds the outcomes that wait and asked for a wake (`sminos task waiting --json`, whatever their task's state or age) and brings the session up. A10: completed with a wake while its process is gone, a closed task among them | M4 (the predicate's rows, a target with and without a thread, a closed task's outcome; over the real seam, a launch), M5 (a background start, seen) |
| C.e | for those alone (R5) | M4 (an outcome with `wake: false` starts nothing, alone and beside a due one of another session), M5 (a Done with the box cleared) |
| C.f | the session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown | M4 (outcomes the launch marked are passed over by the door's `shown`, and the telling is still written: Q15), M5 (the start context and the telling in one prompt; `show --json` names the session) |
| C.g | and where it does not, by MAWS's own steer of the same words, after which MAWS marks them through the door (`shown`, a task and its session a line) | M4 (the telling is `acted`, held to the pin's examples; one `shown` line a task, after the telling was taken, never before), M5 (a launch with no hook) |
| C.h | so each is acted on once | M4 (a second pass over a spent key starts nothing; a `told` sent again is the same bytes and one mark; the cases of "What each case leaves"), M5 (one new process and one telling in the minutes after) |
| C.i | how a blocking task marks its session in the app is settled with the owner on drawn frames before it is built | done ("The look"); built in M3 (N4 to N11); the built pictures to the owner at M5 |
| C.j | (A10, whole) on one Mac with the released plugins, each line seen | M5 |

## Plan of Work

Five milestones in two landings (Q21). M1 is the wire and the watch, and waits on B2's first landing and HR1. M2 and M3 both wait on M1 and not on each other; M3's "Open" needs M2's opener, so M2 goes first. M4 waits on M1, and for `want` on C5's landing (Q19). M5 is the live gate.

### M1 — The wire, and the spine's watch

**At its end.** A window of the app can ask its own machine's `mawsd` for the board's state, its snapshot, its closed tasks and one task, and hand it lines for the door; every window is told when the board changed. On the spine a watch follows the store's stamp while the board is on and keeps the last snapshot. A remote caller is refused each command. Nothing draws any of it yet, and with the board off a spine runs no timer and no command for it.

**Touches.** `src/shared/ipc/schema/task-board.ts`, `names/task-board.ts`, `grades/task-board.ts` (new); `src/shared/ipc/schema.ts`, `names.ts`, `grades.ts`, `wire.ts`; `src/services/command-budgets.ts`; `src/main/machines/link-surface.ts`; `src/services/task-board/watch.ts`, `register.ts` (new) and their tests; `src/services/spine-root.ts` (one block beside B2's); `test/endpoint/by-effect.test.ts`; with HR1's yes, the five rows.

**Interfaces.** Exposes §16, §17. Consumes B2's §7 and §8 as landed, and RB3 and RB4.

**Decisions.** Q2, Q3, Q4. The watch's first read is at its start, when the stamp says a store is there. A `taskBoard.changed` is emitted only for a state that differs from the last emitted, so a board read every 30 s with nothing moved tells no window. The process-level proof follows `src/mawsd/process-sheet-page-sheets.test.ts`: a real daemon in the test's process over a scratch profile and a scratch sminos home, the stand-in named in `MAWS_SMINOS_CLI`, the switch set.

**Does not touch.** The renderer. The attention service. Anything of B2's but the import of what it exports. The page server.

**Proves.**

- C.a: `taskBoard.board` answers the snapshot the stand-in prints for the seeded store, and `taskBoard.closed` its closed tasks; `taskBoard.state`'s counts are that snapshot's open and open blocking tasks, a task whose target has ended among them.
- C.b: a line handed to `taskBoard.act` reaches the stand-in as the bytes the caller sent; each line of the pin's `examples/rejected.json` and a `shown` line answer `refused` and no command runs; with `CLAUDE_CODE_SESSION_ID` in the daemon's environment and its login shell an act is applied (the stand-in exits 3 on seeing it).
- Within a second of the store's replace, on the tests' clock and by the poll alone, one `taskBoard.changed` with the new counts; two replaces between two polls are one event; a read every `idleMs` with nothing moved emits none; a target that changes in the stand-in's targets with no write is in the snapshot after the next interval.
- With no store: `{ on: true, counts: { open: 0, blocking: 0 } }` and the stand-in was never run. With the board off: `{ on: false }`, no timer, no command. A read that fails: `counts: null` with its `why`, and the next stamp reads again.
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
- An address writes nothing (Q6): opened at a task that reads Updated, the card keeps "Updated", and after ten seconds the stand-in was handed no `act`; one press inside the card then hands it one `seen`.
- Q5: with the window's link to its daemon lost and found again and its first board read held, the card's three acts cannot be pressed and `taskBoard.act` is not called; the read released, they can. A line pressed before the loss and never answered is offered again as it was.
- For a MAWS-run asker that is gone the card draws its sentence and no box, and a Done carries `wake: false` (Q7; B2's P12).
- With the board off: no Tasks row, no board read, and `openTaskBoard` shows the page with the words for a board that is off.

**Gate.** Class 1a; `e2e:lane-a` with the new cases; the Electron groups that run `e2e/shell.spec.ts` and `e2e/ux1-sidebar.spec.ts` (the workflow names them: `CLASS1_E2E` in `.github/workflows/gate.yml`), unchanged and green.

### M3 — The mark: a blocking task on its session

**At its end.** A session the app knows that is the target of an open blocking task shows the task's mark where its glyph stands, pulsing while it works; it stands in Needs you in the warning tone and counts in the badges, running or stopped; its "Waiting for you" card, its Overview card and the project channel's waiting section each carry one line for the task that opens the board at it. A request inside the session takes the glyph while it waits. A needed task, an optional one, and a task whose asker has ended mark nobody. MAWS announces no task.

**Touches.** `src/shared/attention/board-item.ts` (new), `headings.ts`, `waiting.ts`, `kinds.ts`; `src/services/attention/service.ts`; `src/services/task-board/attention.ts` (new) and `src/services/spine-root.ts`; `R/attention/glyph.ts` and `derive.ts`'s tests; `R/sidebar/NeedsYou.tsx` and the hover card; `R/request-card/WaitingCard.tsx`, `show-waiting.ts`; `R/overview/SessionCard.tsx`; `R/channel/Waiting.tsx`, `project.ts`; `R/transcript/view/context.tsx` and where the app's actions are composed; `src/main/attention/notifier.ts` (its tests; code only if a silent item is not enough); every other read of a heading by an item's kind; `e2e/lane-a.spec.ts`.

**Interfaces.** Exposes §19. Consumes §17's watch and §18's `openTaskBoard`.

**Decisions.** Q8 to Q13, N4 to N11, with frame 6 in hand. The e2e cases use the lane-a support's terminal session as the asker (the seeded task's target is that session's engine id, as C3's cases give it a record's), and the stand-in's targets to move its state. Where the frames and "The look" give no words, the string is the executor's own, marked so in `copy.ts`.

**Does not touch.** `ATTENTION_KINDS`, `AttentionItemSchema` and every schema under `src/shared/ipc/` (Q8). The session's digest. `src/shared/attention/sheet-item.ts` and anything a sheet item draws. The six directories.

**Proves.**

- C.i, in `e2e:lane-a`: a blocking task whose target is the terminal session marks its tree row and its tab with `□`, labelled "Task for you"; the session is in Needs you under `◐` in the warning tone and the Overview button's count holds it; within two seconds of the store's replace, by the poll. Its "Waiting for you" card lists the task with the mark, and choosing the line shows the board at that task; so does the Needs you row, with no tab moved, and "Open" on the Overview card. The task done through the board, the mark and the row go. A needed task marks nothing. With the target `ended` in the stand-in's targets, nothing is marked and the Tasks row still counts the task. With the target `stopped`, the mark and the Needs you row stand.
- Unit: `boardItemsOf` gives one item for an open blocking task with a living target in a session the index holds, and none for a needed one, a closed one, an ended target, an archived session or a session the index does not hold; after a `/clear`'s pair the item is the successor's. The glyph: a board item alone is `□`, warning, "Task for you", pulsing for `working` and `starting` and not for `idle` or a stopped session; beside a permission prompt, a question, a plan and an error it is that item's glyph; beside a sheet question alone it is the task's. `calmWaiting` is false for a session with a board item and a sheet question, and a project's count and the toolbar's badge over it read the warning tone. `waitingRequests` lists a board item, bare and as an address; `waitingForms`, `placeWaiting` and `waitingByCall` pass over it, so with only a task waiting the jump pill is the plain arrow. `headingOf` gives the board's line for a board item and the kind's for every other.
- The notifier: a board item arriving, and one already there at the start, make no `notify` and no `attention.notified`, focused or not; its session counts in the dock's badge, and no longer once the item goes.
- The feed: an unreadable board leaves the marks as they were; the board turned off clears them; the list is not restored from the attention store at a start; an archive clears a session's items and an unarchive brings them back.
- A surface with no board (the transcript actions' default) draws the line without Open, in desk-web's test project.

**Gate.** Class 1a; `e2e:lane-a`; `e2e:c7` (which runs `e2e/requests.spec.ts`), `e2e:transcript` and `e2e:desk-web`, unchanged and green. On landing B3a's head, Concrete Steps' whole line.

### M4 — The waker: a start for an act that asked for one

**At its end.** With the wake switch on, an act that asked for a wake and found a MAWS-run session with no process starts that session in the background, once, and tells it in the start line's words, which open its turn; the outcomes it named are marked shown through the door. An act that did not ask, an act a notice was sent for, an act older than three days and a session MAWS cannot resume start nothing. A card for a gone MAWS-run asker offers the wake's box, in the app and on the local page. The transcript draws the telling as a notice. With the switch off, which is the default until M5, none of this exists.

**Touches.** `src/shared/task-board/model.ts`, `lines.ts`, `texts.ts` (new) and their tests; `src/services/task-board/service.ts` (`waiting`, `told`; `board()` fills `wakesMaws`), `waker.ts` (new) and its tests; `src/services/spine-root.ts`; `test/support/fake-sminos-board.mjs`; `src/shared/engine/arrival-schema.ts`, `arrival.ts` and their tests; `R/transcript/` (the notice line, its copy); a process-level suite in `src/mawsd/process-spine.test.ts`'s way; `docs/tech-debt-tracker.md`.

**Interfaces.** Exposes §20, §21. Consumes §17's watch, B2's service, and the session service, the index and the hosts as they stand.

**Decisions.** Q14 to Q20, and "When MAWS starts a session" whole: the predicate, the order of a start and the table are the contract, and a case the table does not name is reported before it is built. The executor first reads whether a new carried arrival class passes the normaliser and the backfill untouched; where either needs an edit, it stops on that part and reports (HR3). `texts.ts` is written from the pin's grammar, never from sminos's code. Limits logged in `docs/tech-debt-tracker.md`, one row each: a start can happen twice after a daemon's death (Q16); the waker runs only while the spine is loaded (Q18); the local page offers the box for a session this MAWS cannot resume; a build that does not know a board item reads it as "Question waiting"; a telling names at most twenty outcomes.

**Does not touch.** The door's decision of what to send to a running session. Any message to a session MAWS did not launch in that start. The six directories, beyond HR2's and HR3's answers. `BOARD_WAKE_DEFAULT_ON`, which stays false.

**Proves.** In `waker.test.ts`, on a fake session service, the stand-in door and the tests' clock; then over the real seam.

- C.d, the predicate, row by row: a row with `wake: true`, runner `maws`, state `gone` and `send: null` is due, and so is one with `send.state` `none`, for a target with a thread and one with none, for an open task (a comment) and a closed one (a done, a decline); a row with `send.state` `sent` or `due`, a runner `terminal`, a state `running`, and an `at` older than `horizonMs` are not due. A due row for a session the index does not hold, an archived one and one MAWS never launched start nothing and are spent; a record whose holder is not `none` starts nothing and spends nothing.
- C.e: a row with `wake: false` starts nothing; with a due row of another session beside it, only that other session is started.
- C.c: for a running target nothing is launched and nothing is sent, whatever its rows; a fake that records every `acquire` and every `send` shows none.
- C.g: the message sent is `actedLine` of every waiting row of that session by `seq`, a non-wake row among them, and matches the pin's pattern for `acted`; with twenty-three rows it names twenty and says three more. `told` is called after `send` resolved true and never before; it is handed one entry a task with that task's named keys and the session's id; the stand-in's store then reads those outcomes shown to that session.
- C.f: where the launch marked the outcomes shown (the fake's `acquire` writes the marks, as the hook would), the telling is still sent once and the door's `shown` answers with no key marked.
- C.h: a second pass over the same rows starts nothing; a `told` answered `busy` is sent again as the same bytes and one mark results; two due rows of one session make one start and one telling naming both; a due row that appears for a session mid-start is not a second `acquire`.
- Each row of the start's table, with the session service's real shapes: `ready` not launched (nothing written, nothing spent); a retained message (refused, the message still retained, the session quiet until its own change); `needs_trust`, `missing_directory`, `archived`, `invalid` and `held` (spent, logged); `failed` and `relay_unreachable` then recovery through the retries, on the tests' clock; `want` rejecting; a `send` that fails three times.
- Step c: a row shown, or a target no longer gone, between the first read and the second starts nothing.
- The switch: off, `startBoardWaker` is not called, `taskBoard.state.wakesMaws` is false and a read carries no `wakesMaws`; on, both are true and B2's card draws the box for a gone MAWS-run asker, ticked on a blocking task, a Done carrying `wake: true`.
- No log line holds a title, a note or an alias.
- Over the real seam, a real daemon over the built bundles and a scratch profile whose index holds a session MAWS launched, with no process: a due outcome staged in the stand-in's store starts that session and one message with the telling's text is written to it; the same with `wake: false` starts nothing; the same with the switch off starts nothing; the same for a session a terminal ran last (runner `terminal`) starts nothing.
- §21: `readActed` reads the sentence whole and nothing with a word before or after it; a prompt of that text is one `board` arrival on the live route and from a file's rows, and the transcript draws one notice line for it and no bubble; any other prompt is the person's.

**Gate.** Class 1a; `e2e:supervisor-daemon`, `e2e:lane-a`, `e2e:transcript` and `e2e:desk-web`, green.

### M5 — Live on the Mac runner; the built look; the starts turned on

**At its end.** The composite's A10 is seen with real MAWS-run sessions, a real model and the released plugins on the project's Mac runner. `BOARD_WAKE_DEFAULT_ON` is true, set after the live steps passed. Pictures of the built app are with the composite's writer. What was accepted as a limit is in the tracker.

**Touches.** `e2e/board-live.rig.ts` and its config `e2e/board-live.config.ts` (new; the config is its whole selection, so no gate runs it), built on the live supports C3's driver uses; `src/services/task-board/waker.ts` (the constant, and its test); `docs/tech-debt-tracker.md`; this document's Progress and Outcomes.

**Decisions.**

- **The run has an engine configuration of its own, with the plugins installed in it.** A session MAWS launches or resumes loads the plugins its configuration home has installed, never a `--plugin-dir` of the rig's (B1's M2 found the same of a terminal's background wake; B2's M5 repeats it). So the rig makes a scratch home whose engine configuration holds the sminos plugin and the `task` plugin, installed at user scope from the doperpowers checkout's own marketplace and enabled, at the set's version 3 or later on `main`. The app, its `mawsd`, the profile, the sminos home and the project are scratch, and the daemon is a private one: never the runner's own daemon, home or configuration. The model's credentials are the runner's, as the sheet's live runs had them; none is named in the repository.
- **A start is evidence only once it is shown to have run inside that scratch.** Before step 6 counts, the rig reads from the started process itself: its engine configuration home and its `SMINOS_HOME` are the scratch ones, and its transcript lies under the scratch configuration. A session that started under any other configuration is a fault of the setup, reported as that.
- **Nothing two parties race for is left to timing, and no step waits on a file event.** The rig waits on what a command prints (`sminos task list`, `show --json`, `waiting --json`) and on what the app draws.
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
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:supervisor-daemon,e2e:transcript,e2e:desk-web     # M4, and landing B3b's head

A red Electron group on the macOS lane is taken to CI-opt before anything is changed for it (MAWS #891).

**What M1's wire answers**, as its process-level suite asks and as M5 reads it in the running app:

    taskBoard.state    {}                           { "on": true, "counts": { "open": 9, "blocking": 3 }, "why": null, "wakesMaws": false }
    taskBoard.board    {}                           { "ok": true, "board": { "v": 1, "seq": …, "tasks": […] } }
    taskBoard.task     { "task": "t7" }             { "ok": true, "seq": …, "task": { … } }
    taskBoard.act      { "lines": ["<a pinned comment line>"] }      { "ok": true, "verdicts": [{ "v": 1, "key": …, "act": "comment", "verdict": "applied", … }] }
    taskBoard.act      { "lines": ["<a shown line>"] }               { "ok": false, "why": "refused", … }; no command ran
    the same commands from a caller of the endpoint                 refused, `no-rule`

**The telling**, as M4 writes it and as the pin's grammar reads it:

    The human acted on tasks you assigned: marked t7 done. Read one: sminos task show t7
    The human acted on tasks you assigned: commented on t1; marked t2 done; marked t1 done. Read one: sminos task show t1

**M5.** On the Mac runner, with the tree built from the landing's head. The rig drives the app with Playwright's Electron and leaves one picture or text file and one line of evidence a step in a new directory outside the checkout. The app is launched over the scratch M5's Decisions describe, with `MAWS_TASK_BOARD=1` and `MAWS_TASK_BOARD_WAKE=1`. `S1` and `S2` are sessions the rig starts in the app, in the scratch project, so MAWS runs them. Each step asserts what the store, the transcript and the app show.

0. **The setup, checked before anything is read off it.** The scratch configuration lists the sminos and `task` plugins as installed at user scope and enabled. `S1`, started in the app, shows sminos's start guide in its start context, and `sminos` run from its shell is the installed plugin's.
1. `S1` is asked to run, in one Bash call, `task assign-human --class blocking --title "Log in to the console" …` with a body that says when it is done, and `task assign-human --class needed --title "Rotate the key"`. Both print an id (`t1`, `t2`). From a terminal that is no session, `sminos task list` prints both, `t1` first, and `sminos task list --json` gives each a target whose `runner` is `maws` and whose `state` is `running` (C.j).
2. The sidebar's Tasks row reads `□1`. It opens the page, which lists the two tasks under their headings with what `sminos task list` prints for each (C.a). `S1`'s tree row and tab carry `□`, pulsing while its turn runs and at rest after; `S1` is in Needs you; its Overview card reads "Task for you" with `t1`'s line, and Open shows the board at `t1` (C.i). Pictures.
3. **While `S1` runs** (its process alive, its turn ended): a comment typed on `t1`'s card and sent: the door applied it (C.b), and the verdict's `told` is `now`. `S1`'s transcript gains the notice `[tasks v1] The human commented on t1, a task you assigned. Read it: sminos task show t1` as a peer's arrival and a turn starts; `sminos task show t1 --json` shows the outcome's `send` as `sent`, how `notice`. In that turn's journal no message was written by MAWS, and no process was started (C.c).
4. `S1`'s process is ended from the app. The rig waits until `sminos task list --json` gives `t1`'s target the `state` `gone`, its `runner` still `maws`. `t1`'s card reads B2's sentence for a MAWS-run asker that is not running, with the box ticked; `t2`'s, with the box clear (N12). `S1`'s mark and its Needs you row still stand (N7). Pictures.
5. **What waits, waits** (C.e). Done on `t2`, the box untouched: the line carries `wake: false`, the verdict `next-start`. For sixty seconds no process holds `S1`'s session and `sminos task waiting` still lists `t2.1`.
6. **A start** (C.d, C.f, C.h). Done on `t1` with the note "logged in with account B", the box untouched: the line carries `wake: true`, the verdict's `told` is `maws`. Then the setup's check on the started process (M5's Decisions), and only if it holds: a process holds `S1`'s session, started in the background, the window not brought forward; the new turn's prompt is `The human acted on tasks you assigned: commented on t1; marked t2 done; marked t1 done. Read one: sminos task show t1` (step 3's comment was carried by a notice and still waited for a start to name it), with the start line in the same prompt's context, neither with a title or the note; the transcript draws the telling as its notice line (picture); `sminos task show t1 --json` and `show t2 --json` show all three outcomes `shown`, naming `S1`'s session, and `sminos task waiting` lists none of them. `t1` was closed by the Done: a closed task's outcome started the session. In the three minutes after, no second process and no second telling. `S1`'s mark is gone.
7. **A launch with no hook** (C.g). `S2` assigns a blocking task `t3` and its process is ended. The rig disables the sminos plugin in the scratch configuration and names the same command in `MAWS_SMINOS_CLI`, so MAWS keeps its door and a session it launches runs no start hook; the app is restarted over the same scratch. Done on `t3`, the box ticked: `S2` starts, its prompt is the telling alone, with no start line in its context; `sminos task show t3 --json` shows the outcome `shown` naming `S2`, at a time after the telling's. No second start in three minutes. The plugin is enabled again.
8. **The switch.** The app restarted with `MAWS_TASK_BOARD_WAKE=0`: a gone MAWS-run asker's card has no box, a Done on a new blocking task of `S1`'s carries `wake: false`, and nothing starts.
9. The teardown: every session the run started is ended, the ones steps 6 and 7 started among them, and the scratch removed.
10. The rig's pictures copied off the runner outside the repository, to the composite's writer.
11. Once the steps passed and the pictures stand: `BOARD_WAKE_DEFAULT_ON` set true with its test, and the landing's gate on that commit.

If step 0 fails, or step 6's session does not start in the background inside the scratch, the run stops there and is reported: A10 is seen, not inferred from a verdict.

## Outcomes & Retrospective

Pending: written when the child closes.

## For the composite's writer

Each entry is a sentence of the composite this child's work makes false or incomplete, with the replacement proposed.

1. **B3's Status, and the Tracking Map's row.** Proposed: "its execution document is `docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md` in MAWS, on the branch `task-board-b3`"; whether it reads dispatched is the writer's to say.
2. **B3's Edges.** B2's document already proposes "blocked-by: … B2 (its first landing)". To add: "`external:` the sheet's holder's five `no-rule` rows for the `taskBoard` commands (HR1); the sheet's C5 for a parked host's wake (`want`), without which a start on such a load is retried and not made."
3. **B3's Acceptance, "The session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown; and where it does not, by MAWS's own steer of the same words".** A start line alone starts no turn in a session MAWS runs: a start hook's context rides the next prompt, so a session brought up and told nothing sits idle and the wake does nothing (Q15). Proposed: "The session is told at its start by MAWS's own message, the start line's `acted` sentence, which opens its turn; where sminos's start hook runs in MAWS's launch the start line is in that prompt's context too. MAWS then marks the outcomes it named through the door (`shown`, a task and its session a line), which passes over those the hook marked, so each is acted on once." D5's paragraph "A session MAWS runs" and D4's word on `shown` ("MAWS, where its launch does not run sminos's start hook") take the same change.
4. **B3's Acceptance, "the outcomes that wait and asked for a wake".** As written it also names an outcome the session was sent a notice for while it ran: it waits until a start line names it, and its `wake` is true. MAWS would start every such session when its process next goes, to say what it has read (Q14). Proposed: "the outcomes that wait, asked for a wake, and for which the door sent nothing (`send` null, or `none`), less than three days old". The three days are D7's, applied to MAWS's start; without them the first load after B3 lands starts a session for every old such outcome.
5. **D5's table, "MAWS-run, its process gone … MAWS brings the session up when the act asked for a wake (B3)".** Three limits the sentence does not carry (Q14, Q18). Proposed to add: "while MAWS's services are loaded on the machine, an act made while they are not being acted on when they next load; only for a session MAWS's own index holds and can resume (not archived, not deleted, launched by it); and only while MAWS's wake switch is on."
6. **Terms, "MAWS-run session … Lane is the test".** Lane says whose the session is, not that this MAWS can start it. The card cannot know the difference on the local page, where the box is offered for any gone MAWS-run asker once the waker is on. Proposed to add: "That MAWS can start one is MAWS's own record's to say (B3)."
7. **D8, "The MAWS app: a native board of its own; how a blocking task marks its session there is the owner's, on drawn frames".** Settled (2026-11-29). Proposed: "a 'Tasks' row of the sidebar with the count of blocking tasks, which opens the board as a page beside it; a session that is the target of an open blocking task shows the task's mark (□, 'Task for you') in its glyph's place until the task closes, unless a request inside it waits, and stands in Needs you and the badges, running or stopped."
8. **D8, "A notice to the human: a new blocking task raises a notification on the machine … (`$.ui.notify` from the asker's session, when its mod sees its own new blocking task)".** MAWS announces no task itself, so that a task is not announced twice (Q10). Whether the mod's notification is raised for a session MAWS runs rests on the mod being loaded in MAWS's launch, which nothing here shows; M5's step 1 will see it. If it is not raised there, a new blocking task of a MAWS-run session is announced nowhere, and the sentence needs "in a session MAWS runs, by MAWS's own notifier", which B3 would then build.
9. **X2, `shown`.** B2 proposes "A surface that draws the board for a human sends no `shown`; it is a deliverer's." To add: "MAWS's waker is the one deliverer: one line a task, after its telling was taken."
10. **Cross-Child Contracts.** B2 proposes X8 for the board's components. To add to it: "B3 adds to the service the reader `waiting` and the deliverer's `told`, and over it the wire `taskBoard.*` (state, board, closed, task, act; the event `changed`), which B4 gives remote rules."
11. **D5, "MAWS … brings the session up", against what was weighed.** A second way to tell a started session exists and is not taken: MAWS only launches, and sminos sends the ordinary notice once the process runs. It would need a verb of the door that sends an outcome's notice afresh, and it tells nothing to a session that is a member of no project, so MAWS's own message would remain. Listed so the choice is the writer's knowingly; nothing is proposed.
