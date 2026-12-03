# The Task Board on the phone and on other machines (2026-12-03)

> **Parent:** the Task Board composite, `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child B4, parent pin `5ab52ca0f` (doperpowers `main`). **Level name:** B4 of the Task Board. **Consumes:** the store, the door and the readers as B1 built them (the parent's X1 to X3, the published set at version 7); the board's service, model and components as B2, B3 and B6 landed them (the parent's X8: `src/services/task-board/`, `src/shared/task-board/`, `src/renderer/src/task-board/`); B7's files and frames as its execution document says they will stand (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md` in doperpowers); the remote endpoint and its offer table (`src/endpoint/`), the sealed channel (`apps/org-protocol/`), desk-web's cards (`apps/desk-web/src/cards/`) and the hub (`apps/desk-hub/`) as the question sheet's C6 left them (`docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

## Purpose

The owner supervises sessions on several machines and is often at none of them. A blocking task stops an agent until the human does something in the world, and today that task is seen only on the machine it was assigned on: its terminal, its local page, the MAWS app running there. A session that stops on a login wall while the owner is out waits until they are back at that machine.

After this unit the phone is told when a blocking task appears on one of the owner's machines; the phone's web app lists the open tasks of every machine the owner owns and completes, declines, comments on and reopens them under a passkey; and the MAWS app on one Mac lists and acts on the tasks of the owner's other machines beside its own. The asker is told as it is told from any surface, because every act still goes through the door on the task's own machine.

**How to see it working.** A terminal session on a second Mac assigns a blocking task and stops. The owner's locked phone shows one notification. They tap it, read the task, press Done with a note and confirm with Face ID; the session on the second Mac starts in the background with the board's notice as its first message. The same task was on the Tasks page of the MAWS app on the first Mac the whole time, and is now under Closed there.

**What it must not be.** Not a second store: a machine's board is kept on that machine alone, and nothing here copies it to the hub, to the phone or to another Mac. Not a second way to act: the door on the task's machine is the only writer (the parent's X2). Not a second delivery: the asker is told by sminos on its own machine, as from the command line (the parent's D5). Not a widening of who the board is for: it is its machine's owners' (section 2).

## Parent-Level Acceptance

The unit closes when each line holds, seen and not inferred. The parent's A11 is lines 1 and 3 together.

1. **The phone.** A member who owns a machine sees its open tasks in the phone's web app, the blocking ones first, opens one, reads its body and its comments, comments, marks it done with a note and the wake choice, declines it with a reason, and reopens a closed one, each act under a passkey gesture. The asker is told as the parent's A4 says. It holds for a task of a terminal session and of a MAWS-run session, running or stopped, and for a task whose session has ended.
2. **Another machine.** In the MAWS app on one Mac, the Tasks page shows the open and the closed tasks of the owner's other machines, each named by its machine, and every act a local card offers is offered there. A session of another machine that holds an open blocking task shows the task's mark, and opening the mark opens the board at that task.
3. **Once.** An act sent again over the remote path (a lost acknowledgement, a reload of the phone's page, a second press, a link that dropped and returned) is applied once and answers what it first answered.
4. **The push.** A blocking task assigned on a machine where no app, no channel and no session's work is open raises one notification on the owner's phone. The same task raises no second one when the machine's daemon starts again, when the task gains a comment, or when the owner reopens it themself.
5. **Whose board.** Only a machine's owners read its board or act on it from elsewhere. Every other member, whatever they hold on the machine's sessions, is refused with one answer that says nothing of the board, and is sent nothing of it. A machine set read-only refuses every act.
6. **A task stays off the hub.** Nothing the hub stores or logs holds a task's title, body, comment, note, tag or file. What it learns is a number (section 8).
7. **Files and frames.** On both remote surfaces a task's pictures and video are drawn where its body places them and a block of HTML runs in a sealed frame, under the rules the parent's D8 and D9 give a local surface.
8. **Nothing in use changes.** A device, a phone page and an endpoint of before this unit, in any pairing with a newer one, are sent nothing they would find malformed, and today's cards, sheets and boards work for them as before. A machine whose board is switched off shows no board elsewhere.

## Grounding Baseline

Read on MAWS `origin/master` at `a8091019d` and doperpowers `origin/main` at `5ab52ca0f`, 2026-12-03.

- **No remote hop knows the board.** `src/endpoint/offers.ts` has no `taskBoard` row, so all five commands answer `not-offered` to every remote caller (`test/endpoint/task-board-remote.test.ts`). Behind that stand five `NO_RULE` rows (`src/endpoint/by-effect.ts`) and declared floors that are session ranks (`view` for the four reads, `approve` for the act: `src/shared/ipc/grades/task-board.ts`). A row whose target is the machine cannot reach those floors: `authorize` answers `no-target` for a session rank with no session before it reads an effect's rule (`#stands` in `src/endpoint/authorize.ts`).
- **The endpoint already knows a machine's owners and has rows that are theirs alone.** `machineOwnerMembers` (`src/endpoint/grants.ts`) gives a machine's member owners, the admins of an org-owned one, or a delegation's owners. A row marked `owners: true` is refused `owners-only` to everyone else at the first step, before a grade or anything of the machine is read; `SessionRanks.ownsMachine()` answers the same question synchronously wherever a result is handed to a channel.
- **The phone's class holds nothing that is not a session's.** A `web-cards` device names six commands at most (`WEB_CARDS_SHEET`), subscribes to the `cards` view of a session its member owns and to no machine feed, opens no stream, and proves presence with a WebAuthn assertion over each act's digest (`authorize.ts`, `src/endpoint/step-up.ts`). Any member's paired phone can open a channel to any machine of the org; each request is decided on its own.
- **A board's read is the whole model.** `taskBoard.board` answers every open task whole, body and comments with it (`BoardSnapshotSchema`, `src/shared/task-board/model.ts`): up to 500 tasks, each with a body of up to 20,000 characters and comments without a bound on their number. A sealed message is at most 4 MiB (`MESSAGE_MAX_BYTES`, `apps/org-protocol/src/channel.ts`).
- **The board's service is on the spine, and its watch reads by a stamp.** `TaskBoardService` runs `sminos task list|show --json` and hands lines to `sminos task act`; `watchBoard` takes a `stat` of the store's file every 500 ms and reads again every 30 s for what changes with no write (`src/services/task-board/watch.ts`). The spine is released when the machine is quiet, and nothing follows the store then.
- **The app's board is this machine's alone.** The renderer's store holds one state, one snapshot and one memory, drops a `taskBoard.changed` from any other machine, and passes no machine to a call (`src/renderer/src/stores/task-board.ts`); the destination `{ kind: 'taskBoard', task }` names no machine; `BoardMemory` is keyed by a bare task id, and a task id is unique only on its machine. Main's link refuses a command whose grade is not plainly `list` or `view` (`dispatchOverLink`, `src/main/machines/remote/dispatch.ts`); the sheet's adapter (`src/main/lane-b/remote-sheet.ts`) goes around it through `callOverLink`, gated on the peer's capability.
- **A blocking task's mark already crosses.** B3 projects each open blocking task as an attention item of kind `async_input` with the id `board:<task id>`, always silent, and the endpoint's `attention` feed keeps any item that is not a sheet item for a member who may view its session (`src/services/task-board/attention.ts`, `src/endpoint/attention-feed.ts`; read from the code, shown by no endpoint test). Another Mac's app counts it in Needs you and, for want of a board, opens the session (`localTaskOf` answers null for another machine's address). Main's notifier passes over every board item, this machine's and another's.
- **The hub's vocabulary is sessions.** The endpoint tells it `{ t: 'notify', session, project, kind, pending }` and nothing else that counts; the Machine object keeps one number a session; a push goes to the owners a session's listing names, with the payload `{ kind, machine, project, session }`; the service worker accepts exactly those four keys, writes fixed words for each kind ("A session is waiting for your answer"), and derives the tap's address from them (`apps/org-protocol/src/relay.ts`, `apps/desk-hub/src/objects/relay.ts` and `registry.ts`, `apps/desk-web/src/sw/notice.ts`). Nothing is kept or pushed for a machine as such.
- **desk-web holds none of the board in production.** One test imports the components (`apps/desk-web/src/task-board-import.test.tsx`); no route, no host and no Tailwind source names them. Its routes are the grid, the org, a project and the cards (`apps/desk-web/src/shell/layout.ts`); `apps/desk-web/CLAUDE.md` keeps the cards maintained and every other view frozen, a change there reported to the owner before it is made. The hub serves the web app with no content policy and from one origin.
- **sminos already takes a remote registration under SSH.** `board_of` (`sminos_tasks.py`, doperpowers) reads the registrations under `tasks/surfaces/` in the sheet's first form, `mawsd`'s first: under `SSH_CONNECTION` only an alive one whose `reach` is `remote` suits, and none exists, so a terminal's line there names `sminos task list`. Not under SSH any alive one suits, so a remote one is taken there only where `mawsd`'s own is not alive.
- **B7 pages a file's bytes.** Its wire, as planned, reads a file in pieces of at most 1 MiB (`taskBoard.file`, a call) and stages one in steps of the same size (`taskBoard.stage`, graded as an act), each with a `NO_RULE` row and no offer.

