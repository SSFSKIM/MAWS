# The hosted store, H3 — tasks through the store: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H3** (Tasks through the store). **Parent pin:** MAWS `origin/master` at `6900e84d7` (revision 2 of the composite), where that file's SHA-256 begins `bc6118e32380410f`. The child's section there ("### H3: …") is its purpose, acceptance and edges. Its design is section 3's stamp, sections 6 to 9, the contracts Z1 to Z6 and section 17's one delegated unknown. This document restates none of it. Ticket: MAWS #1006.
>
> **The board's own design** is the Task Board's composite, doperpowers `docs/doperpowers/specs/2026-11-27-task-board-design.md` (read at doperpowers `origin/main` `3e49f3793`, where its SHA-256 begins `3df81fafbc8e4d2d`): the store (D3), the door (D4), the outcomes (D5), B7's files and B8's defer, and the published set, doperpowers `sminos/types/tasks/`, at version 8. H3 carries the board as a kind and changes nothing of what the board is. Two rulings of the owner's that the board's holder has queued and that composite does not hold yet, R49 (any session may mark a task done, and reopen a done one) and R50 (the human's silent Dismiss), bind this child as far as T11 says.
>
> **Built on, all landed.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`). The hub's store (H1, `apps/desk-hub/src/objects/store*.ts`), whose execution document `docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md` holds the member's routes and "What H2, the kinds and Fleet Web hold to". The machine's engine (H2, `src/endpoint/store/`, `src/endpoint/press-check.ts`, `src/mawsd/store-*.ts`), whose execution document `docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md` holds `StoreKind` and the engine's "As built". Fleet View's FV2 (`docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md`), which added two kinds the way this child adds one and is the model for where a kind lives. The board's service with B7's file read and staging (`src/services/task-board/`, the Task Board's B7a, MAWS #1039).
>
> **Written against:** MAWS master at `6900e84d7`; doperpowers main at `3e49f3793` (sminos 1.89.0, the board's set at version 8). Every fact below about what exists was read there and names its file and symbol.
>
> **Rulings taken, and from whom** (all of the composite's writer, event-manager, on 2026-12-05, on this document's own proposals). A press for a task the machine does not send is refused `switched-off` in the door's step, after the member's standing was judged (T7). A press that brings a file waits for a reading of a key's first verdict that H6's tasks gate adds to the board's door; Z6 is not relaxed, and that gate keeps the pressed time out of the door's digest (T8). A task of a session that was cleared, has ended or is a member of no project is counted as private, and a durable mark of privacy on the task must land before any hosted page shows tasks (T4). The private count takes a deferred task (T4). The switch is turned on as a change of its own, after clause 16 (T2).

## Purpose

The owner is away from a Mac whose session has put a task on the board: log in to a console, with a screen recording of where to click. Today that task is seen only at that Mac. After this child the Mac keeps the hub's copy of its whole board current, the task's files with it, so the hosted page can show a sleeping Mac's open and closed tasks. A done, a decline, a comment, a reopen, a deferral or a move back that the owner presses there waits at the hub and is applied once, by the board's own door, when the Mac can be reached; the asker is told by its own machine, as from any local surface. A new blocking task raises one notification on the phone. A task of a private session is never copied: the page is told only how many wait there.

The hosted page that draws this is not this child's (the components are H7's, the site is Fleet View's). What this child delivers is the machine's part, proved through the store's own interface by a scripted member.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/store-file.local.test.ts` runs the engine and the hub together for the first time with a file and a door, and `test/endpoint/task-store.local.test.ts` runs a built `mawsd` enrolled at the hub's local runtime with a scripted board behind it and the store's scripted member in front: the member reads a blocking task with its picture and sees one push; reads it still with the daemon stopped; presses Done with a note while the daemon is down, and reads the door's verdict after it returns, the scripted door having applied the line once.

**What it must not be.**

- Not a second reader of the board, and not a reader of its store. Every record is what `sminos task list` printed, every file what `sminos task file` printed, and every act a line handed to `sminos task act`. MAWS opens nothing under the sminos home's `tasks/` but to `stat` one file (the Task Board's D4 and B7, binding).
- Not a judge of a press, of a line's shape or of a task's state. Who may press is `press-check.ts`'s; everything else is the door's (the composite's section 4, binding).
- Not a way for anything of a private session's task to leave its machine: not as a record, not as a file whose upload was under way, and not as the answer to a press.
- Not a cost on a quiet machine: no command and no spine load while nothing of the board, its sessions or the date moves.
- Not a change to anything in use: with its switch off, which it is at landing, no kind is given and every frame and call is today's (T2).

## Progress

- [x] (2026-12-05) This document written against MAWS `6900e84d7` and doperpowers `3e49f3793`.
- [x] (2026-12-05) The document's buildability review (`doperpowers:adversarial-reviewer`), first round: fifteen findings. Fourteen changed the document, each in the section it bears on; one is answered where it was raised (a private count's notice id, T5).
- [x] (2026-12-05) The re-review of what the first round changed: nine findings, and no further round. Six changed the document (where a press for a task that is not sent is refused, T7; what the door's step looks at, T7 and T8; a private count's ids are keyed, T5; `known` and a line with no file, M7; the set's version and the stamp, T6; clause 9's clock, M5). Three are limits or rulings asked, each with its reason (an answer made before a session turned private; a private task the owner closes and reopens; the count of private tasks that includes Later).
- [x] (2026-12-05) A last check of the three mechanisms the re-review led to (the door's step, the keyed id, a line with no file once `known` exists): one finding, kept as a limit with its reason (T7's last point), and review stops here.
- [x] (2026-12-05) The composite's writer's rulings on this document's five questions, each as it was proposed, with one precondition added (a durable mark of privacy before any hosted page shows tasks); they are written into T2, T4, T7 and T8.
- [x] (2026-12-05) M1 — the two halves together, with the kind made for the test. `e011a6150`..`37b804238`, reviewed clean. No defect in the hub, the engine or the protocol, and none of them changed. The suite runs the endpoint in process, its wire the endpoint's `fetch` option (it records calls, holds an upload, loses an answer, changes a byte), not a capture proxy. It proves beyond clause 1: at the door's entry the press's file is already staged with the member's bytes, for the Mac's and the browser's signer alike; a byte changed on the wire ends the press `file-missing` with the door never reached; the restart is proved from the engine's record of answers and, with `store-answered.json` removed, from the kind's `known` (the path M7 relies on). A fate answered by a receipt reads `{ key, state, at, receipt, verdicts: {} }`, which M4's and M5's suites read too.
- [ ] M2 — the board as records: the shapes, the service's two calls, the seam.
- [ ] Fold the service's second name back (the composite's writer, event-manager, 2026-12-05). `createTaskBoardServiceWithStore` is temporary: clause 15 keeps B7's files still only while B7b and B7c are in flight. Once both are on master, `createTaskBoardService` takes the widened type, the second name goes, and `watch.test.ts`'s cast is fixed; on this branch if that is before the pull request, else as a follow-up named in its Residue.
- [ ] M3 — the kind syncs.
- [ ] M4 — the presses that bring no file.
- [ ] M5 — the acceptance on the hub's local runtime (clauses 2 to 12, and 15).
- [ ] M6 — defer, on the pin at version 8 (clause 13; waits for the Task Board's B8, M2, on master: T10).
- [ ] M7 — a press's files, and the pressed time (clause 14; waits for H6's tasks gate: T10).
- [ ] The branch review (doperpowers:review-code, medium).
- [ ] Clause 16, by hand, by the dispatching session, before the switch is turned on.

## Acceptance

H3's acceptance in the composite, cut into clauses. Clause 1 is seen in `test/endpoint/store-file.local.test.ts`. Clauses 2 to 15 are seen in `test/endpoint/task-store.local.test.ts`, with a built `mawsd` started with `MAWS_STORE_TASKS=1`, desk-hub's Worker in Miniflare keeping a store (`test/endpoint/miniflare-hub.ts`), the store's scripted member (`apps/desk-hub/test/support/store-member.ts`), the pushes that hub keeps for a suite, and the board's stand-in (`test/support/fake-sminos-board.mjs`). "The member reads" means through the store's member routes (Z4). "The bytes uploaded" means every request body the machine sent under `/machine/store/`, captured at a proxy as `test/endpoint/fleet-machine.ts` captures them. "Stopped" is the daemon's process ended. The door is the pin's: the stand-in replays the pinned set's door steps and decides nothing, so each press of the suite carries a line of a pinned fixture. M3 and M4 show on H2's double what a double can show of the same clauses: the lists, envelopes and statuses the machine sends, and the lines it hands the door. What a member is served and what is pushed are the real hub's to show, at M5.

