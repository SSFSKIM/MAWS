# Task Board, B3 — the board in the MAWS app, and the sessions MAWS runs: execution (2026-11-29)

> **Composite:** `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child **B3** (The MAWS app's board, and sessions MAWS runs). **Parent pin:** doperpowers `703526bc5` (the composite with B1 closed, R17 and R18 ruled, D5 and X1 carrying the door's `tell`, and D8 the app's look; the published set at version 5). The child's section in the composite ("### B3: …") is its spec. D5 (a session MAWS runs; the notice carries nothing an agent wrote) and D8 are its design, D4's one door and D5's content rule binding; X1, X2, X3 and X6 are the contracts it consumes. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design. **Ticket:** MAWS board #906 (B2's is #905).
>
> **Written against:** MAWS master `a1fbca71d`, where B2's first landing is merged (#918: the set's pin, the model, the service, the page's routes and place, the components) and whose code was read; the facts below were read at `030ef33ca` and stand, but where "B2 as built" is said. B2's execution document as landed, `docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md`: B3 imports what B2 built and uses its names exactly (§7 to §15, P1 to P22, K1 to K18 are B2's). The question sheet's C5 on its branch at `63e321f16`, its M4 done and not on master: the teller the waker is built beside. doperpowers `main` at `703526bc5`: the composite; B1's execution document `docs/doperpowers/plans/2026-11-27-task-board-b1.md`, §1 to §5; the Task Board's published set at version 5 (the merge of pull request #676, `10def2e7c`; sminos 1.69.0; digest `1d8c8e4db6d203b68b95acf3a6d6fcb1ebefc2536ea07143d82b5a556407978f`), which B2 pinned under `test/fixtures/task-board/set/`: its README's "Telling again" and "The readers", and the fixtures whose names begin `tell-` and `waiting-`.
>
> **Read before M1:** in doperpowers, the composite's Terms ("MAWS-run session" above all), D4, D5, D8, D9 and X1 to X3 and X6; B1's document, §1 to §5; the set's `README.md` ("The telling", "The readers") and `grammar/texts.md`. Here, B2's document whole; C3's `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md`, §H and M4 (how an item that is no request is fed, placed and drawn: the model for a board item); and, before M4, the question sheet's C5 document, its "Bringing a session up" fact and §W, with the teller itself, `src/services/sheet/owed.ts` (the sibling that starts a MAWS-run session for a sheet answer), the seam's `release` (`src/mawsd/spine-seam.ts`), and the set's README on `tell` ("Telling again", "A sending's identity") with the fixtures `tell-*`.

After this child the owner's Task Board is a place of the MAWS app. A row "Tasks" in the sidebar carries the count of blocking tasks; it opens the board beside the sidebar, the same list and card the local page draws, and the owner comments, declines or completes a task there. A session that holds an open blocking task says so wherever the app draws it: its glyph on its tree row, on its tab and on its Overview card is the task's mark, it stands in Needs you, and it counts in the dock's badge, whether it is running or stopped. And a session MAWS runs is told what the owner did even when its process is gone: where the act asked for a wake, MAWS starts that session in the background and has the door tell it, since sminos never starts a session MAWS runs and is the one that delivers the board's notice.

Nothing in use today changes for a machine with no task. The app's board is on where B2's switch says the board is on (Q2); the starts are behind a switch of their own, off until M5 has seen one happen with a real session (Q18).

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-29) The look: the board drawn as seven frames by the composite's writer and put to the owner, who took the recommended option at each of the four questions; the two that are this child's (the task's mark replaces the session's glyph; "Tasks" is a row of the sidebar) and what the drawing settled are "The look" (N1 to N12).
- [x] (2026-11-29) This document written against the composite at doperpowers `5b735a282` and MAWS master `030ef33ca`.
- [x] (2026-11-29) The document's adversarial review: twelve findings. Eight stand and are taken: what is quieted after a failed start, a wake the start line does not name, a release under a start, a change that moves no count, the notifier's remote path, ⇧⌘J, the acceptance's Done in M5, and that the waker be built beside the sheet's teller. Four were about a message MAWS wrote into the session it started (whose launch it is, a message the host could only queue, a write into a replaced process, a replay of MAWS's own mark) and went with that message (the next line).
- [x] (2026-11-29) The composite's writer's ruling on the last section's entry 11: MAWS writes nothing into a session. The waker starts the session as the teller does and asks the door to tell it (`tell`, the set's version 4); sminos sends the ordinary notice. "When MAWS starts a session", §20 and M4 are written for it.
- [x] (2026-11-29) The sheet's holder's answers to HR1 to HR4, and its two checks of the waker; B2's document took RB1 to RB7 (§22).
- [x] (2026-11-29) The door's `tell` built (doperpowers #675, sminos 1.68.0, the set at version 4, digest `c2cd06efc101adf202c988f4139192a10a3e74da6ab73cdd3f886b763eff80e8`); this document aligned with it as built: the three refusals and their keys, `retold` on every row, what `tell` reopens.
- [x] (2026-11-29) The focused review of M4, the document's last: seven findings, all taken. An outcome the launch's own hook showed is still told, from keys taken before the launch (with the set's version 5); the probe of whether sminos knows `tell` reads the installed command, never the board; the duty to tell is apart from the right to launch, so a running session is told with no launch; a release is announced to the waker before the seam waits (HR4), and the seam's deadline is an interrupted delivery; a launch is spent by the key, so a session's exit starts nothing again; the door's fifty lines and thousand keys, with a line's identity kept across resends; everything read before `want` is read again after it. B2's M1 as built is held to (§22). The document's review ends here: M4's task reviews run at the high rung, and the starts stay off by default until M5's live run passes.
- [x] (2026-11-30) B2's first landing (B2a) on master, `a1fbca71d` (#918); master merged into this branch, and this document brought to B2 as built: the pin already at the set's version 5, the model's `tell` verdicts and waiting rows, `readLine` refusing a `tell` and a `shown`, `TaskBoard`'s props, the host that keeps each line by its key, the stand-in's replay. One wording error fixed: the door's `tell` does not test `retold`. Nothing of the waker's design moved.
- [ ] The question sheet's C5 on master: M4 starts after it. (The sminos release that carries the set's version 5 is out: 1.69.0.)
- [x] (2026-11-29) M1 — The wire, and the spine's watch. Reviewed clean after one fix round (the stamp read apart from the reads, two reads' budget for `board` and `closed`, the remote refusal asserted as `not-offered`, B2's suite counting the watch's read apart). Class 1a green on b323739c1 (run 46355829711); `e2e:lane-a`, `e2e:supervisor-daemon` and `e2e:cross-build` green on b16539f0d (manual mini gate by CI-opt).
- [x] (2026-11-30) M2 — The place: the Tasks row, the page, the acts. Reviewed clean after two fix rounds (Q5 on the machine link, §18's same-seq rule kept with the fixtures rewritten, one task-read lane a window, the no-count case through the stand-in's door, a true relaunch). Class 1a green on 79386835f (run 46374880920); `e2e:lane-a` green on the first cut a67596bfc (manual mini gate by CI-opt), and its rewritten cases are to run with `e2e:default` and `e2e:layout` on c3bebc8da.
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
- **The waker** is the part of the spine that starts a MAWS-run session for an act that asked for a wake (`src/services/task-board/waker.ts`). **A start** is one such bringing-up of one session. An outcome is **owed** a telling while the door has yet to be asked for it (the first predicate), and an owed outcome whose session is gone **authorizes a launch** (the second; Q14). **The teller** is the question sheet's part of the spine that starts a session for a sheet answer (`src/services/sheet/owed.ts`).
- **`tell`** is the act of the door (the set's version 4; version 5 for an outcome already shown) by which a deliverer has the board's notice sent for outcomes the door sent nothing for; an outcome it reopened is **retold**. **The telling** is that notice, sent and delivered by sminos to a session the waker started.
- **The wake switch** is `MAWS_TASK_BOARD_WAKE` and the constant behind it (Q18).

Interface sections are numbered §16 to §22, on from B2's §7 to §15, so a number names one place across the unit's documents. Decisions are Q1 to Q23; the look's settlements are N1 to N12; the acceptance's clauses are C.a to C.j; what is asked of the sheet's holder is HR1 to HR3 and of B2 RB1 to RB7. `R/` is `src/renderer/src/`.

## Verification

- This document: one read by `doperpowers:adversarial-reviewer`, routed by the composite's writer, before M1. "When MAWS starts a session" is read first: a wrong start launches a session nobody asked to launch, and a missed one leaves the owner's act untold.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 (the wire and the watch every later milestone reads) is reviewed before anything consumes it.
- The branch, landing B3a: doperpowers:review-code at **medium**. It is a window's wire onto a service B2's high review already read, components B2 built, and drawing.
- The branch, landing B3b: doperpowers:review-code at **high**. It holds the waker, the only code of this unit in MAWS that starts a process without a person's press at that moment. The review is given "When MAWS starts a session" and §20 as its contract and is asked for every ordering in which a session is started that should not be, started twice, or not started.
- M4's task reviews run at the high rung too. The document itself is reviewed no further: its first review, and a focused one of M4, are folded (Progress).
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
- **The published set** (X1) is the copy B2 pinned (`test/fixtures/task-board/set/`), never edited. B2 pinned it at version 5, which carries everything this child reads (`tell`, `retold`, the owed rows of `waiting --json`); no milestone moves it.
- **B2's modules are B2's** (`src/shared/task-board/`, `R/task-board/`, `src/services/task-board/service.ts`, `cli.ts`, the stand-in). B3 imports the first two through their `index.ts` and model files and adds files of its own beside the service; where it must add to a file of B2's (§20 names each), the addition changes nothing B2's tests pin. Anything else B3 needs of them is a request to B2 (§22).

**MAWS's rules.**

- **Nothing is built or run on the owner's MacBook**, not a focused test file either. A commit is verified by `scripts/ci-gate.sh <worktree> --gates …`, which tests the committed head on GitHub Actions and the project's runners; a call naming no gates is refused. Class 1a is `static,unit,probes`; an Electron group runs on the macOS lane. The live steps (M5) run on the project's Mac runner, driven by a rig.
- **Class 1a runs on hosted Linux for now**: ci-kit's pool stopped starting jobs on 2026-11-29, and B2's gates since ran with `--class1a linux`, where `e2e:sheet-page` and `e2e:desk-web` also run; the Electron groups run on the Mac runner. A pre-existing order flake (`artifact-tools.test.ts`, a tie of two creation times) reads red on most hosted unit runs and is in the tracker.
- **An e2e red on the macOS lane is checked with CI-opt before it is believed.** The Mac runner's file-event service is degraded (MAWS #891), and suites that wait on a file event can fail there on plain master. For the same reason **no bound of this child rests on a file watch**: the watch polls (Q4).
- **Landing goes through MAWS's master-landing-architect**, by the steps and the hand-over line of "How it lands".
- **Another holder's live work is not touched**: `src/renderer/src/sheet/`, `src/services/sheet/`, `src/shared/sheet/`, `src/endpoint/`, `src/engine-host/`, `src/services/sessions/`. B3 calls what those export as it stands and edits none of the six. A change B3 needs there is a request to the sheet's holder; §22 holds the three that were asked and what was answered, and the only edits B3 makes in or beside the six are the two the holder granted (HR1's rows, HR2's type).
- **The wire moves once, in M1** (Q3). Master holds `WIRE_MINOR` 67 at `a1fbca71d`, and the holder's branches take numbers of their own; RL2 is theirs. B3 follows whatever master holds when it lands: on the branch its minor is a stand-in one above master's, renumbered at each merge of master, and the hand-over line says which number this branch holds. B3 changes nothing of RL2, and M4 moves no wire.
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
- **A wire namespace is registered in eight places**: `src/shared/ipc/schema/<ns>.ts`, `schema.ts` (the commands, the events, `MACHINE_EVENTS`), `names/<ns>.ts`, `grades/<ns>.ts`, `wire.ts` (the minor and its history), `src/services/command-budgets.ts`, `src/main/machines/link-surface.ts` (an event to this machine's own app), and, for a command graded by effect, a row of `BY_EFFECT` in `src/endpoint/by-effect.ts`, which `test/endpoint/by-effect.test.ts` requires. A bridged command cannot be graded `internal` (`src/shared/ipc/grades.test.ts`). M1 found more that a new namespace's tests pin: `src/shared/ipc/schema.test.ts` (its `modules` map and C11's list of namespaces added since), `test/support/spine-lists.ts` (`SPINE_COMMANDS`), the generated `routes.json` and `wire-manifest.json` (rewritten by their tests' write modes; with nothing run locally, M1 took the manifest's entries from a gate's failure output), and `link-surface.test.ts`'s client list. `spine-root.test.ts` reads the spine's events from the source by `emit('<name>'`, so an emit is written with its literal name.
- **MAWS's launch loads the person's plugins.** `src/engine-host/launch.ts` passes `--setting-sources user,project,local`, so a session MAWS launches runs the SessionStart shell hook of a sminos installed at user scope: `sminos task remind` prints the start line at a resume and marks its outcomes shown.
- **A start line alone starts no turn.** On a resumed launch a classic SessionStart hook's context rides the next prompt (the question sheet's carriers round, recorded in C5's document). A session that is brought up and that nothing prompts sits idle with the start line unread.
- **Bringing a session up.** `SessionService.acquire(appSessionId, reason, options)` (`src/services/sessions/service.ts`) resumes a session and resolves an `AcquireOutcome` (`src/shared/sessions/setup.ts`): `ready` with `launched` and `joined`, `needs_trust`, `relay_unreachable`, `held`, `archived`, `missing_directory`, `invalid`, `refused`, or `failed`. With `requireEmptyMessage` it refuses (`refused`, reason `busy`, `PENDING_MESSAGE_REFUSAL` in `start-guards.ts`) a start that would send a message the person left waiting. An acquisition that finds a run under way with the same options joins it (`joined: true`), and one that finds a ready process answers `launched: false`: `ready` says a process holds the session, not who launched it. A record's `holder.kind` is `none` when no process holds the session, and `readRecordedRoute(record.gateway)` (`src/shared/engine/route.ts`) is null for a session MAWS only discovered and never launched.
- **A spine that may not wake the host.** `mawsd` loads the spine for a command, for the endpoint, or for the engine host's events; a load that only events caused dispatches nothing to a parked engine host (`src/mawsd/spine-seam.ts`, `spine-hosts.ts`). C5's M4, done on its branch and not on master, adds `want(reason: 'sheet')` to that adapter, which marks the load wanted and resolves at a welcome, within `WANT_WAIT_MS` (60 s).
- **The sheet's teller** (C5's M4, `src/services/sheet/owed.ts`) starts a session with no process that MAWS ran last, with nothing sent: the record, the recorded route and the transcript's last writer (`lastEntrypoint`, `src/services/sheet/last-writer.ts`, against `OWN_ENTRYPOINT`) first, then `want`, then the welcome's capability, then `acquire` with `requireEmptyMessage`, with a ladder of retries (`START_RETRIES_MS`). It is not counted by the root's `Work`.
- **What the root waits for.** `SpineRoot.settled()` waits for what its parts track in a `Work` (`src/services/work.ts`) before a release or a yield stops the parts and closes the index. A part that works on its own schedule and tracks nothing can be running when the index closes. **The seam waits first and stops after**: `release` in `src/mawsd/spine-seam.ts` (read on C5's branch) sets `releasing`, awaits `settle(current.root, exitBy)`, and only then calls `stopRoot`, which calls `root.stop()`; the load that finds it must yield does the same. A stop's wait ends at its exit budget (`SPINE_TIMING.stopSettleMs`, 5 s), after which the process exits with the work in flight and nothing stopped under it; a yield's at `yieldSettleMs` (60 s). So a part's `stop()` is no notice that a release began.
- **What enters a session from elsewhere is read once**, by `src/shared/engine/arrival.ts`, for the live normaliser, the backfill and the reader of another machine's rows. A peer's frame is an arrival of class `peer` and draws no person's bubble: the `tasks` notice in a running session is one. The person's own prompt is never an arrival, but for MAWS's own texts, read whole (`personsText`: its answer envelope, its consent message). A session MAWS runs receives a peer's frame through sminos's delivery for its lane, which settles when the session's observer admits a model request that holds it (the composite's baseline 5).
- **The Electron suites run with the page forced off and the board off by its default** (`launchEnvironment`, `e2e/support/scratch-env.ts`, sets `MAWS_SHEET_PAGE=0`; `MAWS_TASK_BOARD` is left alone and `TASK_BOARD_DEFAULT_ON` is false). A suite that wants the board sets `MAWS_TASK_BOARD=1` in its launch's environment. `e2e/support/launch.ts` gives each launch a scratch sminos home, and `e2e/lane-a.spec.ts` drives a terminal session's stand-in there, with C3's seeded records.
- **B2 as built** (master `a1fbca71d`; B2's §7, §8, §12 to §14).
  - `SpineRoot.taskBoard` is made wherever the spine runs (`spineRuns`), not only where the attention list is, and is absent in a run refused the spine. No call of the service rejects: a rejected input, a passed deadline and a call after `stop()` answer `failed`.
  - `readLine` (`src/shared/task-board/lines.ts`) takes a `done`, a `decline`, a `comment` and a `seen` and refuses a `shown` and a `tell`; it also refuses any escape `JSON.stringify` would not write, so a surface sends `lineText`'s output and nothing of its own making. `doneLine`, `declineLine`, `commentLine`, `seenLine` and `BOARD_ACT_MAX = 50` are there. `BoardVerdictSchema` already reads a `tell`'s verdicts, and `BoardWaitingSchema` rows carry `shown` and `retold`.
  - `TaskBoard`'s props: `board`, `trouble?`, `closed`, `closedTrouble?`, `card(task)` (the task as the surface last read it with its `seq`, `'none'`, a read's failure, or null), `chosen`, `onChoose(task | null)`, `hrefOf?`, `host`, `memory`, `onMemory`, `onClosedShown?`, `onActed?`, `pairing?()`. It measures its own box (`BOARD_WIDE_PX = 900`) and derives the Closed tab itself. It calls `viewing(memory, task)` when a card is chosen and `opened(memory, task, seq, key)` at a press; `again` answers `{ memory, line } | null`.
  - The page's host is made once and keeps each line by its key from the first permitted act until a verdict for that key, always resending the stored line; `wakesMawsSessions` is read when a card is drawn and at a press. The page's store picks what a card draws and whether it is current from one read (`cardOf`: the later `seq`, then the later start).
  - `wakeChoice` draws the box for a MAWS-run asker that is `gone` wherever the host says MAWS wakes, before any other rule; for a terminal asker only when it is `stopped`, would be woken, has a thread and is in a project; none for a terminal asker that is `gone`.
  - `TaskMarkdown` stands under `OwnTranscriptActionsProvider` (`R/transcript/view/context.tsx`), which replaces the ambient transcript actions with `NO_ACTIONS` and what it is given: no action the app adds to the transcript reaches inside a card.
  - K13's line (`sentLine`, `R/task-board/words.ts`) reads an outcome whose `send` is null and that no start has shown as "reads it at its next start", whatever its `wake` and runner.
  - The stand-in (`test/support/fake-sminos-board.mjs`) answers `task waiting --json` with the unshown outcomes and the shown ones still owed, and replays a staged step of the pin for any `task act`, a `tell-*` step among them, holding the lines to the step's own but for their keys; it does not read a step's `world`, and it cannot model a retry across a write in between.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section. Shapes and constants are in §16 to §21.

**Where the board lives in the app.**

- **Q1 · The board is a page, the destination kind `taskBoard`, and it carries the chosen task.** `{ kind: 'taskBoard', task: <id> | null }`: `null` is the list, an id the list with that task's card, as `customize` carries `view` and `show`. The field is what "Open" on a session's card, a Needs you row and a line of "Waiting for you" set, and it is B2's "the chosen task and a way to choose one" for the app. A page and not a tab, because the owner chose a row of the sidebar that opens beside it as Projects does (N1, N3). The Closed tab and a chosen tag are the view's state and are not stored, as on the local page (B2's P17). A stored page of this kind is read by an older build as no page: its union is strict, and hydration falls back to the tabs.
- **Q2 · One switch turns the board on, B2's.** The spine asks B2's `boardOn` (`src/services/task-board/on.ts`) once, at its start. Off: `taskBoard.state` answers `{ on: false }`, the watch never runs, no board item is fed, the sidebar draws no Tasks row, and the other commands answer what B2's service answers them. So the app's board appears on a machine at the landing that turns the local page's on, or under `MAWS_TASK_BOARD=1`, and never before the service under it has run against the real command. A second switch for the app alone was weighed and not taken: two switches for one board can disagree, and a terminal's line would then name a board the app does not show.
- **Q3 · The app reaches the service over a namespace of its own, `taskBoard`.** Five commands owned by `machine` and one event (§16). A window never opens a socket to `mawsd` or a file under the sminos home. Each command is graded by effect with a `no-rule` row (HR1), as `sheet.*` is: callable by a window on this machine and refused to every caller the endpoint carries, until B4 reads what each does for a remote one. `taskBoard.act` takes the lines as the text a window wrote, and the service's own reading of them (B2's P10) is the only one: nothing between a window and the door parses a line and writes it again.
- **Q4 · The spine watches the stamp by a poll and reads when it moves; a window is its own clock while it shows the board.** The watch reads the stamp every 500 ms (B2's P7, and the same reason: no bound rests on a file event) for as long as the spine is loaded and the board is on, since a session's mark must be right when no board is on screen. A moved stamp is one `sminos task list --json` and, when it is answered, one `taskBoard.changed`, which carries the store's `seq`: a write that moves no count (a `shown`, a `seen`, a comment) is still a change a window must read for, since a card on screen draws what it wrote. With no store the stamp says so and no command runs: an absent store is an empty board. For what changes with no write (a session stopping, a thread ending) the watch reads again every 30 s, and a window whose page is on screen and visible reads `taskBoard.board` every 4 s (B2's P8). The watch's reads and the windows' share the service's rule that a caller is answered by a run started after it asked (B2's P9).
- **Q5 · A new press needs a card read since the window last lost this Mac.** B2's P21 for the app: the store's generation starts when the window's link to its own machine's daemon is ready, a task is current once a read that carries it, started in that generation, has been applied, and a link that leaves ready makes every task not current, the board staying on screen. `host.current` answers from it. A line already pressed is offered again as it was.
- **Q6 · Opening the board at a task is an address, and writes nothing.** "Open" on another surface of the app sets the destination's `task`. B2's rule stands as it is (P13): `seen` goes at a press of the task's row or at the first press or key inside its card. A second rule for the app (an Open is a deliberate act, so it clears "Updated") was weighed and not taken: the mark would be cleared before the card was read, which is the failure C3's S14 names.
- **Q7 · Whether a gone MAWS-run asker gets the wake's box is read with the board.** The app's host answers `wakesMawsSessions` from the last read's `wakesMaws` (B2's optional field on a read), which the service fills from the waker: true only where the wake switch is on and the waker runs. Until then the card draws its sentence without the box and the line carries `wake: false` (B2's P12), so nothing is stored that the waker would act on later: an outcome whose `wake` is false is never owed a telling (the first predicate's first row), whenever it was stored.

**How a blocking task marks its session.**

- **Q8 · A board item is an attention item of the existing kind `async_input`, told apart by its id.** Its id is `board:<task id>`; `isBoardItem` reads it bare and as an address. No kind is added to `ATTENTION_KINDS`: the item's schema is closed and travels in whole lists, so a new kind would empty the attention of every session that holds a task in an older app on this machine and in every window on another machine. C3 made the same choice for the same reason (its S10). The cost is the one C3 paid: every place that would read the kind's words or tone for an item reads it through one function (`headingOf`, §19), and a build that does not know the prefix reads a task as "Question waiting" and opens its session, which is what such a build reads of a sheet question today.
- **Q9 · The session marked is the task's target, and only for an open blocking task whose target has not ended.** The target (X3) is who would be told, so after a `/clear` the mark moves to the successor with the task. A task whose target's state is `ended` marks nobody; one that is `running`, `stopped`, `gone` or `unknown` marks its session. The item is fed only where the index holds a session with that engine id, and never for an archived one. A needed or an optional task marks no session. A session the app has no record of has no row to mark: its tasks are on the board alone.
- **Q10 · Board items are a sixth list of the attention service, projected from the watch's snapshot, and silent.** Never restored from the attention store, built again from the first snapshot after a start. MAWS's notifier tells none, in the app or to the system: the machine's notification for a new blocking task is the asker's mod's (D8; B1's M4), and a second one from MAWS would announce the same task twice. Two things make it so. Every board item is given as silent at every projection, which quiets this machine's; and the notifier passes over a board item's id before it posts anything, on its local path and on its path for another machine's items, which reads no `silent`. The item counts in the dock's badge and in Needs you, as every `async_input` item does.
- **Q11 · The task's mark takes the glyph only when nothing else in the session waits.** `glyphFor` reads the open actionable items without the board items first; whatever that gives (a question, a plan, an error, an approval, a sheet question standing alone) is the glyph. With none, an open board item gives `□` in the warning tone, labelled "Task for you", pulsing while the digest's phase is `working` or `starting`, and for a listed row while its word is `busy`. A sheet question beside a task gives the task's mark: C3's L5 draws the calm glyph only when sheet questions are all that waits. The Needs you row keeps the list's `◐`, in the warning tone.
- **Q12 · A board item of this machine opens the board at its task, and nothing else.** `showWaiting`, the Needs you row, ⇧⌘J, a notification's button, the line in "Waiting for you", the Overview card's and the channel card's line and the hover card all end in `openTaskBoard(task)`, and they get there before any session is brought to the front: a way in that opens the session's tab first and the item second (⇧⌘J today) is given the board item first and moves no tab. The item's machine is read from its address: another machine's `t7` is another store's task and never opens this machine's `t7`; until B4 it goes where that machine's session goes, with no board. It mounts no request card, no form and no sheet, raises no jump pill and marks no call: `waitingForms`, `placeWaiting` and `waitingByCall` pass over it. Nothing is closed from a line. Where a surface has no board of this machine to open (desk-web; a window drawing another machine's session), the line reads the same and offers no Open; B4 gives it one.
- **Q13 · A board item changes nothing of the session it marks.** It is in no digest (a session with a blocking task that is working reads working, and its glyph pulses for that), holds no process, is in no table of the engine host, and has no request view (`attention.request` answers none). A board item carries no agent: a task a subagent assigned marks the session, never the subagent's row.

**The start.**

- **Q14 · The duty to tell and the right to launch are two tests.** An outcome is *owed* a telling while it waits, asked for a wake (`wake` true), is a MAWS-run session's (`runner` `maws`), was sent nothing (`send` null or `none`), was not retold, and is less than three days old. An owed outcome *authorizes a launch* only when, besides, its target is `gone`, its key has brought no session up in this load, and the session is one MAWS ran last and can resume: the index holds its record, not archived, with no process, launched by MAWS, its transcript written last by MAWS. A target that is already `running` and is owed is told, with no launch. One test for both, which this document first had, cannot recover: a session that came up and was not told (the door did not see it yet, the door did not answer, the spine was released, the owner's act landed between the read and the launch) is not gone, so it was never looked at again. Each part of the first test has its reason.
  - *Sent nothing.* An act that found the session running was answered `now`, and a notice was written for it (`send` is `due` or `sent`); the session read it, or sminos held it. That outcome still waits until a start line names it, and its `wake` is still true. Starting the session for it when its process later goes, which in MAWS is every idle session sooner or later, would launch a session to say what it has already read. `send` null with `wake` true is what the door writes for `told: maws`; `none` is a sending that could write nothing.
  - *Not retold.* An outcome the door already reopened is owed nothing more, whatever became of that notice, a sending that ended `none` included. This is what ends a telling, and it is in the store, so it holds across a restart. With the first part and `wake`, it is also exactly what `tell` reopens, so the waker asks for nothing the door would pass over.
  - *Three days.* The composite gives a terminal thread three days in which a wake that was asked may still arrive (D7). Past them the owner's act is old news: it is named at the session's next start and starts nothing. Without a horizon, the first load after this child lands would start a session for every such outcome the store ever kept.
  - *A session MAWS can resume, and ran last* (the launch alone). Lane B says a session's controller is the MAWS app; it does not say this daemon's index holds it, or that it was not archived or deleted there. And the reader's `runner` is the controller's lane as sminos recorded it, while the teller asks the transcript itself who wrote last; the two can disagree for a session MAWS launched once and a terminal resumed since, and a session a terminal ran last is not MAWS's to start. The waker holds to both (the holder's check), before it asks for a host and again after, since a terminal can come and go while it waits.
  - Whether the session is a member of a project is in neither test: membership can land after the launch, and the door answers `not-addressable` until it has.
- **Q15 · MAWS starts the session and writes nothing into it; the door tells it.** Having brought the session up, the waker hands the door one `tell` line a task, naming the session and that task's owed keys. The door reopens those sendings and sends the board's ordinary notice to the target as it stands, by sminos's delivery for a session MAWS runs, which is the path the acceptance already names for a running one. The notice opens the session's turn; the start line, where sminos's hook ran in the launch, is in that prompt's context. Why not a message of MAWS's own, which this document first built: a second deliverer of the same news needs everything a deliverer needs (to own the launch, to bind its write to it, to know the write was made before marking anything, to mark through the door), and sminos has all of that for every notice already. The cost is that the door needed an act it did not have, which the composite's writer added, and that a session in no project cannot be told this way: it is started, asked for along the ladder, and given up quietly.
- **Q16 · The keys of a telling are taken before the launch; an outcome is told once; a launch is spent by the key.** *Before the launch*: the start hook of the launch the waker makes marks the session's outcomes shown, which takes them out of `waiting`; the waker therefore tells the keys it read before `acquire` and never reads `waiting` to learn what to tell a session it just started, and the door reopens a shown outcome as any other (the set's version 5). *Once*: the door's `retold` is the record, in the store, and the waker never asks for a key that carries it (the first predicate's row 4). The door alone would not hold that: its `tell` does not test `retold`, so it passes a retold key over only while that key's sending is `due` or `sent`, and would reopen a retold `none`. *Spent*: a key for which an acquisition answered `ready` never authorizes another in this load of the spine, whatever the index says afterwards. Without that, a session that came up, could not be told and exited would be launched again at its own exit, for ever. What an interruption between the launch and the first `tell` leaves (a death, a release cut at the seam's deadline): a session up and untold. The next load tells it without launching, whether or not the launch's hook had shown its outcomes: from the set's version 5 `waiting --json` also lists an outcome that is shown and still owed a telling, so the read finds it.
- **Q17 · Any `ready` is told, and one start runs at a time.** The waker does not ask whose launch it is: sminos delivers to the session by its id, to whatever process holds it, so a launch the app or the sheet's teller made in the same moment is told as the waker's own would be. The start is refused where it would send a message the person left waiting (`requireEmptyMessage`). MAWS marks nothing `shown`: the start line does, where it runs, and where it does not the outcome stays unshown, is owed nothing once retold, and is named at a later start (D9: nothing proves a read). An `applied` tell whose sending then ends `none` is accepted the same way.
- **Q18 · The starts are behind a switch of their own, need a sminos that knows `tell`, and happen only while the spine is loaded.** `MAWS_TASK_BOARD_WAKE=1` turns the waker on and `0` off; with neither, the constant `BOARD_WAKE_DEFAULT_ON` decides, false until M5 sets it true after its live steps pass. Off, the waker reads nothing and starts nothing, and `wakesMaws` is false, so no surface offers the box. The same under a sminos older than the set's version 5, which the waker learns from the installed command itself, by the set's manifest the plugin ships beside it (§20), and never from what is on the board: a card must know whether to offer the box for the board's very first task. The waker is a part of the spine: an act made while no spine is loaded (the app closed, no page asked for) is acted on at the next load, within Q14's three days. `mawsd` loading a cold spine at every change of the store was weighed and not taken: it would load the services for every task of every terminal session on a machine where MAWS runs none.
- **Q19 · A parked engine host is woken through the teller's `want`, and nothing but a resume is asked of the host.** The start calls `host.want('board')` before the acquisition, on the same host object the teller is handed; M4's pull request widens the reason's type (HR2), and M4 starts after C5 is on master. The waker reads no capability of the welcome: an engine host of before this child is launched on as a new one is.
- **Q20 · Nothing is drawn for the telling.** It is the board's notice, a peer's arrival, and the transcript draws it in a session the waker started as in any other. An arrival class and a recognised sentence, which this document carried while MAWS wrote the message, are gone with it, and HR3 with them.
- **Q22 · The waker is the teller's sibling; it quiets an attempt, never a session; and it resends bytes or mints a key, by what the door said.** "Built on the teller" says what is taken from `owed.ts` and where the waker differs. A failed acquisition's keys are tried again on the teller's ladder and then at a recheck every ten minutes, for as long as they authorize a launch; a key that was not among them begins at once; a welcome of the host begins again without waiting. A `tell` line whose result is unknown is sent again as the same bytes, for as long as it is unknown; a line the door refused and kept the refusal of is asked again under a new key; a telling is cut into calls of fifty lines and lines of a thousand keys, the door's own limits.
- **Q23 · A release is announced to the waker before the seam waits, cancels a start that has not launched, and waits for one that has.** The seam settles the root's work before it stops the root's parts, so `stop()` is too late a notice; the root gains `releasing`, which the seam calls first (HR4). The waker's passes are tracked by the root's `Work`. At the notice no trigger is admitted, and a start before `acquire` ends at once; after `acquire`, the launch and the telling's first call run to their end, unless the seam's own deadline cuts them, which is an interrupted delivery (Q16).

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
- **K13's line for an act MAWS is about to start a session for.** B2's `sentLine` reads it "reads it at its next start" until the door's `tell` reopens the sending, a few seconds; after, "Sent to <asker>". B3 changes no word of B2's for it. It is on the list for the owner's eye at M5, and a word for those seconds ("is being started for it") would be an addition to `words.ts` asked of B2's holder then.
- **Frame 6's sidebar** draws the sheet's calm row beside the task rows; nothing of the sheet's drawing changes.
- Not drawn at all: the dark theme, keyboard focus, the OS notification (B1's), the terminal's line, the phone (B4). Tokens and the components' own focus outline carry the first two.

**The built look.** M5 photographs the built surfaces on the Mac runner (the sidebar with the Tasks row and three marked sessions, a tab strip, an Overview card, "Waiting for you", the page at 1200 px, a MAWS-run asker's card with its box, the notice in a started session's transcript) to a directory outside the repository, and hands the pictures to the composite's writer for the owner, the hover card first, since no frame shows it.

## When MAWS starts a session

The waker is concurrency-shaped: the owner acts from any surface, the door writes, the hook marks, a person, the app or the sheet's teller can start the same session, a terminal can take it, the spine can be released or cut at a deadline, and `mawsd` can die between any two steps. Its events, what it keeps, its two predicates, the order of a start and of a telling, and what each case leaves are fixed here, before any code.

**MAWS writes nothing into a session** (the composite's writer's ruling, 2026-11-29). The waker brings the session up, as the sheet's teller does, and asks the door to tell it: `tell`, an act of the door beside `shown`, reopens the sending of the outcomes it names and sends the board's ordinary notice to the target as it stands then. The notice has one deliverer, sminos, for a session that was running when the owner acted and for one MAWS started for the act alike. What an earlier form of this section built so that MAWS could write the message itself, and what the document's review found in it (whose launch it is, a message the host could only queue, a write into a replaced process, a replay of MAWS's own mark), is gone with the write: sminos addresses a session by its id and delivers to the process that holds it, whoever launched it.

**`tell`, as the waker reads it** (the set's README, "Telling again"; the fixtures `tell-*`; the set's version 5 for the one rule marked so). A `tell` line names one task, the session that is its target, and outcome keys, at most 1,000 a line and 50 lines a call. The door resolves the target afresh in the tell's step. It refuses the line, changing no outcome, as `not-target` (the session is not the task's target), `not-running` (no process holds the target) or `not-addressable` (the target runs and is a member of no project); each refusal is kept under its key, and a new key may ask again. Otherwise it reopens each named key of that task whose `wake` is true and for which nothing was appended (`send` null, as the door's `maws` decision leaves it, or `none`): `send` is made `due` and `retold` set, in that step. **Whether the outcome was shown is not asked** (version 5): the start hook of the very launch the waker made marks its outcomes shown before the waker's `tell` can arrive, and they must still be told; `waiting --json` goes on listing such an outcome, with its `shown`, until it is retold. A key that is not the task's, whose sending is `due` or `sent`, or whose `wake` is false is passed over. **`retold` is not tested by the door**: a retold key is passed over only because, and only while, its sending is `due` or `sent`; one whose sending ended `none` would be reopened by a later `tell`. That the waker asks once is therefore its own rule: it names no key whose row carries `retold`, and it mints a fresh line only for keys whose last line was refused, which changed nothing. The verdict is `applied`, `told: "now"`, with `keys` the keys reopened, possibly none. The door then resolves each reopened sending as any due one: a running target is sent the notice; one that stopped since, or whose append failed, ends `none`. `retold` stays whatever the sending became.

### Built on the teller

The question sheet's teller (`src/services/sheet/owed.ts`, C5's M4) already starts a session MAWS ran last that has no process, with nothing sent, and it meets the same sessions. The waker is written as its sibling, in its own file.

**Taken as it stands.** One pass at a time, a trigger during a pass owing one more. The order of a start: everything that needs no host first (the record, the route, the transcript's last writer), then the statement of need (`want`), then what the waits may have changed read again, then the acquisition. The test that MAWS ran the session last, by the teller's own reader (`lastEntrypoint`, `OWN_ENTRYPOINT`). The acquisition itself, `acquire(appSessionId, 'resume', { requireEmptyMessage: true })`, how each of its outcomes is read, and that any `ready` will do: whoever launched the process, the deliverer finds it. The ladder for a start that may pass (`START_RETRIES_MS`, imported). A stop that is checked after every await.

**Where the waker differs, and why.**

- *After the launch it asks the door to tell, and telling is a duty of its own.* The teller's deliverer is inside the session and is rung by the engine host, so the teller's work ends at `ready`. The board's deliverer is sminos, outside, and sends when the door is asked. So the waker has two things to do that do not always come together: launching, which only a gone session needs, and telling, which is owed to a session however it came to run.
- *It tells the host no table and reads no capability.* The teller needs a host that knows `engine.sheetOwed`. The waker asks nothing of the engine host but a resume, which every host has, so after `want` it launches on whatever host is welcomed, an older one as a new one.
- *What is quieted is an attempt, never a session.* The teller leaves a session whose retries ran out until that session's next change. For a wake that is too long: a new act of the owner's on another task of the same session must start it, and a host that comes back must be tried.
- *A launch is spent by the key.* The teller's `tried` is cleared for nothing, and neither is the waker's: an outcome that has once brought a session up in this load never brings one up again in it, whatever the index then says of that session.
- *Its work is counted by the root, and it is told when a release begins.* The teller is neither.
- *What ends a telling is in the store.* The door marks an outcome `retold` when it reopened its sending; a retold outcome is owed nothing, and that holds across a restart.

### Who acts, and on what

One waker, on the spine, started where the board's service is when the board is on, the wake switch is on, the installed sminos knows `tell` (§20's probe), and the attention list and the index are available. It reads `waiting --json`, the index and a transcript's last writer. It causes two things and nothing else: a launch (`acquire`) and `tell` lines through the door. It sends no message, claims no operation of the host, marks nothing `shown`, and hears no event of a session.

### The two predicates

A row of `waiting --json` is **owed** a telling when all hold. This is the duty, and it does not ask what the target is doing:

| | condition | read from |
|---|---|---|
| 1 | `row.wake === true` | the row |
| 2 | `row.target.runner === 'maws'` | the row's target, computed at that read |
| 3 | `row.send === null`, or `row.send.state === 'none'` | the row |
| 4 | `row.retold === null` | the row |
| 5 | the read's time minus `row.at` is at most `WAKE.horizonMs` | the row; the waker's clock |

Rows 1, 3 and 4 are what `tell` itself reopens. A row whose `send.state` is `due` is owed nothing yet: the door or the daemon resolves it, and the next pass reads what it became.

An owed row **authorizes a launch** when, besides:

| | condition | read from |
|---|---|---|
| 6 | `row.target.state === 'gone'` | the row's target |
| 7 | `row.key` is not in `launched` | memory: no key brings a session up twice in one load |
| 8 | the session is not held by `preflight`, by `waiting`, or by an `attempt` whose timer has not fired and whose keys hold every owed key of the session | memory |

What each owed row gets, by its target's state at the read: `running`, the telling alone, with no acquisition; `gone` and authorized, the start; `gone` and not authorized, nothing in this pass; any other state (`unknown`), nothing.

### What is kept

In memory, for one load of the spine, and nothing on disk:

- `launched`: the keys for which an acquisition answered `ready`. Never cleared in the load, by an index change or anything else. It is the spent authorization of row 7.
- `preflight`: by engine session, the refusals of what needs no launch (no record, archived, never launched by MAWS, not run last by MAWS) and of an acquisition that is final until the person acts. Cleared for a session when its index row changes, since that is what such a refusal was read from. Clearing it gives no key back its launch.
- `attempt`: by engine session, `{ keys, failures, timer }`: the keys the last failed acquisition was for, how many failed, and the retry armed.
- `waiting`: the sessions refused for a message the person left waiting. Cleared for a session when its index row changes, and by the recheck.
- `telling`: by engine session, the telling in progress: the keys it holds, by task; its prepared lines, each with the verdict heard for it or none yet; its place on `WAKE.tellAgainMs`; and the keys it gave up on.

**The keys of a telling are taken before the launch and kept.** They are the session's owed keys at the read that decided the start, and the waker reads `waiting` no more to decide what to tell that session: the launch's own hook marks those outcomes shown in the meantime, which changes nothing of what is owed. From the set's version 5, `waiting --json` lists every outcome no start has shown and, beside them, every outcome that is shown and still owed a telling (`wake` true, `retold` null, `send` null or `none`), each row carrying its `shown`; the door reopens a shown outcome as any other. So the first predicate has no row for `shown`, and a telling for a target found running, in this load or the next, takes its keys from the read that found it.

### What moves the waker

One pass at a time; a trigger during a pass owes one more. The triggers: the waker's start; the watch's stamp moving; the watch's 30 s read; a change of the index; a welcome of the engine host; a timer of an `attempt` or of a `telling`; and the recheck, every `WAKE.recheckMs`, which clears `waiting`, fires every `attempt` whose ladder ran out, and reopens every `telling` whose ladder ran out on `not-running` or on a door that did not answer, for as long as any of them holds anything. After the release's notice (below) no trigger is admitted and every timer is cancelled.

A pass:

1. `waiting()`. Not answered (`ok: false`): the pass ends; the next trigger reads again. A `telling` already in progress is not dropped by it.
2. For each session with a `telling` in progress whose timer has fired, and each session with an owed row whose target is `running`: the telling (below), with the kept keys and the owed keys of this read together.
3. For each session with a row that authorizes a launch, ordered by its oldest such row's `seq`, one at a time: the start.

### The start

For one session. **K** is its owed keys at the pass's read, by task. Nothing of the host is touched before step b, nothing is launched before step d, and the waker stops at the first step that says so.

- a. **What needs no host.** `sessions.byEngineId(session)`: none, or archived, or `readRecordedRoute(record.gateway)` null: the session joins `preflight`, one log line, stop. `holder.kind` not `none`: stop (MAWS holds a process the reader did not see yet). The transcript's last writer is not `OWN_ENTRYPOINT`, or there is no transcript: `preflight`, one log line, stop. That last test is the teller's and is held to as well as the reader's `runner`: sminos reads the controller's lane, and a session MAWS launched once and a terminal resumed since could read `maws` there while a terminal ran it last.
- b. **The host.** `await host.want('board')`, where the spine has it; it can take up to its own bound, a minute. It rejects: a failed attempt.
- c. **Everything again, after the wait.** A terminal can open, write and close the session while `want` is held. So: the record again (there, not archived, its engine session id the one step a read, `holder.kind` `none`); the transcript's path again and its last writer again, `OWN_ENTRYPOINT`; `waiting()` again, and K again from it, by both predicates. Any of it fails: stop, with step a's consequence for the record and the writer, and nothing for an empty K. The holder is read once more in the same synchronous stretch as step d's call.
- d. **The launch.** `acquire(appSessionId, 'resume', { requireEmptyMessage: true })`, and by its outcome (the table below). At `ready`, however it came to be, every key of K joins `launched`.
- e. **The telling**, with K.

| `acquire` answers | what it means | what follows |
|---|---|---|
| `ready`, however it came to be | a process holds the session | K joins `launched`; the telling |
| `refused`, reason `busy`, `PENDING_MESSAGE_REFUSAL` | a start here would send a message the person left waiting | the session joins `waiting`: the person's own continuation starts it |
| `needs_trust`, `missing_directory`, `archived`, `invalid` | final until the person acts | `preflight`; one log line |
| `held` | another process has taken the session | `preflight`; the next read finds its runner or state changed |
| `relay_unreachable`; `failed`; `refused` for any other reason; a thrown error; `want` rejected | may pass, or cannot be told apart | a failed attempt for K: a pass after the next of `START_RETRIES_MS`; after the third, at each recheck |

### The telling

For one session and a set of keys by task: after a start's `ready`, or for a target a read found `running`, with no acquisition.

- **Prepared once.** The keys are cut into lines, one task a line and at most `TELL_KEYS_MAX` keys a line, a task with more taking a second line; each line is built by `tellLine` under a key minted then and kept as the text `lineText` gives. The lines are cut into calls of at most `BOARD_ACT_MAX`.
- **Sent, and read line by line.** Each call is `board.tell(lines)`. A line's verdict decides that line alone:

| the door answers a line | what it means | what follows for that line |
|---|---|---|
| `applied`, `told: "now"` | the door reopened what it names in `keys`, marked those `retold`, and sends the notice to the target as it stands. A key of the line not in `keys` it passed over: its sending was `due` or `sent` already | done. Nothing more is asked for any of the line's keys |
| `refused`, `not-running` | no process holds the target at the tell's step; no outcome changed; the refusal is kept under that key | a fresh line for the same keys, under a new key, at the next of `WAKE.tellAgainMs`; after the last, at each recheck |
| `refused`, `not-addressable` | the target runs and is a member of no project yet; no outcome changed; kept under that key | a fresh line under a new key at the next of `WAKE.tellAgainMs`; after the last, the waker gives up quietly: the keys are marked given up in the `telling`, one log line, and nothing more is asked for them in this load |
| `refused`, `not-target` | the task's target is another session now (a `/clear` since the read) | done for this session; the next pass reads the store, and the new target's rows are judged afresh |
| any other verdict | the door will not tell these | given up, as above; one log line |
| no verdict: the call unanswered, `busy`, `failed` | unknown: the door may have applied it | **the same bytes again**: `board.tell` resends the call's text itself (§20), and if it still has no verdict the waker sends that same text at the next of `WAKE.tellAgainMs`, then at each recheck. A line is never rebuilt while its result is unknown |

- **A fresh key only after a kept refusal; the same bytes after an unknown result.** The door keeps every first verdict under its key: a line resent after silence is answered with what the door did the first time, and a refusal resent would be refused for ever.
- **Ended** when every line is done or given up; the `telling` is dropped. It is also dropped when a read shows the session's target `gone` with nothing left to tell a running process: what is still owed then is in `waiting`, shown or not, where row 7 keeps it from launching again in this load.

**An `applied` tell whose sending ends `none`** (the session stopped between the step and the sending, or the append failed) leaves the outcome retold and unsent. The waker asks no more for it; the start line names it. That is accepted, and is the composite's D9's to say (the last section).

**Where things are decided.** A launch, at step c's reads and the holder read before the call. What is told, by the keys taken at that read. Which process the notice reaches, whether it is live and whether it starts a turn: by sminos's delivery, as for any notice.

### Release

`src/mawsd/spine-seam.ts` releases a spine by waiting for its work first (`settle(current.root, …)`) and stopping its parts after (`stopRoot`, `root.stop()`); a yield does the same. A part that learns of the release only at `stop()` has, by then, been admitting triggers through the whole wait, and its tracked work has been holding that wait open. So the waker is told earlier (HR4, as the holder answered it): the root gains one optional method, `SpineRoot.releasing?()`, fanned out to the parts that register for it, and the seam calls it once, synchronously, right after `set('releasing')` and before its first `settle`; and again on the load that finds it must yield, before that path's `settle`, since the waker's first pass begins at the spine's start and a start can be under way there. It can neither hold nor fail the release: it returns nothing the seam reads, each part's call sits in its own `try`, and a throw is logged and passed over. It is one-way: a release once begun never returns to `loaded`, so a part that quiesced is never asked to run again. `root.busy()` and `settled()` keep their meaning: a start already at `acquire` when the call comes is work the settle waits for. Only the waker registers; the sheet's teller does not take the hook. The waker's side of it is `quiesce()`.

- **At `quiesce()`**: no trigger is admitted and every timer is cancelled. A start that has not called `acquire` (steps a to c, an await in `want` or in a read) is cancelled: the pass ends at once, without waiting for what it stood on, and nothing is launched. A telling between two sendings sends no more.
- **Once `acquire` is called**: its answer is waited for, and for a `ready` the telling's first call is sent and its answer waited for. A session brought up and not told is the one thing a release should not leave. Nothing after that first call is waited for.
- **The seam's deadlines cut it anyway.** A stop waits for the root's work for its exit budget (`stopSettleMs`, 5 s) and then exits with it in flight; a yield has its own (`yieldSettleMs`, 60 s). An acquisition can outlast either. What the cut leaves is an interrupted delivery, the same as a death: a session up and not told. The next load's first pass finds its target `running` and its rows owed, shown by the launch's hook or not, and tells it with no launch.
- **`stop()`**, which the seam calls after its wait, is then only the end: nothing is left to cancel.

Every pass is run inside the root's `Work`, so the index is not closed under a start the seam did wait for.

### What each case leaves

| the case | what the owner sees | what the session is told |
|---|---|---|
| a Done with the box ticked, the process gone | the session starts in the background within a few seconds | the launch's hook shows the outcome in the start line; the `tell`, with the key taken before the launch, has the notice sent all the same, and it opens the session's turn |
| the same, no hook in the launch | the same | the notice, if sminos can deliver to that launch; the outcome retold and unshown, named at a later start |
| a Done with the box cleared; a needed task's Done with the box untouched | nothing starts | named at its next start |
| a Done while the session ran, its process gone later | nothing starts | the notice then; named again at its next start |
| two acts on two tasks of one gone session, seconds apart | one start | two notices where the second landed before step c's read. Landed after the process ran, the second is the door's own notice (`now`). Landed in between, its row is owed and its target `running` at the next read: the telling alone, no second launch |
| the app's own Start, or the sheet's teller, acquires the session in the same moment | one process | the waker tells whoever's launch it is: the notice goes to the session, not to a launch |
| a terminal opens and closes the session while `want` is held | nothing starts: step c reads the writer again | named at its next start |
| the conversation cleared, or the task's target moved, between the read and the telling | the session that was started stays up | nothing by that line (`not-target`); the new target by the predicates |
| the door does not see the process yet (`not-running`) | the session is up | asked again under new keys along `tellAgainMs`, then at each recheck while it runs; no second launch |
| the door does not answer | the session is up | the same bytes again; when the door recovers, its first answer under those keys |
| the started session is a member of no project through the last retry (`not-addressable`) | the session is up | nothing by a notice; given up for this load; its start line has the act |
| the session exits untold (the index reads `self` then `none`) | it is not started again in this load | its key is in `launched`; a later load may start it once, within the three days |
| the session stops between the tell's step and the door's sending | it was up for a moment | the sending ends `none` and the outcome stays retold: nothing more is asked, and a later start names it |
| fifty-one tasks of one session asked for a wake | one start | two calls of the door, fifty lines and one; a notice an outcome |
| a wake-asked outcome the start line did not name (it names twenty) | one start | the notice, by `tell`; retold, so nothing is asked or started for it again, in this load or a later one |
| three acquisitions failed (the relay down, the host not coming) | nothing starts; a line in the log each time | a recheck every ten minutes within the three days; a new act on another task of that session begins the sequence again at once |
| the session archived, deleted, never launched by MAWS, or run last by a terminal | nothing starts; the local page's card had offered the box (a limit, logged) | named at its next start, if it has one |
| a message the person left waiting in the session | nothing starts until the person sends or discards it | named at that start where the hook runs |
| the spine released, or cut at the seam's deadline, during a start | before the launch, nothing happened; after it, the session may be up and untold | the next load tells a running target without launching, its outcomes shown by the launch's hook or not |
| `mawsd` dies after the launch, before `tell` | the session is up and idle | the same as the row above |
| `mawsd` dies after `tell` | nothing more | retold: nothing is owed |
| the app closed and no spine loaded when the owner acts from a terminal | nothing starts until MAWS's services next load, within three days | then, as the first row |
| a sminos that does not know `tell` | no box on any card, from the first read of an empty board on; nothing starts | named at its next start |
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
      onStamp(listener: () => void): () => void;          // the stamp moved; the waker (§20). Fires at every move seen, the first included
      feed(read: BoardRead): void;                        // a window's taskBoard.board answer, applied as the watch's own read (added in M1)
      stop(): void;
    }

The stamp is read with B2's `boardStamp(home)` (`src/services/task-board/stamp.ts`), over the sminos home, and the counts are B2's `boardCounts`. A stamp that says "no store" sets the snapshot to the empty board with no command run. A moved stamp, and each `idleMs`, is one `service.board()`; its answer sets the snapshot and the state, calls `onRead`, and emits `taskBoard.changed` when the state differs from the last one emitted in anything, its `seq` included. So every write to the store is one event, whether or not a count moved, and a read that finds nothing written is none. A read not answered (`ok: false`) sets `counts` null with its `why`, keeps no snapshot, and is tried again at the next stamp or interval. `taskBoard.board`, `closed`, `task` and `act` call the service directly; a `taskBoard.board` answered also feeds the watch, so a window's own clock keeps the marks fresh while a board shows.

As built (M1): `onRead` is called at every snapshot the watch applies (its own reads, a fed one, the no-store empty board) and with `null` after a failed read, so §19's feed needs no second path. `state()` answers `{ on: false }` until both `on` and `home` resolved with the board on, then `{ on: true, seq: null, counts: null, why: null, wakesMaws }` until the first read lands. A failed read keeps the last answered `seq` (`counts` null, `why` set), `seq: null` meaning no read was ever answered; it is tried again at the next move of the stamp or the next `idleMs`, never at a 500 ms tick that saw nothing move, so a sminos that cannot answer is not started twice a second. The three reads have budgets of `BOARD_TIMING.readMs` and five seconds in `command-budgets.ts`, beside the act's. With the board on, the watch lists the board when the spine loads, so a daemon suite that pins the exact runs of `task` sees that read (B2's `process-sheet-page-board.test.ts` counts it at least once). A remote caller is refused the five as `not-offered` before `no-rule` is reached: the holder's offer table (`src/endpoint/offers.ts`) offers none of them; the `NO_RULE` rows are what B4 replaces. For B4: they cannot be reached behind an offer row whose target is `machine`. The floors `view` and `approve` are session ranks, so `authorize` refuses `no-target` at its floor check, before it reads the effect's rule. B4 needs a target that places a session, or floors of the machine's grade (`test/endpoint/task-board-remote.test.ts` holds today's `not-offered`).

In `src/services/spine-root.ts`: beside B2's service, `boardOn` (`src/services/task-board/on.ts`) asked once (Q2); when on, the watch is made and started, `registerTaskBoard` is called, and the watch is stopped with the spine's parts. All of it sits where B2's service is made, wherever the spine runs; only the feed of board items (§19) and the waker (§20) wait on the attention list and the index. When off, `registerTaskBoard` is still called over a watch that answers `{ on: false }` and starts no timer.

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

`appTaskBoardHost` is made once for the window, as the page's is, so a remount of the page forgets no key. `newKey` is `crypto.randomUUID()`. `act(line)` keeps the line by its key from the first permitted act until a verdict for that key or a call refused whole, and always sends the stored line's `lineText`, so the same line again is the same bytes; it calls `taskBoard.act` with that one text and resolves the result for that line, a call that fails or passes its budget as `{ ok: false, why: 'failed' }`. `current(task)` is the store's (Q5), and a line this host has not sent before, for a task that is not current, makes no call. `wakesMawsSessions` is a getter over the state's `wakesMaws`, read when a card is drawn and at a press. `openLink` opens an `http` or `https` address in the system's browser by the app's existing way and nothing else.

`TaskBoardPage` gives B2's `TaskBoard` its props as built: `board` and `closed` (the last `BoardRead` of each), `trouble` and `closedTrouble` (a read the wire did not answer, the board as it was kept), `card(task)` from the store, `chosen` (`destination.task`), `onChoose` (`openDestination({ kind: 'taskBoard', task })`, `null` for the list), `host`, `memory` and `onMemory` from the store, `onClosedShown` (the store reads the closed tasks while the tab shows) and `onActed` (it reads that task again). It gives no `hrefOf`, the app having no address for a task, and no `pairing`, having none: the store's generation (Q5) is what a lost link moves. What a card draws and whether it is current are one read in the store, by the rule of the page's `cardOf` (B2's §12): the later `seq` among the snapshot, the task's own read and the closed list, and of two at one `seq` the one started later. `TaskBoard` itself calls `viewing` and `opened`; the page calls neither (Q6; B2's §13).

As built (M2). `R/stores/task-board.ts` exports `useTaskBoard`, `connectTaskBoard(client, deps?)` (called in `R/App.tsx` beside `connectSheets`), `taskBoard.{show, showClosed, acted, current, remember}`, `cardOf`, `chosenOf`, `wakesMawsOf`, `boardOnOf`, `resetTaskBoardStore`; `R/task-board-app/` holds `host.ts` (`appTaskBoardHost(client, store?)` and `windowTaskBoardHost()`, the one host a window), `TaskBoardPage.tsx`, `TasksRow.tsx` (`rowCount`) and `copy.ts` (`TASKS`; the off page's words, "The task board is off on this Mac.", and the row's screen-reader count are the executor's own). No `@source` was needed: the app's styles already walk `R/`. **Q5's link is the local machine's `capabilities` in `machines.list` and `machines.changed`**: main sets them at the daemon's welcome on its machine link and drops them when that link closes, and it is the one signal of that link a window sees (`host.status` is the engine host's). It turns at the welcome, a moment before main streams events, so a change written in that moment is read at the next interval or change. A `taskBoard.changed` carries the state whole and is applied as it is, with no `taskBoard.state` read after it. Visibility gates only the 4 s interval: a change's reads go out in a hidden window too, since macOS can report a covered window hidden. Task reads share one lane a window: one out; behind it at most the first act's readback and the latest choice; at a drain the readback goes first, then the choice while it is still the page's task and absent from the snapshot. `cardOf` and the serial reader repeat the local page's store's (`apps/sheet-page/src/board/store.ts`), which the app cannot import; one shared primitive is in the tech-debt tracker, B2's holder's to agree. In the e2e cases a staged step is rewritten over the store as it stands (`stageOn`: only the acted task changes, `seq` one past the store's), since B2's stand-in replays a step's `after` whose `seq` can repeat the store's.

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
      TranscriptActions gains openTaskBoard(task: string): void           // a no-op in NO_ACTIONS; the app's is R/main/task-board.ts's. It does not reach inside
                                                                          // a card: TaskMarkdown's OwnTranscriptActionsProvider gives its Markdown NO_ACTIONS and its own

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

Added to B2's modules, each beside what is there and changing nothing B2's tests pin:

    src/shared/task-board/model.ts     BoardTellLineSchema: the pin's act-line's `tell` member, closed: { v: 1, key, act: 'tell', task, session, keys }, keys at most TELL_KEYS_MAX.
                                       It stands beside BoardActLineSchema, which goes on leaving `tell` and `shown` out. B2's BoardWaitingSchema (rows with `shown`
                                       and `retold`) and BoardVerdictSchema (a `tell`'s `applied` with `told: 'now'` and `keys`, and its three refusals) are read as built
                                       WaitingRead = { ok: true; waiting: BoardWaiting } | { ok: false; why: BoardUnreadable; detail: string }
    src/shared/task-board/lines.ts     tellLine(key, task, session, keys): BoardTellLine, beside B2's doneLine, declineLine, commentLine and seenLine
                                       readTellLine(text): BoardTellLine | null, readLine's rule (the text is the compact serialization of its own parse,
                                       its strings well formed) for a `tell` line; readLine itself is unchanged and goes on refusing a `tell` and a `shown`
                                       TELL_KEYS_MAX = 1_000, the door's keys a line; B2's BOARD_ACT_MAX = 50 is its lines a call
    src/services/task-board/service.ts TaskBoardService gains
                                       waiting(): Promise<WaitingRead>             // sminos task waiting --json; B2's P9, a run of its own; exits read as §8's reads
                                       tell(lines: readonly string[]): Promise<BoardActResult>   // one call of the door: at most BOARD_ACT_MAX lines, each a tell line's own text
                                       setVersion(): Promise<number | null>        // the probe, below
                                       and board() answers `wakesMaws` (B2's optional field) from the waker's `running()`
    test/support/fake-sminos-board.mjs as built it replays a staged `tell-*` step as any door step and reads no `world`; M4 adds only a manifest beside it,
                                       whose version a knob sets, for the probe

As every call of B2's service, these never reject: a rejected input, a passed deadline and a call after `stop()` answer `failed` (`{ ok: false }` for a read).

**Every line is `lineText`'s output.** The waker builds a line with `tellLine` and sends the text `lineText` gives for it, never text of its own making: `readLine` refuses any escape `JSON.stringify` would not write, and `tell` holds each line it is handed to `readTellLine`, as `act` holds a window's lines to `readLine` for the four a window may send. `act` goes on refusing a `tell` and a `shown` from a window (B2's P10), and nothing of this child sends a `shown`.

**`tell` sends the text it is given, and only resends it.** One call hands the door its lines' text, joined by line breaks. Where the door does not answer, or answers `busy` or `failed`, the call sends the same bytes again, twice more, `WAKE.doorAgainMs` apart, and returns what it last heard, a verdict a line matched by key, or `failed`. It mints nothing and rebuilds nothing: a line's identity, its key and its bytes, is the waker's, kept in the `telling` from the moment the line is prepared until a verdict is heard for it, across this call's resends and across the waker's own later sendings of the same text. So a sending the door applied and whose answer was lost is answered, whenever it is next sent, with the first verdict. More than `BOARD_ACT_MAX` lines, a line that is not a `tell` line and a line of more than `TELL_KEYS_MAX` keys are `refused`, and nothing is run.

**The probe is of the installed command, never of the board.** The plugin ships the published set beside its command (`types/tasks/MANIFEST.json`, two directories up from the launcher's real path, where `bin/sminos` itself finds the scripts). `setVersion()` reads that manifest's `version` for the command the locator found, running nothing and opening nothing under the sminos home; null where it is not there or does not parse. The waker runs only when it is 5 or more. So whether a card may offer the box is known before any task exists: a first Done on a board whose `waiting` is empty is drawn and sent with the box as every later one is. Reading the rows for a field would have said "unknown" on an empty board, and a dry call of the door is not dry: the door keeps a verdict for every key, an unknown task's too.

    src/services/task-board/waker.ts
      export const WAKE = { horizonMs: 3 * 24 * 3_600_000, recheckMs: 600_000, tellAgainMs: [2_000, 5_000, 15_000], doorAgainMs: 2_000, setVersion: 5 } as const
      export const BOARD_WAKE_DEFAULT_ON = false               // true from M5, once its live steps pass (Q18)
      export function wakeOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean>
        // env.MAWS_TASK_BOARD_WAKE '1' or '0' decides; else the login shell's, when it is '1' or '0'; else the constant
      export interface BoardWakerDeps {
        board: Pick<TaskBoardService, 'waiting' | 'tell' | 'setVersion'>;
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
      export function startBoardWaker(deps: BoardWakerDeps): { running(): boolean; quiesce(): void; stop(): void; idle(): Promise<void> /* the tests' wait */ }

`running()` is true once the waker has started and the probe answered `WAKE.setVersion` or more; false before, after `quiesce()`, and under an older sminos. The probe is asked at the waker's start and again whenever a command could not be started (the locator's own proof is made again then: a plugin update moves the command).

    src/services/spine-root.ts          SpineRoot gains `releasing?(): void`: calls each part that registered for it, each in a `try` of its own, a throw logged; the waker registers `quiesce`
    src/mawsd/spine-seam.ts             `release`: `current.root.releasing?.()` right after `set('releasing')`, before the first `settle`; and on the load that must yield, before that path's `settle` (HR4)
    src/mawsd/spine-hosts.ts            `want(reason: 'sheet' | 'board')` (HR2)

Started in `startSpine` after the session service and the teller, wherever `SpineRoot.taskBoard` is (B2 makes it wherever the spine runs), only when the board is on, `wakeOn` answered true, and the attention list and the index are available; given the root's `Work`. `sessions.acquire` is `SessionService.acquire`, as it stands; `byEngineId` is `index.sessions.getByEngineId`; `transcriptOf` is what the teller's wiring passes; `host.want` is the same `hosts.want` the teller is handed; `onWelcome` is the link's streaming. The retries' ladder is the teller's `START_RETRIES_MS`, imported. A log line names a session by its app id and outcomes by their keys, and never a title or a note.

### §21 · Withdrawn

Nothing is built for a started session's transcript. What it receives is the board's notice from sminos, a peer's arrival, which the transcript draws as it draws that notice in any running session. The number is kept so that §22 keeps its own.

### §22 · What B3 asks, and what was answered

**Of the sheet's holder**, answered 2026-11-29; each answer binds.

| | where | what | the holder's answer |
|---|---|---|---|
| HR1 | `src/endpoint/by-effect.ts`; `test/endpoint/by-effect.test.ts` | five `NO_RULE` rows for the `taskBoard` commands | yes, and B3 makes the edit: in a block of its own under the holder's comment, not beside the sheet's rows (C6.1 rewrote those lines); in the test, a list of its own beside the sheet's |
| HR2 | `src/mawsd/spine-hosts.ts` (the adapter's `want`, bounded by `WANT_WAIT_MS`, 60 s) | `want`'s reason takes `'board'` | yes, after C5 lands: M4's pull request widens `want(reason: 'sheet')` to `'sheet' \| 'board'` and hands the same host to the waker in `startSpine`. **M4 lands after C5** |
| HR3 | `src/engine-host/normalizer.ts`, `fs/backfill.ts` | a branch each for a new carried arrival class | withdrawn by this document: MAWS writes no message, so there is none to carry |
| HR4 | `src/mawsd/spine-seam.ts`, `release` and the load that must yield | a notice to the root when a release begins, before the seam waits for the root's work: as it stands the seam settles first and stops the parts after, so a part's `stop()` comes too late to keep it from starting more | yes, as a line in M4's pull request after C5 lands, not in C5's tree. One optional method on the root, `SpineRoot.releasing?()`, fanned out to the parts that register one; called once, synchronously, right after `set('releasing')` and before the first `settle`, and on the load that finds it must yield, before `if (yieldTo) await settle(root, null)`. It can neither hold nor fail the release: synchronous, each part's call in its own `try`, a throw logged and passed over, nothing returned that the seam reads. It is one-way: a release once begun never returns to `loaded`, and a test holds that, so a later change that lets a release be abandoned fails it. `root.busy()` and `settled()` keep their meaning. The sheet's teller does not take the hook; only B3's waker registers |

Two checks the holder asked of the waker, and what it does:

- **MAWS ran the session last, by the transcript.** Taken: the start holds the waker to the teller's own test beside the reader's `runner`, before `want` and again after it, since the two can disagree for a session MAWS launched once and a terminal resumed since.
- **An older engine host.** The teller launches nothing on a host that does not list its capability. The waker has none to read: it asks the host for a resume and nothing else. It launches on an older host as on a new one.

B3 depends on these as they stand and edits none: `SessionService.acquire` and its `requireEmptyMessage`; `AcquireOutcome`, `PENDING_MESSAGE_REFUSAL`; `readRecordedRoute`; `lastEntrypoint` and `START_RETRIES_MS` (C5's); `OWN_ENTRYPOINT`; `index.sessions.getByEngineId`, `get`, `summaryOf` and `onChange`; `isAddress`, `bareOf` and `machineOf`. The waker uses nothing of the engine host's commands, its queue or its operation ledger.

**Of B2.** B3 asked seven things (RB1 to RB7); B2 built all seven, landed on master at `a1fbca71d`. B3 uses these names:

| | what B3 uses | where B2 has it |
|---|---|---|
| RB1 | `wakesMaws`, optional, on `BoardRead`'s success member; the page's host reads `wakesMawsSessions` from the last read | B2's §7, §12 |
| RB2 | `BoardWaitingSchema` | B2's §7 |
| RB3 | `boardStamp(home)`, in `src/services/task-board/stamp.ts` | B2's §8 |
| RB4 | `boardOn(env, login)` and `TASK_BOARD_DEFAULT_ON`, in `src/services/task-board/on.ts` | B2's §8, §11 |
| RB5 | `boardCounts(tasks) → { open, blocking }` and `TASK_MARK` (`□`), in `src/shared/task-board/counts.ts` | B2's §7 |
| RB6 | `TaskBoard`'s `chosen` prop, its `onChoose(task \| null)`, and the optional `hrefOf(task)`; it measures its own box | B2's §13 |
| RB7 | the stand-in's `task waiting --json`, and its replay of the pin's door steps | B2's §14 |

What else of B2 as built this document is held to is under "Facts of the code". The set B2 pinned is version 5, so M4 moves no pin and adds no field to B2's schemas.

**Beside B3, not before it**: Fleet View (doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, not approved for building). If it is approved, the task's mark on a session's Overview card moves to the thread's row there. B3 builds the mark on the Overview card as the owner ruled it (R18), and waits on nothing of Fleet View.

**Of the composite's writer**: the door's `tell` and the owed rows of `waiting --json`. Built: the set's version 5 (doperpowers #675 and #676, sminos 1.69.0).

## The acceptance, by clause

The composite's acceptance for this child (its B3 section, and A10), cut into the clauses a milestone can prove. "The stand-in" is B2's `sminos`; "live" is M5's real sessions and real `sminos` on the Mac runner.

| clause | what it says | proven in |
|---|---|---|
| C.a | the board as a native place in the app; its board lists what the store holds, the same tasks `sminos task list` lists | M1 (the snapshot over the wire is the command's), M2 (the row, the page, the rows in the command's order), M5 (beside the command's own output) |
| C.b | and acts through the door | M1 (a window's line reaches the command as the bytes it wrote; a `shown` from a window is refused), M2 (a card's Done hands the door one line), M5 |
| C.c | a MAWS-run session that runs receives the notice by sminos's delivery, as it receives any peer's frame; MAWS adds nothing to that path. A10: a task assigned by a MAWS-run session, completed in the app while that session runs, reaches it as the notice | M4 (no start and no `tell` for a running target, and none for an outcome a notice was sent for), M5 (a Done while its asker runs: the notice in the session's transcript, a turn started, the task closed, and nothing started or written by MAWS) |
| C.d | for one whose process is gone, whether or not sminos holds a thread record for it, MAWS finds the outcomes that wait and asked for a wake (`sminos task waiting --json`, whatever their task's state or age) and brings the session up. A10: completed with a wake while its process is gone, a closed task among them | M4 (the two predicates' rows, a target with and without a thread, a closed task's outcome; a launch spent by the key; over the real seam, a launch), M5 (a background start, seen) |
| C.e | for those alone (R5) | M4 (an outcome with `wake: false` starts nothing and is told nothing, alone and beside an owed one of another session), M5 (a Done with the box cleared) |
| C.f | the session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown | M4 (the waker marks nothing; an outcome the launch showed before the `tell` is still told), M5 (the start line in the context of the prompt the notice opened; `show --json` names the session) |
| C.g | and where it does not, by MAWS's own steer of the same words, after which MAWS marks them through the door (`shown`, a task and its session a line). As the composite's writer ruled it (2026-11-29; the last section, entry 3): MAWS steers nothing and sends no `shown`; the door's `tell` has sminos send the notice | M4 (one `tell` line a task with its owed keys, after `ready` or for a target found running; no message, no `shown`), M5 (the `tasks` notice addressed to the started session in the project's log, and no message of MAWS's; a launch with no hook) |
| C.h | so each is acted on once | M4 (a retold key is owed nothing, in the same load and after a restart; one start for several keys; no key launches twice in a load, a session's exit included; an unknown result resent as the same bytes marks once), M5 (one new process and one notice in the minutes after) |
| C.i | how a blocking task marks its session in the app is settled with the owner on drawn frames before it is built | done ("The look"); built in M3 (N4 to N11); the built pictures to the owner at M5 |
| C.j | (A10, whole) on one Mac with the released plugins, each line seen | M5 |

## Plan of Work

Five milestones in two landings (Q21). M1 is the wire and the watch; B2's first landing, which it waited on, is on master. M2 and M3 both wait on M1 and not on each other; M3's "Open" needs M2's opener, so M2 goes first. M4 waits on M1 and lands after the question sheet's C5 (Q19). M5 is the live gate.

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
- Each of the five commands is refused to a caller of the endpoint, and `gradeOf` gives the floors of §16. The refusal a remote caller meets is `not-offered`, since the holder's offer table offers none of the five; the `NO_RULE` rows (HR1) stand behind it for when B4 offers them.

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

**At its end.** With the wake switch on, an act that asked for a wake and found a MAWS-run session with no process starts that session in the background and has the door tell it: sminos sends the board's ordinary notice to the session, which opens its turn. A session that is already running and is still owed a telling is told with no launch. MAWS writes no message into any session. An act that did not ask, an act a notice was sent for, an act the door already retold, an act older than three days, a session MAWS cannot resume and one a terminal ran last start nothing; no outcome brings a session up twice in one load. A card for a gone MAWS-run asker offers the wake's box, in the app and on the local page, from the first read of an empty board on. With the switch off, which is the default until M5, or under a sminos that does not know `tell`, none of this exists.

**Starts after** the question sheet's C5 is on master (the holder's answers to HR2 and HR4: the teller's `lastEntrypoint`, `OWN_ENTRYPOINT`, `START_RETRIES_MS`, the adapter's `want`, and the seam this milestone adds one call to). The sminos release it needs is out (1.69.0, the set's version 5).

**Review.** Its task reviews run at the high rung, as the branch's does. The document's own review ended with the round that gave this milestone its present form.

**Touches.** `src/shared/task-board/model.ts`, `lines.ts` and their tests; `src/services/task-board/service.ts` (`waiting`, `tell`, `setVersion`; `board()` fills `wakesMaws`), `waker.ts` (new) and its tests; `test/support/fake-sminos-board.mjs`; `src/services/spine-root.ts` (the waker; `releasing`); `src/mawsd/spine-hosts.ts` (HR2: the reason's type) and `src/mawsd/spine-seam.ts` (HR4: two calls, and nothing else of either file); the seam's own suite and a process-level suite in `src/mawsd/process-spine.test.ts`'s way; `docs/tech-debt-tracker.md`.

**Interfaces.** Exposes §20. Consumes §17's watch, B2's service and stand-in, and the session service, the index, the teller's exports and the hosts as they stand.

**Decisions.** Q14 to Q20, Q22, Q23, and "When MAWS starts a session" whole: the two predicates, what is kept, the order of a start and of a telling, the two tables and "Release" are the contract, and a case the tables do not name is reported before it is built. The door's lines and verdicts are the pin's, never written from sminos's code: the model is held to every `tell-*` fixture's `stdin` and `stdout`. The executor reads `owed.ts` first and keeps the waker's pass, its re-derivations and its stop checks in that file's shape, so one reader can hold both. Limits logged in `docs/tech-debt-tracker.md`, one row each: a release or a death between the launch and `tell` leaves a session up and untold until MAWS's services next load (Q16); an outcome can bring a session up once in each load within its three days; the waker runs only while the spine is loaded (Q18); the local page offers the box for a session this MAWS cannot resume; a session in no project is started and told by no notice; an `applied` tell whose sending ended `none` is not asked again; a sminos older than the set's version 4, resolving a first sending at the very moment a `tell` reopens it, can overwrite the reopened one; a build that does not know a board item reads it as "Question waiting".

**Does not touch.** The door's decision of what to send, and to whom. Any message into any session: no `session.send`, no steer, no claimed op. `shown`. The transcript. The six directories. The seam and the adapter beyond HR2's type and HR4's two calls. Every schema under `src/shared/ipc/`. `BOARD_WAKE_DEFAULT_ON`, which stays false.

**Proves.** In `waker.test.ts`, on a fake session service and the tests' clock, with two doors: B2's stand-in through the real service, for every case a step of the pin describes (the stand-in replays staged steps in order and reads no `world`, so a case is a sequence of the pin's steps over a store seeded from the first one's `before`); and a scripted fake of the `board` dependency for what no step describes (a lost answer, the limits, many tasks). Then with the real seam.

- **Owed** (the first predicate), row by row: a row with `wake: true`, runner `maws`, `send: null` and `retold: null`, and one with `send.state` `none`, are owed, for a target with a thread and one with none, with a project and with none, for an open task (a comment) and a closed one (a done, a decline). Not owed: `wake: false`; `send.state` `sent` or `due`; a `retold` time, whatever its `send` became; a runner `terminal`; an `at` older than `horizonMs`.
- C.d, **a launch** (the second predicate): an owed row whose target is `gone` starts its session. A session the index does not hold, an archived one, one MAWS never launched, one with no transcript and one whose transcript a terminal wrote last start nothing, reach no host (`want` is not called) and join `preflight`; a record whose holder is not `none` starts nothing.
- C.e: a row with `wake: false` starts nothing and is told nothing; with an owed row of another session beside it, only that other session is started.
- C.c: for a running target whose rows are not owed (a notice was sent for each), nothing is launched and the door is handed no `tell`.
- **A running target is told with no launch** (the first predicate without the second), each ending in a `tell` and in no `acquire`: an owed row whose target a pass finds `running` (the person opened the session; an act that landed between a start's read and its launch); a new waker over the same store with the session still up (a reload after a launch nobody told); a telling whose ladder ran out on `not-running`, at the next recheck.
- C.g, the telling: after `ready`, the stand-in is handed lines that are one `tell` a task of K, each naming the target's session and that task's owed keys and no other key, a non-wake row's and a sent row's among those left out; each line parses as the pin's `tell` line, is `lineText`'s output, and differs from `tell-sends-now`'s only in its key, task, session and keys. The fake session service saw no send, no steer and no operation, and the stand-in no `shown`.
- **Shown before the tell** (C.f; the set's version 5): the fake's launch marks the session's waiting outcomes shown, as the hook does. The waker still sends the keys it took before the launch; the stand-in, replaying the pin's `tell-after-shown`, reopens them; the store reads them shown and retold. The waker made no `waiting` read between `ready` and that `tell`.
- **Shown, still owed, and told by the next load**: a start is `ready`, the fake's launch marks the outcome shown, and the waker is stopped before any `tell`. A new waker over the same store reads `waiting`, which lists that outcome with its `shown` set (the pin's `waiting-owed-after-shown`), judges it owed by the first predicate as it stands, finds its target `running`, and sends one `tell` for it with no `acquire`; the store then reads it retold. With the target `gone` at that read instead, it authorizes that load's one launch.
- **Any `ready` is told**: the acquisition answering `launched: true`, `launched: true, joined: true` and `launched: false` each ends in the same telling.
- C.h: after an applied `tell` the rows carry `retold` and another pass asks and starts nothing, in the same waker and in a new one over the same store; two owed keys of one task make one line with both, two tasks two lines in one call, and one start; an owed row that appears for a session mid-start is not a second `acquire`.
- **A launch is spent by the key** (row 7). M4's hardest case, played whole: a start is `ready`; every `tell` is refused `not-addressable` through the last of `tellAgainMs` and the waker gives up; the index then announces that session's row from holder `self` to `none`, by its real notification; the target reads `gone` with its row still owed. No pass acquires that session again in this load, at the notification, at a stamp, at a recheck or at a welcome; a new waker over the same store acquires it once. The same for a session that exits untold after `not-running`.
- **`preflight` and `launched` are apart**: a session refused before any launch (archived) is started once its index row changes (unarchived); that same change gives no key in `launched` its launch back.
- **`not-running`** (the pin's `tell-not-running`, then `tell-new-key-after-not-running`): refused, then applied: a new line under a new key after `tellAgainMs[0]`, never the refused key again, the outcome retold once. Refused through the last of `tellAgainMs`: asked again at each recheck while the target reads `running`, with no `acquire`.
- **`not-addressable`** (the pin's `tell-not-addressable`): asked again on the same ladder under new keys, and applied at the next staged step (`tell-sends-now`), the session having joined a project. Refused through the last: given up, one log line, nothing asked at a recheck.
- **`not-target`** (the pin's `tell-not-the-target`): nothing more is sent for that line, and the next pass judges the new target by the predicates. **`applied` with no key** (the pin's `tell-again`, `tell-passes-over-no-wake`): the line is done. **A sending that ended `none`** after an applied `tell` (a staged step whose `after` holds the reopened sending resolved to `none`: the pin's `tell-after-none`'s `before`): the row reads retold, and no pass asks or starts for it.
- **An unknown result is the same bytes** (§20): the stand-in applies a call and its answer is dropped: `tell`'s second sending is byte for byte the first and the door answers the first verdict. All three of a call's sendings unanswered: at the next of `tellAgainMs` the waker hands `tell` the very same text, not a rebuilt line, and when the stand-in answers, each line has its first verdict and each outcome one `retold`. A line with a kept refusal in the same call is rebuilt under a new key while its unanswered neighbours are not.
- **The door's limits**: fifty-one tasks of one session owed at one start make one `acquire` and two calls, of fifty lines and of one, each line under its own key; with the first call unanswered and the second applied, the first is resent as its own fifty lines, the same bytes. A task with 1,001 owed keys makes two lines, of 1,000 and of 1. `tell` refuses fifty-one lines, a line of 1,001 keys, a line that is not `lineText`'s output and a line that is no `tell`, and runs nothing.
- **The probe** (§20): with the manifest beside the command reading 5, on a board whose `waiting` is empty and has always been, `running()` is true, `taskBoard.state.wakesMaws` is true, a read carries `wakesMaws: true`, and B2's card for a gone MAWS-run asker draws the box on that board's first task, a Done carrying `wake: true`. Reading 4, absent, or not parsing: `running()` false, no box, nothing started, with owed rows on the board. The probe runs no command and opens nothing under the sminos home.
- **After `want`** (step c): while `want` is held, the fake gives the session a terminal's write and exit (its transcript's last writer is no longer MAWS's, its holder `none` again): `want` resolves and `acquire` is not called. The same with the record archived, with its engine session id changed, and with the row retold meanwhile.
- **Quieting and recovery** (Q22): three failed acquisitions for a session's key arm no fourth retry; with the index unchanged, a second act on another task of that session is started at once; with nothing new, the recheck starts the first again after `recheckMs` once the fake's failure is lifted, and a welcome of the host does so without waiting for it; a failure that outlives the horizon is never started.
- Each row of the acquisition's table, with the session service's real shapes: a retained message (refused, the message still retained, the session in `waiting` until its own change or the recheck); `needs_trust`, `missing_directory`, `archived`, `invalid` and `held` (`preflight`, logged); `failed` and `relay_unreachable` then recovery through the ladder; `want` rejecting.
- **Release, through the seam** (Q23; HR4), in the seam's own suite over a real root with the waker's dependencies held by the test: a release begun while the start awaits `want`: `releasing` is called before the seam's first `settle`, the pass ends without `want` resolving, `acquire` is never called, the settle does not wait for it, and a timer that would have fired does not. A release begun while `acquire` is unanswered: the settle waits; the acquisition answered `ready`, one call of `tell` is sent and its answer waited for, then the root is idle; a `not-running` then arms nothing. The same two on the load that must yield. **The deadline as an interrupted delivery**: with `acquire` held past the stop's budget, the seam exits with the work in flight and nothing stopped under it; a new root over the same store, the fake's session now `running` and its row owed, tells it with no `acquire`. **One-way**: after `releasing`, no path of the seam returns the spine to `loaded`; the test fails if a release can be abandoned. A part's `releasing` that throws is logged and the release goes on. No trigger arriving after `releasing` begins a pass.
- The switch: off, `startBoardWaker` is not called, `taskBoard.state.wakesMaws` is false and a read carries no `wakesMaws`.
- No call of the service the waker makes rejects: an input that rejects, a deadline and a call after `stop()` are `failed` and are read as an unknown result. No log line holds a title, a note or an alias.
- Over the real seam, a real daemon over the built bundles and a scratch profile whose index holds a session MAWS launched and wrote last, with no process: an owed outcome staged in the stand-in's store wakes a parked host through `want`, starts that session, and the stand-in is handed one `tell` for it; the session's journal holds no message MAWS wrote. The same with `wake: false`, with the switch off, and for a session whose transcript a terminal wrote last, starts nothing and leaves the host parked.

**Gate.** Class 1a; `e2e:supervisor-daemon` and `e2e:lane-a`, green.

### M5 — Live on the Mac runner; the built look; the starts turned on

**At its end.** The composite's A10 is seen with real MAWS-run sessions, a real model and the released plugins on the project's Mac runner. `BOARD_WAKE_DEFAULT_ON` is true, set after the live steps passed. Pictures of the built app are with the composite's writer. What was accepted as a limit is in the tracker.

**Touches.** `e2e/board-live.rig.ts` and its config `e2e/board-live.config.ts` (new; the config is its whole selection, so no gate runs it), built on the live supports C3's driver uses; `src/services/task-board/waker.ts` (the constant, and its test); `docs/tech-debt-tracker.md`; this document's Progress and Outcomes.

**Decisions.**

- **The run has an engine configuration of its own, with the plugins installed in it.** A session MAWS launches or resumes loads the plugins its configuration home has installed, never a `--plugin-dir` of the rig's (B1's M2 found the same of a terminal's background wake; B2's M5 repeats it). So the rig makes a scratch home whose engine configuration holds the sminos plugin and the `task` plugin, installed at user scope from the doperpowers checkout's own marketplace and enabled, at the sminos release that carries the set's version 5, or later on `main`. The app, its `mawsd`, the profile, the sminos home and the project are scratch, and the daemon is a private one: never the runner's own daemon, home or configuration. The model's credentials are the runner's, as the sheet's live runs had them; none is named in the repository.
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

**The waker's line**, as M4 hands it to the door, and what the started session then receives from sminos (the line is the pin's `tell-sends-now`'s, but for its key, task, session and keys):

    {"v":1,"key":"<uuid>","act":"tell","task":"t7","session":"<the target's session>","keys":["t7.3"]}
    [tasks v1] The human marked t7 done, a task you assigned. Read it: sminos task show t7

**M5.** On the Mac runner, with the tree built from the landing's head. The rig drives the app with Playwright's Electron and leaves one picture or text file and one line of evidence a step in a new directory outside the checkout. The app is launched over the scratch M5's Decisions describe, with `MAWS_TASK_BOARD=1` and `MAWS_TASK_BOARD_WAKE=1`. `S1` and `S2` are sessions the rig starts in the app, in the scratch project, so MAWS runs them. Each step asserts what the store, the transcript and the app show.

0. **The setup, checked before anything is read off it.** The scratch configuration lists the sminos and `task` plugins as installed at user scope and enabled. `S1`, started in the app, shows sminos's start guide in its start context, and `sminos` run from its shell is the installed plugin's.
1. `S1` is asked to run, in one Bash call, `task assign-human --class blocking --title "Log in to the console" …` with a body that says when it is done, `task assign-human --class needed --title "Rotate the key"` and `task assign-human --class blocking --title "Confirm the billing address"`. Each prints an id (`t1`, `t2`, `t3`). From a terminal that is no session, `sminos task list` prints the three, `t1` first, and `sminos task list --json` gives each a target whose `runner` is `maws` and whose `state` is `running` (C.j). Whether the machine raised a notification for `t1` and `t3` is written down as seen (the last section, entry 8).
2. The sidebar's Tasks row reads `□2`. It opens the page, which lists the three tasks under their headings with what `sminos task list` prints for each (C.a). `S1`'s tree row and tab carry `□`, pulsing while its turn runs and at rest after; `S1` is in Needs you; its Overview card reads "Task for you" with `t1`'s line, and Open shows the board at `t1`; ⇧⌘J from another session shows the board at `t1` and opens no tab (C.i). Pictures.
3. **A task completed while its asker runs** (A10's first half; C.b, C.c). `S1`'s process alive and its turn ended: Done on `t3`'s card with a note. The door applied it and the verdict's `told` is `now`; `sminos task list --closed` holds `t3`, done, and the Tasks row reads `□1`. `S1`'s transcript gains the notice `[tasks v1] The human marked t3 done, a task you assigned. Read it: sminos task show t3` as a peer's arrival and a turn starts; `sminos task show t3 --json` shows the outcome's `send` as `sent`, how `notice`. Between the press and that turn's end MAWS wrote no message into the session, the door was handed no `tell`, and no process was started.
4. `S1`'s process is ended from the app. The rig waits until `sminos task list --json` gives `t1`'s target the `state` `gone`, its `runner` still `maws`. `t1`'s card reads B2's sentence for a MAWS-run asker that is not running, with the box ticked; `t2`'s, with the box clear (N12). `S1`'s mark and its Needs you row still stand (N7). For three minutes nothing starts `S1`: `t3`'s outcome waits and asked for a wake (a blocking task's default), and a notice was sent for it, so it is owed nothing (Q14). Pictures.
5. **What waits, waits** (C.e). Done on `t2`, the box untouched: the line carries `wake: false`, the verdict `next-start`. For sixty seconds no process holds `S1`'s session and `sminos task waiting` still lists `t2.1`.
6. **A start** (A10's second half; C.d, C.f, C.g, C.h). **The rig takes a cursor in the project's log** first, by B2's method: the `tasks` notices `sminos chat --since <a time just before the press> --json` holds. Done on `t1` with the note "logged in with account B", the box untouched: the line carries `wake: true`, the verdict's `told` is `maws`. Then the setup's check on the started process (M5's Decisions), and only if it holds: a process holds `S1`'s session, started in the background, the window not brought forward; past the cursor the project's log holds exactly one new `tasks` notice, `[tasks v1] The human marked t1 done, a task you assigned. Read it: sminos task show t1`, addressed to `S1`'s session, and the note's text is nowhere in the log; that notice is the first thing in the started session's new turn, as a peer's arrival, with the start line (naming `t3`'s, `t2`'s and `t1`'s acts) in the same prompt's context, neither with a title or the note: the launch's hook showed `t1`'s outcome before the waker's `tell`, and the notice was sent all the same; **MAWS sent no message of its own**: the session's journal holds no prompt MAWS wrote in that turn. `sminos task show t1 --json` shows the outcome with `retold` a time, its `send` as `sent`, how `notice`, and `shown` naming `S1`'s session; `t2`'s and `t3`'s outcomes are shown by the same start; `sminos task waiting` lists none of the three. `t1` was closed by the Done: a closed task's outcome started the session. In the three minutes after, no second process, no second notice and no second `tell`. `S1`'s mark is gone. Picture of the transcript.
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
3. **B3's Acceptance, "The session is told at its start: by the start line where sminos's start hook runs in MAWS's launch, which marks them shown; and where it does not, by MAWS's own steer of the same words, after which MAWS marks them through the door (`shown`, a task and its session a line), so each is acted on once".** Ruled by the composite's writer (2026-11-29): MAWS writes nothing into the session. Two things made the sentence wrong as it stood: a start line alone starts no turn in a session MAWS runs (a start hook's context rides the next prompt), and a steer of MAWS's own is a second deliverer of the notice. Proposed: "MAWS brings the session up and asks the door to tell it (`tell`, a task and its session a line, with the outcomes that authorized the start): the door reopens their sending, marks them retold, and sminos delivers the board's ordinary notice, which opens the session's turn. Where sminos's start hook runs in MAWS's launch the start line is in that prompt's context and marks the outcomes shown; where it does not, they stay unshown and are named at a later start. A retold outcome is never started for again, so each is acted on once." D5's paragraph "A session MAWS runs" reads so at the parent pin; B3's Acceptance sentence and A10's "told at its start, once" are still to change, and D4 gains the act, which is the writer's.
4. **B3's Acceptance, "the outcomes that wait and asked for a wake".** As written it also names an outcome the session was sent a notice for while it ran: it waits until a start line names it, and its `wake` is true. MAWS would start every such session when its process next goes, to say what it has read (Q14). Proposed: "the outcomes that wait, asked for a wake, for which the door sent nothing (`send` null, or `none`) and which it has not retold, less than three days old; and it has the door tell a session that is already running and is owed such an outcome, without starting anything". The three days are D7's, applied to MAWS's start; without them the first load after B3 lands starts a session for every old such outcome.
5. **D5's table, "MAWS-run, its process gone … MAWS brings the session up when the act asked for a wake (B3)".** Three limits the sentence does not carry (Q14, Q18). Proposed to add: "while MAWS's services are loaded on the machine, an act made while they are not being acted on when they next load; only for a session MAWS's own index holds and can resume (not archived, not deleted, launched by it), and that MAWS ran last, by its transcript; and only while MAWS's wake switch is on and the machine's sminos knows `tell`."
6. **Terms, "MAWS-run session … Lane is the test".** Lane says whose the session is, not that this MAWS can start it. The card cannot know the difference on the local page, where the box is offered for any gone MAWS-run asker once the waker is on. And the reader's `runner` is the controller's lane as sminos recorded it, which can still read `maws` for a session a terminal resumed since; MAWS holds the start to its own test of who wrote the transcript last, as the sheet's teller does. Proposed to add: "That MAWS can start one, and that MAWS ran it last, are MAWS's own records' to say (B3)."
7. Withdrawn: the composite carries the app's look at the parent pin (D8, R18).
8. **D8, "A notice to the human: a new blocking task raises a notification on the machine … (`$.ui.notify` from the asker's session, when its mod sees its own new blocking task)".** MAWS announces no task itself, so that a task is not announced twice (Q10). Whether the mod's notification is raised for a session MAWS runs rests on the mod being loaded in MAWS's launch, which nothing here shows; M5's step 1 will see it. If it is not raised there, a new blocking task of a MAWS-run session is announced nowhere, and the sentence needs "in a session MAWS runs, by MAWS's own notifier", which B3 would then build.
9. **X2, `shown` and `tell`.** B2 proposes "A surface that draws the board for a human sends no `shown`; it is a deliverer's." With the ruling, MAWS sends no `shown` at all: the deliverer the composite named for it (D4: "MAWS, where its launch does not run sminos's start hook") no longer exists, and the act has no sender but a future one. To add for `tell`: "sent by MAWS's waker alone, one line a task, after the session it started is ready; a surface that draws the board sends none."
10. **Cross-Child Contracts.** B2 proposes X8 for the board's components. To add to it: "B3 adds to the service the reader `waiting` and the deliverer's `tell`, and over it the wire `taskBoard.*` (state, board, closed, task, act; the event `changed`), which B4 gives remote rules." And to X1: B3's M4 is the first consumer of the door's `tell` and of `waiting --json`'s owed rows, from the pin B2 holds at version 5.
11. **D4 and X2, the `tell` act** (the set's versions 4 and 5). D5 and X1 carry it at the parent pin; D4's list of acts is the writer's. What B3 rests on, for that text to keep: `tell` reopens an outcome whose `wake` is true and whose `send` is null or `none`, whether or not it was shown, and does not test `retold` (it is MAWS's waker that names no retold key); `waiting --json` lists a shown outcome while its `wake` is true, its `retold` null and its `send` null or `none`; a `sent` or `due` sending is never reopened; `retold` stays whatever the sending became, and is on every reader's outcome and every `waiting` row; the three refusals change nothing and are kept by key, a new key asking again; a call holds at most 50 lines and a line 1,000 keys; the plugin ships the set's manifest beside the command, which is how MAWS learns that the installed sminos knows `tell`. **For D9's list**, three limits: "An outcome a `tell` was applied for and whose sending then wrote nothing (the session stopped before it, or the append failed) stays retold and is not asked for again; its start line names it." "An outcome brings a session MAWS runs up at most once in each load of MAWS's services, within its three days." "An older sminos on the same machine, resolving a first sending at the very moment a `tell` reopens it, can overwrite the reopened one (the set's README, 'A sending's identity')."
12. **A10, "MAWS brings the session up and it is told at its start, once", against a session with no sminos in its launch and a session in no project.** Neither is told by the wake's notice. The first is started and retold where sminos can address it, and named at a later start where the hook runs (D9). The second is started, refused `not-addressable` along the waker's ladder, and given up quietly. Proposed for D9: "A session MAWS runs is told of a wake by the board's notice alone: one in no project is started and reads of the act in its start line, and one whose launch runs no sminos hook reads of it at a later start."