## Design

Grades: a decision marked **[binding: reason]** is one only the whole picture could settle, and a child does not reopen it. Everything unmarked is advisory inheritance: a child may overturn it with evidence, saying so in its own document and listing the sentence for this document's writer. Four decisions wait for the owner; each is written as recommended and marked **open: the owner's**, and its section says what the other answer changes.

### 1. The carrier

A board is read and acted on from elsewhere through its machine's **endpoint and its spine's task-board service** **[binding: both surfaces rest on it, and it is what keeps the door the only writer]**. The service is already MAWS's one reader of the board and its one path to the door, and the endpoint already routes calls and acts to the spine and keeps a ledger of the acts.

No copy of a board is kept off its machine. A surface holds what it last read while it shows it. A machine that no link reaches is shown as not reachable, with nothing of its board and no act offered, and a machine that runs sminos without MAWS's endpoint is reached by nothing here. Carrying tasks through sminos's project logs or a store on the hub was weighed and lost: the hub would hold every task's text, a second store would have to agree with the first, and an act could still be applied only where the door and the asker are.

### 2. Whose board

**A machine's board is its owners', and no one else's [binding: the composite's writer's ruling of 2026-12-03; it is what both surfaces, the push and the phone's class are cut by].** A remote caller reads the board and acts on it only as one of the machine's owners, as the org's head gives them at that moment. Every row this unit offers is an owners' row, and every result that carries anything of the board (a call's answer, a feed's message, an act's completion, a query's reply) is handed to a channel only while its member is still an owner in that step.