1. **The two halves together.** With the kind made for H2's tests (`test/endpoint/store-kind.ts`), an endpoint enrolled at the hub's local runtime: the member reads the kind's record, whole, and the bytes of its file; the member uploads a file and presses with it; the kind's door applies the line once with the file staged; the member reads the door's receipt and the record at its next revision.
2. **A blocking task reaches the hub with its files, and raises one push.** On a machine with nothing open, a blocking task with a picture and a video is assigned: the member reads one `task` record whose body holds the task as the reader printed it, reads each file's bytes under its own type, and the hub sent one push that names the kind, the machine, the task and the notice, with the task's title as its line.
3. **A sleeping Mac.** With the daemon stopped the member reads the same open task and a closed one, each with its comments, outcomes and reopens, the picture's bytes, and the hub's time of the machine's last sync.
4. **A press waits, then applies once.** With the daemon stopped the member presses a `done` with a note: its fate reads `waiting`. The daemon starts: the fate reads the door's verdict, word for word, `told` among it; the stand-in heard one `act` whose line is the press's; the member reads the task closed, the note on its outcome.
5. **Once.** The daemon is killed after the stand-in applied that line and before the hub confirmed the answer, and started again: the press is handed again and answered with the same verdict, and the task is as the first application left it.
6. **A late press loses cleanly.** A `done` pressed at the revision the copy showed, for a task its asker revised while the daemon was stopped: the fate reads the door's `stale` with the current revision; the task, its history and its files are as they were, and the store holds the one kept verdict more that a door keeps for a refusal.
7. **A closed task is reopened from the copy.** The member presses a `reopen` at the revision the copy's closed task shows: the fate reads `applied`, the member reads the task open at the next revision with the reopen in its history, and no push was sent for it.
8. **Private, and whose.** A task whose session the machine's sminos reports private, and one whose session the endpoint holds no record of: no record under either task's id is uploaded, and the bytes uploaded hold neither one's title, its body nor a file of its own; the kind's status counts two for the machine's owners; the private one being blocking, at most one push is sent, and it names no record and carries no line. A session that turns private takes its task's record from the hub at the next sync. A press of the owner's that names the private task, and one that names a task the board never held, are answered alike, `switched-off`, and the stand-in heard no `act` for either. A second member, who owns a session on the machine and not the machine, reads no task and no count; that member's press for a task that is sent and one for a task the board never held are answered alike, `not-theirs`.
9. **Kept no longer than its Mac keeps it.** A closed task's envelope says it lapses thirty days after it closed, and an open one's says nothing. A task the stand-in's store drops is gone from what the member reads at the next sync. With the daemon stopped and the hub's clock moved past a closed task's lapse, and not past the machine's own thirty days of silence, the member reads neither that task nor its file, and still reads an open one.
10. **One notification.** After clause 2's push: a restart of the daemon, a second sync with nothing changed, an agent's comment, its asker's revise that leaves it blocking, the owner's comment pressed from the store, and the owner's reopen of clause 7 each send none. A needed task its asker revises to blocking sends one, and a done blocking task its asker reopens sends one.
11. **The hub is not needed.** With the hub stopped, the store's file written as a door's step writes it (a task assigned, another closed) is read by the board's service as before. When the hub returns the member reads both changes, each once, and one push was sent for the new blocking task.
12. **The switch.** With `MAWS_STORE_TASKS` unset on a profile where it was never `1`, the daemon's `hello` lists what it lists today and no store call is made for tasks. Set to `0` after a sync, the member reads no task of the machine and the kind's status says it is off. Unset again after it was `1`, the same as `0`. With the board's own switch off (`MAWS_TASK_BOARD=0`) and `MAWS_STORE_TASKS=1`, the same.
13. **Defer** (M6). A `defer` to a day pressed from the store: the member reads the task with the deferral standing, and no push was sent. A `defer` whose day is past by the stand-in's date when the daemon applies it: the fate reads the door's `refused` with `until-past`. The stand-in's date moved past a deferred task's day: within the suite's bound the member reads the task with no deferral, and no push was sent; an `undefer` pressed for another sends none either.
14. **A press that brings a picture** (M7). With the daemon stopped the member uploads a picture and presses a `done` with a note and that picture: it waits. The daemon starts: the fate reads the door's verdict; the stand-in heard one staging of those bytes and one `act` whose line is the press's, given the time the hub recorded the press; the member reads the task closed, the picture on its outcome. Killed after the stand-in applied it and before the hub confirmed, and started again: the same verdict, and the machine fetched the picture from the hub no second time.
15. **Nothing in use changes.** The board's suites, the sheet's and the endpoint's pass with no edit to a test (`git diff origin/master --stat -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' src/services/sheet src/shared/sheet src/shared/task-board src/renderer` prints nothing, and no existing test file under `src/services/task-board/` or `src/mawsd/sheet-page/` is in the branch's diff).
16. **The asker is told** (by hand, the dispatching session's). The stand-in replays a door's step and tells no one, so no hosted gate can see the telling. On one of the owner's Macs with the installed sminos, `MAWS_STORE_TASKS=1` and the staging hub: a blocking task a stopped session assigned is marked done by a press, and that session starts in the background with the board's notice. The door's telling is code this child does not touch; this clause is the first time it follows a press.

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build, and a re-review of what it changes while findings survive. The branch is reviewed through doperpowers:review-code at **medium** (the composite's Verification names H3's rung), its brief naming this document and the commit that added it. The review's brief carries the composite's lesson: it walks every path by which something of a task leaves the machine (clause 8 guards them: a record, a file, a status, a press's answer) and every path by which a line reaches the door (clauses 4 to 6), not a list of files. The store's holder is told when the pull request opens whether anything under `src/endpoint/store/`, `press-check.ts` or `apps/desk-hub/` moved (M1 may find a defect there; nothing else here edits them).

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (`nice -n 10 pnpm exec vitest run <file>`; `nice -n 10 pnpm exec eslint <file>`). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions, so a commit must already hold what the gate needs. `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, secret's name or value, or path of the owner's in code, fixtures, this document or the pull request; the docs gate refuses a home-folder path. A fixture's hosts end in `.test`; a fixture's key is a word or the lowest UUID, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson). Tasks, titles and text in fixtures are the pinned set's or invented.
- **The engine knows no kind** (H2's constraint, kept). No file under `src/endpoint/store/`, nor `press-check.ts`, imports from `src/endpoint/tasks/`, `src/shared/task-store/`, `src/shared/task-board/` or `src/services/`. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`): no method of this child's source or service is named `door`, `stage` or `known`.
- **MAWS opens nothing of the board's store** (the Task Board's D4 and B7, binding). The one thing read under the sminos home's `tasks/` is `state.json`'s `stat`, by `boardStamp` (`src/services/task-board/stamp.ts`), and a directory watch that reads no file. A record is the reader's output, a file's bytes are `sminos task file`'s through B7's service, a staging is `sminos task stage`'s through B7's service, and no key's verdict is looked up in the store's file.
- **The board's surfaces are not edited.** `src/shared/task-board/`, `src/renderer/`, the board's watch, waker, attention feed and wire (`src/services/task-board/watch.ts`, `waker.ts`, `attention.ts`, `register.ts`), the page server, and every existing test of them are as they were: the Task Board's B7b and B8 are building in them. `src/services/task-board/service.ts` gains an interface of its own beside the two it has and loses nothing (M2). The sheet's files are not edited, and nothing the board's kind does wakes the sheet's notifier or writes its counted files (the sheet's holder's condition on H2).
- **The spine is loaded only for a difference.** `stamp` and `watch` load no spine and run no command. A read is made only where the stamp moved.
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why): the new seam under `src/mawsd/` holds no runtime import of either. The endpoint imports nothing of `src/services/`; what the two share lives in `src/shared/task-store/`.
- **Nothing logs content.** A log line may carry the kind's name, a task's id, a press's key, a refusal's name, a count and an exit code; never a title, a body, a note, a line, a verdict, a file's name, or anything a command printed.
- **No new dependency, no new IPC name.** Nothing here crosses a process boundary that is not already crossed, so `WIRE_MINOR` does not move.
- **Binding inheritance:** the composite's section 1 (the copy, the inbox, the bytes), section 3 (a list only from a whole read; nothing sent from a read its source has moved on from), section 4 (a press is the act as the door will take it; the door's answer word for word; every refusal ends its press), section 5 (what a machine checks, each judgment good for one step), section 6 (a machine's tasks are its owners' alone; a private session stays on its machine; what a member may not read is answered as what does not exist), section 7 and section 8 (the machine decides what deserves a notification, by the causes that section lists, and the hub sends each once). **Contracts:** Z1 to Z3 as H0 built them, Z5 as H1 built it (`ownersOnly('task')`), Z6 as `StoreKind` (`src/endpoint/store/kind.ts`), which this child implements and does not change before M7, whose one addition to it is named there. The Task Board's X1 to X3 are consumed at the version a machine's sminos has; nothing of them is changed.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **T1. The kind is built in the endpoint, from a source `mawsd` gives.** As FV2's are: `EndpointOptions.tasks` carries a `TaskSource` (Interfaces), and the kind is made in the endpoint's constructor beside Fleet View's, where it can read the endpoint's own record of each session (`rl10.members`), which is the one place this machine's word on a session's privacy is held. *Lost:* a kind made in `mawsd` through `storeExtras`' makers (`src/mawsd/store-seam.ts`), which are handed the spine and nothing of the endpoint, so privacy would have to be read some other way than the one every other decision on this machine reads.
- **T2. One switch, off at landing, and off for good once it was on.** `MAWS_STORE_TASKS` in the daemon's own environment, read once where the daemon builds the endpoint's extras, as `MAWS_FLEET_STORE` is (`src/mawsd/fleet-seam.ts`). `1`: the kind is built and on, and the seam writes a marker in the daemon's own profile directory (`store-tasks-was-on`, empty) before it hands the source over. `0`: it is built and says it is off, so the engine sends an empty list that says so, the hub drops what it held, and a press is `switched-off`; an off kind asks the source for nothing. Unset: the constant `STORE_TASKS_DEFAULT_ON` decides, and it is `false`; with it false and no marker, no source is handed to the endpoint and no kind is built; with the marker, as `0`. Any other value is taken as unset and said once. The board's own switch (`boardOn`, `src/services/task-board/on.ts`) is a second condition: with it off the kind says off whatever `MAWS_STORE_TASKS` says, which is the composite's "a board that is switched off sends an empty list".
  - *Why the marker:* a list removes copies only of the kind it names (`StoreCopy.install`), so a Mac that synced under `1` and then merely lost the variable would send nothing more, and its last board, recordings among it, would stand at the hub, deaf to a later removal or a session turned private, until the hub's thirty days of silence. FV2 logged that as a limit for its two kinds; a board's files make it worth the marker.
  - *Why off at landing:* H1's store landed switched off and was turned on in staging and then in production, each as a change of its own, and FV2's kinds wait behind theirs; a board's first sync sends up to 2 GiB of files, and it should first be watched once on one Mac against the staging hub (clause 16). Turning the constant on is a change of its own, made after clause 16 was seen (the composite's writer's ruling, event-manager, 2026-12-05).
