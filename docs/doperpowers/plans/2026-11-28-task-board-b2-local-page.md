# Task Board, B2 — the board on the local page: execution (2026-11-28)

> **Composite:** `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child **B2** (The board on the local page). **Parent pin:** doperpowers `52f0e6ac2` (the composite with B1 closed, R17 ruled and the published set at version 2). The child's section in the composite ("### B2: …") is its spec. D4, D8 and D9 are its design, D4's one door and D5's content rule binding; X4 is the contract it writes, X1 to X3 the ones it consumes. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design. **Ticket:** MAWS board #905 (B3's is #906).
>
> **Written against:** MAWS master `d99055aae`, where the sheet's local page (the question sheet's C4) is landed whole (#886, #894) on C3's first landing (#879), and whose facts below were read. doperpowers `main`: the composite; B1's execution document `docs/doperpowers/plans/2026-11-27-task-board-b1.md`, §1 to §3; the Task Board's published set as merged at `5b735a282b97ee854c741fd8b587134eace4a4e3` (pull request #674; sminos 1.67.0; set version 3; digest `f0a07977a14eacb0926c57f720d1960c5701238b0f7bba61fad87a96f38b12e3`). The set moves again: M1 pins whichever version is current when it starts (P16).
>
> **Read before M1:** in doperpowers, the composite's Terms, D4, D5 (its table "When a notice is sent" and the paragraph on what a card shows of the target), D8, D9 and X1 to X4; B1's document, §1 to §3; the set's `README.md`. Here, the sheet page's execution document `docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md` (its Constraints, T1 to T29 and §J to §Q: B2's routes are served by that page server and stand behind its checks), and C3's `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md` (S2 and §E: how MAWS finds and runs `sminos`; §G: what makes a component portable).

After this child, a terminal user completes a task for the human in a browser. The terminal's line above the prompt reads `2 tasks for the human (1 blocking) · http://sheet.localhost:47590/tasks`. That link, in a browser paired as the sheet's page is, shows the machine's board: every open task of every session, the blocking ones first, each with who asked and whether that session is running, stopped or ended. A task reads like a ticket: its body as Markdown, its comments. The human comments, declines with a reason, or marks it done with a note, and chooses whether a stopped asker is woken. The board follows the store as agents assign and revise, and follows the askers as their sessions stop, with no reload. What the human did reaches the asker exactly as `sminos task done` would have sent it, because the page does nothing but hand the same line to the same door.