The reason is the parent's: a task is the human's to-do and the asker only its return address (D1), and every session on a machine runs as that machine's owner (D9), who already sees the whole board at the machine. So the rule elsewhere is the rule there. It is also the rule with nothing to leak through: there is no cut by task, so no count, order, timing or refusal can tell a caller about a task they may not read. The question sheet's C6.1 met eight review findings of exactly that kind on its cut by session.

The alternative weighed: a task follows its asking session's standing (`view` reads it, `approve` acts on it, the floors B3 declared), with the owners holding every task. It is the better rule once members who do not own a machine run sessions on it and must complete those sessions' tasks themselves. The org has one human today. It is deferred, and it can be added without changing the wire, since a caller is already sent a view cut for it (section 4).

What follows from the rule:

- **A caller's lines.** A remote act carries a `done`, a `decline`, a `comment`, a `reopen` or a `seen`. A `shown` and a `tell` are a deliverer's (the parent's X2) and are refused, as the service refuses them from a window.
- **Presence.** An owner's native device acts with no step-up, as an owner's own approvals need none. The phone's every act carries an assertion (section 7).
- **The machine's policy stands.** A read-only machine refuses every act, a `seen` among them.
- **Who acted is not recorded.** The door's line names no member, and the store none (Deferred).
- **A blocking task's mark.** From B4.1 the `attention` feed sends a board item to the machine's owners alone. Today it goes to whoever may view the item's session, which tells a member that a task waits on a board they may not read, in words that say it is for them.

Advisory: the rows carry a machine grade of their own in the offer table, in place of the declared session floors, and B3's `NO_RULE` rows end; which grade spells "an owner's act, refused by a read-only machine, with no step-up" is the endpoint's holder's to say.

### 3. What a native device may ask

| name | kind | what it is |
|---|---|---|
| `taskBoard.state` | call | whether the board is on, the store's `seq`, the counts of open and blocking tasks, whether MAWS on that machine wakes a MAWS-run session |
| `taskBoard.view` (new) | call | the open tasks or the closed ones, as section 4 gives them, with the version of the set the machine's reader implements |
| `taskBoard.task` | call | one task by its id, for a card an address opened |
| `taskBoard.act` | act | lines for the door; its result is the door's verdicts |
| the `tasks` feed (new) | subscription | the machine's board state at each change, as `taskBoard.changed` tells this machine's windows |
| `taskBoard.board`, `taskBoard.closed` | – | offered to no remote caller: each answers the whole model (section 4) |
| `taskBoard.file`, `taskBoard.stage` | – | B4.5 |

A capability, `rl2.tasks`, is listed by an endpoint that offers these and by a device that reads them. A device asks nothing of the board from an endpoint that did not list it, and an endpoint sends a device that did not list it no `tasks` message: an older build closes the channel on a feed name it does not know. A machine whose board is off answers `{ on: false }` to the state and has nothing else to say.

### 4. The remote view, and size

**No content of a store can make its board unreadable from elsewhere [binding: it is what keeps a busy board answerable, on both surfaces].** The whole model does not fit a sealed message, so a remote caller reads a view:

- the tasks of one list (the open ones, or those closed within their 30 days), each as the reader gives it, in the board's own order, cut into pages by their encoded size with no task split;
- a task that alone is too large for a page arrives as a stub, with its id, title, class, state, revision, times and target, and its card says it is too large to show on this device and offers no act, since nothing of it was read; the tasks after it still arrive;
- each page names the cut it belongs to, how many pages that cut has and the store's `seq` it was read at (which a `seen` names), and a surface takes the pages as a board only when it holds every page of one cut, keeping what it had until then;
- a caller that names the cut it holds is answered that nothing changed, in a few bytes, so a surface can ask again on the reader's interval (the parent's X3: at most five seconds while a board shows) for what changes with no write: a session stopping, a thread ending.

The cut is named by a digest of the view and not by the store's `seq`, which does not move when an asker's state does. The feed tells that the state changed; a surface then reads the view it shows.

### 5. Acts, and once