- **T3. A record is one task as the reader printed it.** Its envelope: the kind `task`; the id, the task's own (`t7`); `whose`, `{ of: 'machine' }`; `lapses`, for a closed task the time it closed (`closed.at`) plus thirty days, as an ISO time with milliseconds, and null for an open one; `bytes`, the files it names (below); `notice`, T5's. Its body is `TaskBody` (Interfaces): the task object exactly as `sminos task list --all --json` printed it, parsed as JSON and not under MAWS's model, beside `wakesMaws`, whether this machine's MAWS is set to start a session it runs (`wakeOn`, `src/services/task-board/waker.ts`, the switch and not the live waker's state, so that it can stand in the stamp: T6).
  - *Why as printed, and not under `BoardTaskSchema`:* that model drops every field it does not know, and it is pinned at the set's version 7 while the installed sminos prints version 8. A copy cut to the model would lose a task's `deferred` today and, after R49, who marked a task done. The hub stores a body and does not read it; the page reads it under the set's version, which the kind's status carries (`set`, the `set` the reader's answer carried, null where it carried none), by the Task Board's X3 rule that a surface takes a version's fields only from an answer whose `set` says so.
  - *What the kind itself reads of a task* is a short list (`readStoreTask`, Interfaces). A task that does not read fails the whole read, said once: a list is whole or nothing, and a record is never removed because the machine could not read it.
  - *The bytes,* only from a reader whose `set` is 7 or more (`TASK_FILES_SET`): an older reader hands on the `files` a newer command stored and has no `sminos task file` to read one by, so a record that named them would never be whole at the hub. From such a reader a record names no bytes, and its body still holds what was printed. Otherwise every file the task names: its own, each comment's, each outcome's (a reader gives a human's comment the files of its outcome, so a file is counted once, by its id). An envelope holds at most 64 (`STORE_RECORD_MAX_FILES`) and a task can name more (20 of its own, 8 on each agent's comment and each act). Past 64 the envelope names the task's own files first and then the comments' and outcomes' from the newest back; the rest are not sent, and the page draws each by its name, as a surface draws a file it cannot show. Logged once a task; a row of the tracker.
  - *A title is cut for the envelope.* A title is at most 200 code points, and a notice's line and a stub's title are held to 240 UTF-16 units (`isStoreNotice`, `isStoreStub`), which 121 characters outside the basic plane pass. So the line and the stub's title are the title cut to 240 units, never through a code point; the body holds it whole.
  - *Nothing of the store's `seq` is in a body.* It moves at every change of any task, so a body that carried it would change every record's digest at every write. A `seen` pressed from a copy names the task's `agentSeq` as the copy shows it, which is what "Updated" is judged against.
  - *The order* a read gives its records in: open tasks in the reader's order, then closed ones from the newest closing back. The engine sends records in that order and files after them in the same order (the composite's Risks, "The first sync of a busy machine").
  - `stub` answers the task's title, cut as above, and its state.
- **T4. What is sent, what is counted, and when nothing is said.** One function decides, from one synchronous look at the endpoint's records after the board was read.
  - A task is **sent** when the endpoint holds a record, whose `access` is not `private`, for each session the task names as its own: the session that asked (`askers[0].session`) and the session its outcomes go to now (the reader's `target.session`), which differ once a `/clear` has moved the conversation on (`rl10.members.recordOf`, which writes nothing). *Why both:* the composite keeps "the tasks it asked for" of a private session on its machine, and a body holds the asker's words and files whoever is told of them now; the target is checked as well because the task is that conversation's from then on.
  - Any other task is **private**: one of the two records says so, or the endpoint holds none. So a task whose asking session was cleared, has ended, was retired or is a member of no project is private, since its record is dropped when it leaves. That is the composite's rule, "a task whose asking session's privacy the machine cannot read is treated as private", and it is kept for H3 because it fails closed (the composite's writer's ruling, event-manager, 2026-12-05). Its reach is wide, since a `/clear` is common: an owner's phone would miss most of a cleared conversation's tasks. So the ruling names a **precondition that is not this child's to build: a durable mark of privacy on the task itself, written when it is assigned (with R49's version of the board's set, or with H6's tasks gate), lands before any hosted page shows tasks** (H8's app, Fleet View's site). With that mark the machine reads a task's privacy from the task, and this rule falls back to the mark.
  - A private task is in no record. Those that are open, a deferral standing or not (the composite's writer's ruling, event-manager, 2026-12-05), are counted, in one entry of `status.private` whose owners are the machine's owners as the head gives them (`machineOwnerMembers`, `src/endpoint/grants.ts`): a task is its machine's owners' whoever owns its session, and the hub gives the count to no one else. A count that left deferred tasks out would be zero, which a status cannot say, for a machine whose one private task is deferred, and that task's notice would then be new at its return. The entry's `notices` are T5's ids of the private tasks that are open and blocking, at most 32 (`STORE_PRIVATE_NOTICES_MAX`), those of the highest task numbers.
  - **No list while privacy cannot be read at all.** The endpoint's records are empty at each start until sminos restates them, and while that link is down or a restatement is open, every task would read as private and a list would take the whole board off the hub. So the kind keeps its own word for **linked**, built from `rl10.members`' `onSeen` tellings alone, as FV2's reader builds its own (false from a link's end or a restatement's opening, true from `done` on the same link; never from `sminosView().restating`, which drops before the last withdrawal). Not linked, `stamp` answers null and `read` answers null without loading the spine, having waited at most `TASK_STORE_TIMING.linkWaitMs` for a restatement that is open. Null too where the machine's owners cannot be read or are none. The copy then stands as it was.
  - A read looks at the records after it has the board: privacy is judged in one synchronous step once the board's answer is in hand, and where linked turned false while the read awaited, the read answers null.
- **T5. The notice is read from the task alone** (the composite's section 17, settled here). A task carries a notice while it is open and its class is `blocking`. The notice's line is its title (T3). Its id is `taskNoticeId(id, e)`, where `e` is the task's **opening**: 1, and one more for each time an agent reopened it. That count is read as the task's outcomes of the kind `done` less the human's reopens of a done task (the entries of `reopens` whose `was.how` is `done`), never below zero: an agent reopens only a done task, each done makes one outcome, and every done of a task that is open now was undone by exactly one reopen, the human's or an agent's. The id is the first 32 hexadecimal characters of the SHA-256 of `maws-task-notice-v1:<task id>:<e>`.
  - *What it gives, against section 8's list.* Assigned blocking: `e` is 1, new. Revised to blocking: the task carried no notice before, new. Reopened by its asker: `e` rises, new. The owner's own reopen leaves `e` as it was: the id is the one already pushed. A revise that leaves the class blocking, a comment, a `seen`, a deferral, a move back and a deferred task's day coming change nothing the id is made of. A restart and a second sync send the same id.
  - *Why a deferred task keeps its notice.* The notice rides the envelope whether or not a deferral stands, so a task's return can never be the moment the hub first sees its id, which is what "a deferred task's return raises no push" needs.
  - *Why no closed task carries one.* A task assigned and closed while the hub was out of reach would be announced, closed, when the hub returned.
  - *Two edges, both rare, both rows of the tracker.* A task revised from blocking to another class and back within one opening is announced once, not twice. A task the hub never held open in its present opening (closed before the kind's first sync, or assigned and closed inside one outage) is pushed once if the owner reopens it themselves. *Lost:* an id by the revisions agents made (the revision less the human's reopens), which needs nothing of the outcomes and pushes again at every revise of a blocking task, a change in what the owner is sent that section 8 does not make. *Lost:* the machine keeping what it has announced, as the sheet's tally does: a file of this child's own, a rule for losing it, and a second "first sync" to decide.
  - *A private count's ids are keyed.* Section 6 wants a count's ids to name nothing, and a digest of a task's number and opening can be matched by whoever tries each number: it would say which private task is open and blocking, and link its reopenings. So the ids in a count are `privateNoticeId(key, id, e)`, the same text under HMAC-SHA-256 with a key of 32 random bytes that the endpoint makes at first need and keeps in its state directory, under the enrollment it was made in, as it keeps its other files. A record's own id stays the plain digest: the hub holds that record. *What the key costs:* a key that is lost is made anew, and each private count is then announced once more, as a number.
  - *Three transitions that announce a task again,* each rare, each a row of the tracker. A session that turns private, or stops being private, while it holds an open blocking task: the id under one form is new to the hub when the other leaves, so the task is announced once more, as a count in the one direction and with its title in the other. And a private blocking task the owner closes and reopens themselves: a count carries ids only of open tasks and holds no entry at all where none is open, so the id leaves the hub's ledger at the closing and is new at the reopening. A record's id has no such gap, since a closed task's record stands at the hub for its thirty days.
- **T6. The stamp, and the watch.** The stamp is a digest of: `TASK_PROJECTION`, the revision of what a record holds, raised with every change of T3 to T5, so that a daemon that synced under the revision before reads again at its first start; the source's own stamp, which is `boardStamp` of the store's file, the machine's local date (a deferral's day and nothing else turns at midnight with no write) and the wake switch's answer; the machine's owners, sorted; and, for every session the endpoint holds, its id, its project, its `access`, its lane and whether a process holds it: its member frame's `state` is none of `stopped`, `gone`, `vacant` and `retired`, sminos's words for a session no process holds, and any other word reads as held. So a session that starts, stops, leaves, arrives, changes its access or moves to another project moves the stamp, and one that goes between work and waiting does not. It is null while T4 says nothing can be said, and while the source's switches have not answered. A kind that is off answers a constant.
  - *What it does not see,* and so what is as old as the last read: a target's `wake` and `why`, a project's name, the state of a session the endpoint holds no record of, and the installed sminos's version as `status.set` gives it (a plugin update shows there at the next read, while `admit` reads the door's version afresh at every press: T7). `wakesMaws` is the switch, so a machine whose switch is on and whose waker could not start says it wakes. A card offers the wake choice from the copy and the door decides on the present target (the composite's section 9), and its section 16 already says a card's asker state can be minutes old. These are an exception to Z6's "a stamp moves whenever a read would differ". The first three are learnt only by running the reader, which the stamp may not do. The set's version and the waker's live answer could be had without a command, but only from behind the spine's own inputs (`setVersion`, the waker), and neither is worth a second way to them: `status.set` gates what a page offers and never what a door takes, and the wake choice is the door's to honour. the exception is the composite's writer's to accept ("For the composite's writer", entry 14), and each is a row of the tracker.
  - `watch` is the source's watch of the store's directory (`watchStore`, `src/mawsd/store-watch.ts`, over `<sminos home>/tasks`), `rl10.members`' `onSeen`, and a change of the org's head. None loads the spine. The day's turn is met by the engine's slow pass.
- **T7. A press of kind `task` is one act, for a task the machine sends.** `record` is the task's id, `bound` is null (the line names the revision), `lines` holds exactly one line, which is the door's line exactly, and `bytes` holds the ids its `files` name, each once. `admit` answers, in this order: a kind that is off, `switched-off`; a press not of that shape, or whose line `readPressLine` does not take, `malformed`; the door's version through the source's `doorSet()`: null is the wait `door-unknown` (the service cannot tell "no sminos" from "not readable now", and a machine with no sminos has no board to press), a version below what the line needs is `old-door`; then the target, `{ of: 'machine' }`, for every act. Nothing `admit` answers depends on whether the board holds the task.
  - *A line reaches the door only for a task the kind sends* (the composite's writer's ruling, event-manager, 2026-12-05). The hub records a press for any id, and the door answers an id it holds, with its revision and state, differently from one it never held. So a press that named a private session's task, by a card drawn before the session turned private or by a number tried, would act on a task the store was never given and carry its state back through the hub as the press's answer. The kind therefore holds, from its latest read, the ids it sent and what they were read under: the store's file as `stat` gives it, the sessions' part of the stamp (T6), and linked.
    - `admit` prepares and does not decide: it asks `stamp()`, and where that is not the held read's it reads as `read()` does and holds the new ids; where either is null, the wait `board-unread`.
    - The door's step decides, with no await, before it hands the line over: where the store's file (`statNow`, a synchronous `stat`), the sessions' part made again from the endpoint's records, or linked is not what the held ids were read under, the wait `board-moved`, and the press is admitted again; where the task is not among the held ids, the refusal `switched-off` with the detail `no-record`; else the line is handed to the door. `stands()` answers by the same three, so the check meets most moves before the door's step does.
    - *Why at the door's step and not in `admit`:* the check calls `admit` before it judges the member's standing and returns its refusal at once (`judgePress`), so a refusal there would tell a member who owns no part of the machine which task numbers exist. At the door's step the member has been judged an owner. A task that is private, and one the board never held, are then answered alike to an owner, and every press of anyone else is `not-theirs`, which is section 6's rule that what a member may not read is answered as what does not exist.
    - *Why `switched-off`:* it is Z3's word for "this machine keeps no such thing in the store", and the kind is, for that task, not carrying it. It is the kind's fact about a record it keeps on the hub and says nothing of whether the member may. *Lost:* applying such a press, on the ground that section 5's five rules are the whole of the check: the answer would be the one thing of a private task that left its machine.
    - *An answer once made is the press's.* A press applied while its task was sent keeps its receipt when the session turns private afterwards: the engine's record of answers sends it again as it first was, and that is right, since it answers an act the owner made on a card they were shown. One edge is a row of the tracker: a machine that lost that record, for a press applied before the session turned private, answers `switched-off` to a done that was applied.
    - *What the door's step cannot see.* Which session a task's outcomes go to also follows the thread's own record of its current session, which sminos can move with no write of the store (a thread handed on), and the endpoint learns of the new session only when sminos reports it, seconds later. A press handed over in that moment, for a task whose new session is private, is applied on the ids of the read before, and its verdict leaves. The same moment is open to a sync, and is as wide as sminos's report is late. It is a row of the tracker; what would close it is the board's door refusing a line unless the task's target is the one the machine judged, which is a change to the door.
  - *The kind reads little of a line, and the door reads all of it.* `readPressLine` holds a line to: `v` 1; `key` a UUID; `task` the press's record; `act` one of `TASK_PRESS_ACTS` (Interfaces), which names each act a surface may send with the set's version whose door first takes it; and `files`, where there, one to eight `{ id, name }` whose ids are exactly the press's `bytes`. `shown` and `tell` are a deliverer's and are not in the table. Everything else of the line is the door's to judge, at whatever version it is: a kind that restated the line's schema would refuse a line a newer door takes, as MAWS's own `readLine`, pinned at version 7, refuses a `defer` that the installed door applies.
  - *A line that names files is `old-door`, detail `files`, until M7* (T8): the kind gives no `stage` and no `known` before then, and the door is its own lookup, as the composite's section 4 says of the board.
  - *The line handed to the door* is `JSON.stringify` of the press's line, one line, and nothing else. The door's digest sorts a line's keys, so the order they travelled in changes nothing.
- **T8. Files, both ways.**
  - *Up.* `open(sha256)` copies the file through B7's reader, the service's `file(id, offset, length)` in pages of `ATTACHED_PAGE_BYTES`, into a file of the kind's own under the endpoint's state directory (`EndpointState.subdirectory('store-task-files')`), and answers its path; null where the reader cannot give it (`gone` or `failed`), which the engine keeps as a hole and tries again. The copy before it is removed at the next `open`, at a stop and at a change of enrollment: the engine moves one file at a time for a kind. *Why a copy:* the engine streams a path, and B7's held copies are nameless by design. *It answers a path only where nothing moved while it copied:* the engine asks the stamp before it calls `open` and not after (`KindSync`'s send of a file), and a copy of a video takes long enough for a session to turn private meanwhile. So in the step in which it answers, `open` looks at the same three things the door's step does (T7), and answers null where any is not what it began under. That is the kind's last look. The engine opens the file and begins the upload after it (`putFile`), and a move in that moment is the engine's to meet, as its stamp check before `open` is; "For the composite's writer" names it.
  - *Down, at M7, and what it needs that does not exist.* The engine asks a kind that takes files what its door first answered for a press's key, read without applying anything, before it fetches a file (`known`, which a kind with `stage` must give). The board's door has no such reading: a key it does not hold is applied, a line whose file is not staged is refused `file-missing` for good under that key, and no reader prints a line's key. Nothing MAWS could derive stands in for it: an outcome's files are no proof that this line made it, and a `known` that awaited a read and then ran the door would hand a line over outside the step of a judgment. So a press's files wait for a reading the door does not have yet, which H6's tasks gate adds, the gate H3 already waits on for the pressed time (the composite's writer's ruling, event-manager, 2026-12-05): given lines as `sminos task act` takes them, for each line the verdict kept under its key where the kept digest is that line's, the door's `key-reused` where it is another's, and a word of its own where the key is not kept; applying nothing, keeping nothing, and refusing a caller that is a session as the door does. With it: `known` answers null for a line that names no file, at a door of any version, since that door is its own lookup and an older one has no reading to ask; for a line with files it hands the reading the press's line and answers a kept verdict as the receipt it is, after the same look the door's step takes (T7), and null for a key not kept; `stage` hands each fetched file to B7's staging (`stageBegin`, `stageAppend` in pieces, `stageCommit`), `kind` and `too-large` being `malformed` (`file-kind`, `file-too-large`) and every other answer that is not a staging a wait, a full store among it, since closed tasks leave it; and a line that names files is admitted where the door's version is the gate's or later. *Lost, by the same ruling:* letting the board's `known` answer null always, which would have landed pictures with M4. Z6 is not relaxed: a `known` that answers null for a kind that stages files risks a picture's act applied twice.
  - *The pressed time* arrives with the same gate, in the function that makes the door's text from a line (`doorText`, M4), which is given `recorded` and the door's version and uses neither until then. The gate keeps the pressed time out of the door's digest of a line (the same ruling): a press applied by a door of before the gate, its answer lost, and handed again after the sminos update is then the same line under its key, and is answered as it first was, where a digest that took the time in would answer `key-reused`.
- **T9. The receipt is the door's printed verdict, and each exit has one meaning.** What `hand` answers, and what the kind makes of it:

  | the door's run | the kind's answer |
  |---|---|
  | exit 0 and one printed object whose `key` is the line's | a receipt: that object, unread |
  | exit 0 and anything else | the wait `door-unread` |
  | exit 2 (the door refused the call's shape; nothing applied) | the refusal `malformed`, detail `door-shape` |
  | exit 75, no answer in time, an output past its bound, exit 1, exit 3, any other | the wait `door-failed`; exit 3 logged once a press |
  | the command could not be found or started | the wait `door-unavailable` |

  A verdict names the task's id, revision and state, an outcome's key and how the asker is told, and nothing of another session, so nothing is cut from it. The kind gives no `verdict`: the board's door applies at once.
- **T10. Landing in parts, where what a clause waits on is late.** Two clauses wait on work that is not this child's. Clause 13 needs a stand-in door that knows `defer`, which is the pin at version 8 and the stand-in as the Task Board's B8, M2, leaves them (doperpowers `docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md`, §41), and that milestone waits for B7b. The kind itself needs nothing of B8: the table names both acts from M2 on, a body carries `deferred` as printed, and M3 and M4 prove both on the double with a scripted source. Clause 14 needs H6's tasks gate (T8). So M1 to M5 land as a first part, which T2's switch makes safe, and M6 and M7 each follow on this branch once master holds what it waits on, in either order. The one that lands last runs the acceptance section whole.
- **T11. R49 and R50.** *R49* (any session marks a task done, and reopens a done one) changes nothing a press carries: a session acts at its own machine. The copy shows who closed a task because a body is the reader's own object (T3). T5 reads two things that R49's version of the set must keep true, and "For the composite's writer" says so to the board's holder: a done by anyone makes an outcome of the kind `done`, and a session's reopen stays out of `reopens`, as the asker's does today. A blocking task a session reopens is then announced, as "reopened by its asker" is. A `done` pressed for a task a session already closed comes back `closed`, as any late press. *R50* (the human's silent Dismiss) is carried by a hosted press as every act is: one line, `{"v":1,"key":…,"act":"dismiss","task":…}` with whatever members the set's version that publishes it gives the line, its receipt the door's verdict word for word, and no notice, since a closed task carries none. If a dismissal closes a task as done without an outcome, T5's count needs the dismissal's own record to say so, which is the same note to the board's holder. It is not built now, because `TASK_PRESS_ACTS` gates an act by the version whose door first takes it and that version is not published. When it is, the change is one row of that table.
- **T12. Clause 1's suite runs on desk-hub's Worker in Miniflare** (`test/endpoint/miniflare-hub.ts`), not on the wrangler-dev runner the composite names (`test/endpoint/local-hub.ts`): the store's scripted member is built on desk-hub's own `LocalHub`, and the endpoint's suites that meet a hub in process already meet it there (FV2's M4 found the same).

