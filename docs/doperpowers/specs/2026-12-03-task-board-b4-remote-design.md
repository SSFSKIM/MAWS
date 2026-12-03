# The Task Board on the phone and on other machines (2026-12-03)

> **Parent:** the Task Board composite, `docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child B4, parent pin `5ab52ca0f` (doperpowers `main`). **Level name:** B4 of the Task Board. **Consumes:** the store, the door and the readers as B1 built them (the parent's X1 to X3, the published set at version 7); the board's service, model and components as B2, B3 and B6 landed them (the parent's X8: `src/services/task-board/`, `src/shared/task-board/`, `src/renderer/src/task-board/`); B7's files and frames as its execution document says they will stand (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md` in doperpowers); the remote endpoint and its offer table (`src/endpoint/`), the sealed channel (`apps/org-protocol/`), desk-web's cards (`apps/desk-web/src/cards/`) and the hub (`apps/desk-hub/`) as the question sheet's C6 left them (`docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

## Purpose

The owner supervises sessions on several machines and is often at none of them. A blocking task stops an agent until the human does something in the world, and today that task is seen only on the machine it was assigned on: its terminal, its local page, the MAWS app running there. A session that stops on a login wall while the owner is out waits until they are back at that machine.

After this unit the phone is told when a blocking task appears on one of the owner's machines; the phone's web app lists the open tasks of every machine the owner owns and completes, declines, comments on and reopens them under a passkey; and the MAWS app on one Mac lists and acts on the tasks of the owner's other machines beside its own. The asker is told as it is told from any surface, because every act still goes through the door on the task's own machine.

**How to see it working.** A terminal session on a second Mac assigns a blocking task and stops. The owner's locked phone shows one notification. They tap it, read the task, press Done with a note and confirm with Face ID; the session on the second Mac starts in the background with the board's notice as its first message. The same task was on the Tasks page of the MAWS app on the first Mac the whole time, and is now under Closed there.

**What it must not be.** Not a second store: a machine's board is kept on that machine alone, and nothing here copies it to the hub, to the phone or to another Mac. Not a second way to act: the door on the task's machine is the only writer (the parent's X2). Not a second delivery: the asker is told by sminos on its own machine, as from the command line (the parent's D5). Not a widening of who the board is for: it is its machine's owners' (section 2).

## Parent-Level Acceptance

The unit closes when each line holds, seen and not inferred. The parent's A11 is lines 1 and 3 together.

1. **The phone.** A member who owns a machine sees its open tasks in the phone's web app, the blocking ones first, opens one, reads its body and its comments, comments, marks it done with a note and the wake choice, declines it with a reason, and reopens a closed one, each act under a passkey gesture. Each act has the effect it has from the command line (the parent's D4 and D5): a running asker receives the notice, a stopped one is woken or left for its next start as the wake choice says, an ended one gets its line in the project's log, and a reopen tells nobody. It holds for a task of a terminal session and of a MAWS-run session.
2. **Another machine.** In the MAWS app on one Mac, the Tasks page shows the open and the closed tasks of the owner's other machines, each named by its machine, and every act a local card offers is offered there with the same effect. A session of another machine that carries a blocking task's mark opens the board at that task.
3. **Once.** An act sent again over the remote path (a lost acknowledgement, a reload of the phone's page, a link that dropped and returned) is applied once. Its surface learns what the door first answered wherever the machine can still say, and otherwise shows the task as it now reads. Two presses made apart, on one surface or on two, are two acts.
4. **The push.** A blocking task assigned on a machine where no app, no channel and no session's work is open has one notification sent to the owner's phone, and never two. The same task has no second one sent when the machine's daemon starts again, when the task gains a comment, or when the owner reopens it themself.
5. **Whose board.** Only a machine's owners read its board or act on it from elsewhere, or learn from elsewhere that a task waits there. Every other member, whatever they hold on the machine's sessions or on the machine, is refused with one answer that says nothing of the board, and is sent nothing of it: no task, no mark, no count. A machine set read-only refuses every act.
6. **This unit sends the hub nothing of a task.** Nothing the board's, the push's or the frames' traffic leaves on the hub, stored or logged, holds a task's title, body, comment, tag or file, or a note. The hub learns one number a machine and how many pushes that machine has asked for. The human's words in a notice still reach a relayed project's log, as the parent's D5 has them reach it from any surface; that is unchanged and not this unit's.
7. **Files and frames.** On both remote surfaces a task's pictures and video are drawn where its body places them, the owner attaches one to an act from another Mac's app (and from the phone where section 9's staging is admitted), and a block of HTML runs in a sealed frame, under the rules the parent's D8 and D9 give a local surface.
8. **Nothing in use changes.** A device, a phone page, an installed service worker, a hub and an endpoint of before this unit, in any pairing with a newer one, are sent nothing they have not said they read, and today's cards, sheets and boards work for them as before. A machine whose board is switched off answers nothing of a board to anyone, and registers and counts none.

## Grounding Baseline

Read on MAWS `origin/master` at `a8091019d` and doperpowers `origin/main` at `5ab52ca0f`, 2026-12-03.

- **No remote hop knows the board.** `src/endpoint/offers.ts` has no `taskBoard` row, so all five commands answer `not-offered` to every remote caller (`test/endpoint/task-board-remote.test.ts`). Behind that stand five `NO_RULE` rows (`src/endpoint/by-effect.ts`) and declared floors that are session ranks (`view` for the four reads, `approve` for the act: `src/shared/ipc/grades/task-board.ts`). A row whose target is the machine cannot reach those floors: `authorize` answers `no-target` for a session rank with no session before it reads an effect's rule (`#stands` in `src/endpoint/authorize.ts`).
- **The endpoint knows a machine's owners, and its owners' rows guard a command, not what follows it.** `machineOwnerMembers` (`src/endpoint/grants.ts`) gives a machine's member owners, the admins of an org-owned one, or a delegation's owners. A row marked `owners: true` is refused `owners-only` to everyone else at the first step, before a grade or anything of the machine is read, and `SessionRanks.ownsMachine()` answers the same question synchronously. But a query of an act on the machine reads no such mark (`Authorizer.#query`: the sender, still holding the row's machine grade, is answered), `Queries` answers an absent or an expired operation before it reads a binding, and only a sheet act's completion and query are judged again as they are sent (`src/endpoint/queries.ts`, `actions.ts`).
- **The phone's class holds nothing that is not a session's.** A `web-cards` device names six commands at most (`WEB_CARDS_SHEET`), subscribes to the `cards` view of a session its member owns and to no machine feed, opens no stream, and proves presence with a WebAuthn assertion over each act's digest (`authorize.ts`, `src/endpoint/step-up.ts`). Any member's paired phone can open a channel to any machine of the org; each request is decided on its own.
- **A sealed act is not sent twice.** The endpoint refuses an act whose nonce it has seen (`replayed`, `src/endpoint/freshness.ts`), before authorization and before any ledger, so sending an act again means sealing it again, which on the phone is a new assertion. An operation is known to the ledgers for 23 hours (`OP_HORIZON_S`); a query of one the machine holds nothing for is answered as such; a machine operation cut off by a restart is left with its outcome unknown and no binding, and answers differently from one never received (`src/shared/host/op-ledger.ts`); and an operation whose door timed out is kept as done with the service's `busy` or `failed` for its result, whether or not the door applied the line (`src/services/machine-ops.ts`, `src/services/task-board/service.ts`).
- **A board's read is the whole model, and has a ceiling of its own.** `taskBoard.board` answers every open task whole, body and comments with it (`BoardSnapshotSchema`, `src/shared/task-board/model.ts`): up to 500 tasks, each with a body of up to 20,000 characters and comments without a bound on their number; `taskBoard.task` answers one task whole. The service reads at most 32 MiB of the reader's output and answers `unreadable` past it (`BOARD_OUTPUT_MAX`, `src/services/task-board/cli.ts`), on this machine's own surfaces too. A sealed message is at most 4 MiB (`MESSAGE_MAX_BYTES`, `apps/org-protocol/src/channel.ts`).
- **The board's service is on the spine, its watch reads by a stamp, and only the watch knows the switch.** `TaskBoardService` runs `sminos task list|show --json` and hands lines to `sminos task act`; `watchBoard` takes a `stat` of the store's file every 500 ms and reads again every 30 s for what changes with no write (`src/services/task-board/watch.ts`). The spine is released when the machine is quiet, and nothing follows the store then. With the board switched off the watch answers `{ on: false }`, while `taskBoard.task`, `closed` and `act` go straight to the service, which does not ask the switch (`src/services/task-board/register.ts`).
- **What the door binds.** A `done`, a `decline` and a `reopen` name a revision; a `comment` names none (`src/shared/task-board/lines.ts`). The door resolves a task's target when it applies a line, and a `seen` clears "Updated" up to the lesser of the `seq` it names and the store's own, whatever became of the line beside it (`apply_line`, `sminos_tasks.py`, doperpowers). A key answers its first verdict for as long as its task is kept, and only the door can say whether it knows a key: no reader gives the keys of the acts applied. Two lines of one call are applied each on its own, the second whatever became of the first (`cmd_act`).
- **The app's board is this machine's alone.** The renderer's store holds one state, one snapshot and one memory, drops a `taskBoard.changed` from any other machine, and passes no machine to a call (`src/renderer/src/stores/task-board.ts`); the destination `{ kind: 'taskBoard', task }` names no machine; `BoardMemory` is keyed by a bare task id, and a task id is unique only on its machine. The shared host takes one line a call, and the board sends a `seen` on its own when a row is chosen (`src/renderer/src/task-board/host.ts`, `TaskBoard.tsx`). Main's link refuses a command whose grade is not plainly `list` or `view` (`dispatchOverLink`, `src/main/machines/remote/dispatch.ts`); the sheet's adapter (`src/main/lane-b/remote-sheet.ts`) goes around it through `callOverLink`, gated on the peer's capability, and main makes `sheet.changed` for another machine from the feed it was admitted to, the event itself staying client-local (`src/main/machines/link-surface.ts`, where `taskBoard.changed` is too).
- **A blocking task's mark already crosses, title and all.** B3 projects an open blocking task as an attention item of kind `async_input` with the id `board:<task id>` and the task's title as its summary, always silent, on the app session the index holds for the task's target; a task whose target has ended, or has no app session or an archived one, has no mark (`src/shared/attention/board-item.ts`, `src/services/task-board/attention.ts`). The endpoint's `attention` feed and its `attention.list` call each keep an item that is not a sheet item for a member who may view its session (`src/endpoint/attention-feed.ts`, `calls.ts`; read from the code, shown by no endpoint test). Another Mac's app counts it in Needs you and, for want of a board, opens the session. Main's notifier passes over every board item, this machine's and another's; its account of another machine's sheet questions keeps the latest 1,000 a machine (`src/main/attention/remote-questions.ts`).
- **The hub's vocabulary is sessions, and what it tells, it tells everyone.** The endpoint tells it `{ t: 'notify', session, project, kind, pending }` and nothing else that counts; the Machine object keeps one number a session and broadcasts its presence, counts in it, to every app socket of the machine (`broadcastPresence`, `apps/desk-hub/src/objects/relay.ts`). A push goes to the owners a session's listing names (`Registry.notify`), with the payload `{ kind, machine, project, session }`; the service worker's parser of that form accepts exactly those four keys, writes fixed words for each kind ("A session is waiting for your answer"), derives the tap's address from them, and shows anything else as a notice that says nothing and lands on the grid (`apps/desk-web/src/sw/notice.ts`). A push subscription is kept with its member and its keys, and nothing of what its worker reads (`keepPushSubscription`, `registry.ts`). Nothing is kept or pushed for a machine as such.
- **A relayed project's log is on the hub.** The board's notice is an event of its project's log with the human's words in it (the parent's D5), and the hub stores a relayed project's events (`apps/desk-hub/src/objects/log-store.ts`).
- **desk-web holds none of the board in production.** One test imports the components (`apps/desk-web/src/task-board-import.test.tsx`); no route, no host and no Tailwind source names them. Its routes are the grid, the org, a project and the cards (`apps/desk-web/src/shell/layout.ts`); `apps/desk-web/CLAUDE.md` keeps the cards maintained and every other view frozen, a change there reported to the owner before it is made. The hub serves the web app with no content policy and from one origin.
- **sminos already takes a remote registration under SSH.** `board_of` (`sminos_tasks.py`) reads the registrations under `tasks/surfaces/` in the sheet's first form, `mawsd`'s first: under `SSH_CONNECTION` only an alive one whose `reach` is `remote` suits, and none exists, so a terminal's line there names `sminos task list`. Not under SSH any alive one suits, so a remote one is taken there only where `mawsd`'s own is not alive.
- **B7 pages a file's bytes.** Its wire, as planned, reads a file in pieces of at most 1 MiB (`taskBoard.file`, a call) and stages one in steps of the same size (`taskBoard.stage`, graded as an act), each with a `NO_RULE` row and no offer. From its first landing the service can answer that it takes files and apply a line that names them. An ordinary machine act's arguments are kept in the ledger (`src/endpoint/actions.ts`).

## Design

Grades: a decision marked **[binding: reason]** is one only the whole picture could settle, and a child does not reopen it. Everything unmarked is advisory inheritance: a child may overturn it with evidence, saying so in its own document and listing the sentence for this document's writer. Four decisions are the owner's, answered on 2026-12-03 (the parent's R28 to R31); each is marked where it stands, with the answer that lost.

### 1. The carrier

A board is read and acted on from elsewhere through its machine's **endpoint and its spine's task-board service** **[binding: both surfaces rest on it, and it is what keeps the door the only writer]**. The service is already MAWS's one reader of the board and its one path to the door, and the endpoint already routes calls and acts to the spine and keeps a ledger of the acts.

No copy of a board is kept off its machine. A surface holds what it last read, in memory and for as long as it runs: when a machine's link drops, what was read of its board stays on screen marked as not current, with no act offered, until a view is read again. A machine no link has reached since the surface started is shown as not reachable, with nothing of its board, and a machine that runs sminos without MAWS's endpoint is reached by nothing here. Carrying tasks through sminos's project logs or a store on the hub was weighed and lost: the hub would hold every task's text, a second store would have to agree with the first, and an act could still be applied only where the door and the asker are.

### 2. Whose board

**A machine's board is its owners', and no one else's [binding: the composite's writer's ruling of 2026-12-03; it is what both surfaces, the push and the phone's class are cut by].** A remote caller reads the board, acts on it, and learns that a task waits on it only as one of the machine's owners, as the org's head gives them at that moment.

The reason is the parent's: a task is the human's to-do and the asker only its return address (D1), and every session on a machine runs as that machine's owner (D9), who already sees the whole board at the machine. So the rule elsewhere is the rule there. It is also the rule with the least to leak through: there is no cut by task, so no order, timing or refusal can tell a caller about one task and not another. The question sheet's C6.1 met eight review findings of exactly that kind on its cut by session.

The alternative weighed: a task follows its asking session's standing (`view` reads it, `approve` acts on it, the floors B3 declared), with the owners holding every task. It is the better rule once members who do not own a machine run sessions on it and must complete those sessions' tasks themselves. The org has one human today. It is deferred, and it can be added without changing the wire, since a caller is already sent a view cut for it (section 4).

**The rule holds at every place something of the board leaves the machine, not only at a command's admission [binding: an owners' row alone guards the command and nothing after it].** Four places, each B4.1's to close and to test with a member who is not an owner but holds everything else (a session's ownership, a grant's right on the machine, `view` on every session):

- **The rows.** Every command and the feed this unit offers are owners' rows, refused at the first step.
- **The release.** A call's answer, a feed's message, an act's completion and a query's reply are handed to a channel only while the member is an owner in that step. A member who stops being one between an act's dispatch and its completion is told nothing of its outcome.
- **The query.** A query of a board act is answered only to the member who sent it, while they are an owner. To anyone else, for an operation the machine holds nothing for, and for one whose record a restart left with no binding, the answer is one and the same, so a query tells no one whether such an act exists.
- **The mark.** A blocking task's attention item carries its id and its title. One projection decides what a caller is sent of the attention service's items, for the `attention.list` call, the feed's snapshot, its changes and its silent ids alike: a board item is kept for a caller who may view its session and owns the machine, and is left out before anything is ordered or placed.

What else follows:

- **A caller's lines.** A remote act carries one line: a `done`, a `decline`, a `comment`, a `reopen` or, from a native device, a `seen`. A `shown` and a `tell` are a deliverer's (the parent's X2) and are refused, as the service refuses them from a window. One line an act keeps an act's fate one verdict (section 5), since the door applies the lines of one call each on its own.
- **Presence.** An owner's native device acts with no step-up, as an owner's own approvals need none. The phone's every act carries an assertion (section 7).
- **The machine's policy stands.** A read-only machine refuses every act, a `seen` among them.
- **The switch is the machine's.** With the board switched off, every row and the feed answer an owner that it is off, at the machine and whatever the caller asked first; no registration of the board is kept and no task is counted (sections 7 and 8). Ownership is asked before the switch, so anyone else hears the one refusal whatever the switch says.
- **Who acted.** The store names no member (Deferred). The machine's ledger of acts keeps, as for every remote act, the member and the device that sent it.

Advisory: the rows carry a machine grade of their own in the offer table, in place of the declared session floors, and B3's `NO_RULE` rows end; which grade spells "an owner's act, refused by a read-only machine, with no step-up" is the endpoint's holder's to say.

### 3. What a native device may ask

| name | kind | what it is |
|---|---|---|
| `taskBoard.state` | call | whether the board is on, the store's `seq`, the counts of open and blocking tasks, whether MAWS on that machine wakes a MAWS-run session |
| `taskBoard.view` (new) | call | the open tasks or the closed ones, as section 4 gives them, with the version of the set the machine's reader implements |
| `taskBoard.task` | call | one task by its id, for a card an address opened, in section 4's bounded form |
| `taskBoard.act` | act | one line for the door; its result is the door's verdict |
| the `tasks` feed (new) | subscription | the machine's board state at each change, as `taskBoard.changed` tells this machine's windows |
| `taskBoard.board`, `taskBoard.closed` | – | offered to no remote caller: each answers the whole model (section 4) |
| `taskBoard.file`, `taskBoard.stage` | – | B4.5; until then a remote line that names files is refused before the door (section 9) |

A capability, `rl2.tasks`, is listed by an endpoint that offers these and by a device that reads them. A device asks nothing of the board from an endpoint that did not list it, and an endpoint sends a device that did not list it no `tasks` message: an older build closes the channel on a feed name it does not know.

### 4. The remote view, and size

**Whatever the machine's own reader can read of its board can be read from elsewhere [binding: it is what keeps a busy board answerable, on both surfaces].** The whole model does not fit a sealed message, so a remote caller reads a view:

- the tasks of one list (the open ones, or those closed within their 30 days), each as the reader gives it, in the board's own order, cut into pages by their encoded size with no task split;
- a task that alone is too large for a page arrives as a stub, with its id, title, class, state, revision, times and target, and its card says it is too large to show on this device and offers no act, since nothing of it was read; the tasks after it still arrive. One task asked for by its id is answered the same way;
- each page names the cut it belongs to, how many pages that cut has and the store's `seq` it was read at, and a surface takes the pages as a board only when it holds every page of one cut, keeping what it had until then;
- a caller that names the cut it holds is answered that nothing changed, in a few bytes, so a surface can ask again on the reader's interval (the parent's X3: at most five seconds while a board shows) for what changes with no write: a session stopping, a thread ending.

The cut is named by a digest of the view and not by the store's `seq`, which does not move when an asker's state does. The feed tells that the state changed; a surface then reads the view it shows.

The rule's bound is the reader's own. A store whose list is past what the service reads of the command's output (32 MiB) is unreadable on the machine's own page and app, and a remote surface is told so in the same word; a reader that pages at its source is the store's to grow, and not this unit's.

### 5. Acts, and once

**A key is the surface's, the door's answer to it is the only verdict, and a line once sent is never sent under a second key [binding: the parent's X2 and D4, carried over a path that can lose an answer].** A surface mints the key at the press and, before the act leaves, keeps the exact line, its key and the operation it went out as. The door applies a key once and answers its first verdict again for as long as the task is kept. What the remote path adds is the ways an answer can be lost, and one table says what a surface does in each, for the app and the phone alike:

| what the surface holds | what it does |
|---|---|
| an act sent and not answered | asks the operation's query; it mints no key and seals nothing new yet |
| the query cannot be answered now | asks again; the act is kept |
| the query says the operation is running | waits and asks again |
| the query gives the door's verdict | that is the act's answer, a refusal among them |
| the query gives no verdict of the door's: the machine holds no such operation, its outcome is unknown, it is past the ledger's horizon, or it ended with the door busy or timed out | the line may or may not have been applied. The app sends the same line under the same key as a new operation, and the door applies it or answers the verdict it gave the first time. The phone does not send again (section 7): it reads the task and shows it as it now stands |
| a verdict that refused (`stale`, `closed`, `open`, `too-many-open`, later `file-missing`), or a refusal before the door | the act is over; what the person presses next is a new act under a new key |

A new operation is sealed anew, since the endpoint refuses a sealed act it has seen, and in the app that is silent. Two presses made apart are two acts whatever they carry: "once" is one application of one press, not one call of the door. The door's first verdict can be had again only while the door keeps the key, which is as long as it keeps the task.

The conditions the components read "on the connection a line would go out on" (a task read there, a door that takes a reopen, later a service that takes files: the parent's X2 and X3) are read, for a remote board, on the present generation of the link or the channel: a view read before a relink proves nothing after it. Whether a card offers the wake for a MAWS-run asker comes from the task's own machine, in its state. The wake itself, sminos's or MAWS's waker, runs on the task's machine, and nothing of it crosses.

### 6. The MAWS app, for other machines' boards

Main gains an adapter for the board over a machine link, beside the sheet's: the calls, the act, the feed, each gated on the peer's `rl2.tasks`, and it makes `taskBoard.changed` for another machine from the feed, the event itself staying client-local as the sheet's does. The renderer's store holds a board per machine; the page's destination names a machine with its task; the Tasks row counts the blocking tasks of every machine the app holds a board of. A board item of another machine opens the board at that machine's task wherever the app holds that machine's board, and the session as today where it does not. The host a remote card gets opens links on this Mac, and gives a remote card its frames, since a frame's document is the body's text and main seals it here; a file's bytes are B4.5's.

A machine that did not list `rl2.tasks`, or whose owners this member is not among, has no board in the app. The app asks such a machine again when what ownership is read from has changed (the org's head, or the certificates a delegated machine's owners come from, which can change under one head) or when the link's generation has: a member made an owner gets the board without pairing again, and a link that failed is not taken for a refusal.

**One list across machines (the owner's ruling of 2026-12-03, the parent's R29).** The Tasks page is one list of every machine's tasks under the class headings, each row naming its machine where more than one is on the board, with a machine filter beside the toolbar's three. A task id is unique only on its machine, so the shared components key a task by its machine and its id, hold a draft and a pending act so, and ask the host of the task's machine; that work is B4.0's. A board per machine behind a picker was the other answer: a blocking task on another machine would stand behind a control.

**One notice for a new blocking task on another machine (the owner's ruling of 2026-12-03, the parent's R30).** The task's own machine raises its notification where the owner is not sitting. So the app raises one notice when a task of another machine comes to wait as blocking and the app has not accounted for it, by the task and the revision it came to wait at; a task met at first contact with a machine is accounted for untold. The account is the sheet's "Notify once per question" kept for tasks: per machine, across the app's restarts, bounded at its latest 1,000 a machine, so a task still waiting after 1,000 newer ones is told again after the app's next restart. For its own machine's tasks MAWS still announces none (B3's rule), since that machine's notification is the asker's.

**The holder's conditions.** ux-wave holds main and the renderer's shell, and consented to B4.2's six edits on 2026-12-03, each on a condition that B4.2 builds to:

1. *The adapter in main*, beside `src/main/lane-b/remote-sheet.ts` and in its shape (`callOverLink`, `link.act`, `link.subscribe`, gated on `rl2.tasks`). This machine's board keeps the path it has: an act on this machine's task never goes through the adapter.
2. *The store a machine* (`src/renderer/src/stores/task-board.ts`). This machine's part is the default, so a surface that shows only this machine reads exactly what it reads today; the parts are kept as `src/renderer/src/stores/sheet.ts` keeps its own; a draft and a pending act are keyed by machine and id.
3. *A machine on the board's destination* (`src/shared/ipc/schema/layout.ts`). Optional, and absent means this machine, so nothing stored is migrated. A destination restored for a machine whose board the app does not hold opens this machine's board, never an empty page.
4. *The Tasks row's count across machines.* Blocking tasks only, and it names no machine. A machine whose link dropped stays in the count with the blocking tasks last read of it, and the page marks that machine's part as not current: a blocking task that leaves the count in silence is the worst failure here. The row keeps the quiet-shell rule of MAWS #951's M7 (on its branch and not yet on master: rebase onto it if it lands first): it draws again only when its value changed and not while hidden, and is computed again at a machine's board change, never on a timer.
5. *Another machine's board item opening the board.* One way through the app's navigation, this machine's own with a machine added, not a second beside it; it falls back to the session where the board is not held.
6. *The notifier's account*, beside `src/main/attention/remote-questions.ts` under the sheet's rules (once a task and revision, kept across restarts, 1,000 a machine), in the notification form another machine's questions take, with no style of its own.

ux-wave is also sent B4.2's drawn frames before the owner sees them, for the machine's label on a row and the look of a part that is not current.

### 7. The phone

The phone's class is the narrowest the endpoint knows: a page whose code the hub serves and the endpoint does not trust, held by a passkey. Until now everything it holds is a session's. This unit gives it one thing that is a machine's **[binding throughout this section: the class's reach is security-relevant and is reviewed at the high rung]**.

**What it may ask.** While the endpoint serves the phone's board, a `web-cards` device whose member owns the machine may subscribe to the `tasks` feed, call the state, the view and one task, act `taskBoard.act` and query its own act. A second capability, `rl2.tasks-cards`, is listed only by an endpoint build that serves this and by a page that draws it, as `rl2.sheet-cards` is for the sheet. The names are the native ones on purpose: with no cut by task there is nothing a phone could learn by naming a view that it does not learn by being sent it, and one set of rows is one thing to review. Everything else the class is refused stays refused.

**What it writes.** One press is one act and one gesture. An act of the class carries exactly one line of the human's (`done`, `decline`, `comment`, `reopen`); anything else, a `seen` among it, is refused before the door is called. The assertion covers those bytes and proves a person was present; it cannot prove what untrusted code showed them. So, as for the sheet, the act is bound to what the machine holds:

- beside its line the act says the task's revision and a digest of the task as the view gave it: its state, title, body, class, due date, tags, files and comments. The machine side reads the task and admits the act only where both still match, so a comment cannot land on a task revised since it was read, and a `done` cannot pass over an agent's comment the person was not shown;
- what is left out of the digest is what the reader computes at each read: the asker's state, its target, and what was sent for an outcome. A session that stops between the read and the press does not refuse the act; the line carries the wake choice as the card showed it, and the door resolves the target when it applies the line, as from every surface;
- every act of the class is checked, a second sending included. The machine side cannot ask the door whether it knows a key, and an act that was applied has itself changed the task, so its own digest no longer matches. That is why the phone never sends a line again where the machine cannot say what became of it (section 5): it reads the task, and the task says it. A done, a decline and a reopen show as the task's state, and a comment stands in its thread. What the person presses after that is a new act, bound to the task as they now read it.

The check is made before the door is called, not under its lock, which is enough for what it is for and is the limit the sheet's check has: in the instant between the two, the door's own revision check still decides a `done`, a `decline` and a `reopen`, and a comment can land beside a change made in that instant, as it can from every surface. A native device's act is not bound this way: its code is the app's.

**No `seen` from the phone.** A `seen` is a write, every write of the class asks for an assertion, and a passkey prompt each time a card is opened would be absurd. Sent beside an act's line it would be applied on its own whatever became of that line, and the door clears "Updated" up to the store's present state, not up to what the card showed. So the phone's host sends none: "Updated" on a task read on the phone clears when the task is opened on another surface. A short window in which one assertion covers several acts (MAWS #932) is where a `seen` from the phone belongs, with a bound of its own.

**The screen.** desk-web gains a place for the board at `/tasks/<machine ref>` and `/tasks/<machine ref>/<task id>`, with an entry in the top bar and the phone's menu, drawn with the shared components under a host of its own: its act seals the line with the assertion, its links open in a new tab with no opener, and it offers no file control until B4.5. It opens a channel to each machine the head says its member owns; the 5 to 6 seconds a channel takes to open over the hub today (MAWS #933) are felt once a machine, so each machine's part of the screen says it is connecting until its board arrives. It shows one list across the owner's machines, as the app does (section 6). The board's code stays out of the grid's first load, as the sheet's does.

The look is the owner's: the phone's screens are drawn by whoever holds this document and put to them before B4.3 builds, as the app's and the page's were (the parent's R18), and that showing is the report `apps/desk-web/CLAUDE.md` asks for before a view outside the cards changes.

**What the browser keeps.** An act from before it leaves until its fate is known (its operation, its task and its key), so that section 5's table can be followed after a reload; the note a person was typing; the sort and the class filter. Each under the member, the device's pairing and the machine together, removed at unpairing and never offered to another member, as the sheet's are. Nothing the board sent is kept: no title, no body, no project or tag name.

**The board's address.** While the machine's endpoint is enrolled, lists `rl2.tasks-cards` and is connected, and the machine's board is on, it keeps a registration of the board with `reach: remote` under the sminos home (the parent's X4), whose address is that machine's board on the phone's web app; it is withdrawn when any of the four stops holding. sminos's reader already takes one under SSH and needs no change, so a terminal's line there links to the board the person at the far end can open.

### 8. The count and the push

**A blocking task is counted and pushed from a machine where nothing is open [binding: it is the unit's promise to a person who has no surface open].** The count and the push cannot wait for a channel, an app or a loaded spine. The board's watch runs only while the spine is loaded, so the build that counts tasks also takes the store's stamp from outside the spine while it is released, and a stamp it has not accounted for loads the spine as an engine host's event does, waking no engine host. That reads nothing of the store: it is the `stat` the watch already takes.

**The count and the push are the machine's, not a session's (the owner's ruling of 2026-12-03, the parent's R28).** The endpoint tells the hub one number for the machine, its open blocking tasks, in a frame of its own. The hub keeps it for the machine and pushes to the machine's owners when a task is newly counted. The notification says that a task is waiting, in words of its own, and its tap opens that machine's board (section 7's address). The phone can then show how many blocking tasks each machine holds before any channel opens. This changes the hub's protocol, the hub and the service worker.

**The number is the owners' too [binding with section 2: a count says that a task waits].** The hub broadcasts a machine's presence to every member's app, and a number put there would tell every member what section 2 keeps to the owners. So the hub sends a machine's number, at a socket's start and at each change, only to an app whose member is one of the machine's owners and that has said it reads the number, and pushes to those members alone. Every other socket is sent nothing when only the number moved: a frame that arrives with nothing in it is still news. The hub reads a machine's owners as the endpoint does, from the org's state and the certificates a delegated machine's owners come from.

The other answer was to count a task on its asking session's number, which the sheet's questions ride, and leave the hub as it is. It lost on three counts. The hub broadcasts a session's number to every member's app, so it could not keep section 2 without the hub's audience changing after all. The service worker's words and the tap's address are fixed per kind, so a task would be announced as "A session is waiting for your answer" and open that session's cards. And the push goes to the owners a session's listing names, so a task whose session is private, in a project the machine does not relay, or ended would raise nothing, and those are the tasks no one is watching.

**Once.** A task is pushed when it comes to wait as blocking and the notifier had not counted it so: assigned blocking, revised to blocking, or reopened by its asker. A task the owner reopened themself pushes nothing, and neither does a comment, a restart of the endpoint or a reload of the spine. At the first start of a build that counts, the tasks found waiting are counted without a push. A fall in the number is told as a settlement, which pushes nothing.

A number alone cannot say whether a frame is news: one task closing as another arrives leaves it where it was, and a frame sent again after a crash repeats it. So each frame that asks for a push carries a number of its own, one more than the last. The machine writes down which task's coming to wait a number stands for before it first sends the frame, and sends that same frame again after a restart, so one task never takes two numbers; it keeps the task as counted when the hub has confirmed the frame. The hub writes down a number as acted on before it hands the push to the push service, and pushes only for a number above the last. So a frame sent twice pushes once, and a hub that fails between the two loses that push and never sends it twice. What is promised is at most one push sent, not one notification seen: a push the hub loses so, the push service fails or the phone drops is lost there, as today's are.

**Versions.** Nothing is sent to a receiver that has not said it reads it. The endpoint sends the machine's frame only to a hub whose welcome says it takes it. The hub sends the number only to an app that has said it reads it (above), and the task notice only to a subscription whose service worker has registered that it reads it, since a worker installed before this unit would show it as a notice that says nothing and lands on the grid, and a worker is replaced only when its app is next opened. Until a phone has opened the app once after the deploy, it is pushed nothing for a task.

**What the hub learns.** One number a machine, and the number of the last push asked. No title, no id and no project crosses.

### 9. Files and frames on the remote surfaces

Advisory in whole; B4.5 is cut when B7 has landed and its parts can be read as built.

- **What a remote path takes is said by the path.** That a machine's service takes files (B7's mark on a read) says nothing of the link or the channel. Reading a file, staging one and naming one in a line are each offered to a class only under a capability of B4.5's own, read on the present generation of the connection. Until B4.5 lands, the endpoint refuses a remote line that names files before the door, so that no caller attaches a file the store happens to hold.
- **Reading a file.** B7's paged read fits a sealed message as it is planned (a piece is at most 1 MiB), so a file crosses as an owners' call, a piece at a time, and is drawn from memory by B7's neutral component. A video's 64 MiB over a phone's connection is the one place a surface may decline to load: the card offers it by its name and size first.
- **Attaching from elsewhere is in this unit (the owner's ruling of 2026-12-03, the parent's R31).** A staging's bytes do not belong in the ledger of acts, which keeps every act's arguments and is read whole at a start: a staging is admitted on its own terms, for an owner, on a machine that is not read-only, within the store's bounds, with nothing of the bytes kept by the endpoint. From another Mac's app that is all it takes. From the phone every act asks for an assertion, and staging in pieces would ask once a megabyte. A file's id is the SHA-256 of its bytes, so the gesture on the act that names the file covers those bytes; but that later gesture does not authorize the earlier write, so whether the class may stage with no gesture of its own, bounded as above and removed in a day when no act names it, is the endpoint's holder's to accept. If it is not accepted, attaching from the phone waits for MAWS #932, and from another Mac's app it is built all the same.
- **A frame on the phone.** In the app a frame is sealed here (section 6). The phone's page has one origin and no content policy, and a frame needs an address and a policy of its own off that origin (the parent's D8). So the hub serves, from a second origin, one static document under B7's one policy, the same for every frame, and the page hands it the block in the browser. Nothing of a task is sent to the hub for it. The phone has no main to filter a frame's requests by address, so it follows the local page's rule: `https` and `wss` alone.

Until B4.5 lands a remote card draws a file as its name and, on the phone, a block of HTML as its text, as the parent's X8 says a host without those members does.

### 10. What this design leaves out

- **A board for a member who does not own the machine** (section 2).
- **A machine that is off, or has no endpoint.** Nothing of its board is shown anywhere else.
- **A store too large for its own reader** (section 4).
- **The local page for another machine's board** (the parent's Deferred).
- **Who acted, in the store.**
- **A task's words in a notification.** The hub learns a number.

## Children

### B4.0: The components take a remote board — plan

- **Purpose:** The shared components were built for one machine's board on a surface that may write freely. A remote board needs three things of them, once, for both remote surfaces.
- **Acceptance:** In the components' suites:
  - a stub draws as a row and a card that say the task is too large to show on this device, and offers no act;
  - a host may send no `seen`: the board hands it one as today, the host answers that it sends none, and the card draws and offers its acts as a card whose `seen` was sent, with "Updated" left as the reader gives it; a host that sends one behaves as today;
  - a board of more than one machine never mixes them: two machines that each hold `t7` draw two rows, each naming its machine; choosing one opens its card and no other's; a note, a pending act and a verdict are its machine's alone; every line goes to the host of its task's machine, and what a card reads of its host (a task current there, a door that takes a reopen, whether MAWS wakes, whether files are taken) is that machine's; the machine filter narrows the list and is not shown where one machine is on the board; the line for hidden tasks counts across machines; a machine's part can be drawn as not current, its rows kept and its cards offering no act.
  A surface with one machine draws and behaves exactly as before this child: the local page's and the app's suites pass with no edit to what they assert.
- **Edges:** blocked-by: `external:` B7 landed whole, since both change the card, its host and its memory. blocks: B4.2, B4.3.
- **Contracts:** owner of Z2; changes the parent's X8 in place.
- **Design inheritance:** sections 4, 6 and 7. Advisory: a task's key is its machine's address with its id, as `@shared/machine/address` already spells one, and the host becomes a host a machine behind one function the components call.
- **Required:** required.
- **Status:** not-dispatched; waiting-external (B7 landed whole).

### B4.1: The endpoint carries the board — plan

- **Purpose:** An owner's device reads a machine's board, follows its changes and hands a line to its door, under one rule the phone's class can then be admitted to; and the wire both surfaces share exists once.
- **Acceptance:** In the endpoint's suites, with test devices over the sealed channel:
  - an owner's native device reads the state, both lists' views and one task, receives the `tasks` feed at a change, and acts with each of the five lines, a `seen` among them; the door's verdict comes back as its result;
  - a member who is not an owner but owns a session there, holds a grant's right on the machine and may view every session is refused each name and the feed with the same answer and is sent nothing; `attention.list` and the `attention` feed's snapshot, changes and silent ids hold no board item for them, and hold it for an owner who may view its session; a member who stops being an owner while an answer, a feed message or an act's completion is on its way is not sent it, and their subscription ends; a member made an owner is admitted at the next head;
  - a query of a board act is answered to its sender while they are an owner, and is answered alike to a former owner who kept a grant, to another member, for an operation the machine never held, and for one a restart cut off, inside the ledger's horizon;
  - an act of two lines, a `shown`, a `tell` and a line that names files are each refused before the door; a read-only machine refuses every act;
  - an act replayed under its operation id is answered from the ledger and does not reach the door; the same line under a new operation id reaches the door under the same key; an operation cut off by a restart, and one whose door timed out after it applied the line, each give no verdict, and the same line sent again under its key is applied once;
  - a store whose open tasks exceed a page arrives as pages of one cut; a task too large for a page arrives as a stub with those after it, in a view and when asked for by its id; a surface handed one page of two keeps what it had; a caller naming the cut it holds is told nothing changed; a store past the reader's own ceiling is answered unreadable, as it is to this machine's windows;
  - with the board switched off, an owner's read, act and subscription sent without asking the state first are each answered that it is off, and nothing reaches the service; a member who is not an owner hears the same refusal with the switch on and off;
  - a device or an endpoint that did not list `rl2.tasks` is asked and sent nothing new, and the phone's class is offered none of it.
  Live, on one Mac: a scratch native device against a real store and the real door reads a view, applies a Done with a note, and sends the same line again under a new operation: one outcome, one notice to the asker, the first verdict twice; sizes and times recorded.
- **Edges:** blocked-by: `external:` B7's first landing in MAWS merged (they share the wire's minor, the block in `by-effect.ts` and the service's files); `external:` the endpoint's holder's consent. blocks: B4.2, B4.3, B4.4, B4.5.
- **Contracts:** owner of Z1 and Z3.
- **Design inheritance:** sections 1 to 5, binding where marked. Advisory: the rows as owners' rows on the machine target (`ownersCall` is the shape of the reads); the feed modelled on the `sheet` feed without its cut by session; the release's check modelled on the sheet's standing step (`src/endpoint/sheet-standing.ts`) with ownership of the machine as its one question; the view's pages and their reading modelled on the sheet's (`src/shared/sheet/`).
- **Required:** required.
- **Status:** not-dispatched; waiting-external (B7's first landing; the holder's consent).

### B4.2: The MAWS app, for other machines' boards — plan

- **Purpose:** The Tasks page, the Tasks row and a blocking task's mark work for the owner's other machines.
- **Acceptance:** Acceptance 2, 3 and 8 in the remote e2e group: the Tasks page shows another machine's open and closed tasks in the one list, each row naming its machine, and the machine filter narrows it; a comment, a done with a note and each wake choice, a decline, a reopen and a card's `seen` each reach that machine's store with the effect they have there, a reopen leaving no outcome; an act whose answer was lost with the link is settled by section 5's table, each of its rows shown, and applied once under the key it was pressed with; two presses are two acts; the Tasks row counts another machine's blocking task, keeps it counted when that machine's link drops, and draws again only when its number changed; another machine's board item opens the board at its task by the one navigation path, and the session where the board is not held; a destination restored for a machine whose board is not held opens this machine's board; a block of HTML in another machine's task runs in a frame sealed on this Mac; a machine without `rl2.tasks`, and one this member does not own, shows today's behaviour and is asked again only after ownership's inputs or the link have changed, a change of certificates under one head among the cases; when a machine's link drops, its rows stay in the list marked not current, none of its cards offers an act, and its blocking tasks stay in the Tasks row's count; when the link returns, a card offers its acts again only once a view has been read on it, and a task closed meanwhile leaves the list and the count then; after the app starts again with that machine still out of reach, nothing of its board is shown and the page says the machine is not reachable; a task of another machine that comes to wait as blocking raises one notice, in the form another machine's question takes, a reconnect raises none for one already accounted for, and the account's bound is the sheet's. This machine's own board passes its suites unchanged, and an act on this machine's task goes by the path it goes today. Live on the owner's two Macs at recomposition.
- **Edges:** blocked-by: B4.1; B4.0; `external:` B7 landed whole (both change the renderer's board store and the app's host); ux-wave's look at the drawn frames, and then the owner's. ux-wave's consent is given (section 6). blocks: B4.5.
- **Contracts:** consumer of Z1, Z2 and Z3.
- **Design inheritance:** sections 1, 5 and 6; section 6's six conditions are the holder's and bind this child.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.1 and B4.0.

### B4.3: The phone's board — plan

- **Purpose:** An owner reads and completes a machine's tasks from the phone's web app.
- **Acceptance:** Acceptance 1, 3, 5 and 8 for the phone's class, in the endpoint's suites and desk-web's e2e group with a virtual authenticator:
  - an owner's paired phone lists a machine's tasks, opens one, comments, marks it done with a note and the wake choice, declines it and reopens a closed one, each act under an assertion, for a task of a terminal session and of a MAWS-run one; a done reaches a running asker as the notice, wakes a stopped one where the wake was chosen and starts nothing where it was not, and for an ended asker writes the project's line; a reopen makes no outcome;
  - a phone whose member does not own the machine is refused and shown nothing of it, and a member made an owner sees the board with no new pairing;
  - a valid assertion does not carry a second line, a `seen`, a `shown`, a `tell` or a line that names files; an act is refused before the door where its task was revised since the view and where an agent commented since, a comment likewise; the asker stopping since the view refuses nothing; a refused act's card draws the task as it now reads; opening a card on the phone clears no "Updated";
  - an act whose acknowledgement was lost is settled after a reload by its query; where the query gives no verdict of the door's (an operation not held, cut off, or ended with the door timed out) the page sends nothing, reads the task and shows it, the act applied showing as the task's state or in its thread, and an act the person then presses is a new one; a second member in the same browser is shown none of the first's notes or kept acts, and after a sitting with the board the browser's storage holds no title, body, project or tag of a task;
  - a machine no channel has reached is shown as not reachable with nothing of its board; when a channel that was open drops, that machine's rows stay marked not current with no act offered, and after a channel opens again a card offers its acts only once a view has been read on it; after a reload nothing of that machine's board is shown until it is reached;
  - the grid's first load keeps its budget and fetches no chunk of the board;
  - with an older page, an older endpoint and an endpoint that has B4.1 alone, today's cards and sheets draw, answer and notify as before, and the page shows no board it cannot read;
  - the board's registration with `reach: remote` is alive while the endpoint is enrolled, lists `rl2.tasks-cards` and is connected and the board is on, is gone within 30 seconds of any of them ending, and a terminal session under SSH there prints the phone's address of the board, and `sminos task list` once the board is switched off.
  Live on a Mac with the hub and a driven browser; and the built screens on a real phone put to the owner.
- **Edges:** blocked-by: B4.1; B4.0; `external:` the endpoint's and desk-web's holder's consent; the owner's look at the drawn frames. blocks: B4.4, B4.5.
- **Contracts:** consumer of Z1, Z2 and Z3; owner of Z4 and Z6.
- **Design inheritance:** sections 5 and 7, binding. Advisory: the route in `apps/desk-web/src/shell/layout.ts`, the screens beside `src/views/cards/` in the lazily loaded part, the storage under the scope `sheet-keys.ts` builds, the registration written where the sheet's cards file is.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.1 and B4.0.

### B4.4: The count and the push — plan

- **Purpose:** The owner's phone is told, once, that a task blocks an agent on one of their machines.
- **Acceptance:** Acceptance 4, and 5 and 6 for the count:
  - a blocking task assigned in a terminal session while the spine is released and no channel is open is counted and has one push sent, whatever its session's listing; it has none sent at the endpoint's next start, at a comment or at the owner's own reopen; a task revised to blocking and one reopened by its asker each have one sent; a done, a decline and a withdrawal lower the number with no push; a task that closes as another arrives, the number unmoved, has one sent for the new one; a frame sent again after a lost confirmation pushes nothing more, also where the machine started again between the hub's taking the frame and its own record of the confirmation; a hub that stops between recording a number and sending its push sends none for it afterwards; at the first start of a build that counts, tasks found waiting are counted with no push; with the board switched off the number is told as none;
  - a member who does not own the machine is pushed nothing, and their app's socket receives no frame at all when only a machine's number moved, at a socket's start and at a change alike; an owner's app that has not said it reads the number is sent none; an owner by a certificate alone is pushed as an owner by the head is;
  - a marker written into a task's title, body and agent's comment is absent from what the hub stores and logs;
  - a hub that has not said it takes the frame is sent none; a subscription whose worker was installed before this unit is sent no task notice, and is sent one after its app has been opened once;
  - the phone's board shows a machine's count of blocking tasks before its channel has opened.
  On a real phone, locked: one notification for one blocking task, whose tap opens that machine's board.
- **Edges:** blocked-by: B4.3, seen live (the notification opens it). `external:` the hub and desk-web deployed before any machine's build counts; `external:` the consent of the hub's holder and of the endpoint's. blocks: nothing.
- **Contracts:** owner of Z5; consumer of Z1 and Z4.
- **Design inheritance:** section 8, binding where marked. Advisory: the tally of counted tasks modelled on `src/endpoint/sheet-tally.ts`, simpler for having one number and no listing; the stamp taken in `mawsd` as `src/mawsd/sheet-watch.ts` takes the sheet's records' stamps.
- **Required:** required.
- **Status:** not-dispatched; blocked-by B4.3.

### B4.5: Files over the remote path, and the phone's frames — cut at dispatch

- **Purpose:** What B7 gives a local card, a remote card gets: pictures and video drawn where the body places them, a picture or a video attached to a comment, a done or a decline, and on the phone a block of HTML run in a sealed frame.
- **Acceptance:** Acceptance 7, and 6 for a frame: a marker in a block of HTML is absent from what the hub stores and logs. Deliberately coarse: its gates are set when B7 has landed and section 9's open points are answered.
- **Edges:** blocked-by: `external:` B7 landed whole; B4.2 and B4.3. `external:` the consent of the endpoint's holder (the two commands' rows; a staging's admission, for the phone's class above all) and of the hub's (a second origin).
- **Contracts:** consumer of Z1; it adds to it.
- **Design inheritance:** section 9, advisory in whole. It may divide: files are the endpoint's and both hosts', the frame's origin is the hub's.
- **Required:** required for acceptance 7; the parent's A11 does not wait for it.
- **Status:** not-dispatched (deliberately late).

