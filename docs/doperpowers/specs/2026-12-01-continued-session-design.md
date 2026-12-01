# An app session follows its terminal session to the background host (2026-12-01)

> **Ticket:** board ticket #940, "Lane A: an app session follows its terminal session moved to the background host (← in the terminal)".
>
> **Root:** `docs/charter.md`. **Child:** the UX wave (§3, "The UX wave"), board ticket 940; it has no C-number. **Parent pin:** the charter's blob `254d00aa419ca4504aa17c4582d583837fca6990`, read at master `03aef00536b0747391b71b0c8507e1e283d44436`. This document amends X1 (the session record) additively and X2 (the wire) additively, each by a dated line that M1 commits to the charter ("The charter's entry" below). D-1 binds: the engine is read, never patched.
>
> **Written against:** branch `ux-wave/continued-session` at that master commit. Every statement below about what the code does was read there and names its file and symbol. The design input was a findings brief written at master `d7715642`; where the code disagreed with it, the code won, and Decision Log 3 lists each place.
>
> **The other side:** sminos 1.71.1 (the doperpowers repository, pull request 682, branch `ux-wave/bg-move`), whose bridge says when a session left its process. What MAWS relies on from it is under Terms, "The bridge's contract".

## Purpose

A person works in a terminal session that MAWS shows and drives. They press ← ("for agents") in that terminal, or run `/background`. The engine then moves the conversation to its background host: a new process, under a new session id, that carries the conversation on. The terminal's own process stays up only as a viewer of it.

Today MAWS does not follow. The row the person was looking at goes quiet and reads idle, its transcript stops where the move happened, and a message sent from MAWS is refused ("Not sent: the session moved to the background…") or, a moment later, would resume the old conversation in a second process. When the person next types in the terminal, a second row appears under the first, drawn as its fork.

After this work the app session follows the move. It stays one row, with the same open pane, draft and reading place. Its transcript carries on from where it was. Messages sent from MAWS reach the conversation in its new process, and a message that was on its way when the move happened is sent again there instead of being lost. No second row appears.

To see it working: the `e2e:lane-a` group plays a recorded move against a running MAWS (M5), and the fixtures it plays were recorded from the real engine (M0). The owner's own check is to press ← in a terminal session shown in MAWS, send a message from MAWS, and see it answered in the same row.

## Progress

- [x] (2026-12-01) The owner approved the design: proceed now, M0 to M5 first, and other machines' viewers (M6) as the last milestone. The owner keeps the taste calls ("Open forks for the owner").
- [x] (2026-12-01) This document written against master `03aef0053`, and reread by its author (step 2 of execspec).
- [ ] The independent spec review, and the adversarial buildability review of the execution section (Decision Log 1).
- [ ] M0 — The move on disk: fixtures and the open facts.
- [ ] M1 — The wire's shapes, and the engine host's two facts.
- [ ] M2 — The index: one record, re-pointed.
- [ ] M3 — The transcript across the seam.
- [ ] M4 — Lane A across the move.
- [ ] M5 — The window, and the move end to end.
- [ ] M6 — Other machines' viewers keep the row.
- [ ] The whole-branch review (doperpowers:review-code, the xhigh panel), and the retrospective.

## Terms

- **Engine**: the pinned, unmodified Claude Code binary (D-1). Facts below are of version 2.1.333.
- **Engine session id**: the id the engine files a conversation under; its transcript is `<configHome>/projects/<slug>/<id>.jsonl`.
- **App session**: MAWS's own record of a conversation, the X1 session record, keyed by `appId`. Drafts, reading place, attention items, side threads, tabs and layout are all keyed by it. It lives in the index.
- **Index**: main's SQLite store of session records (`src/services/index/`). `Sessions` (`sessions.ts`) holds the records; `IndexSessionSource` (`source.ts`) applies what the engine host reports.
- **Engine host**: the utility process that reads the engine's files (`src/engine-host/fs/`). Its `HolderRegistry` (`holders.ts`) reads the engine's process registry.
- **Registry**: the engine's `<configHome>/sessions/<pid>.json`, one record per live process, and `<configHome>/jobs/<short>/state.json`, one per background job.
- **Holder**: who runs a session now, on the record: `self` (MAWS), `terminal`, `background_job` or `none`.
- **Lane A**: a session some other process holds (a terminal, a background job), which MAWS drives through that process's sminos bridge. **Bridge**: the socket `<sminos home>/bridge/<engine session id>.sock` the sminos plugin serves from inside the session's process. **Driver**: `createLaneADriver` in `src/services/lane-a/driver.ts`, which probes each such session's bridge, reads its state stream and posts to it.
- **Send**: a message a person typed in MAWS for a lane A session, posted as the bridge's `deliver` op under a delivery key (`{writer, seq}`). Its states are in `src/services/lane-a/deliveries.ts`. **Strip**: the list above the composer of sends whose fate was not known when the send answered (`src/renderer/src/composer/PendingSends.tsx`).
- **The move**: ← or `/background` in a terminal. **Old session** (X): the engine session before it. **Successor** (Y): the session the background host runs after it. **Parked**: the terminal's registry record after the move, which keeps X's id and gains `parkedJobId`.
- **Continuation**: the fact "X continues in Y", held by the index. **Superseded**: X, once the index holds that fact. **Chain**: an app session's superseded ids, oldest first, then its current one.
- **Described transcript**: the transcript whose facts (path, size, title, last line) a record holds. It is normally the record's own engine session's. Between the move and the successor's first prompt it is still X's.
- **Re-point**: to change which engine session an app session names, keeping the app session.

**The bridge's contract** (sminos 1.71.1; `sminos/hooks/mods/bridge-moved.tsx` there). MAWS relies on exactly this:

- The state stream says `{type: 'session', phase: 'moved'}` once the bridge learns its session left, and again with `successor`, `alias` and `socket` as each becomes known.
- The stream's snapshot carries the same under `sessionInfo.moved`, also after a resync.
- A `deliver` posted after that is answered `{ok: false, code: 'moved', error, successor?}`.
- A send the bridge had taken and not entered settles on the stream as `{type: 'delivered', outcome: 'refused', code: 'moved', successor?}`, exactly once.
- `GET /status` of the old bridge does not change: it still answers `ready` with the old session id (the registry probe's report). The move is never read from `/status`.

## What the engine does

Recorded on engine 2.1.333 by the probe rig (seven runs; M0 commits the fixtures and the findings file). Times are after the ← keypress.

| When | What happens |
|---|---|
| ~0.6 s | X's transcript gets `{"type":"continued-in","sessionId":X,"continuedInSessionId":Y}`. In every run only `last-prompt` and `cost-state` rows follow it. |
| ~0.6 s | The daemon starts the worker `--session-id Y --fork-session --resume <X's transcript>`. |
| ≤ 3 s | The terminal's registry record keeps `sessionId: X`, `kind: 'interactive'` and gains `parkedJobId: J`, where J is Y's first eight characters. The worker writes its own record `{sessionId: Y, kind: 'bg', jobId: J}`. `jobs/J/state.json` names `sessionId: Y`. A spare worker writes a record with `spare: true`. |
| ≤ 3 s | Y's bridge listens at `<sminos home>/bridge/Y.sock`. The spare's bridge answers too, under its own id. |
| ~4.0 s | X's bridge notices and says `session` `moved`; ~0.4 s later it names the successor. |
| Y's first prompt | Only now is `Y.jsonl` created. Until then the successor has no transcript. |
| Enter in the agents view (the person returns to the prompt) | The registry does not change: the terminal stays parked, the worker holds Y. |

The order of the three registry facts inside the first three seconds was not measured; M0 measures it. The design does not depend on it (Design §2).

Y's transcript opens with bookkeeping rows (`mode`, `permission-mode`, `file-history-snapshot`), then the new prompt's `queue-operation`, then **X's whole chain verbatim**: every row's `uuid`, `parentUuid` and `timestamp` unchanged and in order, with `sessionId` and `promptId` rewritten and `sessionKind: 'bg'` added. The first new row's `parentUuid` is X's leaf. Y carries no field naming X; the only links are X's `continued-in` row, the parked record, and sminos's thread.

## What MAWS does today

Read in the code, with the engine facts above.

- **Discovery makes a second record.** `Sessions.upsertFromSummary` looks a transcript up by `engine_session_id` and creates a record with a fresh app id when none has it. So Y's transcript, at its first prompt, becomes a new row. E3's disk rule (`refoldFamily`) then sees two transcripts with one root uuid and draws Y as a fork of X.
- **The old row loses its holder.** `HolderRegistry.recompute` leaves a parked record out of the live set, so X's holder becomes `none`. Y's `background_job` holder is remembered by `IndexSessionSource` with no record to put it on, and is applied only when discovery creates Y's record.
- **Lane A drops the session.** `observe` in the driver drops a session whose hold has no foreign holder, and for a changed engine id drops it and creates a fresh one. `drop` ends every watch and closes the delivery lane, which makes submitted sends `unconfirmed`. The renderer turns a `null` lane A state into "May not have arrived" for every open strip entry (`follow` in `src/renderer/src/stores/lane-a.ts`).
- **The old row offers a resume.** With holder `none` the record reads as resumable, so a message sent there would start MAWS's own process on X while the background host runs Y: two processes carrying one conversation apart.
- **Nothing reads the links.** `summarize` does not read `continued-in`; the chain follower lists it among record types that carry nothing; the registry reads `parkedJobId` only to leave the record out.

## Design

### 1. What says a session continued

The index decides "X continues in Y" from the engine's own files, which MAWS already reads. There are two facts. Either names the successor; §3 says when a named successor is followed ("A continuation needs a successor that exists").

1. **X's `continued-in` row.** `summarize` reads it from the tail window into `TranscriptSummary.continuedIn`. It is on disk for good, so a MAWS that was not running at the move reads the same fact at its next scan. A row counts only when its `sessionId` is the file's own id and its `continuedInSessionId` is another id, so a row a future engine copies into another file names nothing. The index stores the continuation when it first sees one, so the row needs to be in the tail window only once.
2. **The parked registry record.** A live record with `parkedJobId: J` names its successor through `jobs/J/state.json`'s `sessionId`, or through a live record whose `jobId` is J. `HolderRegistry` reports it as `fs.continued {sessionId: X, successor: Y, jobId: J}`. This is the fast path: it arrives with the holder change, in the order §2 fixes.

The bridge's `moved` is **not** a trigger. It arrives about three seconds after both facts, only from sminos 1.71.1 or later, it is not durable, and it is the transport's word and not the engine's. It has two other jobs (§5): it closes the old bridge to sends, and its `moved` refusals say a send certainly did not enter.

The successor's transcript is not a trigger either. It carries no link, and a repeated root uuid is what any `--fork-session` copy shows.

*Weighed and lost: triggering on the bridge's `moved`.* It would need no host change. It loses because a session with an older sminos, or with none, would never follow, and a MAWS started after the move would not know.

### 2. Who holds the successor

The record must never read "held by nobody" between the move and the worker's registration. If it did, lane A would drop the session and the composer would offer a resume of a conversation that is running elsewhere. The registry is where the facts are read together, so the registry closes the gap.

**A live parked record makes its successor held.** For a live, foreign, non-spare record P with `sessionId: X` and `parkedJobId: J`:

- **Successor known** (Y, from the job's state or a live record with `jobId: J`): X is held by nobody, and Y is held. Y's holder is the worker's own (`{kind: 'background_job', pid: <worker>, jobId: J}`) once the worker's record is live. Until then it is `{kind: 'background_job', pid: null, jobId: J}`, which the X1 schema already allows, for at most `PARK_RESOLVE_MS` from when P was first read parked. The pid-less holder only bridges the worker's start: after the bound, and whenever the worker's record later goes, the parked pointer holds nothing, so a terminal left parked on a stopped job does not keep the session held.
- **Successor not known yet** (no readable job state, no worker record): X stays held by P as a terminal, as before the move, for at most `PARK_RESOLVE_MS` (10 s) from when P was first read parked. After that X is held by nobody, as today. The bound exists because a parked terminal whose job is gone points at nothing.

Both bounds are checked at the registry's poll, which runs every two seconds while any holder is known, so each can run that much over.

A parked record whose job the registry's table lacks reads that job's state itself before deciding. `refresh` reads `sessions/` and not `jobs/`, and the two directories have separate watch events, so without this a job written a moment earlier would look missing.

**The order of events within one recompute** is fixed, because the index applies them in arrival order:

1. `fs.holderChanged(Y, background_job …)`;
2. `fs.continued(X → Y)`;
3. `fs.holderChanged(X, none)`.

`fs.continued` is sent once per pair while the parked record lives, and again after a registry restart (the index treats a repeat as nothing new).

Spares and parked records are still never holders of their own `sessionId`.

*Weighed and lost: letting X's holder go to `none` and having the index or the driver wait.* A grace period in the index leaves the record reading resumable for its length; a grace period in the driver leaves the sidebar and the composer showing an idle session. The registry is the only place that can say the true thing, "held, by the background job".

### 3. One record, re-pointed

The app session is kept and its engine session id is changed. Everything the person holds is keyed by the app id, so nothing they hold moves.

*Weighed and lost: a new record for Y that inherits the old row's state, with the old row hidden.* It keeps "one transcript, one record". It loses because drafts, attention items, side threads' parents, reader state, the open tab, layout, the strip and remote subscriptions are all keyed by app id and would each have to move or be aliased; the window open on the old row would have to navigate; and until Y's first prompt there is no Y record to move to. Re-pointing touches the smaller set of things keyed by engine id, and has a precedent in `bindRow` (the `/clear` rebind).

**The store.** A table added through `ADDED_TABLES` (no `user_version` change, so an older build still opens the file):

    CREATE TABLE IF NOT EXISTS session_continuations (
      engine_session_id TEXT PRIMARY KEY,          -- the superseded id, X
      app_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE,
      successor TEXT NOT NULL,                     -- Y
      state TEXT NOT NULL,                         -- 'joined' | 'apart'
      source TEXT NOT NULL,                        -- 'transcript' | 'registry'
      at TEXT NOT NULL
    );

**`continueSession(X, Y, source)`** is one transaction, idempotent, and gives the same final state whatever order the facts arrive in. Write R(X) and R(Y) for the rows whose engine id is exactly X and exactly Y. "Bare" is `Sessions.bare`: a row discovery made that nobody has touched. The first row of the table that fits applies.

| R(X) | R(Y) | What happens |
|---|---|---|
| a row | none | R(X) is re-pointed to Y; X is recorded `joined` against it. |
| none | a row | X is recorded `joined` against R(Y), so X never becomes a row. |
| a row | another, bare | R(X) is re-pointed to Y and absorbs R(Y): R(Y) is deleted and its stored summary is applied to R(X). |
| a bare row | another, not bare | R(X) is deleted; X is recorded `joined` against R(Y). |
| a row, not bare | another, not bare | Nothing is merged and nothing is recorded: both rows stay, drawn as today (E3's fork). Logged once per pair per run. |
| none | none | Nothing. X's own summary, which carries the same fact, creates R(X) and then continues it. |

Three guards come before the table:

- **An entry for X already exists** (`joined` or `apart`): nothing. The fact is already applied, or was refused for good ("The check" below).
- **A row MAWS itself holds is never re-pointed.** If R(X)'s holder is `self`, nothing happens and nothing is recorded; the fact stays in the row's stored summary and is met again at the next start. MAWS's own process is the session's live source, and re-pointing under it would aim its record at another process.
- **X equal to Y** is nothing.

A second move (Y continues in Z) re-points the same row again. `continuedFrom` is read by following `successor` links back from the record's engine id, so it does not depend on the order the entries were written in.

**The re-point itself** writes `engine_session_id = Y` and nothing else in the store. The row keeps its transcript facts (path, size, mtime, summary, titles, last line, root), which are X's; the source then puts the successor's holder on it ("A continuation needs a successor that exists" below). This is phase 1.

**Phase 1: from the continuation until Y's transcript exists.**

- The record names Y. Lane A, the question sheet, the task board and the holder all follow Y at once.
- The described transcript is still X. The pair the index hands the engine host (`onBinding`, and `bindings()` for `fs.scan`'s `known`) names the **described** transcript's id, so the host keeps following X, which holds the whole conversation so far, and never follows a file that does not exist.
- A summary of X still updates the row (its `cost-state` when the terminal exits).

**Phase 2: Y's first summary arrives.**

- `upsertFromSummary(Y)` finds the row by engine id and writes Y's facts. The described transcript is now Y. The binding moves to Y, and `FsStateService.bind` already stops the followers of the old pair and follows the new transcript.
- From then on a summary of X is ignored: a superseded transcript that no row describes makes no row and changes none.

**The first prompt and the titles are carried across, not overwritten**, on a row that has a `joined` entry: its first prompt is kept (continuing does not change how a conversation began, and Y's head window may hold only bookkeeping); an engine title (`custom_title`, `ai_title`) that Y's summary does not carry keeps the stored one. The cost is that a custom title cleared in the successor does not clear in MAWS; M0 says whether the fork copies title rows, which would make this moot.

**The check.** Wherever a continuation would put X and Y on one row and both transcripts' root uuids are known and differ, Y does not repeat X's history. Then the two are kept apart, which is `/clear`'s outcome: the row that names Y keeps its app id and holds Y's facts, X's summary is upserted as a row of its own, and X's entry is `apart`. The check is weaker than it looks, and is stated for what it is: `rootUuid` is read from the head window only and is null for a transcript whose first 64 KiB are bookkeeping, which a fork's opening `file-history-snapshot` rows can make it. With either root unknown the continuation stands. The engine's own fact (`--fork-session --resume`) is the reason to trust it; the check guards a future engine that continues without copying.

**A continuation needs a successor that exists.** A record in phase 1 names an engine session with no transcript. That is right only while something runs it: a record that named a successor nobody runs and nothing wrote would offer a resume of a session id the engine cannot find. The store does not know the registry, so `IndexSessionSource`, which remembers each id's holder, keeps three rules:

- **A fact from a transcript waits for its successor.** `fs.continued` is applied at once: the registry sends it only after the successor's holder (§2). A `continuedIn` read from X's summary is applied at once when Y has a row; otherwise only when a holder is remembered for Y. Until then it waits in memory, and is applied when Y's holder is first remembered or Y's transcript is first discovered. A scan does not summarise an unchanged transcript again, so at each start the waiting facts are read back from the index: every row whose stored summary carries `continuedIn` and whose engine id has no entry.
- **The successor's holder goes on the row.** After a write that changes a row's engine id (a re-point, or its undoing), the holder the registry last reported for that id is put on the row, or `none` when it reported none. Today a remembered holder is applied only when discovery creates the row.
- **A phase-1 continuation whose successor stops being held is undone.** When the holder of a row's engine id ends (by an event, or by the fold of the registry at a sync) while the row still describes another transcript, `withdrawContinuation` names the described transcript's session again and deletes that entry; the fact goes back to waiting. The row is then the old session's, resumable as it was before the move, which is all that exists. This is also what makes Take over work in phase 1: the job is stopped, its holder ends, and the resume that follows names X.

A holder event for a superseded id touches no row (`setHolder` matches the exact id).

**Lookups by engine id resolve superseded ids.** `Sessions.getByEngineId(X)` answers the row a `joined` entry records X against. Its callers (the sheet's `sessionOf` and `bindings.of`, the channel journal, the task board's `byEngineId`, `yield`) then keep an open question or a task that names X on the same session. The store's own writes (`upsertFromSummary`, `setHolder`, `markTranscriptRemoved`) match the exact id or the described transcript, never through this.

**What reads by engine id and must read the described transcript or the chain:**

- the search index's joins (`src/services/index/session-search.ts`: `st.session_id = s.engine_session_id`) read the described transcript's id, so a row in phase 1 does not read as un-indexed;
- `currentTranscriptOf` (`src/services/spine-root.ts`) and the driver's `transcript` dependency answer the described transcript's path while the record's own does not exist;
- deletion and trash (`src/services/sessions/record-actions.ts`) enumerate every chain id's files. This one is load-bearing: a deleted session whose superseded transcript stayed on disk would be discovered again and come back;
- the owner's stored folds (`src/services/owner/folds.ts`) read the current id's file, then each earlier one's.

**One rescan.** A build before this one stored X's summary without `continuedIn`, and a scan skips a transcript whose size and mtime the index holds. So once per index, keyed in `index_meta` as `rescanFolderlessOnce` is, every engine row's stored mtime is set to -1, and the next scan summarises each transcript again (one head-and-tail read per transcript, once; migration 4 did the same). A move made under the older build is then followed, or left as two rows where both carry the owner's state.

**X1 gains `continuedFrom?: SessionId[]`**: the record's superseded ids, oldest first, absent when there are none, `joined` entries only. It is what the driver reads to tell a continuation from a new conversation (§5), what the window reads for the keys that would go stale (§6), and what another machine's endpoint reads (§7). A change of it goes out under the cause `facts`: `SESSION_CHANGE_CAUSES` is a closed enum on the wire, so a new cause would be a wire major.

### 4. The transcript across the seam

Y is read alone, from its start, once it exists. Event ids come from record uuids (`uuid`, `uuid#n` in `src/engine-host/fs/backfill.ts`), Y repeats X's uuids, and the renderer skips an event whose id it has seen (`applyEvents` in `src/renderer/src/transcript/model/reduce.ts`). So the repeated history is dropped as seen and only the continuation is added: no reset, no second copy, and the reader's place holds. `lastSeen.messageUuid` stays valid for the same reason. The one new event from the copy is `session:Y:started`, which only sets the working directory.

*Weighed and lost: reading Y appended to X.* It would need a chain follower across two files, tail-first across the seam, and rewinds that cut into the copied prefix. It buys nothing, since Y holds the whole chain.

Two things M0 decides here:

- **Sidecars.** A session's subagent transcripts, tool-result spills and workflow files live under `<projectDir>/<session id>/`. If the fork's directory does not hold copies of X's, then once the binding moves to Y the agent listing and drill-ins into rows from before the move would find nothing. In that case `fs.bind` gains an optional `earlier` (the chain's superseded ids), and the host's sidecar readers look in the bound id's directory and then in each earlier one's, newest first. If the fork copies them, nothing is added.
- **Rows after `continued-in`.** If a turn running at the move still writes rows to X after the `continued-in` row, the design holds as long as those rows are also in Y. If they are in X only, they would be lost from view at phase 2; M0 records which, and a loss is taken back to this document's author before M3 starts.

### 5. Lane A across the move

The driver keeps one `Session` per app session. `SessionHold` gains `continuedFrom`, and `observe` gains one case.

**`observe(hold)`, for an app session the driver already holds as `s`:**

| The hold | What the driver does |
|---|---|
| no foreign holder | drops the session (as today) |
| the same engine id | probes again if the holder changed (as today) |
| another engine id, and `hold.continuedFrom` includes `s`'s | **re-points `s` in place** (new) |
| another engine id, not a continuation | drops and creates (as today: a `/clear` in a terminal is a new conversation) |

**The re-point**, in one step:

1. The old bridge's state stream stops feeding the fold and becomes a **drain**: it is read only for `delivered` lines that name the old lane's open sends. It is closed when none is open, when it ends by itself, or `MOVE_WINDOW_MS` (10 s) after the re-point, whichever comes first. It is never probed or reconnected.
2. The session takes the successor's id: a new socket path, a fresh `SessionFold`, no status, no launches, no agents, and its follow restarted. Watches are told to start over, as a watch whose stream reconnects is told today, and reopen on the successor's bridge when it answers.
3. A new delivery lane is made for the successor, with its own seq counter (seqs are per engine id; the successor's bridge holds no mark, so counting from 1 is safe). It takes sends at once and **posts none until the successor's bridge is live**.
4. The successor's bridge is probed.

**The state reported during the move is never `null`, and says it is a move.** `stateOf` answers `null` today whenever it has no `/status`, and the renderer reads `null` as "the session left lane A" and marks open strip entries "May not have arrived". From the re-point until the successor's bridge is live, the driver reports a state with `bridge: 'starting'`, `moving: true`, the reason `MOVING_REASON`, no ops and no controls, and both lanes' deliveries. `moving` is a new optional field of `LaneAState`. It is needed because the window gives a held session a composer only while its bridge is `live` (`portFor` in `src/renderer/src/session/controls/controls-for.ts`) and otherwise draws the holder's read-only notice: without it the composer would be replaced by that notice for the seconds of every move. While `moving` is set, `laneA.send` takes words into the successor's lane; every other op is refused with `MOVING_REASON`.

If the successor's bridge is not live `MOVE_WINDOW_MS` after the re-point, `moving` is dropped and the session reads as any session whose bridge is missing or starting does today; sends still waiting are refused `no-bridge`. During the window a missing bridge is not read as the holder's process having gone, and a holder with no pid (§2) is never read so.

**What becomes of the old lane's sends.** A send is **carried** when it is put on the successor's lane under a new key: the same text, the same `laneA.send` waiter if one is still open, in the old arrival order. Its old entry stays, settled `refused` with `code: 'moved'` and `resentAs: <the new key>`. Re-posting the old key instead would set the successor bridge's mark high and make every later send a dropped repeat.

| The send, at the re-point | What happens |
|---|---|
| never posted (queued behind another) | carried at once |
| refused `moved` before the re-point, still waiting (below) | carried at once |
| its post is out, or the old bridge took it (`submitted`) | waits on the drain: `refused` with code `moved` → carried; `entered` → entered; nothing by the drain's end → `unconfirmed`, as today, with Send again |
| refused for any other reason, or already settled | as it is |

**A `moved` refusal is not final at once.** When a send is refused with code `moved` (by its post's answer, or on the stream) and the session has not been re-pointed, the send keeps the state it had and waits up to `MOVE_WINDOW_MS` for the re-point. If the re-point comes it is carried; if not it settles `refused` with code `moved` and the bridge's words, and the person has Send again. The reason is the composer: a send answered `refused` within `laneA.send`'s five seconds keeps its draft in the editor, and a send the driver later carried as well would be sent twice. Holding the refusal means the composer is never told "refused" for a send the driver will carry. A lane that has had one `moved` refusal posts nothing more to that bridge: every send it holds waits the same way.

The stream's `code` and `successor` are folded (today `fate` drops both), `LaneADelivery` gains `code` and `resentAs`, and `DeliveryLane.entries` reports them.

**`moved` outranks live.** The old bridge still answers `/status` as ready. The fold reads `session` `moved` and the snapshot's `sessionInfo.moved`, and a session whose fold says moved is not live: its state is `bridge: 'none'` with the reason `MOVED_REASON`, every op is refused with code `moved`, and a send is refused before a key is taken, so its draft stays. This is what a person meets when neither engine fact arrived (an engine host of an older build): the composer gives way to the holder's notice, which already draws a bridge's reason under its line (`HolderNotice`), and nothing is lost. When the continuation does arrive, the re-point proceeds as above.

### 6. The window

- **The strip.** An entry whose delivery gains `resentAs` takes the new key and follows the new delivery. While that delivery is on its way it reads `PENDING_SEND.moved`; it leaves when the words enter, like any other. Dismissing a waiting entry hides it and cancels nothing, as today; a carried entry keeps its hidden mark.
- **The composer stays during the move.** `portFor` gives a held session its lane A controls while its state is `live` or `moving`. While `moving`, the send capability is open and every other capability is closed with the state's reason; a send made then waits in the successor's lane, and is on the strip if it has not entered when `laneA.send` answers.
- **The row** is one row. Its glyph comes from the holder, as today ("Open forks for the owner", 1).
- **Keys that would go stale**, read from `continuedFrom`:
  - a durable scheduled job is this session's own when its `createdBySessionId` is any id of the chain (`scheduledRows` in `src/renderer/src/tools/agents/model/scheduled.ts`);
  - the usage account pin is looked up by the current id, then each earlier one, newest first (`src/renderer/src/stores/usage.ts`);
  - a drill-in left on screen across the move names the conversation it was drawn from (`childConversation` in `Transcript.tsx`), and the files service admits a link only from the conversation the session is bound to now (`src/services/files/named.ts`). It admits any id of the session's chain, and reads a subagent's rows as that conversation's own under whichever chain id M0 finds them carrying;
  - the task list a session with no live status reads is the engine session's (`task-list.ts`). M0 records which list the worker uses; if it is X's, the list id is the chain's first id.

### 7. Other machines

A person viewing the session from another machine is served by sminos through the owning machine's endpoint, not by MAWS's driver. sminos keys a lane A member by its engine session id and its `member` frame carries no other id (`src/endpoint/rl10/members.ts`); after the move sminos says X is gone and sends a member for Y. The viewer's address for the session is the listing's id (`addressOf(row.machine, row.session)` in `src/renderer/src/stores/sessions.ts`), so today the viewer's row is withdrawn and another appears.

The owning machine's endpoint keeps the listing:

- **A lane A member is listed under its chain's first id.** `Members.listingId` asks the spine's record (the endpoint already reads `session.list`): a member whose session is the record's engine id, with `continuedFrom`, lists under `continuedFrom[0]`. This is the shape lane B's listings already have, where a listing outlives an engine session it superseded.
- **X's `gone` does not withdraw the listing** while a member that lists under it is held, or for `MOVE_LISTING_MS` (15 s) while the spine's record says X is superseded and the successor's member has not arrived.
- **A subscription survives with a reset.** A `full` subscription on the listing whose member's session changed has its upstream ended and a fresh one opened on the current id, and the device gets a snapshot under the same subscription, as a subscription that starts over under a fresh upstream does today. It is not ended `unavailable`.
- **An act is resolved at one seam**, where a device's id becomes a `SessionTarget`: the listing id becomes the current engine id, and authorization reads the current member's record. The endpoint never rewrites bytes a device signed.

The viewing machine needs no change: everything it holds is keyed by the address, which stays.

**Known limit.** The successor's member can reach the endpoint before the owning machine's index has continued the session. Until it has, the endpoint lists the successor under its own id, so the viewer sees a second row for those seconds; it is withdrawn when the record names the chain.

An owning machine whose endpoint is older behaves as today.

### 8. When a fact or a build is missing

| What is missing | What the person gets |
|---|---|
| The engine host is an older build (no `continuedIn`, no `fs.continued`) | Today's behaviour, except that with sminos 1.71.1 the old row says where the session went and refuses sends up front (§5). |
| sminos older than 1.71.1 | The row follows from the engine's facts. A send the old bridge took at the move ends `unconfirmed`, or refused in that bridge's own words, with Send again, which reaches the successor. |
| MAWS was not running at the move | The next scan reads `continued-in` and continues the session when the successor has a transcript or is running. Otherwise the session stays the old one, which is all that exists. |
| The successor stops before anyone prompts it | The continuation is undone (§3): the row is the old session again. If the job later runs again and writes a transcript, that transcript is a second row, as today. |
| Both rows already carry the owner's state (a move made under an older build, both then used) | Two rows, as before. |
| An older build opens the index after a continuation | It ignores the table and `continuedFrom`; it sees X's transcript as a session of its own again. |

### 9. What this design leaves out

- A `/clear` typed in a terminal session stays a new row. It starts a new conversation, and nothing on disk says the new transcript continues the old.
- A question asked through the sheet before the move stays on the session's list (§3, lookups). Where its answer is delivered is sminos's thread's to decide.
- A request the old bridge had raised and not settled is dropped with the old fold. The successor raises its own.
- Uploads made before the move stay under the old id's upload root and are swept after a day, as today.
- Sessions MAWS runs itself are not moved by ← (there is no terminal), and a row MAWS holds is never re-pointed (§3).

## Open forks for the owner

These are taste calls. Each has a recommendation; none is decided here, and M5 builds the recommendation unless the owner rules otherwise before it starts.

1. **The glyph after the person returns to the terminal.** After the move the holder is the background job, so a row with no live bridge reads "Live as background job" (`glyphFor`), and Session info reads "Running as a background job". The person may be typing in that terminal again. *Recommendation: keep today's words.* The engine's registry does not change when the person returns (the terminal stays parked either way), so MAWS cannot tell the agents view from the prompt, and wording it as the terminal would claim both. *The alternative:* "Live in background · open in a terminal" whenever a live parked terminal names the job. It costs an additive field on the `background_job` holder (the parked terminal's pid) and is the better pick if "background job" reads to the owner as "nobody is at it".
2. **The words.** Three new strings: the strip's line for a carried send, "Moved to the background · sending again"; the composer's reason while connecting, "moved to the background; connecting"; and the reason on an old row that could not follow, "the session moved to the background (← in the terminal)", followed by "; it continues as <name>" when the bridge named one. *Recommendation: as written*, which follow the word cut's rules (a state the person must wait on keeps its reason; no explaining sentence).
3. **A mark in the transcript at the seam.** *Recommendation: none.* The person made the move themselves, and the conversation reads on unbroken. *The alternative:* a quiet boundary row ("Moved to the background"), the better pick if the owner wants the transcript to record where a session changed processes.

## Acceptance

Each item is behaviour someone can check. A1 to A9 are run by M5 and again by M6; A10 by M6; A11 by M0 and by every class 1a run after it.

- **A1. One row.** In `e2e:lane-a`'s move case, after the staged move the sidebar lists one row for the conversation, with the app id it had before, nested under nothing, and the pane that was open on it is still open. No row with the successor's id as a separate session exists in `session.list`.
- **A2. The transcript carries on.** After the successor's transcript is written with a new prompt and its reply, both appear after the last row from before the move. No row is drawn twice, and the transcript was not reloaded (the first row's element is the same node).
- **A3. Sends reach the successor.** A message typed in the composer after the move arrives at the successor's fake bridge as one `deliver`; the old bridge receives nothing after the re-point.
- **A4. A send in flight is sent again.** A message the old bridge had taken before the move, which it then settles `refused` with code `moved`, arrives at the successor's bridge exactly once under a new key. Its strip entry reads the carried line and leaves when the words enter. It never reads "May not have arrived", the composer's draft is never restored for it, and the composer stays on screen through the move.
- **A5. Restart and rebuild.** After quitting and relaunching MAWS on the same profile there is still one row, naming the successor. With the index file deleted and both transcripts on disk, the scan makes one row, whichever transcript it reads first.
- **A6. The old transcript makes no row.** Appending a `cost-state` row to the old transcript after phase 2 changes nothing in `session.list`.
- **A7. Never idle in between, never a dead successor.** From the parked record's appearance to the worker's registration the record's holder is never `none`, and the composer never offers a resume. A record never names a successor that has no transcript and no holder. (Unit: the registry's event order; the source's three rules.)
- **A8. The old bridge cannot be driven.** With a bridge that says `moved` and no continuation fact, the pane shows the holder's notice with the moved reason under it in place of the composer, and `laneA.send` answers `refused` with code `moved` and no key. (Unit and `e2e:lane-a`.)
- **A9. What named the old id still finds the session.** `getByEngineId(X)` answers the continued record; a sheet question and a board task recorded under X stay on the session's list. A `/clear` in a session MAWS runs behaves exactly as before (`bindRow`'s tests unchanged and green).
- **A10. Another machine's viewer keeps the row.** In `e2e:remote`, a viewer with the session's pane open sees the same row after the owning machine's session moves, its transcript continuing after a reset, and a message sent from the viewer reaches the successor.
- **A11. The recorded move is what the code reads.** `pnpm test:probes` passes with the bg-move fixtures: X's tail holds one `continued-in` row naming Y; every uuid of X is in Y, in order, with equal `parentUuid` and `timestamp`; `summarize` on X answers `continuedIn: Y`.

## Execution

**Verification** (Decision Log 1). This document gets one independent spec review, and, having more than one milestone, an adversarial buildability review of this section by the `doperpowers:adversarial-reviewer` agent. The branch is reviewed at its end by doperpowers:review-code at the xhigh rung, the multi-lens panel with one binding verifier.

**Constraints that bind every milestone.**

- **D-1.** The engine is never patched. Every claim about what it writes rests on a fixture under `spikes/protocol-probe/fixtures/` or on a new probe, never on this document alone. A milestone that needs an engine fact M0 did not record runs a probe and commits its fixture first.
- **The contracts.** X1 and X2 change only additively. A new optional property and a new event are additive; a new member of a closed enum (`LaneADelivery.state`, `LaneAState.bridge`, `SESSION_CHANGE_CAUSES`) is a wire major and is not made. Every shape this document adds to the wire is declared in M1, with one `WIRE_MINOR` bump and the regenerated manifest and fingerprint (`pnpm wire:manifest`): the manifest's gate wants a shape and its increment together, and one bump keeps the branch one minor past master, as `docs/doperpowers/plans/2026-11-23-tool-choice.md` did. The number is one past master's when the branch lands; if master took a minor meanwhile, the merge takes the next. A later milestone that finds it needs another shape adds it with a bump of its own and says so in Interfaces. A branch whose wire is a minor past its merge base's gets the cross-build e2e group added to its gate run by the gate plan.
- **The index.** A new table goes through `ADDED_TABLES` and a new column through `ADDED_COLUMNS`, with no `user_version` change (X15 allocates migration numbers; none is taken here).
- **The repository is public.** No path that names a person's account, no machine name, no email and no session text is committed (a home-relative `~/…` path names nobody). Fixtures are recorded with a scripted model stub under a scratch home, and every absolute path in them is rewritten to a neutral root before they are committed.
- **The tokens guard.** A bare `#940` in a renderer source file reads to the guard as a hex colour. Code comments say "board 940".
- **Copy.** New words follow `docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "The pattern". The three strings of fork 2 are the owner's.
- **Light theme, tokens only**, for anything drawn.
- **Gates.** Each milestone ends green on class 1a: `scripts/ci-gate.sh <worktree> --gates static,unit,probes --class1a linux` (the Linux pool is down; `--class1a linux` names the hosted runner). Electron e2e groups run on the Mac lane only, never on a development laptop: `scripts/ci-gate.sh <worktree> --runner macos --gates e2e:<group>`, queued through CI-opt's queue. A touched unit file that is on the macOS-guarded list of `docs/doperpowers/plans/2026-10-14-gate-offload.md` adds `unit:darwin` to that run.
- **A failing check** is weighed against the base: one master already shows is not this work's to fix and is logged, not chased.

## Plan of Work

### M0 — The move on disk: fixtures and the open facts

A spike: its deliverable is knowledge and fixtures, no product code.

**What exists at its end.** The recorded move is in the repository as fixtures, a findings file answers each question below, a probes test holds the fixtures to the facts this design rests on, and every section of this document that an answer changes has been rewritten.

**What it touches.** `spikes/protocol-probe/fixtures/uxwave/bg-move/` (new), `spikes/protocol-probe/findings-uxwave-940-bg-move.txt` (new), `spikes/protocol-probe/bg-move.test.mjs` (new), `spikes/protocol-probe/bg-move/` (new: the probe scripts, with machine paths taken from the environment). The rig that made the first seven runs is outside the repository, at `~/.local/share/maws-ux-wave/bg-move/` (`bin/bgmove.py`, `probe-940/registry.py`, the plugin `probe-m`, the runs under `runs/`); it drives the real engine in a tmux pty under a scratch home with a scripted model stub and the sminos plugin loaded from a checkout.

**What to record** (each a fixture set: the old transcript, the successor's, the registry and job records at each sampled moment, each bridge's `/status`, and the old bridge's stream):

1. The plain move (←, then a prompt to the successor, then the return): the baseline fixture M1 to M5 test against.
2. The registry at 100 ms steps through the first five seconds: the order of `parkedJobId`, `jobs/J/state.json`, the worker's record and the `continued-in` row.
3. `/background` instead of ←: does it write `continued-in` and park the terminal the same way?
4. A turn running at the move: is the successor born at once; do rows land in X after `continued-in`, and are they in Y; is `continued-in` still within X's last 64 KiB?
5. A lane A send queued in the old engine at the move: its fate on the old bridge's stream.
6. Does the fork's directory hold copies of X's `subagents/`, tool-result spills and workflow files, and which `sessionId` do a copied subagent file's rows carry? Does Y carry X's `custom-title` and `ai-title` rows? (Give X a custom title, a subagent and a spilled tool result first.)
7. A long session: does Y's first 64 KiB hold its root row, or only bookkeeping?
8. Do `/clear`, `/branch`, `--fork-session` or `--resume` ever write a `continued-in` row?
9. Removing the job (ctrl+x in the agents view, and `claude stop`): what becomes of the parked record, of Y, and of the terminal's session id?
10. ← pressed again after the return: does anything change on disk?
11. Which `tasks/<listId>` the worker uses, and what `createdBySessionId` a durable job made before the move carries after it.
12. The terminal's exit after the move: what it writes to X and to the registry.
13. The worker ending before any prompt reached it (the job stopped, or retired idle): what the registry and the job's state then say, and what a later prompt to that job does.

**Decisions.** Fixtures keep the engine's ids as recorded and the stub's text; paths are rewritten (constraints). The findings file states, per question, the answer and the fixture that shows it. An answer that contradicts a statement of Design is written into that section before M1 starts. Four answers stop the work and go back to this document's author: neither trigger of §1 holds for `/background`; rows written to X after `continued-in` are not in Y (§4); a command other than the move writes `continued-in` (§1's guard would then need more than the row); the terminal can become a live session on X again after a move whose successor has a transcript (answers 9 and 10), since X's later rows would then be ignored as a superseded transcript's.

**What it does not touch.** `src/`, `e2e/`, `test/`.

**What it proves.** A11. The verdict on each of the thirteen questions, written in the findings file and, where it decides something here (§2's order, §3's titles and check, §4's sidecars and late rows, §6's task list), in that section.

### M1 — The wire's shapes, and the engine host's two facts

**What exists at its end.** Every shape this document adds to the wire is declared (Interfaces, "M1"), with the one `WIRE_MINOR` bump, and the charter carries X1's change. The engine host reports the two facts of Design §1 and the holders of §2: with M0's baseline fixture staged under a scratch config home, `fs.sessionChanged` for X carries `continuedIn: Y`, and the registry emits `fs.holderChanged(Y)`, `fs.continued(X → Y)`, `fs.holderChanged(X, none)` in that order. Nothing fills or reads the other new shapes yet.

**What it touches.** `src/engine-host/fs/summarize.ts`, `src/engine-host/fs/holders.ts`, `src/engine-host/fs/service.ts` (the registry's sink to the wire), `src/shared/wire/store.ts`, `src/shared/graph/session.ts`, `src/shared/ipc/schema/fs.ts` and `lane-a.ts`, the event name lists (`src/shared/ipc/names/fs.ts`, `src/shared/ipc/schema.ts`), `src/shared/ipc/wire.ts` with `wire-manifest.json` and `wire-fingerprint.json`, `docs/charter.md`, and their tests.

**Interfaces.** Exposes every schema under Interfaces "M1", and, filled, `TranscriptSummary.continuedIn`, the event `fs.continued`, and the successor's holder from a parked record. Consumes M0's fixtures and its answer 6 (whether `fs.bind`'s `earlier` is declared).

**Decisions.** Design §1 and §2 carry them. Local to this milestone: `continuedIn` is read from the tail window alone, the last qualifying row; `fs.continued` is sent on the transition (a pair first resolved) and for every resolved pair at the registry's first read after a start; the parked record's first-seen time, which bounds `PARK_RESOLVE_MS`, is kept per pid and dropped when the record goes or stops being parked; `JobStateSchema` stays loose and gains nothing (the job's `sessionId` is already named). The chain follower's list of record types that carry nothing keeps `continued-in`: the row draws nothing in a transcript. The charter's two edits ("The charter's entry") are committed here, with the change to X1's canonical file.

**What it does not touch.** The index, the driver, the renderer, beyond their schemas. Nothing consumes the new facts yet, so behaviour is unchanged.

**What it proves.** A7's registry half, and:

- The wire's gate (`src/shared/ipc/wire.test.ts`) holds the new minor and every new shape; a record, a delivery and a state without the new keys still parse, and each with them parses.
- `summarize` on M0's old transcript answers `continuedIn: Y`; on a transcript with no such row, and on one whose row names its own id or sits under another file's id, it answers null.
- A parked record with a readable job and a live worker: the three events, in order, with the worker's pid on Y's holder.
- A parked record with a readable job and no worker record: Y held with `pid: null`; when the worker registers, one more `fs.holderChanged(Y)` with its pid; when it has not registered within the bound, `fs.holderChanged(Y, none)`.
- A worker's record going while the terminal stays parked: `fs.holderChanged(Y, none)`, and the parked pointer does not hold Y again.
- A parked record with no readable job: X stays a terminal's; the job appearing within the bound gives the three events; the bound passing gives `fs.holderChanged(X, none)` alone.
- A job written after the registry last read `jobs/` is found by the parked record's own read.
- A spare, and a parked record, are never holders of their own `sessionId`.

### M2 — The index: one record, re-pointed

**What exists at its end.** The index continues a session. Fed M1's events and summaries in any order, it ends with one record: the app id from before, the successor's engine id, the owner's state kept, `continuedFrom` naming the old id. The engine host is bound to the described transcript.

**What it touches.** `src/services/index/migrations.ts` (the table), `sessions.ts`, `source.ts`, `session-search.ts`, `src/services/sessions/record-actions.ts`, `src/services/owner/folds.ts`, `src/services/spine-root.ts` (`currentTranscriptOf`, the driver's `transcript`), and their tests.

**Interfaces.** Consumes `TranscriptSummary.continuedIn`, `fs.continued` and the schema of `SessionRecord.continuedFrom` (M1). Exposes `Sessions.continueSession`, `continuedFrom` filled on every record the index answers, the resolving `Sessions.getByEngineId`, `Sessions.describedSessionOf`, and the binding by described transcript.

**Decisions.** Design §3 carries them. Local to this milestone:

- The continuation check runs inside `upsertFromSummary`, after the facts are written, so every path that applies a summary runs it, the absorbed row's stored summary included.
- A summary of a superseded id is handled before the lookup by engine id: it updates the row that describes it, and is otherwise dropped, answering that row with `created: false` and `advanced: false`.
- How the described transcript's id is stored is the builder's choice (a column through `ADDED_COLUMNS`, null meaning the engine id, or the stored summary's `sessionId`); the search joins need it in SQL.
- `continuedFrom` is filled with one read per listing, not one per row.
- The source handles `fs.continued` after the queued discoveries of both ids (`applyBefore`), as it does for a holder event.
- The facts that wait (§3) are held in the source by successor id, read back from the stored summaries at its start, and dropped at its stop.
- Take over (`src/renderer/src/sessions/record-ops.ts` and the session service's resume) is read once against the undo rule: its resume must read the record after the job's holder ended. If it reads the record before, that order is corrected here.
- `bindRow` is not changed, and a re-point does not go through it: `bindRow` makes the old transcript a row of its own, which is the opposite of what a continuation wants.

**What it does not touch.** The driver (it still drops and recreates on the new id; sends in flight are still lost until M4). The renderer.

**What it proves.** A5, A6 and A9 at the unit level, A7's index half, and in `sessions.test.ts` and `source.test.ts`:

- Each order ends with one row, the same app id, engine id Y and the owner's state kept: X's summary then Y's; Y's then X's; `fs.continued` then both summaries; both summaries with no event; a chain X → Y → Z in each order of the three.
- Each row of §3's table, with what is recorded.
- The binding names X until Y's summary arrives, then Y; `bindings()` answers the same.
- No fork lineage forms; a pair whose rows both carry the owner's state stays two rows with E3's lineage.
- Roots that differ split the two and mark the entry `apart`, and a later summary of X does not merge them again.
- A row whose holder is `self` is not re-pointed.
- The source's rules: the successor's holder is on the row after the re-point; X's summary with Y neither held nor on disk continues nothing, and Y's holder arriving later continues it; that holder ending before Y has a transcript undoes it, and the row is X's again with X's remembered holder or none; a holder event for a superseded id changes no row.
- A fact that waited when the app quit is applied after a restart once its successor is held, with no change to X's transcript.
- A row in phase 1 reads as indexed for search, and `currentTranscriptOf` answers X's path for it; the stored folds of a continued session are read from each chain id's file.
- The first prompt and an engine title survive phase 2.
- Deleting a continued session trashes every chain id's files, and nothing comes back at the next scan.
- The one rescan runs once.

### M3 — The transcript across the seam

**What exists at its end.** With a pane open on a continued session, the successor's first prompt and reply appear under the history from before the move, with nothing drawn twice and the reader's place kept. Drill-ins into rows from before the move still open.

**What it touches.** `src/engine-host/fs/service.ts` and its tests; `src/renderer/src/transcript/model/` tests; and, only if M0's answer 6 says the fork does not copy sidecars, `src/engine-host/fs/bindings.ts`, `sidecars.ts`, `subagents.ts`, `workflows.ts`, the spill reader, and `source.ts`'s `flushBindings` (which then sends `earlier`).

**Interfaces.** Consumes the binding by described transcript (M2), M0's two fixtures (X, Y), and, where declared, the schema of `fs.bind`'s `earlier` (M1).

**Decisions.** Design §4. The switch needs no new host code if `bind`'s existing re-follow holds for this case; this milestone's first act is the host test below, and code follows only where it fails. Tail-first is cut by a rebind today (`eventsSnapshot`'s check); that stays.

**What it does not touch.** The chain follower's reading of one file. The renderer's reducer, unless the continuity test fails.

**What it proves.** A2 at the unit level, and:

- Host: a follow of X, then a bind of the same app id to Y once Y exists, follows Y; every event X's backfill gave is given again by Y's with the same id, equal but for `sessionId`; a tail-first read after the bind reads Y.
- Renderer: a transcript state fed X's events and then Y's whole backfill has each row once, in order, and the rows it had are the same objects.
- If `earlier` is built: the agent listing and an agent's transcript for a row from before the move are found after the bind; a spill path under the old id's directory is read.

### M4 — Lane A across the move

**What exists at its end.** The driver follows a continued session in place. The ticket's test passes: the old bridge refuses a send with `moved`, the hold re-points, the successor's bridge receives the send under a new key, it enters, and its entry follows.

**What it touches.** `src/services/lane-a/driver.ts`, `deliveries.ts`, `state.ts`, `src/services/spine-root.ts` (the hold), `test/support/fake-bridge.ts` (a bridge that says `moved` and refuses with it), and their tests.

**Interfaces.** Consumes `SessionRecord.continuedFrom` as the index fills it (M2) and the schemas of `LaneADelivery.code`, `resentAs` and `LaneAState.moving` (M1). Exposes those three filled, `MOVING_REASON`, `MOVED_REASON`, `MOVE_WINDOW_MS`.

**Decisions.** Design §5 carries the tables. Local to this milestone:

- One window, `MOVE_WINDOW_MS`, bounds the drain, the wait of a `moved` refusal for its re-point, and the wait for the successor's bridge; it is a `LaneATiming` value so tests shorten it.
- The session's follow reads the transcript the record describes (`locate`), which changes at phase 2 with no change of engine id; a follow whose path changed starts its ledger again.
- A carried send keeps its `at`.
- The two lanes' entries are reported together until the old lane's expire (`keepMs`).
- `accepted(engineSessionId)` still matches the current id only: a request raised under the old id cannot be answered after the move.

**What it does not touch.** The renderer: until M5 the strip shows a carried send's old entry as "Not sent", and the composer gives way to the holder's notice for the seconds of the move. The remote adapter.

**What it proves.** A3, A4 and A8 at the unit level, in `driver.test.ts`, `deliveries.test.ts` and `state.test.ts` against the fake bridge:

- The ticket's test, as above.
- A send the old bridge took before the move and settles `refused`/`moved` on the drain is carried once; one it names `entered` on the drain is entered and not carried; one with no fate by the window's end is `unconfirmed`.
- A send refused `moved` before the re-point answers `laneA.send` as not refused, and is carried when the re-point comes; with no re-point in the window it settles `refused` with code `moved`.
- Sends queued behind another at the re-point arrive at the successor in their order, under seqs counted from the successor's own.
- No `laneA.changed` carries `null` between the two bridges; the state in between is `starting` with `moving` set and `MOVING_REASON`, and `moving` is absent from every state outside a move.
- A send made during the window waits and is posted once the successor's bridge is live; with no bridge by the window's end it is refused `no-bridge`.
- A fold whose stream or snapshot says `moved` gives `bridge: 'none'` with `MOVED_REASON`, and a send is refused with no key.
- A successor held with no pid whose bridge is not up yet is not read as its process having gone.
- A changed engine id that is not a continuation still drops and creates; a continuation undone (the engine id back to the old one, held by nobody) drops the session, and its waiting sends are refused.

### M5 — The window, and the move end to end

**What exists at its end.** The window shows the move as one session carrying on, and `e2e:lane-a` plays the recorded move against a running MAWS.

**What it touches.** `src/renderer/src/stores/lane-a.ts`, `src/renderer/src/composer/PendingSends.tsx`, `src/renderer/src/session/controls/controls-for.ts` and `lane-a.ts` (the composer kept while moving), `src/renderer/src/tools/agents/model/scheduled.ts` and `task-list.ts`, `src/renderer/src/stores/usage.ts`, `src/renderer/src/transcript/view/Transcript.tsx` with `src/services/files/named.ts` (a drill-in's conversation), `e2e/lane-a.spec.ts`, `test/support/` (the staged move), and their tests.

**Interfaces.** Consumes M2's `continuedFrom`, M4's `code`, `resentAs`, `moving` and the two reasons. Exposes `PENDING_SEND.moved`.

**Decisions.** Design §6, and the three forks' recommendations unless the owner has ruled. Local to this milestone:

- **The e2e plays fixtures, with no engine running.** `e2e:lane-a` drives a fake bridge on a scratch sminos home with no `claude` process, and the repository has no rig that runs the real sminos plugin under Electron. The case stages M0's baseline with the store fixture: X's transcript and a terminal's registry record, a fake bridge for X; then the move (the `continued-in` row, the parked record, the job's state, the worker's record, a second fake bridge for Y, the first saying `moved`); then Y's transcript. The real engine's part is M0's.
- The task-list rule follows M0's answer 11.

**What it does not touch.** The glyph and the holder's words (fork 1). The endpoint.

**What it proves.** A1 to A9 as written, in `e2e:lane-a` on the Mac lane and in the unit suite, and:

- The strip: an entry whose delivery gains `resentAs` takes the new key and reads the carried line; it leaves when the new delivery enters; a carried send that is then refused reads "Not sent" with its reason.
- A durable job made under the old id reads as this session's; the usage pin made under the old id is found; a file link from a drill-in drawn before the move opens after it.
- A held session whose state is `moving` has a composer whose send is open and whose other controls are closed with the reason; one whose state is `starting` without it has the holder's notice, as today.

### M6 — Other machines' viewers keep the row

**What exists at its end.** A person viewing the session from another machine keeps the row and the open pane across the move, and can send to it.

**What it touches.** `src/endpoint/rl10/members.ts`, `src/endpoint/plane-a.ts`, the seam where a device's id becomes a `SessionTarget` (`src/endpoint/sources.ts` and its callers), `test/endpoint/rl10/members.test.ts`, `test/endpoint/subscriptions-a.test.ts`, `e2e/remote.spec.ts`.

**Interfaces.** Consumes `SessionRecord.continuedFrom` through `session.list` (M2).

**Decisions.** Design §7. Local to this milestone:

- It opens by reading, in the endpoint and against sminos's fake (`test/endpoint/rl10/fake-sminos.ts`), how each lane A act names its session in what the device signed, and writes what it finds into §7. If an act cannot reach the successor without the endpoint changing signed bytes, or the listing rule needs a change to sminos's `member` frame or to the org protocol, the milestone stops and returns to this document's author: those are decisions across repositories.
- The record is read as lane B's is: at a member's arrival and when the spine says a record changed.
- No capability is added: the viewer's build needs nothing new.

**What it does not touch.** sminos. The org protocol. The viewing machine's main and renderer.

**What it proves.** A10 in `e2e:remote` on the Mac lane, the whole of Acceptance again, and in the endpoint's tests:

- A member for Y, with the spine's record naming X before it, reports under X's listing; X's `gone` withdraws nothing.
- X's `gone` before Y's member, with the record saying X is superseded, holds the listing for the bound, and withdraws it when the bound passes with no member.
- A `full` subscription on the listing gets a snapshot, not `unavailable`, when the member's session changes.
- A member for Y arriving before the record names the chain lists under Y; when the record names it, Y's own listing is withdrawn and X's carries the member.
- A lane A member with no `continuedFrom` lists under its own id, as today.

## Concrete Steps

All from the worktree's root.

Class 1a, at the end of every milestone:

    scripts/ci-gate.sh <worktree> --gates static,unit,probes --class1a linux

It prints one line per gate and ends `GREEN <run-url>` or `RED <failed>/<total> <run-url>`.

One file while iterating (never the whole suite as a gate, which the script runs):

    pnpm exec vitest run src/services/index/sessions.test.ts
    node --test spikes/protocol-probe/bg-move.test.mjs

After a wire change:

    pnpm wire:manifest

`src/shared/ipc/wire.test.ts` then holds the new `WIRE_MINOR`; before the manifest is regenerated it fails naming the minor to set.

The e2e groups, on the Mac lane (M5, M6):

    scripts/ci-gate.sh <worktree> --runner macos --gates e2e:lane-a
    scripts/ci-gate.sh <worktree> --runner macos --gates e2e:remote

M0's probe, on a machine with engine 2.1.333 installed, tmux, and a checkout of the doperpowers repository at sminos 1.71.1 or later. The scripts take the engine binary, the sminos plugin directory and a scratch root from the environment, and write a run directory holding the scratch home, the debug log and a report:

    BGMOVE_ENGINE=<engine binary> BGMOVE_SMINOS=<sminos plugin dir> BGMOVE_ROOT=<scratch dir> python3 spikes/protocol-probe/bg-move/registry.py

A run that reached the move prints the old and the successor ids; the report's `moved_3s.transcripts` shows the old transcript with one `continuedIn` id.

## Interfaces and Dependencies

What must exist, by name, at the end of the milestone that makes it.

**M1, every shape on the wire** (declared here, with the one bump; filled by the milestone named).

- `src/shared/wire/store.ts`: `TranscriptSummarySchema` gains `continuedIn: SessionIdSchema.nullable().optional()`. Absent from a producer of an older build. (Filled by M1.)
- `src/shared/ipc/schema/fs.ts`: the event `'fs.continued': z.strictObject({ sessionId: SessionIdSchema, successor: SessionIdSchema, jobId: z.string().nullable() })`. (M1.)
- `src/shared/graph/session.ts`: `SessionRecordSchema` gains `continuedFrom: z.array(SessionIdSchema).min(1).optional()`. (M2.)
- `src/shared/ipc/schema/lane-a.ts`: `LaneADeliverySchema` gains `code: z.string().optional()` (a refusal's code, as `LaneASendOutput` already has) and `resentAs: DeliveryKeySchema.optional()`; `LaneAStateSchema` gains `moving: z.literal(true).optional()`. (M4.)
- Only if M0's answer 6 says the fork does not copy sidecars: `fs.bind`'s binding gains `earlier: z.array(SessionIdSchema).optional()`. (M3.)

**M1, the engine host.** `src/engine-host/fs/holders.ts`: `HolderDeps.continued?: (sessionId: SessionId, successor: SessionId, jobId: string | null) => void`; `export const PARK_RESOLVE_MS = 10_000`.

**M2, the index.**

- `src/services/index/sessions.ts`:
  - `continueSession(from: SessionId, to: SessionId, source: 'transcript' | 'registry'): { outcome: 'continued' | 'recorded' | 'absorbed' | 'apart' | 'kept-two' | 'none'; appId: AppSessionId | null }`;
  - `getByEngineId(sessionId)`: resolves a `joined` superseded id;
  - `describedSessionOf(appId: AppSessionId): SessionId | null`: the id of the transcript the record's facts describe; null with no engine session;
  - `withdrawContinuation(appId: AppSessionId): SessionRecord | null`: for a row that describes another transcript than its engine session's, names that transcript's session again and deletes its entry; null, and nothing done, for any other row;
  - `BindingChange.sessionId` and `bindings()[].sessionId` are the described transcript's id.
- `src/services/index/migrations.ts`: `session_continuations` as Design §3 writes it, in `ADDED_TABLES`.

**M4, the driver.**

- `src/services/lane-a/driver.ts`: `SessionHold` gains `continuedFrom?: readonly string[]`; `LaneATiming` gains `moveWindowMs` (default `MOVE_WINDOW_MS = 10_000`).
- `src/services/lane-a/state.ts`: `SessionFold.moved(): { successor: string | null; alias: string | null } | null`; `MOVING_REASON = 'moved to the background; connecting'`; `MOVED_REASON = (name: string | null) => string`, "the session moved to the background (← in the terminal)" and, with a name, "; it continues as <name>".

**M5, the window.** `PENDING_SEND.moved = 'Moved to the background · sending again'` in `src/renderer/src/composer/PendingSends.tsx`.

**M6.** `MOVE_LISTING_MS = 15_000` in `src/endpoint/rl10/members.ts`.

No new library is used.

## The charter's entry

M1 commits these two edits to `docs/charter.md`, with the change to X1's canonical file (`src/shared/graph/session.ts`). They describe the work as it stands when the branch lands.

At the end of §13's X1 paragraph:

> Amended 2026-12-01 (UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`), additive: the session record gains one optional field, `continuedFrom`, the engine session ids the app session had before its current one, oldest first, each superseded when the engine moved the conversation to a new session id in another process; absent means none. It is read from the index's table `session_continuations`, added through `ADDED_TABLES` with no `user_version` change. A build that does not know the key drops it and keeps the record. Nothing but a continuation the engine's own files state adds an entry, and nothing removes one while the record lives.

In §19, appended:

> - 2026-12-01 (owner; UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`): an app session follows its terminal session to the engine's background host. On engine 2.1.333, ← ("for agents") or `/background` in a terminal forks the conversation under a new session id in the background host's worker (`--fork-session --resume`), leaves the terminal's process as a viewer with its registry record parked (`parkedJobId`), and writes a `continued-in` row to the old transcript (`spikes/protocol-probe/findings-uxwave-940-bg-move.txt`). MAWS reads those two facts (D-1 holds: files the engine writes, nothing patched) and keeps one record: its engine session id becomes the successor's, X1's new `continuedFrom` names the ids before it, and a transcript the index holds as superseded makes no record. Three statements are narrowed by it. §4.4's rule that discovery makes a record per transcript does not hold for a superseded transcript. X11's disk rule (A-16) does not draw a continuation as a fork, since its superseded transcript is no family member; it stands for every other `--fork-session` copy. §4.3's holder rule gains one case: a live parked record makes its successor held as a background job, with no pid until the worker's own record is live. X2 gains, additively, the event `fs.continued`, `continuedIn` on the transcript summary, `code` and `resentAs` on a lane A delivery, and `moving` on a lane A state. A `/clear` typed in a terminal stays a new session. Alternative rejected: a new record for the successor that inherits the old one's state, which would move or alias everything keyed by the app id (drafts, attention items, side threads, reader state, tabs, layout).

## Decision Log

1. **2026-12-01, the verification.** This document gets one independent spec review; its execution section, having seven milestones, also gets the `doperpowers:adversarial-reviewer` agent's buildability review; the branch gets doperpowers:review-code at the xhigh rung at its end. The stakes set it: the work changes which engine session a record names, in the index every surface reads, and a wrong merge would hide a conversation's history or join two that are not one.
2. **2026-12-01, the owner.** Proceed now. M0 to M5 first; other machines' viewers (M6) last. The glyph's wording after the person returns to the terminal is the owner's call and is not decided here (Open forks, 1).
3. **2026-12-01, where the code corrected the findings brief.** Each is built into the section named.
   - *The successor's holder.* The brief had the index re-point "in the same step" as the registry's event, so that lane A never sees a holder of none. The code does not give that: `recompute` emits the old id's `none` before the successor's holder, the worker may not be registered when the park is first read, and the source applies a remembered holder only to a record discovery creates. The record would have no holder for the successor, lane A would drop it, and the composer would offer a resume. And a record re-pointed to a successor that never wrote a transcript and is no longer run would offer a resume of an id the engine cannot find. Design §2 (a parked record makes its successor held; the event order) and §3 ("A continuation needs a successor that exists") are the repair.
   - *"Never `null`".* `stateOf` answers `null` whenever the session has no `/status`, which is the case from the re-point until the successor's first probe. Design §5 defines the state reported in between and its bound.
   - *The composer during the move.* The brief's in-between state was `starting`. The window gives a held session a composer only while its bridge is `live`, and draws the holder's read-only notice otherwise, so every move would swap the composer for that notice for some seconds. Design §5 adds `moving` to the state and §6 keeps the composer on it.
   - *A `moved` refusal and the draft.* The brief resent every send refused `moved`. A send answered `refused` within `laneA.send`'s five seconds keeps its draft in the composer, so resending it too would send it twice. Design §5 holds the refusal until the re-point or the window's end.
   - *The check at phase 2.* The brief confirmed a continuation by "X's leaf is on Y's chain". The index holds head and tail windows only and cannot read a chain; and `rootUuid` is null when the head is all bookkeeping. Design §3 reduces the check to the two roots when both are known, and says what that misses.
   - *The titles.* `upsertFromSummary` overwrites the engine's titles from each summary, so a successor whose summary carries none would lose the session's title at phase 2. Design §3 carries them across.
   - *A move made before the upgrade.* A scan skips a transcript whose size and mtime the index holds, so a `continued-in` row written while an older build ran would never be read. Design §3 adds the one rescan.
   - *Deletion.* Deleting a continued session while its superseded transcript stays on disk would bring the session back at the next scan. Design §3 makes deletion cover the chain.
   - *The end-to-end test.* The brief's e2e pressed ← in a real engine. `e2e:lane-a` runs against a fake bridge with no engine, and no rig runs the real sminos plugin under Electron. M5 plays M0's fixtures; M0 holds the real engine's evidence.
   - *Other machines.* The brief gave the listing rule without its source. sminos's `member` frame carries no earlier id, and a viewer is served by sminos through the endpoint, not by MAWS's driver; the chain comes from the spine's record, which the endpoint already reads. The brief's test path `src/endpoint/rl10/members.test.ts` does not exist; the tests are under `test/endpoint/`.
   - *The old bridge's `/status`.* It does not change at the move (the probe's report), so `classify` cannot see it; `moved` is read from the stream alone.

## Outcomes & Retrospective

Pending: written at the finish, after the whole-branch review.