## Plan of Work

### M1 — The two halves together, with the kind made for the test

**What exists at its end.** `test/endpoint/store-file.local.test.ts`: the first run of H2's engine against H1's hub with a file and a door. Clause 1.

**What it touches.** New: the suite. Edited: `vitest.config.ts` (`TIMING_NODE_TESTS`). `apps/desk-hub/`, `src/endpoint/store/` or `apps/org-protocol/` only for a defect the suite finds.

**Interfaces.** Consumes `TestKind` (`test/endpoint/store-kind.ts`), `startMiniflareHub({ store: { sites } })`, `StoreMember`, and an endpoint enrolled at that hub in process as `test/endpoint/sheet-push.local.test.ts` and `hub-link.local.test.ts` enrol one, given `store: { kinds: [kind] }`. Exposes nothing.

**Decisions that are this milestone's.**

- The endpoint runs in process, since `TestKind` cannot be handed to a built daemon. Its press check is the endpoint's own, over the org the scripted member's devices are listed in.
- The press is signed by the member's Mac (a native device) and once by its browser's certified key, with the hub's `sites` naming the member's site, so both of Z2's signers cross the two halves with a file.
- A defect found in the hub or the engine is fixed here, test first, in the file that owns it, and named in Progress with its commit; the store's holder is told. A disagreement between the two halves that is a question of design, not of a fault, stops the milestone and goes to the composite's writer.

