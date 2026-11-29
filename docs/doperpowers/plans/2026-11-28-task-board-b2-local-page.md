# Task Board, B2 — the board on the local page: execution (2026-11-28)

> **Composite:** `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child **B2** (The board on the local page). **Parent pin:** doperpowers `52f0e6ac2` (the composite with B1 closed, R17 ruled and the published set at version 2). The child's section in the composite ("### B2: …") is its spec. D4, D8 and D9 are its design, D4's one door and D5's content rule binding; X4 is the contract it writes, X1 to X3 the ones it consumes. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design. **Ticket:** none on MAWS's board yet; one is registered before the first landing, since the hand-over line names it.
>
> **Written against:** MAWS master `d99055aae`, where the sheet's local page (the question sheet's C4) is landed whole (#886, #894) on C3's first landing (#879), and whose facts below were read. doperpowers `main` at `4f0815775` (sminos 1.66.2): the composite; B1's execution document `docs/doperpowers/plans/2026-11-27-task-board-b1.md`, §1 to §3; the Task Board's published set as merged at `eacd61e2f9b433b0514a9d9921fe2ba0e626444c` (pull request #668; sminos 1.66.1; set version 2; digest `ff5b8778ac992841ad77f318c96956a8fdcf48e2b1094a229bb75e54f6b8b536`).
>
> **Read before M1:** in doperpowers, the composite's Terms, D4, D5 (its table "When a notice is sent" and the paragraph on what a card shows of the target), D8, D9 and X1 to X4; B1's document, §1 to §3; the set's `README.md`. Here, the sheet page's execution document `docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md` (its Constraints, T1 to T29 and §J to §Q: B2's routes are served by that page server and stand behind its checks), and C3's `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md` (S2 and §E: how MAWS finds and runs `sminos`; §G: what makes a component portable).

After this child, a terminal user completes a task for the human in a browser. The terminal's line above the prompt reads `2 tasks for the human (1 blocking) · http://sheet.localhost:47590/tasks`. That link, in a browser paired as the sheet's page is, shows the machine's board: every open task of every session, the blocking ones first, each with who asked and whether that session is running, stopped or ended. A task reads like a ticket: its body as Markdown, its comments. The human comments, declines with a reason, or marks it done with a note, and chooses whether a stopped asker is woken. The board follows the store as agents assign and revise, and follows the askers as their sessions stop, with no reload. What the human did reaches the asker exactly as `sminos task done` would have sent it, because the page does nothing but hand the same line to the same door.

Nothing in use today changes. The board is a place of the page the default `mawsd` already serves; until this child's last milestone has seen it work with a real terminal session, it is served and registered only by a `mawsd` started with a switch (P3), so a terminal's line goes on naming `sminos task list`.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-28) This document written against the composite at doperpowers `52f0e6ac2`, MAWS master `d99055aae` and the set at version 2; the sheet page's holder's account of how a board fits the page server taken as binding input (§15).
- [ ] The look: the board drawn as frames and put to the owner by the composite's writer; the answers written into "The look" before M4 starts.
- [ ] The reader's `project_name`: the composite's writer's change to sminos and the set's next version; the pin moved to it when it is published (P16).
- [ ] M1 — The pin, the model, the board's service.
- [ ] M2 — The board through the page server, and the registration (X4).
- [ ] M3 — The page's place for the board: its reads, its acts, its memory.
- [ ] M4 — The board drawn: the list and the card.
- [ ] Landing B2a (M1 to M4): everything a gate can prove; the board served only under its switch.
- [ ] M5 — Live on the Mac runner with a real terminal session; the default turned on.
- [ ] Landing B2b (M5).

## Words this document adds

The composite's Terms define task, the board, asker, thread, target, outcome, notice, the start line, the door, surface and wake. B1's document adds the store's steps and the published set. The sheet page's document adds the page server, the bundle, the page's origin, the shell, the three checks, a paired browser, the live connection and the proof, the default daemon and the rig; each keeps that meaning here. Added:

- **The board's service** is the part of the spine that runs the `sminos task` commands for MAWS (`src/services/task-board/`): the reader's two and the door.
- **The snapshot** is one answer of `sminos task list --json`: the open tasks, each with its target as computed at that read, and the store's `seq`.
- **The stamp** is the store file's identity as `stat` gives it (inode, size, modification time), or the fact that it is not there. It moves at every replace of `tasks/state.json`. The page server reads the stamp and never the file.
- **The board's switch** is `MAWS_TASK_BOARD` and the constant behind it (P3). The board is **on** in a `mawsd` that serves the page and whose switch says so.
- **The board's registration** is the file of the composite's X4, `<sminos home>/tasks/surfaces/<name>.json`.
- **The stand-in** is the test's `sminos` for the board's verbs (`test/support/fake-sminos-board.mjs`, §14). **The barrier** is a wrapper in front of the real command that holds an act until a file exists.
- **The look** is the appearance of the board's own screens, settled by the owner on drawn frames, which the composite's writer brings ("The look").
- **The holder** is the session that owns the sheet page's server and page (`src/mawsd/sheet-page/`, `apps/sheet-page/`) and the sheet's live work.

