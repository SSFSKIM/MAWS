# Question sheet, C8 — the sheet follows a moved conversation: execution (2026-12-02)

> **Composite:** `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child **C8** (The sheet follows a moved conversation). **Parent pin:** `a661a7665` (master). **Ticket:** doperpowers#700, under MAWS board #600. The child's section in the composite ("### C8: The sheet follows a moved conversation") is its spec. Its design is the composite's §3, "A conversation that moves", binding where that passage marks it, read with §4.3, §5.5, §7, Acceptance 20 and the entries of X1, X2, X5, X6 and X7 that name C8. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Two repositories.** MAWS (this one) and doperpowers, whose `sminos/` plugin holds the sheet's tool, its record, its door, its daemon and the published set. A path that begins `sminos/` is doperpowers'; every other path is MAWS's.
>
> **Written against:** MAWS master at `a661a7665`; doperpowers `origin/main` at `d3d4fcda9` (sminos 1.73.0; the set at version 2, digest `d7f861f4…74e3`); and the continued session's branch `ux-wave/continued-session` at `6c296befa` (board ticket 940, not on master), whose rig findings are as recorded at `f187d78f1`. Every fact below about what exists was read there and names its file and symbol.
>
> **Read before M1:** the composite's passage and its C8 section; `sminos/types/sheet/README.md`; `sminos/CLAUDE.md`, `sminos/hooks/CLAUDE.md` and `sminos/skills/sminos/scripts/CLAUDE.md`; the opening comments of `sminos/skills/sminos/scripts/sminos_sheet.py` and `sminos_sheet_step.py`; `sweep_sheets` in `sminos_daemon.py`. **Before M2:** `sminos/hooks/mods/CLAUDE.md`; the comments on `Gen`, `Flight`, `startStep`, `afterStart` and `deliver` in `sminos/hooks/mods/sheet.tsx`; `chooseStart` in `sheet-model.tsx`; `sminos/hooks/mods/bridge-moved.tsx`. **Before M3 and M4:** the continued session's design (`docs/doperpowers/specs/2026-12-01-continued-session-design.md`, its §3, §6 and "Interfaces and Dependencies"), C6's composite (`docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, sections 2 to 6), `test/fixtures/sheet/PROVENANCE.md`, and the opening comments of `src/services/sheet/service.ts`, `src/endpoint/targets.ts`, `sheet-standing.ts`, `sheet-count.ts`, `sheet-tally.ts` and `sheet-cards.ts`. **Before M5:** `spikes/protocol-probe/findings-uxwave-940-bg-move.txt` whole, the head of `spikes/protocol-probe/bg-move/scenarios.py`, and the head comments of `test/live/sheet-phone.live.test.ts` and `apps/sheet-page/e2e/live.ts`.

After this child, a person who has a question open on a terminal session's sheet and sends that session to the background (← in the terminal, or `/background`) still answers it once, from any surface and under either session's address, and the agent that goes on in the background receives the answer. The question stays the one card it was: the app, the page and the phone show it under the session that continues, the count does not move, and nothing is announced a second time. Today the question stays behind on the old session's record, where an answer is applied or queued and reaches no transcript (doperpowers#700).