**What it does not touch.** The board. Any kind but the test's.

**What it proves.** Clause 1. Beyond it: the record is not served until its file arrived whole; the press's file is fetched by the machine with its hash checked, staged, and gone from the machine's scratch directory afterwards; the endpoint stopped between the door and the hub's confirmation, and started again, answers the press handed again as it first did, having fetched nothing.

### M2 — The board as records: the shapes, the service's two calls, the seam

**What exists at its end.** The functions that make a task's record and read a press's line, each with its suite. Two calls on the board's service, one that reads the whole board as printed and one that hands the door a line and returns what it printed. A seam that gives the endpoint a `TaskSource` across the spine, and the switch. Nothing calls the seam yet.

**What it touches.** New: `src/shared/task-store/` (`records.ts`, `acts.ts`, `source.ts`, their suites); `src/mawsd/task-store-seam.ts` and its suite. Edited: `src/services/task-board/service.ts` (the interface `TaskBoardStore` and its two calls) with a new suite beside it; `src/services/spine-root.ts` (the type of `SpineRoot.taskBoard`, which gains `TaskBoardStore`); `test/support/fake-sminos-board.mjs` (`list --all --json`), with a new test beside its own.

**Interfaces.** Exposes everything under "The record", "A press's line" and "The machine's side" (Interfaces). Consumes `StoreRecord`, `StoreNotice`, `PressLine` (`org-protocol`, as types and guards); `boardStamp`, `boardOn`, `wakeOn`, `runBoard`; `watchStore`; `LazySpine`'s `ensure`.

**Decisions that are this milestone's.**