## Cross-Child Contracts

- **Z1 · The endpoint's board surface.** Section 2's rule at its four places (the rows, the release, the query, the mark) and the switch; section 3's names, kinds and capability; the `tasks` feed's name and message; the one line an act carries, and its refusals before the door; section 5's table as the endpoint answers it (a query that cannot be answered, an operation running, the door's verdict, and the answers that give none). *Owner:* B4.1, which fixes the exact shapes in its execution document and its fixtures. *Binds:* B4.2, B4.3, B4.4, B4.5. B4.3 adds the phone's class, its capability and Z6, and changes no row's floor; B4.5 adds the file commands and their capabilities.
- **Z2 · The components for a remote board.** The stub's row and card; the host's leave to send no `seen`; and how a board of several machines keeps them apart: a task's key across machines, a host a machine, the machine filter, and a machine's part drawn as not current. *Owner:* B4.0. *Consumers:* B4.2, B4.3. It changes the parent's X8 in place.
- **Z3 · The view's wire and its reading.** The pages' shape with their fixtures, and one pure function in `src/shared/task-board/` that takes the pages of a cut and gives the snapshot the components draw, naming the stubs. It draws nothing. *Owner:* B4.1. *Consumers:* B4.0 (the stub it draws), B4.2, B4.3.
- **Z4 · The phone's address of a board.** `/tasks/<machine ref>` and `/tasks/<machine ref>/<task id>`, and the registration that carries the first. *Owner:* B4.3. *Consumers:* B4.4 (where a notification lands); the parent's X4, which gains a registration with `reach: remote`.
- **Z5 · The count and the push.** What the endpoint tells the hub of a machine's blocking tasks and the number each push is asked under, to whom the hub sends the number and the push and how it reads a machine's owners, what each side writes down before it sends and keeps across a restart, what observes the store while the spine is released, and what each receiver must have said it reads. *Owner:* B4.4. No other child reads it.
- **Z6 · The phone's binding.** What a phone's act says beside its line, the digest's definition (one function in `src/shared/task-board/`, used by desk-web and by the machine side), and the machine side's check (section 7). *Owner:* B4.3. It rests on Z1's hand-off of the caller's class.
- **The parent's contracts.** X1, X2 and X3 are consumed unchanged: this unit asks nothing of sminos and moves no version of the set. X4 gains Z4's registration. X8 is changed in place by B4.0, and gains Z3's function.