Nothing in use changes. A session that was never moved reads, asks, delivers and is swept exactly as before. A `/fork`, a `/branch` and a copy still start with an empty sheet. With the setting off every session has today's tool. A terminal started under a sminos before this child's and moved by ← keeps today's behaviour until that terminal ends (N8). Each mix of an earlier and a later sminos and MAWS does what §T8 says.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-12-02) This document written against MAWS `a661a7665`, doperpowers `d3d4fcda9` and the continued session's branch at `6c296befa`.
- [ ] The document's two reviews, in one round (the design residue against the composite; the execution section's buildability), and one narrow re-check of the repair.
- [ ] The composite's writer rules the entries of this document's last section; the parent pin moves past the rewrite. M1 freezes the set only after that.
- [ ] M1 — sminos: the keeper in the record, the step's fence, the door, the cleanup, the set at version 3.
- [ ] M2 — sminos: the module finds a move, adopts, is fenced, settles the seam, falls back; the live check's `move` case. M1 and M2 are one pull request in doperpowers, merged by the dispatcher.
- [ ] M3 — MAWS: the pin at version 3; the reader, the service, the door's client and the wire resolve a record and its keeper; the app and the page address a sheet by its keeper. (After board ticket 940 is on master.)
- [ ] M4 — MAWS: the endpoint judges the keeper; the count, the push and the phone's cards follow the record.
- [ ] M5 — The rig's scenarios and the live run on the second Mac, the acceptance as written, the record.
- [ ] The MAWS landing (M3, M4 and M5's rig and recordings, one pull request).

## Words this document adds

- **X, Y, Z.** The session that held the conversation, the session the engine forked it into at a move, and that session's own successor at a later move.
- **The record.** One sheet's directory, `<sminos home>/sheet/<session>/`. Its **storage session** is the session that directory is named for, which is `state.json`'s `session`.
- **Keeper, keeper generation.** As the composite defines them. In text this document writes the counter `keeperGen`, its name in the record. It is not the module's `Gen` (`sminos/hooks/mods/sheet.tsx`), which is one session's work in one process.
- **Role.** What a session is to a record: its **keeper**; a **predecessor** (its storage session once another keeps it, a former keeper, or the keeper of a record that fell back); or nothing.
- **Adoption.** The keeper change by which a successor becomes a record's keeper (§T3, N12).
- **The fence.** What refuses a session that is not a record's keeper at its current generation (N6).
- **The seam.** The keeper change seen from the conversation: what the old keeper accepted or handed to the engine before it, and what the new keeper may deliver after it (N7). An outcome **held at the seam** is pending and not deliverable until evidence says whether it landed.
- **Unsettled.** A fork that does not know yet whether it is a move's successor (N11).
- **The pointer.** `<sminos home>/sheet/.keepers/<session>`, sminos's own index from a keeper to its record (§T1).
- **The rig.** The continued session's probe rig, `spikes/protocol-probe/bg-move/` (a real engine in a terminal, a scripted model, an isolated home), on the branch named above until ticket 940 lands.
- **The set.** `sminos/types/sheet/`, the published contract MAWS pins as `test/fixtures/sheet/set/`.

## Verification

- This document: two adversarial reviews in one round, one on the design residue against the composite and one on the execution section's buildability with nothing but the document and the code; then one narrow re-check of the repair. It is the document's last review: the milestones' task reviews and the branch reviews check it from there.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed before M2 starts (M2's module orders M1's step). The doperpowers pull request is merged before M3 starts (M3 pins its merge commit). M3 is reviewed before M4, and M4 before M5 runs on its head.
- **The doperpowers branch** (M1 and M2): doperpowers:review-code at **high**, as the composite's Verification names it: a fault here loses the human's answer or delivers it twice. The lens: whether any ordering of a move, a put, a step of either session, a death and a resume delivers an applied outcome twice, to a conversation that is not the one continuing, or to nobody while a surface reads it as still to come; and whether a session that was never moved is treated differently than before.
- **The MAWS branch** (M3 to M5): doperpowers:review-code at **high**. M4 changes which session a class's floor is judged on for every sheet operation that crosses the endpoint, and C6.1 and C6.3 were reviewed at high for what crosses it; M3's launch rule decides which question tool a resumed session is given. The lens: whether a grant on the storage session alone admits anything, whether a keeper change can send a second push or change a count, and whether any surface can show an outcome as accepted and still to come when the record says it is not delivered.
- A fix made after either branch review is reviewed at the same rung, once, narrowly.

## Constraints on every milestone

**Before the first command, in every brief made from this document.** The machine an executor works on is kept clean, and a brief says so in its first lines, above the task: nothing is installed there, nothing is built there, and no test runner, Electron app, `mawsd`, hub, engine or `claude plugin test` is started there (the owner's rule). MAWS's tests, RED included, run only through `scripts/ci-gate.sh` on a pushed commit (a throwaway commit for RED). doperpowers' gates run through its ci-kit (`ci-gate` from the worktree) and its `ci / verdict`. The one program run in place is the set's generator (`sminos/tests/sheet-contract.gen.py`, write and `--check`) and the vectors' (`sminos/tests/sheet-vectors.gen.py`): each writes files and starts nothing. Everything that needs a Mac (an Electron e2e group, a measured bound, the rig, the live runs) goes to the second Mac.

**Binding inheritance.**

- The engine is unmodified (charter D-1). The tool reaches it through function hooks only, and no claim about the move is taken from the composite alone: each is one of "The engine's move, as measured" below, or is proven in M2's live check or M5's rig run.
- The composite's §3, "A conversation that moves", as marked: one record per conversation, never copied and never renamed, its storage identity (the directory, `state.session`, `.incarnation`) unchanged; only the keeper of the current generation delivers; a resumed predecessor gets no sheet of its own; surfaces, the endpoint and the daemon act on the keeper.
- X1: the set's next version adds fields and exits, no verdict and no value of a closed entry's `how`; a reader of an earlier version reads every record. X2: a session named to `put` or `show` resolves to the one record, and a result's `session` is the session asked. X5: no second reader of a record and no second path to the door; an attention item is named from the record's `session`. X6: the two cases of the start choice. X7: the input and the first line's grammar do not change.
- §3's one writer and §4.2's table. Every change to `state.json` is made by sminos's command under the record's lock, on the tool's order.
- Board ticket 711: nothing here puts text a model wrote into a user-role frame of MAWS's.
- Nothing in use changes. Each milestone's "Proves" says which existing suites show it.

**The repositories' rules.**

- **Both repositories are public.** No file, test, fixture, recording, document or commit message carries a path under a person's home, a machine's name, an account, a hostname or an installed software version. Fixtures use invented paths (`/Users/me/…`, `/scratch/…`) and invented ids.
- MAWS (`CLAUDE.md`): gates are `scripts/ci-gate.sh <worktree> --gates static,unit,probes` (class 1a); an e2e group is `--gates e2e:<group>`; a call naming no gates is refused. Every call takes `--class1a linux` until the dispatch brief says the pool serves class 1a again. Electron groups run on a Mac lane through the same script. The pinned set under `test/fixtures/sheet/set/` is never edited: it is copied again whole by `PROVENANCE.md`'s procedure. A recording committed under `spikes/protocol-probe/fixtures/` goes through the rig's own export, which rewrites paths to `/scratch/` and refuses a file that names a machine path.
- doperpowers (`sminos/CLAUDE.md` and the two beside it): every file of `sminos/types/sheet/` is written by `sminos/tests/sheet-contract.gen.py` and checked byte for byte; the plugin's version rises with any shipped change (`scripts/bump-version.sh --plugin sminos`; the `version-bump` gate); an id, name or file name read from a file is checked whole (`fullmatch`); a claim about the engine's behaviour says on which engine it was measured and gets a case in a live check (`sminos/tests/mods/live-sheet-check.py`); `sminos/hooks/smns-cleared.sh` stays bash with no Python and one write and rename per file; a new file under the sminos home is checked against the comment in `record_files` and `sminos/tests/test-older-cli.sh`. Work in a worktree under the repository's `.claude/worktrees/`, branch `question-sheet-c8`, from `origin/main`.
- **The live runs are on the second Mac**, from the working directory and under the host alias the dispatch brief names (neither is written here), with scratch homes under `/tmp`, removed at each run's end, and what is kept (run directories, logs, each run's spend) under `.local/share/question-sheet-c8/` of the account there. No credentials are copied between machines. A real model is reached only through the gateway that Mac runs on loopback, the model is Haiku, and the rig enforces the cap (N25).

**Edges.**

- *C6.4* (the set at version 2): met at the parent pin. No C9 work has published: doperpowers `main` holds the set at version 2 and no open pull request or branch raises it, so this child's version is **3**. If C9 publishes first, M1 is cut from its version, takes the next number and restates its mixes (X1).
- *Board ticket 940* (the continued session): M3, M4 and M5 start only when it is on master. M3 and M4 are written against its interfaces as built at `6c296befa` (below); the dispatch of M3 re-reads them on master and records what moved in Progress before any code. M1 and M2 do not wait for it.
- *The rig before ticket 940 lands.* M2's gate and nothing else needs the rig while it is not on master: it runs the rig unchanged, from a checkout of the branch that the dispatch brief supplies on the second Mac. What this child adds to the rig is committed in M5, on master's copy.

**Files shared with work in flight.** In doperpowers, the Task Board's work moves `sminos/.claude-plugin/plugin.json`'s version and has touched `sminos.py` (`cmd_retire`, `retire_member`, `cmd_remove`, `guide_text`), `sminos_daemon.py` (`sweep_threads`, `start_board_settle`) and `sminos_threads.py` (`ask_task`); none of it touches `sheet*.tsx`, `sminos_sheet*.py`, `types/sheet/`, `sweep_sheets`, `smns-cleared.sh`, `continued_in` or the record and SessionStart path. This child shares `sminos_daemon.py` with it by file only. No open pull request touches `sminos/`. Whichever lands second merges `main` and takes the next plugin version. In MAWS, ticket 940's branch holds `src/renderer/src/stores/sheet.ts` and `tools/sheet/`, which M3 changes after it lands; the Task Board's B7 changes the page server (`src/mawsd/sheet-page/`), which this child does not touch; C9 is not dispatched.

**The engine's move, as measured** (engine 2.1.333; `spikes/protocol-probe/findings-uxwave-940-bg-move.txt` by answer, and the sets under `fixtures/uxwave/bg-move/`).

- ← and `/background` each append one row to X's transcript, `{type: 'continued-in', timestamp, sessionId: X, continuedInSessionId: Y}`, within its last 64 KiB; no row with a `uuid` follows it, and no other command or invocation form tried writes one (answers 1, 3, 4, 8).
- After ← X's process stays up, parked: its registry record keeps `sessionId` X until the process ends. After `/background` it exits (answers 2, 3, 12).
- The row is on disk before Y's worker registers: 0.34 to 0.61 s after ← against 0.73 to 2.05 s; under `/background` the row was on disk while X was still registered in all four runs, and the worker's record came 224 to 337 ms after X's went (answers 2, 3).
- Y has no transcript until its first turn (answers 1, 4, 6). Y's rows carry `sessionKind: 'bg'`, and so do a `/fork` copy's (answers 1, 8): the mark does not tell a move from a `/fork`.
- Y's start is a `fork` that takes the sheet where X's did: in the `sheet` set Y's start receipt reads `"empty": "fork"` and Y made a record of its own (answer 14).
- A prompt a plugin submits in the parked process enters nowhere (answer 5). X's parked module still ran its steps: an answer given under X after ← was applied on X's record, sat pending and reached no transcript (answer 14).
- A background agent running at the move is resumed by Y's worker under the same agent id (answer 6).
- ← again after the return writes no row and changes nothing on disk (answer 10).
- `/background` sent over the stream-json wire, in both forms tried, is refused ("/background isn't available in this environment."): no row, no job, and the process stays (the set `stream-json-background`). A MAWS-run session is therefore not moved, and this child covers terminal sessions only.

**Facts of the code at the pins.**

- **The record's path is the stepping session's.** `record_dir(session)`, `lock_path(session)` and `staging_dir(session)` (`sminos_sheet.py`) are all keyed by the one session a verb names; `apply(state, data, event, now, session, …)` (`sminos_sheet_step.py`) uses `session` for the log's source (`src`). `put`, `show`, `remove`, `witness`, `log`, `probe` and `step` each take `--session`, and `resolve` maps a member or a prefix to one (`recorded` lists the directories under `sheet/`).
- **The step's events** are `EVENTS = ("start", "drain", "call", "settle", "landed", "reroute")`; a start's sources are `SOURCES`. A start makes a record, resets every pending outcome to the main conversation (`run_start`), and writes the receipt `.start-receipt.json` in the stepping session's staging (`RECEIPT`, `_start_count`). `ready` and `envelope` compose from every pending outcome of a recipient (`mine`).
- **The module** keeps one `Gen` per session in the process, orders steps with `sminos sheet step --session <gen.session>` (`step`), stats `inbox(gen.session)` on a five-second timer (`check`, `TICK_MS`), and reserves an envelope as a `Flight` in `deliver` and `take`, outside any lock. At a start it searches the transcript for envelopes that landed (`afterStart`, `searchLanded`, `landedSearchArgs`: one perl pass over the whole file) and only then opens its routes (`isStarted`). A search that fails lands nothing, and the outcomes go again.
- **The choice** is `chooseStart` (`sheet-model.tsx`), made at the process's first function hook `session.start`, whose input carries no source and no session id; the classic `SessionStart` carries `source`, `session_id` and `transcript_path`, and the engine does not order the two (`sheet.early` holds one that came first). `ChoiceReads.hasRecord` is one `$.fs.exists` of the session's own `state.json`; with no record and the setting off the choice starts no process.
- **sminos follows the same row for its threads.** `continued_in(session, fresh)` (`sminos.py`) reads the last 1 MiB of the transcript (`HANDOFF_REACH`) backward and stops at the first turn record, so it answers "" for a session resumed and worked in again; `hand_off` and `carry_hand_off` then move the thread, the alias and the session record to Y. Nothing else in the plugin reads the row, in Python or in a module. `transcript_path(session, fresh)` finds a transcript whatever became of its process; `session_running(session)` reads the engine's registry records, and a parked terminal's record still names X.
- **The door** tells the bridge of the session it was asked for (`nudge`: `<sminos home>/bridge/<session>.sock`, op `sheet`); the bridge's `sheet` op is not refused once the bridge knows the session moved (`bridge.tsx`, `sheetNudge`).
- **Cleanup is keyed by the directory's name.** `sweep_sheets` (`sminos_daemon.py`) skips a record whose session runs or whose transcript `transcript_path` still finds, and removes one whose transcript is confirmed gone once `state.json` is an hour old (`SHEET_QUIET_S`), or at once where a `/clear`'s note witnessed it (`_cleared_notes`, `_cleared_sheet`; the note and its witness are written by `sminos/hooks/smns-cleared.sh` for `sheet/<the session that ended>`). `remove_record` checks the same session's liveness under the lock. The daemon states its version nowhere: `daemon/run.lock` names its pid, and it restarts in place when the scripts beside it change (`own_code`, `restart_in_place`).
- **The published state schema is closed** (`additionalProperties: false` at the top and in every variant of an outcome, a closed entry and a verdict), with `v` the constant 1. **MAWS's reader is looser than the set**: `SheetStateSchema` and every shape under it are `z.looseObject` (`src/shared/sheet/model.ts`), so a field it does not know is taken, while an enum value it does not know fails the parse and the record reads `UNREADABLE.schema`; a record whose `session` is not its directory's name reads `UNREADABLE.session` (`readState`, `src/services/sheet/reader.ts`). `modelOf` (`src/shared/sheet/read.ts`) builds the model from named members only, keeps a closed entry's named fields only, and spreads a pending outcome whole.
- **MAWS keys a sheet by its storage session everywhere:** `SheetService`'s caches and `sheet.changed` (`src/services/sheet/service.ts`), the attention item (`sheetItemId`, `src/shared/attention/sheet-item.ts`), the tally's confirmed history (`SheetTally`, `sheet-counted.json`: storage session and question ids), the count's placement (`SheetCount.#place`), and the phone's parts (`SheetCards`, whose `event` matches `part.session` against `sheet.changed`'s `session`). The app session of a sheet is `sessionOf(storage session)`, which is `index.sessions.getByEngineId`. The endpoint's one resolver is `sheetPlacement(session, indexed, records)` (`src/endpoint/targets.ts`), which places a session as lane A only where sminos reports that session as a member, and `SheetStanding` (`sheet-standing.ts`) judges every floor on it. The door's client knows the exits 0, 2, 3 and 75 and reads any other as `failed` ("send again"); it takes a result only when its `session` is the session asked (`putLines`, `resultsOf`, `src/services/sheet/door.ts`).
- **The continued session as built** (its branch): one app session is kept and re-pointed, its `engine_session_id` becoming Y; `getByEngineId(X)` then answers the continued record, whose `continuedFrom` lists the earlier ids oldest first (`src/services/index/sessions.ts`); the renderer's `localSheets` and `selectSheetSessions` (`src/renderer/src/stores/sheet.ts`) order every record of an app session's chain, the current engine session's first, which was built for sminos 1.71.1's two records.

## Decisions settled at authoring

**The residue the dispatch named.**

- **N1 · A chain is built for, and proven on staged transcripts; the engine has not been seen to make one.** The record's counter and its list of former keepers (N5) hold any number of keeper changes, discovery reads the current keeper's transcript whatever generation it is (N2), and M1's and M2's suites prove X to Y to Z on transcripts they write. On the engine the one form recorded, ← again after the return, writes no row (answer 10), and Y is already in the background, so the two commands that write the row have nothing to move. Two forms are untried and M5 tries both on the rig: `/background` typed after the return, with the terminal a client of Y, and ← in a second terminal that resumed Y. If either writes a `continued-in` row in Y's transcript, the chain's clause runs live in the same sitting; if neither does, the chain is recorded as unreachable on that engine, with the two recordings. The set publishes the chain's fixture either way (N18): a reader must read the shape whether or not today's engine writes it.
- **N2 · Discovery reads the row itself, with a reader of its own.** `moved_to(path)` in `sminos_sheet.py` answers the last `continued-in` row of the transcript at `path`: a complete line that holds the bytes `"continued-in"`, parses as an object of `type` `continued-in` whose `sessionId` is the file's own session (the file's name) and whose `continuedInSessionId` is another engine session id, checked whole. It has no turn bound and no reach bound: the file is read backward in blocks until a row is found or its start is reached. Its source is the current keeper's transcript: the file `<keeper>.jsonl` beside the starting session's own transcript path, where the classic `SessionStart` gave one, else `sminos.transcript_path(keeper, fresh=True)`. `continued_in` is not used and not changed: its turn bound is what makes a resumed X "its own again" for threads, and the sheet needs the opposite (the composite's C8 section). The same rule decides the row for MAWS's summary (`src/engine-host/fs/summarize.ts` on ticket 940's branch counts a row only when its `sessionId` is the file's own and it names another id).
- **N3 · A resumed predecessor in MAWS gets what a launch without the proof has.** sminos serves today's tool only in an interactive terminal: in a MAWS-run process `chooseStart` answers `none` unless MAWS's proof names the session. So "today's tool" for a predecessor resumed in MAWS is whatever a launch without `MAWS_QUESTION_SHEET` has: before C7, the stored question tool decides (`maws` gives `ask`; "Default" gives the engine's built-in AskUserQuestion, drawn by U1's form); after C7 it is the engine's built-in for every stored value. M3 builds the one rule both need: a session that is a predecessor is launched without the proof, whatever its stored tool and whatever its record holds, and M2 makes sminos refuse the proof for one (N14). For C7's brief: its "Default means the sheet where the tool runs" needs this exception, and its acceptance a clause that a predecessor resumed in MAWS lists no `ask`, takes no sheet and asks through the built-in (last section).
- **N4 · An unresolved key stays pending, held in the record, and is never delivered blind.** At a keeper change every outcome pending for the main conversation is marked held (N7); a held outcome is in no envelope. The new keeper searches the history before the row for the held keys: found, the key lands; not found by a search that ran to its end, the hold is lifted and the key leaves by the next route; a search that failed or was cut leaves it held. The search is made again once after 30 s and at every later start of the keeper. **The visible outcome:** the answer reads accepted on every surface for as long as it is held (it is in `pending`), the terminal's `sminos sheet show` says so in words (§T5), a surface of this version adds one line under the receipt (N23), and the agent is told nothing of it. It was either read by the model before the move or is delivered once after it; it is never delivered twice, which is the fault the hold exists against. Converting a key held past some bound to *not delivered* was weighed and lost: the answer may well have landed, and "not delivered" would then be false.

**The record and the fence.**

- **N5 · The keeper is in the record; a pointer finds the record from its keeper.** `state.json` gains `keeper`, `keeperGen` and, from the second keeper change on, `formerKeepers` (§T1); a record that names none is its storage session's, at generation 0. A session that is not a record's storage session reaches it through a pointer, `sheet/.keepers/<session>`, one line naming the storage session, written under the lock before the state's replace and kept for the record's life. The record is the truth and the pointer an index: a pointer whose record does not name its session back, as keeper or former keeper, means nothing. This is also how a former keeper is remembered: Y, resumed after Z took over, finds its pointer, reads the record, and is a predecessor. The pointer is a file of sminos's own, one line of text so that `smns-cleared.sh` reads it in bash; MAWS never reads it, since its reader lists every record and learns the same from `state.json`. Scanning every record on each put addressed to a keeper was weighed and lost: after a move every surface addresses the keeper.
- **N6 · The fence is the step's, on the record's word, and binds a reservation through the view it was made from.** Every step is refused where the stepping session is not the record's keeper, and where the event's `keeperGen` is not the record's (§T3): a drain, a call, a settle and both receipts (`landed`, `reroute`) alike, with nothing changed. A view carries the `keeperGen` it was answered for. The module makes a reservation only from a view of the generation it last heard, and from its first refusal (`not-keeper`, `fell-back`) it is *fenced* for the life of the process in that session: reservations not yet handed to the engine are let go with no retry, no route reserves again, the timer's check and the band stop, and a call of the tool answers `Nothing done.` with §T6's reason. This is the reading of "every reservation is refused" this document builds, and it is listed for the composite's writer: the record cannot refuse a hand-over to the engine, which happens outside the lock and may already be made, so a reservation is refused by the module on the record's word, and what was handed at the seam is settled by N7. A step that would record each reservation before its hand-over was weighed and lost: it adds a process start to every delivery and a wait inside the prompt and result hooks, which C5 built to await nothing, and still cannot refuse a hand-over made an instant before the keeper change.
- **N7 · What the old keeper handed the engine is settled by evidence, and the record holds it until then.** Adoption marks every outcome pending for the main conversation with `seam: <the new keeperGen>`; `ready`, `envelope` and the view's wake time pass over a marked outcome. A start's answer for a keeper whose record holds marked outcomes carries where the evidence is (§T3: the predecessor's transcript and the byte offset of the row). The module searches that file up to that offset with its landing search, and orders `landed` for the keys found and `cleared` for the rest when the search ran to its end. This covers a parked X and an exited X alike: an envelope X handed before the row either landed in X before the row, where the search finds it (the model in Y holds it, since Y copies every conversation row of X), or entered nowhere (answer 5) and is found absent. Rows a resumed X wrote lie past the offset and are never read. An outcome owned by a subagent is not held: the step's existing `agents` rule moves it to the main conversation unless that agent runs in the adopter, which is §6's accepted exception as the composite keeps it across a move. The hold is in the record and not in the module's memory because a later process of the keeper must not deliver blind either.
- **N8 · A module before this version cannot be fenced, and adoption waits while one may be active.** A module runs the step from its own plugin root, so a process started before the update runs the earlier step, which checks nothing. Every sminos before the version M2 publishes is such a writer. Adoption learns of one from two facts read under the lock: the current keeper's start receipt lacks `fence` (written by this version's start, §T1), and `session_running(keeper)` is true. Both true, adoption waits (§T4's `waits`) and is tried again on N11's schedule; the fork goes on unsettled meanwhile. Under `/background` X has exited before Y starts, so nothing waits. After ← the parked terminal is X's process, so a session started before the update and moved by ← is adopted only when that terminal ends; until then it behaves as before this child, and if Y asks in the meantime the fallback holds. That is the cost of the update's first move and is said in the pull request. The wait is built unconditionally: answer 14 shows the parked module's delivery reaching no transcript, but whether its queued prompt can enter Y after the return is not recorded, and a duplicate answer is the fault this unit exists against.
- **N9 · An earlier daemon: adoption is refused while one runs.** Of the composite's two answers the first cannot be had: an earlier sweep judges by the directory's name, and every way to keep it off an adopted record changes the record's storage identity, which binds. So the daemon of this version writes `daemon/sheet.json` (§T1) at its loop's start and after each restart in place, and adoption waits while `daemon/run.lock` names a live process that the file does not name. The daemon restarts itself when its scripts change, so the wait is short. What this leaves: an earlier daemon started after an adoption judges the adopted record by X, and removes it once X's transcript is gone and the record is an hour quiet. That needs a daemon run from an older checkout on a machine whose sessions run the newer plugin; it is logged in `docs/doperpowers/TECH-DEBT.md` and listed for the composite's writer, whose text says "while it can run".

**Discovery, adoption and the fallback.**

- **N10 · Only a start that could be a successor looks, and only a fork waits.** The choice asks for a move (§T4: `--move` on the probe it makes, or a probe where it would make none) when all of these hold: the process is interactive and carries no proof of MAWS's; the start's source is `fork` or `resume`; and some other session that has a record directory has its transcript beside this session's (`near`: two `$.fs.list` calls and no process, so a start with nothing to find still starts none). The probe answers a move only for a session that has no role on a record and whose own record, if it has one, N12 would let it leave. The source is the classic `SessionStart`'s: where it has not come when the choice is made, the choice waits at most 250 ms for it and then takes the start for a fork's. A `fork` waits up to 3 s for the row (`MOVE_WAIT_MS`, polled every 100 ms inside the one `probe` process); a `resume` looks once. In the recordings the row precedes Y's worker by at least 0.12 s, so the wait is a margin and not a cost: what pays it in full is a `/fork` or a copy of a session that holds a sheet, once, at its start. `sessionKind: 'bg'` bounds nothing, since a `/fork` copy carries it and a successor has no transcript at its start.
- **N11 · A fork that found no row stays unsettled for a bounded time.** A fork that asked for a move and adopted none goes on down the choice's table and starts as any fork does. The module then asks again 5, 15 and 60 s after the choice (`sminos sheet probe --move`, no wait); past those, every 60 s, and only while the last answer was `waits`. When the schedule ends the fork is settled as no move for the life of the process. A pass that answers `adoptable` orders the start again, which adopts (N12); one that answers `asked` or `today` orders the fallback (N13). Every later start of the session looks once, by N10, so a successor whose first process died before it adopted adopts at its resume.
- **N12 · Adoption is a start, decided under the record's lock and then the adopter's.** A `start` step of a session that is no keeper, whose source is `fork` or `resume`, and whose own record is absent or empty with nothing staged, looks for a move before it starts on a record of its own, and only where its event asks (`start.move`, §T3). It adopts when, read under the two locks in that order (the record's, then the adopter's; no path takes them in the other order): the record has no fallback; the last row of its current keeper's transcript names the adopter (`moved_to`, read again there); the adopter's own record is absent, or holds no question, no pending outcome, no closed entry, no unapplied line and nothing owed to the log, with no call staged; no earlier module may be active (N8); and no earlier daemon runs (N9). The transition is §T3's. The adopter's own empty record and staging are detached and deleted in the same critical section, before the pointer is written and the state replaced, so a death at any point leaves either no adoption or a whole one, and the next start decides again. An adoption whose answer was lost is the same start ordered again: the adopter is then the keeper and the start is an ordinary one. A late adoption tells the conversation with the start's context as a notice on its next route, since its `SessionStart` returned long before (§5.5).
- **N13 · The fallback is written by the successor's own module, on evidence its start left on disk.** A fork's choice of today's tool, made after it asked for a move, writes `sheet/.today/<session>` before it returns (§T1); that is "the evidence that start wrote". A fork with no record near it writes nothing: there is nothing it could fall back from. The step's `fallback` event (§T3), ordered by the successor's module at a pass of N11 or at a later start, finds the pair itself and decides from disk alone: the successor's own record holds a question, a closed entry, a pending outcome or a staged call (why `asked`), or `.today/<session>` exists (why `today`); with neither it changes nothing and says so. So the fallback is never inferred from an absent record, and a successor that ran under an earlier sminos, which writes no evidence, withdraws nothing: it adopts at its next start under this version, or falls back then if it has asked. When the successor asks while adoption waits, its module orders the fallback right after the call's step. The fallback does not wait for an earlier module: it only closes questions and marks outcomes, and an earlier step that drains afterwards gives a late line its `closed` verdict. The door does not write a fallback: it would add a transcript read to puts for a case that needs the row to come later than every recording shows.
- **N14 · The choice gains two rows, and a predecessor is asked first.** `hasRecord` becomes "the session has a record or a pointer". Where it holds, the probe says the session's role (§T4), and a predecessor's row stands above MAWS's proof: in an interactive terminal it takes today's tool, elsewhere `none`, and no later row is read. The move's row stands after the interactive row and before the drain rule: `adoptable` is the sheet, whatever the setting and the surfaces say, as the drain rule is; `waits` goes on down the table, unsettled; `asked` and `today` go on down the table, and the module orders the fallback once the choice is made. A keeper's rows are today's, read of the record it keeps.

**The door and the cleanup.**

- **N15 · Every sheet verb resolves the session it is given to a record and a role.** `put`, `show`, `answer`, `dismiss`, `retract`, `remove`, `witness`, `log`, `probe` and `step` resolve through one function (§T5), and a prefix resolves over the pointers as over the directories, so the band's `sminos sheet show <first 8>` works for a keeper. A put lands in the one record whatever role its address has, under the storage session's lock, and tells the keeper's bridge. Under the fallback it is refused with exit **5**, which no sheet verb uses (4 is `sminos.EXIT_UNKNOWN`, which `resolve` already returns). `answer`, `dismiss` and `retract` refuse a session that has any role on the record, so an agent in Y cannot answer the sheet Y keeps by addressing it as X.
- **N16 · A record is removed on its keeper's account.** The sweep, a `/clear`'s removal and `sminos sheet remove` judge liveness, the transcript and a `/clear`'s note of the record's keeper, under the lock, and remove the pointers and both stagings with the record. `smns-cleared.sh` witnesses the record the ending session keeps, through its pointer. A `/clear` in a resumed X writes a note that names X, and the daemon of this version ignores a note whose session is not the record's keeper. The staging and the start receipt stay the stepping session's, so a `/clear`'s witness of an adopted record binds the keeper's start count.
- **N17 · The log's source keeps the storage session; its writer is the keeper.** `apply` is given the storage session for `src`, so `sheet:<X>:<id>` is one identity across the move, as the composite's §11 and MAWS's item need. The projection places a new question in the keeper's project (`held_member` of the keeper) and appends under the keeper's writer; a question already placed keeps its destination, and its closing event carries the alias its question carried (sminos's hand-off gives Y X's alias, and the projection reads the question's own event under every session of the record).

**The set.**

- **N18 · Version 3 adds members and one exit, and every record stays readable to every earlier reader.** §T2 is the exact effect. The record's `v` stays 1: MAWS's reader at the earlier pins refuses any other, and takes a member it does not know. The fallback's reason is a member of the withdrawn entry and not a value of `how`; an outcome that is not delivered stays in `pending` with a member and takes no new state. To a reader of an earlier version, then: a keeper is unknown and the record is its storage session's; an outcome not delivered reads accepted; a withdrawn question reads withdrawn with no reason. Each of these is true as far as it goes, and none says "delivered" of what was not. Moving a not-delivered outcome out of `pending` was weighed and lost: every earlier reader would then read it delivered. In every fixture `case.json`'s `session` stays the record's storage session, so a walker of an earlier pin finds `before/sheet/<session>/` as it does today, and the stepping session, where it is another, is the new member `as`.

**MAWS.**

- **N19 · The model carries the keeper, and one function resolves an address.** `SheetModel` gains `keeper` (the record's, or its `session` where it names none), `keeperGen`, `formerKeepers` and `fallback`; a pending outcome's `seam` and `notDelivered` already pass through `modelOf`, and a withdrawn entry's `reason` is added to the fields it keeps. `SheetSummary` gains `keeper`. `SheetService.resolve(session)` answers the record a session has a role on (§T7), from the inventory the service already holds, and every member that takes a session resolves first; its caches, `sheet.changed` and the attention item stay keyed by the storage session, as X5 binds. The sent states' enum does not change: a key that is pending reads `accepted` there as before, and a surface reads *not delivered* and *held* from the outcome.
- **N20 · A sheet's app session is its keeper's.** The summary's `appSessionId` is `sessionOf(keeper)`, else `sessionOf(storage session)`. Under ticket 940 both answer the one re-pointed app session, so the item, the in-app notice's key and the tab do not move; naming the keeper first keeps the sheet on the continuing session where the two ever differ (a continuation the index holds apart). The renderer's selection prefers the record whose keeper is the app session's engine id, then the chain's records as ticket 940 orders them, which still serves two records (the fallback, and a sminos before this child). The page's `/s/<session>` and the overview's link take the keeper; an address naming the storage session or a former keeper resolves to the same sheet.
- **N21 · The endpoint judges the keeper, and the count follows the record.** The spine's answer to `sheet.session` gains the record's storage session and keeper; `sheetPlacement` places the keeper, and every floor (`SheetStanding`, at admission and again at hand-over) is judged on it, so a grant on X alone admits nothing once Y keeps the record, and a native client's `view` or `converse` on Y admits what it did. The count's listing is the keeper's; a keeper change is told as the tally already tells a move between listings (its legs), and because its confirmed history is keyed by the storage session and the question ids, nothing reads as fresh and no push is sent. `SheetCards` works a part when a `sheet.changed` names its session as the record's storage session or as its keeper. A remote row for a terminal session's item is the keeper's.
- **N22 · A launch asks the session's role before its sheet.** `readStatus` answers a fourth status for a predecessor, and `sheetOverride` and the launch's setup give such a session no `MAWS_QUESTION_SHEET` (N3). What `engine.sheetOwed` tells the host leaves out an outcome that is held or not delivered, so MAWS rings for neither.
- **N23 · Three sentences are new on a card, proposed here and the owner's to change.** A question withdrawn by the fallback: "Withdrawn: the conversation moved to another session." An accepted answer not delivered: "Not delivered: the conversation moved on before this answer reached it." An answer held at the seam, under its receipt: "Accepted before the session moved. It is delivered once it is known not to have arrived already." They go to the composite's writer with the pictures M3 produces; M3 builds them as written.

**The order, the cap, and what proves what.**

- **N24 · sminos lands first, because MAWS pins the set from a merge commit, and its pull request is gated by a real move.** M1 and M2 are one pull request. Before it merges, the rig is run unchanged on the second Mac against the pull request's head, with its two sheet scenarios (`sheet`, `sheet-slash`): the run directory must show one record under X naming Y its keeper, no directory of Y's, and the answer given under X in Y's transcript once. The merge is not unsafe for MAWS at the earlier pin (§T8). If M5 finds a defect in sminos, a second pull request there fixes it and M5 runs again on its merge commit; a defect in the published shapes needs the composite's writer and version 4, which is why §T1 and §T2 are fixed here.
- **N25 · The cap is US$0.25 for all of this child's live runs together, on Haiku.** It covers the two things that reach a real model: the `move` case of sminos's live check (M2) and the MAWS live rig (M5), each a handful of short turns. The rig's own runs use its scripted model and spend nothing. The live rig's guard holds the cap as in C6.4 (`SHEET_LIVE_BUDGET`, given what is left and stopping at 85%); the live check's spend is read from the gateway's log and written in Progress. The dispatcher may set another figure in the brief.
- **N26 · The rig shows the move; staged transcripts show what the rig cannot make happen on demand.** Each clause names where it is proven (the table below). Three are proven only in the suites, on transcripts and records the tests write, because no key or command makes the engine produce them: a search cut short, a successor that starts before its row, and a chain where the engine makes none. That is listed for the composite's writer, whose acceptance says "in the rig" of all of them.

## Interfaces and Dependencies

### §T1 · The record's new members, and the files beside it (M1 publishes; M2 and M3 read)

`state.json`, `v` still 1. Every member is optional and absent from a record no move has touched.

| member | where | rule |
|---|---|---|
| `keeper` | top level | an engine session id: the session that keeps the record. Present only with `keeperGen` |
| `keeperGen` | top level | an integer from 1, raised by one at each keeper change. A record with no `keeper` is at generation 0 |
| `formerKeepers` | top level | the keepers of generations 1 to `keeperGen` − 1, oldest first; present only from `keeperGen` 2 |
| `fallback` | top level | `{successor, at, why}`: the session the conversation moved on to, the time, and `asked` or `today`. Once present it never changes, and the record has no deliverer |
| `seam` | a pending outcome | an integer from 1: held since the keeper change of that generation (N7). Removed by `cleared`; the outcome leaves `pending` by `landed` as any does |
| `notDelivered` | a pending outcome | `{at, successor}`: written by the fallback. The outcome stays in `pending` and is never in an envelope |
| `reason` | a closed entry whose `how` is `withdrawn` | a string; the fallback writes `moved` |

Beside the records, sminos's own and no reader's:

- `<sminos home>/sheet/.keepers/<session>`: one line, the storage session's id and a newline. Mode 0600 in a 0700 directory. Written at adoption, never rewritten, removed with its record.
- `<sminos home>/sheet/.today/<session>`: written by a fork's choice of today's tool (N13); its existence is the evidence, whatever it holds. Removed by the sweep once its session's transcript is confirmed gone.
- `.start-receipt.json` in a session's staging gains `"fence": 1`, written by every start of this version.
- `<sminos home>/daemon/sheet.json`: `{"pid": <the daemon's pid>, "keepers": 1}`, written by the daemon at its loop's start and after each restart in place.

### §T2 · The set at version 3 (M1)

`MANIFEST.json`'s `version` is 3. Against version 2:

- **`schema/state.schema.json`:** §T1's four top-level members, the two members of each outcome variant, and `reason` on the withdrawn variant of a closed entry, each optional, each in the set's keywords. `required` does not move. `fallback`'s `why` is an `enum` of `asked` and `today`; it stands inside a member that earlier readers do not read.
- **`schema/show.schema.json`:** `keeper`, `keeperGen`, `formerKeepers` and `fallback` at the top, optional; the outcome's and the closed entry's members follow the state's. `session` stays the record's storage session.
- **`README.md`:** its table of files is unchanged; "Readings fixed with the set" gains four entries: *a record's keeper* (what `keeper`, `keeperGen` and `formerKeepers` mean, that a record naming none is its storage session's, that a record's directory and `session` never change, and what a reader of an earlier version makes of each new member, as N18 words it); *an address* (a session named to `put` or `show` may be the storage session, the keeper or a former keeper, and a result's `session` is the session asked); *the door's exits* (0, 1, 2, 3, 75 as they are, and 5: the record fell back, nothing appended, one JSON object on standard output, §T5); and *what a mix does* (§T8's table). "A record's own file" gains the sentence that `sheet/` may hold directories of the writer's own whose names begin with a dot, which a reader does not read.
- **`fixtures/`:** six new cases, each `before/`, `after/`, `show.before.json`, `show.after.json` and `case.json`, whose `session` is the record's storage session and which gains the optional member `as`, the stepping session where it is another:
  - `keeper-adopted`: a start by a successor on a record with one open question and one pending answer; after: `keeper`, `keeperGen` 1, the answer marked `seam`, the pointer.
  - `keeper-chain`: the same from `keeperGen` 1 to 2, with `formerKeepers`.
  - `seam-cleared` and `seam-landed`: the two ways a held outcome is settled.
  - `fallback-asked`: an open question withdrawn with its reason, a pending answer marked `notDelivered`, a queued answer applied first and marked with it.
  - `refused-not-keeper`: a drain by the storage session on an adopted record; `after/` equals `before/`.
- **Unchanged, byte for byte:** every other file, the inbox line's, the delivery's, the tool input's and both surfaces' schemas, the grammar, every example and every existing fixture. M1's test holds this as C6.4's does for version 2: the paths whose hash differs from version 2's manifest are exactly `README.md`, `schema/state.schema.json` and `schema/show.schema.json`, with the six directories new (the version-2 manifest is kept beside the test as `sminos/tests/sheet-set-v2.MANIFEST.json`).

### §T3 · The step (M1)

**Resolution.** `sminos sheet step --session <S>` resolves S (§T5) before anything else. The record's lock is the storage session's. The staging is S's.

**The fence.** An event may carry `keeperGen`, an integer from 0: the generation of the view its module holds. A step is refused, with nothing read through and nothing written, as

    {"ok": false, "code": "not-keeper", "error": "…", "keeper": "<session>", "keeperGen": <n>}
    {"ok": false, "code": "fell-back", "error": "…", "successor": "<session>"}

the first where S is a predecessor of a record that has a keeper, or where the event's `keeperGen` is not the record's; the second where S's record has a fallback. An event with no `keeperGen` (a process's first step, a shell's) is checked by the session alone. `apply` is given the storage session.

**A start that adopts** (N12). A start looks for a move only where its event carries `"move": true` in `start`, which this version's module sets on a `fork` and a `resume`; a shell's start and an earlier module's never adopt. The transition, in one replace: `keeper` is S, `keeperGen` rises by one, the keeper before joins `formerKeepers` where it is not the storage session; every outcome pending for the main conversation gains `seam`; an outcome owned by a subagent follows the step's `agents` rule with the adopter's running agents; `calls` is emptied; the inbox is drained as in any step. It does not reset the recipients as `run_start` does, does not touch `import`, `nextId` or the log's destinations, and says no fork line. Its effects are a start's, with

    "start": { "empty": null, "before": […], "beforeCount": n, "imported": [],
               "adopted": { "record": "<storage session>", "from": "<the keeper before>", "keeperGen": n },
               "seam": { "transcript": "<absolute path>", "end": <byte offset of the row's line>, "keys": […], "count": n } }

`seam` is present on every start of a keeper whose record holds outcomes marked with its generation (`keys` the first 200, `count` all of them); `adopted` only on the start that adopted. Its context (`context`) lists the record's questions with the head `[sheet v1] Your question sheet, after this conversation moved to a new session.`

**Two events more.** `EVENTS` gains `cleared` and `fallback`.

- `{"event": "cleared", "keys": […]}`: by the keeper; removes `seam` from each named pending outcome whose mark is the current generation. Its answer is a step's.
- `{"event": "fallback"}`: by a session that is no keeper. The shell finds the record whose current keeper's last row names S, as a start does, and decides by N13. Under the record's lock it drains, closes every open question as `withdrawn` with `reason: "moved"` (each owed its closing in the log), marks every pending outcome `notDelivered`, and writes `fallback`. Its answer is `{"ok": true, "fallback": {"record", "why", "withdrew": [ids], "notDelivered": [keys]}}`, the same again where the record already fell back to S, and `{"ok": false, "code": "no-move" | "no-evidence" | "kept", …}` where there is no row, no evidence, or S is the keeper.

**The view** gains `record` (the storage session), `keeperGen`, and `held: true` on each pending entry that is marked; `ready` and `mainAcceptedAt` leave out an outcome that is marked or not delivered.

### §T4 · Discovery (M1)

In `sminos_sheet.py`:

    moved_to(path) -> {"to": "<session>", "at": <byte offset of the row's line>} | None          # N2
    find_move(session, transcript="") -> {"record", "keeper", "keeperGen", "at", "path"} | None

`find_move` looks at each record under `sheet/` that has no fallback and whose current keeper is not `session`, and answers the one whose keeper's transcript ends in a row naming `session`. With `transcript` given it reads only keepers whose transcript is beside it.

`sminos sheet probe --session <S> [--move [--wait <ms>] [--transcript <path>]]` gains, in its output:

- `role`: `keeper`, `predecessor` or absent, with `record` (the storage session) and, for a predecessor, `keeper` or `successor`. `record`, `open`, `pending` and `queued` are then read of that record.
- `move`, only with `--move`: `null`, or `{record, keeper, keeperGen, state, why?}` where `state` is `adoptable`; `waits` (`why`: `an earlier module runs <keeper's first 8>` or `an earlier sminos daemon runs`); `asked`; or `today`. It is read without the locks; the start step decides.

### §T5 · The door, the reader and the cleanup (M1)

    resolve_record(session) -> {"storage", "role", "keeper", "keeperGen", "fallback"} | None

by the pointer first (verified against the record it names), then the session's own directory. `role` is `keeper` or `predecessor`.

- **`put`**: appends under the storage session's lock, tells the keeper's bridge, prints `{session: <the session asked>, results}` as today. Where the record fell back: exit 5, nothing appended, standard output `{"session": "<asked>", "fallback": {"successor": "<session>", "why": "asked" | "today"}}`, and one line on standard error, `sheet put: <asked>'s conversation moved on to <successor>; its sheet takes no more answers`.
- **`show`**: the record, whatever role the address has; `--json` carries §T2's members; the plain print marks a held outcome (`accepted, delivery before the move not confirmed: q1`) and a not-delivered one (`accepted, not delivered (the conversation moved on): q1`), and says `kept by <keeper>` under the first line where the address is not the keeper's.
- **`remove`, the sweep and a `/clear`**: N16. `sweep_sheets` asks `session_running`, the `/clear` notes, `transcript_path` and `transcript_confirmed_gone` of the keeper, and `remove_record` checks the keeper's liveness under the lock.
- **`witness`**: the identity of the record S keeps, with S's start count.

### §T6 · The module (M2)

- **The choice** (`chooseStart`, `ChoiceReads`): `hasRecord` is "a record or a pointer"; `ChoiceReads` gains `source` (the classic `SessionStart`'s, or undefined) and `near` (whether another record's session has its transcript beside this one's, read from the classic `SessionStart`'s `transcript_path`, else `$.session.info()`'s); its `probe` takes whether to ask for a move, and `Probe` gains `role` and `move` (§T4). Its reasons are exact strings, since the live check and M5 tell the cases apart by them:

  | choice | `why` |
  |---|---|
  | `today` or `none` | `this conversation's sheet is kept by <keeper's first 8>` |
  | `today` or `none` | `this conversation moved on to <successor's first 8>` |
  | `sheet` (terminal) | `a moved conversation's sheet is adopted` |

  and one debug line more where a move was found and not adopted: `sheet: a move from <keeper's first 8> is not adopted yet: <why>`.
- **Kept state** (`SheetKept`, `sminos/types/sminos.d.ts`): `record?` (the storage session of the record the session keeps), `keeperGen?`, and `move?: 'unsettled' | 'none' | 'fenced'`; `shape` stays 1 (a module before this one ignores what it does not know).
- **Paths.** The inbox the timer stats and the record a call's result names are the kept `record`'s; the staging stays the module's own session's. Every event carries `keeperGen` once a view gave one.
- **Fenced** (N6): a call's result is `Nothing done.\nNot done: this conversation's question sheet is kept by the session that continues it; a question asked here reaches nobody.`
- **The seam** (N7): `landedSearchArgs(path, only, end?)` stops reading at `end`; after a start whose effects carry `seam` the module searches, orders `landed` and `cleared`, and orders the start again while `count` is past the keys it was given, as `afterStart` does today for `before`.
- **The schedule** (N11): `MOVE_WAIT_MS = 3_000`, `MOVE_RETRY_MS = [5_000, 15_000, 60_000]`, `MOVE_HELD_MS = 60_000`, `SEAM_RETRY_MS = 30_000`. The passes run in a process whatever its choice, from the function hook that made it.

### §T7 · MAWS (M3 and M4)

In `src/shared/sheet/model.ts`, each loose and optional where §T1 is: `SheetModel.keeper: string`, `keeperGen: number`, `formerKeepers?: string[]`, `fallback?: {successor, at, why}`; an outcome's `seam?` and `notDelivered?`; a withdrawn entry's `reason?`; `SheetSummary.keeper: string`. In `src/services/sheet/service.ts`:

    resolve(session: string): { storage: string; keeper: string; role: 'keeper' | 'predecessor' } | null

and `SheetRecordRead` gains `{ status: 'predecessor'; keeper: string }`. On the wire (`src/shared/ipc/schema/sheet.ts`): `sheet.changed`'s summary and `sheet.read`'s model carry the members above; `sheet.session`'s output gains `record: { storage, keeper } | null`. `WIRE_MINOR` rises by one, to the next free number at M3's dispatch. The door's client reads exit 5 as `{ ok: false, why: 'refused', message }` with the message the door printed, so `SheetPutResult`'s `why` does not change.

### §T8 · What each mix does (M1 publishes it; M2, M3 and M5 observe it)

| sminos's module and step | sminos's door and daemon | MAWS's reader | a moved session's sheet |
|---|---|---|---|
| before M2, both sessions | any | any | as today: the question stays on X's record, and Y's sheet starts empty |
| before M2 in X's process, this version in Y's | this version | any | `/background`: Y adopts at its start. ←: adoption waits while X's terminal lives (N8) |
| this version | an earlier daemon running | any | adoption waits until that daemon restarts (N9) |
| this version | an earlier door (a command configured by hand) | any | a put addressed to X is appended to the one record and the keeper finds it at its next tick, with no verdict to the caller; one addressed to Y is refused `no sheet`; after a fallback its line stays queued and is never applied |
| this version | this version | before M3 | the record reads as X's sheet under X's address; a put addressed to X reaches Y; an outcome not delivered reads accepted; a refused put (exit 5) reads "send again" |
| this version | this version | this version | the acceptance |

A session that was never moved does in every row what it does today.

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves. "Rig" is M5's run of the rig; "staged" is a suite on transcripts and records it writes (N26).

| clause | what it says | proven in |
|---|---|---|
| H1 | after ← and after `/background`: one record, under X's directory, its `session` and `.incarnation` as before, naming Y its keeper at `keeperGen` 1, and no directory of Y's | M1 (staged); M2's gate; rig |
| H2 | `sminos sheet show` under Y's address and under X's lists the same q1, its id, verdicts, closed entries and reference bodies unchanged; Y's start context lists q1 as a resume's does | M1; M2; rig |
| H3 | an answer given under X's address, and in a second run under Y's, is in Y's transcript once, as an envelope carrying its key, and in no other; nothing stays pending; a line put just after it ends the same way | M2's gate; rig |
| H4 | after ←, X's parked module, holding a view from before the keeper change, has its step and its receipt refused, makes no reservation, and hands the engine nothing | M1 (the step); M2 (the module); rig (X's debug log) |
| H5 | an envelope X handed the engine at the seam is not sent again by Y | M2 (staged: landed before the row; entered nowhere); rig (a tool running at the move) |
| H6 | with a module of the version before active on the record, adoption waits, and proceeds once it is gone | M1; M2; rig |
| H7 | with the search of X's history made to fail, a key reads held and is not delivered; cut short, the same; a row a resumed X wrote after the seam settles nothing | M2 (staged, all three); rig (the search made to fail) |
| H8 | an answer to a background subagent that goes on in Y reaches that subagent | M2 (staged); rig |
| H9 | X resumed takes today's tool and no record is made for it; a put addressed to X lands in the one record and reaches Y, the keeper still Y | M1; M2; rig |
| H10 | an answer put with the nudge dropped is delivered by Y's own check; one put while Y is stopped is accepted at Y's start, starts no idle turn, and is delivered once on the first route | M2; rig |
| H11 | with X's process gone and X's transcript deleted, the sweep leaves the record Y keeps; `sminos sheet remove` naming X, a `/clear` in a resumed X and its delayed removal leave it while Y runs; a `/clear` in Y closes it | M1; rig |
| H12 | while a daemon of the version before runs, adoption is refused | M1; rig |
| H13 | the app shows the sheet under the session that continues; the count stays the same through the move, the item keeps its id, and no second notice is sent | M3 (`e2e:lane-a`, a staged move); M5 (live) |
| H14 | on the phone the count stays the same, no second push is sent, the card stays live for a change made after the move, and the keeper change is told under both listings | M4; M5 (live) |
| H15 | a grant held on X alone admits nothing of the sheet, by a read or by a put; a native client granted `view` or `converse` on Y keeps what that grant admits | M4; M5 (live) |
| H16 | a question Y asks after the move is logged in Y's project, and q1's closing event goes where its question went | M1; rig |
| H17 | the fallback, with Y having taken today's tool and with Y having asked: q1 reads withdrawn with its reason, an accepted answer reads not delivered on every surface and still does after X is resumed, a later put is refused naming Y and the surface says so; with no evidence written nothing is withdrawn | M1; M2; M3 (the surfaces); rig |
| H18 | a `/fork` of a session with a question open starts empty and leaves its parent's record and keeper as they were; a startup waits for no row, and a resume looks once | M2; rig (the `forks` scenario, with a question open) |
| H19 | a chain: one record with the latest keeper; an answer under X's, Y's or Z's address reaches Z once; a resumed Y is a predecessor | M1 and M2 (staged); rig only if N1's forms make a row; which the engine does is recorded |
| H20 | the set is at version 3 with §T2's changes and no other, and MAWS's pin names M2's merge commit; no record of it reads as unreadable to MAWS's reader before M3; each row of §T8 is observed | M1; M3 (the pin's commit green on its own); M5 |
| H21 | `/background` over the wire moves no MAWS-run session: the verdict and its recording | "The engine's move, as measured"; the set `stream-json-background`, on master with ticket 940; M5 holds the set to it |
| H22 | nothing in use changes for a session that was never moved | every milestone's existing suites; M5 |

## Plan of Work

M1 and M2 are in doperpowers, one pull request, and end merged. M3, M4 and M5 are in MAWS, on this branch after ticket 940, and end in one pull request.

### M1 — sminos: the keeper in the record, the step's fence, the door, the cleanup, the set at version 3

**At its end.** The command can hold a moved conversation's sheet with no module's help: a start given a successor's session adopts the predecessor's record under N12's conditions; every step of a session that is not the keeper is refused; `put` and `show` resolve any role's address and the door refuses a record that fell back; the sweep, `remove` and a `/clear` act on the keeper; the projection writes under the keeper; and the set is at version 3. Nothing calls any of it yet for a real session: the module is M2's.

**Touches.** `sminos/tests/sheet-contract.gen.py` and what it writes under `sminos/types/sheet/`; `sminos/tests/test_sheet_contract.py` and `sminos/tests/sheet-set-v2.MANIFEST.json` (new); `sminos/tests/sheet-vectors.gen.py` and its vectors; `sminos/skills/sminos/scripts/sminos_sheet.py` (`resolve_record`, `moved_to`, `find_move`, the step's shell, `probe`, `append`, `nudge`, `told`, `model`, `text`, `project_log`, `remove_record`, `recorded`, `resolve`, `cmd_sheet`, the `_own` check) and `sminos_sheet_step.py` (`EVENTS`, `apply`, the adoption, `cleared`, the fallback, `mine`, `ready`, `view`, `context`); `sminos_daemon.py` (`sweep_sheets`, `_cleared_sheet`, the marker); `sminos/hooks/smns-cleared.sh`; the suites beside them (`test_sheet_step.py`, `test_sheet_log.py`, and a new `test_sheet_moved.py` at the end of the third suite part); every statement this makes false in `sminos/CLAUDE.md`, the scripts' `CLAUDE.md`, the module docstrings (which are `sminos help`) and the skill's references, found by search; `docs/doperpowers/TECH-DEBT.md` (N9's residue; the earlier door's queued line after a fallback). The plugin's version, raised once for the pull request.

**Interfaces.** Exposes §T1 to §T5 and §T8. Consumes nothing.

**Decisions.**

- N2, N5, N6 (the step's half), N7 (the record's half), N8, N9, N12, N13 (the step's half), N15 to N18.
- The generator and the vectors' generator are edited first and their files regenerated; no file of the set is edited by hand. Every `after/` and `show.*.json` is written by hand from §T1 and §T3, never computed by the step.
- The event list, the roles and the transitions are fixed before any code: one table in `sminos_sheet_step.py`'s docstring with a row for each of (role: keeper, predecessor, none) × (event: start, drain, call, settle, landed, reroute, cleared, fallback) × (record: no keeper, kept, fell back), each cell the transition or the refusal's code, and the vectors hold every cell. The linearization point of each transition is the replace of `state.json` under the storage session's lock; the pointer's write precedes it and means nothing without it.
- A step's two locks are taken only by a start that may adopt and by a removal, always the storage session's first. The discovery runs before either lock and is read again under them.
- `moved_to` reads backward in blocks and decodes only lines that hold the row's tag; a transcript that cannot be read answers "not read", which is not "no row": adoption does not happen, and the probe's `move` is `null` with a debug line.
- The adopter's liveness is not checked: a start is ordered only by its own process.
- The pointer directory, `.today/` and `daemon/sheet.json` are checked against `record_files`' comment and `test-older-cli.sh`: an earlier copy on the machine must not take one for a record or a session.
- `sminos help` gains what a person needs (an address may be the continuing session's; exit 5) and nothing of the fence.

**Does not touch.** The apply table's rows for a line (§4.2), the inbox line, the envelope and its block, the tool's input, the surfaces' registrations and `suiting`, `reach_facts`, today's tool; `continued_in`, `hand_off` and the thread records; the setting's default; any module.

**Proves.** H1, H2, H4 (the step), H6 (the condition), H9 (the door), H11, H12, H16, H17 (the record), H19 (staged), H20 (its half), H22 (its half). Behaviours its tests pin, beyond those:

- every cell of the transition table, by vector;
- `moved_to`: the last row wins; a row whose `sessionId` is not the file's, whose successor is the file's own session or no session id, or that is cut by the file's end, is no row; turns after the row change nothing; a row 5 MiB from the end is found;
- adoption under each failing condition changes nothing and leaves no pointer; a death after the adopter's record is detached, after the pointer, and after the replace each leaves a state the next start completes or redoes (the test kills the step at each point);
- the adopter's start ordered twice at once: one adopts, and the other is an ordinary start of the keeper;
- the adopter's own record with one question, one closed entry, one staged call, or one unapplied line is each "has asked";
- a put under X's, Y's and a former keeper's address appends to the one inbox and its result names the address asked; the keeper's bridge is the one told;
- after the fallback: exit 5 with the object, nothing appended; `show` prints the three words of §T5; a second `fallback` answers the same;
- the sweep with X not running and X's transcript confirmed gone leaves a record whose keeper's transcript stands; with the keeper's gone and the record an hour old, removes it with its pointers and both stagings; a note naming X does not remove a record Y keeps; a note witnessed through Y's pointer does;
- the projection after a move: `src` names X; the writer is Y; a question placed before the move closes in its own project;
- §T2's unchanged list, by hash; the six fixtures validate against the schemas, and each of their records, with the new members taken out, validates against version 2's state schema: version 3 only adds.

**Gate.** doperpowers' gates on the pushed head: `shell-lint`, `version-bump`, `sminos`, `sminos-suites-a`, `sminos-suites-b`, `sminos-suites-c`, `sminos-channels`, `sminos-mods`, `mods`, `mods-types`, and whichever others its paths select. Then the task review.

### M2 — sminos: the module finds a move, adopts, is fenced, settles the seam, falls back

**At its end.** A terminal session with the sheet on, moved by ← or `/background`, goes on in Y with X's questions: Y's start adopts, its context lists them, an answer under either address is delivered once in Y, X's parked module is fenced, a resumed X has today's tool, and a successor that cannot adopt falls back as N13 says. The pull request holds M1 and M2 and is merged.

**Touches.** `sminos/hooks/mods/sheet-model.tsx` (`chooseStart`, `ChoiceReads`, `Probe`, `View`, `Effects`, `landedSearchArgs`, the strings of §T6) and `sheet.tsx` (the function hook `session.start`, `sessionStarted`, `startStep`, `afterStart`, `step`, `check`, `deliver`, `take`, `submitIdle`, `sendTo`, `askCall`, `sheetNudge`, the band, the paths); `sminos/types/sminos.d.ts` (`SheetKept`); `sminos/hooks/mods/README.md` and `CLAUDE.md` where this makes them false; the modules' suites (`sminos/tests/mods/sheet.test.ts`, `sheet-model.test.ts`, `sheet-delivery.test.ts`, `sheet-harness.ts`, `test-sheet-step.sh`); `sminos/tests/mods/live-sheet-check.py` (a `move` case).

**Interfaces.** Consumes §T3 to §T5. Exposes §T6.

**Decisions.**

- N3 (sminos's half), N4, N6 (the module's half), N7 (the search), N10, N11, N13, N14.
- The module's states are fixed before any code, in one table in `sheet.tsx`: (choice: sheet, today, none) × (move: none, unsettled, adopted, fenced) with the event that moves each to the next (the choice, a pass's answer, a start's `adopted`, a refusal), and the suites hold every edge.
- The move's passes run from `$.clock.after` in the function hook that made the choice, in every choice; a reload of the module restores `move` from the kept state and resumes the schedule from its start.
- The module imports nothing from the bridge. The bridge learns of a move by a refused read up to five seconds later; the fence is the step's and needs no earlier word.
- The landing search stays one program. `end` is passed to the perl pass, which stops reading there; nothing is ported to Python.
- The `move` case of the live check starts a session with the stand-in surface, has it ask, presses ← (and in a second pass types `/background`), answers under X's address with `sminos sheet answer`, and asserts H1 and H3 on the files and the two transcripts. It is the live check `sminos/hooks/mods/CLAUDE.md` asks for each claim about the engine, and its comments name the engine it was measured on.

**Does not touch.** The step and the door (M1's, changed only if this milestone finds a defect there, as a fix of M1 reviewed with it); today's tool (`ask.tsx`) and its yield; the envelope; the ring; the Stop's hold; the ask snapshot's shape; the bridge.

**Proves.** H2 (the context), H3, H4 (the module), H5, H6, H7, H8, H9 (the choice), H10, H17 (the module's half), H18, H19 (staged), H22 (its half). Behaviours its tests pin, beyond those:

- the choice: each new row and its reason; a predecessor's row above MAWS's proof; no process is started for a `startup` or a `clear`, nor for a `fork` or a `resume` with no record near; the 250 ms bound on an unknown source;
- a fork whose probe answers `adoptable` takes the sheet with the setting off and no surface alive;
- an adopter's `SessionStart` returns the context with X's questions, and one that came before the choice gets it on the next route; a late adoption's notice;
- fenced: after a `not-keeper` answer no reservation is made by any of the four routes, an unhanded idle reservation is released at its hop with no submit, a handed one is dropped, the next tick orders nothing, and a call answers §T6's text;
- the seam: a key in a route's row before `end` lands; one in a row after `end` does not; a search that exits 2, rejects or is cut clears nothing and is made again after 30 s and at the next start; more than 200 held keys are settled over repeated starts;
- the schedule: passes at 5, 15 and 60 s whatever they answer; past those, one each 60 s only while the last answered `waits`; a reload resumes it; a fork that asked for no move makes no pass;
- the fallback: a call made while the probe answers `waits` is followed by a `fallback` step; a fork's choice of today's tool after it asked for a move writes `.today/<session>` before it returns; a `resume`'s, and a fork's with no record near, do not;
- everything the suites hold for a session that never moved passes unchanged.

**Gate.** doperpowers' gates as M1's. The task review. Then, on the second Mac: the live check's `move` case, and N24's run of the unchanged rig against the head. Then the branch review (high), then the merge by the dispatcher.

### M3 — MAWS: the pin at version 3; the reader, the service, the door's client and the wire; the app and the page

**At its end.** MAWS's pin is the set at version 3 from the merge commit of M1 and M2. The app and the local page show a moved session's sheet under the session that continues, by either address; an outcome not delivered and a withdrawn question say so; a put under the fallback says where the conversation went; and a predecessor is launched without the proof.

**Touches.** `test/fixtures/sheet/set/` (copied again whole) and `PROVENANCE.md`; the suites that walk the set (`src/shared/sheet/*.test.ts`, `src/services/sheet/reader.test.ts`) for `case.json`'s `as`; `src/shared/sheet/model.ts`, `read.ts` (`modelOf`, `sheetHolds`), `cards.ts` where a state is drawn; `src/services/sheet/service.ts`, `reader.ts`, `door.ts`, `attention.ts`, `remote.ts` (the `sheet.session` handler); `src/shared/ipc/schema/sheet.ts` and the wire's pins; `src/services/sessions/served-set.ts` (`sheetOverride`) and the launch's setup; the teller of `engine.sheetOwed`; `src/renderer/src/sheet/` (the card's three sentences) and `src/renderer/src/stores/sheet.ts`, `tools/sheet/known.ts`, `use-session-sheet.ts`; `src/mawsd/sheet-page/` only where a route passes a session to the service (it should need nothing: the service resolves); `e2e/lane-a.spec.ts` and `test/support/staged-move.ts`; `docs/tech-debt-tracker.md`.

**Interfaces.** Consumes §T1, §T2 and §T5 as published, and ticket 940's `getByEngineId`, `continuedFrom` and renderer selection as landed. Exposes §T7's model, service and wire to M4.

**Decisions.**

- N3 (MAWS's half), N19, N20, N22, N23.
- The pin's commit comes first and is green on its own, with only the walkers' reading of `as` changed: it is H20's observation that the reader before this child reads every record of version 3. If a suite that walks the set fails for a reason §T2 does not name, that is a finding against M1, not a test to adjust.
- The pin is copied from the merge commit itself (`git archive`), never from a checkout's files.
- The reader still refuses a record whose `session` is not its directory's name: a move never makes one.
- The app's proof is a staged move in `e2e:lane-a`, on ticket 940's support, with the set's `keeper-adopted` and `fallback-asked` records under the staged home: the sheet under the continued session, the item's id and the count unchanged across the re-point, the three sentences drawn. Pictures of the three are kept as the run's artifacts for the composite's writer (N23).

**Does not touch.** The endpoint (M4's); the page server's routes, pairing and policies; the Task Board's views; the transcript's row model; `ask`; the wire's other namespaces.

**Proves.** H13, H17 (the surfaces), H20 (its half), H22 (its half). Behaviours its tests pin, beyond those:

- `resolve` for a storage session, a keeper and a former keeper, and null for a session with no role; a read, a put, a body and an upload under each address reach the one record;
- `sheet.changed` and the item keep the storage session; the summary's `appSessionId` is the keeper's;
- `readStatus` of a predecessor; `sheetOverride` leaves its stored tool and the launch sets no proof, for a stored `maws` and a stored Default;
- the owed set leaves out a held and a not-delivered outcome;
- exit 5 is `refused` with the door's message; an unknown exit is `failed` as before;
- with two records for one app session (the fallback), each is listed and opens its own sheet, as ticket 940's A9 has it.

**Gate.** Class 1a, then `e2e:lane-a`, `e2e:sheet-page` and `e2e:desk-web` on the milestone's head.

### M4 — MAWS: the endpoint judges the keeper; the count, the push and the phone's cards follow the record

**At its end.** Through the endpoint, a moved session's sheet is read and answered under the keeper's standing and no other; the phone's count does not move at the keeper change and no push is sent for it; the phone's card for Y is live for the record under X.

**Touches.** `src/endpoint/targets.ts` (`sheetPlacement`, `askSheetSession`), `sheet-standing.ts`, `calls.ts`, `actions.ts`, `queries.ts` (each where a sheet's session is judged), `sheet-count.ts`, `sheet-tally.ts` (only if a leg needs the keeper named), `sheet-cards.ts`, `sheet-handover.ts`, `attention-feed.ts`; `src/main/lane-b/remote-attention.ts` (`rowOfItem`) and `src/main/attention/remote-questions.ts` where a remote item names its row; the endpoint's test world (`test/endpoint/sheet-world.ts`); `docs/tech-debt-tracker.md`.

**Interfaces.** Consumes §T7. Exposes nothing new: no command, capability, class or grade is added.

**Decisions.**

- N21.
- The endpoint asks the spine once per judgment, through `sheet.session` as it does today, and takes the keeper from that answer; it keeps no table of its own from keeper to record.
- A keeper change is one `sheet.changed` of the storage session whose summary's `keeper` differs from the one before. The endpoint re-judges every standing held on that sheet then, as it does when a session's access changes.
- The tally's stored shape (`sheet-counted.json`) does not change: it is already keyed by the storage session and the question ids, which is what makes the move silent.

**Does not touch.** The grades and offers tables, the cards' page shape and its digest (`boundQuestion`), the hub, desk-web's components, the registration of C6.4.

**Proves.** H14, H15, H22 (its half). Behaviours its tests pin, beyond those, on the hub in Miniflare with the fake sminos:

- with X a member and a question open, then Y a member and the record kept by Y: the listing told for the sheet moves from X's to Y's in the tally's legs, the sum does not change, and `fresh` is empty;
- a device holding `view` on X alone is refused `sheet.view`, `sheet.body` and `sheet.put` for either address after the keeper change, with the word a caller that lost its grant hears; one holding `converse` on Y reads and puts under either address;
- a `web-cards` part subscribed for Y is worked by a `sheet.changed` that names X; a put from it bound to the question as shown is admitted and lands;
- a remote item of the record is drawn on Y's row, and its key in `remote-questions.json` is unchanged.

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a` and `e2e:daemon-idle-enrolled` on the milestone's head.

### M5 — The rig's scenarios and the live run, the acceptance as written, the record

**At its end.** On the second Mac the rig has moved real terminal sessions with questions open, by ← and by `/background`, under the merged sminos, and every clause the table gives to the rig has its recording; the MAWS live rig has shown the app's daemon, the endpoint and a paired phone through the same move with a real model; N1's two forms are recorded with what the engine did; the times and the spend are in "As run".

**Touches.** `spikes/protocol-probe/bg-move/scenarios.py` (new scenarios, below), `bg-move.test.mjs` (each new set held to its clause), the sets under `spikes/protocol-probe/fixtures/uxwave/bg-move/` (the two sheet sets re-recorded, the new ones added), a findings file `spikes/protocol-probe/findings-qsheet-c8.txt`; new: `test/live/sheet-moved.live.test.ts` in the `live` project, on C6.3's and C6.4's support (reused, not copied); this document's Progress, "As run" and retrospective; `docs/tech-debt-tracker.md` for a limit accepted.

**Decisions.**

- N1, N24 to N26.
- The rig's scenarios, each a function in `scenarios.py` under the decorator the file has, run under the rig's own scratch home with `SMINOS_QUESTION_SHEET` set and its stand-in surface, as its `sheet` scenario does:
  - `sheet`, `sheet-slash` (as they are, re-recorded): H1, H2, H3 under X's address.
  - `sheet-under-y`: H3 under Y's address, and a second line put right after.
  - `sheet-busy`: a question answered while a tool runs, ← during the tool: H5.
  - `sheet-older`: the terminal started under the checkout at the merge's first parent, the plugin directory then replaced by the merged one, ←: H6 (the probe's `waits`, then adoption when the terminal ends), and with X's transcript made unreadable before the terminal ends, H7's failed search and its recovery.
  - `sheet-agent`: H8.
  - `sheet-resumed`: H9.
  - `sheet-wake`: H10, the nudge dropped with `sminos sheet put --no-wait`, and Y stopped with `claude stop`.
  - `sheet-cleanup`: H11 and H12, with `sminos daemon tick` and, for H12, the earlier checkout's daemon running.
  - `sheet-log`: H16.
  - `sheet-fallback-asked`, `sheet-fallback-today`: H17, the second with the stand-in surface stopped before the move.
  - `forks` with a question open: H18, and how long the fork's start took.
  - `sheet-chain`: N1's two forms.
- A recording is exported by the rig's own `fixtures` pass and by nothing else.
- The MAWS live rig starts a terminal session through C6.3's `Terminals`, pairs the phone, and for ← and then `/background`: has the session ask; reads the count, the push and the item; moves it (`keys(name, 'Left')`, or the command typed); reads them again; has the agent revise the question and sees the phone's card change; answers from the phone at the printed address; and reads Y's transcript. A native device granted on X alone, and one granted on Y, each try a read and a put.
- Times are one observation each. The rig's steps spend no model call.

**Does not touch.** The owner's profile, home, sminos home, org or phone; any deployed hub; the rig's recorder and its existing sets other than the two named.

**Proves.** Every clause the table gives to the rig or to the live run, and H21 held by `bg-move.test.mjs`.

**Gate.** Class 1a and `probes` on the head the runs name; the two sittings by hand on the second Mac.

## Concrete Steps

**Before any command:** the first paragraph of "Constraints on every milestone".

**M1 and M2.** In doperpowers, in a worktree of `origin/main` on branch `question-sheet-c8`:

    python3 -B sminos/tests/sheet-contract.gen.py            # after editing it: writes the set
    python3 -B sminos/tests/sheet-contract.gen.py --check    # prints one line and exits 0
    python3 -B sminos/tests/sheet-vectors.gen.py             # after editing it: writes the step's vectors
    ci-gate --gates sminos,sminos-suites-a,sminos-suites-b,sminos-suites-c,sminos-channels,sminos-mods,mods,mods-types,version-bump,shell-lint

Expect `sheet-contract: 27 cases, 6 examples, digest <sha256>` from the generator (21 cases today and six new) and `GREEN <run-url>` from the gate; a `FAIL` names the gate and its log. RED first, on a throwaway commit holding only the tests: for M1 the vector of a drain by X on an adopted record fails with a view where `not-keeper` is expected; for M2 the choice's case for a fork whose probe answers `adoptable` fails with the table's old answer where `sheet` is expected.

M2's gate on the second Mac, with `<head>` a doperpowers checkout at the pull request's head and `<rig>` a MAWS checkout that holds the rig:

    sminos/tests/mods/live-sheet-check.py --case move                       # in <head>; exits 0 with the `move` case passed
    BGMOVE_ENGINE=<the engine's binary> BGMOVE_SMINOS=<head>/sminos BGMOVE_ROOT=/tmp/<a new directory> \
      python3 <rig>/spikes/protocol-probe/bg-move/scenarios.py run sheet sheet-slash

Assumed of that Mac: the engine at the release the findings name or later, `tmux`, `python3`, `perl`, and for the live check the gateway on loopback. In each run directory: `sminos/sheet/` holds X's directory and no directory of Y's; X's `state.json` holds `"keeper": "<Y>"` and `"keeperGen": 1`; Y's transcript holds one line with `<sheet-delivery>` and the answer's key, and X's none after the row. Then the pull request, the branch review, and the merge:

    gh pr merge <n> --auto --merge --match-head-commit <sha>

Record in Progress: the merge commit, the pull request's number, the sminos version, and `digest` from `sminos/types/sheet/MANIFEST.json` at that commit.

**M3 and M4.** In MAWS, this worktree, once ticket 940 is on master:

    git fetch origin && git merge origin/master
    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <merge commit> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

then the row in `PROVENANCE.md`, the walkers' reading of `as`, and:

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes --class1a linux
    scripts/ci-gate.sh "$PWD" --gates e2e:lane-a,e2e:sheet-page,e2e:desk-web --class1a linux     # M3
    scripts/ci-gate.sh "$PWD" --gates e2e:remote,e2e:lane-a,e2e:daemon-idle-enrolled --class1a linux   # M4

The pin's commit is green on class 1a before the reader is changed. RED first for each milestone, on a throwaway commit holding only its tests: for M3, `resolve` of a keeper answers null where the record is expected; for M4, the device granted on X alone is answered a view where a refusal is expected.

**M5.** On the second Mac, with this branch's head built (`pnpm install && pnpm build && pnpm --filter desk-web build`) and `<new>` a doperpowers checkout at the merge commit, `<old>` one at its first parent.

The rig, no model call:

    BGMOVE_ENGINE=<the engine's binary> BGMOVE_SMINOS=<new>/sminos BGMOVE_SMINOS_OLD=<old>/sminos BGMOVE_ROOT=/tmp/<a new directory> \
      python3 spikes/protocol-probe/bg-move/scenarios.py fixtures sheet sheet-slash sheet-under-y sheet-busy sheet-older \
        sheet-agent sheet-resumed sheet-wake sheet-cleanup sheet-log sheet-fallback-asked sheet-fallback-today forks sheet-chain
    node --test spikes/protocol-probe/bg-move.test.mjs

`BGMOVE_SMINOS_OLD` is new with this milestone. The second command prints `# fail 0`. Each set's `run.json` names what the clause needs: the record's keeper and generation, each transcript's lines that hold a key, each debug log's `sheet:` lines.

The live rig, a real model:

    TMPDIR=/tmp/<a new directory, made first> \
    SHEET_LIVE_DOPERPOWERS=<new> SHEET_LIVE_OUT=/tmp/<a new directory> SHEET_LIVE_PORT=<a free port> \
    SHEET_LIVE_MODEL=haiku SHEET_LIVE_BUDGET=<what is left of 0.25> ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
      MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-moved.live.test.ts

`SHEET_LIVE_BUDGET` names what is left of N25's cap after the live check's spend and every earlier run's. Each step writes a line of `steps.jsonl` under `SHEET_LIVE_OUT`:

1. The hub, the daemon and the paired phone are up; a terminal session in a project the daemon relays is asked to put one question on its sheet. The hub holds one push; the phone's count is 1; the item's id is `sheet:<X>:q1`.
2. ← is sent. Within N10's wait: `sminos sheet show --session <X> --json` names Y as keeper; the phone's count is 1, the hub still holds one push, and the item's id is unchanged; the listing told for the sheet is Y's, and X's was told as left.
3. The agent is asked to revise the question: the phone's card, opened at the address the terminal now prints, reads "Updated".
4. The device granted on X alone is refused a read and a put; the one granted on Y reads.
5. The phone answers. Y's transcript holds the envelope once; the card reads accepted and then leaves; nothing is pending.
6. Steps 1 to 5 again with `/background` typed in place of ←.
7. Everything is stopped; no process names the scratch.

**As run** (filled by M2's gate and M5):

| observation | value | beside which bound | on which heads |
|---|---|---|---|
| ← to the record naming Y | | `MOVE_WAIT_MS` 3,000 | |
| `/background` to the record naming Y | | `MOVE_WAIT_MS` 3,000 | |
| a `/fork`'s start with a record near | | `MOVE_WAIT_MS` 3,000 | |
| an answer under X to its line in Y's transcript | | none: reported | |
| the spend of every live run | | US$0.25 | |

**The landing.** After M5's steps have passed on the head: the branch review (high), then the pull request for M3, M4 and M5's rig and recordings with `--gates all` on its head. It is merged by the dispatcher. No order binds a machine's swap to a build from it beyond C6.4's: the plugin on that machine is at M2's version or later before the build is, since a build that addresses a sheet by its keeper needs a door that resolves one (§T8's row for an earlier door).

## Outcomes & Retrospective

Pending — written at finish.

## For the composite's writer

State, like Progress: each sentence of the composite, read at the parent pin, that this child's document finds false or incomplete, with the replacement proposed. A binding sentence stands until the writer rules; M1 freezes the set only after the entries marked *before M1* are ruled.

1. **X1, "C8 changes the record … an optional keeper … and its generation … an optional reason … and a not-delivered disposition"** (binding; *before M1*). Incomplete: this document's record also holds `formerKeepers` (how a former keeper is remembered, which the C8 section leaves to the plan), `seam` on a pending outcome (N7), and `fallback` (the refusal "as a field"). Proposed: "…an optional keeper, a session id, its generation, a counter, and from its second keeper change the list of its former keepers; an optional reason on a question closed as withdrawn; on an accepted outcome a not-delivered disposition, and a mark that holds it at a keeper change until its delivery before the change is settled; and, on a record that fell back, the successor it fell back to." The names are §T1's.
2. **§3, "Only the keeper of the current generation delivers … every reservation of an envelope … is refused"** (binding; *before M1*). Incomplete as to who refuses a reservation. Proposed addition: "A step and a receipt are refused by the record, under its lock. A reservation is the module's, made outside the lock: it is bound to the generation of the view it was made from, and the module makes none and hands the engine nothing from its first refused step. What a keeper handed the engine before its first refusal is settled at the seam, below." (N6.)
3. **§3, "Delivery evidence across the seam … A search that failed or was cut leaves a key unresolved"**, and **§4.3** (binding; *before M1*). Incomplete: how it is held and what a surface shows. Proposed for §3: "Every outcome pending for the main conversation at a keeper change is held in the record and is in no envelope until the search has settled it; a search that failed or was cut leaves it held, and it is searched for again at the keeper's next start." For §4.3, after the sentence on *not delivered*: "An outcome held at a keeper change reads accepted, with a line saying that its delivery before the move is being confirmed; it is never shown as delivered and never delivered blind." (N4, N7, N23.)
4. **§3, "a session of an earlier version … adoption waits; which versions those are is C8's document's to prove"** (binding). Answer: every sminos before the version M2 publishes, told by a start receipt without `fence` on a keeper that still runs. Consequence to state: a session started before the update and moved by ← is adopted only when its terminal ends, and falls back if its successor asks first (N8).
5. **§3, "C8's plan either keeps such cleanup off an adopted record for the record's whole life, or declares that mix unsupported and refuses adoption while it can run"** (binding). This document takes the second and meets it for a daemon that *runs*: adoption waits while one does. It does not meet "can run": an earlier daemon started after an adoption judges the adopted record by X (N9). Proposed: "…or declares that mix unsupported and refuses adoption while such a daemon runs; one started later is a logged limit." The first answer cannot be had without changing the record's storage identity. For the writer to accept or rule otherwise.
6. **§3, "A resumed predecessor … takes today's tool"**, and **C7's section** (binding). Incomplete for a MAWS-run launch, where sminos serves no tool of today's. Proposed addition to §3: "In a session MAWS runs, a predecessor is launched without the proof and has what such a launch has: the stored question tool until the flip, the engine's built-in after it." Proposed for C7's acceptance: "a predecessor resumed in MAWS lists no `ask`, takes no sheet, and asks through the engine's built-in." (N3.)
7. **C8's section, "a successor's rows carry `sessionKind: 'bg'` in the rig's answer 1, which may bound it"** (advisory; replaced here). False as a bound: a `/fork` copy's rows carry it too (answer 8), and a successor has no transcript at its start. This document bounds an unsettled fork by N10 and N11.
8. **§3, "`spikes/protocol-probe/findings-uxwave-940-bg-move.txt` and `fixtures/uxwave/bg-move/sheet/`, on the branch `ux-wave/continued-session` at `b13088e80`"** (a citation). Stale: `f187d78f1` recorded every set again, with other ids, and added `sheet-slash`; the branch is at `6c296befa`. Proposed: "…at `f187d78f1` or later, until that ticket lands."
9. **§3's last bullet, "Whether `/background` sent over the wire moves one is C8's to verify"**, and the acceptance's last item. Settled: it moves nothing on engine 2.1.333, in both forms tried (the set `stream-json-background`). Proposed: "`/background` sent over the wire is refused by the engine and moves nothing (the set `stream-json-background`); C8 covers terminal sessions only, and the question is asked again when the pinned engine moves."
10. **C8's acceptance, "In the continued-session rig's sheet scenario …"** (the child's spec). Three of its clauses cannot be made to happen on the rig and are proven on staged transcripts in sminos's suites: a search cut short, a successor that starts before its row, and a chain where the engine makes none (N26). Proposed: after the opening sentence, "A clause the engine cannot be made to produce on demand is proven on transcripts the suites write, and the child's document names each."
11. **C8's acceptance, "with fixtures … of a chain where the engine makes one"**, and **X1**. This document publishes the chain's fixture whether or not the engine makes one (N1, N18): the shape is a reader's contract either way. Proposed: strike "where the engine makes one" from both.
12. **X2, "Under the fallback a put is refused by an exit that names the successor"**. To add: the exit is 5, and `show`'s `session` stays the record's storage session with `keeper` beside it (§T5), while a put's result names the session asked.
13. **X6, "A fork's start that chose today's tool writes that choice where the fallback reads it"** (binding). Met as written (`sheet/.today/<session>`). To add, since the C8 section left it open: "the fallback is written by the successor's own module, by a step, and by nobody else." (N13.) And one case this document adds to the first sentence of X6's C8 text: a `resume` of a successor that never adopted looks once, without the wait, and adopts (N10, N11).
14. **§8, the card** (the owner's). Three sentences are new on a card and are proposed in N23; they go to the owner with M3's pictures.

**For the owner, through the writer:** entry 14's wording; and entry 5, if the writer does not accept the limit. **For the dispatcher:** N25's cap; and the allowance to run the two generators in place.

**What a later reader finds here:** the letters this document took are N (decisions), §T (interfaces) and H (acceptance clauses).