- **The two calls are an interface of their own, `TaskBoardStore`,** which `createTaskBoardService` returns beside `TaskBoardService` and `TaskBoardFiles`, as B7 added its own. The existing interface gains no member, so the doubles that existing suites type against it (`register.test.ts`, the page's `board.test.ts`) stand unedited.
- **`whole()` is one run of `sminos task list --all --json`,** coalesced as the service's other readers are, read by the service's own table of exits and held only to `{ v: 1, seq, tasks: [objects], set? }`: each task is handed on as parsed JSON. An output past `BOARD_OUTPUT_MAX` is unreadable, so a board too large for its reader gives no list (the composite's section 9).
- **`handLine(text)` is one run of the door with one line,** bounded by `actMs`, never sent again by the service, and unread: it answers the exit code and every JSON object the door printed on standard output, one a line. It refuses nothing itself but a text that holds a line break. It is not `act`, which reads a line under the pinned model and a verdict under the pinned union, and so can neither send a `defer` nor return a verdict word for word.
- **The seam** loads the spine as an event (`spine.ensure('event')`, which wakes no engine host) for `whole`, `doorSet`, `hand` and `file`, and answers a failure, never a throw, while the spine cannot be loaded. `on()`, `wakes()`, `stamp()` and `watch()` are made without the spine: from the daemon's own knowledge of the sminos home and of the login shell's environment, which `daemon.ts` already holds for the sheet's watch and the page server.
- **The stand-in's `--all`** gives the open tasks and every closed one from one read of its store, in the order of their ids' numbers. The command itself leaves out a task closed more than thirty days ago; the stand-in keeps no clock, here as for `--closed`, and the hub's lapse is what clause 9 moves a clock for.
- **Pitfalls seen in the code.** The reader's `set` is absent from a sminos before version 6: `set` is then null, never 0. A human's comment is printed with the files of its outcome, so the same id appears twice in one task. `closed.at` is already an ISO time with milliseconds. `boardStamp` answers `-` for a home with no store, which is a stamp, not a failure: such a board reads as empty. `setVersion()` answers null for several causes (T7). An older reader prints `reopens` and `files` as a newer command stored them: `reopens` are facts whoever prints them and are counted, and `files` are named only under T3's gate.

**What it does not touch.** `src/endpoint/`; `daemon.ts`; `src/shared/task-board/`; the service's existing calls and their suites.

**What it proves.** `taskRecord` over the pinned set's example tasks and one of version 8 with a deferral: the body is the printed object unchanged, key for key; the envelope's `lapses`, `bytes` and `notice` are T3's and T5's; a task that names one file three times sends it once, one that names 70 sends 64 in T3's order, and the same tasks printed by a reader of version 6 name no bytes; a blocking task whose title is 200 characters outside the basic plane makes a record `isStoreRecord` takes, its line and its stub's title cut between characters. `taskNoticeId` is equal across a revise, a comment, a `seen`, a deferral and the human's reopen of a done, a declined and a withdrawn task, and differs after an asker's reopen; a task with more reopens of a done than `done` outcomes reads as opening 1. `readStoreTask` refuses a task with no target, no asker, an id out of shape or a file of no media type. `readPressLine` takes each act of the table and refuses `shown`, `tell`, a line for another task, a key that is no UUID, and files that are not the press's bytes. `whole()` against the stand-in returns a task's unknown field unchanged and `set` as printed; `handLine` returns the stand-in's verdict object unchanged, an exit 2 as 2, and runs nothing for a text of two lines. The seam's `stamp()` moves when the store's file is replaced, when the injected date (`today`) turns and when the wake switch's answer differs, and loads no spine. `taskExtras`: unset with no marker hands nothing over and writes nothing; `1` writes the marker and hands the source over, on; unset or `0` with the marker hands it over, off.

### M3 — The kind syncs

**What exists at its end.** With `MAWS_STORE_TASKS=1` an endpoint keeps the hub's copy of this machine's board current. What a double can show of clauses 2, 3, 8, 9 and 12, and the kind's side of 13.

**What it touches.** New: `src/endpoint/tasks/` (`kind.ts`, `linked.ts`), their suites under `test/endpoint/`, and `test/endpoint/task-source.ts` (Test support). Edited: `src/endpoint/state/store.ts` and `state/unenroll.ts` (the notice key, kept and moved aside as `store-synced.json` is), `src/endpoint/endpoint.ts` (`EndpointOptions.tasks`; where it is given, the kind is built and joins `options.store`'s and Fleet View's; its `headMoved` and `enrollmentChanged` beside the Fleet reader's), `src/endpoint/index.ts`, `src/mawsd/endpoint-seam.ts` (`EndpointExtras.tasks`), `src/mawsd/daemon.ts` (T2's switch and the seam).

**Interfaces.** Consumes M2's shapes, `TaskSource` and `TaskStoreOptions`; H2's `StoreKind`, `KindRead` and `KindStatus`; `rl10.members` (`recordOf`, `get`, `sessions`, `onSeen`); `machineOwnerMembers` through the endpoint's own read of its owners; the rig of `test/endpoint/store-rig.ts`, whose `daemon` takes the kinds it is given. Exposes `taskKind` (Interfaces).

**Decisions that are this milestone's.**

- **`read()`**: where not linked, T4's wait and null. Then the source's `whole()` (null: no list). Then one synchronous step: linked still, the owners in hand, each task read by `readStoreTask`, sent or private by T4, the records in T3's order, the status with the reader's `set` and the private count; and the ids sent are held with what the read was made under, for the door's step (T7). Nothing awaits inside that step.
- **`linked.ts`** is the kind's own tracker of T4's word. FV2's reader holds the same rule inside itself and is not edited; folding the two is a ticket, not this child's.
- **`admit` refuses every press `malformed` until M4.**
- **A kind that is off** answers a constant stamp, a read of no records whose status says off, and `switched-off`; it asks the source for nothing and starts no watch.
- **Pitfalls seen in the code.** `rl10.members` keeps what it held when sminos's link ends, until the next restatement: that is why linked is asked and not the map's size. `Members.record` for lane B can write the handed-off mark; a read here must write nothing, so `recordOf`. A press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever (FV2's trap, for the rig). `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module. A new suite that waits on real timers belongs in `TIMING_NODE_TESTS`; one that injects its clock does not. The hub's double (`StoreHub`) holds records, files and the machine's calls; it serves no member and sends no push.

**What it does not touch.** `press-check.ts`, `store/`, any door, Fleet View's files, the board's surfaces.

**What it proves.** On the double, by the lists, envelopes, statuses and files the machine sent: a blocking task's record, its body the printed object, its files' bytes, its notice (clause 2); a closed task's `lapses` and an open one's null (9); a dropped task leaving the next list (9); with the kind off after a sync, an empty list that says off (12). For clause 8: a task whose asking session is private, one whose asking session the endpoint holds no record of, one whose asking session is listed and whose target is private, and one whose asking session is private and whose target is a listed successor are each in no record, their files in no upload, and counted; a deferred private task is counted; a session that turns private takes its task from the next list. Beyond them: a second engine over the same state directory and an unchanged board sends its kept list on the new link and asks the source for nothing; a read before sminos restated answers null and the hub's copy stands; a session that turns private between the board's answer and the step that makes the records is in no record of that read; a session that turns private, and a store's file replaced, while `open` is copying a task's video are each answered null, and no upload of that file begins; an hour, on the injected clock, in which sessions go between work and waiting moves no stamp and reads nothing, and one session stopping, or moving to another project, reads once; the date turning moves the stamp; a blocking task deferred, and one whose deferral ended, carry the same notice; a private blocking task's keyed id is in the count's notices, is the same after a restart, and is not the id its record would carry; `open` answers a path whose bytes are the file's and removes the copy before it; a source whose `whole()` fails sends no list.

### M4 — The presses that bring no file

**What exists at its end.** A press of kind `task` is admitted and its line handed to the board's door once. What a double can show of clauses 4 to 8, and the kind's side of 13.

**What it touches.** Edited: `src/endpoint/tasks/kind.ts` (`admit`, the door) and its suites; `test/endpoint/task-source.ts`; `test/endpoint/store-press-rig.ts` (`pressWorld` takes a kind in place of the `TestKind` it makes, which stays its default).

**Interfaces.** Consumes M2's `readPressLine`, `TASK_PRESS_ACTS` and the source's `doorSet` and `hand`; M3's held ids; H2's `KindAdmit`, `DoorContext` and `DoorAnswer`. Exposes `doorText` to M7.

**Decisions that are this milestone's.** T7 and T9 are the whole of it. Beside them:

- After a receipt whose `verdict` is `applied` the kind tells its own watch, so the copy shows the act within seconds and not at the store's next file event alone.
- `doorText(line, recorded, set)` is one function, the only maker of what the door is handed.
- The kind gives no `stage`, no `known` and no `verdict`.

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); `press-check.ts`; `store/kind.ts`.

**What it proves.** On the double, by the lines the scripted door was handed and the answers the machine sent: a `done` with a note handed once and answered with the scripted verdict unchanged (clause 4); the same press handed again after the answer was lost handed to the door again as the same text, its second verdict the answer (5); a scripted `stale` returned as the receipt it is (6); a `reopen` (7). Each row of T9's table. A press with two lines, with a `bound`, with no `record`, with a `tell`, or whose `files` are not its `bytes`, is `malformed`. An owner's press for a private task, for a task of a session the endpoint holds no record of and for an id the board never held is each `switched-off` with `no-record`, the door handed nothing; a press by a member who does not own the machine is `not-theirs` for each of those and for a task that is sent, with nothing else different between the four answers; one admitted whose session turns private, or whose store's file is replaced, before the door's step waits, is admitted again and is then answered by the new read; one that arrives after a restart, the kind holding no ids yet, is answered from a read made for it; with the board unreadable it waits; a press applied while its task was sent, its answer kept and not yet confirmed when the session turns private, is answered with that receipt. A `reopen` at a door of version 5 and a `defer` at 7 are each `old-door`, a `done` there is taken, and a line with files is `old-door` at every version. `doorSet()` null is a wait; `stands()` turns false when the door's version moves. A `defer` whose scripted verdict is `refused`, `until-past` is returned as the receipt it is.

### M5 — The acceptance on the hub's local runtime

**What exists at its end.** `test/endpoint/task-store.local.test.ts`, which runs clauses 2 to 12 and 15 as written, and the limits written where they are kept. But for clauses 13, 14 and 16, H3 is whole.

**What it touches.** New: the suite and its scene (`test/endpoint/task-machine.ts`). Edited: `test/support/fake-sminos-board.mjs` (two seams, below, read from its environment as its others are), `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document (Progress, "For the composite's writer"); desk-hub's test support only where the hub's clock is not yet reachable from an endpoint's suite.

**Interfaces.** Consumes everything above; `fleet-machine.ts`'s scene as the model for a built daemon enrolled through a capturing proxy with a `FakeSminos` restating its members; `src/mawsd/process-task-board-wire.test.ts` as the model for a built daemon whose board is the stand-in; H1's scripted member, the hub's kept pushes, a store subscription registered as `apps/desk-hub/test/store-push.test.ts` registers one, and the store's clock as `apps/desk-hub/test/store-kept.test.ts` moves it. Read H1's execution document, "What H2, the kinds and Fleet Web hold to", before writing the suite.

**Decisions that are this milestone's.**

- **The machine is the built `mawsd`** with `MAWS_STORE_TASKS=1`. Its RL10 side restates, at every link, the sessions the suite holds, with their access, so privacy is read as it is on a Mac. The stand-in prints a task's asking session as its target, so clause 8 here is of private and unrecorded askers; a successor's case is M3's, on the double.
- **Each press is a pinned step.** The stand-in's door replays a staged step and exits 1 for any other line, so the suite stages the pin's step and presses that step's line (`done-current` and `same-line-twice` for clauses 4 and 5, `done-stale` for 6, `reopen-a-done` for 7). An agent's verb is no door step: for clause 10 the scene writes the store itself, to the `after` of the pin's agent steps where one fits (`revise`, `reopen`, `comment-with-a-file`) and else to a state it makes from one. Clause 4 reads `told` in the verdict as part of the receipt, word for word; that an asker is told is clause 16's.
- **The pin's times are moved to now.** A pinned step's store holds the times of the day the set was written, and a closed task's `lapses` counts from its closing, so a suite run a month after would have the hub drop every closed task as it arrived. The stand-in gains a seam that adds a number of milliseconds, read from a file at each call, to every time its readers print; the scene sets it so that the pin's day is today, and for clause 9's one task twenty-nine days before.
- **Clause 9's lapse is the hub's clock moved,** with the daemon stopped, as H1's own retention suite moves it, and by days, not by thirty: a machine silent for thirty days loses its whole copy (`StoreCopy`'s silence), which would pass the clause with a broken lapse. So the scene holds one closed task whose closing, by the stand-in's offset for that task's step, is twenty-nine days old when it syncs, moves the clock two days, and reads an open task still. It is the suite's last scene, or the clock is put back after it.
- **Each clause that says a thing is absent** searches the captured bodies for the literal strings, and first shows that the same search finds them in a control taken before the turn.
- **"Killed"** is the daemon's process ended between the stand-in's application and the hub's confirmation, which a barrier file the stand-in waits on, its second new seam, makes exact.

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** Clauses 2 to 12 and 15, and with them the whole `unit` gate.

### M6 — Defer, on the pin at version 8

**What exists at its end.** Clause 13 in the same suite.

**What it touches.** Edited: `test/endpoint/task-store.local.test.ts`, its scene, this document.

**Interfaces.** Consumes, from the Task Board's B8, M2, as landed on master: the pinned set at version 8 (`test/fixtures/task-board/set/`), the stand-in's replay of the `defer-*` and `undefer-*` steps, its readers' `deferred`, and `FAKE_SMINOS_BOARD_TODAY`, the file that holds the date it judges a day by.

**Decisions that are this milestone's.**

- **It starts only on a branch that holds master with B8's M2** (T10). Until then Progress says it waits, and nothing of it is stubbed.
- The steps: `defer-to-a-day`, `defer-until-past`, `undefer`. The day comes by moving the stand-in's date. A built daemon's own date cannot be moved, so the suite then has a session of the scene stop, which moves the stamp as the day's turn would; that the turn itself moves it is M2's and M3's, on the injected date.

**What it does not touch.** `src/`, but for a defect the clause finds.

**What it proves.** Clause 13; and, where M7 has landed, the acceptance section again in full.

### M7 — A press's files, and the pressed time

**What exists at its end.** A press that brings a file is staged and applied once, its door given the time the hub recorded it. Clause 14.

**What it touches.** Edited: `src/endpoint/tasks/kind.ts` (`stage`, `known`, `admit`'s rule for a line with files, `doorText`), `src/shared/task-store/acts.ts` and `source.ts` (the gate's version, the reading's call, the staging calls), `src/services/task-board/service.ts` (`TaskBoardStore` gains the reading's call), `src/mawsd/task-store-seam.ts`, the suites of each, `test/endpoint/task-source.ts`, `test/endpoint/task-store.local.test.ts`, this document (its Interfaces gain the gate's names as published).

**Interfaces.** Consumes, from H6's tasks gate as published and pinned in MAWS: the version of the board's set it takes; the reading T8 asks for, under whatever name the gate gives it; the member of a line that carries the pressed time; and the stand-in's part of each. Consumes B7's staging (`TaskBoardFiles`' `stageBegin`, `stageAppend`, `stageCommit`, `stageDrop`), which exists. Exposes nothing.

**Decisions that are this milestone's.**

- **It starts only once H6's tasks gate is published and pinned on master** (T10). Until then Progress says it waits, and nothing of it is stubbed.
- `stage` checks that a staging answered the id it was asked to stage, else the wait `stage-unread`.
- The pressed time is written by `doorText` where the door's version is the gate's or later, and nowhere else. `known` must then hand the reading the same text the door was handed, so the engine's `known` is given `recorded` as its door is: one member more on the context `known` takes (`src/endpoint/store/kind.ts`, `road.ts`), which is the store's holder's file and is told.

**What it does not touch.** The board's surfaces; the engine beyond that one member.

**What it proves.** Clause 14; and, where M6 has landed, the acceptance section again in full. On the double: a press with files whose key the reading knows is answered with the kept verdict, nothing fetched and nothing staged; one it does not know is fetched, staged and applied; a line whose key is kept under another digest is answered with the door's `key-reused`; a staging refused for its kind ends the press `malformed` and one refused as full waits; a line with files at a door older than the gate is `old-door`; a `done` with no file at a door older than the gate is applied and, handed again, answered by that door, the reading never asked; a session that turns private while the reading is awaited is met by the look after it; and, the gate keeping the pressed time out of the door's digest (T8), a press applied by a door of before the gate, its answer lost, is answered as it first was by the gate's door.

## Concrete Steps

All from the worktree `.claude/worktrees/hosted-store-h3`, on branch `hosted-store-h3`, made from `origin/master`.

    nice -n 10 pnpm exec vitest run <one test file>       # iterating on the MacBook: one file a run
    scripts/ci-gate.sh . --gates unit --affected          # iterating on Actions; never landing evidence
    scripts/ci-gate.sh . --gates static,unit,probes       # each milestone's end, and the head before review

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job and keeps its transcript under the directory the script prints; a suite's own result is read with `gh run view <id> --log`.

The two suites this child adds, by name, in the `unit` log:

    test/endpoint/store-file.local.test.ts        # M1: clause 1
    test/endpoint/task-store.local.test.ts        # M5: clauses 2 to 12 and 15; M6: clause 13; M7: clause 14

Clause 15's two checks, on the head before the pull request:

    git diff origin/master --stat -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' src/services/sheet src/shared/sheet src/shared/task-board src/renderer    # prints nothing
    git diff origin/master --name-only --diff-filter=M -- 'src/services/task-board/*.test.ts' 'src/mawsd/sheet-page/*.test.ts'                            # prints nothing

Before the pull request, on the pushed head (the Mac-only groups are run by the dispatching session where the executor cannot):

    scripts/ci-gate.sh <sha> --gates static,unit,probes,unit:darwin,e2e:lane-a,e2e:remote,e2e:machines,e2e:supervisor-daemon,e2e:sheet-page

Those are the groups H2 and FV2 named for `daemon.ts`, `endpoint.ts` and `endpoint-seam.ts`, and the board's page for `service.ts`; they are expected green with no edit to a spec, since the switch is off. `ci-gate` prints `missing e2e:<group>` for a group the change reaches and the call left out: its warnings on the head are the final word on groups.

**Landing** (the landing architect's rule). The pull request's head holds current master; class 1a (`static,unit,probes`) is green on that exact tree, with every touched e2e group; the architect is then sent the head's sha and the run, and lands it. The pull request names T2's switch and says it is off. Nothing here merges.

Clause 16 is the dispatching session's, on a Mac of the owner's, and is not a gate of any landing here: it is what the switch waits for.

## Interfaces and Dependencies

Types from `org-protocol` keep their names.

### The record (`src/shared/task-store/records.ts`)

```ts
export const TASK_KIND = 'task';                       // STORE_KINDS.task
export const TASK_PROJECTION = 1;                      // T6: rises with every change of what a record holds
export const TASK_KEPT_MS = 30 * 86_400_000;           // a closed task's thirty days
export const TASK_FILES_SET = 7;                       // the reader's set from which a record names its files (T3)

/** A record's body: the task as the reader printed it, and whether this machine's MAWS is set to start a session it runs. */
export type TaskBody = { v: 1; task: Record<string, unknown>; wakesMaws: boolean };

/** What the kind itself reads of a printed task (T3 to T5). */
export type StoreTask = {
  id: string;                                          // t<n>
  open: boolean;                                       // state === 'open'
  state: string;                                       // for the stub
  blocking: boolean;                                   // class === 'blocking'
  title: string;
  opening: number;                                     // T5's e
  closedAt: string | null;                             // closed.at
  asker: string;                                       // askers[0].session
  target: string;                                      // target.session
  files: StoreBytes[];                                 // T3: none below TASK_FILES_SET; else once by id, in order, at most 64
  more: number;                                        // files named past 64
};
export function readStoreTask(printed: unknown, set: number | null): StoreTask | null;
export function taskNoticeId(task: string, opening: number): string;                                  // T5: a record's
export function privateNoticeId(key: Uint8Array, task: string, opening: number): string;              // T5: a count's
export function taskNotice(task: StoreTask): StoreNotice | undefined;                                 // T5: open and blocking; the line cut by T3
export function taskRecord(printed: Record<string, unknown>, read: StoreTask, wakesMaws: boolean): StoreRecord;
export function taskStub(read: StoreTask): StoreStub;                                                 // T3: the title cut, the state
export function cutTitle(title: string): string;                                                      // T3: at most 240 UTF-16 units, never through a code point
```

`taskRecord`'s result passes `isStoreRecord`. A file's `type` is the reader's `kind`, its `size` the reader's `bytes`.

### A press's line (`src/shared/task-store/acts.ts`)

```ts
/** Each act a surface may press, with the version of the board's published set whose door first takes it. */
export const TASK_PRESS_ACTS = { done: 1, decline: 1, comment: 1, seen: 1, reopen: 6, defer: 8, undefer: 8 } as const;

export type TaskPressLine = { key: string; act: keyof typeof TASK_PRESS_ACTS; task: string; files: Array<{ id: Hex64; name: string }>; needs: number };
/** T7: a press's one line, held to what the kind reads of it; null where it is not one. `needs` is the door's version its act needs. */
export function readPressLine(press: Pick<Press, 'record' | 'bound' | 'lines' | 'bytes'>): TaskPressLine | null;
```

### The machine's side (`src/shared/task-store/source.ts`, `src/services/task-board/service.ts`, `src/mawsd/task-store-seam.ts`)

```ts
// src/shared/task-store/source.ts
export type TaskWhole = { seq: number; set: number | null; tasks: Record<string, unknown>[] };
export type TaskHanded = { ran: true; code: number | null; printed: Record<string, unknown>[] } | { ran: false; why: string };   // code null: no answer in time, or past its bound
export type TaskSource = {
  on(): Promise<boolean>;                                  // the board's own switch, asked once; no spine
  wakes(): Promise<boolean>;                               // the wake switch, asked once; no spine
  stamp(): Promise<string | null>;                         // boardStamp of the store's file, the machine's local date, the wake switch; no spine; null: no sminos home
  statNow(): string | null;                                // the store's file as boardStamp words it, by a synchronous stat; null until the home is known
  watch(changed: () => void): () => void;                  // the store's directory; no spine
  whole(): Promise<TaskWhole | null>;                      // null: it could not be read
  doorSet(): Promise<number | null>;                       // the service's setVersion()
  hand(text: string): Promise<TaskHanded>;
  file(id: string, offset: number, length: number): Promise<BoardFileRead>;
};
export const TASK_STORE_TIMING = { linkWaitMs: 10_000 } as const;
export type TaskStoreTiming = { -readonly [K in keyof typeof TASK_STORE_TIMING]: number };   // numbers, as FV2's timings are
export type TaskStoreOptions = { source: TaskSource; on: boolean; timing?: Partial<TaskStoreTiming> };

// src/services/task-board/service.ts
export interface TaskBoardStore {
  whole(): Promise<({ ok: true } & TaskWhole) | { ok: false; why: BoardUnreadable; detail: string }>;
  handLine(text: string): Promise<TaskHanded>;
}
export function createTaskBoardServiceWithStore(deps: TaskBoardServiceDeps): TaskBoardService & TaskBoardFiles & TaskBoardStore;   // what the spine builds and holds
export function createTaskBoardService(deps: TaskBoardServiceDeps): TaskBoardService & TaskBoardFiles;                       // B7's type, kept: a wrapper of the above

// src/services/task-board/stamp.ts
export function boardStampNow(home: string): string;     // boardStamp's wording by a synchronous stat; what statNow() answers

// src/mawsd/task-store-seam.ts
export const STORE_TASKS_DEFAULT_ON = false;
export const STORE_TASKS_MARKER = 'store-tasks-was-on';
export type TaskSeamOwn = { home(): Promise<string | null>; boardOn(): Promise<boolean>; wakeOn(): Promise<boolean>; profile: string; today?(): string };
export function taskSource(spine: Pick<LazySpine, 'ensure'>, own: TaskSeamOwn): TaskSource;
export function taskExtras(spine: Pick<LazySpine, 'ensure'>, own: TaskSeamOwn, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { tasks?: TaskStoreOptions };
```

`BoardFileRead` and `BoardUnreadable` are `src/shared/task-board/model.ts`'s, imported as types.

*As built at M2.* The widened service is a second name, `createTaskBoardServiceWithStore`, and `createTaskBoardService` keeps B7's type as a wrapper of it: widening the first name's type broke an `as` cast in `watch.test.ts`, which clause 15 forbids editing. A merge of master that edits the service function's header lands on the `WithStore` function. `readStoreTask` also refuses a task RFC 8785 cannot write, a closed task with no `closed.at` and a file `isStoreBytes` refuses; T3's file order (own, then comments' and outcomes' newest first) holds always, not only past 64. `handLine` skips printed lines that are not JSON objects and answers `{ ran: false, why: 'not-one-line' }` for a text holding a line break. `whole()` takes `set` only as a positive integer (absent: null). The seam's stamp is `<boardStamp>|<local date>|wakes` or `…|no-wake`; its watch follows `<home>/tasks` alone; it asks the home and both switches once each. The marker is written whenever the kind is on; a failed write is logged by its code and the kind still turns on.

### The kind (`src/endpoint/tasks/kind.ts`)

```ts
export type TaskKindDeps = TaskStoreOptions & {
  records: Pick<Members, 'recordOf' | 'get' | 'sessions' | 'onSeen'>;
  machineOwners(): Promise<string[] | null>;               // the endpoint's own read; null: no head
  scratch(): string;                                       // EndpointState.subdirectory('store-task-files')
  noticeKey(): Uint8Array | null;                          // T5: made at first need, kept by EndpointState under its enrollment; null: no state directory is open
  now(): number;
  log(line: string): void;
};
export function taskKind(deps: TaskKindDeps): StoreKind & { headMoved(): void; enrollmentChanged(): void; stop(): void };
export function doorText(line: PressLine, recorded: string, set: number): string;   // M4; T7
```

The kind's `name` is `TASK_KIND` and its `form` is `whole`. Until M7 it gives no `stage` and no `known`; it never gives `verdict`.

### Test support

- `test/endpoint/task-source.ts`: a scripted `TaskSource` over memory: tasks as printed objects a test writes, a stamp a test moves, a door that records each text it was handed and answers a scripted exit and objects, files by id whose read a test can hold, and failures a test turns on for each call.
- `test/endpoint/task-machine.ts`: M5's scene (its milestone says what it is made of).
- The stand-in gains `list --all --json` (M2), and a time offset and a barrier file (M5).
- `pressWorld` takes a kind (M4).

## Limits

Each is a row of `docs/tech-debt-tracker.md`, written at M5 with its reason and what would close it.

- A task revised from blocking to another class and back within one opening is announced once (T5).
- A task the hub never held open in its present opening is pushed once when the owner reopens it themselves (T5).
- A session that turns private, or stops being private, while it holds an open blocking task has that task announced once more; so has a private blocking task the owner closes and reopens themselves, and every private count after the notice key was lost (T5).
- A machine that lost its record of answers, for a press applied before its task's session turned private, answers `switched-off` to a done that was applied (T7).
- A thread handed on to a private session, with no write of the store, is not seen until sminos reports the new session: a press or a sync in that moment goes by the read before (T7).
- A machine whose wake switch is on and whose waker could not start says it wakes a session MAWS runs (T6).
- A task that names more than 64 files sends 64 (T3). Closed by a larger `STORE_RECORD_MAX_FILES`, which is H0's bound.
- A target's `wake` and `why`, a project's name, the state of a session the endpoint holds no record of, and the installed set's version in `status.set` are as old as the last read (T6).
- The private count takes a deferred task, which does not wait now (T4).
- A task whose asking session was cleared, has ended, or is a member of no project is counted as private and not shown (T4). Kept by ruling, and closed by the durable mark of privacy that must land before any hosted page shows tasks.
- A press that brings a file is `old-door` until M7, and the pressed time is not given to the door until then (T7, T8).
- With more than 32 private blocking tasks, one that leaves the count's notices and returns is announced again as a count (T4).

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. Advisory sentences are overturned here; a binding one stands until its writer rules.

1. **H3's acceptance, "the hub's local runner (`test/endpoint/local-hub.ts`, in a `.local.test.ts`)".** *Proposed:* "desk-hub's Worker in Miniflare (`test/endpoint/miniflare-hub.ts`)", for T12's reason.
2. **H3's edges, "files wait for B7's MAWS milestones landed whole".** *Proposed:* "its files need B7's service (the file read and the staging, B7a, landed); nothing of B7b." The kind reads and stages through the service and draws nothing.
3. **H3's edges name no edge to B8.** *Proposed:* add "the proof of the defer clauses waits for the Task Board's B8, M2, on master (the pin at version 8 and the stand-in's door); H3 lands in parts where that is late." The kind itself carries a `defer` from its first part.
4. **H3's edges, "blocked-by H6's tasks gate for the pressed time".** *Ruled (event-manager, 2026-12-05):* "…for the pressed time and for a press's files: the gate gives the board's door a reading of what a key first answered, by its key and its digest, applying nothing, which a kind that takes files must have (T8); a done with a picture waits for that gate." H6's section (G-tasks) and the Task Board's X2 gain the reading.
5. **Section 17, the delegated unknown.** *Proposed:* strike it, and in section 8 say: "A task's notice id is read from the task alone: a digest of its id and its opening, which is one more than the times an agent reopened it, carried while the task is open and blocking, a deferral standing or not." Section 8's causes stand as written, with T5's two edges.
6. **Section 6, "A task whose asking session's privacy the machine cannot read is treated as private".** Incomplete in three ways. *Ruled (event-manager, 2026-12-05):* "A task is sent only where the machine holds a record, not private, of the session that asked and of the session its outcomes go to now. So a task whose asking session was cleared, has ended, was retired or is a member of no project is counted and not sent; and while sminos's link to the endpoint is down or restating, the machine sends no list at all and its copy stands. The count is one, for the machine's owners, of the private tasks that are open, a deferral standing or not." **And a precondition, by the same ruling, for H8, for Fleet View's site and for the Task Board's composite: a durable mark of privacy on the task, written when it is assigned (with R49's version of the board's set or with H6's tasks gate), lands before any hosted page shows tasks.** Without it the owner's phone misses most tasks after a `/clear`. It belongs in H8's edges, in section 12's list of what the site waits on, and in the Task Board's D3.
7. **Section 6 says nothing of a press on a task the machine does not send**, and section 5's five rules would apply it. *Ruled (event-manager, 2026-12-05):* "A kind hands a line to its door only for a record it sends; for any other, an owner's press is refused `switched-off`, with the detail `no-record`, as for a record that does not exist, in the step of the hand-over, after the member's standing was judged. An answer made while a record was sent stays its press's answer." It is the kind's own fact about a record, not a sixth rule of the check.
8. **Section 8, "at most one push is sent for a notice".** Incomplete for a count: its ids are kept only while a count carries them, so the three transitions of T5 announce a task once more. *Proposed:* say so among that section's accepted limits.
9. **Section 3, "Before each batch of records and each file, the engine asks the stamp again".** The engine asks before it calls a kind's `open` and not after, and opens the file before the upload begins (`KindSync`, `putFile`). A kind whose `open` takes long looks again itself (T8); the moment after its answer is the engine's. *Proposed, for the engine's holder:* the stamp asked once more after `open` answers.
10. **Section 9, "Files".** *Proposed:* add "A record names at most 64 files on the hub; the rest are drawn by name. A record names files only where its reader's set is 7 or more."
11. **Section 9, "Seen".** *Proposed:* add "Its line names the task's `agentSeq` as the copy shows it; a copy carries no `seq` of the store, which moves at every change of any task."
12. **Section 9, "whether its machine wakes a session MAWS runs … is in the copy as of the sync".** *Proposed:* "whether its machine's MAWS is set to", the switch and not the waker's live state, which only the loaded spine knows (T6).
13. **Section 4, "The time of an act", and H6's tasks gate.** The pressed time is a member of the line (the Task Board's B8, §41, reads it so), and the board's door keeps a digest of the line by its key. *Ruled (event-manager, 2026-12-05):* the pressed time stays out of the door's digest, so a press applied by a door of before the gate, whose answer the machine lost, and handed again after the sminos update is answered as it first was and not `key-reused`.
14. **Z6, "a stamp moves whenever a read would differ … what a read computes among it".** *Proposed:* an exception named for the board: a target's `wake` and `why`, a project's name, the state of a session the endpoint holds no record of and the installed set's version are as old as the last read (T6).
15. **H3's status, and H2's "nothing of it runs on a Mac until a kind's child lands".** *Ruled (event-manager, 2026-12-05):* "H3 lands behind `MAWS_STORE_TASKS`, off. Nothing of the board syncs until the constant `STORE_TASKS_DEFAULT_ON` is turned on, as a change of its own, after clause 16 was seen: a live run by hand on one Mac against the staging hub."

**For the Task Board's holder, with the queued rulings.** R49 and R50: T5 counts a task's `done` outcomes against the human's reopens of a done task. So a done by anyone, a session's among them, must make an outcome of the kind `done`; a session's reopen must stay out of `reopens`, as the asker's is today; and a dismissal that closes a task as done must either make such an outcome or be told apart in a reopen's `was`. A hosted Dismiss is then one row of `TASK_PRESS_ACTS` at the set's version that publishes the act (T11).

**For H6's tasks gate, as ruled (event-manager, 2026-12-05).** Three things of the board's door, at the set's version the gate publishes: the reading T8 describes (for each line, the verdict kept under its key where the kept digest is the line's, `key-reused` where it is another's, a word of its own where the key is not kept; applying and keeping nothing); the pressed time kept out of the door's digest of a line; and, with it or with R49's version, the durable mark of privacy on a task that entry 6 makes a precondition of any hosted page that shows tasks.

## Outcomes & Retrospective

Pending: written when the branch review is clean.