**A key is the surface's, and the door's answer to it is the only verdict [binding: the parent's X2 and D4, carried over the remote path unchanged].** A surface mints the key at the press and keeps the line with its key until it is answered, as B2's components already do. The endpoint's ledger answers a replay of the same operation without reaching the door; the same line under a new operation reaches the door, which answers its first verdict and changes nothing. So the remote path adds no rule for "once": it must only never write a line again under a new key.

The conditions the components read "on the connection a line would go out on" (a task read there, a door that takes a reopen, later a service that takes files: the parent's X2 and X3) are read, for a remote board, on the present generation of the link or the channel: a view read before a relink proves nothing after it. Whether a card offers the wake for a MAWS-run asker comes from the task's own machine, in its state. The wake itself, sminos's or MAWS's waker, runs on the task's machine, and nothing of it crosses.

An act is stored in the machine's ledger with the machine as its target, and a query of it is answered to the member who sent it while they are still an owner.

### 6. The MAWS app, for other machines' boards

Main gains an adapter for the board over a machine link, beside the sheet's: the calls, the act, the feed, each gated on the peer's `rl2.tasks`. The renderer's store holds a board per machine; the page's destination names a machine with its task; the Tasks row counts the blocking tasks of every machine the app holds a board of. A board item of another machine opens the board at that machine's task wherever the app holds that machine's board, and the session as today where it does not. The host a remote card gets opens links on this Mac. Once B7 has landed it also gives a remote card its frames, since a frame's document is the body's text and main seals it here; a file's bytes are B4.5's.

A machine that did not list `rl2.tasks`, or that this member does not own, has no board in the app, and the app asks it for nothing after its first refusal.

**One list across machines (open: the owner's; recommended).** The Tasks page is one list of every machine's tasks under the class headings, each row naming its machine where more than one is on the board, with a machine filter beside the toolbar's three. A task id is unique only on its machine, so the shared components key a task by its machine and its id, hold a draft and a pending act so, and ask the host of the task's machine: that is B4.0. The other answer, a board per machine behind a picker with each machine's counts, needs no change to the components and no B4.0, and can be built before B7 has landed.

**One notice for a new blocking task on another machine (open: the owner's; recommended).** The task's own machine raises its notification where the owner is not sitting. So the app raises one notice for each blocking task of another machine that it has not accounted for, never a second, with the account the sheet's "Notify once per question" keeps: per machine, by the task, across the app's restarts, a task met at first contact with a machine accounted for untold. The other answer keeps B3's rule: MAWS announces no task.

### 7. The phone

The phone's class is the narrowest the endpoint knows: a page whose code the hub serves and the endpoint does not trust, held by a passkey. Until now everything it holds is a session's. This unit gives it one thing that is a machine's **[binding throughout this section: the class's reach is security-relevant and is reviewed at the high rung]**.

**What it may ask.** While the endpoint serves the phone's board, a `web-cards` device whose member owns the machine may subscribe to the `tasks` feed, call the state, the view and one task, act `taskBoard.act` and query its own act. A second capability, `rl2.tasks-cards`, is listed only by an endpoint build that serves this and by a page that draws it, as `rl2.sheet-cards` is for the sheet. The names are the native ones on purpose: with no cut by task there is nothing a phone could learn by naming a view that it does not learn by being sent it, and one set of rows is one thing to review. Everything else the class is refused stays refused.

**What it writes.** One press is one act and one gesture. An act of the class carries exactly one line of the human's (`done`, `decline`, `comment`, `reopen`), and may carry one `seen` of the same task with it; any other batch is refused before the door is called. The assertion is over the act's digest, so it covers that line and no other. What binds the act to what the person read is the door's own revision check: a `done`, a `decline` and a `reopen` name the revision the card showed, and a task's title, body, class, due date and tags move only with its revision. The sheet's extra digest of a question as shown is not carried over: it exists because a dismissal names no revision and a question can be replaced under its id, and neither is true of a task.

**No gesture for reading.** A `seen` is a write, and every write of the class asks for an assertion; a passkey prompt each time a card is opened would be absurd. So the phone sends a `seen` only inside an act's gesture, and "Updated" on a task read on the phone clears with the next act there or when the task is opened on another surface. A short window in which one assertion covers several acts (MAWS #932) would let a `seen` ride it; that is that ticket's to design.

**The screen.** desk-web gains a place for the board at `/tasks/<machine ref>` and `/tasks/<machine ref>/<task id>`, with an entry in the top bar and the phone's menu, drawn with the shared components under a host of its own: its act seals the line with the assertion, its links open in a new tab with no opener, and it offers no file control until B4.5. It opens a channel to each machine the head says its member owns; the 5 to 6 seconds a channel takes to open over the hub today (MAWS #933) are felt once a machine, so each machine's part of the screen says it is connecting until its board arrives. Whether the phone shows one list or a board per machine follows section 6's answer. The board's code stays out of the grid's first load, as the sheet's does.

The look is the owner's: the phone's screens are drawn by whoever holds this document and put to them before B4.3 builds, as the app's and the page's were (the parent's R18), and that showing is the report `apps/desk-web/CLAUDE.md` asks for before a view outside the cards changes.

**What the browser keeps.** A line with its key and its operation, from before the act leaves until it is answered, so a resend after a reload is the same line; the note a person was typing; the sort and the class filter. Each under the member, the device's pairing and the machine together, removed at unpairing and never offered to another member, as the sheet's are. Nothing the board sent is kept: no title, no body, no project or tag name.

**The board's address.** While the machine's endpoint is enrolled, lists `rl2.tasks-cards` and is connected, it keeps a registration of the board with `reach: remote` under the sminos home (the parent's X4), whose address is that machine's board on the phone's web app. sminos's reader already takes one under SSH and needs no change, so a terminal's line there links to the board the person at the far end can open.

### 8. The count and the push

**A blocking task is counted and pushed from a machine where nothing is open [binding: it is the unit's promise to a person who has no surface open].** The count and the push cannot wait for a channel, an app or a loaded spine. The board's watch runs only while the spine is loaded, so the build that counts tasks also takes the store's stamp from outside the spine while it is released, and a stamp it has not accounted for loads the spine as an engine host's event does, waking no engine host. That reads nothing of the store: it is the `stat` the watch already takes.

**The count and the push are the machine's, not a session's (open: the owner's; recommended).** The endpoint tells the hub one number for the machine, its open blocking tasks, in a frame of its own. The hub keeps it beside the machine's presence and pushes to the machine's owners when a task is newly counted. The notification says that a task is waiting, in words of its own, and its tap opens that machine's board (section 7's address). The phone can then show how many blocking tasks each machine holds before any channel opens. This changes the hub's protocol, the hub and the service worker, and they are deployed before any machine's build counts.

Why not the sessions' counts, which the sheet rides: the hub pushes to the owners a session's listing names, and the service worker's words and the tap's address are fixed per kind. A task counted on its asking session's listing would be announced as "A session is waiting for your answer", would open that session's cards, and would not be announced at all where the session is private, in a project the machine does not relay, or ended, which are exactly the tasks no one is watching. That is the other answer: no change to the hub, at that price.

**Once.** A task is pushed when it comes to wait as blocking and the notifier had not counted it so: assigned blocking, revised to blocking, or reopened by its asker. A task the owner reopened themself pushes nothing, and neither does a comment, a restart of the endpoint or a reload of the spine. A task is kept as counted only when the hub has confirmed the frame that told it, so a crash between a send and its confirmation can push twice and never loses one. At the first start of a build that counts, the tasks found waiting are counted without a push. A fall in the number is told as a settlement, which pushes nothing.

**What the hub learns.** One number a machine. It is sent to the org's apps as today's session counts are, so a member who does not own a machine can learn that it holds blocking tasks, and nothing else. No title, no id and no project crosses.

### 9. Files and frames on the remote surfaces

Advisory in whole; B4.5 is cut when B7 has landed and its parts can be read as built.

- **Reading a file.** B7's paged read fits a sealed message as it is planned (a piece is at most 1 MiB), so a file crosses as an owners' call, a piece at a time, and is drawn from memory by B7's neutral component. A video's 64 MiB over a phone's connection is the one place a surface may decline to load: the card offers it by its name and size first.
- **Attaching from elsewhere (open: the owner's; recommended in B4).** From another Mac's app a staging is a run of pieces with no step-up. From the phone every act asks for an assertion, so staging in pieces would ask once a megabyte. A file's id is the SHA-256 of its bytes, so one gesture on the act that names the file already covers those bytes; whether the class may stage bytes with no gesture of their own, bounded as the store bounds them and removed in a day when no act names them, is the endpoint's holder's to accept. If it is not accepted, attaching from the phone waits for MAWS #932. The other answer keeps both remote surfaces to reading in this unit.
- **A frame on the phone.** In the app a frame is sealed here (section 6). The phone's page has one origin and no content policy, and a frame needs an address and a policy of its own off that origin (the parent's D8). So the hub serves a second origin that answers a frame's document under B7's one policy and nothing else, the document handed by the page and held for the frame's life only, so that a body still stays off what the hub stores. The phone has no main to filter a frame's requests by address, so it follows the local page's rule: `https` and `wss` alone.

Until B4.5 lands a remote card draws a file as its name and, on the phone, a block of HTML as its text, as the parent's X8 says a host without those members does.

### 10. What this design leaves out

- **A board for a member who does not own the machine** (section 2).
- **A machine that is off, or has no endpoint.** Nothing of its board is shown anywhere else.
- **The local page for another machine's board** (the parent's Deferred).
- **Who acted, by member.**
- **A task's words in a notification.** The hub learns a number.

## Children

### B4.0: The board's components hold several machines — plan

- **Purpose:** One list across machines needs components that tell one machine's `t7` from another's.
- **Acceptance:** In the components' suites: two machines that each hold `t7` draw two rows, each naming its machine; choosing one opens its card and no other's; a note typed on one is not the other's, and a pending act is kept and resent for its own machine alone; every line goes to the host of its task's machine, and what a card reads of its host (a task current there, a door that takes a reopen, whether MAWS wakes, later whether files are taken) is that machine's; the toolbar's machine filter narrows the list and is not shown where one machine is on the board; the line for hidden tasks counts across machines. A surface with one machine draws and behaves exactly as before this child: the local page's and the app's suites pass with no edit to what they assert.
- **Edges:** conditional-on: section 6's "one list" answered as recommended. blocked-by: `external:` B7 landed whole, since both change the card, its host and its memory. blocks: B4.2, B4.3.
- **Contracts:** owner of Z2; changes the parent's X8 in place.
- **Design inheritance:** section 6. Advisory: a task's key is its machine's address with its id, as `@shared/machine/address` already spells one; the host becomes a host a machine, behind one function the components call.
- **Required:** conditional: required where one list is the answer; absent where a board per machine is.
- **Status:** conditional; not-dispatched.

### B4.1: The endpoint carries the board — plan

- **Purpose:** An owner's device reads a machine's board, follows its changes and hands lines to its door, under one rule the phone's class can then be admitted to; and what both surfaces share exists once.
- **Acceptance:** In the endpoint's suites, with test devices over the sealed channel:
  - an owner's native device reads the state, both lists' views and one task, receives the `tasks` feed at a change, and acts; the door's verdicts come back as its result;
  - a member who is not an owner (one who owns a session there, one a grant gives a right on the machine, one who may view every session) is refused each name and the feed with the same answer and is sent nothing; a member who stops being an owner while an answer or a feed message is on its way is not sent it, and their subscription ends; such a member is sent no board item on the `attention` feed;
  - an act replayed under its operation id is answered from the ledger and does not reach the door; the same line under a new operation id reaches the door under the same key; a `shown` and a `tell` are refused; a read-only machine refuses every act; a query is answered to its sender while they are an owner;
  - a store whose open tasks exceed a page arrives as pages of one cut; a task too large for a page arrives as a stub with those after it, and its card says it is too large to show and offers no act; a surface handed one page of two keeps what it had; a caller naming the cut it holds is told nothing changed;
  - a device or an endpoint that did not list `rl2.tasks` is asked and sent nothing new; the phone's class is offered none of it; a machine with the board off answers that it is off.
  Live, on one Mac: a scratch native device against a real store and the real door reads a view, applies a Done with a note, and sends the same line again under a new operation: one outcome, one notice to the asker, the first verdict twice; sizes and times recorded.
- **Edges:** blocked-by: `external:` B7's first landing in MAWS merged (they share the wire's minor, the block in `by-effect.ts` and the service's files); `external:` the endpoint's holder's consent. blocks: B4.2, B4.3, B4.4, B4.5.
- **Contracts:** owner of Z1 and Z3.
- **Design inheritance:** sections 1 to 5, binding where marked. Advisory: the rows as owners' rows on the machine target (`ownersCall` is the shape of the reads); the feed modelled on the `sheet` feed without its cut by session; the view's pages and its reading modelled on the sheet's (`src/shared/sheet/`), as one pure function in `src/shared/task-board/`; `taskBoard.changed` leaves `CLIENT_RULES` in `src/main/machines/link-surface.ts` when the feed carries it.
- **Required:** required.
- **Status:** not-dispatched; waiting-external (B7's first landing; the holder's consent).

### B4.2: The MAWS app, for other machines' boards — plan

- **Purpose:** The Tasks page, the Tasks row and a blocking task's mark work for the owner's other machines.
- **Acceptance:** Acceptance 2, 3 and 8 in the remote e2e group: the Tasks page shows another machine's open and closed tasks as section 6's answer has them; a Done with a note reaches that machine's store and its asker; a line resent after a dropped link reaches the door once, under the same key; the Tasks row counts another machine's blocking task; another machine's board item opens the board at its task; a machine without `rl2.tasks`, and one this member does not own, shows today's behaviour and is asked nothing more; a machine whose link drops says so and offers no act until a view is read again; a block of HTML in another machine's task runs in a frame sealed on this Mac; with the notice answered as recommended, a new blocking task of another machine raises one notice and a reconnect raises none for a task already accounted for. This machine's own board passes its suites unchanged. Live on the owner's two Macs at recomposition.
- **Edges:** blocked-by: B4.1; B4.0 where it exists; `external:` B7 landed whole (both change the renderer's board store and the app's host); `external:` ux-wave's consent; the owner's look at the drawn frames. blocks: B4.5.
- **Contracts:** consumer of Z1, Z2 and Z3.
- **Design inheritance:** section 6. Advisory: the adapter beside `src/main/lane-b/remote-sheet.ts`, on `callOverLink`, `link.act` and `link.subscribe`; the store's partitions as `src/renderer/src/stores/sheet.ts` keeps its own; the account for the notice beside `src/main/attention/remote-questions.ts`.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.1.

### B4.3: The phone's board — plan

- **Purpose:** An owner reads and completes a machine's tasks from the phone's web app.
- **Acceptance:** Acceptance 1, 3, 5 and 8 for the phone's class, in the endpoint's suites and desk-web's e2e group with a virtual authenticator:
  - an owner's paired phone lists a machine's tasks, opens one, comments, marks it done with a note and the wake choice, declines it and reopens a closed one, each act under an assertion, for a task of a terminal session and of a MAWS-run one;
  - a phone whose member does not own the machine is refused and shown nothing of it; a valid assertion does not carry a second line of the human's, a `shown`, a `tell` or a lone `seen`; a `done` naming a revision the task has left is refused and the card draws the new text;
  - a line resent after a reload carries the same key and is applied once, and the fate of an act whose acknowledgement was lost is read by its query; a second member in the same browser is shown none of the first's notes or kept lines, and after a sitting with the board the browser's storage holds no title, body, project or tag of a task;
  - a machine no channel reaches is shown as not reachable with no act offered, and after a channel opens again a card offers no act until a view has been read on it;
  - the grid's first load keeps its budget and fetches no chunk of the board;
  - with an older page, an older endpoint and an endpoint that has B4.1 alone, today's cards and sheets draw, answer and notify as before, and the page shows no board it cannot read;
  - the board's registration with `reach: remote` is alive while the endpoint is enrolled, lists `rl2.tasks-cards` and is connected, and a terminal session under SSH there prints the phone's address of the board.
  Live on a Mac with the hub and a driven browser; and the built screens on a real phone put to the owner.
- **Edges:** blocked-by: B4.1; B4.0 where it exists; `external:` the endpoint's and desk-web's holder's consent; the owner's look at the drawn frames. blocks: B4.4, B4.5.
- **Contracts:** consumer of Z1, Z2 and Z3; owner of Z4.
- **Design inheritance:** section 7, binding. Advisory: the route in `apps/desk-web/src/shell/layout.ts`, the screens beside `src/views/cards/` in the lazily loaded part, the storage under the scope `sheet-keys.ts` builds, the registration written where the sheet's cards file is.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.1.

### B4.4: The count and the push — plan

- **Purpose:** The owner's phone is told, once, that a task blocks an agent on one of their machines.
- **Acceptance:** Acceptance 4 and 6. A blocking task assigned in a terminal session while the spine is released and no channel is open is counted and pushed once; it is not pushed again at the endpoint's next start, at a comment or at the owner's own reopen; a task revised to blocking and one reopened by its asker each push once; a done, a decline and a withdrawal lower the number with no push; at the first start of a build that counts, tasks found waiting are counted with no push; a member who does not own the machine is pushed nothing; a marker written into a task's title, body and note is absent from what the hub stores and logs; an older hub and an older page are sent nothing they find malformed; with the push carried as recommended, the phone shows a machine's count of blocking tasks before its channel has opened. On a real phone, locked: one notification for one blocking task, whose tap opens that machine's board.
- **Edges:** blocked-by: B4.3, seen live (the notification opens it). `external:` the hub and desk-web deployed before any machine's build counts; `external:` the consent of the hub's holder and of the endpoint's. blocks: nothing.
- **Contracts:** owner of Z5; consumer of Z1 and Z4.
- **Design inheritance:** section 8, binding where marked; its second paragraph is the owner's to answer, and the other answer replaces the hub's part with a third contribution to a session's number, tallied as the sheet's is (`src/endpoint/sheet-tally.ts`). Advisory: the tally of counted tasks modelled on that file, simpler for having one listing-free number; the stamp taken in `mawsd` as `src/mawsd/sheet-watch.ts` takes the sheet's records' stamps.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.3.

### B4.5: Files over the remote path, and the phone's frames — cut at dispatch

- **Purpose:** What B7 gives a local card, a remote card gets: pictures and video drawn where the body places them, and on the phone a block of HTML run in a sealed frame.
- **Acceptance:** Acceptance 7. Deliberately coarse: its gates are set when B7 has landed and section 9's two open points are answered.
- **Edges:** blocked-by: `external:` B7 landed whole; B4.2 and B4.3. `external:` the consent of the endpoint's holder (the two commands' rows; the class's staging) and of the hub's (a second origin).
- **Contracts:** consumer of Z1; it adds to it.
- **Design inheritance:** section 9, advisory in whole. It may divide: files are the endpoint's and both hosts', the frame's origin is the hub's.
- **Required:** required for acceptance 7; the parent's A11 does not wait for it.
- **Status:** not-dispatched (deliberately late).

## Cross-Child Contracts

- **Z1 · The endpoint's board surface.** Section 2's rule as the rows enforce it and as each hand-over checks it; section 3's names, kinds and capability; the `tasks` feed's name and message; the act's lines, its stored target and its query; the board item's cut on the `attention` feed. *Owner:* B4.1, which fixes the exact shapes in its execution document and its fixtures. *Binds:* B4.2, B4.3, B4.4, B4.5. B4.3 adds the phone's class, its capability and its one-line rule and changes no row's floor; B4.5 adds the two file commands.
- **Z2 · A task's key across machines.** What names a task where more than one machine is on a board, the host a machine, and the view's machine filter. *Owner:* B4.0. *Consumers:* B4.2, B4.3. It exists only with B4.0.
- **Z3 · The view's reading.** One pure function in `src/shared/task-board/` that takes the pages of a cut and gives the snapshot the components draw, and says which tasks are stubs; the stub's drawn card. *Owner:* B4.1. *Consumers:* B4.2, B4.3.
- **Z4 · The phone's address of a board.** `/tasks/<machine ref>` and `/tasks/<machine ref>/<task id>`, and the registration that carries the first. *Owner:* B4.3. *Consumers:* B4.4 (where a notification lands); the parent's X4, which gains a registration with `reach: remote`.
- **Z5 · The count and the push.** What the endpoint tells the hub of a machine's blocking tasks, what is kept across a restart, what observes the store while the spine is released, and when a push is sent. *Owner:* B4.4. No other child reads it.
- **The parent's contracts.** X1, X2 and X3 are consumed unchanged: this unit asks nothing of sminos and moves no version of the set. X4 gains Z4's registration. X8 is changed in place by B4.0 where it exists, and gains Z3's function.

## Ordering & Dependency Map

    (B7's first landing) ──> B4.1 ──┬──> B4.2 ──┐
    (B7 landed whole) ──> B4.0 ─────┤           ├──> B4.5   (also: B7 landed whole)
                                    └──> B4.3 ──┤
                                                └──> B4.4   (also: the hub and desk-web deployed first)

B4.1 is first because both surfaces read the same rows, the same view and the same rule, and those are the security surface: settled once against fixtures, the two surface children are transport and drawing, and the phone's class is admitted to rows that are already in the tree and reviewed. B4.0, where it exists, touches only the shared components and runs beside B4.1. B4.2 and B4.3 then run in parallel: one changes main and the renderer, the other the endpoint's class and desk-web. B4.4 is last of the four by the rule that what reaches a person unasked waits for the thing it opens to be seen working. B4.5 waits for B7 and for both hosts.

Two vertical children, the phone first and then the app, each with its own endpoint rows, were weighed and lost for the reason they lost in the sheet's C6: the rule and the view would be designed in the first and revisited in the second.

B7 is being built while this is written. Its second landing changes the card, its host and the renderer's store, which B4.0 and B4.2 change too, so both wait for it; B4.1 shares only the wire's minor, the block in `by-effect.ts` and the service, and starts from a master that holds B7's first landing. Writing B4.1's execution document waits on nothing.

## Verification

- This document: one adversarial review of the design and the cut together, folded; review of it stops there. Each plan child's execution document gets its own buildability review.
- Branch reviews through doperpowers:review-code: *high* for B4.1 (it widens what crosses the endpoint), for B4.3 (it gives the passkey-held class its first machine-wide reach) and for B4.4 (it changes the deployed hub and decides when a person is interrupted); *medium* for B4.0 and B4.2; B4.5 at the rung its cut names.
- The look: the owner's eye on drawn frames before B4.2 and B4.3 build, and on the built screens on a real phone before B4.3 ships.
- Recomposition: acceptance 1 to 8 as written, on the owner's Macs and phone, reusing a child's evidence where it proved the item on the real surface. The parent's A11 is closed by lines 1 and 3.

## Risks & Mitigations

- **The class's first reach beyond a session.** A page the endpoint does not trust is given a machine's whole board. It is admitted only for an owner; it reads only what its member already sees at the machine; each act is one line under one assertion; and the rows it is admitted to are B4.1's, reviewed before the class touches them.
- **What the phone reads, it reads with no gesture.** An assertion guards each act, not a read, as for the cards and the sheet today. So a hub that served other code to an owner's paired phone could read that owner's machines' open tasks and those closed within their 30 days, bodies, notes and comments with them, where today it could read what waits on their sessions. A task's body is an agent's guide and should hold no secret, and a note is the owner's own. Narrowing the phone to open tasks alone, with no Closed tab and no Reopen there, is the smaller reach, and the endpoint's holder may ask for it at B4.3.
- **A count is what a non-owner sees.** With the recommended push, one number a machine reaches every member's app. It says that tasks wait and nothing else, as a session's count does today; B4.4's acceptance reads what the hub holds.
- **B7 beside this unit.** Three children share files with B7's second landing. They wait for it rather than merge around it; the price is that the app's and the phone's boards cannot start before B7 has landed, where a board per machine could (section 6).
- **A real phone is the owner's.** No gate can press Face ID or receive a push on a locked phone. The suites use a virtual authenticator; the gesture and the notification are the owner's sitting before B4.3 and B4.4 ship.
- **A gesture for every act.** The owner already found one passkey an act "a bit too much" on the sheet (MAWS #932). The board adds acts of the same kind. It ships as the sheet did, and the window is that ticket's.
- **A hub deployed out of order.** A machine that counts tasks before the hub knows the frame is refused that frame and keeps its socket; B4.4 holds the machine's build behind the hub's and the page's, as the sheet's C6.3 held its own.

## Deferred / Out of Scope

**Deferred (may return):** a task read and acted on by a member who owns its asking session and not its machine (section 2: when members who do not own a machine run sessions on it); the member who acted, in the record; a copy of a board that outlives its machine's link; a `seen` from the phone with no act (MAWS #932); a task's title in a notification; a video streamed to the phone.

**Out of scope:** the local page for another machine's board (the parent's); any change to sminos, the store or the published set; the question sheet's rows, views and counts, which this unit reads as models and does not edit beyond the seams its children ask their holder for.

## Tracking Map

Not yet approved. The composite's writer ruled section 2 on 2026-12-03; four decisions are with the owner (the push's carrier, section 8; one list or a board per machine, section 6; the app's notice, section 6; attaching from a remote surface, section 9). The commit the owner approves is named here when they have. No ticket is registered before that.

| child | artifact | status |
|---|---|---|
| B4.0 the components hold several machines | its execution document, at dispatch | conditional on "one list"; not-dispatched |
| B4.1 the endpoint carries the board | its execution document, at dispatch | not-dispatched; waits for B7's first landing and the holder's consent |
| B4.2 the MAWS app, other machines' boards | its execution document, at dispatch | not-dispatched; blocked-by B4.1 |
| B4.3 the phone's board | its execution document, at dispatch | not-dispatched; blocked-by B4.1 |
| B4.4 the count and the push | its execution document, at dispatch | not-dispatched; blocked-by B4.3 |
| B4.5 files over the remote path, and the phone's frames | its own cut, at dispatch | not-dispatched (deliberately late) |

## Outcomes & Retrospective

Pending — written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