## Ordering & Dependency Map

    (B7's first landing) ──> B4.1 ──┬──> B4.2 ──┐
    (B7 landed whole) ──> B4.0 ─────┤           ├──> B4.5
                                    └──> B4.3 ──┤
                                                └──> B4.4   (also: the hub and desk-web deployed first)

    B4.2 and B4.3 each need both B4.0 and B4.1. B4.0 needs Z3's fixtures for the stub it draws, which B4.1's execution document fixes before either is built.

B4.1 is first because both surfaces read the same rows, the same view and the same rule, and those are the security surface: settled once against fixtures, the two surface children are transport and drawing, and the phone's class is admitted to rows that are already in the tree and reviewed. B4.0 touches only the shared components and runs beside B4.1. B4.2 and B4.3 then run in parallel: one changes main and the renderer, the other the endpoint's class and desk-web. B4.4 is last of the four by the rule that what reaches a person unasked waits for the thing it opens to be seen working. B4.5 waits for B7 and for both hosts.

Two vertical children, the phone first and then the app, each with its own endpoint rows, were weighed and lost for the reason they lost in the sheet's C6: the rule and the view would be designed in the first and revisited in the second.

B7 is being built while this is written. Its second landing changes the card, its host and the renderer's store, which B4.0 and B4.2 change too, so they wait for it, and B4.3 with them through B4.0. B4.1 shares only the wire's minor, the block in `by-effect.ts` and the service, and starts from a master that holds B7's first landing. Writing B4.1's execution document waits on nothing.

## Verification

- This document: one adversarial review of the design and the cut together (2026-12-03: fourteen findings, all taken), and one narrower re-check of what the repair added (nine findings, all taken: among them that the phone sends no `seen` and never sends a line again where the machine cannot say what became of it, and that the session's count does not stand under section 2 with the hub as it is). Review of this document stops there; each plan child's execution document gets its own buildability review.
- Branch reviews through doperpowers:review-code: *high* for B4.1 (it widens what crosses the endpoint), for B4.3 (it gives the passkey-held class its first machine-wide reach) and for B4.4 (it changes the deployed hub and decides when a person is interrupted); *medium* for B4.0 and B4.2; B4.5 at the rung its cut names. The lesson the sheet's C6.1 left stands for B4.1: walk every path by which something of the board leaves the machine against section 2's four places, not a list of commands.
- The look: the owner's eye on drawn frames before B4.2 and B4.3 build, and on the built screens on a real phone before B4.3 ships.
- Recomposition: acceptance 1 to 8 as written, on the owner's Macs and phone, reusing a child's evidence where it proved the item on the real surface. The parent's A11 is closed by lines 1 and 3.

## Risks & Mitigations

- **The class's first reach beyond a session.** A page the endpoint does not trust is given a machine's whole board. It is admitted only for an owner; it reads only what its member already sees at the machine; each act is one line under one assertion, bound to the task as the machine holds it, and it writes no `seen`; and the rows it is admitted to are B4.1's, reviewed before the class touches them.
- **What the phone reads, it reads with no gesture.** An assertion guards each act, not a read, as for the cards and the sheet today. So a hub that served other code to an owner's paired phone could read that owner's machines' open tasks and those closed within their 30 days, bodies, notes and comments with them, where today it could read what waits on their sessions. A task's body is an agent's guide and should hold no secret, and a note is the owner's own. Narrowing the phone to open tasks alone, with no Closed tab and no Reopen there, is the smaller reach, and the endpoint's holder may ask for it at B4.3.
- **The rule has more exits than rows.** An attention item, a query, a completion and a count each carry something of the board past a command's admission. Section 2 names the four it found and B4.1 tests each with a member who holds everything but ownership; the high-rung review looks for a fifth.
- **B7 beside this unit.** Three children share files with B7's second landing and wait for it rather than merge around it. The price is that neither remote board can be built before B7 has landed; B4.1 and every execution document can be written meanwhile.
- **A real phone is the owner's.** No gate can press Face ID or receive a push on a locked phone. The suites use a virtual authenticator; the gesture and the notification are the owner's sitting before B4.3 and B4.4 ship.
- **A gesture for every act.** The owner already found one passkey an act "a bit too much" on the sheet (MAWS #932). The board adds acts of the same kind. It ships as the sheet did, and the window is that ticket's.
- **On the phone, an act whose fate the machine cannot say is left to the person's eye.** The page shows the task as it now reads and sends nothing on its own. A person who does not see their own comment in the thread and writes it again has made two; a done, a decline and a reopen cannot be doubled, since the task's state has moved. The app has no such case: it sends the same key again.
- **A phone that has not opened the app since the deploy is pushed nothing for a task.** Its worker cannot read the notice (section 8). It is said here and not built around: sending it the notice would show a notification that says nothing.

## Deferred / Out of Scope

**Deferred (may return):** a task read and acted on by a member who owns its asking session and not its machine (section 2: when members who do not own a machine run sessions on it); the member who acted, in the store; a copy of a board that outlives its machine's link; a `seen` from the phone with no act (MAWS #932); a task's title in a notification; a video streamed to the phone; a reader that pages at its source, for a store too large to list.

**Out of scope:** the local page for another machine's board (the parent's); any change to sminos, the store or the published set; the question sheet's rows, views and counts, which this unit reads as models and does not edit beyond the seams its children ask their holder for.

## Tracking Map

The composite's writer ruled section 2 on 2026-12-03, and the owner answered the four decisions put to them the same day, each as recommended (the parent's R28 to R31): the push's carrier (section 8), one list (section 6), the app's notice (section 6), attaching from a remote surface (section 9). ux-wave's consent for B4.2 is given, on section 6's conditions; the endpoint's and desk-web's holder is reading sections 2, 3, 7, 8 and 9, and the hub's holder is not yet named. The commit the owner approves for dispatch is named here when they have. No ticket is registered before that.

| child | artifact | status |
|---|---|---|
| B4.0 the components take a remote board | its execution document, at dispatch | not-dispatched; waits for B7 landed whole |
| B4.1 the endpoint carries the board | its execution document, at dispatch | not-dispatched; waits for B7's first landing and the holder's consent |
| B4.2 the MAWS app, other machines' boards | its execution document, at dispatch | not-dispatched; blocked-by B4.1 and B4.0 |
| B4.3 the phone's board | its execution document, at dispatch | not-dispatched; blocked-by B4.1 and B4.0 |
| B4.4 the count and the push | its execution document, at dispatch | not-dispatched; blocked-by B4.3; the hub's holder to be named |
| B4.5 files over the remote path, and the phone's frames | its own cut, at dispatch | not-dispatched (deliberately late) |

## Outcomes & Retrospective

Pending — written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
