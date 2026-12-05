# The hosted store, H3 — tasks through the store: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H3** (Tasks through the store). **Parent pin:** MAWS `origin/master` at `6900e84d7` (revision 2 of the composite), where that file's SHA-256 begins `bc6118e32380410f`. The child's section there ("### H3: …") is its purpose, acceptance and edges. Its design is section 3's stamp, sections 6 to 9, the contracts Z1 to Z6 and section 17's one delegated unknown. This document restates none of it. Ticket: MAWS #1006.
>
> **The board's own design** is the Task Board's composite, doperpowers `docs/doperpowers/specs/2026-11-27-task-board-design.md` (read at doperpowers `origin/main` `3e49f3793`, where its SHA-256 begins `3df81fafbc8e4d2d`): the store (D3), the door (D4), the outcomes (D5), B7's files and B8's defer, and the published set, doperpowers `sminos/types/tasks/`, at version 8. H3 carries the board as a kind and changes nothing of what the board is. Two rulings of the owner's that the board's holder has queued and that composite does not hold yet, R49 (any session may mark a task done, and reopen a done one) and R50 (the human's silent Dismiss), bind this child as far as T11 says.
>
> **Built on, all landed.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`). The hub's store (H1, `apps/desk-hub/src/objects/store*.ts`), whose execution document `docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md` holds the member's routes and "What H2, the kinds and Fleet Web hold to". The machine's engine (H2, `src/endpoint/store/`, `src/endpoint/press-check.ts`, `src/mawsd/store-*.ts`), whose execution document `docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md` holds `StoreKind` and the engine's "As built". Fleet View's FV2 (`docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md`), which added two kinds the way this child adds one and is the model for where a kind lives. The board's service with B7's file read and staging (`src/services/task-board/`, the Task Board's B7a, MAWS #1039).
>
> **Written against:** MAWS master at `6900e84d7`; doperpowers main at `3e49f3793` (sminos 1.89.0, the board's set at version 8). Every fact below about what exists was read there and names its file and symbol.

## Purpose

The owner is away from a Mac whose session has put a task on the board: log in to a console, with a screen recording of where to click. Today that task is seen only at that Mac. After this child the Mac keeps the hub's copy of its whole board current, the task's files with it, so the hosted page can show a sleeping Mac's open and closed tasks. A done, a decline, a comment, a reopen, a deferral or a move back that the owner presses there waits at the hub and is applied once, by the board's own door, when the Mac can be reached; the asker is told by its own machine, as from any local surface. A new blocking task raises one notification on the phone. A task of a private session is never copied: the page is told only how many wait there.

The hosted page that draws this is not this child's (the components are H7's, the site is Fleet View's). What this child delivers is the machine's part, proved through the store's own interface by a scripted member.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/store-file.local.test.ts` runs the engine and the hub together for the first time with a file and a door, and `test/endpoint/task-store.local.test.ts` runs a built `mawsd` enrolled at the hub's local runtime with a scripted board behind it and the store's scripted member in front: the member reads a blocking task with its picture and sees one push; reads it still with the daemon stopped; presses Done with a note and a picture while the daemon is down, and reads the door's verdict after it returns, the scripted door having applied the line once.

**What it must not be.**

- Not a second reader of the board, and not a reader of its store. Every record is what `sminos task list` printed, every file what `sminos task file` printed, and every act a line handed to `sminos task act`. MAWS opens nothing under the sminos home's `tasks/` but to `stat` one file (the Task Board's D4 and B7, binding).
- Not a judge of a press, of a line's shape or of a task's state. Who may press is `press-check.ts`'s; everything else is the door's (the composite's section 4, binding).
- Not a way for anything of a private session's task to leave its machine.
- Not a cost on a quiet machine: no command and no spine load while nothing of the board, its sessions or the date moves.
- Not a change to anything in use: with its switch off, which it is at landing, no kind is given and every frame and call is today's (T2).

## Progress

- [x] (2026-12-05) This document written against MAWS `6900e84d7` and doperpowers `3e49f3793`.
- [ ] The document's buildability review (`doperpowers:adversarial-reviewer`), and its folds.
- [ ] M1 — the two halves together, with the kind made for the test.
- [ ] M2 — the board as records: the shapes, the service's two calls, the seam.
- [ ] M3 — the kind syncs.
- [ ] M4 — the presses.
- [ ] M5 — the acceptance on the hub's local runtime (clauses 1 to 12).
- [ ] M6 — defer, on the pin at version 8 (clause 13; waits for the Task Board's B8, M2, on master: T10).
- [ ] The branch review (doperpowers:review-code, medium).

## Acceptance

H3's acceptance in the composite, cut into clauses. Clause 1 is seen in `test/endpoint/store-file.local.test.ts`. Clauses 2 to 13 are seen at the last milestones in `test/endpoint/task-store.local.test.ts`, with a built `mawsd` started with `MAWS_STORE_TASKS=1`, desk-hub's Worker in Miniflare keeping a store (`test/endpoint/miniflare-hub.ts`), the store's scripted member (`apps/desk-hub/test/support/store-member.ts`), the pushes that hub keeps for a suite, and the board's stand-in (`test/support/fake-sminos-board.mjs`). "The member reads" means through the store's member routes (Z4). "The bytes uploaded" means every request body the machine sent under `/machine/store/`, captured at a proxy as `test/endpoint/fleet-machine.ts` captures them. "Stopped" is the daemon's process ended. The door is the pin's: the stand-in replays the pinned set's door steps and decides nothing, so each press of the suite carries a line of a pinned fixture. M3 and M4 show the same clauses first on H2's double of the hub.

1. **The two halves together.** With the kind made for H2's tests (`test/endpoint/store-kind.ts`), an endpoint enrolled at the hub's local runtime: the member reads the kind's record, whole, and the bytes of its file; the member uploads a file and presses with it; the kind's door applies the line once with the file staged; the member reads the door's receipt and the record at its next revision.
2. **A blocking task reaches the hub with its files, and raises one push.** On a machine with nothing open, a blocking task with a picture and a video is assigned: the member reads one `task` record whose body holds the task as the reader printed it, reads each file's bytes under its own type, and the hub sent one push that names the kind, the machine, the task and the notice, with the task's title as its line.
3. **A sleeping Mac.** With the daemon stopped the member reads the same open task and a closed one, each with its comments, outcomes and reopens, the picture's bytes, and the hub's time of the machine's last sync.
4. **A press waits, then applies once.** With the daemon stopped the member uploads a picture and presses a `done` with a note and that picture: its fate reads `waiting`. The daemon starts: the fate reads the door's verdict, word for word, `told` among it; the stand-in heard one staging of those bytes and one `act` whose line is the press's; the member reads the task closed, the picture on its outcome.
5. **Once.** The daemon is killed after the stand-in applied that line and before the hub confirmed the answer, and started again: the press is handed again and answered with the same verdict; the store's bytes did not move a second time, and the machine fetched the press's picture from the hub no second time.
6. **A late press loses cleanly.** A `done` pressed at the revision the copy showed, for a task its asker revised while the daemon was stopped: the fate reads the door's `stale` with the current revision, and the store's bytes are as they were.
7. **A closed task is reopened from the copy.** The member presses a `reopen` at the revision the copy's closed task shows: the fate reads `applied`, the member reads the task open at the next revision with the reopen in its history, and no push was sent for it.
8. **Private, and whose.** A task whose session the machine's sminos reports private, and one whose session the endpoint holds no record of: no record under either task's id is uploaded, and the bytes uploaded hold neither one's title nor its body; the kind's status counts two for the machine's owners; the private one being blocking, at most one push is sent, and it names no record and carries no line. A session that turns private takes its task's record from the hub at the next sync. A second member, who owns a session on the machine and not the machine, reads no task and no count.
9. **Kept no longer than its Mac keeps it.** A closed task's envelope says it lapses thirty days after it closed, and an open one's says nothing. A task the stand-in's store drops is gone from what the member reads at the next sync.
10. **One notification.** After clause 2's push: a restart of the daemon, a second sync with nothing changed, an agent's comment, the owner's comment pressed from the store, and the owner's reopen of clause 7 each send none. A task revised by its asker while blocking sends one more (T5 says why this is one and not none).
11. **The hub is not needed.** With the hub stopped, the store's file written as a door's step writes it (a task assigned, another closed) is read by the board's service as before. When the hub returns the member reads both changes, each once, and one push was sent for the new blocking task.
12. **The switch.** With `MAWS_STORE_TASKS` unset the daemon's `hello` lists what it lists today and no store call is made for tasks. Set to `0` after a sync, the member reads no task of the machine and the kind's status says it is off. With the board's own switch off (`MAWS_TASK_BOARD=0`) and `MAWS_STORE_TASKS=1`, the same.
13. **Defer** (M6). A `defer` to a day pressed from the store: the member reads the task with the deferral standing, and no push was sent. A `defer` whose day is past by the stand-in's date when the daemon applies it: the fate reads the door's `refused` with `until-past`. The stand-in's date moved past a deferred task's day: within the suite's bound the member reads the task with no deferral, and no push was sent; an `undefer` pressed for another sends none either.
14. **Nothing in use changes.** The board's suites, the sheet's and the endpoint's pass with no edit to a test but the stand-in's own (`git diff origin/master --stat -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' src/services/sheet src/shared/sheet src/shared/task-board src/renderer` prints nothing).

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build, and a re-review of what it changes while findings survive. The branch is reviewed through doperpowers:review-code at **medium** (the composite's Verification names H3's rung), its brief naming this document and the commit that added it. The review's brief carries the composite's lesson: it walks every path by which something of a task leaves the machine (clause 8 guards them) and every path by which a line reaches the door (clauses 4 to 6), not a list of files. The store's holder is told when the pull request opens whether anything under `src/endpoint/store/`, `press-check.ts` or `apps/desk-hub/` moved (M1 may find a defect there; nothing else here edits them).

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (`nice -n 10 pnpm exec vitest run <file>`; `nice -n 10 pnpm exec eslint <file>`). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions, so a commit must already hold what the gate needs. `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, secret's name or value, or path of the owner's in code, fixtures, this document or the pull request; the docs gate refuses a home-folder path. A fixture's hosts end in `.test`; a fixture's key is a word or the lowest UUID, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson). Tasks, titles and text in fixtures are the pinned set's or invented.
- **The engine knows no kind** (H2's constraint, kept). No file under `src/endpoint/store/`, nor `press-check.ts`, imports from `src/endpoint/tasks/`, `src/shared/task-store/`, `src/shared/task-board/` or `src/services/`. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`): no method of this child's source or service is named `door`, `stage` or `known`.
- **MAWS opens nothing of the board's store** (the Task Board's D4 and B7, binding). The one thing read under the sminos home's `tasks/` is `state.json`'s `stat`, by `boardStamp` (`src/services/task-board/stamp.ts`), and a directory watch that reads no file. A record is the reader's output, a file's bytes are `sminos task file`'s through B7's service, a staging is `sminos task stage`'s through B7's service, and no key's verdict is looked up in the store's file.
- **The board's surfaces are not edited.** `src/shared/task-board/`, `src/renderer/`, the board's watch, waker, attention feed and wire (`src/services/task-board/watch.ts`, `waker.ts`, `attention.ts`, `register.ts`) and the page server are as they were: the Task Board's B7b and B8 are building in them. `src/services/task-board/service.ts` gains two calls and loses nothing (M2). The sheet's files are not edited, and nothing the board's kind does wakes the sheet's notifier or writes its counted files (the sheet's holder's condition on H2).
- **The spine is loaded only for a difference.** `stamp` and `watch` load no spine and run no command. A read is made only where the stamp moved.
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why): the new seam under `src/mawsd/` holds no runtime import of either. The endpoint imports nothing of `src/services/`; what the two share lives in `src/shared/task-store/`.
- **Nothing logs content.** A log line may carry the kind's name, a task's id, a press's key, a refusal's name, a count and an exit code; never a title, a body, a note, a line, a verdict, a file's name, or anything a command printed.
- **No new dependency, no new IPC name.** Nothing here crosses a process boundary that is not already crossed, so `WIRE_MINOR` does not move.
- **Binding inheritance:** the composite's section 1 (the copy, the inbox, the bytes), section 3 (a list only from a whole read; nothing sent from a read its source has moved on from), section 4 (a press is the act as the door will take it; the door's answer word for word; every refusal ends its press), section 5 (the five rules are the whole of the check), section 6 (a machine's tasks are its owners' alone; a private session stays on its machine), section 7 and section 8 (the machine decides what deserves a notification, the hub sends each once). **Contracts:** Z1 to Z3 as H0 built them, Z5 as H1 built it (`ownersOnly('task')`), Z6 as `StoreKind` (`src/endpoint/store/kind.ts`), which this child implements and does not change. The Task Board's X1 to X3 are consumed at the version a machine's sminos has; nothing of them is changed.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **T1. The kind is built in the endpoint, from a source `mawsd` gives.** As FV2's are: `EndpointOptions.tasks` carries a `TaskSource` (Interfaces), and the kind is made in the endpoint's constructor beside Fleet View's, where it can read the endpoint's own record of each session (`rl10.members`), which is the one place this machine's word on a session's privacy is held. *Lost:* a kind made in `mawsd` through `storeExtras`' makers (`src/mawsd/store-seam.ts`), which are handed the spine and nothing of the endpoint, so privacy would have to be read some other way than the one every other decision on this machine reads.
- **T2. One switch, off at landing.** `MAWS_STORE_TASKS` in the daemon's own environment, read once where the daemon builds the endpoint's extras, as `MAWS_FLEET_STORE` is (`src/mawsd/fleet-seam.ts`). Unset: the constant `STORE_TASKS_DEFAULT_ON` decides, and it is `false`, so no source is handed to the endpoint and no kind is built. `1`: the kind is built and on. `0`: it is built and says it is off, so the engine sends an empty list that says so, the hub drops what it held, and a press is `switched-off`; an off kind asks the source for nothing. Any other value is taken as unset and said once. The board's own switch (`boardOn`, `src/services/task-board/on.ts`) is a second condition: with it off the kind says off whatever `MAWS_STORE_TASKS` says, which is the composite's "a board that is switched off sends an empty list". *Why off at landing:* H1's store landed switched off and was turned on in staging and then in production, each as a change of its own, and FV2's kinds wait behind theirs; a board's first sync sends up to 2 GiB of files, and it should first be watched once on one Mac against the staging hub. Turning the constant on is not this child's ("For the composite's writer", below).
- **T3. A record is one task as the reader printed it.** Its envelope: the kind `task`; the id, the task's own (`t7`); `whose`, `{ of: 'machine' }`; `lapses`, for a closed task the time it closed (`closed.at`) plus thirty days, as an ISO time with milliseconds, and null for an open one; `bytes`, the files it names (below); `notice`, T5's. Its body is `TaskBody` (Interfaces): the task object exactly as `sminos task list --all --json` printed it, parsed as JSON and not under MAWS's model, beside `wakesMaws`, the machine's answer to whether it starts a session MAWS runs.
  - *Why as printed, and not under `BoardTaskSchema`:* that model drops every field it does not know, and it is pinned at the set's version 7 while the installed sminos prints version 8. A copy cut to the model would lose a task's `deferred` today and, after R49, who marked a task done. The hub stores a body and does not read it; the page reads it under the set's version, which the kind's status carries (`set`, the `set` the reader's answer carried, null where it carried none), by the Task Board's X3 rule that a surface takes a version's fields only from an answer whose `set` says so.
  - *What the kind itself reads of a task* is a short list (`readStoreTask`, Interfaces): the id, the state, the class, the title, the revision, the number of the human's reopens, the closing's time, whether a deferral stands, the target's session, and each file's id, kind and size wherever the task names one. A task that does not read fails the whole read, said once: a list is whole or nothing, and a record is never removed because the machine could not read it.
  - *The bytes.* Every file the task names: its own, each comment's, each outcome's (a reader gives a human's comment the files of its outcome, so a file is counted once, by its id). An envelope holds at most 64 (`STORE_RECORD_MAX_FILES`) and a task can name more (20 of its own, 8 on each agent's comment and each act). Past 64 the envelope names the task's own files first and then the comments' and outcomes' from the newest back; the rest are not sent, and the page draws each by its name, as a surface draws a file it cannot show. Logged once a task; a row of the tracker.
  - *Nothing of the store's `seq` is in a body.* It moves at every change of any task, so a body that carried it would change every record's digest at every write. A `seen` pressed from a copy names the task's `agentSeq` as the copy shows it, which is what "Updated" is judged against.
  - *The order* a read gives its records in: open tasks in the reader's order, then closed ones from the newest closing back. The engine sends records in that order and files after them in the same order (the composite's Risks, "The first sync of a busy machine").
  - `stub` answers the task's title and state.