Interface sections are numbered §7 to §15, on from B1's §1 to §6, so a number names one place across the unit's documents. Decisions are P1 to P20 (the composite's are R, D, X and U; the sheet page's are T; C3's are S). `R/` is `src/renderer/src/`.

## Verification

- This document: one read by `doperpowers:adversarial-reviewer`, routed by the composite's writer, before M1.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 (the model and the service every later milestone reads) and M2 (the routes, which stand behind the three checks) are reviewed before anything consumes them.
- The branch: doperpowers:review-code at **high** for landing B2a. The composite's Verification gives the reason: B2's routes are served by the sheet's page server, a door into every session on the machine, and the act route is the first on it that can wake a session. Landing B2b is one constant, a rig and what the live run found: reviewed at the rung its diff warrants, and at high again if it changed anything under `src/mawsd/sheet-page/`.
- The look: the owner's eye, on the drawn frames and on pictures of the built board at M5. No review by an agent stands in for it.

## Constraints on every milestone

**Binding inheritance** (the composite).

- **One door** (D4, X2). The page changes a task only by lines handed to `sminos task act`. It computes no verdict and decides no telling: what became of an act is what the door answered, and what was sent is what `show --json` reports.
- **The reader, and nothing beside it** (X3). The page draws from `sminos task list --json` and `sminos task show --json`. No code of this child opens `tasks/state.json`; the stamp (P7) is a `stat`. A read writes nothing: "Updated" is cleared only by a `seen` line.
- **The child's environment** (D4, X2). Every `sminos` this child starts, the locator's probe included, runs with `CLAUDE_CODE_SESSION_ID` removed from the environment it is given, whatever that environment's source (P6).
- **Nothing an agent wrote reaches an agent through this child** (D5). B2 sends no message to any session: the notice is the door's.
- **The published set** (X1) is pinned by digest and never edited; a change to it is a ruling of the composite's writer.
- **X4**: the registration's fields are the sheet's surface schema's, its `url` the board's own complete address.
- **The sheet composite's §8.2 binds the board's routes as it binds the sheet's**, by the composite's own words ("under the sheet page's origin, pairing and four rules") and the holder's: the three checks and their order; the page reads its path and nothing else of its address; a body an agent chose goes out as plain text or one of four raster types; every response carries the standing headers and the content policy; agent-written Markdown renders without raw HTML and without remote images. B2 departs from none of them. A milestone that finds it must depart stops, and the departure goes to the holder as a sentence before any code.

**MAWS's rules.**

- **Nothing is built or run on the owner's MacBook**, not a focused test file either. A commit is verified by `scripts/ci-gate.sh <worktree> --gates …`, which tests the committed head on GitHub Actions and the project's runners; a call naming no gates is refused. Class 1a is `static,unit,probes`; the page's browser suite is the group `e2e:sheet-page`, which drives no Electron and runs on the Linux pool; an Electron group runs on the macOS lane. The live steps (M5) run on the project's Mac runner, as the sheet page's did, driven by a rig.
- **An e2e red on the macOS lane is checked with CI-opt before it is believed.** The Mac runner's file-event service is degraded (MAWS #891), and suites that wait on a file event can fail there on plain master.
- **Landing goes through MAWS's master-landing-architect.** The hand-over line is: `Ready to merge: #<pr> (board #<n>), <branch> at <sha>, holding master <sha>. Runs green: …`, the runs named with their ids.
- **Another holder's live work is not touched**: `src/renderer/src/sheet/`, `src/services/sheet/`, `src/shared/sheet/`, `src/endpoint/`, `src/engine-host/`, `src/services/sessions/`. B2 imports from the first three as they stand (§8, §13) and edits none of the six. A change B2 needs there is a request to the holder, added to §15 by the controller before any code depends on it.
- **The sheet page's server and page are the holder's code** (`src/mawsd/sheet-page/`, `apps/sheet-page/`). B2 adds files there and wires them at the points §15 lists; it renames nothing (`sheet-page`, `sheet-page.json`, `MAWS_SHEET_PAGE` and the daemon's status fields are on the wire and in the owner's settings) and does not touch `registration.ts`. An edit to existing logic beyond §15's list is a new request to the holder.
- **The wire does not move** (P18). If a milestone finds it must (a status field, an event), `WIRE_MINOR` 66 to 67 and RL2 18 to 19 are taken by the holder's branches: whoever lands second renumbers, and the hand-over line says which number this branch holds.
- **Both repositories are public.** No file, test, fixture, document, commit message or pull request carries a hostname, an address, an account, a path under anyone's home, a secret's name or value, or the version of software installed on the owner's machines. Fixtures use the set's own stand-in ids and invented text. Pictures of the built board are kept outside the repository.
- Light theme is the default and components use tokens only (`test/support/tokens-guard.test.ts` walks `R/` and `apps/sheet-page/src/`). Shapes and colours are today's. Copy lives in a `copy.ts` beside its module under the word cut's rules (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`). Charter D-1 (the engine is unmodified) and board ticket 711 (no user-role message carries an agent's text) bind as rules not to start: nothing here touches the engine or sends a message.

**Facts of the code**, each read at the pins above.

- **The page server's routes are a closed set.** `routeOf` in `src/mawsd/sheet-page/checks.ts` turns a method and a path into a `Route`; any other path under `/api/` is 404. `admit` runs the count of headers, the Host, the route and its method, the Origin and the credential, in that order, before anything else of a request is read. The shell is answered for `/` and anything under `/s/`, the same bytes whatever was asked.
- **The sibling pattern is `sheet-routes.ts`**: it receives a request only after `handler.ts` checked it and its credential; it takes a hold on the daemon for each answer; it asks `paired()` again just before a mutation, because a body can finish after an unpair; a spine that cannot be had is 503 with its reason.
- **One bundle, one origin.** `static.ts` serves the one build directory of `apps/sheet-page`, and the pairing credential belongs to the origin. The page's code is in its first load: a module that failed to load stays failed for a tab's life, and a lazy chunk passes the chunk gate (T28).
- **The live connection** opens with the tab's hello, the server's proof and the tab's credential; then the server sends a snapshot and one message a change. After `paired` the server closes with 1008 on any message of the tab's but `{ "t": "list" }`; the page's client ignores a message whose `t` it does not know. At most 32 are open (`LIVE_MAX`).
- **The handler is a chunk loaded at the first request or pairing command**, never at the daemon's start. The heartbeat is not in it: `serve.ts`, on the run path, writes the sheet's registration at each tick of its own timer while the state is `listening`, and removes it at a clean stop if it still names the process.
- **How MAWS runs `sminos`** (C3's S2). `locateSminos` (`src/services/sheet/locate.ts`) takes the executable `MAWS_SMINOS_CLI` names, else the `bin/sminos` of a user-scope, enabled installation of the plugin; under a test runner the variable alone. It proves a command once by `sminos sheet show` on a session with no sheet (exit 3). The command runs with the login shell's environment and `SMINOS_HOME` set (`SminosCli.env`); `runSminos` (`src/services/sheet/door.ts`) bounds its output at 4 MiB. **The login shell is captured from the daemon's own environment**, so a `mawsd` started from a session's shell hands `CLAUDE_CODE_SESSION_ID` on through that capture as well as through its own.
- **The variables a child of MAWS must never inherit** are one list, `PARENT_SESSION_VARIABLES` in `src/shared/host/session-variables.ts`; `CLAUDE_CODE_SESSION_ID` is its first.
- **The sheet's service is the spine's** (`createSheetService` in `src/services/spine-root.ts`, exposed as `SpineRoot.sheet`), reached from the page server in process through `sheetsOf` (`src/mawsd/sheet-page/sheets.ts`), which loads a cold spine and turns one that cannot be had into `SheetsUnavailable`.
- **The command's side** (doperpowers, `sminos/skills/sminos/scripts/sminos_tasks.py`). A reader computes each target at the read from the engine's own records of which process holds which session, so it needs the environment the person's terminal has. With no store, `list --json` prints `{"v":1,"seq":0,"tasks":[]}`; a store that cannot be read is exit 1; `show` of an id the store does not hold is exit 3. "No store" is judged by `tasks/state.json` alone, and the command makes `tasks/` itself with mode 0700 and tolerates one that exists, so a `tasks/` that holds only `surfaces/` is still no store. A step sweeps `.tmp-*` files in `tasks/` and not under `tasks/surfaces/`. `board_of` reads `tasks/surfaces/*.json` by the sheet's reader's rule: the surface named `mawsd` first, then by name; alive while the heartbeat is at most 30 s old and the pid runs; a `local` one does not suit a session under SSH. A `sminos` older than the Task Board has no `task` verb, which its argument parser answers with its usage and exit 2 (read in the parser, not run).
- **What the reader's JSON does not carry at the pin.** A task's `project` and its target's `project` are sminos project ids; the project's name, which the command's text form prints, is not there (P16). The asker is named by the alias it had when it assigned (`askers[0].alias`), null for a session sminos has no name for; no session's title is given. A target's state is one of `running`, `stopped`, `ended`, `gone` and `unknown`: the reader knows no idle.
- **The sheet's Markdown** (`SheetMarkdown`, `R/sheet/`) draws a web link's address in a tip and needs a `SheetHost` and the question's references. Its policy is the exported function `sheetLinkAction(url, references)`: an `http` or `https` link is followed through the host, and with no references every other link is refused. It is built on the transcript's `Markdown` (`R/transcript/view/markdown/Markdown`) through that component's `link` seam.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section. Shapes and constants are in §7 to §14.

**Where the board lives.**

- **P1 · The board is a place of the sheet's page, not a second app.** The composite's "a page of its own" is read as addresses and a view of its own: one bundle and one origin serve both, since the pairing belongs to the origin and a second bundle would be a second thing to prove, ship and gate. The owner's R8 (the board apart from the sheet) is kept by the place: no screen shows questions and tasks together.
- **P2 · The addresses are `/tasks` and `/tasks/<id>`.** `/tasks` is the board; `/tasks/<id>` is the board with that task opened, however the look draws an opened task. The page reads its path alone (T20), so no query or fragment opens anything. X4's `url` is `http://sheet.localhost:<port>/tasks`, with no trailing slash. The path's word is the one the terminal's line uses ("2 tasks for the human"). In code the board is named `task-board`, `taskBoard` and `board`, never `tasks`, because the engine's background tasks already hold `task.*` and `tasks.*` on the wire.
- **P3 · The board is served under a switch until M5 has seen it work.** `MAWS_TASK_BOARD=1` turns it on and `MAWS_TASK_BOARD=0` off, in a `mawsd` that serves the page; with neither, the constant `TASK_BOARD_DEFAULT_ON` decides, false until M5 sets it true after its live steps pass. The variable is read from `mawsd`'s environment and then from the login shell's, which a serving daemon has captured. Off means: the board's routes answer 404, the shell at `/tasks` among them; no `board` message is sent; no registration is written. The reason is the registration: B1's line above the prompt shows a live surface's address in place of `sminos task list`, so a board registered before it is drawn and seen working would replace a command that works with a link that does not. The switch also lets each landing merge with the default daemon unchanged.

**How the page reads and writes.**

- **P4 · The reader and the door are a service on the spine, `SpineRoot.taskBoard`, reached from the page server in process**, as C3's is. Not in the page server's chunk: the locator and its reading of the engine's settings are the services library's, and a second copy of them in `mawsd`'s chunk would be a second bundle path for code the holder owns. Not over the wire: B2 adds no command (P18), and B3, which gives the app its board, adds the wire on this same service. The cost is the sheet's own: when the spine cannot be had (refused, yielded to an older app), the board says so and comes back with it.
- **P5 · MAWS finds the command with C3's locator, as it stands**, with a proof cache of the board's own. A `sminos` that knows the Task Board knows the sheet, so the sheet's probe proves the launcher; whether it knows the `task` verbs is read from the first read's exit (2: an installed sminos older than the Task Board). Nothing is located or run before a board is asked for.
- **P6 · Every command of the board runs without the parent session's variables.** The service removes every name of `PARENT_SESSION_VARIABLES` from the login shell's environment before it hands that environment to the locator, so the command the locator returns carries none of them, for the probe and the two readers as for the door. The composite asks for `CLAUDE_CODE_SESSION_ID`; the whole list is the repository's rule for a child MAWS starts, and one list cannot drift.
- **P7 · The page server polls the store's stamp; it sets no file watch.** While a paired live connection is open and the board is on, `stat` of `tasks/state.json` every 500 ms; a moved stamp is one `board` message to every paired connection. A poll, because a lost file event stalls a watch-only path (MAWS #891), and the acceptance's two seconds must not rest on one. The store is replaced whole at each change, so its inode moves with every one; two changes between two polls are seen as one move, which is all a tab needs, since it then reads the store as it is.
- **P8 · The tab is the reader's clock.** A tab reads the snapshot when it shows the board, at each `board` message, and every 4 s while the board is on screen and the tab is visible; a tab on a sheet reads nothing of the board. Four seconds and not X3's five, because the acceptance's bound is "within five seconds" seen on the page, and a read takes time (the last section, entry 3). There is no message from the tab to the server: what a tab shows is known in the tab, so the server keeps no account of it.
- **P9 · A read answers a caller only from a run started after the caller asked.** The service runs one `list` at a time; callers that arrive while one is out share the next run, not the one in flight. Without this, a tab told of a change would be handed the read that began before it.
- **P10 · The page server takes `done`, `decline`, `comment` and `seen`, and refuses `shown`.** A `shown` says a deliverer told a session of an outcome, which silences the start line for it; a browser is no deliverer.
- **P11 · An act's key is minted in the tab at the press and held in the tab until the act is answered.** No answer, `busy` or `failed`: the card offers the same line again, under the same key, which the door makes the same act. A verdict ends it: after `stale` or `closed` a new press is a new act under a new key (the set's README). **Nothing of the board is stored in the browser**: a reload forgets an unanswered act and an unsent note. A `done` pressed again after a reload is answered `closed` if the first arrived, and only a comment can be doubled. Stored drafts were weighed: they would bring the sheet page's storage rules (T19's entries, its sweep and its eviction) into the board for a note that is usually one line.
- **P12 · `wake` is sent as `null` unless the human moved the switch**, so the door's own default applies (R5: a blocking task wakes, any other waits for the next start). The card offers the switch where the target is `stopped`, and where it is `gone` under `runner: "maws"`; for a running, an ended, an unknown or a threadless target there is nothing to choose.
- **P13 · `seen` is sent once when the human opens a task that reads `updated`**, naming the `seq` of the snapshot the card was drawn from. Not at every open: the door keeps every line's verdict by its key for as long as the task is kept.

**What a card may draw.**

- **P14 · The board's Markdown is the transcript's, under the sheet's policy function, with a link of its own.** `TaskMarkdown` passes the transcript's `Markdown` a `link` component that asks `sheetLinkAction(url, [])`: a web link is an anchor followed through the host, and beside it the link's host is drawn as text; any other link is `<a aria-disabled="true" data-link-refused>` with no `href`. The host is `new URL(url).host`, the parser's ASCII form, so a look-alike name is drawn in its punycode and a `user@` prefix is never taken for the host; a link the parser refuses is drawn as its text. `SheetMarkdown` itself is not used: it shows the address in a tip only, and D8 asks for the host in plain sight.
- **P15 · The board has no body route.** A task carries no file and no image (the composite's Deferred), so the board's answers are JSON alone and rule 4 has nothing to carry.
- **P16 · A task's project is drawn from the reader's `project_name`, and MAWS finds no name itself.** The composite's writer adds `project_name` beside `project`, on the task and on its target, in sminos and in the set's next version (the writer's ruling of 2026-11-28, on the board's drawn rows, which show the project's name and the asker's alias as `sminos task list` prints them). B2 is written against that field: the model takes it as optional and nullable in both places, so one build reads a sminos of either side of the change, and a row draws the name where it is given and no project where it is not, never the id. No code of this child looks a project's name up by another road (a second reader beside X3). The pin is the set as published when M1 starts; whichever milestone first finds the newer version copies it again and moves the provenance's digest, which changes no code if the field is as named here.
- **P17 · No list of closed tasks.** D8's board is the open tasks. A task that leaves the list while its card is open stays on screen from `show --json`, so the human reads what the door answered. The look may ask for more.

**The registration, the wire, the tests, the landings.**

- **P18 · B2 changes nothing of the wire**: no command, no event, no field of `daemon.status`. The page server reaches the service in process, and the change signal is the page server's own poll.
- **P19 · `mawsd` writes the board's registration from `serve.ts`'s own timer, beside the sheet's**, so it needs nothing loaded and the chunk's lazy load stands as it is. `tasks/` and `tasks/surfaces/` are made 0700 when absent, in a home that exists; the command reads a `tasks/` without `state.json` as no store (the facts above). The registration says the board is reachable, not that MAWS can run `sminos` or that the spine will load; the page says which, when it is opened.
- **P20 · Two landings, and the look does not hold the first three milestones.** B2a is M1 to M4, each provable on GitHub Actions and none served without the switch; B2b is M5. If the owner's answers on the look are not in when M3's review is clean, M1 to M3 land as B2a, off by default, and M4 lands with M5. **The stand-in replays the pin and computes no verdict** (§14): D4's table has one implementation, the command's.

## The look

Pending: the board is being drawn as frames and put to the owner by the composite's writer. Nothing of the look is decided here, and M4 does not start until the controller has written the owner's answers into this section, with the frames' measures, as the sheet page's document carries F1 to F9.

What the answers must settle, since nothing before M4 settles it:

1. How a task opens: in place in the list, or as a view of its own. `/tasks/<id>` is its address either way (P2), and "opened" is the moment `seen` is sent (P13).
2. What a row draws and what the opened card adds. D8 fixes the row's facts: title, project, asker, the asker's state, due date, "Updated".
3. How the board is reached from the sheet's views and back, and what the bar says on the board.
4. The words: each state of the asker (D5 lists them), each `told`, the stale verdict, a task closed meanwhile, an act not sent, the empty board, a board that cannot be read (no sminos, an old one, an unreadable store, services down), the three acts' buttons and fields.
5. How the wake choice is drawn for a stopped asker, with its default by class (R5).
6. Where a link's host stands beside its link (P14).
7. What the tab's title says on the board.
8. Whether closed tasks are shown at all (P17).

A string the answers give no words for is the executor's own, marked so in `copy.ts`, for the owner to see on the built board at M5.

## Interfaces and Dependencies

Paths are from the repository's root. A name given here is the name that must exist at the end of the milestone that makes it; where an executor finds a better shape, it reports it and the controller rewrites this section.

### §7 · The pin and the model (M1)

    test/fixtures/task-board/PROVENANCE.md      the merge commit, the sminos version, the set's version and digest
    test/fixtures/task-board/set/               doperpowers' sminos/types/tasks/, copied whole from the merge commit, never from a checkout's files
    .gitattributes                              test/fixtures/task-board/set/** -text
    eslint.config.js                            the set joins the ignores, as the sheet's does

    src/shared/task-board/
      model.ts     zod schemas written field for field from the pin's schema/*.json, patterns matched against the whole string,
                   lengths counted in code points as the set's README says; no JSON Schema validator joins the dependencies (C3's S4)
      order.ts     boardOrder(tasks): blocking, then needed by due date with the undated last, then optional; ties by the id's number
      lines.ts     the door's lines a surface builds: done, decline, comment, seen
      link.ts      linkHost(url): string | null                                  (P14)
      pin.test.ts  recomputes the set's digest; holds every examples/*.json and every fixture's stdin and stdout to model.ts

    // model.ts
    BoardTargetSchema     session, thread, project, state 'running'|'stopped'|'ended'|'gone'|'unknown', runner 'terminal'|'maws',
                          wake 'woken'|'held'|null, why, via 'self'|'cleared'; `project_name?: string | null` (P16)
    BoardTaskSchema       the task as stored (B1's §1) with `target` and `updated`; `project_name?: string | null` (P16)
    BoardSnapshotSchema   { v: 1, seq, tasks: BoardTask[] }                          list --json
    BoardShownSchema      { v: 1, seq, task: BoardTask }                             show --json
    BoardActLineSchema    the pin's act-line, its `shown` member left out (P10); closed
    BoardVerdictSchema    the pin's verdict
    BoardUnreadable       'not-installed' | 'not-runnable' | 'old-sminos' | 'unreadable' | 'failed'
    BoardRead             { ok: true; board: BoardSnapshot } | { ok: false; why: BoardUnreadable; detail: string }
    TaskRead              { ok: true; seq: number; task: BoardTask } | { ok: true; task: null } | { ok: false; why: BoardUnreadable; detail: string }
    BoardActResult        { ok: true; verdicts: BoardVerdict[] }
                        | { ok: false; why: 'refused' | 'busy' | 'failed' | 'not-installed' | 'not-runnable' | 'old-sminos'; message: string }

**What MAWS reads is parsed openly, and what it sends exactly.** The pin closes a target and a verdict, and the set's next version adds a field to the target: a build that refused an unknown field would read a newer sminos's whole board as unreadable. So a field the model does not know, on a task, a target, an outcome or a verdict, is dropped and never an error; a field it knows must be of its type. A line MAWS hands the door is held to the pin's closed shape, since the door refuses a line with a field its act does not list.

`detail` and `message` are one sentence a card can show and hold no path. The three answer types are what the service returns, what the page server passes on and what the page parses, each side through these schemas. A snapshot or a task that does not parse is `unreadable`: nothing of it is drawn.

### §8 · The board's service (M1)

    src/services/task-board/
      timing.ts    BOARD_TIMING = { readMs: 10_000, actMs: 25_000 }     the door can wait ten seconds for the store's lock and ten for a sending
      cli.ts       BOARD_OUTPUT_MAX = 32 MiB
                   boardEnvironment(env): Record<string, string>         env without every name of PARENT_SESSION_VARIABLES (P6); the `shell` the locator is given
                   runBoard(cli, args, input, timeoutMs): Promise<SminosRun>   as runSminos, under BOARD_OUTPUT_MAX
      service.ts   createTaskBoardService(deps): TaskBoardService

    export interface TaskBoardServiceDeps {
      home: Promise<string>; shell: Promise<Record<string, string>>; env: Record<string, string | undefined>; configHome: Promise<string>;   // as the sheet's service takes them
      timing?: Partial<BoardTiming>; locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>;                                             // test seams
    }
    export interface TaskBoardService {
      board(): Promise<BoardRead>;                  // sminos task list --json                (P9)
      task(id: string): Promise<TaskRead>;          // sminos task show <id> --json; an id not whole t[1-9][0-9]* is { ok: true, task: null } and runs nothing
      act(lines: unknown[]): Promise<BoardActResult>;   // sminos task act, the lines one a line on standard input, as they came
      stop(): void;
    }

`SpineRoot` (`src/services/spine-root.ts`) carries `taskBoard?: TaskBoardService`, made beside the sheet's from the same four inputs and stopped with the spine's parts. **Making it starts nothing**: no timer, no watch, no command, since it is made in every run of the spine, the Electron suites' included. It reads nothing of the session index, so it does not wait on the condition the sheet's service has (the attention list).

It imports from the sheet's service, as they stand and without editing them: `locateSminos`, `LocateDeps`, `ProofCache` (`src/services/sheet/locate.ts`), and the types `SminosCli` and `SminosRun` (`src/services/sheet/door.ts`). `runBoard` is the board's own because `runSminos`'s output bound is a constant of that file and a board of 500 tasks with full bodies passes it.

How each exit is read. A command that could not be started empties the proof cache and is located once more before it is `not-runnable`.

| command | what happened | answer |
|---|---|---|
| `list`, `show` | exit 0 | the output parsed under §7's schema; one that does not parse, or passes `BOARD_OUTPUT_MAX`, is `unreadable` |
| `show` | exit 3 | `{ ok: true, task: null }`: the store holds no such task |
| `list`, `show` | exit 2 | `old-sminos` |
| `list`, `show` | exit 1 | `unreadable`: the store could not be read |
| any | no answer in its bound | `failed` |
| `act` | exit 0 | one verdict a line, each parsed, matched to the lines by `key` and returned in the lines' order; anything else is `failed` |
| `act` | exit 2 | `refused`: the door took none of the lines |
| `act` | exit 75 | `busy`: the same lines again |
| `act` | exit 1, exit 3, any other | `failed`. Exit 3 is the door refusing a session, which P6 makes unreachable; it is logged when it happens |

Before it runs the door, `act` holds every line to `BoardActLineSchema` and the call to the door's fifty lines; a call that fails either is `refused` and runs nothing. It adds nothing to a line and changes no key: a line sent twice reaches the door twice as the same bytes, which is what lets the door answer the first verdict again (X2).

### §9 · The board through the page server (M2)

    src/mawsd/sheet-page/
      board.ts            run path, pure: TASK_BOARD_DEFAULT_ON, BOARD_PATH = '/tasks', boardUrl(port), boardOn(env, login)        (P3)
      board-access.ts     run path, types and the spine seam only: BoardAccess { service(): Promise<TaskBoardService> }, NO_BOARD, boardOf(spine)
                          a spine that cannot be had, or a root with no taskBoard, rejects with sheets.ts's SheetsUnavailable
      board-registration.ts   run path: §10
      board-routes.ts     the chunk: createBoardRoutes(deps), isBoardRoute(route)
      board-live.ts       the chunk: the stamp's poll and the `board` message

| request | Host | Origin | credential | answers |
|---|---|---|---|---|
| `GET /tasks`, `GET /tasks/<anything>` | required | not read | none | the shell |
| `GET /api/tasks` | required | the page's, or absent | required | 200 `BoardRead` |
| `GET /api/tasks/<id>` | required | the page's, or absent | required | 200 `TaskRead`; 404 for a segment that is not whole `t[1-9][0-9]*` |
| `POST /api/tasks/act` with `{ "lines": [...] }` | required | **the page's** | required, and asked again just before the door runs | 200 `BoardActResult`; 400 for a body that is not JSON or holds no `lines` array; 413 past `ACT_BODY_MAX` (4 MiB); 401 if the browser was unpaired while the body came |
| any of the four while the board is off | | | | 404, once `admit` has let the request through |

The route kinds are `boardShell`, `board`, `boardTask` and `boardAct`, added to `Route` and to `routeOf`; `boardAct` joins the kinds that require the page's Origin, `board` and `boardTask` the kinds that refuse another's, and all three the kinds that require the credential. Nothing else of `admit` changes, so the three checks run in their order for the board as for a sheet. Every other path under `/api/tasks/` is 404, and a known path with another method 405.

`board-routes.ts` is `sheet-routes.ts`'s sibling and keeps its three habits: it is handed a request only after `handler.ts` checked it and its credential; it takes an operation's hold on the daemon for each answer and releases it on every path; `boardAct` asks `paired()` again after its body is read and its service is had, immediately before the door. The service never refuses by throwing: its negative value is passed on with 200. `SheetsUnavailable` is 503 with `{ "why" }`. Every answer is `application/json` with `no-store` and the standing headers, through the handler's own `json` and `refuse`.

**The live message.** One kind, from the server to the tab:

    { "t": "board", "stamp": "<opaque>" }

It is sent on a connection when it reaches `paired`, and again whenever the stamp moves while the connection is paired; never while the board is off. It carries nothing of any task: it tells a tab to read. `board-live.ts` runs its poll (P7, `BOARD_STAMP_MS = 500`) only while a paired connection is open, over the sminos home `serve.ts` found for the registration, and holds nothing when there is no home. The tab sends nothing new, so the handler's rule for a tab's messages is unchanged.

### §10 · The board's registration, X4 (M2)

    // src/mawsd/sheet-page/board-registration.ts
    export function writeBoardRegistration(home: string, registration: Registration): 'written' | 'no-home' | 'refused'
    export function removeBoardRegistration(home: string, name: string, pid: number): 'removed' | 'left'

    <sminos home>/tasks/surfaces/<name>.json
      { "v": 1, "name": "<mawsd, or mawsd-<12 hex>>", "pid": <mawsd's>, "url": "http://sheet.localhost:<port>/tasks", "reach": "local", "heartbeatAt": "<toISOString()>" }

`Registration` and `registrationName` are `registration.ts`'s, imported; that file is not edited. The name is the sheet's registration's, so a scratch daemon sharing a home never writes the default one's file. The file is written by replace through the shared writer (`src/shared/fs/atomic-write.ts`) at the first tick after the listeners are up and at each tick after (10 s), **only while the state is `listening` and the board is on**; at a clean stop it is removed if it still names this process; after a death it stays, and is not alive to `board_of` by its pid and, past 30 s, by its heartbeat. The confinement is the sheet's registration's: a `tasks` or a `surfaces` that is a link or not a directory is refused, both are made 0700 when absent in a home that exists, nothing is made in a home that does not, the file is 0600, and no state of the home can hold or fail the daemon's stop. A test holds every file this module writes to the sheet pin's `schema/surface.schema.json` (`test/fixtures/sheet/set/`), which X4 names.

### §11 · What turns the board on (M2)

    // board.ts
    export const TASK_BOARD_DEFAULT_ON = false                    // true from M5, once its live steps pass (P3)
    export function boardOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean>
      env.MAWS_TASK_BOARD '1' or '0' decides; else the login shell's, when it is '1' or '0'; else the constant

`serve.ts` asks it once, when the page reaches `listening`, and gives the answer to the heartbeat and to the handler. A daemon that does not serve the page never asks. `launchEnvironment` (`e2e/support/scratch-env.ts`) already forces the page off in every Electron suite, and the board with it; the page's rig sets the switch itself.

### §12 · The page (M3; the view M4)

    apps/sheet-page/src/
      route.ts            Place gains { at: 'board'; task: string | null }: '/tasks' and '/tasks/<id>', the id decoded once and passed on as it came
      live.ts             the message `board` calls deps.onBoard?(stamp)
      api.ts              board(), task(id), act(lines): each asks the proven connection first and sends that pairing's credential (T28)
      board/store.ts      createBoardStore(deps): BoardStore
      board/host.ts       pageBoardHost(api): TaskBoardHost                                                    (§13)
      board/BoardView.tsx what the frame holds on the board: M3 mounts it and it draws nothing; M4 draws the look
      views/Workspace.tsx the board place mounts BoardView

    export const BOARD_EVERY_MS = 4_000                                                                        // P8
    export const ACT_WAIT_MS = 30_000                                                                          // an act with no answer by then is offered again

The board's store, in the terms of the sheet's:

- **When it reads the snapshot**: when the place becomes the board on a proven connection; at each `board` message while the place is the board; every `BOARD_EVERY_MS` while the place is the board and the document is visible. Never on another place. One read is in flight and one is queued (the sheet's store's rule); an answer is applied only when no read started after it has been.
- **When it reads one task** (`task(id)`): after an act on it was answered, so the card draws the outcome and what was sent as the store has them; and for a task the path names that the snapshot does not hold.
- **`on`**: false until this connection has sent a `board` message. While it is false the page offers no way to the board, makes no board request, and at `/tasks` leaves the board's view empty.
- **The connection's ends** are the sheet's: an end keeps what is on screen and marks it not current until the next read is applied; a revocation of a proven connection lets go of everything read under that pairing.
- **An act** goes out only on a proven connection. `host.act` resolves with `BoardActResult` for the one line; a request not made, a network failure, a 5xx or `ACT_WAIT_MS` without an answer is `{ ok: false, why: 'failed' }`.

The board's code is in the page's own load, as the workspace is, and adds no lazy chunk; `src/shell.test.ts` goes on reading the built graph. The page stores nothing of the board (P11): `forgetEverything` and the memory's sweep have nothing of it to find.

### §13 · The components: portable, and B3's (the logic M3; the components M4)

    src/shared/task-board/         §7
    src/renderer/src/task-board/
      index.ts            what a consumer imports
      host.ts             TaskBoardHost
      memory.ts           BoardMemory, EMPTY_BOARD_MEMORY, press, answered, again                    (M3)
      TaskMarkdown.tsx    P14                                                                         (M4)
      TaskCard.tsx  TaskList.tsx  copy.ts                                                             (M4; their props beyond `host`, `memory` and `onMemory` are the look's)

    // host.ts
    export interface TaskBoardHost {
      newKey(): string;                                        // a UUID in lower case; from crypto.getRandomValues where the surface has no randomUUID (T21)
      act(line: BoardActLine): Promise<BoardActResult>;        // one press, one line
      openLink(url: string): void;                             // an http or https link; no other link reaches a host
    }

    // memory.ts: what a surface holds of the board between renders, per task, outside the components and passed to them
    export interface TaskMemory { note: string; wake: boolean | null; pending: { key: string; line: BoardActLine; state: 'sending' | 'not-sent' } | null; verdict: BoardVerdict | null }
    export type BoardMemory = Readonly<Record<string, TaskMemory>>
    press(memory, task, act, key)       → { memory, line }: the line built from the task as the card shows it (its `revision`), the note and the switch (P12)
    answered(memory, key, result)       applied: the note and the pending act go, the verdict stays to be read; stale or closed: the pending act goes, the note
                                        stays, the verdict stays; busy, failed: the pending act reads 'not-sent' under the same key
    again(memory, task id)              → the same line, for a pending act that was not sent (P11)
    a `seen` (P13) is lines.ts's line handed to host.act; it leaves nothing in the memory, and one that fails is sent at the next open

**These are built once.** B2 owns them as the first child to land; B3 (the app's board) and B4 (the phone) import `src/shared/task-board/` and `R/task-board/` through its `index.ts`, and nothing else of this child. A consumer supplies a `TaskBoardHost`, the snapshot, a place to keep the `BoardMemory`, and for styles what the sheet's components ask (the app's tokens, the Markdown's two stylesheets, a Tailwind `@source` naming `R/task-board`). B3 also calls §8's service, on the spine where it already is, and adds the wire over it.

**The boundary is enforced as the sheet's is**: an ESLint block for `src/renderer/src/task-board/**`, modelled on the one for `src/renderer/src/sheet/**`, refuses Electron, Node builtins, `window.maws` and the app's IPC, stores, panel, session, lanes and tools. `R/task-board/**` imports only React, Radix primitives, `@shared/task-board/*`, `R/ui/*`, `sheetLinkAction` from `R/sheet/index.ts`, and the transcript's `Markdown` with its context. `apps/desk-web/src/task-board-import.test.tsx` renders the list from a pinned example inside desk-web's own test project, so the path a consumer imports by is exercised by a gate (M4).

### §14 · The stand-in, and the rig (M1; the rig M3)

    test/support/fake-sminos-board.mjs       the stand-in: `task list|show --json`, `task act`; every other verb is handed to C3's fake-sminos-cli.mjs unchanged
    test/support/sminos-board-barrier.sh     the barrier, for M5: runs SMINOS_REAL, holding a `task act` until the file SMINOS_BARRIER names exists

The stand-in reads `<SMINOS_HOME>/tasks/state.json` and prints the reader's JSON for it. A task's target is what the file `FAKE_SMINOS_TARGETS` names gives for its asker's session (`{ "<session>": { "state", "runner", "wake", "why", "via", "project_name" } }`), else `gone` in a terminal, so a spec moves an asker's state without writing the store; a `project_name` given there is printed on the task and on its target (P16), and none is printed where none is given. **For `task act` it replays and decides nothing**: when `<SMINOS_HOME>/tasks.next/` holds a pinned fixture's `case.json` and its `after/tasks/state.json`, the lines it is handed take the places of the case's own lines in order, the case's `stdout` is printed with each of the case's keys replaced by the key that took its place, and the store is replaced by the staged one with the same replacement; the staging is then removed. A `seen` with nothing staged is applied as the set's README reads it, which holds no decision. Any other line with nothing staged exits 1. Its knobs: `FAKE_SMINOS_BOARD_HEARD` (a file every call's arguments and standard input are appended to), `FAKE_SMINOS_BOARD_EXIT` (the next `act` exits with that code and applies nothing), and it exits 3 from `act` whenever `CLAUDE_CODE_SESSION_ID` is in its environment, as the door does. M1's suite replays every fixture of the pin whose command is `task act` through it and compares the output and the store with the pin's.

The rig (`apps/sheet-page/e2e/rig.ts`) gains, for the board's specs: the switch set, the stand-in named in `MAWS_SMINOS_CLI`, a store seeded from a pinned fixture's side, and the staging of a case. The second origin (`second-origin.mjs`) tries the board's three data routes beside the sheet's. What a spec asserts of a stranger's try is, as for the sheet, the status on the wire and the store's bytes, never the stranger's own account.

### §15 · What B2 changes in the sheet page's code, and what it asks of the holder

The holder's account of where a board fits (2026-11-28, at master `d99055aae`) names the first four; B2 wires there and nowhere else without asking.

| where | what | standing |
|---|---|---|
| `checks.ts` | the four route kinds, the two path prefixes (`/api/tasks`, and `/tasks` beside `/s/` in the shell rule), their places in the three sets | named by the holder |
| `handler.ts`, where `isSheetRoute` is tested | board routes handed to `board-routes.ts` after the credential's check; `boardShell` answered as the shell, or 404 while off | named by the holder |
| `apps/sheet-page/src/route.ts`, `views/Workspace.tsx`, `frame/` | the board's place; its view mounted; the bar on the board (M4, from the look) | named by the holder |
| the live connection | one message kind from the server (§9) | named by the holder |
| **H1** `serve.ts` | the board's registration written in `heartbeat()` and removed in `stop()`, each beside the sheet's; `boardOn` asked once at `listening`; the handler given the sminos home, the switch and the board's access (three fields of `HandlerDeps`, one of `SheetPageOptions`, filled in `daemon.ts` beside `sheetsOf`). Nothing loads earlier than today: the registration needs no chunk | asked |
| **H2** `handler.ts`, the live code | three calls into `board-live.ts`: a connection joins at `paired`, leaves where it ends, and the poll stops at `close()` | asked |
| **H3** `apps/sheet-page/src/api.ts`, `live.ts`, `page-live.ts`, `App.tsx` | three functions inside `createApi` (they need its private `authorized`); one branch and one optional callback in the client's message chain; the board's store made and fed beside the sheet's | asked |
| **H4** every exhaustive reading of `Place` | `Frame`'s bar, the tab's title (`summaries.ts`), `App`: each takes the new member | asked |
| **H5** `apps/sheet-page/e2e/rig.ts`, `second-origin.mjs`, `strangers.spec.ts`; `test/support/sheet-page-client.ts` | §14's additions, and the Node client's helpers for the board's routes | asked |

B2 depends on these exports as they stand and edits none: `locateSminos`, `LocateDeps`, `ProofCache`, `SminosCli`, `SminosRun` (`src/services/sheet/`); `sheetLinkAction` (`R/sheet/index.ts`); `Registration`, `registrationName` (`registration.ts`); `SheetsUnavailable` (`sheets.ts`). `src/engine-host/bundle-guard.test.ts` is not edited: B2's three run-path files import Node builtins, the shared writer and types, and the guard's standing cases already hold the chunk off the run path. If a case there fails on B2's change, that is a request to the holder and not an edit.

## The acceptance, by clause

The composite's acceptance for this child, cut into the clauses a milestone can prove. "The rig" is a browser against a real `mawsd` and the stand-in; "live" is M5's real terminal session and real `sminos` on the Mac runner.

| clause | what it says (the composite's B2 section; A9) | proven in |
|---|---|---|
| B.a | the board at the page server's origin, paired as the sheet's page is, lists what `sminos task list` lists | M2 (the snapshot over HTTP is the command's, by a Node client), M3 (a paired browser's read, on the wire; an unpaired link shows the pairing screen and keeps its place), M4 (the rows, in the command's order), M5 (beside the command's own output) |
| B.b | it updates within two seconds of a change | M2 (the `board` message within a second of a replace), M3 (the tab's read on the wire within two), M4 (the row drawn), M5 (with the real command) |
| B.c | a card's Done with a note produces A4's effect | M4 (the line the door is handed), M5 (A4's effects, each seen) |
| B.d | every refusal of the page's four rules holds for the board's routes as for the sheet's | M2 (each refusal by a Node client that sends the request), M3 (by a browser from a second origin, judged from the wire and the store's bytes), M5 (at the live daemon, after a request it answers) |
| B.e | a card renders a task's Markdown under the link policy and shows a link's host | M1 (`linkHost`), M4 (the card, in a browser) |
| B.f | a done or a decline names the revision the card showed, and a stale verdict is shown on the card with the new text | M3 (`press` and `answered`), M4 (the card, on a replayed stale step), M5 (through the barrier) |
| B.g | the card shows the asker's state, read again while it is open: a session that stops while the card shows shows as stopped within five seconds, with no task written | M3 (on the wire, the store's bytes unchanged), M4 (the card), M5 (a terminal closed) |
| B.h | it offers the wake choice for a stopped asker | M4 (the line's `wake`), M5 |
| B.i | an act sent twice under one key is applied once | M1 (the service forwards a line as it came), M2 (the same request twice: the pin's `same-line-twice`), M4 (an act offered again keeps its key), M5 (the real door: one comment) |
| B.j | the page's acts are applied when `mawsd` was started from inside a session | M1 (the child's environment), M2 (a daemon whose environment and login shell both carry the variable), M5 (the real door) |
| B.k | the registration (X4) exists while the server runs | M2 (the file, its heartbeat, a clean stop, a kill, the switch off), M5 (the command's own reader takes it) |

## Plan of Work

Five milestones in two landings (P20). M1 is the model and the service and waits on nothing. M2 puts the service behind the page server's checks and writes the registration; M3 is the page's side without a drawn board; both wait on M1, and M3 on M2. M4 draws, and waits on M3 and on the look. M5 is the live gate.

### M1 — The pin, the model, the board's service

**At its end.** MAWS holds the Task Board's published set by its digest. A service on the spine answers the board's snapshot, one task and an act by running the `sminos` MAWS finds, with the parent session's variables gone from the child's environment, and reads every exit as §8's table says. A stand-in for the command replays the pin's own door steps. Nothing serves any of it yet, and a spine that nobody asks runs no command.

**Touches.** `test/fixtures/task-board/` (new), `.gitattributes`, `eslint.config.js` (the ignore); `src/shared/task-board/` (new: `model.ts`, `order.ts`, `lines.ts`, `link.ts`, their tests); `src/services/task-board/` (new); `src/services/spine-root.ts` (the service made, exposed and stopped: one block beside the sheet's, in a file other branches also edit); `test/support/fake-sminos-board.mjs` and its test.

**Interfaces.** Exposes §7, §8 and §14's stand-in. Consumes the sheet's locator and runner types as they stand.

**Decisions.** P4, P5, P6, P9, P10, and the stand-in's rule (P20, §14). The set is copied from the merge commit itself (`git archive` of `eacd61e2f…:sminos/types/tasks`), never from a checkout's files, and its provenance is written as the sheet's is. `boardOrder` is checked against the command's own rule (B1's §3: blocking first, then needed by due date with the undated last, then optional); the tie by the id's number is the command's `board_order`, which the pin does not state.

**Does not touch.** The page server, the page, any component. Anything under `src/services/sheet/`. The wire.

**Proves.** B.e's `linkHost` (a web link's host; a name with non-ASCII letters in its punycode; a `user@host` address; a link the parser refuses; every other scheme null). B.i and B.j at the service: a line handed to `act` twice reaches the command twice as the same bytes; with `CLAUDE_CODE_SESSION_ID` in the service's `env` and in its `shell`, the stand-in is started without it. And these, which the acceptance does not state: the digest recomputed over the copy equals the provenance's; every example and every fixture line of the pin parses under the model, and `examples/rejected.json`'s lines are what the pin says of them; a snapshot whose task and target carry `project_name`, and one that carries a field the model does not know, parse, the first keeping the name; a `shown` line is refused before any command runs; each row of §8's table, from a stand-in made to exit so; a `list` asked while one is out is answered by a run started after it was asked; making the service runs nothing; every `task act` fixture of the pin replays through the stand-in to the pin's `stdout` and `after`.

**Gate.** Class 1a; `e2e:lane-a`, unchanged and green (the spine gains a part every Electron suite then runs).

### M2 — The board through the page server, and the registration (X4)

**At its end.** A `mawsd` that serves the page with `MAWS_TASK_BOARD=1` answers the board's snapshot, one task and an act to a paired browser's requests and refuses every other requester as it refuses them for a sheet; tells a paired connection when the store's stamp moved; and keeps `tasks/surfaces/<name>.json` alive under the sminos home while it listens. Without the switch none of this exists: the routes are 404, no message is sent, no file is written, and the daemon behaves as master's.

**Touches.** `src/mawsd/sheet-page/` (new: `board.ts`, `board-access.ts`, `board-registration.ts`, `board-routes.ts`, `board-live.ts`, their tests; edited at §15's points: `checks.ts`, `handler.ts`, `serve.ts`); `src/mawsd/daemon.ts` (the board's access handed to the page, beside `sheetsOf`); a process-level suite beside `src/mawsd/process-sheet-page-sheets.test.ts`; `test/support/sheet-page-client.ts`.

**Interfaces.** Exposes §9, §10, §11. Consumes §8 through `boardOf`, and the stand-in.

**Decisions.** P3, P7, P15, P18, P19. Where `serve.ts` or `handler.ts` needs a change §15 does not list, the executor stops and reports it; the controller asks the holder. The process-level suite starts a real daemon in the test's process over a scratch profile and a scratch sminos home, as the sheet's does, with the stand-in named in `MAWS_SMINOS_CLI`.

**Does not touch.** `registration.ts`, `pairing.ts`, `static.ts`, `headers.ts`, `sheet-routes.ts`, `sheets.ts`. The page (`apps/sheet-page/`). `daemon.status` and every schema under `src/shared/ipc/`.

**Proves.** B.a: `GET /api/tasks` answers the snapshot the stand-in prints for the seeded store. B.b: within a second of the store's replace, a paired live connection is sent a `board` message whose stamp differs from the last. B.d, each by a Node client that sends the request and sees it refused, for each of the board's four routes: a wrong, repeated or missing Host is 421, the shell at `/tasks` included; a read or an act with no credential, an unknown one or a revoked one is 401; an act whose Origin is absent or another's is 403; a read whose Origin is another's is 403; more than 64 headers is 431; `OPTIONS` is 405; an act larger than its bound is 413; an act whose browser is unpaired while its body is still arriving is 401 and reaches no door; every answer and every refusal carries the standing headers, and no answer of a board route has a type but `application/json` or a refusal's `text/plain`. B.i: the pin's `same-line-twice` sent twice answers the same verdict, and the store after the second equals the store after the first. B.j: a daemon whose own environment and whose captured login shell both carry `CLAUDE_CODE_SESSION_ID` applies an act, where the stand-in exits 3 on seeing the variable. B.k: the registration appears at the first tick, parses under the sheet pin's surface schema, carries `reach: "local"` and the address `http://sheet.localhost:<port>/tasks`, and a later tick's `heartbeatAt` is later; a clean stop removes it; after a kill it stands with a pid that no longer runs; a `tasks` that is a link is refused and nothing is written through it; in a home that does not exist nothing is made. And: with the switch off, each board route is 404 for a paired browser, a paired connection is sent no `board` message, and no `tasks/` is made; a spine that cannot be had is 503 with its reason on each data route while the shell at `/tasks` still loads; the poll runs only while a paired connection is open; a daemon that serves no request still loads no chunk.

**Gate.** Class 1a; `e2e:sheet-page`, unchanged and green.

### M3 — The page's place for the board: its reads, its acts, its memory

**At its end.** A paired browser at `/tasks` reads the board and keeps it current, on the wire: at the place, at each `board` message, and every four seconds while it is on screen. An unpaired browser sent to `/tasks/t7` sees the pairing screen and, once paired, is still at `/tasks/t7`. The logic of an act (the line a press makes, what each verdict leaves on the card, the same key on a resend) exists as pure functions a later surface imports. Under the bar the board's place is empty: nothing is drawn until M4.

**Touches.** `apps/sheet-page/src/` (new: `board/store.ts`, `board/host.ts`, `board/BoardView.tsx`, their tests; edited at §15's points: `route.ts`, `live.ts`, `api.ts`, `page-live.ts`, `App.tsx`, `views/Workspace.tsx`, and each exhaustive reading of `Place`); `src/renderer/src/task-board/` (new: `index.ts`, `host.ts`, `memory.ts`, their tests); `eslint.config.js` (the boundary's block); `apps/sheet-page/e2e/` (the rig's additions, `second-origin.mjs`, `strangers.spec.ts`, a new spec for the board on the wire).

**Interfaces.** Exposes §12 and §13's logic. Consumes §7, §9.

**Decisions.** P8, P11, P12, P13 (the store's part of each). On the board's place the bar is drawn as on the overview until M4: where the board is reached from, and what the bar says there, are the look's. A spec judges the page's reads by the requests and answers Playwright sees on the wire, since nothing is drawn to judge them by.

**Does not touch.** Any drawn component. The sheet's store, memory and views, beyond §15's wiring. `R/sheet/`.

**Proves.** B.a, on the wire: a paired tab at `/tasks` is answered the seeded store's snapshot; a tab that never paired, sent to `/tasks/t7`, shows the pairing screen and holds that path after pairing. B.b: after the spec replaces the store, a read whose `seq` is the new one is answered within two seconds, with no reload. B.g: after the spec changes the asker's state in the stand-in's targets and leaves the store alone, a read that says `stopped` is answered within five seconds, and `tasks/state.json` is byte for byte what it was. B.d, by a browser from a second origin (the page's name on another port, and `localhost`): the stranger's read, its act and its preflight are 401, 403 and 405 on the wire, and the store's bytes do not move. B.f, in `memory.ts`'s tests: `press` builds a `done` and a `decline` with the revision of the task it was given; `answered` on `stale` drops the pending act and keeps the note. And: a tab on a sheet or the overview makes no board request in six seconds; a hidden tab makes none; no board request leaves a tab whose connection is not proven; an answer older than one already applied is dropped; `again` returns the same line with the same key, and a press after a verdict mints a new one; against a daemon whose switch is off, a paired tab is sent no `board` message, its store reads `on: false` and it makes no board request; `pathOf(placeOf(p))` is `p` for both addresses.

**Gate.** Class 1a; `e2e:sheet-page`.

### M4 — The board drawn: the list and the card

**Blocked by** the look: the owner's answers and the frames, which the composite's writer hands this milestone's executor and the controller writes into "The look" first. Nothing of the look is taken from anywhere else.

**At its end.** The board at `/tasks` is the look's: the open tasks in the command's order, each row with D8's facts; an opened task with its body as Markdown, its comments and the human's acts in order, the asker's state in words, and the three acts. The components are the portable ones of §13, and desk-web's own test project renders them.

**Touches.** `src/renderer/src/task-board/` (`TaskMarkdown.tsx`, `TaskCard.tsx`, `TaskList.tsx`, `copy.ts`, `index.ts`, their tests); `apps/sheet-page/src/board/BoardView.tsx`, `apps/sheet-page/src/frame/` and `copy.ts` (the bar and the page's own strings on the board), `apps/sheet-page/src/styles/app.css` (the `@source` line); `apps/sheet-page/e2e/` (the board's specs; the pictures' spec gains the board's screens); `apps/desk-web/src/task-board-import.test.tsx` (new); `test/one-locale.test.ts` if the new directory is not already under a path it holds.

**Interfaces.** Exposes §13's components. Consumes §7, §12, §13's logic.

**Decisions.** P14, P16, P17, and the look. What the door's rules fix, whatever the look: Decline cannot be pressed until a reason is typed, and whitespace is a reason, as the door reads it; a note, a reason and a comment are held to 10,000 code points; the card draws the verdict the door gave and never one of its own; text an agent wrote (a title, an alias, an agent's name, sminos's `why`) is drawn as text.

**Does not touch.** `R/sheet/`, the transcript's Markdown, the sheet's views. The service and the routes, but for a fault this milestone finds, fixed where it lives and reported.

**Proves.** In the browser suite, over the stand-in. B.a: the rows are the snapshot's tasks in `boardOrder`, each with its title, its project's name where the snapshot carries `project_name` and no project where it does not, its asker, the asker's state, its due date and "Updated" where the reader says so. B.b: a task added by a replace of the store is drawn within two seconds with no reload. B.c: Done with a typed note hands the door exactly one line, `done`, with the card's task and revision, the note as `text`, a fresh UUID and `wake: null`; the card then draws the verdict's `told`. B.e: an `https` link is an anchor with its host drawn beside it; a `mailto:`, a `javascript:` and a path link are `[data-link-refused]` with no `href`; raw HTML in a body is text, and an image with a remote address loads nothing. B.f: on the pin's `done-stale` step the card draws the task's new text and says the task changed, and the typed note is still there. B.g: the row and the open card read stopped within five seconds of the stand-in's target changing, the store's bytes unchanged. B.h: for a stopped asker the switch is offered, and moved it sends `wake: true` or `false`; it is offered too for a MAWS-run asker whose process is gone; for a running or an ended asker there is none. B.i: after an `act` the stand-in was told to fail, the act is offered again and the second line carries the first's key. And: Decline is unavailable with no reason; `seen` is sent once when an Updated task is opened and not when one that is not Updated is; a comment leaves the task open and is drawn in its history; a task that closed elsewhere while its card is open is drawn from `show --json`; an empty board and each unreadable board draw their words; a board that is `unavailable` says so and returns by itself.

**Gate.** Class 1a; `e2e:sheet-page`; on the landing's head, also `e2e:desk-web`, `e2e:lane-a` and `e2e:supervisor-daemon`, unchanged and green.

### M5 — Live on the Mac runner with a real terminal session; the default turned on

**At its end.** The composite's acceptance for this child is seen with a real terminal session, a real model and the real `sminos`, on the project's Mac runner. `TASK_BOARD_DEFAULT_ON` is true, set after the live steps passed: from this landing on, the default daemon serves the board and registers it, and a terminal's line names it. Pictures of the built board are with the composite's writer. What was accepted as a limit is in the tracker.

**Touches.** `apps/sheet-page/e2e/board-live.rig.ts` and its config `apps/sheet-page/board-live.config.ts` (new; the config is its whole selection, so no gate runs it), built on the sheet's live support (`e2e/live.ts`, `e2e/observe.ts`); `test/support/sminos-board-barrier.sh`; `src/mawsd/sheet-page/board.ts` (the constant, and its test); `docs/tech-debt-tracker.md`; this document's Progress and Outcomes.

**Decisions.**

- The run uses a scratch home, a scratch sminos home, a scratch project and a private `mawsd` on a port of its own, never the runner's own daemon or home, as the sheet's live run did. `sminos` is a doperpowers checkout at `eacd61e2f` or later on `main`, named to MAWS by `MAWS_SMINOS_CLI` and to the session by `--plugin-dir`. The model's credentials are the runner's, as the sheet's run had them; none is named in the repository.
- A stale verdict is not left to timing: the daemon is started with the barrier in front of the real command.
- A refusal is read as one only while the daemon is known to answer: the strangers' step follows a paired request that got its 200 from the same daemon.
- The constant is turned on in the landing's last commit, after the steps passed and after the composite's writer has said the built board's pictures stand (the owner's eye is theirs to ask). If a live step fails and is not fixed, the landing closes with the constant false.
- Limits logged in `docs/tech-debt-tracker.md`, one row each: the registration says the board is reachable, not that MAWS can run `sminos` or that the spine will load; nothing of the board is kept across a reload, so an unsent note is lost and a comment can be doubled; the board on another profile's `mawsd` is reached only under the switch; and whatever the run finds.

**Does not touch.** Anything a milestone before it built, but for a fault the live run finds, fixed where it lives and reported. `SHEET_PAGE_DEFAULT_ON` and every setting of any session.

**Proves.** B.a to B.k, by the steps quoted under Concrete Steps, in addition to the gates of M1 to M4 on the landing's head.

**Gate.** Class 1a and `e2e:sheet-page` on the landing's head; the live steps on the Mac runner.

## Concrete Steps

A gate tests the committed head. All commands are run from the worktree's root; nothing here builds or runs the product on the owner's MacBook. The transcripts are what the milestones' tests pin; the executor corrects this section to what was built.

**The pin (M1).** From a doperpowers checkout that holds the merge commit:

    mkdir -p test/fixtures/task-board/set
    git -C <doperpowers> archive eacd61e2f9b433b0514a9d9921fe2ba0e626444c sminos/types/tasks | tar -x --strip-components=3 -C test/fixtures/task-board/set
    # then the pin's own test recomputes ff5b8778ac992841ad77f318c96956a8fdcf48e2b1094a229bb75e54f6b8b536

**The gates.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a              # M1
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page          # M2, M3, M4
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page,e2e:desk-web,e2e:lane-a,e2e:supervisor-daemon     # landing B2a's head
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page          # landing B2b's head

A red `e2e:lane-a` or `e2e:supervisor-daemon` on the macOS lane is taken to CI-opt before anything is changed for it (MAWS #891).

**What M2's refusals look like**, as the process-level suite's client sends them and as M5 sends them with `curl` at the live daemon (`P` resolves the name to loopback; `O` is the page's Origin; `A` a paired credential's header):

    GET  /api/tasks            with A                          200  {"ok":true,"board":{"v":1,"seq":…,"tasks":[…]}}
    GET  /api/tasks            with no credential              401
    GET  /api/tasks            Host: 127.0.0.1:<port>          421
    GET  /api/tasks            with A, Origin of another port  403
    POST /api/tasks/act        with A, no Origin               403
    POST /api/tasks/act        with A and O, {"lines":[<a pinned comment line>]}    200  {"ok":true,"verdicts":[{"v":1,"key":…,"act":"comment","verdict":"applied",…}]}
    the same request again                                     200  the same verdict; the store as it was after the first
    POST /api/tasks/act        with A and O, a `shown` line    200  {"ok":false,"why":"refused",…}; no command ran
    GET  /tasks/t7             no credential                   200  the shell
    cat <sminos home>/tasks/surfaces/*.json                    {"v":1,"name":"mawsd-…","pid":…,"url":"http://sheet.localhost:<port>/tasks","reach":"local","heartbeatAt":"…"}

**M5.** On the Mac runner, with the tree built from the landing's head and `<doperpowers>` the checkout M5 names. The rig drives the browser steps in Playwright's Chromium and the terminal in a tmux server of its own, from scratch directories, and leaves one picture or text file and one line of evidence a step in a new directory outside the checkout. `D` is the daemon: a private `mawsd` with `MAWS_SHEET_PAGE=1`, `MAWS_TASK_BOARD=1`, a port of its own and `MAWS_SMINOS_CLI` naming the barrier in front of `<doperpowers>/sminos/bin/sminos`. Each step asserts what the store, the transcript, the terminal and the page show.

1. `D` starts; `mawsd status --json` reads `listening`. `<sminos home>/tasks/surfaces/` holds one file whose `url` is the board's address and whose `reach` is `local` (B.k).
2. A terminal session in the scratch project, the sminos plugin loaded from `<doperpowers>` with function hooks on, is asked to run in one Bash call the composite's A1 (`task assign-human`, or `sminos task assign` where the `task` plugin is not loaded: `--class blocking --title "Log in to the console" …` with a body that holds an `https` link, a `mailto:` link and the sentence that says when it is done, and `--class needed --due <date> --title "Rotate the key"`). Both print an id. The terminal's line reads `2 tasks for the human (1 blocking) · http://sheet.localhost:<port>/tasks`, and `sminos task status --session <session> --json` names the same address: the command's own reader took the registration (B.k).
3. That address in a browser context that never paired: the pairing screen. `mawsd sheet pair`, the code typed: the board, at the same address. It lists the two tasks, the blocking one first, each row with what `sminos task list` prints for it (the title, the project's name, the asker's alias, `running`, the due date) (B.a). The project's name needs a sminos that carries `project_name`: with an older one the step is run, its row draws no project, and the run is not the landing's run of record until the set's next version is the pin. The blocking task opened: its body's web link shows its host, and the `mailto:` link is text (B.e).
4. The agent is asked to run `task revise` on the needed task with a new title. The row reads the new title and "Updated" within two seconds, timed by the rig from the command's return, with no reload (B.b). The task opened: "Updated" goes, and `sminos task list` no longer prints it for that task.
5. **The strangers, while the daemon is known to answer** (B.d). A credential paired by `curl` reads `/api/tasks` with 200. Then the lines above read 401, 421, 403 and 403. Then the second origin's page, opened in the paired browser, tries the board's read and act: on the wire the read is 401 and the act 403, and `tasks/state.json` is what it was.
6. With the barrier's file absent: a comment typed on the blocking task and sent (held). The same line is sent again by `curl` under the key the rig read from the held request. The barrier's file is made: both answers are the same `applied` verdict, and `sminos task show` prints one comment (B.i).
7. The barrier's file removed. Done pressed on the needed task (held); the agent is asked to `task revise` its body; the file made: the card draws the new body and says the task changed since it was read, and the task is still open (B.f).
8. The terminal is closed. Within five seconds, timed by the rig from the process's exit, the blocking task's row and its open card read stopped and to be woken; `tasks/state.json` is byte for byte what it was before the terminal closed (B.g). The card offers the wake choice, at its default for a blocking task (B.h).
9. `D` is restarted with `CLAUDE_CODE_SESSION_ID` set to a stand-in id in its environment; the tab returns by itself. Done on the blocking task with the note "logged in with account B", the wake choice untouched. The card draws a verdict whose `told` is `wake` (B.j: the door applied it). Then A4's effects, each seen (B.c): `sminos list` shows the session running in the background; its transcript's first message is the notice `[tasks v1] The human marked t<n> done, a task you assigned. Read it: sminos task show t<n>`, and its start context names the same act, neither with a title; `sminos task show t<n>`, run in the session, prints the note; `sminos task show t<n> --json` shows the outcome's `send` as `sent`, how `notice`, not for the live alone, and its `shown` naming the session; `sminos chat` for the project holds one `tasks` notice and not the note. By hand beside it: `CLAUDE_CODE_SESSION_ID=<the stand-in id> sminos task done t<m>` exits 3.
10. **Last, since it ends the daemon.** `D` stopped with SIGTERM: the registration is gone, and `sminos task status --session <session> --json` answers `"board": null`. `D` started: the file is back and the command names the address again. `D` killed with SIGKILL: the file stands, and the command answers `"board": null` at once, its pid no longer running (B.k).
11. The rig's pictures of the board's screens, copied off the runner outside the repository, to the composite's writer.
12. Once the steps passed and the pictures stand: `TASK_BOARD_DEFAULT_ON` set true with its test, and the landing's gate on that commit.

If step 9's session does not start in the background on the runner, the run stops there and is reported: A4's effect is seen, not inferred from the verdict.

## Outcomes & Retrospective

Pending: written when the child closes.

## For the composite's writer

Each entry is a sentence of the composite this child's work makes false or incomplete, with the replacement proposed.

1. **B2's Status and Edges, and the Tracking Map's row.** Its external edges are met: the sheet's C4 is landed whole (MAWS #886, #894) and C3's first landing with it (#879). Proposed: the edges read as met, and the row names the document: "its execution document is `docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md` in MAWS, on the branch `task-board-b2`"; whether it reads dispatched is the writer's to say.
2. **D8, "each row its title, project, asker and the asker's state", against X3.** The reader's JSON names a task's project by its id, on the task and on its target; the name the command's text form prints is not in it, and a surface that reads only through the reader cannot draw it. Taken by the composite's writer (2026-11-28): `project_name` beside `project`, on the task and on its target, in sminos and in a new version of the set. B2 is written against it (P16) and needs from the writer the sminos release that prints it and the set's new version with its digest, before M5's run of record; M1 to M4 do not wait on it. The entry leaves this list when the pin moves to that version.
3. **B2's Acceptance, "shows as stopped within five seconds", against X3's "the reader's own interval (five seconds while a board shows)".** An interval of five seconds and a read's own time cannot meet a bound of five seconds seen on the page. B2 reads every four (P8). Proposed for X3: "(at most five seconds while a board shows)".
4. **D5, "MAWS-run, its process gone … MAWS brings the session up when the act asked for a wake (B3)", as a card reads it before B3 lands.** B2's card offers the wake choice for such an asker and draws the door's `told: "maws"`; until B3 nothing brings the session up. Proposed for B2's section: "for a MAWS-run asker whose process is gone the card says the session is told at its next start; that MAWS brings it up is true from B3's landing, which changes the card's words."
5. **Cross-Child Contracts name no contract for the board's components**, which B3 and B4 import. Proposed: "X8 — The board's components. `src/shared/task-board/` and `src/renderer/src/task-board/` (through its `index.ts`) in MAWS: the model held to X1, the board's order, the door's lines, the card and the list, the surface's host and memory. Owner B2; consumers B3 and B4, which import them as they stand. B3 also calls the service B2 puts on the spine (`SpineRoot.taskBoard`) and adds the wire over it."
6. **The Ordering map and B3's Edges.** With the components and the service B2's, B3 is blocked by B2's first landing. Proposed for B3's Edges: "blocked-by: … B2 (its first landing: the components and the service)", and the map's B3 line drawn after B2.
7. **D8, "The local page: `mawsd`'s page server carries the board as a page of its own under the sheet page's origin, pairing and four rules".** Proposed to add: "at `/tasks`, a task at `/tasks/<id>`, in the sheet page's own bundle; served and registered by default from B2's second landing, before it only under `MAWS_TASK_BOARD=1`, and turned off in any `mawsd` by `MAWS_TASK_BOARD=0`."
8. **X4, "exists while the server runs" (B2's Acceptance).** As built it is written while the page server listens and the board is on, and removed at a clean stop. It says the board is reachable, not that MAWS can run `sminos` there (a `sminos` installed for one project only is never run by MAWS: C3's S2) or that the spine will load; the page says which when opened. Proposed for X4: "It says a surface is reachable, not that it can read the board."
9. **B2's advisory inheritance, "it reads again when the file's `seq` moves".** The page server never opens the file, so it does not know `seq` until a read: it watches the file's stamp (P7). Proposed: "when the store's file is replaced".
10. **D3, "a read-only list of what was closed".** No surface is named for it. B2 draws none (P17); the look may ask for one.
11. **D4, `shown`.** The door takes a `shown` from any caller that is no session. B2's routes refuse one from a browser (P10). Proposed for X2: "A surface that draws the board for a human sends no `shown`; it is a deliverer's."