Nothing in use today changes. The board is a place of the page the default `mawsd` already serves; until this child's last milestone has seen it work with a real terminal session, it is served and registered only by a `mawsd` started with a switch (P3), so a terminal's line goes on naming `sminos task list`.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-28) This document written against the composite at doperpowers `52f0e6ac2`, MAWS master `d99055aae` and the set at version 2; the sheet page's holder's account of how a board fits the page server taken as binding input (§15).
- [x] (2026-11-28) The document's adversarial review: eight findings, all taken (an address that wrote `seen`, the woken session's plugin in the live run, a press on a card older than its connection, act lines parsed before the door read them, a replay that could not show a retry, the handler's switch and home taken by value, and two of M5's steps), and one limit shipped with (P22). The holder accepted H1 to H5, each with a condition (§15).
- [x] (2026-11-29) The re-review, the document's last round: four findings, all taken (a wake stored for a MAWS-run asker the card said would not be woken, a notice count read through a window that hides the notices, the woken session left out of the run's teardown, the shell's type among the data routes'). The milestones' task reviews take it from here.
- [x] (2026-11-29) The look: the board drawn as seven frames by the composite's writer and put to the owner, who took the recommended option at each of the four questions; the answers and what the drawing settled are "The look" (K1 to K18).
- [x] (2026-11-29) The reader's `project_name`: published in the set's version 3 (doperpowers #674, sminos 1.67.0), which is this document's pin. Version 4 brings the two door fixtures with an explicit `wake` (the last section, entry 14).
- [x] (2026-11-29) B3's execution document (`docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md`, branch `task-board-b3`) asks seven things of this child, RB1 to RB7; all are taken, as this document's own interfaces (§7, §8, §11 to §14).
- [x] (2026-11-29) M1 — The pin, the model, the board's service. Reviewed clean after one fix round (a line that threw instead of being refused, a deadline that did not bound finding the command, a replay that took a changed wake, `examples/state.json` unheld). Gate runs 46223250335 (with `e2e:lane-a`) and 46225689146 on the fix; `e2e:lane-a` runs again on the landing's head.
- [x] (2026-11-29) M2 — The board through the page server, and the registration (X4). Reviewed clean after two fix rounds (the switch first asked in `bind()`, holding the sheet's bind, then after the home's discovery; the board's removal outside stop()'s bound; the registrations' confinement copied, which became H6 with the holder's yes, and H6's first form changing the sheet's removal outcomes). Gate run 46231321016 on the last fix.
- [ ] M3 — The page's place for the board: its reads, its acts, its memory.
- [ ] M4 — The board drawn: the list and the card.
- [ ] Landing B2a (M1 to M4): everything a gate can prove; the board served only under its switch.
- [ ] M5 — Live on the Mac runner with a real terminal session; the default turned on.
- [ ] Landing B2b (M5).

## Words this document adds

The composite's Terms define task, the board, asker, thread, target, outcome, notice, the start line, the door, surface and wake. B1's document adds the store's steps and the published set. The sheet page's document adds the page server, the bundle, the page's origin, the shell, the three checks, a paired browser, the live connection and the proof, the default daemon and the rig; each keeps that meaning here. Added:

- **The board's service** is the part of the spine that runs the `sminos task` commands for MAWS (`src/services/task-board/`): the reader's two and the door.
- **The snapshot** is one answer of `sminos task list --json`: the open tasks, each with its target as computed at that read, and the store's `seq`.
- **The stamp** is the store file's identity as `stat` gives it (inode, size, modification time), or the fact that it is not there. It moves at every replace of `tasks/state.json`. It is read by one function, `boardStamp` (§8), and whoever reads it never opens the file.
- **The board's switch** is `MAWS_TASK_BOARD` and the constant behind it (P3). The board is **on** in a `mawsd` that serves the page and whose switch says so.
- **The board's registration** is the file of the composite's X4, `<sminos home>/tasks/surfaces/<name>.json`.
- **The stand-in** is the test's `sminos` for the board's verbs (`test/support/fake-sminos-board.mjs`, §14). **The barrier** is a wrapper in front of the real command that holds an act until a file exists.
- **The look** is the appearance of the board's own screens, settled by the owner on a drawn example ("The look"). **The frames** are that example's seven pictures, kept outside the repository.
- **The holder** is the session that owns the sheet page's server and page (`src/mawsd/sheet-page/`, `apps/sheet-page/`) and the sheet's live work.

Interface sections are numbered §7 to §15, on from B1's §1 to §6, so a number names one place across the unit's documents. Decisions are P1 to P22 (the composite's are R, D, X and U; the sheet page's are T; C3's are S); the look's settlements are K1 to K18 (C3's are L, the sheet page's F). `R/` is `src/renderer/src/`.

## Verification

- This document: one read by `doperpowers:adversarial-reviewer`, routed by the composite's writer, before M1.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 (the model and the service every later milestone reads) and M2 (the routes, which stand behind the three checks) are reviewed before anything consumes them.
- The branch: doperpowers:review-code at **high** for landing B2a. The composite's Verification gives the reason: B2's routes are served by the sheet's page server, a door into every session on the machine, and the act route is the first on it that can wake a session. Landing B2b is one constant, a rig and what the live run found: reviewed at the rung its diff warrants, and at high again if it changed anything under `src/mawsd/sheet-page/`.
- The look: the owner's eye, on the drawn example (asked 2026-11-29) and on pictures of the built board at M5. No review by an agent stands in for it.

## How it lands

Two landings, each one pull request from the branch `task-board-b2` (P20): B2a holds M1 to M4, B2b holds M5.

1. The landing's gates run green on its head (Concrete Steps), and its branch review is clean at the rung Verification names.
2. **The holder reads the diff of `checks.ts`, `handler.ts`, `serve.ts`, `registration.ts` and the new `confined-file.ts`** in B2a's pull request, which holds M2 and M3, before anything is handed over: those are the page server's own logic, and §15's conditions are theirs to see kept. What the holder asks is fixed on the branch and the gates run again.
3. The hand-over to MAWS's master-landing-architect is one line: `Ready to merge: #<pr> (board #905), task-board-b2 at <sha>, holding master <sha>. Runs green: …`, each run named with its id. The architect merges; this branch merges nothing itself.
4. Where master moved under the branch, the branch takes master and the gates run again on the merge. Two collisions are known. `serve.ts`'s `heartbeat()` and `stop()` are also edited by the sheet's C6.4 (MAWS #902, not started), which adds a `reach: remote` registration for the sheet: whoever lands second rebases onto the other's edit, keeping §10's order. And the wire's numbers, should B2 come to need one (the constraints below).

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
- **Landing goes through MAWS's master-landing-architect**, by the steps and the hand-over line of "How it lands".
- **Another holder's live work is not touched**: `src/renderer/src/sheet/`, `src/services/sheet/`, `src/shared/sheet/`, `src/endpoint/`, `src/engine-host/`, `src/services/sessions/`. B2 imports from the first three as they stand (§8, §13) and edits none of the six. A change B2 needs there is a request to the holder, added to §15 by the controller before any code depends on it.
- **The sheet page's server and page are the holder's code** (`src/mawsd/sheet-page/`, `apps/sheet-page/`). B2 adds files there and wires them at the points §15 lists, which the holder accepted, each under a condition written where it binds; it renames nothing (`sheet-page`, `sheet-page.json`, `MAWS_SHEET_PAGE` and the daemon's status fields are on the wire and in the owner's settings) and edits `registration.ts` only as H6 says. An edit to existing logic beyond §15's list is a new request to the holder, and the holder reads what was done to `checks.ts`, `handler.ts` and `serve.ts` before the landing ("How it lands").
- **The wire does not move** (P18). If a milestone finds it must (a status field, an event), `WIRE_MINOR` 66 to 67 and RL2 18 to 19 are taken by the holder's branches: whoever lands second renumbers, and the hand-over line says which number this branch holds.
- **Both repositories are public.** No file, test, fixture, document, commit message or pull request carries a hostname, an address, an account, a path under anyone's home, a secret's name or value, or the version of software installed on the owner's machines. Fixtures use the set's own stand-in ids and invented text. Pictures of the built board are kept outside the repository.
- Light theme is the default and components use tokens only (`test/support/tokens-guard.test.ts` walks `R/` and `apps/sheet-page/src/`). Shapes and colours are today's. Copy lives in a `copy.ts` beside its module under the word cut's rules (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`). Charter D-1 (the engine is unmodified) and board ticket 711 (no user-role message carries an agent's text) bind as rules not to start: nothing here touches the engine or sends a message.

**Facts of the code**, each read at the pins above.

- **The page server's routes are a closed set.** `routeOf` in `src/mawsd/sheet-page/checks.ts` turns a method and a path into a `Route`; any other path under `/api/` is 404. `admit` runs the count of headers, the Host, the route and its method, the Origin and the credential, in that order, before anything else of a request is read. The shell is answered for `/` and anything under `/s/`, the same bytes whatever was asked.
- **The sibling pattern is `sheet-routes.ts`**: it receives a request only after `handler.ts` checked it and its credential; it takes a hold on the daemon for each answer; it asks `paired()` again just before a mutation, because a body can finish after an unpair; a spine that cannot be had is 503 with its reason.
- **One bundle, one origin.** `static.ts` serves the one build directory of `apps/sheet-page`, and the pairing credential belongs to the origin. The page's code is in its first load: a module that failed to load stays failed for a tab's life, and a lazy chunk passes the chunk gate (T28).
- **The live connection** opens with the tab's hello, the server's proof and the tab's credential; then the server sends a snapshot and one message a change. After `paired` the server closes with 1008 on any message of the tab's but `{ "t": "list" }`. The page's client, in the step after it sent its credential, gives the connection up on any message but `paired`; from then on it ignores a message whose `t` it does not know, so a tab left open from an older build is not disturbed by a new kind. Each connection keeps the sheet's snapshot state (`ready`, `held`, `told`, `quiet`) and when the tab was last heard, which its silence deadline reads. At most 32 are open (`LIVE_MAX`).
- **Another site can send a paired tab to any address of the page** (the sheet page's threat table): a link, a redirect, a `window.open`. The sheet's page answers that with T20: an address opens a place and can do nothing more.
- **The handler is a chunk loaded at the first request or pairing command**, never at the daemon's start. The heartbeat is not in it: `serve.ts`, on the run path, writes the sheet's registration at each tick of its own timer while the state is `listening`, and removes it at a clean stop if it still names the process.
- **How MAWS runs `sminos`** (C3's S2). `locateSminos` (`src/services/sheet/locate.ts`) takes the executable `MAWS_SMINOS_CLI` names, else the `bin/sminos` of a user-scope, enabled installation of the plugin; under a test runner the variable alone. It proves a command once by `sminos sheet show` on a session with no sheet (exit 3). The command runs with the login shell's environment and `SMINOS_HOME` set (`SminosCli.env`); `runSminos` (`src/services/sheet/door.ts`) bounds its output at 4 MiB. **The login shell is captured from the daemon's own environment**, so a `mawsd` started from a session's shell hands `CLAUDE_CODE_SESSION_ID` on through that capture as well as through its own.
- **The variables a child of MAWS must never inherit** are one list, `PARENT_SESSION_VARIABLES` in `src/shared/host/session-variables.ts`; `CLAUDE_CODE_SESSION_ID` is its first.
- **The sheet's service is the spine's** (`createSheetService` in `src/services/spine-root.ts`, exposed as `SpineRoot.sheet`), reached from the page server in process through `sheetsOf` (`src/mawsd/sheet-page/sheets.ts`), which loads a cold spine and turns one that cannot be had into `SheetsUnavailable`.
- **The command's side** (doperpowers, `sminos/skills/sminos/scripts/sminos_tasks.py`). A reader computes each target at the read from the engine's own records of which process holds which session, so it needs the environment the person's terminal has. With no store, `list --json` prints `{"v":1,"seq":0,"tasks":[]}`; a store that cannot be read is exit 1; `show` of an id the store does not hold is exit 3. "No store" is judged by `tasks/state.json` alone, and the command makes `tasks/` itself with mode 0700 and tolerates one that exists, so a `tasks/` that holds only `surfaces/` is still no store. A step sweeps `.tmp-*` files in `tasks/` and not under `tasks/surfaces/`. `board_of` reads `tasks/surfaces/*.json` by the sheet's reader's rule: the surface named `mawsd` first, then by name; alive while the heartbeat is at most 30 s old and the pid runs; a `local` one does not suit a session under SSH. A `sminos` older than the Task Board has no `task` verb, which its argument parser answers with its usage and exit 2 (read in the parser, not run).
- **What the reader's JSON carries of who asked, and what it does not.** A task's `project` and its target's `project` are sminos project ids, and beside each the reader gives `project_name`, the name the command's text form prints, null where sminos knows none (the set's version 3; a sminos before 1.67.0 gives no such field). The asker is named by the alias it had when it assigned (`askers[0].alias`), null for a session sminos has no name for; no session's title is given. A target's state is one of `running`, `stopped`, `ended`, `gone` and `unknown`: the reader knows no idle.
- **The sheet's Markdown** (`SheetMarkdown`, `R/sheet/`) draws a web link's address in a tip and needs a `SheetHost` and the question's references. Its policy is the exported function `sheetLinkAction(url, references)`: an `http` or `https` link is followed through the host, and with no references every other link is refused. It is built on the transcript's `Markdown` (`R/transcript/view/markdown/Markdown`) through that component's `link` seam.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section. Shapes and constants are in §7 to §14.

**Where the board lives.**

- **P1 · The board is a place of the sheet's page, not a second app.** The composite's "a page of its own" is read as addresses and a view of its own: one bundle and one origin serve both, since the pairing belongs to the origin and a second bundle would be a second thing to prove, ship and gate. The owner's R8 (the board apart from the sheet) is kept by the place: no screen shows questions and tasks together.
- **P2 · The addresses are `/tasks` and `/tasks/<id>`.** `/tasks` is the board; `/tasks/<id>` is the board with that task chosen: its card beside the list, or in the list's place on a narrow page (K1). The page reads its path alone (T20), so no query or fragment opens anything. **An address opens and never writes**: arriving at `/tasks/<id>`, by a load, a link or the browser's history, sends the door nothing, since another site can bring a paired tab there (P13). Both paths are free in the page server, as its holder confirmed. X4's `url` is `http://sheet.localhost:<port>/tasks`, with no trailing slash. The path's word is the one the terminal's line uses ("2 tasks for the human"). In code the board is named `task-board`, `taskBoard` and `board`, never `tasks`, because the engine's background tasks already hold `task.*` and `tasks.*` on the wire.
- **P3 · The board is served under a switch until M5 has seen it work.** `MAWS_TASK_BOARD=1` turns it on and `MAWS_TASK_BOARD=0` off, in a `mawsd` that serves the page; with neither, the constant `TASK_BOARD_DEFAULT_ON` decides, false until M5 sets it true after its live steps pass. The switch is one for the machine: it lives where the spine can read it too (§11), so the app's board, B3's, is on exactly where the page's is. The variable is read from `mawsd`'s environment and then from the login shell's, which a serving daemon has captured. Off means: the board's routes answer 404, the shell at `/tasks` among them; no `board` message is sent; no registration is written. The reason is the registration: B1's line above the prompt shows a live surface's address in place of `sminos task list`, so a board registered before it is drawn and seen working would replace a command that works with a link that does not. The switch also lets each landing merge with the default daemon unchanged. One limit is the sheet's switch's own and is logged as that one is (`docs/tech-debt-tracker.md`): a `MAWS_TASK_BOARD=0` set only in the login shell is missed on a start whose capture of that shell fails, when the daemon reads its own environment alone.

**How the page reads and writes.**

- **P4 · The reader and the door are a service on the spine, `SpineRoot.taskBoard`, reached from the page server in process**, as C3's is. Not in the page server's chunk: the locator and its reading of the engine's settings are the services library's, and a second copy of them in `mawsd`'s chunk would be a second bundle path for code the holder owns. Not over the wire: B2 adds no command (P18), and B3, which gives the app its board, adds the wire on this same service. The cost is the sheet's own: when the spine cannot be had (refused, yielded to an older app), the board says so and comes back with it.
- **P5 · MAWS finds the command with C3's locator, as it stands**, with a proof cache of the board's own. A `sminos` that knows the Task Board knows the sheet, so the sheet's probe proves the launcher; whether it knows the `task` verbs is read from the first read's exit (2: an installed sminos older than the Task Board). Nothing is located or run before a board is asked for.
- **P6 · Every command of the board runs without the parent session's variables.** The service removes every name of `PARENT_SESSION_VARIABLES` from the login shell's environment before it hands that environment to the locator, so the command the locator returns carries none of them, for the probe and the two readers as for the door. The composite asks for `CLAUDE_CODE_SESSION_ID`; the whole list is the repository's rule for a child MAWS starts, and one list cannot drift.
- **P7 · The page server polls the store's stamp; it sets no file watch.** While a paired live connection is open and the board is on, `boardStamp`, a `stat` of `tasks/state.json`, every 500 ms; a moved stamp is one `board` message to every paired connection. A poll, because a lost file event stalls a watch-only path (MAWS #891), and the acceptance's two seconds must not rest on one. The store is replaced whole at each change, so its inode moves with every one; two changes between two polls are seen as one move, which is all a tab needs, since it then reads the store as it is.
- **P8 · The tab is the reader's clock.** A tab reads the snapshot when it shows the board, at each `board` message, and every 4 s while the board is on screen and the tab is visible; a tab on a sheet reads nothing of the board. Four seconds and not X3's five, because the acceptance's bound is "within five seconds" seen on the page, and a read takes time (the last section, entry 3). There is no message from the tab to the server: what a tab shows is known in the tab, so the server keeps no account of it.
- **P9 · A read answers a caller only from a run started after the caller asked.** The service runs one `list` at a time; callers that arrive while one is out share the next run, not the one in flight. Without this, a tab told of a change would be handed the read that began before it.
- **P10 · The door is handed the tab's own lines, byte for byte, and only the four a board may send.** The act route's body is the door's input as the tab wrote it, one line an act, and the service forwards each line unchanged. It never forwards a line it parsed and wrote again: the door refuses an integer written as `2.0` or `2e0` and a text with a lone surrogate (the set's README), and a line that had been through a JavaScript object would reach it with those already erased. Before a line goes on, the service reads a copy of it: the line must be exactly the compact serialization of its own parse, which a fraction, an exponent, a repeated member or stray white space fails; its strings must be well formed; and it must be a `done`, a `decline`, a `comment` or a `seen` of the pin's shape. A `shown` is refused: it says a deliverer told a session of an outcome, which silences the start line for it, and a browser is no deliverer. A call with one line refused runs nothing.
- **P11 · An act's key is minted in the tab at the press and held in the tab until the act is answered.** No answer, `busy` or `failed`: the card offers the same line again, the same bytes under the same key, which the door makes the same act. A verdict ends it: after `stale` or `closed` a new press is a new act under a new key (the set's README). **Nothing of the board is stored in the browser**: a reload forgets an unanswered act and an unsent note. A `done` pressed again after a reload is answered `closed` if the first arrived, and only a comment can be doubled. Stored drafts were weighed: they would bring the sheet page's storage rules (T19's entries, its sweep and its eviction) into the board for a note that is usually one line.
- **P21 · A new press needs a card read on the connection that carries it.** Each connection's `paired` starts afresh: a task on screen is **current** once a read that carries it, started after that `paired`, has been applied, and every end of the connection makes it not current again. While the task a card shows is not current the card's three acts cannot be pressed and the page's host sends no new line, as the sheet's host sends nothing on a model that is not fresh. Without this a tab that was away while its asker stopped would offer Done on a card that still reads running, with no wake choice, and the door would resolve the wake by a default the human never saw. The revision a line names does not cover it: the asker's state moves with no write to the store. A line already pressed is offered again as it was pressed, whatever the card has become, since changing it would be another line under a used key.
- **P12 · The wake choice is a checkbox on the card, and the line carries what the box showed.** For an asker that is stopped and that this Mac would wake, the card draws "Wake <asker>" over its three acts, ticked on a blocking task and clear on any other (R5; the owner's fourth answer), and the line carries `wake: true` or `false` as the box stood at the press. So what the door is asked is what the human saw, even where the task's class moved after the card was drawn; a comment, which is never refused as stale, would otherwise take a default the card did not show. Where no box is drawn because there is nothing to choose, the line carries `null`: a running asker, a held wake, an ended asker, an unknown one, a session with no thread. A MAWS-run asker whose process is gone gets the same box only on a surface whose host says MAWS acts on such a wake (`wakesMawsSessions`, §13). That is the daemon's fact and moves at run time, so the page's host reads it from the board's last read (`wakesMaws`, §7), absent meaning no. Nothing this child builds sets it: B3's waker does, in the service, so the box appears on the page with no edit to the page. Until then the card draws its sentence without the box and **the line carries `wake: false`, never `null`**. The door resolves a `null` on a blocking task to a wake and stores it on the outcome, where `waiting --json` goes on offering it; B3, once landed, would start that session for an act made under a card that said "It reads what you did when it is next opened". An explicit `false` stores what the card said (the last section, entry 4). The rule is one pure function, `wakeChoice` (§13), so every surface draws and sends the same.
- **P13 · `seen` is sent for a deliberate act of the human's on the card, never for an address.** A task that reads `updated` is marked seen when the human opens it by pressing its row in the page, or, where the address opened it, at the first pointer press or key press inside that card; the line names the `seq` of the snapshot the card was drawn from, and goes once. Arriving at `/tasks/<id>` sends nothing and the card keeps its "Updated": a `seen` is a write to the store, and an address is something another site can make a paired tab follow (P2). It is not sent at every open either: the door keeps every line's verdict by its key for as long as the task is kept.

**What a card may draw.**

- **P14 · The board's Markdown is the transcript's, under the sheet's policy function, with a link of its own.** `TaskMarkdown` passes the transcript's `Markdown` a `link` component that asks `sheetLinkAction(url, [])`: a web link is an anchor followed through the host, and beside it the link's host is drawn as text; any other link is `<a aria-disabled="true" data-link-refused>` with no `href`. The host is `new URL(url).host`, the parser's ASCII form, so a look-alike name is drawn in its punycode and a `user@` prefix is never taken for the host; a link the parser refuses is drawn as its text. `SheetMarkdown` itself is not used: it shows the address in a tip only, and D8 asks for the host in plain sight.
- **P15 · The board has no body route.** A task carries no file and no image (the composite's Deferred), so the board's four data routes answer JSON alone and rule 4 has nothing to carry. Its fifth route is the page's own shell, the bundle's `index.html`, as at `/`.
- **P16 · A task's project is drawn from the reader's `project_name`, and MAWS finds no name itself.** The reader gives `project_name` beside `project`, on the task and on its target, from the set's version 3 (the composite's writer's change, on the board's drawn rows, which show the project's name and the asker's alias as `sminos task list` prints them). A row draws the task's own; where it is null, or absent because the installed sminos is older than the field, the row draws no project, never the id. So the model takes the field as optional and nullable in both places, though the set requires it: one build reads a sminos of either side of the change. No code of this child looks a project's name up by another road (a second reader beside X3). **The pin is the set's version that is current when M1 starts**: version 3 as this is written, version 4 once it is published with the two door fixtures that carry an explicit `wake` (§14). A later milestone that finds a newer version copies it again and moves the provenance's digest.
- **P17 · Closed tasks are the list's second tab, read-only.** They are `sminos task list --closed --json`, the tasks closed within their 30 days, read while that tab shows and again at each `board` message. A closed task's card draws what became of it and offers no act. The tab is the view's state and no address (T20: the path names the board and a task, nothing else); `/tasks/<id>` of a closed task shows it under that tab. A task that closes while its card is open stays on screen, read from `show --json`, so the human reads what the door answered. A chosen tag is the view's state in the same way.

**The registration, the wire, the tests, the landings.**

- **P18 · B2 changes nothing of the wire**: no command, no event, no field of `daemon.status`. The page server reaches the service in process, and the change signal is the page server's own poll.
- **P19 · `mawsd` writes the board's registration from `serve.ts`'s own timer, beside the sheet's**, so it needs nothing loaded and the chunk's lazy load stands as it is. `tasks/` and `tasks/surfaces/` are made 0700 when absent, in a home that exists; the command reads a `tasks/` without `state.json` as no store (the facts above). The registration says the board is reachable, not that MAWS can run `sminos` or that the spine will load; the page says which, when it is opened. In `serve.ts` the board's write and its removal come after the sheet's and cannot touch them (§10).
- **P20 · Two landings.** B2a is M1 to M4, each provable on GitHub Actions and none served without the switch; B2b is M5. M1 to M3 draw nothing and wait on no picture, so they are built whatever becomes of the frames. **The stand-in replays the pin and computes no verdict** (§14): D4's table has one implementation, the command's.
- **P22 · A board whose reader's answer passes 32 MiB reads as unreadable, and says why.** The command bounds no answer, and 500 open tasks with bodies near their limit in four-byte characters would pass the bound; no board anyone keeps will. The cap stays, so that one read cannot hold the daemon's memory without limit, and the limit is a row of `docs/tech-debt-tracker.md` (M1).

## The look

The composite fixes where each thing is and how it behaves; it does not fix appearance. This repository settles appearance for a new surface as the question sheet's children did: a drawn example goes to the owner with questions, and the answers are recorded verbatim. That is done.

**The drawn example** is one static page of seven frames at real size, in the app's light-theme tokens and today's shapes, with invented names and text. It is kept outside the repository with its generator by the composite's writer, who hands it to M4's executor with the milestone; nothing of it is copied in. The owner saw the frames and objected to none, so the drawn example is the look: where this document's words and a frame differ on spacing, emphasis or what recedes, the frame holds; where a rule below is later than the frames, the rule holds, and "What the frames do not show" lists each such place.

1. Where the board lives in the app (B3's).
2. The board in the app at 1200 px: a list of 340 px with the chosen task's card beside it in a column of at most 640 px, and the other arrangement that was weighed.
3. The list, whole: nine open tasks under their three headings; the Closed tab; nothing open; filtered by a tag; the notes for an act that came second.
4. One card in each state: open with a running asker; updated since seen; refused as stale; done; declined; withdrawn; acts that cannot be sent.
5. An asker that is not running, and the wake: stopped on a blocking task and on another; stopped with its wake held; a MAWS-run session that is not running; an asker that has ended.
6. How a session with an open blocking task is marked in the app (B3's).
7. The board on the local page: at 1280 px the list beside the card under the page's bar, the address naming the chosen task; at 480 px the list alone, and a task at its own address with the bar leading back.

Frames 2 to 5 are the shared components (§13) and frame 7 is this child's own. Frames 1 and 6 are B3's and bind nothing here.

**The owner's answers** (2026-11-29, on the drawn example), verbatim, each the recommended option:

1. Frame 6, how a session with an open blocking task shows it (its sidebar row, tab and Overview card): "The task mark replaces the glyph (Recommended)".
2. Frame 1, where the board lives: "A 'Tasks' row in the sidebar (Recommended)".
3. Frame 2, how the list and card are arranged: "List beside the card (Recommended)".
4. Frame 5, the wake choice for a stopped asker: "A checkbox on the card (Recommended)".

The first two are B3's alone: the app's mark and its sidebar row. The third and fourth are the shared components', and so the page's (K1, K9). What the drawing settled without a question, the owner having seen it and not objected, is in the same table.

**Settled**, each with the milestone it lands in. "M3" is the logic and the data a drawn thing needs; everything drawn is M4.

| | what is settled | by | lands in |
|---|---|---|---|
| K1 | **The list beside the card.** A list of 340 px and the chosen task's card beside it, in a column of at most 640 px. Below 900 px of the board's own width the list stands alone and a task opens in its place, at its own address on the page. | the owner (answer 3) | M4, `TaskBoard.tsx`; the address is P2's |
| K2 | **The list's head**: two tabs, "Open" with the count of open tasks, and "Closed". | the drawing | M4, `TaskList.tsx`; the closed read M1 and M2 (P17) |
| K3 | **The open list** is grouped under the class as its heading ("Blocking", "Needed", "Optional"), each with its count, in `boardOrder`; the Blocking heading carries the task mark in the warning tone. | the drawing | M4; the order M1 |
| K4 | **A row is two lines.** The id, the title, and "Updated". Then the project's name, the asker's alias, "from <subagent>" where a subagent asked, the asker's state in one word, and at the line's end the due date, in the warning tone once it has passed. A long title or second line is cut with an ellipsis. | the drawing | M4 |
| K5 | **Who and in what state.** An asker with no alias reads "session <the first 8 of its id>"; no session's title is drawn. The state is one of three words: "running", "stopped", "ended". A MAWS-run session that is gone, an `unknown` target and a `gone` one all read "stopped". | the drawing; `gone` by this document | M4 |
| K6 | **The closed tab** is read-only, newest first: the id and title, then what became of it ("Done by you", "Declined by you", "Withdrawn by its session"), the project, the asker, and the day. Under the rows: "A closed task is kept for 30 days." | the drawing | M4; the read M1, M2, M3 |
| K7 | **The card**, from its top: the id, the class (a blocking one in the warning tone), the due date, "Updated"; the title; "Asked by <alias>", "from <subagent>", the project, and the task's tags as chips; the body as Markdown with each web link's host beside it in muted text (P14); the history, agents' comments and the person's acts in order, each with its time. | the drawing | M4, `TaskCard.tsx`, `TaskMarkdown.tsx` |
| K8 | **One text field for the three acts**, "A note, a comment, or the reason you decline". Decline is a quiet word at the left, Comment is secondary and inactive until there is text, Done is primary. A decline needs text. | the drawing | M4; the door's rule under it is M4's Decisions |
| K9 | **The wake is a checkbox on the card**, "Wake <asker>", with one sentence under it that says what the present setting does; ticked by default on a blocking task and clear on any other; it covers Done, Comment and Decline. Drawn only for an asker that is stopped and that this Mac would wake. | the owner (answer 4) | M3 (the line's `wake`, P12), M4 |
| K10 | **What the card says of an asker above its buttons.** Running: "<alias> is running and hears of a Done or a comment at once.", and no box. Stopped, the box ticked: "<alias> is stopped. It is started in the background to read what you did."; clear: "<alias> is stopped. It reads what you did when it next resumes." A held wake: a sentence with sminos's reason, and no box. An ended asker: "The conversation that asked has ended, so nobody is told. The task is still yours to close; one line goes to <project>'s log.", and no box. A MAWS-run session that is not running: "MAWS runs <alias>, and it is not running. It reads what you did when it is next opened.", with the same box where the surface's host says MAWS wakes; where it does not, no box, and the act asks for no wake (P12). | the drawing; the last clause this document | M4 |
| K11 | **"Updated"** stands on a row until its card is opened, and on the card for that viewing, where each agent's comment that is new since the task was last seen is marked "new". | the drawing; what opens a card, P13 | M3 (`seen`), M4 |
| K12 | **A stale refusal** is a warning-edged note above the task's new text: "The task changed before your Done arrived, so nothing was applied. Your note is kept. Read it again, then choose Done." The typed note stays in the field. | the drawing | M3 (`answered`), M4 |
| K13 | **Under each of the person's acts, one faint line reports what was sent** ("Sent to importer", "proof-layout was woken for it", "proof-layout reads it at its next start"). It is read from the outcome's `send` as `show --json` gives it, and says nothing the reader did not: a report of the sending, never of a reading (D9). | the drawing | M4 |
| K14 | **A closed task's card** is read-only: what became of it, by whom and when, with its text, and under it "The asker can reopen it. It is kept for 30 days." for a done one, "It is kept for 30 days." for a declined or a withdrawn one. | the drawing | M4 |
| K15 | **An act that came second** is a note at the list's head until the person closes it: "t9 was already completed", "t9 was already declined", "t13 was withdrawn by its session". | the drawing | M3 (the `closed` verdict in the memory), M4 |
| K16 | **Where no act can be sent** the task is read as usual and the reason stands in the buttons' place ("Tasks cannot be completed from here: sminos was not found on this Mac."). With nothing open, two lines stand in the list's place: "No open tasks on this Mac" and "A session's tasks for you appear here when it assigns one." | the drawing | M4 |
| K17 | **Tags** are chips on the card. Choosing one filters the list to it, and the tag stands in the list's head as a chip that removes the filter. | the drawing | M4 |
| K18 | **The page's bar and title.** The bar's name is "Tasks", then "This Mac"; at its right a quiet link "Sheet" before the menu, and the sheet's overview carries the same link back, "Tasks". Below 900 px, on a task, the bar reads "Tasks", the link "All tasks", then the task's title. The browser tab's title is "(n) Tasks", n the count of open blocking tasks. | the drawing | M4, the page's `frame/` and `copy.ts` |

**What the frames do not show, and one place a rule is later than a frame.**

- **A card is opened by the person, not by an address** (P13). The drawing's words are that "Updated" stands until the card is opened. This document keeps the review's rule under them: `seen` goes only for a deliberate act in the page, a press of the task's row or a press or a key inside its card. A card that an address opened is drawn as K11 draws an Updated card, and its row keeps "Updated", until the person touches it.
- **A MAWS-run asker's box before B3** (P12, K10): the frame draws the box; the page draws the sentence alone until the board's read says MAWS wakes (B3's to set), and sends `wake: false`, so that what is stored is what the sentence said.
- The tab's title with no blocking task open is "Tasks".
- The sentence for a held wake is drawn with one of sminos's reasons ("its permission mode asks for approval"); for any other reason the card says sminos's own word for it.
- K13's line where the sending is still due, where nothing could be sent, and where a subagent was told; the notes for a board that cannot be read (no sminos, an old one, an unreadable store, a board past its bound, services down); a task whose target is `unknown`. Their words are the executor's own, marked so in `copy.ts`, for the owner to see on the built board at M5.
- Not drawn at all: the dark theme, keyboard focus, and the page between 480 and 1280 px. Tokens and the components' own focus outline carry the first two; K1's 900 px carries the third.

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
      counts.ts    boardCounts(tasks): { open: number; blocking: number }, the open tasks and the blocking ones among them;
                   TASK_MARK = '□' (U+25A1), the task mark's one character (K3)
      lines.ts     the door's lines a surface builds: doneLine, declineLine, commentLine, seenLine; BOARD_ACT_MAX = 50, the door's lines a call;
                   lineText(line), the compact text a surface sends; readLine(text): BoardActLine | null, the check of a line as it came (P10)
      link.ts      linkHost(url): string | null                                  (P14)
      pin.test.ts  recomputes the set's digest; holds every examples/*.json and every fixture's stdin and stdout to model.ts;
                   readLine refuses each line of examples/rejected.json and takes each line of examples/lines.json but a `shown`

    // model.ts
    BoardTargetSchema     session, thread, project, state 'running'|'stopped'|'ended'|'gone'|'unknown', runner 'terminal'|'maws',
                          wake 'woken'|'held'|null, why, via 'self'|'cleared'; `project_name?: string | null` (P16)
    BoardTaskSchema       the task as stored (B1's §1) with `target` and `updated`; `project_name?: string | null` (P16)
    BoardSnapshotSchema   { v: 1, seq, tasks: BoardTask[] }                          list --json, and list --closed --json
    BoardShownSchema      { v: 1, seq, task: BoardTask }                             show --json
    BoardActLineSchema    the pin's act-line, its `shown` member left out (P10); closed; its strings well formed (no lone surrogate)
    BoardVerdictSchema    the pin's verdict
    BoardWaitingSchema    { v: 1, seq, waiting: [...] }, the pin's waiting.schema.json            waiting --json; B3 reads it, nothing of B2 does
    BoardUnreadable       'not-installed' | 'not-runnable' | 'old-sminos' | 'unreadable' | 'failed'
    BoardRead             { ok: true; board: BoardSnapshot; wakesMaws?: boolean } | { ok: false; why: BoardUnreadable; detail: string }
                          wakesMaws: MAWS on this machine starts a MAWS-run session an act asked to wake (P12). Absent in everything B2 builds; B3's service fills it
    TaskRead              { ok: true; seq: number; task: BoardTask } | { ok: true; task: null } | { ok: false; why: BoardUnreadable; detail: string }
    BoardActResult        { ok: true; verdicts: BoardVerdict[] }
                        | { ok: false; why: 'refused' | 'busy' | 'failed' | 'not-installed' | 'not-runnable' | 'old-sminos'; message: string }

**What MAWS reads is parsed openly, and what it sends exactly.** The pin closes a target and a verdict, and the set's next version adds a field to the target: a build that refused an unknown field would read a newer sminos's whole board as unreadable. So a field the model does not know, on a task, a target, an outcome or a verdict, is dropped and never an error; a field it knows must be of its type. A line MAWS hands the door is held to the pin's closed shape, since the door refuses a line with a field its act does not list, and is handed on as the text it arrived as (P10): `readLine` takes a line only when `JSON.stringify(JSON.parse(text))` is that text, its strings are well formed and its parse is a `BoardActLine`, and answers the parse for the service to read, never to send. So an escape the serializer would not write (`\u0041` for `A`) is refused too: **a surface sends `lineText`'s output and never text of its own making** (M3's `api.ts`, B3's wire).

`detail` and `message` are one sentence a card can show and hold no path. The three answer types are what the service returns, what the page server passes on and what the page parses, each side through these schemas. A snapshot or a task that does not parse is `unreadable`: nothing of it is drawn.

### §8 · The board's service (M1)

    src/services/task-board/
      timing.ts    BOARD_TIMING = { readMs: 10_000, actMs: 25_000 }     the door can wait ten seconds for the store's lock and ten for a sending
      stamp.ts     boardStamp(home): Promise<string>                    the store file's stamp, `-` where there is none; a `stat`, never a read (P7)
      on.ts        TASK_BOARD_DEFAULT_ON, boardOn(env, login)           the board's switch (§11)
      cli.ts       BOARD_OUTPUT_MAX = 32 MiB                              a reader's answer past it is `unreadable`, and its detail says the board is too large to read (P22)
                   boardEnvironment(env): Record<string, string>         env without every name of PARENT_SESSION_VARIABLES (P6); the `shell` the locator is given
                   runBoard(cli, args, input, timeoutMs): Promise<BoardRun>    as runSminos, under BOARD_OUTPUT_MAX; BoardRun is SminosRun with
                                                                                `overflowed` on a started run, so an answer past the bound is told from a signal's death
      service.ts   createTaskBoardService(deps): TaskBoardService

    export interface TaskBoardServiceDeps {
      home: Promise<string>; shell: Promise<Record<string, string>>; env: Record<string, string | undefined>; configHome: Promise<string>;   // as the sheet's service takes them
      timing?: Partial<BoardTiming>; locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>;                                             // test seams
    }
    export interface TaskBoardService {
      board(): Promise<BoardRead>;                  // sminos task list --json                (P9)
      closed(): Promise<BoardRead>;                 // sminos task list --closed --json       (P17; P9's rule, a run of its own)
      task(id: string): Promise<TaskRead>;          // sminos task show <id> --json; an id not whole t[1-9][0-9]* is { ok: true, task: null } and runs nothing
      act(lines: readonly string[]): Promise<BoardActResult>;   // sminos task act: each line's own text, one a line on standard input (P10)
      stop(): void;
    }

`SpineRoot` (`src/services/spine-root.ts`) carries `taskBoard?: TaskBoardService`, made beside the sheet's from the same four inputs and stopped with the spine's parts. As built it is made wherever the spine runs (`spineRuns`), not only in lane A, and is absent in a run refused the spine. The service attaches a catch to its three input promises when it is made: `sminosHome` throws under a test runner, and a board asked for while an input rejects answers `failed`; no call of the service rejects. After `stop()` every call answers `failed` and runs nothing. **Making it starts nothing**: no timer, no watch, no command, since it is made in every run of the spine, the Electron suites' included. It reads nothing of the session index, so it does not wait on the condition the sheet's service has (the attention list).

`stamp.ts` and `on.ts` import Node builtins alone. They are here, and not in the page server's directory, because the spine reads the same stamp and asks the same switch for the app's board (B3) and cannot import `src/mawsd/sheet-page/`; the page server's run-path files import them as they import `sminosHome` from the services' tree.

The service imports from the sheet's service, as they stand and without editing them: `locateSminos`, `LocateDeps`, `ProofCache` (`src/services/sheet/locate.ts`), and the types `SminosCli` and `SminosRun` (`src/services/sheet/door.ts`). `runBoard` is the board's own because `runSminos`'s output bound is a constant of that file and a board of 500 tasks with full bodies passes it.

How each exit is read. A command that could not be started empties the proof cache and is located once more before it is `not-runnable`. `readMs` and `actMs` each bound finding the command and running it together; the probe is given at most ten seconds of what is left. `detail` and `message` are the service's fixed sentences, never the command's stderr, so no path reaches a card.

| command | what happened | answer |
|---|---|---|
| `list`, `show` | exit 0 | the output parsed under §7's schema; one that does not parse, or passes `BOARD_OUTPUT_MAX`, is `unreadable` |
| `show` | exit 3 | `{ ok: true, task: null }`: the store holds no such task |
| `list`, `show` | exit 2 | `old-sminos` |
| `list`, `show` | exit 1 | `unreadable`: the store could not be read |
| `list` | exit 3, any other | `failed` |
| any | no answer in its bound | `failed` |
| `act` | exit 0 | one verdict a line, each parsed, matched to the lines by `key` and returned in the lines' order; anything else is `failed` |
| `act` | exit 2 | `refused`: the door took none of the lines |
| `act` | exit 75 | `busy`: the same lines again |
| `act` | exit 1, exit 3, any other | `failed`. Exit 3 is the door refusing a session, which P6 makes unreachable; it is logged when it happens |

Before it runs the door, `act` reads every line with `readLine` and holds the call to the door's fifty lines; a call that fails either is `refused` and runs nothing. What the door is handed is each line's text as `act` was given it, joined by line breaks, never a line written again from its parse: so the door's own checks read what the tab wrote, and a line sent twice reaches the door twice as the same bytes, which is what lets it answer the first verdict again (X2). The verdicts are matched to the lines by the key `readLine` read.

### §9 · The board through the page server (M2)

    src/mawsd/sheet-page/
      board.ts            run path, pure: BOARD_PATH = '/tasks', boardUrl(port); the switch is §11's, imported from the service's on.ts     (P3)
      board-access.ts     run path, types and the spine seam only: BoardAccess { service(): Promise<TaskBoardService> }, NO_BOARD, boardOf(spine)
                          a spine that cannot be had, or a root with no taskBoard, rejects with sheets.ts's SheetsUnavailable
      board-registration.ts   run path: §10
      board-routes.ts     the chunk: createBoardRoutes(deps), isBoardRoute(route)
      board-live.ts       the chunk: the stamp's poll and the `board` message

| request | Host | Origin | credential | answers |
|---|---|---|---|---|
| `GET /tasks`, `GET /tasks/<anything>` | required | not read | none | the shell |
| `GET /api/tasks` | required | the page's, or absent | required | 200 `BoardRead` |
| `GET /api/tasks/closed` | required | the page's, or absent | required | 200 `BoardRead`, the closed tasks (P17) |
| `GET /api/tasks/<id>` | required | the page's, or absent | required | 200 `TaskRead`; 404 for a segment that is not whole `t[1-9][0-9]*` |
| `POST /api/tasks/act`, its body the door's lines, one a line | required | **the page's** | required, and asked again just before the door runs | 200 `BoardActResult`; 400 for a body that is empty or not UTF-8; 413 past `ACT_BODY_MAX` (4 MiB); 401 if the browser was unpaired while the body came |
| any of the five while the board is off | | | | 404, once `admit` has let the request through (so a missing credential is still 401) and before the credential is looked up |

The route kinds are `boardShell`, `board`, `boardClosed`, `boardTask` and `boardAct`, added to `Route` and to `routeOf`; `boardAct` joins the kinds that require the page's Origin, the three reads the kinds that refuse another's, and all four the kinds that require the credential. The act's body is not JSON: it is split at LF alone, one LF at its end closing the last line, a CR or a byte-order mark kept for the service to refuse, and each line goes to the service as the text it is, since a body parsed here would already have lost what the door checks (P10). Nothing else of `admit` changes, so the three checks run in their order for the board as for a sheet. Every other path under `/api/tasks/` is 404, and a known path with another method 405.

`board-routes.ts` is `sheet-routes.ts`'s sibling and keeps its three habits: it is handed a request only after `handler.ts` checked it and its credential; it takes an operation's hold on the daemon for each answer and releases it on every path; `boardAct` asks `paired()` again after its body is read and its service is had, immediately before the door. The service never refuses by throwing: its negative value is passed on with 200. `SheetsUnavailable` is 503 with `{ "why" }`. Every answer of the four data routes is `application/json` with `no-store` and the standing headers, through the handler's own `json` and `refuse`. `boardShell` never reaches this file: the handler answers it where it answers `shell`, the same file with the same `text/html`, `no-cache` and ETag.

**The live message.** One kind, from the server to the tab:

    { "t": "board", "stamp": "<opaque>" }

It carries nothing of any task: it tells a tab to read. As built, a connection that is paired while the board is on is sent one at once, after its `paired`, so the tab learns the board is on (§12's `on`); where no sminos home was found its stamp is `-` and nothing is stat'ed until one is. Three rules are the holder's conditions for it.

- **Never before the server's own `paired`.** On a connection the message is sent only after that connection's `paired` has been written, and again whenever the stamp moves while the connection is paired. In the step before, the page's client gives the connection up on any other kind; after it, a tab of an older build ignores a kind it does not know.
- **It is not the sheet's snapshot.** The poll and the message read and write nothing of a connection's `ready`, `held`, `told` or `quiet`, and take no part in a snapshot, a refresh or a generation.
- **It is not the tab being heard.** Sending it does not move the connection's `heard`, which only the tab's own messages and pongs move, so a silent tab is ended on time however often the board changes.

`board-live.ts` runs its poll (P7, `BOARD_STAMP_MS = 500`), a call of `boardStamp` (§8), only while a paired connection is open and the board is on, over the sminos home, both read through §11's accessors at each tick; with no home it holds nothing. The tab sends nothing new, so the handler's rule for a tab's messages is unchanged.

### §10 · The board's registration, X4 (M2)

    // src/mawsd/sheet-page/board-registration.ts
    export function writeBoardRegistration(home: string, registration: Registration): 'written' | 'no-home' | 'refused'
    export function removeBoardRegistration(home: string, name: string, pid: number): 'removed' | 'left'

    <sminos home>/tasks/surfaces/<name>.json
      { "v": 1, "name": "<mawsd, or mawsd-<12 hex>>", "pid": <mawsd's>, "url": "http://sheet.localhost:<port>/tasks", "reach": "local", "heartbeatAt": "<toISOString()>" }

`Registration` and `registrationName` are `registration.ts`'s, imported. The confinement is one module both registrations call, `confined-file.ts` (H6). The name is the sheet's registration's, so a scratch daemon sharing a home never writes the default one's file. The file is written by replace through the shared writer (`src/shared/fs/atomic-write.ts`) at the first tick after the listeners are up and at each tick after (10 s), **only while the state is `listening` and the board is on**; at a clean stop it is removed if it still names this process; after a death it stays, and is not alive to `board_of` by its pid and, past 30 s, by its heartbeat. The confinement is the sheet's registration's: a `tasks` or a `surfaces` that is a link or not a directory is refused, both are made 0700 when absent in a home that exists, nothing is made in a home that does not, the file is 0600, and no state of the home can fail the daemon's stop (what can hold it is the one limit below). A test holds every file this module writes to the sheet pin's `schema/surface.schema.json`, which X4 names; it reads the schema from `test/fixtures/sheet/set/` and nothing of it is copied, so when C6.4 moves that pin the test follows it.

**The sheet's registration goes first, and the board's cannot touch it** (the holder's condition). In `heartbeat()` the sheet's write, its `registered` flag and its log line run exactly as they do today; the board's write follows in a `try` of its own, with a flag and a log line of its own. In `stop()` the sheet's removal runs first and the board's follows in its own `try`, after the listeners' close is asked and inside the same 500 ms race. So nothing the board's write or removal does (a throw, a refused directory) can skip or change the sheet's, and a slow home cannot hold the sheet's own write or removal, which come first. One limit is accepted: the removal is synchronous file access, as the sheet's is, so a home whose file calls themselves hang blocks the event loop and the race cannot interrupt it; the board's read of an existing file is bounded at 4 KiB (a larger one is not a registration and is left unread), which the sheet's removal does not take.

### §11 · What turns the board on (M2)

    // src/services/task-board/on.ts
    export const TASK_BOARD_DEFAULT_ON = false                    // true from M5, once its live steps pass (P3)
    export function boardOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean>
      env.MAWS_TASK_BOARD '1' or '0' decides; else the login shell's, when it is '1' or '0'; else the constant

One switch serves the page and the app: the spine asks the same function for B3's board. `serve.ts` asks it once, when the page reaches `listening`, and keeps the answer beside the sminos home it finds then. **The handler is given neither by value.** A pairing command (`browsers`, `unpair`) can load the handler before the bind, when the switch is not decided and the home not found; so `HandlerDeps` carries `boardOn(): boolean | null` and `home(): string | null`, read at each request, each tick of the poll and each `paired`, as `port()` is. `null` is the switch still being asked: before `listening` and until `boardOn` answers, the board's routes are 404 as while off, and `board-live` holds a connection that pairs meanwhile, sending its first `board` message once the switch says on and none if it says off. The switch is asked when the page reaches `listening`, whether or not the sminos home has been found yet. A daemon that does not serve the page never asks. A `MAWS_TASK_BOARD=0` set only in the login shell is missed on a start whose capture of that shell fails (P3): M2 logs it in `docs/tech-debt-tracker.md`, in the form of the row the sheet's `MAWS_SHEET_PAGE=0` has there. `launchEnvironment` (`e2e/support/scratch-env.ts`) already forces the page off in every Electron suite, and the board with it; the page's rig sets the switch itself.

### §12 · The page (M3; the view M4)

    apps/sheet-page/src/
      route.ts            Place gains { at: 'board'; task: string | null }: '/tasks' and '/tasks/<id>', the id decoded once and passed on as it came
      live.ts             the message `board` calls deps.onBoard?(stamp)
      api.ts              BoardApi { board(), closed(), task(id), act(lines) } beside the sheet's Api (createApi returns Api & BoardApi, so the holder's
                          host.test.ts, which builds an Api by hand, stands unedited); each asks the proven connection first and sends that pairing's
                          credential (T28); act sends lineText of each line, one a line, and the same line again is the same bytes; task(id) of an id
                          not whole t[1-9][0-9]* sends nothing and answers no such task; ACT_WAIT_MS lives here
      board/store.ts      createBoardStore(deps): BoardStore
      board/host.ts       pageBoardHost({ api, current, wakesMaws, pairing, open? }): TaskBoardHost                     (§13; P21; `wakesMawsSessions` is the store's last
                          snapshot read's `wakesMaws`, false where absent: P12). Made once, in App.tsx, so a remount of the frame forgets no key; it keeps
                          each line by its key from the first permitted act until a verdict for that key or a call refused whole, and always resends
                          the stored line; it clears them all when the store's `pairing()` has moved (a pairing changed, a proven revocation), never
                          at an ordinary reconnect
      board/BoardView.tsx what the frame holds on the board: M3 mounts it and it draws nothing; M4 draws the look
      views/Workspace.tsx the board place mounts BoardView; its one prop `board?: { store, host }` is optional, since the holder's
                          live-state.test.tsx renders Workspace without it, and without it the place draws nothing

    export const BOARD_EVERY_MS = 4_000                                                                        // P8
    export const ACT_WAIT_MS = 30_000                                                                          // an act with no answer by then is offered again

The board's store, in the terms of the sheet's:

- **When it reads the snapshot**: when the place becomes the board on a proven connection; at each `board` message while the place is the board; every `BOARD_EVERY_MS` while the place is the board and the document is visible. Never on another place. One read is in flight and one is queued (the sheet's store's rule); an answer is applied only when no read started after it has been.
- **When it reads the closed tasks**: while the Closed tab shows, at its showing and at each `board` message (P17). No interval: a closed task's asker changes nothing it draws.
- **When it reads one task** (`task(id)`): for the task the path names, when the snapshot shown does not hold it; and after an act on a task was answered, so the card draws the outcome and what was sent as the store has them.
- **`on`**: false until this connection has sent a `board` message. While it is false the page offers no way to the board, makes no board request, and at `/tasks` leaves the board's view empty.
- **Current** (P21). `paired` starts a generation. A task is current once a read that carries it (the snapshot, or `task(id)`), started in this generation, has been applied; every end of the connection (`unavailable`, a loss, the tab hidden past its bound, the pairing changed) makes every task not current, the board staying on screen. `store.current(id)` is what the page's host and the card ask.
- **The connection's ends** are otherwise the sheet's: a revocation of a proven connection lets go of everything read under that pairing.
- **An act** goes out only on a proven connection, and a new one only for a current task: `host.act` for a key this host has not sent before, on a task that is not current, makes no request and answers `{ ok: false, why: 'failed' }`. A line it has sent before is sent again as it is. `host.act` resolves with `BoardActResult` for the one line; a request not made, a network failure, a 5xx or `ACT_WAIT_MS` without an answer is `{ ok: false, why: 'failed' }`.
- **The tab's title** on the board is K18's, from `boardCounts` of the snapshot ("Tasks" before a read).
- **As built** (`board/store.ts`): methods `opened`, `board(stamp)`, `ended`, `resumed`, `reset`, `show({ task } | null)`, `showClosed`, `acted(task)`, `current`, `remember(update)`, `pairing()` (a counter that moves at `reset`); deps include `watchVisibility` (the document's own by default); state `live` (the open connection's generation, or null), `marks` (each applied read's order and freshness), `on`, `board` (the last `BoardRead`, the service's failure included), `trouble` (`unavailable` or `failed` of the last snapshot read, the board kept), `closed`, `tasks` (the one-task reads by id), `memory` (the `BoardMemory`, held in the store for the page's life and cleared at `reset`; nothing of it is put in the browser's storage, P11); selectors `cardOf(state, id) → { task, seq, current } | null` and `wakesMawsOf(state)`. **What a card draws and whether it is current are one read**: `cardOf` picks the read with the later `seq` among the snapshot, the task's own read and the closed list, of two at one `seq` the one started later (one start order shared by every read kind, never the order answers arrive, since an asker's stop does not move `seq`), and `current` is that read's own (started and applied in the open connection's generation; a task drawn from the closed list is never current); `store.current(id)` is `cardOf(…)?.current`. Every change of generation, `ended()` included, notifies subscribers, so the acts go even when the card's data does not change. **A hidden tab reads nothing** on any trigger (a `board` message, a resume, a place change, the interval), and reads once when shown again with the board on screen; a queued read asks again whether it may go before it starts, so a Closed read does not outlive its tab. `paired`, every end, a return from `unavailable` and a reset each start a generation; `on` goes false at each `paired`, the data kept, and true at that connection's first `board` message, which the server sends at once after `paired`. At a new connection the read in flight is let go, its answer still applied only where nothing started after it has been; nothing is read while the connection is not open.

The board's code is in the page's own load, as the workspace is, and adds no lazy chunk; `src/shell.test.ts` goes on reading the built graph. The page stores nothing of the board (P11): `forgetEverything` and the memory's sweep have nothing of it to find.

### §13 · The components: portable, and B3's (the logic M3; the components M4)

    src/shared/task-board/         §7
    src/renderer/src/task-board/
      index.ts            what a consumer imports
      host.ts             TaskBoardHost
      memory.ts           BoardMemory, EMPTY_BOARD_MEMORY, EMPTY_TASK_MEMORY, taskMemory, wakeChoice, press, answered, again, viewing, opened   (M3)
      test-support/pin.ts the pinned examples and fixtures as the components' tests, B3's and B4's read them                     (M3)
      TaskMarkdown.tsx    P14                                                                       (M4)
      TaskBoard.tsx       K1: the list and the chosen task's card, side by side or the list alone  (M4)
                          it measures its own box, never the window: K1's 900 px is the board's own width, so it lays out alike under the page's bar
                          and beside the app's sidebar. `chosen: string | null` is a prop (null: the list), and a choice is reported by
                          `onChoose(task: string | null)`; it keeps no chosen task of its own. `hrefOf?(task)` makes a row an anchor where the
                          surface has addresses
      TaskList.tsx        K2 to K6, K15, K17                                                        (M4)
      TaskCard.tsx        K7 to K14, K16                                                            (M4)
      copy.ts             the board's words, as the frames and "The look" give them                 (M4)

    // host.ts
    export interface TaskBoardHost {
      newKey(): string;                                        // a UUID in lower case; from crypto.getRandomValues where the surface has no randomUUID (T21)
      act(line: BoardActLine): Promise<BoardActResult>;        // one press, one line
      current(task: string): boolean;                          // P21: the surface has read this task on the connection it would send on; a card whose task is not current offers no act
      wakesMawsSessions: boolean;                              // P12: MAWS on this machine starts a MAWS-run session an act asked to wake; read when a card is drawn and at a press
      openLink(url: string): void;                             // an http or https link; no other link reaches a host
    }

    // memory.ts: what a surface holds of the board between renders, outside the components and passed to them with onMemory(update)
    export interface TaskMemory { note: string; wake: boolean | null;       // the one field's text (K8); the box as the person left it, null while untouched
                                  pending: { key: string; line: BoardActLine; state: 'sending' | 'not-sent' } | null; verdict: BoardVerdict | null;
                                  seen: number | null }                      // the seq a `seen` was sent for in this viewing (P13)
    export interface BoardMemory { tasks: Readonly<Record<string, TaskMemory>>; second: readonly { task: string; state: 'done' | 'declined' | 'withdrawn' }[] }   // K15's notes
    wakeChoice(task, taskMemory, wakesMawsSessions) → { box: boolean | null; wake: boolean | null }      // P12, whole: `box` is the checkbox as drawn (null: none),
                                        `wake` what a line carries: the box where one is drawn; false for a MAWS-run asker that is gone where MAWS does not
                                        wake; null for a running, a held, an ended, an unknown and a threadless one
    press(memory, task, act, key, wake) → { memory, line }: the line built from the task as the card shows it (its `revision`), the note, and wakeChoice's `wake`
    answered(memory, key, result)       applied: the note and the pending act go, the verdict stays to be read; stale: the pending act goes, the note stays, the
                                        verdict stays (K12); closed: the same, and K15's note is added (one a task, the latest); busy, failed, not-installed,
                                        not-runnable, old-sminos, or a result with no verdict for the key: the pending act reads 'not-sent' under the same key;
                                        refused (the call refused whole): the pending act goes with no verdict, the note stays; an `unknown` or a `key-reused`
                                        verdict: as stale
    press on a task with an act pending answers that pending line unchanged (P21: a line pressed is offered again as it was)
    again(memory, task id)              → { memory, line } | null: the same line, the act marked 'sending', for a pending act that was not sent (P11)
    viewing(memory, task)               → memory: a viewing of the task begins (the person chose its card: a row's press, or an address that opened it); writes nothing
    opened(memory, task, seq, key)      → { memory, line | null }: the `seen` line, naming `seq`, for a task that reads `updated` and that this viewing has sent
                                        none for, whatever `seq` the board has moved to since, else null (P13); the memory it answers is the surface's to keep once
                                        the door applied the line

**What opens a card for `seen` is the component's to say and the surface's to obey** (P13). `TaskBoard` calls `opened` from two places only: the press of a row, and the first pointer press or key press inside a card that was shown without one. It is never called from a prop, a mount or an effect, so a surface that mounts the board at an address writes nothing by doing so. A `seen` that fails leaves the memory as it was and goes at the next such act.

**These are built once.** B2 owns them as the first child to land; B3 (the app's board) and B4 (the phone) import `src/shared/task-board/` and `R/task-board/` through its `index.ts`, and nothing else of this child. A consumer supplies a `TaskBoardHost`, the snapshot and the closed tasks, the chosen task and what a choice does (on the page, its address; in the app, its destination), a place to keep the `BoardMemory`, and for styles what the sheet's components ask (the app's tokens, the Markdown's two stylesheets, a Tailwind `@source` naming `R/task-board`). B3 also calls §8's service, on the spine where it already is, and adds the wire over it.

**The boundary is enforced as the sheet's is**: an ESLint block for `src/renderer/src/task-board/**`, modelled on the one for `src/renderer/src/sheet/**`, refuses Electron, Node builtins, `window.maws` and the app's IPC, stores, panel, session, lanes and tools. `R/task-board/**` imports only React, Radix primitives, `@shared/task-board/*`, `R/ui/*`, `sheetLinkAction` from `R/sheet/index.ts`, and the transcript's `Markdown` with its context. `apps/desk-web/src/task-board-import.test.tsx` renders the list from a pinned example inside desk-web's own test project, so the path a consumer imports by is exercised by a gate (M4).

### §14 · The stand-in, and the rig (M1; the rig M3)

    test/support/fake-sminos-board.mjs       the stand-in: `task list|show --json`, `task act`; every other verb is handed to C3's fake-sminos-cli.mjs unchanged
    test/support/sminos-board-barrier.sh     the barrier, for M5: runs SMINOS_REAL, holding a `task act` until the file SMINOS_BARRIER names exists

The stand-in reads `<SMINOS_HOME>/tasks/state.json` and prints the reader's JSON for it. A task's target is what the file `FAKE_SMINOS_TARGETS` names gives for its asker's session (`{ "<session>": { "state", "runner", "wake", "why", "via", "project_name" } }`), else `gone` in a terminal (a given target defaults to the task's project and `why: ""`), so a spec moves an asker's state without writing the store; a `project_name` given there is printed on the task and on its target (P16), and none is printed where none is given. **For `task act` it replays and decides nothing.** A spec stages one or more of the pin's fixtures, in order, under `<SMINOS_HOME>/tasks.next/<n>/`: each holds the fixture's `case.json` and its `after/tasks/state.json`. A call takes the first staged case. The lines it is handed are compared, one by one, with the case's own `stdin` lines: each must be the case's line with nothing changed but two declared things. Its `key`: the first staged case that names a key binds it to the key received, and every later case must meet it again under the same binding. And its `wake`, which every door fixture of the pin has as `null`: a line may carry `true` or `false` there, and the staged outcome's `wake` is then written as the line's, which is the README's whole reading of it ("the line's when it is not null") and decides nothing of the telling, since a fixture tells nobody. A call whose input does not meet its case prints nothing, exits 1 and changes nothing, so a test cannot pass on a line the pin did not describe. Where it meets, the case's `stdout` is printed and the store replaced by the staged one, each of the case's keys replaced by its binding, and that case's staging is removed. So `done-current` staged before `same-line-twice` is an act applied and then sent again: the first call makes the outcome, the second is checked to be the same line under the same key and answers the first verdict over a store it does not change. A replayed step whose `after` equals the store as it stands writes nothing, so a retry leaves the stamp still, as the door does; a step that repeats an earlier one's line must be handed exactly that line's text, its `wake` included. The stand-in cannot model a retry across a write in between (it would put the fixture's `after` over that write), so no spec stages one. A `seen` with nothing staged is applied as the set's README reads it, which holds no decision. Any other line with nothing staged exits 1. Its knobs: `FAKE_SMINOS_BOARD_HEARD` (a file every call's arguments and standard input are appended to, one JSON line `{ argv, stdin }` a call, the input byte for byte), `FAKE_SMINOS_BOARD_EXIT` (names a file holding an exit code: the next `act` takes it, removes the file, exits with that code and applies nothing, so a running daemon's test arms one failure), and it exits 3 from `act` whenever `CLAUDE_CODE_SESSION_ID` is in its environment, as the door does. `list --closed --json` prints every closed task of the store (it keeps no clock, so no 30 days), and `waiting --json` its outcomes no start has shown, as stored, each with its target as `list` gives it. A `shown` is replayed as any other line of the door: the pin's `shown-by-a-deliverer` staged, the line met but for its key, the case's `stdout` printed and its `after` put in place. The page's routes never send one (P10); B3's deliverer does, and its tests use this stand-in. M1's suite replays every fixture of the pin whose command is `task act` through it and compares the output and the store with the pin's.

The rig (`apps/sheet-page/e2e/rig.ts`) gains, for the board's specs (as built: its `board` option and `mawsd.board`, and `pageFor`'s fifth argument `{ tries, task }`): the switch set, the stand-in named in `MAWS_SMINOS_CLI`, a store seeded from a pinned fixture's side, and the staging of a case. The second origin (`second-origin.mjs`) tries the board's four data routes beside the sheet's. **The cases `strangers.spec.ts` and `second-origin.mjs` hold today stay exactly as they are**, and the board's are added beside them (the holder's condition): they are the evidence for the three checks, and a case rewritten for the board would be evidence of something else. What a spec asserts of a stranger's try is, as for the sheet, the status on the wire and the store's bytes, never the stranger's own account.

### §15 · What B2 changes in the sheet page's code, and what it asks of the holder

The holder's account of where a board fits (2026-11-28, at master `d99055aae`) names the first four, and confirmed `/tasks` and `/api/tasks` free. H1 to H5 go beyond it; the holder accepted each, under the condition beside it. B2 wires at these points and nowhere else without asking, and the holder reads the three server files' diff before the landing ("How it lands").

| where | what | the holder's word |
|---|---|---|
| `checks.ts` | the five route kinds, the two path prefixes (`/api/tasks`, and `/tasks` beside `/s/` in the shell rule), their places in the three sets | named by the holder |
| `handler.ts`, where `isSheetRoute` is tested | board routes handed to `board-routes.ts` after the credential's check; `boardShell` answered as the shell, or 404 while off | named by the holder |
| `apps/sheet-page/src/route.ts`, `views/Workspace.tsx`, `frame/` | the board's place; its view mounted; the bar on the board and the link to it from the sheet's overview (K18) | named by the holder |
| the live connection | one message kind from the server (§9) | named by the holder |
| **H1** `serve.ts` | the board's registration written in `heartbeat()` and removed in `stop()`; `boardOn` asked once at `listening`; the handler given accessors for the sminos home and the switch, and the board's access (three fields of `HandlerDeps`, one of `SheetPageOptions`, filled in `daemon.ts` beside `sheetsOf`). Nothing loads earlier than today: the registration needs no chunk | accepted: the sheet's registration first, the board's after it in its own `try`, the sheet's log line as it is (§10). C6.4 (MAWS #902) edits the same two functions; whoever lands second rebases |
| **H2** `handler.ts`, the live code | three calls into `board-live.ts`: a connection joins once its `paired` is written, leaves where it ends, and the poll stops at `close()` | accepted: the `board` message only after the server's own `paired`; the poll leaves `ready`, `held`, `told` and `quiet` alone and is not the tab being heard (§9) |
| **H3** `apps/sheet-page/src/api.ts`, `live.ts`, `page-live.ts`, `App.tsx` | four functions inside `createApi` (they need its private `authorized`); one branch and one optional callback in the client's message chain, in its open step only; the board's store made and fed beside the sheet's | accepted |
| **H4** every exhaustive reading of `Place` | `Frame`'s bar, the tab's title (`summaries.ts`), `App`: each takes the new member | accepted |
| **H5** `apps/sheet-page/e2e/rig.ts`, `second-origin.mjs`, `strangers.spec.ts`; `test/support/sheet-page-client.ts` | §14's additions, and the Node client's helpers for the board's routes | accepted: the existing cases stay as they are, the board's beside them (§14) |
| **H6** `registration.ts`, and a new `confined-file.ts` | the confinement moved out of `registration.ts` into a module of its own that both registrations call: the home must exist and nothing is made in one that does not; the two directories, named by the caller (`sheet`/`surfaces`, `tasks`/`surfaces`), checked or made at 0700, a link or a non-directory refused; the write no-follow through the shared writer at 0600; the removal with the pid check. It knows nothing of which file it writes (C6.4 adds a second sheet registration through it). Asked for by M2's review, which found the confinement copied into `board-registration.ts` | accepted (2026-11-29): `registration.ts` keeps every export (`Registration`, `registrationName`, `surfacesDir`, `writeRegistration`, `removeRegistration`) with the same signatures, outcomes, bytes and modes, and `registration.test.ts` passes without an edit; the holder reads both files in B2a's pull request |

B2 depends on these exports as they stand and edits none but H6's: `locateSminos`, `LocateDeps`, `ProofCache`, `SminosCli`, `SminosRun` (`src/services/sheet/`); `sheetLinkAction` (`R/sheet/index.ts`); `Registration`, `registrationName` (`registration.ts`); `SheetsUnavailable` (`sheets.ts`). `src/engine-host/bundle-guard.test.ts` is not edited: B2's three run-path files import Node builtins, the shared writer and types, and the guard's standing cases already hold the chunk off the run path. If a case there fails on B2's change, that is a request to the holder and not an edit.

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
| B.g | the card shows the asker's state, read again while it is open: a session that stops while the card shows shows as stopped within five seconds, with no task written | M3 (on the wire, the store's bytes unchanged; no press on a card older than its connection), M4 (the card), M5 (a terminal closed) |
| B.h | it offers the wake choice for a stopped asker | M3 (`press` carries the box), M4 (the box, and the line's `wake`), M5 |
| B.i | an act sent twice under one key is applied once | M1 (the service forwards a line's own text), M2 (the same request twice, over the pin's `done-current` and then `same-line-twice`: one outcome, then none), M4 (an act offered again is the same bytes), M5 (the real door: one comment) |
| B.j | the page's acts are applied when `mawsd` was started from inside a session | M1 (the child's environment), M2 (a daemon whose environment and login shell both carry the variable), M5 (the real door) |
| B.k | the registration (X4) exists while the server runs | M2 (the file, its heartbeat, a clean stop, a kill, the switch off), M5 (the command's own reader takes it) |

## Plan of Work

Five milestones in two landings (P20). M1 is the model and the service and waits on nothing. M2 puts the service behind the page server's checks and writes the registration; M3 is the page's side without a drawn board; both wait on M1, and M3 on M2. M4 draws, and waits on M3. M5 is the live gate.

### M1 — The pin, the model, the board's service

**At its end.** MAWS holds the Task Board's published set by its digest. A service on the spine answers the board's snapshot, the closed tasks, one task and an act by running the `sminos` MAWS finds, with the parent session's variables gone from the child's environment, hands the door each line as the text it was given, and reads every exit as §8's table says. A stand-in for the command replays the pin's own door steps and refuses an input the pin did not describe. Nothing serves any of it yet, and a spine that nobody asks runs no command.

**Touches.** `test/fixtures/task-board/` (new), `.gitattributes`, `eslint.config.js` (the ignore); `src/shared/task-board/` (new: `model.ts`, `order.ts`, `counts.ts`, `lines.ts`, `link.ts`, their tests); `src/services/task-board/` (new: `cli.ts`, `service.ts`, `timing.ts`, `stamp.ts`, `on.ts`, their tests); `src/services/spine-root.ts` (the service made, exposed and stopped: one block beside the sheet's, in a file other branches also edit); `test/support/fake-sminos-board.mjs` and its test; `docs/tech-debt-tracker.md` (P22's row).

**Interfaces.** Exposes §7, §8 and §14's stand-in. Consumes the sheet's locator and runner types as they stand.

**Decisions.** P4, P5, P6, P9, P10, P22, and the stand-in's rule (P20, §14). The set is copied from its merge commit itself (`git archive` of `<commit>:sminos/types/tasks`), never from a checkout's files, and its provenance is written as the sheet's is. The version pinned is the one current when the milestone starts (P16): version 3 at `5b735a282…`, or version 4 if it is published by then, whose two fixtures with an explicit `wake` the stand-in then replays like any other. `boardOrder` is checked against the command's own rule (B1's §3: blocking first, then needed by due date with the undated last, then optional); the tie by the id's number is the command's `board_order`, which the pin does not state.

**Does not touch.** The page server, the page, any component. Anything under `src/services/sheet/`. The wire.

**Proves.** B.e's `linkHost` (a web link's host; a name with non-ASCII letters in its punycode; a `user@host` address; a link the parser refuses; every other scheme null). B.i and B.j at the service: a line handed to `act` twice reaches the command twice as the same bytes, and those bytes are the text `act` was given; with `CLAUDE_CODE_SESSION_ID` in the service's `env` and in its `shell`, the probe and the command are started without it. And these, which the acceptance does not state: the digest recomputed over the copy equals the provenance's; every example and every fixture line of the pin parses under the model; **each line of the pin's `examples/rejected.json`, handed to `act` as its own text, is `refused` and no command runs**, the integer written `2.0`, the one written `2e0` and each lone surrogate among them, as are a line with a repeated member, a line with white space outside its strings and a `shown`; a line of fifty-one is refused whole; a snapshot whose task and target carry `project_name`, one from a sminos that gives none, and one that carries a field the model does not know, all parse, the first keeping the name; the pin's `examples/waiting.json` parses under `BoardWaitingSchema`; `boardCounts` counts the open tasks and the blocking ones among them, and no closed one; `boardStamp` answers `-` with no store, moves at each replace of the file, and opens nothing (the file made unreadable, it still answers); `boardOn` for each of the switch's sources, in their order; each row of §8's table, from a stand-in made to exit so, a reader's answer past the bound among them; a `list` asked while one is out is answered by a run started after it was asked; making the service runs nothing; every `task act` fixture of the pin, `shown-by-a-deliverer` among them, replays through the stand-in to the pin's `stdout` and `after`, and its `waiting --json` over each fixture's `after` parses under `BoardWaitingSchema`, and the stand-in exits 1 and changes nothing for a line that differs from its staged case in anything but its key and its `wake`.

**Gate.** Class 1a; `e2e:lane-a`, unchanged and green (the spine gains a part every Electron suite then runs).

### M2 — The board through the page server, and the registration (X4)

**At its end.** A `mawsd` that serves the page with `MAWS_TASK_BOARD=1` answers the board's snapshot, the closed tasks, one task and an act to a paired browser's requests and refuses every other requester as it refuses them for a sheet; tells a paired connection when the store's stamp moved; and keeps `tasks/surfaces/<name>.json` alive under the sminos home while it listens, after the sheet's registration and never in its way. Without the switch none of this exists: the routes are 404, no message is sent, no file is written, and the daemon behaves as master's.

**Touches.** `src/mawsd/sheet-page/` (new: `board.ts`, `board-access.ts`, `board-registration.ts`, `board-routes.ts`, `board-live.ts`, their tests; edited at §15's points: `checks.ts`, `handler.ts`, `serve.ts`); `src/mawsd/daemon.ts` (the board's access handed to the page, beside `sheetsOf`); a process-level suite beside `src/mawsd/process-sheet-page-sheets.test.ts`; `test/support/sheet-page-client.ts`; `docs/tech-debt-tracker.md` (the switch in the login shell alone, §11).

**Interfaces.** Exposes §9, §10, §11. Consumes §8 through `boardOf`, and the stand-in.

**Decisions.** P3, P7, P15, P18, P19, and the holder's conditions on H1 and H2 (§9, §10, §15). Where `serve.ts` or `handler.ts` needs a change §15 does not list, the executor stops and reports it; the controller asks the holder. The process-level suite starts a real daemon in the test's process over a scratch profile and a scratch sminos home, as the sheet's does, with the stand-in named in `MAWS_SMINOS_CLI`. The stand-in starts through `#!/usr/bin/env node`, so the login shell the locator is handed must carry a `PATH` that finds `node` (M1's spine-root case met this).

**Does not touch.** `registration.ts` beyond H6, `pairing.ts`, `static.ts`, `headers.ts`, `sheet-routes.ts`, `sheets.ts`. The sheet's snapshot code in `handler.ts`, beyond H2's three calls. The page (`apps/sheet-page/`). `daemon.status` and every schema under `src/shared/ipc/`.

**Proves.**

- B.a: `GET /api/tasks` answers the snapshot the stand-in prints for the seeded store, and `GET /api/tasks/closed` its closed tasks.
- B.b: within a second of the store's replace, a paired live connection is sent a `board` message whose stamp differs from the last.
- B.d, each by a Node client that sends the request and sees it refused, for each of the board's five routes: a wrong, repeated or missing Host is 421, the shell at `/tasks` included; a read or an act with no credential, an unknown one or a revoked one is 401; an act whose Origin is absent or another's is 403; a read whose Origin is another's is 403; more than 64 headers is 431; `OPTIONS` is 405; an act larger than its bound is 413; an act whose browser is unpaired while its body is still arriving is 401 and reaches no door; every answer and every refusal of all five routes carries the standing headers; `/tasks` and `/tasks/<id>` answer the shell, `text/html`, byte for byte what `/` answers; a 200 of the four data routes is `application/json` and nothing else; a refusal is `text/plain`.
- B.i, on the stand-in staged with `done-current` and then `same-line-twice`: the pin's line posted once answers `applied` and the store gains exactly one outcome; the same bytes posted again answer the same verdict, the store is byte for byte what the first left, and the stand-in's record shows both calls were handed the pin's line.
- **The door reads what the tab wrote**: each line of the pin's `examples/rejected.json`, posted as its own bytes over a store seeded from the fixture that line names, answers `refused`; the stand-in was handed no `act`; `tasks/state.json` is byte for byte what it was. A pinned line the route takes arrives at the stand-in as the bytes that were posted.
- B.j: a daemon whose own environment and whose captured login shell both carry `CLAUDE_CODE_SESSION_ID` applies an act, where the stand-in exits 3 on seeing the variable.
- B.k: the registration appears at the first tick, parses under the sheet pin's surface schema, carries `reach: "local"` and the address `http://sheet.localhost:<port>/tasks`, and a later tick's `heartbeatAt` is later; a clean stop removes it; after a kill it stands with a pid that no longer runs; a `tasks` that is a link is refused and nothing is written through it; in a home that does not exist nothing is made.
- **The sheet's registration is untouched by the board's** (H1): with the board's write made to throw, with `tasks` a link, and with the board's removal made to throw at a stop, the sheet's file is written at every tick with a fresh `heartbeatAt`, its log line reads as on master, `daemon.status.sheetPage.registered` is true, and a clean stop removes the sheet's file within its bound.
- **The handler loaded before the bind** (§11): a `mawsd sheet browsers` asked before the listeners are up loads the handler; then the bind succeeds, the board's registration is written, a paired read of `/api/tasks` is answered, and a replace of the store sends that connection a `board` message. A daemon whose port is taken, its handler loaded by the same command, writes no board registration and runs no poll.
- **The live message keeps the holder's rules** (H2): on every connection the first frame after the proof is `paired`, and no `board` frame precedes it; a store replaced between the proof and `paired` produces none until `paired` is written; a `board` message leaves the connection's next `ready` and `changed` exactly as a run without the board gives them; a tab that answers no ping is ended at `silentMs` while the store is replaced every second.
- And: with the switch off, each board route is 404 for a paired browser, a paired connection is sent no `board` message, and no `tasks/` is made; a spine that cannot be had is 503 with its reason on each data route while the shell at `/tasks` still loads; the poll runs only while a paired connection is open; a daemon that serves no request still loads no chunk.

**Gate.** Class 1a; `e2e:sheet-page`, unchanged and green.

### M3 — The page's place for the board: its reads, its acts, its memory

**At its end.** A paired browser at `/tasks` reads the board and keeps it current, on the wire: at the place, at each `board` message, and every four seconds while it is on screen. An unpaired browser sent to `/tasks/t7` sees the pairing screen and, once paired, is still at `/tasks/t7`, having written nothing. No new act leaves a tab for a task it has not read on its present connection. The logic of an act (the line a press makes, what each verdict leaves on the card, the same bytes on a resend, when a `seen` goes) exists as pure functions a later surface imports. Under the bar the board's place is empty: nothing is drawn until M4.

**Touches.** `apps/sheet-page/src/` (new: `board/store.ts`, `board/host.ts`, `board/BoardView.tsx`, their tests; edited at §15's points: `route.ts`, `live.ts`, `api.ts`, `page-live.ts`, `App.tsx`, `views/Workspace.tsx`, and each exhaustive reading of `Place`); `src/renderer/src/task-board/` (new: `index.ts`, `host.ts`, `memory.ts`, their tests); `eslint.config.js` (the boundary's block); `apps/sheet-page/e2e/` (the rig's additions, `second-origin.mjs`, `strangers.spec.ts`, a new spec for the board on the wire).

**Interfaces.** Exposes §12 and §13's logic. Consumes §7, §9.

**Decisions.** P8, P11, P12, P13, P21 (the store's and the memory's part of each), and the holder's condition on H5. On the board's place the bar is drawn as on the overview until M4. A browser spec judges the page's reads by the requests and answers Playwright sees on the wire, since nothing is drawn to judge them by. What needs a press before M4 draws one is proven in the page's own test project, over the real live client, the real store and the page's host with a stand-in socket and fetch, as `page-live.test.ts` proves the sheet's wiring; M4 proves it again in a browser.

**Does not touch.** Any drawn component. The sheet's store, memory and views, beyond §15's wiring. The existing cases of `strangers.spec.ts` and `second-origin.mjs`. `R/sheet/`.

**Proves.**

- B.a, on the wire: a paired tab at `/tasks` is answered the seeded store's snapshot; a tab that never paired, sent to `/tasks/t7`, shows the pairing screen and holds that path after pairing.
- B.b: after the spec replaces the store, a read whose `seq` is the new one is answered within two seconds, with no reload.
- B.g: after the spec changes the asker's state in the stand-in's targets and leaves the store alone, a read that says `stopped` is answered within five seconds, and `tasks/state.json` is byte for byte what it was.
- **No press on a card older than its connection** (P21; B.g's other half), in the page's test project. A paired tab holds a task whose asker runs. The socket closes; while the tab is away the asker stops; a new socket proves and pairs, and the test holds the tab's first board read. While that read is held, `host.current` is false for the task and a new line handed to `host.act` makes no request. The read released with the asker `stopped`, the task is current and the same press goes. A line sent before the socket closed and never answered is offered again and goes as the bytes it was, held read or not.
- **An address writes nothing** (P2, P13). A paired tab brought to `/tasks/<id>` of a task that reads `updated`, by a load and by a link from the second origin, makes no request to `/api/tasks/act`; the stand-in is handed no `act`, and `tasks/state.json`, its `seenSeq` with it, is byte for byte what it was after ten seconds on that address.
- B.d, by a browser from a second origin (the page's name on another port, and `localhost`), added beside the sheet's cases, which run unchanged: the stranger's reads, its act and its preflight are 401, 403 and 405 on the wire, and the store's bytes do not move.
- B.f and B.h, in `memory.ts`'s tests: `press` builds a `done` and a `decline` with the revision of the task it was given and the `wake` it was given; `answered` on `stale` drops the pending act and keeps the note; on `closed` it adds K15's note. `wakeChoice`, for each class and each target the reader can give: a stopped asker this Mac would wake has a box, ticked on a blocking task and clear on another, and `wake` is the box as the person left it; a running, a held, an ended, an unknown and a threadless one have no box and `null`; a MAWS-run asker that is gone has the box where the host says MAWS wakes, and where it does not, no box and `false`, on a blocking task as on any other.
- And: `opened` answers a `seen` line once for an Updated task and none for one that is not, or a second time in a viewing; a tab on a sheet or the overview makes no board request in six seconds; a hidden tab makes none; no board request leaves a tab whose connection is not proven; an answer older than one already applied is dropped; `again` returns the same line with the same key, and a press after a verdict mints a new one; against a daemon whose switch is off, a paired tab is sent no `board` message, its store reads `on: false` and it makes no board request; `pathOf(placeOf(p))` is `p` for both addresses.

**Gate.** Class 1a; `e2e:sheet-page`.

### M4 — The board drawn: the list and the card

**At its end.** The board at `/tasks` is the look's (K1 to K18): the open tasks under their three headings in the command's order, the closed ones under their tab, the chosen task's card beside the list or in its place, with its body as Markdown, its history, what its asker is doing in words, the wake's checkbox for a stopped asker, and the three acts over one field. The components are the portable ones of §13, and desk-web's own test project renders them.

**Touches.** `src/renderer/src/task-board/` (`TaskMarkdown.tsx`, `TaskBoard.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `copy.ts`, `index.ts`, their tests); `apps/sheet-page/src/board/BoardView.tsx`, `apps/sheet-page/src/frame/` and `copy.ts` (K18: the bar on the board, and the link to it on the sheet's overview), `apps/sheet-page/src/styles/app.css` (the `@source` line); `apps/sheet-page/e2e/` (the board's specs; the pictures' spec gains the board's screens); `apps/desk-web/src/task-board-import.test.tsx` (new); `test/one-locale.test.ts` if the new directory is not already under a path it holds.

**Interfaces.** Exposes §13's components. Consumes §7, §12, §13's logic.

**Decisions.** P14, P16, P17, and the look, with the frames in hand: the composite's writer gives the executor the drawn example with the milestone, and nothing of it is copied into the repository. Where the frames and "The look" give no words, the string is the executor's own, marked so in `copy.ts`. What the door's rules fix, whatever is drawn: Decline cannot be pressed until there is text, and whitespace is text, as the door reads it; the field is held to 10,000 code points; the card draws the verdict the door gave and never one of its own; text an agent wrote (a title, an alias, an agent's name, a tag, sminos's `why`) is drawn as text. `opened` is called from a press of a row and from the first press or key inside a card, and from nowhere else (§13).

**Does not touch.** `R/sheet/`, the transcript's Markdown, the sheet's views beyond K18's one link. The service and the routes, but for a fault this milestone finds, fixed where it lives and reported.

**Proves.** In the browser suite, over the stand-in.

- B.a: under each heading the rows are the snapshot's tasks in `boardOrder`, each with its title, its project's name where the snapshot carries `project_name` and no project where it does not, its asker (the alias, or "session" and eight characters), "from" and the subagent's name where one asked, the state's word, its due date and "Updated" where the reader says so (K3 to K5). At 1280 px the list stands beside the card; at 480 px the list is alone and a row opens the task at `/tasks/<id>` (K1).
- B.b: a task added by a replace of the store is drawn within two seconds with no reload.
- B.c: Done with a typed note, for a running asker, hands the door exactly one line: `done`, the card's task and revision, the note as `text`, a fresh UUID, `wake: null`. The card then draws the act in its history with K13's line.
- B.e: an `https` link is an anchor with its host drawn beside it; a `mailto:`, a `javascript:` and a path link are `[data-link-refused]` with no `href`; raw HTML in a body is text, and an image with a remote address loads nothing.
- B.f: on the pin's `done-stale` step the card draws K12's note above the task's new text, and the typed note is still in the field.
- B.g: the row and the open card read stopped within five seconds of the stand-in's target changing, the store's bytes unchanged; and, in a browser, P21: with the daemon restarted, the asker stopped meanwhile and the tab's first board read held on the wire, the card's three acts cannot be pressed and no request reaches `/api/tasks/act`; the read released, the card reads stopped with its box, and Done goes.
- B.h: for a stopped asker the box is drawn, ticked for a blocking task and clear for a needed one, and a Done, a comment and a decline each carry `wake` as it stands, `true` or `false`; unticked on the blocking task, the line carries `false`. For a running asker, a held wake and an ended asker there is no box and the line carries `null`, each with K10's sentence. For a MAWS-run asker that is not running, on a blocking task, the page draws the sentence and no box, and a Done hands the door a line whose `wake` is `false`; the stand-in's `waiting --json` then holds that outcome with `wake: false`, so nothing is left for a later reader to start the session by. With the snapshot's read made to carry `wakesMaws: true`, the same page draws the box, ticked, and the line carries `true`: nothing under `apps/sheet-page/` knows which it is.
- B.i: after an `act` the stand-in was told to fail, the act is offered again and the second call's line is byte for byte the first's.
- **`seen`, by navigation and by interaction, against the store** (P13). A tab loaded at `/tasks/<id>` of an Updated task draws its card with "Updated" and the new comment marked "new" (K11), and after ten seconds the stand-in has been handed no `act` and the store's `seenSeq` has not moved. A press inside that card then hands the door one `seen` naming the snapshot's `seq`, and the store's `seenSeq` is that `seq`. From the list, a press of an Updated row sends one `seen`; a press of a row that is not Updated sends none; a second press in the same viewing sends none.
- And: Decline is unavailable with no text and Comment inactive (K8); a comment leaves the task open and is drawn in its history; the Closed tab lists the closed tasks newest first and its cards offer no act (K6, K14); a task that closed elsewhere while its card is open is drawn from `show --json`, and an act on it leaves K15's note at the list's head until closed; a tag chosen on a card filters the list and its chip removes the filter (K17); the tab's title carries the count of open blocking tasks (K18); the empty board, and each board that cannot be read, draw their words (K16); a board that is `unavailable` says so and returns by itself.

**Gate.** Class 1a; `e2e:sheet-page`; on the landing's head, also `e2e:desk-web`, `e2e:lane-a` and `e2e:supervisor-daemon`, unchanged and green.

### M5 — Live on the Mac runner with a real terminal session; the default turned on

**At its end.** The composite's acceptance for this child is seen with a real terminal session, a real model and the real `sminos`, on the project's Mac runner. `TASK_BOARD_DEFAULT_ON` is true, set after the live steps passed: from this landing on, the default daemon serves the board and registers it, and a terminal's line names it. Pictures of the built board are with the composite's writer. What was accepted as a limit is in the tracker.

**Touches.** `apps/sheet-page/e2e/board-live.rig.ts` and its config `apps/sheet-page/board-live.config.ts` (new; the config is its whole selection, so no gate runs it), built on the sheet's live support (`e2e/live.ts`, `e2e/observe.ts`); `test/support/sminos-board-barrier.sh`; `src/services/task-board/on.ts` (the constant, and its test); `docs/tech-debt-tracker.md`; this document's Progress and Outcomes.

**Decisions.**

- **The run has an engine configuration of its own, with the plugins installed in it.** A background wake does not carry `--plugin-dir` (B1's execution document, its M2's live check): a session woken by the door starts with whatever plugins its configuration home has installed. So the rig makes a scratch home whose engine configuration holds the sminos plugin and the `task` plugin, installed at user scope from the doperpowers checkout's own marketplace and enabled in that configuration's settings, at the pin's commit or later on `main`. The first session and the woken one both load them by that road, and no session of the run is given `--plugin-dir`. The sminos home, the project and the profile are scratch too, and `mawsd` is a private one on a port of its own: never the runner's own daemon, home or configuration. The model's credentials are the runner's, as the sheet's live run had them; none is named in the repository.
- **A wake is evidence only once it is shown to have run inside that scratch.** Before step 9 counts, the rig reads from the woken process itself: its engine configuration home is the scratch one, its `SMINOS_HOME` is the scratch one, its model environment is the run's, and its transcript lies under the scratch configuration. A session that started under any other configuration is a fault of the setup, reported as that, and proves nothing of the board.
- **The woken session is the run's to end.** The sheet's live support ends the engine processes of its own tmux panes; a session the door wakes runs in the background, outside every pane, and would outlive the run with a scratch home under it. So before Done is pressed in step 9 the rig registers a `finally` for it: it finds the background process of the scratch session by the session's id, takes it for the run's only when its configuration home and its `SMINOS_HOME` are the scratch ones, ends it, and waits until it has exited. The scratch home is removed only after that, and a process that cannot be shown to be the run's is left alone and reported.
- **The project's log is read whole, by identity.** `sminos chat` by default leaves out events written under the reader's own writer, and the door writes a notice as the machine's own, so the default window shows the rig none of them. The rig reads `sminos chat --since <the run's start> --json` and knows an event by its writer and `seq`.
- Nothing that two parties race for is left to timing: the daemon is started with the barrier in front of the real command, and the asker's own change waits behind a signal of the rig's (steps 6 and 7).
- A refusal is read as one only while the daemon is known to answer: the strangers' step follows a paired request that got its 200 from the same daemon.
- The constant is turned on in the landing's last commit, after the steps passed and after the composite's writer has said the built board's pictures stand (the owner's eye is theirs to ask). If a live step fails and is not fixed, the landing closes with the constant false.
- Limits logged in `docs/tech-debt-tracker.md`, one row each, beside M1's and M2's: the registration says the board is reachable, not that MAWS can run `sminos` or that the spine will load; nothing of the board is kept across a reload, so an unsent note is lost and a comment can be doubled; the board on another profile's `mawsd` is reached only under the switch; a MAWS-run asker gets no wake box on the page until B3's waker says it wakes, and an act on its task asks for no wake; and whatever the run finds.

**Does not touch.** Anything a milestone before it built, but for a fault the live run finds, fixed where it lives and reported. `SHEET_PAGE_DEFAULT_ON` and every setting of any session.

**Proves.** B.a to B.k, by the steps quoted under Concrete Steps, in addition to the gates of M1 to M4 on the landing's head.

**Gate.** Class 1a and `e2e:sheet-page` on the landing's head; the live steps on the Mac runner.

## Concrete Steps

A gate tests the committed head. All commands are run from the worktree's root; nothing here builds or runs the product on the owner's MacBook. The transcripts are what the milestones' tests pin; the executor corrects this section to what was built.

**The pin (M1).** From a doperpowers checkout that holds the merge commit:

    mkdir -p test/fixtures/task-board/set
    git -C <doperpowers> archive 5b735a282b97ee854c741fd8b587134eace4a4e3 sminos/types/tasks | tar -x --strip-components=3 -C test/fixtures/task-board/set
    # then the pin's own test recomputes f0a07977a14eacb0926c57f720d1960c5701238b0f7bba61fad87a96f38b12e3
    # (version 3; where a later version is current, its merge commit and its digest)

**The gates.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a              # M1
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page          # M2, M3, M4
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page,e2e:desk-web,e2e:lane-a,e2e:supervisor-daemon     # landing B2a's head
    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page          # landing B2b's head

A red `e2e:lane-a` or `e2e:supervisor-daemon` on the macOS lane is taken to CI-opt before anything is changed for it (MAWS #891).

**What M2's answers look like**, as the process-level suite's client sends them and as M5 sends them with `curl` at the live daemon (`P` resolves the name to loopback; `O` is the page's Origin; `A` a paired credential's header; an act's body is the line itself, sent with `--data-binary`):

    GET  /api/tasks            with A                          200  {"ok":true,"board":{"v":1,"seq":…,"tasks":[…]}}
    GET  /api/tasks            with no credential              401
    GET  /api/tasks            Host: 127.0.0.1:<port>          421
    GET  /api/tasks            with A, Origin of another port  403
    POST /api/tasks/act        with A, no Origin               403
    POST /api/tasks/act        with A and O, <a pinned comment line>               200  {"ok":true,"verdicts":[{"v":1,"key":…,"act":"comment","verdict":"applied",…}]}
    the same request again                                     200  the same verdict; the store as it was after the first
    POST /api/tasks/act        with A and O, <the same line, its revision written 2.0>   200  {"ok":false,"why":"refused",…}; no command ran, the store unchanged
    POST /api/tasks/act        with A and O, a `shown` line    200  {"ok":false,"why":"refused",…}; no command ran
    GET  /tasks/t7             no credential                   200  the shell
    cat <sminos home>/tasks/surfaces/*.json                    {"v":1,"name":"mawsd-…","pid":…,"url":"http://sheet.localhost:<port>/tasks","reach":"local","heartbeatAt":"…"}

**M5.** On the Mac runner, with the tree built from the landing's head and `<doperpowers>` the checkout M5 names. The rig drives the browser steps in Playwright's Chromium and the terminal in a tmux server of its own, from the scratch M5's Decisions describe, and leaves one picture or text file and one line of evidence a step in a new directory outside the checkout. `D` is the daemon: a private `mawsd` with `MAWS_SHEET_PAGE=1`, `MAWS_TASK_BOARD=1`, a port of its own, the scratch configuration and homes, and `MAWS_SMINOS_CLI` naming the barrier in front of the installed plugin's `sminos`. Each step asserts what the store, the transcript, the terminal and the page show.

0. **The setup, checked before anything is read off it.** The scratch configuration lists the sminos and `task` plugins as installed at user scope and enabled, at the pinned commit. A session started in the scratch project with no `--plugin-dir` shows sminos's start guide, and `sminos` run from its shell is the installed plugin's.
1. `D` starts; `mawsd status --json` reads `listening`. `<sminos home>/tasks/surfaces/` holds one file whose `url` is the board's address and whose `reach` is `local`, beside the sheet's own registration under `sheet/surfaces/` (B.k).
2. A terminal session in the scratch project, function hooks on, is asked to run in one Bash call the composite's A1: `task assign-human --class blocking --title "Log in to the console" …` with a body that holds an `https` link, a `mailto:` link and the sentence that says when it is done, `task assign-human --class needed --due <date> --title "Rotate the key"`, and a second blocking one, `--title "Approve the invoice"`. Each prints an id. The terminal's line reads `3 tasks for the human (2 blocking) · http://sheet.localhost:<port>/tasks`, and `sminos task status --session <session> --json` names the same address: the command's own reader took the registration (B.k).
3. That address in a browser context that never paired: the pairing screen. `mawsd sheet pair`, the code typed: the board, at the same address. It lists the three tasks under their headings, the blocking ones first, each row with what `sminos task list` prints for it (the title, the project's name, the asker's alias, `running`, the due date) (B.a). The first blocking task's row pressed: its card, whose body's web link shows its host and whose `mailto:` link is text (B.e).
4. The agent is asked to run `task revise` on the needed task with a new title. The row reads the new title and "Updated" within two seconds, timed by the rig from the command's return, with no reload (B.b). The tab is then loaded at that task's own address: the card shows, "Updated" stands, and after ten seconds `sminos task list` still prints `Updated` for it. One press inside the card: `sminos task list` no longer prints it (P13).
5. **The strangers, while the daemon is known to answer** (B.d). A credential paired by `curl` reads `/api/tasks` with 200. Then the lines above read 401, 421, 403 and 403, and a `done` whose revision is written `2.0` is answered `refused` with the task still open. Then the second origin's page, opened in the paired browser, tries the board's reads and its act: on the wire the reads are 401 and the act 403, and `tasks/state.json` is what it was.
6. With the barrier's file absent: a comment typed on the first blocking task and sent (held). The same bytes are sent again by `curl`, read by the rig from the held request. The barrier's file is made: both answers are the same `applied` verdict, and `sminos task show` prints one comment (B.i).
7. **A stale Done, with nothing raced** (B.f). The barrier's file removed. The agent is asked to run one command that waits for a signal file of the rig's and then runs `task revise` on the needed task's body; the rig waits until that command is seen waiting. Done is pressed on the needed task: held at the barrier, the line naming the revision the card shows. The rig makes the signal file, and waits until `sminos task show <id> --json` reads the next revision. Only then is the barrier's file made: the card draws K12's note above the new body, the typed note is still in the field, and the task is still open.
8. The terminal is closed. Within five seconds, timed by the rig from the process's exit, the first blocking task's row and its open card read stopped; `tasks/state.json` is byte for byte what it was before the terminal closed (B.g). The card draws the wake's box, ticked, with its sentence (B.h). **A wake declined is stored as declined**: on the second blocking task the box is cleared and the task declined with a reason. `sminos task waiting --json` holds that outcome with `wake: false` and `send: null`, the verdict's `told` was `next-start`, and after fifteen seconds no process holds the session.
9. `D` is restarted with `CLAUDE_CODE_SESSION_ID` set to a stand-in id in its environment; the tab returns by itself, and the card's acts cannot be pressed until its first read on the new connection has landed. **The baseline**: `sminos chat --since <the run's start> --json` for the project, every event kept by its writer and `seq`; it holds the `tasks` notice step 6's comment sent, and no notice for step 8's decline. **The teardown is registered** (M5's Decisions). Then Done on the first blocking task with the note "logged in with account B", the box untouched: the line carries `wake: true`, and the card draws the act with K13's line for a wake (B.j: the door applied it). Then the setup's check on the woken process, and only if it holds, A4's effects, each seen (B.c): `sminos list` shows the session running in the background; its transcript's first message is the notice `[tasks v1] The human marked t<n> done, a task you assigned. Read it: sminos task show t<n>`, and its start context names the same act, and step 8's decline with it, neither with a title; `sminos task show t<n>`, run in the session, prints the note; `sminos task show t<n> --json` shows the outcome's `send` as `sent`, how `notice`, not for the live alone, and its `shown` naming the session; **the same `chat --since … --json` read again holds exactly one event the baseline did not, by writer and `seq`: a `tasks` notice, the Done's, addressed to the asker's session; and the note's text is in no event of the log**. By hand beside it: `CLAUDE_CODE_SESSION_ID=<the stand-in id> sminos task done t<m>` exits 3.
10. **Last, since it ends the daemon.** `D` stopped with SIGTERM: the board's registration and the sheet's are both gone, and `sminos task status --session <session> --json` answers `"board": null`. `D` started: both files are back and the command names the address again. `D` killed with SIGKILL: the file stands, and the command answers `"board": null` at once, its pid no longer running (B.k).
11. The rig's pictures of the board's screens, at 1280 px and at 480 px, copied off the runner outside the repository, to the composite's writer.
12. Once the steps passed and the pictures stand: `TASK_BOARD_DEFAULT_ON` set true with its test, and the landing's gate on that commit.

If step 0 fails, or step 9's session does not start in the background inside the scratch, the run stops there and is reported: A4's effect is seen, not inferred from the verdict. However the run ends, its `finally` has ended the woken session, shown to be the scratch's own, and seen it exit before the scratch home is removed.

## Outcomes & Retrospective

Pending: written when the child closes.

## For the composite's writer

Each entry is a sentence of the composite this child's work makes false or incomplete, with the replacement proposed.

1. **B2's Status and Edges, and the Tracking Map's row.** Its external edges are met: the sheet's C4 is landed whole (MAWS #886, #894) and C3's first landing with it (#879). Proposed: the edges read as met, and the row names the document: "its execution document is `docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md` in MAWS, on the branch `task-board-b2`"; whether it reads dispatched is the writer's to say.
2. **X1 and X3, as the composite states them at the parent pin.** They give the set at version 2 and a reader's task without a project's name. The set is at version 3, with `project_name` beside `project` on a reader's task and on its target (doperpowers #674, digest `f0a07977a14eacb0926c57f720d1960c5701238b0f7bba61fad87a96f38b12e3`), and B2 pins it (P16). Proposed: X1's version and digest brought up to it, and X3's "each task with its target" to say "and its project's name".
3. **B2's Acceptance, "shows as stopped within five seconds", against X3's "the reader's own interval (five seconds while a board shows)".** An interval of five seconds and a read's own time cannot meet a bound of five seconds seen on the page. B2 reads every four (P8). Proposed for X3: "(at most five seconds while a board shows)".
4. **D5, "MAWS-run, its process gone … MAWS brings the session up when the act asked for a wake (B3)", as a card reads it before B3 lands.** The look gives a MAWS-run asker the same wake box as any stopped one. Until B3 nothing brings such a session up, so the page draws the sentence without the box and sends `wake: false`, behind a word of the surface's host (`wakesMawsSessions`, P12) read from the board's own read (`wakesMaws`), which B3's waker sets when it runs. The `false` matters to B3: a `null` on a blocking task is stored as a wake, which `waiting --json` would still offer B3 for acts made before it landed. Proposed for B2's section: "for a MAWS-run asker whose process is gone the page offers no wake until B3 has landed and its acts ask for none; the session is told at its next start."
5. **Cross-Child Contracts name no contract for the board's components**, which B3 and B4 import. Proposed: "X8 — The board's components. `src/shared/task-board/` and `src/renderer/src/task-board/` (through its `index.ts`) in MAWS: the model held to X1, the board's order, the door's lines, the card and the list, the surface's host and memory. Owner B2; consumers B3 and B4, which import them as they stand. B3 also calls the service B2 puts on the spine (`SpineRoot.taskBoard`) and adds the wire over it."
6. **The Ordering map and B3's Edges.** With the components and the service B2's, B3 is blocked by B2's first landing. Proposed for B3's Edges: "blocked-by: … B2 (its first landing: the components and the service)", and the map's B3 line drawn after B2.
7. **D8, "The local page: `mawsd`'s page server carries the board as a page of its own under the sheet page's origin, pairing and four rules".** Proposed to add: "at `/tasks`, a task at `/tasks/<id>`, in the sheet page's own bundle; served and registered by default from B2's second landing, before it only under `MAWS_TASK_BOARD=1`, and turned off in any `mawsd` by `MAWS_TASK_BOARD=0`."
8. **X4, "exists while the server runs" (B2's Acceptance).** As built it is written while the page server listens and the board is on, and removed at a clean stop. It says the board is reachable, not that MAWS can run `sminos` there (a `sminos` installed for one project only is never run by MAWS: C3's S2) or that the spine will load; the page says which when opened. Proposed for X4: "It says a surface is reachable, not that it can read the board."
9. **B2's advisory inheritance, "it reads again when the file's `seq` moves".** The page server never opens the file, so it does not know `seq` until a read: it watches the file's stamp (P7). Proposed: "when the store's file is replaced".
10. **D8, "The board: the open tasks across sessions", beside D3's "a read-only list of what was closed".** The look gives the closed tasks a tab of the board (K6), read from `list --closed --json`. Proposed for D8: "and, under a second tab, the tasks closed within their 30 days, read-only."
11. **D4, `shown`.** The door takes a `shown` from any caller that is no session. B2's routes refuse one from a browser (P10). Proposed for X2: "A surface that draws the board for a human sends no `shown`; it is a deliverer's."
12. **D4, `seen`: "the human opened the card".** An address can open a card, and another site can bring a paired tab to an address. B2 sends `seen` only for an act of the person's own in the surface (P13): a press of the task's row, or a press or a key inside its card. Proposed for D4: "`seen` (the human opened the card by an act of their own on the surface; a card an address opened sends none until they touch it)".
13. **X2 and D4, a line's `wake`.** With the wake drawn as a checkbox (the owner's answer), B2 sends `wake` as the box stood, `true` or `false`; `false` for a MAWS-run asker the page offers no wake for; and `null` only where there is no choice to show (P12). Nothing in the composite is false by it; D4's "or `null` for the default" reads as the case with no choice shown.
14. **X1, the set's door fixtures.** Every door fixture of versions 2 and 3 carries `wake: null`, so nothing pinned shows a line whose `wake` is `true` or `false`, which is what a card sends for a stopped asker. Taken by the composite's writer for version 4: a `done` on a blocking task with `wake: false`, and an act on a task that is not blocking with `wake: true`, each with its `after`. Until it is the pin, B2's stand-in takes such a line by the README's sentence alone (§14). The entry leaves this list when the pin is version 4.