- **T4. What is sent, what is counted, and when nothing is said.** One function decides, from one synchronous look at the endpoint's records after the board was read.
  - A task is **sent** when the endpoint holds a record for the session its outcomes go to now (the reader's `target.session`; `rl10.members.recordOf`, which writes nothing) and that record's `access` is not `private`. *Why the target and not the session that assigned it:* the board itself moves a task to the session a `/clear` began (the Task Board's D5), the first session's record is dropped when it leaves, and the task belongs to the conversation that will be told of it.
  - Any other task is **private**: its session's record says so, or the endpoint holds none (an asker that has ended, been retired, or is a member of no project). That second half is the composite's rule, "a task whose asking session's privacy the machine cannot read is treated as private", and its reach is wider than it reads; "For the composite's writer" says so.
  - A private task is in no record. Those that are open with no deferral standing are counted, in one entry of `status.private` whose owners are the machine's owners as the head gives them (`machineOwnerMembers`, `src/endpoint/grants.ts`): a task is its machine's owners' whoever owns its session, and the hub gives the count to no one else. The entry's `notices` are T5's ids of the private tasks that are open and blocking, at most 32 (`STORE_PRIVATE_NOTICES_MAX`), those of the highest task numbers.
  - **No list while privacy cannot be read at all.** The endpoint's records are empty at each start until sminos restates them, and while that link is down or a restatement is open, every task would read as private and a list would take the whole board off the hub. So the kind keeps its own word for **linked**, built from `rl10.members`' `onSeen` tellings alone, as FV2's reader builds its own (false from a link's end or a restatement's opening, true from `done` on the same link; never from `sminosView().restating`, which drops before the last withdrawal). Not linked, `stamp` answers null and `read` answers null without loading the spine, having waited at most `TASK_STORE_TIMING.linkWaitMs` for a restatement that is open. Null too where the machine's owners cannot be read or are none. The copy then stands as it was.
  - A read looks at the records twice: privacy is judged in one synchronous step after the board's answer is in hand, and where linked turned false while the read awaited, the read answers null.
- **T5. The notice is read from the task alone** (the composite's section 17, settled here). A task carries a notice while it is open and its class is `blocking`. The notice's line is its title. Its id is `taskNoticeId(id, n)`, where `n` is the task's revision less the number of the human's reopens (`revision - reopens.length`): the revisions agents made. The id is the first 32 hexadecimal characters of the SHA-256 of `maws-task-notice-v1:<task id>:<n>`.
  - *What it gives, against section 8's list.* Assigned blocking: `n` is 1, new. Revised to blocking: the task carried no notice before, new. Reopened by its asker: `n` rises, new. The owner's own reopen: the revision and the count of reopens rise together, the id is the one already pushed. A comment, a `seen`, a deferral, a move back and a deferred task's day coming change neither number. A restart and a second sync send the same id.
  - *Why a deferred task keeps its notice.* The notice rides the envelope whether or not a deferral stands, so a task's return can never be the moment the hub first sees its id, which is what "a deferred task's return raises no push" needs. A task that carried it only while it waited would be announced at its return whenever it was deferred before its first sync or revised while deferred.
  - *Why no closed task carries one.* A task assigned and closed while the hub was out of reach would be announced, closed, when the hub returned.
  - *What it costs, and what was weighed.* An agent's revise of a task that is and stays blocking raises one more push, since a task does not say what its class was before. That is the grain ux-wave set for the app's own notice (the composite's H8: "once a task and revision"). A task the hub never held open at its `n` (closed before the kind's first sync, or assigned and closed inside one outage) is pushed once if the owner reopens it themselves. Both are rows of the tracker. *Lost:* the machine keeping what it has announced, as the sheet's tally does: a file of this child's own, a rule for losing it, and a second "first sync" to decide, to remove one push on a revise. *Lost:* an id by the number of times an agent reopened the task (its `done` outcomes less the human's reopens of a done task), which is exact against section 8 and breaks if a later version of the board closes a task as done without an outcome, which R49 may.
  - *Why a digest.* A private count's notices must name nothing (section 6), and one function serves both a record's notice and a count's. The same id under both means a session that turns private, or back, announces nothing.
- **T6. The stamp, and the watch.** The stamp is a digest of: `TASK_PROJECTION`, the revision of what a record holds, raised with every change of T3 to T5, so that a daemon that synced under the revision before reads again at its first start; the source's own stamp, which is `boardStamp` of the store's file and the machine's local date (a deferral's day and nothing else turns at midnight with no write); the machine's owners, sorted; and, for every session the endpoint holds, its id, its `access`, its lane and whether a process holds it: its member frame's `state` is none of `stopped`, `gone`, `vacant` and `retired`, sminos's words for a session no process holds, and any other word reads as held. So a session that starts, stops, leaves, arrives or changes its access moves the stamp, and one that goes between work and waiting does not. It is null while T4 says nothing can be said, and while the source's switch has not answered. A kind that is off answers a constant.
  - *What it does not see,* and so what is as old as the last read: a target's `wake` and `why`, a project's name, and the state of a session the endpoint holds no record of. A card offers the wake choice from the copy and the door decides on the present target (the composite's section 9). The version of the installed sminos is not in it either: a plugin update shows in `status.set` at the next read, while `admit` reads the door's version afresh at every press (T7). Rows of the tracker.
  - `watch` is the source's watch of the store's directory (`watchStore`, `src/mawsd/store-watch.ts`, over `<sminos home>/tasks`), `rl10.members`' `onSeen`, and a change of the org's head. None loads the spine. The day's turn is met by the engine's slow pass.
- **T7. A press of kind `task` is one act.** `record` is the task's id, `bound` is null (the line names the revision), `lines` holds exactly one line, which is the door's line exactly, and `bytes` holds the ids its `files` name, each once. `admit` answers, in this order: a kind that is off, `switched-off`; a press not of that shape, or whose line `readPressLine` does not take, `malformed`; the door's version through the source's `doorSet()`: null is the wait `door-unknown` (the service cannot tell "no sminos" from "not readable now", and a machine with no sminos has no board to press), a version below what the line needs is `old-door`; then the target, `{ of: 'machine' }`, for every act. `stands()` is true while the switch is on and the version `doorSet()` last answered the kind is the one this `admit` read.
  - *The kind reads little of a line, and the door reads all of it.* `readPressLine` holds a line to: `v` 1; `key` a UUID; `task` the press's record; `act` one of `TASK_PRESS_ACTS` (Interfaces), which names each act a surface may send with the set's version whose door first takes it; and `files`, where there, one to eight `{ id, name }` whose ids are exactly the press's `bytes` (the door's version must then be at least 7). `shown` and `tell` are a deliverer's and are not in the table. Everything else of the line is the door's to judge, at whatever version it is: a kind that restated the line's schema would refuse a line a newer door takes, as MAWS's own `readLine`, pinned at version 7, refuses a `defer` that the installed door applies.
  - *The line handed to the door* is `JSON.stringify` of the press's line, one line, and nothing else. The door's digest sorts a line's keys, so the order they travelled in changes nothing.
  - *The pressed time is not built.* The door that takes it is H6's tasks gate, whose member and version are not published. The one place it will be written is the function that makes the door's text from a line (`doorText`, M4), which is given `recorded` and the door's version and uses neither today.
- **T8. Files, both ways.**
  - *Up.* `open(sha256)` copies the file through B7's reader, the service's `file(id, offset, length)` in pages of `ATTACHED_PAGE_BYTES`, into a file of the kind's own under the endpoint's state directory (`EndpointState.subdirectory('store-task-files')`), and answers its path; null where the reader cannot give it (`gone` or `failed`), which the engine keeps as a hole and tries again. The copy before it is removed at the next `open`, at a stop and at a change of enrollment: the engine moves one file at a time for a kind. *Why a copy:* the engine streams a path, and B7's held copies are nameless by design.
  - *Down.* `stage` hands each fetched file to B7's staging (`stageBegin`, `stageAppend` in pieces, `stageCommit`). `kind` and `too-large` are `malformed` (`file-kind`, `file-too-large`); every other answer that is not a staging is a wait, a full store among it, since closed tasks leave it.
  - *`known`.* The engine asks a kind that takes files what its door first answered for a key before it fetches anything, and the board's door has no such lookup: an unknown key handed to it is applied, and a line whose file is not staged is refused `file-missing` for good under that key. So for a line that names no file `known` answers null, and the road runs the door, which is its own lookup. For a line that names files it reads the task (`task(id)`), and where some outcome of the task carries exactly the line's files, the same ids under the same names in the same order, it hands the door the line: an act the door applied keeps its files on its outcome for as long as the task is kept, so the door then answers the key's first verdict with no file fetched; where that outcome was another act's, the door applies this one, its files being held by that outcome, which is what staging and the door would have done. Anywhere else it answers null and the road fetches, stages and runs the door, which answers a key it refused before as it first did. A task that cannot be read is a wait. *Lost:* a lookup by key in sminos, exact and pure, which needs a version of the published set and buys only the case the task's own history already answers; `known` answering null always, which the engine's contract forbids and which would end a press `file-missing` where the hub had lost an applied press's file.
- **T9. The receipt is the door's printed verdict, and each exit has one meaning.** What `hand` answers, and what the kind makes of it (by `door` and by `known` alike):

  | the door's run | the kind's answer |
  |---|---|
  | exit 0 and one printed object whose `key` is the line's | a receipt: that object, unread |
  | exit 0 and anything else | the wait `door-unread` |
  | exit 2 (the door refused the call's shape; nothing applied) | the refusal `malformed`, detail `door-shape` |
  | exit 75, no answer in time, an output past its bound, exit 1, exit 3, any other | the wait `door-failed`; exit 3 logged once a press |
  | the command could not be found or started | the wait `door-unavailable` |

  A verdict names the task's id, revision and state, an outcome's key and how the asker is told, and nothing of another session, so nothing is cut from it. The kind gives no `verdict`: the board's door applies at once.
- **T10. Landing in two parts where the Task Board's B8 is late.** Clause 13 needs a stand-in door that knows `defer`, which is the pin at version 8 and the stand-in as B8's M2 leaves them (doperpowers `docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md`, §41), and that milestone waits for B7b. The kind itself needs nothing of B8: the table names both acts from M2 on, a body carries `deferred` as printed, and M3 and M4 prove both on the double with a scripted source. So where master does not hold B8's M2 when M5 is reviewed clean, M1 to M5 land as a first part, which T2's switch makes safe, and M6 follows on this branch once master holds it. Where it does, M5 and M6 are one landing.
- **T11. R49 and R50.** *R49* (any session marks a task done, and reopens a done one) changes nothing a press carries: a session acts at its own machine. The copy shows who closed a task because a body is the reader's own object (T3). A session's reopen is the asker's reopen opened to every session, which is a comment and a revision and no entry of `reopens`, so `n` rises and a blocking task is announced, as "reopened by its asker" is today. That reading of `reopens`, the human's alone, is what T5 rests on; "For the composite's writer" says so to the board's holder. A `done` pressed for a task a session already closed comes back `closed`, as any late press. *R50* (the human's silent Dismiss) is carried by a hosted press as every act is: one line, `{"v":1,"key":…,"act":"dismiss","task":…}` with whatever members the set's version that publishes it gives the line, its receipt the door's verdict word for word, and no notice, since a closed task carries none. It is not built now, because `TASK_PRESS_ACTS` gates an act by the version whose door first takes it and that version is not published. When it is, the change is one row of that table.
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

**What it touches.** New: `src/shared/task-store/` (`records.ts`, `acts.ts`, `source.ts`, their suites); `src/mawsd/task-store-seam.ts` and its suite. Edited: `src/services/task-board/service.ts` and its suite (`whole`, `handLine`); `test/support/fake-sminos-board.mjs` and its suite (`list --all --json`).

**Interfaces.** Exposes everything under "The record", "A press's line" and "The machine's side" (Interfaces). Consumes `StoreRecord`, `StoreNotice`, `PressLine` (`org-protocol`, as types and guards); `boardStamp`, `boardOn`, `runBoard`; `watchStore`; `LazySpine`'s `ensure`.

**Decisions that are this milestone's.**

- **`whole()` is one run of `sminos task list --all --json`,** coalesced as the service's other readers are, read by the service's own table of exits and held only to `{ v: 1, seq, tasks: [objects], set? }`: each task is handed on as parsed JSON. It answers `wakesMaws` beside them as `board()` does. An output past `BOARD_OUTPUT_MAX` is unreadable, so a board too large for its reader gives no list (the composite's section 9).
- **`handLine(text)` is one run of the door with one line,** bounded by `actMs`, never sent again by the service, and unread: it answers the exit code and every JSON object the door printed on standard output, one a line. It refuses nothing itself but a text that holds a line break. It is not `act`, which reads a line under the pinned model and a verdict under the pinned union, and so can neither send a `defer` nor return a verdict word for word.
- **The seam** loads the spine as an event (`spine.ensure('event')`, which wakes no engine host) for every call but three, and answers a failure, never a throw, while the spine cannot be loaded. `on()`, `stamp()` and `watch()` are made without the spine: from the daemon's own knowledge of the sminos home and of the login shell's environment, which `daemon.ts` already holds for the sheet's watch and the page server.
- **The stand-in's `--all`** gives the open tasks and the closed ones from one read of its store, in the order of their ids' numbers, as the pin's README says of the command.
- **Pitfalls seen in the code.** The reader's `set` is absent from a sminos before version 6: `set` is then null, never 0. A human's comment is printed with the files of its outcome, so the same id appears twice in one task. `closed.at` is already an ISO time with milliseconds. `boardStamp` answers `-` for a home with no store, which is a stamp, not a failure: such a board reads as empty. `setVersion()` answers null for several causes (T7).

**What it does not touch.** `src/endpoint/`; `daemon.ts`; `src/shared/task-board/`; the service's existing calls.

**What it proves.** `taskRecord` over the pinned set's example tasks and one of version 8 with a deferral: the body is the printed object unchanged, key for key; the envelope's `lapses`, `bytes` and `notice` are T3's and T5's, a task that names one file three times sends it once, and one that names 70 sends 64 in T3's order. `taskNoticeId` is equal across a comment, a `seen`, a deferral and the human's reopen, and differs after an agent's revise and an asker's reopen. `readStoreTask` refuses a task with no target, an id out of shape or a file of no media type. `readPressLine` takes each act of the table and refuses `shown`, `tell`, a line for another task, a key that is no UUID, and files that are not the press's bytes. `whole()` against the stand-in returns a task's unknown field unchanged and `set` as printed; `handLine` returns the stand-in's verdict object unchanged, an exit 2 as 2, and runs nothing for a text of two lines. The seam's `stamp()` moves when the store's file is replaced and when the injected date (`today`) turns, and loads no spine.

### M3 — The kind syncs

**What exists at its end.** With `MAWS_STORE_TASKS=1` an endpoint keeps the hub's copy of this machine's board current. Clauses 2, 3, 8, 9 and 12 on H2's double, and the kind's side of 13.

**What it touches.** New: `src/endpoint/tasks/` (`kind.ts`, `linked.ts`, their suites under `test/endpoint/`); `test/endpoint/task-source.ts` (Test support). Edited: `src/endpoint/endpoint.ts` (`EndpointOptions.tasks`; where it is given, the kind is built and joins `options.store`'s and Fleet View's; its `headMoved` and `enrollmentChanged` beside the Fleet reader's), `src/endpoint/index.ts`, `src/mawsd/endpoint-seam.ts` (`EndpointExtras.tasks`), `src/mawsd/daemon.ts` (T2's switch and the seam).

**Interfaces.** Consumes M2's shapes and `TaskSource`; H2's `StoreKind`, `KindRead` and `KindStatus`; `rl10.members` (`recordOf`, `get`, `sessions`, `onSeen`); `machineOwnerMembers` through the endpoint's own read of its owners. Exposes `taskKind` and `TaskStoreOptions` (Interfaces).

**Decisions that are this milestone's.**

- **`read()`**: where not linked, T4's wait and null. Then the source's `whole()` (null: no list). Then one synchronous step: linked still, the owners in hand, each task read by `readStoreTask`, sent or private by T4, the records in T3's order, the status with the reader's `set` and the private count. Nothing awaits inside that step.
- **`linked.ts`** is the kind's own tracker of T4's word. FV2's reader holds the same rule inside itself and is not edited; folding the two is a ticket, not this child's.
- **`admit` refuses every press `malformed` until M4.**
- **A kind that is off** answers a constant stamp, a read of no records whose status says off, and `switched-off`; it asks the source for nothing and starts no watch.
- **Pitfalls seen in the code.** `rl10.members` keeps what it held when sminos's link ends, until the next restatement: that is why linked is asked and not the map's size. `Members.record` for lane B can write the handed-off mark; a read here must write nothing, so `recordOf`. A press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever (FV2's trap, for the rig). `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module. A new suite that waits on real timers belongs in `TIMING_NODE_TESTS`; one that injects its clock does not.

**What it does not touch.** `press-check.ts`, `store/`, any door, Fleet View's files, the board's surfaces.

**What it proves.** Clauses 2, 3, 8, 9 and 12 on the double with the rig of `test/endpoint/store-rig.ts` and the scripted source. Beyond them: a second engine over the same state directory and an unchanged board sends its kept list on the new link and asks the source for nothing; a read before sminos restated answers null and the hub's copy stands; a session that turns private between the board's answer and the step that makes the records is in no record of that read; an hour, on the injected clock, in which sessions go between work and waiting moves no stamp and reads nothing, and one session stopping reads once; the date turning moves the stamp; a blocking task deferred, and one whose deferral ended, carry the same notice; a private blocking task's id is in the count's notices and the same id is the record's once its session is no longer private; `open` answers a path whose bytes are the file's and removes the copy before it; a source whose `whole()` fails sends no list.

### M4 — The presses

**What exists at its end.** A press of kind `task` is admitted, its files staged, and its line handed to the board's door once. Clauses 4 to 7 on H2's double, and the kind's side of 13.

**What it touches.** Edited: `src/endpoint/tasks/kind.ts` (`admit`, `stage`, `known`, the door) and its suites; `test/endpoint/task-source.ts`.

**Interfaces.** Consumes M2's `readPressLine`, `TASK_PRESS_ACTS` and the source's `doorSet`, `hand`, `task`, `file` and staging calls; H2's `KindAdmit`, `DoorContext` and `DoorAnswer`. Exposes nothing new to a later milestone.

**Decisions that are this milestone's.** T7 to T9 are the whole of it. Beside them:

- `stage` checks that a staging answered the id it was asked to stage, else the wait `stage-unread`.
- After a receipt whose `verdict` is `applied` the kind tells its own watch, so the copy shows the act within seconds and not at the store's next file event alone.
- `doorText(line, recorded, set)` is one function, called by the door and by `known`.

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); `press-check.ts`; `store/kind.ts`.

**What it proves.** Clauses 4 to 7 on the double with the rig of `test/endpoint/store-press-rig.ts`. Beyond them: each row of T9's table; a press with two lines, with a `bound`, with no `record`, with a `tell`, or whose `files` are not its `bytes`, is `malformed`; a `reopen` at a door of version 5, a line with files at 6 and a `defer` at 7 are each `old-door`, and a `done` there is taken; `doorSet()` null is a wait; `stands()` turns false when the door's version moves; a press with files whose act the task's history shows is answered through `known` with nothing fetched and nothing staged; one whose history shows nothing is fetched, staged and applied; a staging refused for its kind ends the press `malformed` and one refused as full waits; a `defer` whose scripted verdict is `refused`, `until-past` is returned as the receipt it is; a press for a task the kind does not send (its session private) is handed to the door like any other.

### M5 — The acceptance on the hub's local runtime

**What exists at its end.** `test/endpoint/task-store.local.test.ts`, which runs clauses 2 to 12 as written, and the limits written where they are kept. But for clause 13, H3 is whole.

**What it touches.** New: the suite and its scene (`test/endpoint/task-machine.ts`). Edited: `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document (Progress, "For the composite's writer").

**Interfaces.** Consumes everything above; `fleet-machine.ts`'s scene as the model for a built daemon enrolled through a capturing proxy with a `FakeSminos` restating its members; `src/mawsd/process-task-board-wire.test.ts` as the model for a built daemon whose board is the stand-in; H1's scripted member, the hub's kept pushes, and a store subscription registered as `apps/desk-hub/test/store-push.test.ts` registers one. Read H1's execution document, "What H2, the kinds and Fleet Web hold to", before writing the suite.

**Decisions that are this milestone's.**

- **The machine is the built `mawsd`** with `MAWS_STORE_TASKS=1`. Its RL10 side restates, at every link, the sessions the suite holds, with their access, so privacy is read as it is on a Mac.
- **Each press is a pinned step.** The stand-in's door replays a staged step and exits 1 for any other line, so the suite stages the pin's step and presses that step's line (`done-with-a-staged-file` and `same-line-twice-with-files` for clauses 4 and 5, `done-stale` for 6, `reopen-a-done` for 7). The asker's telling is the door's own and is not replayed by the stand-in: clause 4 reads `told` in the verdict.
- **Each clause that says a thing is absent** searches the captured bodies for the literal strings, and first shows that the same search finds them in a control taken before the turn.
- **"Killed"** is the daemon's process ended between the stand-in's application and the hub's confirmation, which a barrier file the stand-in waits on makes exact (a seam added to the stand-in beside its others, read from its environment).

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** Clauses 2 to 12 and 14, and with them the whole `unit` gate.

### M6 — Defer, on the pin at version 8

**What exists at its end.** Clause 13 in the same suite. The acceptance section runs as written, whole.

**What it touches.** Edited: `test/endpoint/task-store.local.test.ts`, its scene, this document.

**Interfaces.** Consumes, from the Task Board's B8, M2, as landed on master: the pinned set at version 8 (`test/fixtures/task-board/set/`), the stand-in's replay of the `defer-*` and `undefer-*` steps, its readers' `deferred`, and `FAKE_SMINOS_BOARD_TODAY`, the file that holds the date it judges a day by.

**Decisions that are this milestone's.**

- **It starts only on a branch that holds master with B8's M2** (T10). Until then Progress says it waits, and nothing of it is stubbed.
- The steps: `defer-to-a-day`, `defer-until-past`, `undefer`. The day comes by moving the stand-in's date. A built daemon's own date cannot be moved, so the suite then has a session of the scene stop, which moves the stamp as the day's turn would; that the turn itself moves it is M2's and M3's, on the injected date.

**What it does not touch.** `src/`, but for a defect the clause finds.

**What it proves.** Clause 13, and the acceptance section again in full, with the whole `unit` gate.

## Concrete Steps

All from the worktree `.claude/worktrees/hosted-store-h3`, on branch `hosted-store-h3`, made from `origin/master`.

    nice -n 10 pnpm exec vitest run <one test file>       # iterating on the MacBook: one file a run
    scripts/ci-gate.sh . --gates unit --affected          # iterating on Actions; never landing evidence
    scripts/ci-gate.sh . --gates static,unit,probes       # each milestone's end, and the head before review

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job and keeps its transcript under the directory the script prints; a suite's own result is read with `gh run view <id> --log`.

The two suites this child adds, by name, in the `unit` log:

    test/endpoint/store-file.local.test.ts        # M1: clause 1
    test/endpoint/task-store.local.test.ts        # M5: clauses 2 to 12; M6: clause 13

Clause 14's diff, on the head before the pull request:

    git diff origin/master --stat -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' src/services/sheet src/shared/sheet src/shared/task-board src/renderer    # prints nothing

Before the pull request, on the pushed head (the Mac-only groups are run by the dispatching session where the executor cannot):

    scripts/ci-gate.sh <sha> --gates static,unit,probes,unit:darwin,e2e:lane-a,e2e:remote,e2e:machines,e2e:supervisor-daemon,e2e:sheet-page

Those are the groups H2 and FV2 named for `daemon.ts`, `endpoint.ts` and `endpoint-seam.ts`, and the board's page for `service.ts`; they are expected green with no edit to a spec, since the switch is off. `ci-gate` prints `missing e2e:<group>` for a group the change reaches and the call left out: its warnings on the head are the final word on groups.

**Landing** (the landing architect's rule). The pull request's head holds current master; class 1a (`static,unit,probes`) is green on that exact tree, with every touched e2e group; the architect is then sent the head's sha and the run, and lands it. The pull request names T2's switch and says it is off. Nothing here merges.

## Interfaces and Dependencies

Types from `org-protocol` keep their names.

### The record (`src/shared/task-store/records.ts`)

```ts
export const TASK_KIND = 'task';                       // STORE_KINDS.task
export const TASK_PROJECTION = 1;                      // T6: rises with every change of what a record holds
export const TASK_KEPT_MS = 30 * 86_400_000;           // a closed task's thirty days

/** A record's body: the task as the reader printed it, and the machine's answer on waking a session MAWS runs. */
export type TaskBody = { v: 1; task: Record<string, unknown>; wakesMaws: boolean | null };

/** What the kind itself reads of a printed task (T3). */
export type StoreTask = {
  id: string;                                          // t<n>
  state: 'open' | 'done' | 'declined' | 'withdrawn';
  blocking: boolean;                                   // class === 'blocking'
  title: string;
  revision: number;
  reopens: number;                                     // reopens.length; 0 where the reader gave none
  closedAt: string | null;                             // closed.at
  deferred: boolean;                                   // a deferral stands, by a reader whose set judges it (8 or more); else false
  target: string;                                      // target.session
  files: StoreBytes[];                                 // every file named, once by id, in T3's order, at most 64
  more: number;                                        // files named past 64
  acts: Array<Array<{ id: Hex64; name: string }>>;     // each outcome's files, in order: `known` reads these
};
export function readStoreTask(printed: unknown, set: number | null): StoreTask | null;
export function taskNoticeId(task: string, agentsRevision: number): string;       // T5
export function taskNotice(task: StoreTask): StoreNotice | undefined;             // T5: open and blocking
export function taskRecord(printed: Record<string, unknown>, read: StoreTask, wakesMaws: boolean | null): StoreRecord;
```

`taskRecord`'s result passes `isStoreRecord`. A file's `type` is the reader's `kind`, its `size` the reader's `bytes`.

### A press's line (`src/shared/task-store/acts.ts`)

```ts
/** Each act a surface may press, with the version of the board's published set whose door first takes it. */
export const TASK_PRESS_ACTS = { done: 1, decline: 1, comment: 1, seen: 1, reopen: 6, defer: 8, undefer: 8 } as const;
export const TASK_FILES_SET = 7;                        // a line's `files`

export type TaskPressLine = { key: string; act: keyof typeof TASK_PRESS_ACTS; task: string; files: Array<{ id: Hex64; name: string }>; needs: number };
/** T7: a press's one line, held to what the kind reads of it; null where it is not one. `needs` is the door's version it needs. */
export function readPressLine(press: Pick<Press, 'record' | 'bound' | 'lines' | 'bytes'>): TaskPressLine | null;
```

### The machine's side (`src/shared/task-store/source.ts`, `src/services/task-board/service.ts`, `src/mawsd/task-store-seam.ts`)

```ts
// src/shared/task-store/source.ts
export type TaskWhole = { seq: number; set: number | null; tasks: Record<string, unknown>[]; wakesMaws: boolean | null };
export type TaskHanded = { ran: true; code: number | null; printed: Record<string, unknown>[] } | { ran: false; why: string };   // code null: no answer in time, or past its bound
export type TaskSource = {
  on(): Promise<boolean>;                                  // the board's own switch, asked once; no spine
  stamp(): Promise<string | null>;                         // boardStamp of the store's file and the machine's local date; no spine; null: no sminos home
  watch(changed: () => void): () => void;                  // the store's directory; no spine
  whole(): Promise<TaskWhole | null>;                      // null: it could not be read
  task(id: string): Promise<TaskRead>;                     // the service's own, for `known`
  doorSet(): Promise<number | null>;                       // the service's setVersion()
  hand(text: string): Promise<TaskHanded>;
  file(id: string, offset: number, length: number): Promise<BoardFileRead>;
  stageBegin(): Promise<{ ok: true; upload: string } | BoardStageRefusal>;
  stageAppend(upload: string, piece: Uint8Array): Promise<{ ok: true } | BoardStageRefusal>;
  stageCommit(upload: string): Promise<{ ok: true; file: { id: string; kind: string; bytes: number } } | BoardStageRefusal>;
  stageDrop(upload: string): void;
};
export const TASK_STORE_TIMING = { linkWaitMs: 10_000 } as const;

// src/services/task-board/service.ts, added to TaskBoardService
whole(): Promise<({ ok: true } & TaskWhole) | { ok: false; why: BoardUnreadable; detail: string }>;
handLine(text: string): Promise<TaskHanded>;

// src/mawsd/task-store-seam.ts
export const STORE_TASKS_DEFAULT_ON = false;
export function taskSource(spine: Pick<LazySpine, 'ensure'>, own: { home(): Promise<string | null>; boardOn(): Promise<boolean>; today?(): string }): TaskSource;
export function taskExtras(spine: Pick<LazySpine, 'ensure'>, own: Parameters<typeof taskSource>[1], env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { tasks?: TaskStoreOptions };
```

`TaskRead`, `BoardFileRead` and `BoardStageRefusal` are `src/shared/task-board/model.ts`'s, imported as types.

### The kind (`src/endpoint/tasks/kind.ts`)

```ts
export type TaskStoreOptions = { source: TaskSource; on: boolean; timing?: Partial<typeof TASK_STORE_TIMING> };
export type TaskKindDeps = TaskStoreOptions & {
  records: Pick<Members, 'recordOf' | 'get' | 'sessions' | 'onSeen'>;
  machineOwners(): Promise<string[] | null>;               // the endpoint's own read; null: no head
  scratch(): string;                                       // EndpointState.subdirectory('store-task-files')
  now(): number;
  log(line: string): void;
};
export function taskKind(deps: TaskKindDeps): StoreKind & { headMoved(): void; enrollmentChanged(): void; stop(): void };
```

The kind's `name` is `TASK_KIND`, its `form` is `whole`, and it gives `stage` and `known` and no `verdict`.

### Test support

- `test/endpoint/task-source.ts`: a scripted `TaskSource` over memory: tasks as printed objects a test writes, a stamp a test moves, a door that records each text it was handed and answers a scripted exit and objects, files by id, stagings recorded, and failures a test turns on for each call.
- `test/endpoint/task-machine.ts`: M5's scene (its milestone says what it is made of).
- The stand-in gains `list --all --json` (M2) and a barrier file for M5's kill.

## Limits

Each is a row of `docs/tech-debt-tracker.md`, written at M5 with its reason and what would close it.

- An agent's revise of a task that is and stays blocking raises one more push (T5). Closed by the machine keeping what it announced.
- A task the hub never held open at its agents' revision is pushed once when the owner reopens it themselves (T5).
- A task that names more than 64 files sends 64 (T3). Closed by a larger `STORE_RECORD_MAX_FILES`, which is H0's bound.
- A target's `wake` and `why`, a project's name, the state of a session the endpoint holds no record of, and the installed set's version in `status.set` are as old as the last read (T6).
- A task whose session has ended, or is a member of no project, is counted as private and not shown (T4). It is the composite's rule as written; "For the composite's writer" asks about it.
- `known` hands the door a line with files where the task's history already holds those files, which applies a second act that attached the same files under the same names (T8). Its answer is the one staging and the door would have given.
- The pressed time is not given to the door (T7), until H6's tasks gate.
- With more than 32 private blocking tasks, one that leaves the count's notices and returns is announced again as a count (T4).

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. Advisory sentences are overturned here; a binding one stands until its writer rules.

1. **H3's acceptance, "the hub's local runner (`test/endpoint/local-hub.ts`, in a `.local.test.ts`)".** *Proposed:* "desk-hub's Worker in Miniflare (`test/endpoint/miniflare-hub.ts`)", for T12's reason.
2. **H3's edges, "files wait for B7's MAWS milestones landed whole".** *Proposed:* "its files need B7's service (the file read and the staging, B7a, landed); nothing of B7b." The kind reads and stages through `TaskBoardFiles` and draws nothing.
3. **H3's edges name no edge to B8.** *Proposed:* add "the proof of the defer clauses waits for the Task Board's B8, M2, on master (the pin at version 8 and the stand-in's door); H3 lands in two parts where that is late." The kind itself carries a `defer` from its first part.
4. **Section 17, the delegated unknown.** *Proposed:* strike it, and in section 8 say: "A task's notice id is read from the task alone: a digest of its id and the revisions agents made of it (its revision less the human's reopens), carried while the task is open and blocking, a deferral standing or not." And section 8's "revised to blocking" becomes "revised by an agent, to blocking or while blocking". The second is a change in what the owner is sent, by one push on a revise; it is listed below as theirs to hear.
5. **Section 6, "A task whose asking session's privacy the machine cannot read is treated as private".** Incomplete in three ways. *Proposed:* "The session is the one a task's outcomes go to now. The machine reads its privacy from the endpoint's record of it, so a task whose session has ended, was retired, or is a member of no project is counted and not sent; and while sminos's link to the endpoint is down or restating, the machine sends no list at all and its copy stands. The count is one, for the machine's owners, of the private tasks that are open with no deferral standing."
6. **Section 6 says nothing of a press on a task the machine does not send** (its session turned private after the card was drawn). *Proposed:* "Such a press is applied like any other: section 5's rules are the whole of the check. Its verdict names the task's id, revision and state, and nothing of its text." The other answer, refusing it before the door, would add a sixth rule to a binding five.
7. **Section 9, "Files".** *Proposed:* add "A task names at most 64 files on the hub; the rest are drawn by name. A press with files that is handed again after its act was applied is answered by the door with no file fetched, the task's own history being the machine's only lookup."
8. **Section 9, "Seen".** *Proposed:* add "Its line names the task's `agentSeq` as the copy shows it; a copy carries no `seq` of the store, which moves at every change of any task."
9. **Section 4, "The time of an act".** The pressed time is a member of the line (the Task Board's B8, §41, reads it so), and the board's door keeps a digest of the line by its key. A press applied by a door of before the gate, whose answer the machine lost, and handed again after the sminos update would then be a different line under a used key, answered `key-reused`. *Proposed, for H6's tasks gate:* the door's digest leaves the pressed time out. And `known`'s context (`Pick<DoorContext, 'kept' | 'standing'>`) gains `recorded` when the gate lands, since the board's `known` hands the door a line (T8).
10. **H3's status, and section 3's "nothing of it runs on a Mac until a kind's child lands".** *Proposed:* "H3 lands behind `MAWS_STORE_TASKS`, off. Nothing of the board syncs until the constant `STORE_TASKS_DEFAULT_ON` is turned on, as a change of its own."

**For the Task Board's holder, with the queued rulings.** R49: T5 reads `reopens` as the human's reopens alone, so a session's reopen must stay out of it, as the asker's is today, and a blocking task a session reopens is then announced. R50: a hosted Dismiss is one row of `TASK_PRESS_ACTS` at the set's version that publishes the act (T11).

**Not this child's to decide**, each with its recommendation.

- *Whether a task of an ended session should show on the hosted page* (entry 5). Today's rule hides it behind the private count, since nothing durable says whether its session was private. Showing it needs a mark the board keeps with the task, which is a change to the board's store. Recommended: keep the rule for H3, and take the mark up with R49's version of the set if the owner misses these tasks.
- *One more push when an agent revises a blocking task* (entry 4). Recommended: accept it, as the app's own notice already has that grain; the exact alternative costs a machine-side ledger.
- *When the switch is turned on* (entry 10). Recommended: after one live run on one of the owner's Macs against the staging hub with `MAWS_STORE_TASKS=1` and a real sminos, which is also the first time the door's real telling follows a press; then the constant, as a change of its own.

## Outcomes & Retrospective

Pending: written when the branch review is clean.
