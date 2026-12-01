# An app session follows its terminal session to the background host (2026-12-01)

> **Ticket:** board ticket #940, "Lane A: an app session follows its terminal session moved to the background host (← in the terminal)".
>
> **Root:** `docs/charter.md`. **Child:** the UX wave (§3, "The UX wave"), board ticket 940; it has no C-number. **Parent pin:** the charter's blob `254d00aa419ca4504aa17c4582d583837fca6990`, read at master `03aef00536b0747391b71b0c8507e1e283d44436`. This document amends X1 (the session record) additively, X2 (the wire) additively and the charter's holder rule, each by a dated line that M1 commits to the charter ("The charter's entry" below). D-1 binds: the engine is read, never patched.
>
> **Written against:** branch `ux-wave/continued-session` at that master commit. Every statement below about what the code does was read there and names its file and symbol. The design input was a findings brief written at master `d7715642`; where the code disagreed with it, the code won, and Decision Log 3 lists each place.
>
> **The other side:** sminos 1.71.1 (the doperpowers repository, pull request 682, branch `ux-wave/bg-move`), whose bridge says when a session left its process. What MAWS relies on from it is under Terms, "The bridge's contract".

## Purpose

A person works in a terminal session that MAWS shows and drives. They press ← ("for agents") in that terminal, or run `/background`. The engine then moves the conversation to its background host: a new process, under a new session id, that carries the conversation on. The terminal's own process stays up only as a viewer of it.

Today MAWS does not follow. The row the person was looking at goes quiet and reads idle, its transcript stops where the move happened, and a message sent from MAWS is refused ("Not sent: the session moved to the background…") or, a moment later, would resume the old conversation in a second process. When the person next types in the terminal, a second row appears under the first, drawn as its fork.

After this work the app session follows the move. It stays one row, with the same open pane, draft and reading place. Its transcript carries on from where it was. Messages sent from MAWS reach the conversation in its new process, in the order they were sent, and a message that was on its way when the move happened is sent again there instead of being lost, and never twice. No second row appears.

To see it working: the `e2e:lane-a` group plays a recorded move against a running MAWS (M5), and the fixtures it plays were recorded from the real engine (M0). The owner's own check is to press ← in a terminal session shown in MAWS, send a message from MAWS, and see it answered in the same row.

## Progress

- [x] (2026-12-01) The owner approved the design: proceed now, M0 to M5 first, and other machines' viewers (M6) as the last milestone.
- [x] (2026-12-01) This document written against master `03aef0053`, and reread by its author (step 2 of execspec).
- [x] (2026-12-01) The owner ruled on the three open forks: the glyph stays, the three strings are used as written, the transcript gets no mark at the seam (Decision Log 4).
- [x] (2026-12-01) The independent spec review and the adversarial buildability review of the execution section: both returned needs-attention, nineteen findings between them, every one taken (Decision Log 5). The document was rewritten for them and reread by its author.
- [ ] M0 — The move on disk: the rig, fixtures and the open facts.
- [ ] M1 — The wire's shapes, and the engine host's facts.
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
- **Holder**: who runs a session now, on the record: `self` (MAWS), `terminal`, `background_job` or `none`. **Custody**: a `background_job` holder with a job id and no pid, which this design gives a session for at most ten seconds while a move is under way (Design §2). It says "held" and names no process.
- **Lane A**: a session some other process holds (a terminal, a background job), which MAWS drives through that process's sminos bridge. **Bridge**: the socket `<sminos home>/bridge/<engine session id>.sock` the sminos plugin serves from inside the session's process. **Driver**: `createLaneADriver` in `src/services/lane-a/driver.ts`, which probes each such session's bridge, reads its state stream and posts to it.
- **Send**: a message a person typed in MAWS for a lane A session, posted as the bridge's `deliver` op under a delivery key (`{writer, seq}`). Its states are in `src/services/lane-a/deliveries.ts`. **Strip**: the list above the composer of sends whose fate was not known when the send answered (`src/renderer/src/composer/PendingSends.tsx`).
- **The move**: ← or `/background` in a terminal. **Old session** (X): the engine session before it. **Successor** (Y): the session the background host runs after it. **Parked**: the terminal's registry record after the move, which keeps X's id and gains `parkedJobId`.
- **Continuation**: the fact "X continues in Y", held by the index. **Superseded**: X, once the index holds that fact. **Chain**: an app session's superseded ids, oldest first, then its current one.
- **Described transcript**: the transcript whose facts (path, size, title, last line) a record holds. It is normally the record's own engine session's. Between the move and the successor's first prompt it is still X's.
- **Re-point**: to change which engine session an app session names, keeping the app session.

**The bridge's contract** (sminos 1.71.1; `sminos/hooks/mods/bridge-moved.tsx` and `bridge.tsx` there). MAWS relies on exactly this:

- The state stream says `{type: 'session', phase: 'moved'}` once the bridge learns its session left, and again with `successor`, `alias` and `socket` as each becomes known.
- The stream's snapshot carries the same under `sessionInfo.moved`, also after a resync.
- A `deliver` posted after that is answered `{ok: false, code: 'moved', error, successor?}`. The bridge answers this before it looks at its mark of keys already taken, so the answer says only that **this post** did not enter.
- A send the bridge had taken and not entered settles on the stream as `{type: 'delivered', key, outcome: 'refused', code: 'moved', successor?}`, exactly once. A delivery has one fate: a key the stream names refused never entered.
- `GET /status` of the old bridge does not change: it still answers `ready` with the old session id (the registry probe's report). The move is never read from `/status`.

## What the engine does

Recorded on engine 2.1.333 by the probe rig (seven runs; M0 commits the rig, the fixtures and the findings file). Times are after the ← keypress.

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
- **The pane says the session ended.** When X's holder goes, the host's follower of X supplies the exit the transcript lacks (`ChainFollower.supplyExit`), and the renderer closes the open turn and ends its agents.
- **Nothing reads the links.** `summarize` does not read `continued-in`; the chain follower lists it among record types that carry nothing; the registry reads `parkedJobId` only to leave the record out.

## Design

### 1. What says a session continued

The index decides "X continues in Y" from the engine's own files, which MAWS already reads. There are two facts. Either names the successor; §3 says when a named successor is followed ("When a fact is applied").

1. **X's `continued-in` row.** `summarize` reads it from the tail window into `TranscriptSummary.continuedIn`. It is on disk for good, so a MAWS that was not running at the move reads the same fact at its next scan. A row counts only when its `sessionId` is the file's own id and its `continuedInSessionId` is another id, so a row a future engine copies into another file names nothing. And it counts only while it is the transcript's last word: no row with a `uuid` follows it in the tail window. A transcript someone resumed and wrote to after the move no longer says it continued, so a scan made long after does not join a conversation that has since gone its own way.
2. **The parked registry record.** A live record with `parkedJobId: J` names its successor through `jobs/J/state.json`'s `sessionId`, or through a live record whose `jobId` is J. `HolderRegistry` reports it as `fs.continued {sessionId: X, successor: Y, jobId: J}`, and only while Y is held (§2). This is the fast path: it arrives with the holder change, in the order §2 fixes.

The bridge's `moved` is **not** a trigger. It arrives about three seconds after both facts, only from sminos 1.71.1 or later, it is not durable, and it is the transport's word and not the engine's. It has two other jobs (§5): it closes the old bridge to sends, and its keyed `moved` refusals say a send certainly did not enter.

The successor's transcript is not a trigger either. It carries no link, and a repeated root uuid is what any `--fork-session` copy shows.

*Weighed and lost: triggering on the bridge's `moved`.* It would need no host change. It loses because a session with an older sminos, or with none, would never follow, and a MAWS started after the move would not know.

### 2. Who holds a session during the move

The record must never read "held by nobody" between the move and the worker's registration. If it did, lane A would drop the session and the composer would offer a resume of a conversation that is running elsewhere. The registry is where the facts are read together, so the registry closes the gap.

A parked record is never the holder of its own session as a terminal: its process is a viewer, and MAWS must never signal it as if it ran the conversation. What it gives instead is **custody**: the holder `{kind: 'background_job', pid: null, jobId: J}`, which the X1 schema already allows. For a live, foreign, non-spare record P with `sessionId: X` and `parkedJobId: J`, first read parked at time t:

| What the registry can read | X's holder | Y's holder | `fs.continued` |
|---|---|---|---|
| The worker's record is live (it names `jobId: J`), so Y is known | none | the worker's: `{background_job, pid: <worker>, jobId: J}` | sent |
| The job's state names Y, no worker record, within `PARK_RESOLVE_MS` (10 s) of t | none | custody | sent |
| Nothing names Y yet, within the bound | custody | — | not sent |
| No worker record, past the bound, whatever the job's state says | none | none | not sent |

- Custody only bridges the worker's start. After the bound, and whenever the worker's record later goes, the parked pointer holds nothing, so a terminal left parked on a stopped job does not keep a session held, and a job file that appears late names a successor nobody runs: nothing is reported for it until a worker's record is live.
- Both uses of the bound are checked at the registry's poll, which runs every two seconds while any holder is known, so each can run that much over.
- A parked record whose job the registry's table lacks reads that job's state itself before deciding. `refresh` reads `sessions/` and not `jobs/`, and the two directories have separate watch events, so without this a job written a moment earlier would look missing.
- **Custody cannot be signalled or stopped.** It names no process. The registry's fresh read (`fs.holders`, `HolderRegistry.liveNow`), which every guard of a destructive action asks, answers custody as a row, so a session in custody reads as held there too. Take over, delete and archive refuse a session in custody; Take over never falls through to "released" for it and never signals the parked terminal (§3, "Guards").

**The order of events within one recompute** is fixed, because the index applies them in arrival order:

1. `fs.holderChanged(Y, …)`;
2. `fs.continued(X → Y)`;
3. `fs.holderChanged(X, none)`.

`fs.continued` is sent when a pair is first held, and for every held pair at the registry's first read after a start (the index treats a repeat as nothing new).

*Weighed and lost: letting X's holder go to `none` and having the index or the driver wait.* A grace period in the index leaves the record reading resumable for its length; a grace period in the driver leaves the sidebar and the composer showing an idle session. The registry is the only place that can say the true thing, "held, by the background job". *Also lost: keeping the parked terminal as X's holder until the successor is known.* Take over signals a terminal holder's pid, which here is the viewer's process.

### 3. One record, re-pointed

The app session is kept and its engine session id is changed. Everything the person holds is keyed by the app id, so nothing they hold moves.

*Weighed and lost: a new record for Y that inherits the old row's state, with the old row hidden.* It keeps "one transcript, one record". It loses because drafts, attention items, side threads' parents, reader state, the open tab, layout, the strip and remote subscriptions are all keyed by app id and would each have to move or be aliased; the window open on the old row would have to navigate; and until Y's first prompt there is no Y record to move to. Re-pointing touches the smaller set of things keyed by engine id, and has a precedent in `bindRow` (the `/clear` rebind).

**The store.** A table added through `ADDED_TABLES` (no `user_version` change, so an older build still opens the file):

    CREATE TABLE IF NOT EXISTS session_continuations (
      engine_session_id TEXT PRIMARY KEY,          -- the superseded id, X
      app_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE,
      successor TEXT NOT NULL,                     -- Y
      state TEXT NOT NULL,                         -- 'joined' | 'apart'
      summary TEXT,                                -- X's last summary (JSON), null when the index never held one
      source TEXT NOT NULL,                        -- 'transcript' | 'registry'
      at TEXT NOT NULL
    );

A `joined` entry is keyed to the row X is part of. An `apart` entry is keyed to X's own row; it resolves nothing and joins nothing, and only keeps the fact from being applied again.

**`continueSession(X, Y, source)`** is one transaction, idempotent, and gives the same final state whatever order the facts arrive in. Write R(X) for the row whose engine id is exactly X. Write T(Y) for the row Y resolves to: the row whose engine id is exactly Y, or failing that the row a `joined` entry records Y against. T(Y) is what makes a chain independent of order: when Y was already joined to a later session's row, X joins that row, not a row at Y that no longer exists.

Three guards come first:

- **An entry for X already exists** (`joined` or `apart`): nothing. The fact is already applied, or was refused for good.
- **A row MAWS itself holds is never re-pointed.** If R(X)'s holder is `self`, nothing happens and nothing is recorded; the fact stays in the row's stored summary and is met again at the next start. MAWS's own process is the session's live source, and re-pointing under it would aim its record at another process.
- **X equal to Y** is nothing.

| R(X) | T(Y) | What happens |
|---|---|---|
| a row | none | R(X) is re-pointed to Y; X is recorded `joined` against it. |
| none | a row | X is recorded `joined` against T(Y), so X never becomes a row. |
| a row | another row | **Merged** if one of them may be absorbed (below); otherwise nothing is merged and nothing is recorded: both rows stay, drawn as today (E3's fork), logged once per pair per run. |
| none | none | Nothing. |

**A merge** keeps one row and deletes the other, in the one transaction:

- R(X) survives when T(Y) may be absorbed; else T(Y) survives when R(X) may be absorbed.
- The survivor's engine id is T(Y)'s (the chain's latest), and it takes T(Y)'s transcript facts when T(Y) has them (its stored summary is applied as a summary is). When T(Y) has none, the survivor still describes X: phase 1.
- Every continuation entry of the deleted row moves to the survivor, and X is recorded `joined` against it.
- The family's root and birth time follow the rule below ("The family").

**What may be absorbed.** `Sessions.bare` is not the test: it reads four tables, and a row it calls bare can still hold the person's choice of channel (`owner_channel_sessions`, which cascades away with the row) or an artifact's link (`library_links`, which is not a foreign key and would be left naming a row that is gone). A row may be absorbed only when it is bare **and** no table of the index that names an app session holds anything of the owner's for it. Each such table is classed once, with a reason: *derived* (rebuilt from the transcript or the registry, such as the search text state: dropped with the row) or *the owner's* (a choice, an answer, a link: its presence refuses the merge). A table not classed counts as the owner's. A test reads the schema itself, so a table added later fails it until it is classed. Nothing but continuation entries is moved between rows: a row with anything of the owner's is never deleted, and the two stay two.

A second move (Y continues in Z) re-points the same row again. `continuedFrom` is read by following `successor` links back from the record's engine id, so it does not depend on the order the entries were written in.

**The re-point itself** writes `engine_session_id = Y` and, in the same transaction, the successor's holder ("When a fact is applied"). The row keeps its transcript facts (path, size, mtime, summary, titles, last line), which are X's. This is phase 1.

**Phase 1: from the continuation until Y's transcript exists.**

- The record names Y. Lane A, the task board and the holder all follow Y at once.
- The described transcript is still X. The pair the index hands the engine host (`onBinding`, and `bindings()` for `fs.scan`'s `known`) names the **described** transcript's id, with the record's engine id beside it as `runsAs` when the two differ (§4 uses it). So the host keeps following X, which holds the whole conversation so far, and never follows a file that does not exist.
- A summary of X still updates the row (its `cost-state` when the terminal exits).
- **A fork or a side thread made now copies the described transcript.** `forkIntent` (`src/services/sessions/record-actions.ts`) and the side thread's launch (`src/services/sessions/service.ts`) take their source's engine session from the record, and the launch resumes it with `fork: true`; Y has no transcript to copy. Both name the described transcript's session instead.

**Phase 2: Y's first summary arrives.**

- `upsertFromSummary(Y)` finds the row by engine id and writes Y's facts, and X's last summary is kept in X's entry. The described transcript is now Y, and the binding moves to Y with no `runsAs`. `FsStateService.bind` already stops the followers of the old pair and follows the new transcript.
- From then on a summary of X is **ignored**: `upsertFromSummary` answers that it was, and its caller does nothing more with it. Today `IndexSessionSource.discovered` queues the search text job, keyed by app id, before it reads the answer; an ignored summary of X would replace Y's queued job with X's and leave the continuation unsearchable.

**The first prompt and the titles are carried across, not overwritten**, on a row that has a `joined` entry: its first prompt is kept (continuing does not change how a conversation began, and Y's head window may hold only bookkeeping); an engine title (`custom_title`, `ai_title`) that Y's summary does not carry keeps the stored one. The cost is that a custom title cleared in the successor does not clear in MAWS; M0 says whether the fork copies title rows, which would make this moot.

**The family.** E3's disk rule groups rows by `root_uuid` and takes the earliest-born (`transcript_birthtime_ms`) as the original (`refoldFamily`). Y's file is born at its first prompt, later than any fork made of X before the move, so writing Y's birth time on the row would make a real earlier fork the family's original and draw the continued session as its fork. On a row with a `joined` entry these two columns belong to the conversation, not to the current file: `root_uuid` keeps a known value (a later summary fills it only when it is null), and `transcript_birthtime_ms` keeps the earliest the chain has shown. A merge gives the survivor the same: a known root, the earlier birth.

**The check.** Wherever a continuation would put X and Y on one row and both transcripts' root uuids are known and differ, Y does not repeat X's history. Then the two are kept apart, which is `/clear`'s outcome: the row that names Y keeps its app id and holds Y's facts, X's summary is upserted as a row of its own, and X's entry is `apart`. The check is weaker than it looks, and is stated for what it is: `rootUuid` is read from the head window only and is null for a transcript whose first 64 KiB are bookkeeping, which a fork's opening `file-history-snapshot` rows can make it. With either root unknown the continuation stands. The engine's own fact (`--fork-session --resume`) is the reason to trust it; the check guards a future engine that continues without copying.

**When a fact is applied.** A record must never name a successor that nothing runs and nothing wrote: it would offer a resume of a session id the engine cannot find. And a record whose old session is still held must never be re-pointed to a successor the registry has not yet spoken of: for a moment it would name Y with no holder, and lane A would drop a live session. The store does not know the registry, so `IndexSessionSource`, which remembers each id's holder, decides. Both triggers pass through the same rule.

A fact "X continues in Y" is applied when either holds:

- **(a)** the registry holds Y: a holder is remembered for Y (custody counts); or
- **(b)** Y has a transcript in the index (T(Y) is a row), the registry has spoken since the engine host last started (the source's `folded`), and no holder is remembered for X.

Otherwise the fact **waits** in memory. (b)'s last clause is what tells "Y not checked yet" from "Y checked and not running": while X is still held the registry has not read the move, and its next read either reports Y held, which is (a), or ends X's holder, after which the absence of a holder for Y is its answer.

- A waiting fact is tried again when a holder is first remembered for Y, when Y's transcript is first discovered, when X's holder ends, and when the registry is folded at a sync.
- A scan does not summarise an unchanged transcript again, so at each start the waiting facts are read back from the index: every row whose stored summary carries `continuedIn` and whose engine id has no entry.
- `fs.continued` passes (a) by construction (§2's order), and is applied through the same rule, never apart from it.

**The id and its holder are written together.** The re-point (or the merge) and the holder of the row's new engine id, as the registry last reported it or `none`, are one index transaction, and the index announces a record once per transaction. So nothing that observes records ever sees the successor's id with the old session's holder, or with `none` while the registry holds it. Today a remembered holder is applied only when discovery creates a row.

**A phase-1 continuation whose successor stops being held is undone.** When the holder of a row's engine id ends (by an event, or by the fold of the registry at a sync) while the row still describes another transcript, `withdrawContinuation` names the described transcript's session again, deletes that entry, and puts that session's remembered holder on the row; the fact goes back to waiting. The row is then the old session's, resumable as it was before the move, which is all that exists.

**A superseded session that runs again is its own session again.** After the move the old transcript is still on disk, and `claude --resume X` in another terminal starts a live process on it, which then diverges from Y. A holder event that names a `joined` superseded id with a live process (a pid) says so. If the row still describes X (phase 1), the continuation is undone as above. Otherwise X's entry becomes `apart` and X's kept summary is upserted as a row of its own, which E3 draws as a fork of the continued one. Without this rule X's later turns would be ignored as a superseded transcript's, and deleting the continued session would trash a live session's file. A holder event that names a superseded id with `none`, or with custody, touches no row (`setHolder` matches the exact id).

**A later `/clear` takes the old ids with the history.** After X continues in Y, MAWS may resume Y itself, and a `/clear` there re-binds the app session to a new id N: `bindRow` keeps the app id for N and makes Y's transcript a history row of its own. X belongs with Y. In the same transaction `bindRow` moves the row's continuation entries to that history row, or deletes them when no history row is made. So `getByEngineId(X)` answers the history row, its `continuedFrom` names X, deleting it trashes X's and Y's files, and deleting the app session that went on to N touches neither.

**Lookups by engine id resolve superseded ids.** `Sessions.getByEngineId(X)` answers the row a `joined` entry records X against. Its callers (the sheet's `sessionOf` and `bindings.of`, the channel journal, the task board's `byEngineId`, `yield`) then keep an open question or a task that names X on the same session. The store's own writes (`upsertFromSummary`, `setHolder`, `markTranscriptRemoved`) match the exact id or the described transcript, never through this.

**What reads by engine id and must read the described transcript or the chain:**

- the search index's joins (`src/services/index/session-search.ts`: `st.session_id = s.engine_session_id`) read the described transcript's id, so a row in phase 1 does not read as un-indexed;
- `currentTranscriptOf` (`src/services/spine-root.ts`) and the driver's `transcript` dependency answer the described transcript's path while the record's own does not exist;
- deletion and trash (`src/services/sessions/record-actions.ts`) enumerate every chain id's files. This one is load-bearing: a deleted session whose superseded transcript stayed on disk would be discovered again and come back;
- the owner's stored folds (`src/services/owner/folds.ts`) read the current id's file, then each earlier one's.

**Guards.** A destructive action asks the registry afresh (`holderAuthority` in `src/services/sessions/holders.ts`, which calls `fs.holders`), and must ask about everything it will act on:

- Delete and archive ask about **every id of the chain**, not the current one alone. A live holder of any of them refuses the action. Deletion trashes the whole chain's files, so a process on X must veto it even in the instant before the rule above has set X apart.
- A session in custody is held: delete and archive refuse it as they refuse any foreign holder.
- Take over (`releaseHolder` in `src/services/sessions/take-over.ts`) refuses a holder with no pid, with the existing reason `changed` and the words "The session is moving to the background; try again in a moment." It treats a missing registry row as "released" only when the fresh read holds no custody row either. Once the worker's record is live, Take over stops the job by its id as today; the holder's end then undoes a phase-1 continuation, so the resume that follows names X, and that resume must read the record after the holder ended.

**One rescan.** A build before this one stored X's summary without `continuedIn`, and a scan skips a transcript whose size and mtime the index holds. So once per index, keyed in `index_meta` as `rescanFolderlessOnce` is, every engine row's stored mtime is set to -1, and the next scan summarises each transcript again (one head-and-tail read per transcript, once; migration 4 did the same). A move made under the older build is then followed, or left as two rows where either carries the owner's state.

**X1 gains `continuedFrom?: SessionId[]`**: the record's superseded ids, oldest first, absent when there are none, `joined` entries only. It is what the driver reads to tell a continuation from a new conversation (§5), what the window reads for the keys that would go stale (§6), and what another machine's endpoint reads (§7). A change of it goes out under the cause `facts`: `SESSION_CHANGE_CAUSES` is a closed enum on the wire, so a new cause would be a wire major.

### 4. The transcript across the seam

Y is read alone, from its start, once it exists. Event ids come from record uuids (`uuid`, `uuid#n` in `src/engine-host/fs/backfill.ts`), Y repeats X's uuids, and the renderer skips an event whose id it has seen (`applyEvents` in `src/renderer/src/transcript/model/reduce.ts`). So the repeated history is dropped as seen and only the continuation is added: no reset, no second copy, and the reader's place holds. `lastSeen.messageUuid` stays valid for the same reason. Two events are keyed by the engine session id and not by a uuid: `session:<id>:started`, which Y's backfill gives anew and which only sets the working directory, and `session:<id>:exited`, below.

*Weighed and lost: reading Y appended to X.* It would need a chain follower across two files, tail-first across the seam, and rewinds that cut into the copied prefix. It buys nothing, since Y holds the whole chain.

**A handoff is not an end.** A follower supplies `process.exited` at the transcript's leaf when no live process holds its session (`ChainFollower.supplyExit`, asked through its `holders` option, and again at `refold` when the registry says the holder went). At the move X's holder goes, so today the pane closes the open turn and ends its agents, though the conversation is running. The follower of a transcript must count the conversation as running while its successor is:

- **from the registry itself**: while a parked record's pair X → Y is held (§2), or X is in custody, X counts as run. The host refolds X's follower the moment X's holder goes, before the index has heard anything, so this cannot wait for the binding;
- **from the binding**: a follower bound with `runsAs: Y` asks about Y's processes as well as its own. This covers a fresh backfill in phase 1 when the parked terminal has since exited and only the worker remains, and the registry's change of Y's holder reaches that follower as its own session's does.

When Y's holder ends in phase 1 the continuation is undone (§3), the binding loses `runsAs`, and the follower supplies the exit then, once.

**The chain reaches the host at a cold start too.** At a start the index binds through `fs.scan`'s `known` list and not through `fs.bind`. Whatever a binding carries beyond the pair (`runsAs`, and `earlier` below) is carried by a `known` entry too, so a host that starts with an unchanged index holds the same as one that heard the bind.

Two things M0 decides here:

- **Sidecars.** A session's subagent transcripts, tool-result spills and workflow files live under `<projectDir>/<session id>/`. If the fork's directory does not hold copies of X's, then once the binding moves to Y the agent listing and drill-ins into rows from before the move would find nothing. In that case a binding gains an optional `earlier` (the chain's superseded ids), and the host's sidecar readers look in the bound id's directory and then in each earlier one's, newest first. If the fork copies them, nothing is added.
- **Rows after `continued-in`.** If a turn running at the move still writes rows to X after the `continued-in` row, the design holds as long as every such row that belongs to the conversation is also in Y (M0's question 4 says how that is judged). If one is in X only, it would be lost from view at phase 2; that goes back to this document's author before M1 starts.

### 5. Lane A across the move

The driver keeps one `Session` per app session. `SessionHold` gains `continuedFrom`, and `observe` gains one case.

**`observe(hold)`, for an app session the driver already holds as `s`:**

| The hold | What the driver does |
|---|---|
| no foreign holder | drops the session (as today) |
| the same engine id | probes again if the holder changed (as today) |
| another engine id, and `hold.continuedFrom` includes `s`'s | **re-points `s` in place** (new) |
| another engine id, not a continuation | drops and creates (as today: a `/clear` in a terminal is a new conversation, and so is a continuation undone) |

**The re-point**, in one step:

1. The old bridge's state stream stops feeding the fold and becomes a **drain**: it is read only for `delivered` lines that name the old lane's open sends. It is closed when none is open, when it ends by itself, or `MOVE_WINDOW_MS` (10 s) after the re-point, whichever comes first. It is never probed or reconnected.
2. The session takes the successor's id: a new socket path, a fresh `SessionFold`, no status, no launches, no agents, and its follow restarted. Watches are told to start over, as a watch whose stream reconnects is told today, and reopen on the successor's bridge when it answers.
3. A new delivery lane is made for the successor. It takes sends at once and **posts none until the successor's bridge is live**.
4. The successor's bridge is probed.

**Keys do not repeat across the move.** A key is `{writer, seq}`; the writer is the machine's (`maws/<machine>`), and seqs count per engine session (`fileSeqStore`). A successor counted from 1 would hand out keys the old session already used, and the strip, which finds a send's delivery by its key alone, could not tell a carried send from an older entry it still holds. So the successor's counter starts past the old session's last allocated seq. Its bridge holds no mark, so any starting number is accepted. No key is ever reused within an app session.

**The state reported during the move is never `null`, and says it is a move.** `stateOf` answers `null` today whenever it has no `/status`, and the renderer reads `null` as "the session left lane A" and marks open strip entries "May not have arrived". From the re-point until the successor's bridge is live, the driver reports a state with `bridge: 'starting'`, `moving: true`, the reason `MOVING_REASON`, no ops and no controls, and both lanes' deliveries. `moving` is a new optional field of `LaneAState`. It is needed because the window gives a held session a composer only while its bridge is `live` (`portFor` in `src/renderer/src/session/controls/controls-for.ts`) and otherwise draws the holder's read-only notice: without it the composer would be replaced by that notice for the seconds of every move. While `moving` is set, `laneA.send` takes words into the successor's lane; every other op is refused with `MOVING_REASON`.

If the successor's bridge is not live `MOVE_WINDOW_MS` after the re-point, `moving` is dropped and the session reads as any session whose bridge is missing or starting does today; sends still waiting are refused `no-bridge`. During the window a missing bridge is not read as the holder's process having gone, and a holder in custody is never read so.

**What becomes of the old lane's sends: places.** Every send of the old lane that has not settled keeps its **place**, in the order the sends arrived, at the head of the successor's lane. A send made after the re-point takes the next place behind them. The successor's lane posts one send at a time, in place order, and never posts past a place whose fate on the old bridge is still unknown. So a send queued behind another never enters before it, and a message typed during the move never overtakes either.

A place is in one of three conditions:

- **carried**: the send certainly did not enter on the old bridge. It is a send of the successor's lane under a new key: the same text, the same `laneA.send` waiter if one is still open. Its old entry stays, settled `refused` with `code: 'moved'` and `resentAs: <the new key>`. It is never posted again under its old key: that key has its fate, refused, and one key has one fate.
- **held**: what the old bridge did with the send is not known. Nothing is posted for it, and nothing behind it is posted, until the drain names its key or the window ends.
- **released**: the send entered on the old bridge, was refused there for another reason, or is left `unconfirmed`. Nothing is posted for it and the places behind go on.

What decides the condition is what MAWS can know, and only two things prove a send did not enter:

| What MAWS knows of the send | Its place |
|---|---|
| never posted (queued behind another) | carried |
| its **first** post was answered refused with code `moved` | carried |
| the stream named its key `refused` with code `moved` | carried |
| posted with no answer yet, or taken (`submitted`) | held. The drain names its key: `refused`/`moved` → carried at its place; `entered` → released, entered; another refusal → released, refused. The window ends first → released, `unconfirmed`, with Send again. |
| an earlier post of it was lost (a timeout, a closed socket, a 503 or 504), **whatever a later post was answered**, `moved` included | held, the same way: only its key on the stream carries it |

The last row is the bridge's contract read closely: it answers `moved` before it looks at its mark of keys already taken, so a `moved` answer to a retry proves only that the retry did not enter. The first copy may have entered with its answer lost, and carrying the send then would deliver it twice.

A held place delays the sends behind it by at most the window. That is the price of the order.

**A `moved` refusal is not final at once.** When a send is refused with code `moved` and the session has not been re-pointed, the send keeps the state it had and waits up to `MOVE_WINDOW_MS` for the re-point, and its lane posts nothing more to that bridge: every send it holds waits the same way. If the re-point comes, each takes its place by the table. If it does not, a send the table would carry settles `refused` with code `moved` and the bridge's words, and the person has Send again; one the table would hold settles by its key on the stream, or `unconfirmed`. The reason for waiting is the composer: a send answered `refused` within `laneA.send`'s five seconds keeps its draft in the editor, and a send the driver later carried as well would be sent twice.

The stream's `code` and `successor` are folded (today `fate` drops both), `LaneADelivery` gains `code` and `resentAs`, and `DeliveryLane.entries` reports them.

**`moved` outranks live.** The old bridge still answers `/status` as ready. The fold reads `session` `moved` and the snapshot's `sessionInfo.moved`, and a session whose fold says moved is not live: its state is `bridge: 'none'` with the reason `MOVED_REASON`, every op is refused with code `moved`, and a send is refused before a key is taken, so its draft stays. This is what a person meets when neither engine fact arrived (an engine host of an older build): the composer gives way to the holder's notice, which already draws a bridge's reason under its line (`HolderNotice`), and nothing is lost. When the continuation does arrive, the re-point proceeds as above.

### 6. The window

- **The strip.** An entry whose delivery gains `resentAs` takes the new key and follows the new delivery. While that delivery is on its way it reads "Moved to the background · sending again"; it leaves when the words enter, like any other. Dismissing a waiting entry hides it and cancels nothing, as today; a carried entry keeps its hidden mark.
- **The composer stays during the move.** `portFor` gives a held session its lane A controls while its state is `live` or `moving`. While `moving`, the send capability is open and every other capability is closed with the state's reason, "moved to the background; connecting"; a send made then waits in the successor's lane, and is on the strip if it has not entered when `laneA.send` answers.
- **A row that could not follow** (its bridge said `moved`, no continuation came) shows the holder's notice with the reason "the session moved to the background (← in the terminal)", followed by "; it continues as <name>" when the bridge named one.
- **The row** is one row. Its glyph comes from the holder as today: after the move a row with no live bridge reads "Live as background job", also once the person is back at the terminal's prompt. The engine's registry does not change when they return, so MAWS cannot tell the agents view from the prompt.
- **A holder in custody offers no actions**: `HolderActions` draws neither Take over nor Attach for a holder with no pid.
- **The transcript gets no mark at the seam.** The person made the move themselves, and the conversation reads on unbroken.
- **The sheet's panel opens the sheet an item came from.** Once X resolves to the continued session (§3), two sheet records, X's and Y's, can belong to one app session. The attention list already combines every record's questions (`feedSheetItems` in `src/services/sheet/attention.ts`), but the panel shows one sheet per app session, the first summary it finds (`localSheet` in `src/renderer/src/stores/sheet.ts`), so a question on the other would be listed and unreachable. Each line that opens the sheet (a waiting line, a Needs you row, a call's row) opens the sheet its own item names, which the item's id carries. Opened with no item, the panel shows the sheet of the record's current engine session, and failing that the newest chain id's that has one.
- **Keys that would go stale**, read from `continuedFrom`:
  - a durable scheduled job is this session's own when its `createdBySessionId` is any id of the chain (`scheduledRows` in `src/renderer/src/tools/agents/model/scheduled.ts`);
  - the usage account pin is looked up by the current id, then each earlier one, newest first (`src/renderer/src/stores/usage.ts`);
  - a drill-in left on screen across the move names the conversation it was drawn from (`childConversation` in `Transcript.tsx`), and the files service admits a link only from the conversation the session is bound to now (`src/services/files/named.ts`). It admits any id of the session's chain, and reads a subagent's rows as that conversation's own under whichever chain id M0 finds them carrying;
  - the task list a session with no live status reads is the engine session's (`task-list.ts`). M0 records which list the worker uses; if it is X's, the list id is the chain's first id.

The glyph, the three strings and the absence of a mark are the owner's rulings (Decision Log 4).

### 7. Other machines

A person viewing the session from another machine is served by sminos through the owning machine's endpoint, not by MAWS's driver. sminos keys a lane A member by its engine session id and its `member` frame carries no other id (`src/endpoint/rl10/members.ts`); after the move sminos says X is gone and sends a member for Y. The viewer's address for the session is the listing's id (`addressOf(row.machine, row.session)` in `src/renderer/src/stores/sessions.ts`), so today the viewer's row is withdrawn and another appears.

Two facts in the code bound what can be done:

- **The viewer signs the session id.** Every lane A act is sealed with the listing's id as `session`, `context.session` and `args.session`, and with the launch (`act` in `src/main/lane-a/remote.ts`). The endpoint reads those signed fields, requires them to agree, looks the member up by them and checks its launch (`draw` in `src/endpoint/rl10/link.ts`). So an endpoint that kept the listing under X while sminos serves Y could not deliver a viewer's act: the act names X, and the endpoint must not rewrite what a device signed.
- **The listing is one record at the hub**, read by every viewer, older builds included.

So the listing changes as it does today, and a capable viewer keeps the address:

- **The listing stays the engine's.** After the move the owning machine's listing for X is withdrawn and one for Y is made, as today. A viewer of an older build sees today's behaviour: the row is withdrawn and a new one appears, and everything it does works on the new row.
- **A capability, `rl2.lane-a-continued`**, listed by the endpoint and by the device, with `RL2_PROTOCOL.minor` moved (`apps/org-protocol/src/channel.ts`).
- **The endpoint tells a capable device which sessions continue which.** A new channel message, `continued {pairs: [{session, first}]}`, is sent after `caps` to a device that listed the capability, and again whenever the set changes. It holds, for each lane A member the endpoint holds whose spine record (read through `session.list`, as the endpoint already reads it) carries `continuedFrom`, the member's session and the chain's first id, cut to the sessions the device's member may list. It is the whole set each time.
- **The stable address is the chain's first id.** The viewer files a listing whose session a pair names under `addressOf(machine, first)`: the UI's identity, and the identity of every watch a page holds, stay what they were before the move. A listing withdrawn while a pair names its id as `first` is kept until the successor's listing arrives, for at most `MOVE_LISTING_MS` (15 s).
- **On the wire the viewer names the session that runs.** For an address a pair covers, the viewer's subscription and every act it seals name the pair's `session` (the current engine id) and that session's launch, which its subscription reports as today. A watch whose session changed subscribes again under the new id and gets a snapshot, which the watch already treats as a reset (`started` in `src/main/lane-a/remote.ts`), not as the session's end.
- **The endpoint resolves nothing.** It never maps an id a device named to another. An act sealed for X before the move stays an act on X: after the move there is no member X, and it is refused `unavailable`. It can never reach Y.

**Known limits.** A viewer whose link to the owning machine is down has no pairs: it sees today's behaviour until the link is up, when the pair arrives and the successor's row is filed under the old address again. And the successor's member can reach the endpoint before the owning machine's index has continued the session; for those seconds no pair names it.

An owning machine whose endpoint is older sends no pairs, and its viewers see today's behaviour.

### 8. When a fact or a build is missing

| What is missing | What the person gets |
|---|---|
| The engine host is an older build (no `continuedIn`, no `fs.continued`) | Today's behaviour, except that with sminos 1.71.1 the old row says where the session went and refuses sends up front (§5). |
| sminos older than 1.71.1 | The row follows from the engine's facts. A send the old bridge took at the move ends `unconfirmed`, or refused in that bridge's own words, with Send again, which reaches the successor. |
| MAWS was not running at the move | The next scan reads `continued-in` and continues the session when the successor has a transcript or is running. Otherwise the session stays the old one, which is all that exists. |
| The successor stops before anyone prompts it | The continuation is undone (§3): the row is the old session again. If the job later runs again, the waiting fact joins it then. |
| A job file appears long after the park, with no worker | Nothing: no holder, no event (§2). A worker's record, when one is live, continues the session. |
| The old session is resumed in a terminal after the move | It is a session of its own again, drawn as a fork of the continued one (§3). |
| Either row already carries the owner's state (a move made under an older build, the rows then used) | Two rows, as before. |
| An older build opens the index after a continuation | It ignores the table and `continuedFrom`; it sees X's transcript as a session of its own again. |

### 9. What this design leaves out

- A `/clear` typed in a terminal session stays a new row. It starts a new conversation, and nothing on disk says the new transcript continues the old.
- Where the answer to a question asked through the sheet before the move is delivered is sminos's thread's to decide; MAWS keeps the question on the session's list and reachable (§3, §6).
- A request the old bridge had raised and not settled is dropped with the old fold. The successor raises its own.
- Uploads made before the move stay under the old id's upload root and are swept after a day, as today.
- Sessions MAWS runs itself are not moved by ← (there is no terminal), and a row MAWS holds is never re-pointed (§3).
- A tab open on a row that a merge deletes closes, as a tab on any removed record does. Such a row is one discovery made moments before, with nothing of the owner's on it.

## Acceptance

Each item is behaviour someone can check. A1 to A9, A12 and A13 are run by M5 and again by M6; A10 by M6. A11 has two halves: the fixtures' own assertions from M0 on, and the real parser on the same fixtures from M1 on.

- **A1. One row.** In `e2e:lane-a`'s move case, after the staged move the sidebar lists one row for the conversation, with the app id it had before, nested under nothing, and the pane that was open on it is still open. No row with the successor's id as a separate session exists in `session.list`. With a real fork of the old session made before the move, the continued row is still the family's original and that fork is still drawn under it.
- **A2. The transcript carries on.** A turn open at the move stays open and a running agent stays running: no "ended" is drawn at the seam. After the successor's transcript is written with a new prompt and its reply, both appear after the last row from before the move. No row is drawn twice, and the transcript was not reloaded (the first row's element is the same node).
- **A3. Sends reach the successor.** A message typed in the composer after the move arrives at the successor's fake bridge as one `deliver`; the old bridge receives nothing after the re-point.
- **A4. A send in flight is sent again, once, in order.** A message the old bridge had taken before the move, which it then settles `refused` with code `moved`, arrives at the successor's bridge exactly once under a new key, ahead of a message queued behind it and of one typed during the move. Its strip entry reads the carried line and leaves when the words enter. It never reads "May not have arrived", the composer's draft is never restored for it, and the composer stays on screen through the move. A message whose first post was lost and whose retry is answered `moved` is not sent again by itself: it reads "May not have arrived" with Send again.
- **A5. Restart and rebuild.** After quitting and relaunching MAWS on the same profile there is still one row, naming the successor, and a drill-in into an agent from before the move still opens. With the index file deleted and the transcripts on disk, the scan makes one row, whichever transcript it reads first, for a chain of three as for a pair.
- **A6. The old transcript makes no row and disturbs nothing.** Appending a `cost-state` row to the old transcript after phase 2 changes nothing in `session.list`, and a search for a word of the continuation still finds the session afterwards.
- **A7. Never idle in between, never a dead successor.** From the parked record's appearance to the worker's registration the record's holder is never `none`, and the composer never offers a resume. No record the index announces names the successor with the old session's holder, or with `none` while the registry holds it. A record never names a successor that has no transcript and no holder. (Unit: the registry's table; the source's rule, with every order of one move's events.)
- **A8. The old bridge cannot be driven.** With a bridge that says `moved` and no continuation fact, the pane shows the holder's notice with the moved reason under it in place of the composer, and `laneA.send` answers `refused` with code `moved` and no key. (Unit and `e2e:lane-a`.)
- **A9. What named the old id still finds the session, and only it.** `getByEngineId(X)` answers the continued record; a board task recorded under X stays on the session's list. With one question open on X's sheet and one on Y's, both are listed and each opens its own sheet. After the session is resumed in MAWS and cleared (`/clear`), X resolves to the history row that holds Y, deleting that row trashes X's and Y's files, and deleting the app session that went on touches neither. A `/clear` in a session with no continuation behaves exactly as before (`bindRow`'s existing tests unchanged and green).
- **A10. Another machine's viewer keeps the row.** In `e2e:remote`, a capable viewer with the session's pane open sees the same row after the owning machine's session moves, its transcript continuing after a reset, and a message sent from the viewer after the move reaches the successor. An act the viewer sealed before the move never reaches the successor. A viewer that does not list the capability sees the row withdrawn and a new one appear, as today.
- **A11. The recorded move is what the code reads.** From M0: `pnpm test:probes` passes with the bg-move fixtures, whose own test holds that X's tail has one `continued-in` row naming Y and that every uuid of X is in Y, in order, with equal `parentUuid` and `timestamp`. From M1: the unit suite runs `summarize` on the same fixture file and gets `continuedIn: Y`.
- **A12. Nothing destructive acts on a session in custody, or on a chain something holds.** Take over, delete and archive are refused while the holder has no pid, and Take over signals no process then. Deleting a continued session is refused while a live process holds any id of its chain.
- **A13. A fork before the successor's first prompt has the conversation.** A fork, and a side thread, made of a session in phase 1 launch from the described transcript and hold its history.

## Execution

**Verification** (Decision Log 1). This document got one independent spec review, and, having more than one milestone, an adversarial buildability review of this section by the `doperpowers:adversarial-reviewer` agent; Decision Log 5 says what they changed. The branch is reviewed at its end by doperpowers:review-code at the xhigh rung, the multi-lens panel with one binding verifier.

**Constraints that bind every milestone.**

- **D-1.** The engine is never patched. Every claim about what it writes rests on a fixture under `spikes/protocol-probe/fixtures/` or on a new probe, never on this document alone. A milestone that needs an engine fact M0 did not record runs a probe and commits its fixture first.
- **The contracts.** X1 and X2 change only additively. A new optional property and a new event are additive; a new member of a closed enum (`LaneADelivery.state`, `LaneAState.bridge`, `SESSION_CHANGE_CAUSES`, a take-over refusal's `reason`) is a wire major and is not made. Every shape this document adds to the wire is declared in M1, with one `WIRE_MINOR` bump and the regenerated manifest and fingerprint (`pnpm wire:manifest`): the manifest's gate wants a shape and its increment together, and one bump keeps the branch one minor past master, as `docs/doperpowers/plans/2026-11-23-tool-choice.md` did. The number is one past master's when the branch lands; if master took a minor meanwhile, the merge takes the next. A later milestone that finds it needs another shape adds it with a bump of its own and says so in Interfaces. A branch whose wire is a minor past its merge base's gets the cross-build e2e group added to its gate run by the gate plan. M6's capability and message are RL2's (`RL2_PROTOCOL.minor`), a separate count.
- **The index.** A new table goes through `ADDED_TABLES` and a new column through `ADDED_COLUMNS`, with no `user_version` change (X15 allocates migration numbers; none is taken here).
- **The repository is public.** No path that names a person's account, no machine name, no email and no session text is committed. Fixtures are recorded with a scripted model stub under a scratch home, and every absolute path in them is rewritten to a neutral root before they are committed. Where the rig was first kept is in the executor's brief and nowhere in the repository.
- **The tokens guard.** A bare `#940` in a renderer source file reads to the guard as a hex colour. Code comments say "board 940".
- **Copy.** New words follow `docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "The pattern". The three strings are the owner's, as Interfaces writes them.
- **Light theme, tokens only**, for anything drawn.
- **Gates.** Each milestone ends green on class 1a: `scripts/ci-gate.sh <worktree> --gates static,unit,probes --class1a linux` (the Linux pool is down; `--class1a linux` names the hosted runner). Electron e2e groups run on the Mac lane only, never on a development laptop: `scripts/ci-gate.sh <worktree> --runner macos --gates e2e:<group>`, queued through CI-opt's queue. A touched unit file that is on the macOS-guarded list of `docs/doperpowers/plans/2026-10-14-gate-offload.md` adds `unit:darwin` to that run.
- **A failing check** is weighed against the base: one master already shows is not this work's to fix and is logged, not chased.

## Plan of Work

### M0 — The move on disk: the rig, fixtures and the open facts

A spike: its deliverable is knowledge and fixtures, no product code.

**What exists at its end.** The rig is in the repository and runs from it. The recorded move is in the repository as fixtures, a findings file answers each question below, a probes test holds the fixtures to the facts this design rests on, and every section of this document that an answer changes has been rewritten.

**What it touches.** `spikes/protocol-probe/bg-move/` (new: the rig), `spikes/protocol-probe/fixtures/uxwave/bg-move/` (new), `spikes/protocol-probe/findings-uxwave-940-bg-move.txt` (new), `spikes/protocol-probe/bg-move.test.mjs` (new).

**Its first act is to commit the rig.** The scripts that made the first seven runs live outside the repository, at the place the executor's brief names: a driver that runs the real engine in a tmux pty under a scratch home with a scripted model stub and the sminos plugin loaded from a checkout, a script that samples the registry, the jobs, the transcripts and each bridge's `/status`, and a small logging plugin. They are copied into `spikes/protocol-probe/bg-move/` with every machine path (the engine binary, the sminos plugin directory, the scratch root, the stub they import) taken from the environment or brought in beside them, and committed before anything is recorded. Every fixture M0 commits is made by the committed rig, so each can be made again at the next engine pin.

**What to record** (each a fixture set: the old transcript, the successor's, the registry and job records at each sampled moment, each bridge's `/status`, and the old bridge's stream):

1. The plain move (←, then a prompt to the successor, then the return): the baseline fixture M1 to M5 test against.
2. The registry at 100 ms steps through the first five seconds: the order of `parkedJobId`, `jobs/J/state.json`, the worker's record and the `continued-in` row.
3. `/background` instead of ←: does it write `continued-in` and park the terminal the same way?
4. A turn running at the move: is the successor born at once; is `continued-in` still within X's last 64 KiB once the turn is over; and are X's later rows in Y? If rows with a `uuid` follow the `continued-in` row in X, §1's "last word" guard would hide such a move from a scan, and that answer goes to this document's author with the others that change Design. This is judged after a stated point of completion (the turn's end as the debug log shows it, then five seconds of no write to either file), over **transcript-bearing rows** only: rows with a `uuid`, compared by uuid. Trailing bookkeeping in X (`last-prompt`, `cost-state` and the like, which carry no uuid) is expected and is no finding.
5. A lane A send queued in the old engine at the move: its fate on the old bridge's stream.
6. Does the fork's directory hold copies of X's `subagents/`, tool-result spills and workflow files, and which `sessionId` do a copied subagent file's rows carry? Does Y carry X's `custom-title` and `ai-title` rows? (Give X a custom title, a subagent and a spilled tool result first.)
7. A long session: does Y's first 64 KiB hold its root row, or only bookkeeping?
8. Do `/clear`, `/branch`, `--fork-session` or `--resume` ever write a `continued-in` row?
9. Removing the job (ctrl+x in the agents view, and `claude stop`): what becomes of the parked record, of Y, and of the terminal's session id? Which session is live afterwards is decided by an experiment, not by reading records: after the removal, and again after the return, a prompt holding a unique string is typed in the terminal, and the transcript that receives it is the answer.
10. ← pressed again after the return: does anything change on disk? Decided the same way, by a unique prompt.
11. Which `tasks/<listId>` the worker uses, and what `createdBySessionId` a durable job made before the move carries after it.
12. The terminal's exit after the move: what it writes to X and to the registry.
13. The worker ending before any prompt reached it (the job stopped, or retired idle): what the registry and the job's state then say, and what a later prompt to that job does.
14. A sheet question open at the move: which sheet record holds it afterwards, and where an answer given on the old record is delivered.

**Decisions.**

- Fixtures keep the engine's ids as recorded and the stub's text; paths are rewritten (constraints).
- The findings file states, per question, the answer, the fixture that shows it and how it was judged. **A question the evidence does not settle is written "inconclusive", never as a pass**, with what a further run would need; a design statement that rests on an inconclusive answer goes back to this document's author.
- An answer that contradicts a statement of Design is written into that section before M1 starts.
- Three answers stop the work and go back to this document's author: neither trigger of §1 holds for `/background`; a transcript-bearing row written to X after `continued-in` is not in Y, judged as question 4 says (§4); a command other than the move writes `continued-in` (§1's guard would then need more than the row).
- The probes test asserts on the fixture files alone. It imports nothing from `src/`: `summarize` does not read `continued-in` until M1, and M1's unit test is where the real parser meets the fixture (A11).

**What it does not touch.** `src/`, `e2e/`, `test/`.

**What it proves.** A11's first half. The verdict on each of the fourteen questions, written in the findings file and, where it decides something here (§2's order, §3's titles, check and run-again rule, §4's sidecars and late rows, §6's task list and sheet), in that section.

### M1 — The wire's shapes, and the engine host's facts

**What exists at its end.** Every shape this document adds to the wire is declared (Interfaces, "M1"), with the one `WIRE_MINOR` bump, and the charter carries its entry. The engine host reports the facts of Design §1 and §2: with M0's baseline fixture staged under a scratch config home, `fs.sessionChanged` for X carries `continuedIn: Y`, and the registry emits `fs.holderChanged(Y)`, `fs.continued(X → Y)`, `fs.holderChanged(X, none)` in that order. Its fresh read answers custody. Nothing fills or reads the other new shapes yet.

**What it touches.** `src/engine-host/fs/summarize.ts`, `src/engine-host/fs/holders.ts`, `src/engine-host/fs/service.ts` (the registry's sink to the wire), `src/shared/wire/store.ts`, `src/shared/graph/session.ts`, `src/shared/ipc/schema/fs.ts` and `lane-a.ts`, the event name lists (`src/shared/ipc/names/fs.ts`, `src/shared/ipc/schema.ts`), `src/shared/ipc/wire.ts` with `wire-manifest.json` and `wire-fingerprint.json`, `docs/charter.md`, and their tests.

**Interfaces.** Exposes every schema under Interfaces "M1", and, filled, `TranscriptSummary.continuedIn`, the event `fs.continued`, the holders of §2's table, and custody rows in `fs.holders`' answer. Consumes M0's fixtures and its answer 6 (whether a binding's `earlier` is declared).

**Decisions.** Design §1 and §2 carry them. Local to this milestone:

- `continuedIn` is read from the tail window alone, the last qualifying row.
- The parked record's first-seen time, which starts `PARK_RESOLVE_MS`, is kept per pid and dropped when the record goes or stops being parked.
- `liveNow` answers a custody row with the parked record's `cwd` and `entrypoint`, under the session custody is on.
- `liveCount` is unchanged: it still counts live records of a session, which a parked record is not. What a follower asks at the seam is M3's.
- `JobStateSchema` stays loose and gains nothing (the job's `sessionId` is already named).
- The chain follower's list of record types that carry nothing keeps `continued-in`: the row draws nothing in a transcript.
- The charter's edits ("The charter's entry") are committed here, with the change to X1's canonical file.

**What it does not touch.** The index, the driver, the renderer, beyond their schemas. Nothing consumes the new facts yet. One behaviour changes by itself: for up to ten seconds after a park a session reads as held by a background job with no pid where it read as held by nobody. Until M2 builds its refusal, Take over of such a session would stop the job by its id, as it does for any background job; it signals no process.

**What it proves.** A11's second half, A7's registry half, and:

- The wire's gate (`src/shared/ipc/wire.test.ts`) holds the new minor and every new shape; a record, a delivery, a state, a binding and a `known` entry without the new keys still parse, and each with them parses.
- `summarize` on M0's old transcript, read from the fixture file, answers `continuedIn: Y`; on a transcript with no such row, on one whose row names its own id or sits under another file's id, and on one whose row is followed by a row with a `uuid`, it answers null.
- Each row of §2's table: a live worker gives the three events in order with the worker's pid on Y's holder; a readable job with no worker gives Y custody, then one more `fs.holderChanged(Y)` with the pid when the worker registers, or `fs.holderChanged(Y, none)` when the bound passes first; no named successor gives X custody and no `fs.continued`, then the three events when the job appears within the bound, or `fs.holderChanged(X, none)` alone when it does not.
- A job state that first appears after the bound, with no worker: no event at all. A worker's record then going live: Y held and `fs.continued`.
- A worker's record going while the terminal stays parked: `fs.holderChanged(Y, none)`, and the parked pointer does not hold Y again.
- A job written after the registry last read `jobs/` is found by the parked record's own read.
- A parked record is never reported as a `terminal` holder, and a spare is never a holder.
- `fs.holders` answers a custody row for a session in custody, and none once the bound has passed.

### M2 — The index: one record, re-pointed

**What exists at its end.** The index continues a session. Fed M1's events and summaries in any order, it ends with one record: the app id from before, the chain's latest engine id, the owner's state kept, `continuedFrom` naming the old ids. The engine host is bound to the described transcript. The guards of destructive actions know custody and the chain.

**What it touches.** `src/services/index/migrations.ts` (the table), `sessions.ts`, `source.ts`, `session-search.ts`, `src/services/sessions/record-actions.ts`, `take-over.ts`, `holders.ts` and `service.ts` (the side thread's source), `src/services/owner/folds.ts`, `src/services/spine-root.ts` (`currentTranscriptOf`, the driver's `transcript`), and their tests.

**Interfaces.** Consumes `TranscriptSummary.continuedIn`, `fs.continued`, custody rows in `fs.holders`, and the schemas of `SessionRecord.continuedFrom` and a binding's `runsAs` (M1). Exposes `Sessions.continueSession`, `continuedFrom` filled on every record the index answers, the resolving `Sessions.getByEngineId`, `Sessions.describedSessionOf`, `Sessions.withdrawContinuation`, `upsertFromSummary`'s ignored answer, and the binding by described transcript with `runsAs`, on `onBinding` and in `bindings()`.

**Decisions.** Design §3 carries them. Local to this milestone:

- The continuation fact of a summary is handed to the source's rule after the summary's facts are written, on every path that applies a summary, the absorbed row's stored summary included.
- A summary of a superseded id is handled before the lookup by engine id: it updates the row that describes it, and is otherwise ignored.
- How the described transcript's id is stored is the builder's choice (a column through `ADDED_COLUMNS`, null meaning the engine id, or the stored summary's `sessionId`); the search joins need it in SQL.
- `continuedFrom` is filled with one read per listing, not one per row.
- The facts that wait are held in the source by successor id, read back from the stored summaries at its start, and dropped at its stop. The source handles `fs.continued` after the queued discoveries of both ids (`applyBefore`), as it does for a holder event.
- The classes of "What may be absorbed" are written beside the predicate, one line a table. The builder reads each table's writer before classing it; `owner_channel_sessions`, `owner_channel_marks`, `library_links`, `side_threads` (as child or as parent), `browser_activity` and `channel_entries` start as the owner's, and `session_text_state` with its chunks as derived. Where a table also holds rows written by default for every session (a channel row whose override is `inherit` and that holds no answer), the class is narrowed to the rows that carry a choice, and says so; otherwise two rows discovery made a moment apart could never be merged.
- `bindRow` changes in one place only: the move of the continuation entries at a rebind (§3). A re-point does not go through it: `bindRow` makes the old transcript a row of its own, which is the opposite of what a continuation wants.
- Take over's resume reads the record after the job's holder ended. If the code reads it before, that order is corrected here.

**What it does not touch.** The driver (it still drops and recreates on the new id; sends in flight are still lost until M4). The engine host's followers (the pane still reads "ended" at the seam until M3). The renderer.

**What it proves.** A5, A6, A9, A12 and A13 at the unit level, A7's index half, and in `sessions.test.ts`, `source.test.ts` and the services' tests:

- **Orders.** With no registry event, every order of X's and Y's summaries ends with one row, the same app id, engine id Y and the owner's state kept. A chain X → Y → Z in **each of the six orders** of its three summaries, with no registry event, ends with one row at Z to which `getByEngineId` resolves both X and Y, and `continuedFrom` reads `[X, Y]`; the same six orders with a pinned X row end on X's app id.
- **The table and the merge.** Each row of §3's table, with what is recorded; a merge moves the deleted row's entries to the survivor.
- **What may be absorbed.** A row `bare` calls bare that has a channel override, and one that has an artifact link, is not absorbed: the two rows stay, and the override and the link still read. The schema-derived test fails for an unclassed table.
- **When a fact is applied.** `fs.continued` then the summaries; X's summary with Y neither held nor on disk continues nothing, and Y's holder arriving later continues it; Y's summary arriving while X is still held continues nothing until the registry reports Y held or X's holder ends. Over every order of one move's events, **each record the index announces** names X with X's holder, or the successor with the successor's holder as the registry last reported it: none names the successor with `none` while the registry holds it.
- **A dead successor.** A job state that names Y with no holder event and no transcript continues nothing; a worker's holder then continues it. A holder ending before Y has a transcript undoes the continuation: the row is X's again with X's remembered holder or none. A fact that waited when the app quit is applied after a restart once its successor is held, with no change to X's transcript.
- **Run again.** A holder event with a pid for a superseded X in phase 2 sets X apart: X is a row of its own from its kept summary, drawn as a fork, and a later summary of X updates that row. The same event in phase 1 undoes the continuation.
- **`/clear` after a continuation.** X → Y, then a rebind of the row to N: the entries are on the history row that holds Y; `getByEngineId(X)` answers it; `continuedFrom` is `[X]` there and absent on N's row; deleting the history row trashes X's and Y's files, deleting N's row trashes neither.
- **The ignored summary.** After phase 2, with Y's search text job queued, a summary of X leaves that job queued, and a search for a word only Y holds finds the session once the job has run.
- **The family.** With a fork F of X born before the move, after phase 2 the continued row is the family's original and F its fork; `transcript_birthtime_ms` on the row is X's.
- **Phase 1.** The binding names X with `runsAs: Y` until Y's summary arrives, then Y with none; `bindings()` answers the same. The row reads as indexed for search, and `currentTranscriptOf` answers X's path. A fork intent and a side thread made then name X as their source's engine session.
- Roots that differ split the two and mark the entry `apart`, and a later summary of X does not merge them again. A row whose holder is `self` is not re-pointed. The first prompt and an engine title survive phase 2. The stored folds of a continued session are read from each chain id's file. The one rescan runs once.
- **Guards.** Delete and archive of a session in custody answer `held`. Take over of a session whose fresh read is a custody row answers `refused` with reason `changed`, and its `signal` and `runStop` seams are never called. Deleting a continued session while a live record holds X answers `held`; with nothing held it trashes every chain id's files, and nothing comes back at the next scan.

### M3 — The transcript across the seam

**What exists at its end.** With a pane open on a continued session, a turn open at the move stays open, and the successor's first prompt and reply appear under the history from before the move, with nothing drawn twice and the reader's place kept. Drill-ins into rows from before the move still open, after a restart too.

**What it touches.** `src/engine-host/fs/service.ts`, `holders.ts`, `bindings.ts`, `chain-follower.ts` and their tests; `src/services/index/source.ts` (`flushBindings` and the sync's `known` send what the binding carries); `src/renderer/src/transcript/model/` tests; and, only if M0's answer 6 says the fork does not copy sidecars, `sidecars.ts`, `subagents.ts`, `workflows.ts` and the spill reader.

**Interfaces.** Consumes the binding by described transcript with `runsAs` (M2), M0's two fixtures (X, Y), and the schemas of a binding's and a `known` entry's `runsAs` and, where declared, `earlier` (M1).

**Decisions.** Design §4. Local to this milestone:

- The re-follow at phase 2 needs no new host code if `bind`'s existing re-follow holds for this case; the host test below comes first, and code follows only where it fails. Tail-first is cut by a rebind today (`eventsSnapshot`'s check); that stays.
- What a binding carries beyond the pair is kept by app id, apart from the pair, so the scan's plain re-bind of a pair it already holds does not clear it.
- A follower's "is this session run" (`holders` in `ChainFollower`'s options) is answered by one registry question that counts the session's live records, its custody, a held successor of its parked pair, and its binding's `runsAs`. `pinned` (W7's contest) is not changed.
- A change of Y's holder pokes or refolds a follower bound with `runsAs: Y`, as a change of its own session's holder does.

**What it does not touch.** The chain follower's reading of one file. The renderer's reducer, unless the continuity test fails.

**What it proves.** A2 at the unit level, and:

- **No false exit.** Following X with a turn open and an agent running, the registry's X → `none` with the pair held delivers no `process.exited`. A fresh follow of X bound with `runsAs: Y`, the worker live and no parked record, delivers none at its backfill's end. Y's holder ending while still bound so delivers one, once.
- **The re-follow.** A follow of X, then a bind of the same app id to Y once Y exists, follows Y; a tail-first read after the bind reads Y.
- **Identity over the copy.** Every event of X's backfill whose id comes from a record uuid is given again by Y's backfill with the same id, equal but for `sessionId`. `session:Y:started` is asserted apart: it is new, and it is the only event of Y's copied part that X's backfill did not give.
- **Renderer.** A transcript state fed X's events and then Y's whole backfill has each row once, in order, and the rows it had are the same objects.
- **A cold start.** A host started fresh against an index already in phase 2, bound through `fs.scan`'s `known` alone, holds what the bind would have given; and against one in phase 1, supplies no exit while the worker lives.
- If `earlier` is built: the agent listing and an agent's transcript for a row from before the move are found after the bind, and after that cold start; a spill path under the old id's directory is read.

### M4 — Lane A across the move

**What exists at its end.** The driver follows a continued session in place. The ticket's test passes: the old bridge refuses a send with `moved`, the hold re-points, the successor's bridge receives the send under a new key, it enters, and its entry follows.

**What it touches.** `src/services/lane-a/driver.ts`, `deliveries.ts`, `state.ts`, `src/services/spine-root.ts` (the hold), `test/support/fake-bridge.ts` (a bridge that says `moved`, refuses with it before its duplicate mark as the real one does, and can lose a post's answer), and their tests.

**Interfaces.** Consumes `SessionRecord.continuedFrom` as the index fills it (M2) and the schemas of `LaneADelivery.code`, `resentAs` and `LaneAState.moving` (M1). Exposes those three filled, `MOVING_REASON`, `MOVED_REASON`, `MOVE_WINDOW_MS`.

**Decisions.** Design §5 carries the tables. Local to this milestone:

- One window, `MOVE_WINDOW_MS`, bounds the drain, the wait of a `moved` refusal for its re-point, a held place, and the wait for the successor's bridge; it is a `LaneATiming` value so tests shorten it.
- A send records whether any post of it was ever lost; that, and nothing later, is what makes a `moved` answer to it ambiguous.
- The successor's counter is seeded in `deliveries.json` at the re-point, before any key is allocated on it.
- The session's follow reads the transcript the record describes (`locate`), which changes at phase 2 with no change of engine id; a follow whose path changed starts its ledger again.
- A carried send keeps its `at`.
- The two lanes' entries are reported together until the old lane's expire (`keepMs`).
- `accepted(engineSessionId)` still matches the current id only: a request raised under the old id cannot be answered after the move.

**What it does not touch.** The renderer: until M5 the strip shows a carried send's old entry as "Not sent", and the composer gives way to the holder's notice for the seconds of the move. The remote adapter.

**What it proves.** A3, A4 and A8 at the unit level, in `driver.test.ts`, `deliveries.test.ts` and `state.test.ts` against the fake bridge:

- The ticket's test, as above.
- **Order.** A is taken by the old bridge, B is queued behind it, the hold re-points, C is sent, and the successor's bridge is live before the old bridge names A. Nothing is posted to the successor until A's key is named on the drain. Named `refused`/`moved`: the successor receives A, B, C in that order. Named `entered`: it receives B, C. Never named: it receives B, C when the window ends, and A is `unconfirmed`.
- **Proof.** A send whose first post is answered `moved` is carried. A send whose first post was lost and whose retry is answered `moved` is not carried by that answer: its key named `refused`/`moved` on the stream carries it once; `entered` leaves it entered and nothing is posted; nothing by the window's end leaves it `unconfirmed`. In no case does the successor receive a text twice.
- **Keys.** With the old session's counter at n, the first key on the successor is past n. A carried send, an unrelated send and one that arrives during the move all have distinct keys, also against an old entry the strip still holds, and each strip entry follows its own delivery.
- A send refused `moved` before the re-point answers `laneA.send` as not refused, and takes its place when the re-point comes; with no re-point in the window it settles `refused` with code `moved`, or `unconfirmed` where a post of it had been lost.
- No `laneA.changed` carries `null` between the two bridges; the state in between is `starting` with `moving` set and `MOVING_REASON`, and `moving` is absent from every state outside a move.
- A send made during the window waits and is posted once the successor's bridge is live; with no bridge by the window's end it is refused `no-bridge`.
- A fold whose stream or snapshot says `moved` gives `bridge: 'none'` with `MOVED_REASON`, and a send is refused with no key.
- A successor in custody whose bridge is not up yet is not read as its process having gone.
- A changed engine id that is not a continuation still drops and creates; a continuation undone (the engine id back to the old one, held by nobody) drops the session, and its waiting sends are refused.

### M5 — The window, and the move end to end

**What exists at its end.** The window shows the move as one session carrying on, and `e2e:lane-a` plays the recorded move against a running MAWS.

**What it touches.** `src/renderer/src/stores/lane-a.ts`, `src/renderer/src/composer/PendingSends.tsx`, `src/renderer/src/session/controls/controls-for.ts` and `lane-a.ts` (the composer kept while moving), `src/renderer/src/sessions/HolderActions.tsx`, `src/renderer/src/stores/sheet.ts` with the lines that open the sheet, `src/renderer/src/tools/agents/model/scheduled.ts` and `task-list.ts`, `src/renderer/src/stores/usage.ts`, `src/renderer/src/transcript/view/Transcript.tsx` with `src/services/files/named.ts` (a drill-in's conversation), `e2e/lane-a.spec.ts`, `test/support/` (the staged move), and their tests.

**Interfaces.** Consumes M2's `continuedFrom`, M4's `code`, `resentAs`, `moving` and the two reasons. Exposes `PENDING_SEND.moved`.

**Decisions.** Design §6. Local to this milestone:

- **The e2e plays fixtures, with no engine running.** `e2e:lane-a` drives a fake bridge on a scratch sminos home with no `claude` process, and the repository has no rig that runs the real sminos plugin under Electron. The case stages M0's baseline with the store fixture: X's transcript with a turn open and an agent running, a fork of X, and a terminal's registry record, with a fake bridge for X; then the move (the `continued-in` row, the parked record, the job's state, the worker's record, a second fake bridge for Y, the first saying `moved`); then Y's transcript. The real engine's part is M0's.
- The task-list rule follows M0's answer 11, and the sheet's routing is checked against M0's answer 14.
- The glyph and the holder's words are not changed (the owner's ruling).

**What it does not touch.** The endpoint and the viewing machine's remote adapter.

**What it proves.** A1 to A9, A12 and A13 as written, in `e2e:lane-a` on the Mac lane and in the unit suite, and:

- The strip: an entry whose delivery gains `resentAs` takes the new key and reads the carried line; it leaves when the new delivery enters; a carried send that is then refused reads "Not sent" with its reason.
- A held session whose state is `moving` has a composer whose send is open and whose other controls are closed with the reason; one whose state is `starting` without it has the holder's notice, as today. A holder with no pid draws no Take over and no Attach.
- The sheet: with a question on X's record and one on Y's, each waiting line opens its own sheet, and the panel opened with no item shows Y's.
- A durable job made under the old id reads as this session's; the usage pin made under the old id is found; a file link from a drill-in drawn before the move opens after it.

### M6 — Other machines' viewers keep the row

**What exists at its end.** A person viewing the session from another machine with a build that lists the capability keeps the row and the open pane across the move, and can send to it. Any other viewer sees what it sees today.

**What it touches.** `apps/org-protocol/src/channel.ts` (the message and the minor), `src/endpoint/capabilities.ts`, `src/endpoint/rl10/members.ts` (the pairs, from the spine's records), `src/endpoint/endpoint.ts` (sending them to a capable device), `src/main/machines/remote/capabilities.ts` and the link's state (holding a machine's pairs), `src/main/lane-a/remote.ts` (the session a watch and an act name), `src/renderer/src/stores/sessions.ts` (the address a listing is filed under, and the kept listing), `src/renderer/src/lane-a/remote-session.ts`, their tests under `test/endpoint/` and beside the sources, and `e2e/remote.spec.ts`.

**Interfaces.** Consumes `SessionRecord.continuedFrom` through `session.list` (M2). Exposes the capability `rl2.lane-a-continued` and the message `continued`.

**Decisions.** Design §7. Local to this milestone:

- The endpoint reads the spine's record as it does for lane B: at a member's arrival and when the spine says a record changed.
- The message is sent only to a device that listed the capability: an older device would close the channel on a message kind it does not know.
- A capable viewer with no pair for an address names the address's bare id on the wire, as today.
- `draw` is not changed. A test pins what it already does for an act that names a member that is gone.

**What it does not touch.** sminos. The hub and its records: the listing's shape does not change. `draw`.

**What it proves.** A10 in `e2e:remote` on the Mac lane, the whole of Acceptance again, and in the unit tests:

- The endpoint sends a capable device the pair for a continued lane A member, sends the set again when it changes, cuts it to what the device's member may list, and sends nothing to a device that did not list the capability.
- The viewer files a listing whose session a pair names under the pair's `first`; with both the old and the new listing present it draws one row; a listing withdrawn while a pair names it is kept for the bound and then dropped.
- A watch on the stable address subscribes under the pair's `session` when a pair arrives, and is told a reset, not an end.
- An act made after the move is sealed with the pair's `session` and that session's launch, and the endpoint hands it to sminos for the successor.
- An act sealed for X before the move, arriving after it, is refused `unavailable` and nothing is handed to sminos.
- A viewer with no pairs (an older endpoint, or a link that is down) files every listing under its own id, as today.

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

M0's probe, on a machine with engine 2.1.333 installed, tmux, and a checkout of the doperpowers repository at sminos 1.71.1 or later. The committed scripts take the engine binary, the sminos plugin directory and a scratch root from the environment, and write a run directory holding the scratch home, the debug log and a report:

    BGMOVE_ENGINE=<engine binary> BGMOVE_SMINOS=<sminos plugin dir> BGMOVE_ROOT=<scratch dir> python3 spikes/protocol-probe/bg-move/registry.py

A run that reached the move prints the old and the successor ids; the report's `moved_3s.transcripts` shows the old transcript with one `continuedIn` id. A run that did not reach the move is no evidence of anything.

## Interfaces and Dependencies

What must exist, by name, at the end of the milestone that makes it.

**M1, every shape on the wire** (declared here, with the one bump; filled by the milestone named).

- `src/shared/wire/store.ts`: `TranscriptSummarySchema` gains `continuedIn: SessionIdSchema.nullable().optional()`. Absent from a producer of an older build. (Filled by M1.)
- `src/shared/ipc/schema/fs.ts`: the event `'fs.continued': z.strictObject({ sessionId: SessionIdSchema, successor: SessionIdSchema, jobId: z.string().nullable() })`. (M1.)
- `src/shared/ipc/schema/fs.ts`: `FsBindingSchema` and `FsScanKnownSchema` each gain `runsAs: SessionIdSchema.optional()`, the record's engine session where it is not the described transcript's. (M2 puts it on `BindingChange` and `bindings()`; M3 sends it in `fs.bind` and in `known`, and reads it in the host.)
- Only if M0's answer 6 says the fork does not copy sidecars: the same two schemas gain `earlier: z.array(SessionIdSchema).optional()`. (M3.)
- `src/shared/graph/session.ts`: `SessionRecordSchema` gains `continuedFrom: z.array(SessionIdSchema).min(1).optional()`. (M2.)
- `src/shared/ipc/schema/lane-a.ts`: `LaneADeliverySchema` gains `code: z.string().optional()` (a refusal's code, as `LaneASendOutput` already has) and `resentAs: DeliveryKeySchema.optional()`; `LaneAStateSchema` gains `moving: z.literal(true).optional()`. (M4.)

**M1, the engine host.** `src/engine-host/fs/holders.ts`: `HolderDeps.continued?: (sessionId: SessionId, successor: SessionId, jobId: string | null) => void`; `export const PARK_RESOLVE_MS = 10_000`; `liveNow` answers custody rows.

**M2, the index.**

- `src/services/index/sessions.ts`:
  - `continueSession(from: SessionId, to: SessionId, source: 'transcript' | 'registry'): { outcome: 'continued' | 'recorded' | 'merged' | 'apart' | 'kept-two' | 'none'; appId: AppSessionId | null }`;
  - `upsertFromSummary(summary)`: answers `{ ignored: true }` for a superseded transcript no row describes, and otherwise what it answers today;
  - `getByEngineId(sessionId)`: resolves a `joined` superseded id;
  - `describedSessionOf(appId: AppSessionId): SessionId | null`: the id of the transcript the record's facts describe; null with no engine session;
  - `withdrawContinuation(appId: AppSessionId): SessionRecord | null`: for a row that describes another transcript than its engine session's, names that transcript's session again and deletes its entry; null, and nothing done, for any other row;
  - `BindingChange` and `bindings()`'s entries: `sessionId` is the described transcript's id, with `runsAs: SessionId | null` beside it.
- `src/services/index/migrations.ts`: `session_continuations` as Design §3 writes it, in `ADDED_TABLES`.

**M4, the driver.**

- `src/services/lane-a/driver.ts`: `SessionHold` gains `continuedFrom?: readonly string[]`; `LaneATiming` gains `moveWindowMs` (default `MOVE_WINDOW_MS = 10_000`).
- `src/services/lane-a/deliveries.ts`: `SeqStore` gains `seed(session: string, past: number): void`, which raises a session's last allocated seq to at least `past`, written before it returns.
- `src/services/lane-a/state.ts`: `SessionFold.moved(): { successor: string | null; alias: string | null } | null`; `MOVING_REASON = 'moved to the background; connecting'`; `MOVED_REASON = (name: string | null) => string`, "the session moved to the background (← in the terminal)" and, with a name, "; it continues as <name>".

**M5, the window.** `PENDING_SEND.moved = 'Moved to the background · sending again'` in `src/renderer/src/composer/PendingSends.tsx`.

**M6, RL2.**

- The capability `'rl2.lane-a-continued'`, in `ENDPOINT_CAPABILITIES` and `DEVICE_CAPABILITIES`.
- In `apps/org-protocol/src/channel.ts`: the endpoint's message `{ t: 'continued', pairs: { session: string; first: string }[] }`, and `RL2_PROTOCOL.minor` moved by one.
- `MOVE_LISTING_MS = 15_000`, where the viewer keeps a withdrawn listing.

No new library is used.

## The charter's entry

M1 commits these edits to `docs/charter.md`, with the change to X1's canonical file (`src/shared/graph/session.ts`). They describe the work as it stands when the branch lands.

At the end of §13's X1 paragraph:

> Amended 2026-12-01 (UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`), additive: the session record gains one optional field, `continuedFrom`, the engine session ids the app session had before its current one, oldest first, each superseded when the engine moved the conversation to a new session id in another process; absent means none. It is read from the index's table `session_continuations`, added through `ADDED_TABLES` with no `user_version` change. A build that does not know the key drops it and keeps the record. An entry is added only by a continuation the engine's own files state. It is removed when a continuation is undone before its successor wrote anything, it stops counting when its old session is run again or proves not to be repeated by its successor, and at a `/clear` it moves with the conversation to the record made for the old transcript. The holder `background_job` with a job id and no pid is custody, as §19's entry of the same date defines it.

In §19, appended:

> - 2026-12-01 (owner; UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`): an app session follows its terminal session to the engine's background host. On engine 2.1.333, ← ("for agents") or `/background` in a terminal forks the conversation under a new session id in the background host's worker (`--fork-session --resume`), leaves the terminal's process as a viewer with its registry record parked (`parkedJobId`), and writes a `continued-in` row to the old transcript (`spikes/protocol-probe/findings-uxwave-940-bg-move.txt`). MAWS reads those two facts (D-1 holds: files the engine writes, nothing patched) and keeps one record: its engine session id becomes the successor's, X1's new `continuedFrom` names the ids before it, and a transcript the index holds as superseded makes no record. Three statements are narrowed by it. §4.4's rule that discovery makes a record per transcript does not hold for a superseded transcript. X11's disk rule (A-16) does not draw a continuation as a fork, since its superseded transcript is no family member, and a continued record keeps its conversation's root and earliest birth time for the family's order; the rule stands for every other `--fork-session` copy, and for an old session someone resumes again after the move. §12 C4's *Holder detection* gains custody: a parked record is still never the holder of its own session as a terminal, but for at most ten seconds after it is first read parked it puts the holder `background_job` with its job's id and no pid on its successor, when the job's state names one and the worker has not registered, or on its own session, when nothing names a successor yet; past that bound only a live worker's record holds the successor. Custody names no process: it is never signalled or stopped, the registry's fresh read (`fs.holders`) answers it, and Take over, delete and archive refuse a session in it; delete and archive ask that read about every id of a record's chain. X2 gains, additively, the event `fs.continued`, `continuedIn` on the transcript summary, `runsAs` on a binding and on a scan's known entry, `code` and `resentAs` on a lane A delivery, and `moving` on a lane A state; RL2 gains the capability `rl2.lane-a-continued` and the message `continued`. A `/clear` typed in a terminal stays a new session. Alternative rejected: a new record for the successor that inherits the old one's state, which would move or alias everything keyed by the app id (drafts, attention items, side threads, reader state, tabs, layout).

## Decision Log

1. **2026-12-01, the verification.** This document gets one independent spec review; its execution section, having seven milestones, also gets the `doperpowers:adversarial-reviewer` agent's buildability review; the branch gets doperpowers:review-code at the xhigh rung at its end. The stakes set it: the work changes which engine session a record names, in the index every surface reads, and a wrong merge would hide a conversation's history or join two that are not one.
2. **2026-12-01, the owner.** Proceed now. M0 to M5 first; other machines' viewers (M6) last.
3. **2026-12-01, where the code corrected the findings brief.** Each is built into the section named.
   - *The successor's holder.* The brief had the index re-point "in the same step" as the registry's event, so that lane A never sees a holder of none. The code does not give that: `recompute` emits the old id's `none` before the successor's holder, the worker may not be registered when the park is first read, and the source applies a remembered holder only to a record discovery creates. And a record re-pointed to a successor that never wrote a transcript and is no longer run would offer a resume of an id the engine cannot find. Design §2 and §3 ("When a fact is applied") are the repair.
   - *"Never `null`".* `stateOf` answers `null` whenever the session has no `/status`, which is the case from the re-point until the successor's first probe. Design §5 defines the state reported in between and its bound.
   - *The composer during the move.* The brief's in-between state was `starting`. The window gives a held session a composer only while its bridge is `live`, and draws the holder's read-only notice otherwise, so every move would swap the composer for that notice for some seconds. Design §5 adds `moving` to the state and §6 keeps the composer on it.
   - *A `moved` refusal and the draft.* The brief resent every send refused `moved`. A send answered `refused` within `laneA.send`'s five seconds keeps its draft in the composer, so resending it too would send it twice. Design §5 holds the refusal until the re-point or the window's end.
   - *The check at phase 2.* The brief confirmed a continuation by "X's leaf is on Y's chain". The index holds head and tail windows only and cannot read a chain; and `rootUuid` is null when the head is all bookkeeping. Design §3 reduces the check to the two roots when both are known, and says what that misses.
   - *The titles.* `upsertFromSummary` overwrites the engine's titles from each summary, so a successor whose summary carries none would lose the session's title at phase 2. Design §3 carries them across.
   - *A move made before the upgrade.* A scan skips a transcript whose size and mtime the index holds, so a `continued-in` row written while an older build ran would never be read. Design §3 adds the one rescan.
   - *Deletion.* Deleting a continued session while its superseded transcript stays on disk would bring the session back at the next scan. Design §3 makes deletion cover the chain.
   - *The end-to-end test.* The brief's e2e pressed ← in a real engine. `e2e:lane-a` runs against a fake bridge with no engine, and no rig runs the real sminos plugin under Electron. M5 plays M0's fixtures; M0 holds the real engine's evidence.
   - *Other machines.* The brief kept the listing under the chain's first id at the owning machine's endpoint. A viewer is served by sminos through the endpoint, sminos's `member` frame carries no earlier id, and the viewer signs the session id it acts on, which the endpoint may not rewrite. Design §7 keeps the listing the engine's and the address the viewer's. The brief's test path `src/endpoint/rl10/members.test.ts` does not exist; the tests are under `test/endpoint/`.
   - *The old bridge's `/status`.* It does not change at the move (the probe's report), so `classify` cannot see it; `moved` is read from the stream alone.
4. **2026-12-01, the owner's rulings on the three open forks.** The glyph stays "Live as background job" after the move, also once the person is back at the terminal's prompt. The three new strings are used as written: "Moved to the background · sending again", "moved to the background; connecting", and "the session moved to the background (← in the terminal)" with "; it continues as <name>". The transcript gets no mark at the seam. Design §6 states each as the product's requirement.
5. **2026-12-01, the two reviews.** The independent spec review and the adversarial buildability review both returned needs-attention. Nineteen findings; all taken, each with its test in the milestone that owns it. What changed in the design:
   - *Sends.* (1) A `moved` answer proves a send did not enter only when it answers the send's first post, or when the stream names the send's key: the bridge answers `moved` before its duplicate mark, so a retry's `moved` says nothing of a first copy whose answer was lost. Such a send waits for its key or ends `unconfirmed` (§5's table). (2) Keys could repeat across the move, the writer being the machine's and seqs counting per engine session; the successor's counter now starts past the old session's (§5). (3) A send queued behind one in flight, or typed during the move, could enter first; every unsettled send now keeps its place and the successor's lane never posts past a place whose fate is unknown (§5, "places").
   - *The index.* (4) A chain rebuilt from summaries in the order Z, Y, X found no row at Y; a successor now resolves through its own continuation to the row it is joined to, and a merge moves the deleted row's entries (§3, T(Y)). (5) A job file that appeared long after the park re-pointed a row to a successor nobody ran; the registry reports a successor only while it is held, both triggers pass one rule, and the parked terminal never holds its own session as a terminal, which had been said two ways (§2's table; §3, "When a fact is applied"). (6) A summary of Y arriving before the registry read the move left a held session naming Y with no holder; a fact for a held X waits for the registry's word, and the id and its holder are one transaction (§3). (7) A `/clear` after a continuation left the old id's entry on the app session that went on to the new conversation; `bindRow` moves the entries with the history (§3). (8) `bare` passed rows holding a channel override or an artifact link; a merge needs a predicate made for it, with each table classed (§3, "What may be absorbed"). (9) A successor held without a pid was missing from the registry's fresh read, so Take over read it as released and could have signalled the viewer's process, and delete asked about the current id only; custody is in the fresh read, cannot be signalled, and every destructive action asks about every id it acts on (§2; §3, "Guards"). (10) An ignored summary of X still replaced Y's queued search job; the upsert answers that it ignored the summary and its caller stops (§3). (11) Phase 2 wrote Y's birth time on the row and would have made an earlier fork the family's original; the family's root and birth time are the conversation's (§3, "The family"). (12) A fork or side thread in phase 1 named Y, which has no transcript; they name the described transcript (§3). (13) The sheet's panel showed one sheet for an app session that can now have two; each line opens the sheet its item came from (§6).
   - *The reader.* (14) The host supplied `process.exited` at the seam; a follower counts its conversation as run while its successor is, by the registry's own pair and by the binding's `runsAs` (§4). (15) M3's proof of equal ids covered `session.started`, which is keyed by engine id; it now covers the uuid-derived history and asserts the new start apart. (16) A host started cold binds through `fs.scan`'s `known`, which carried nothing of the chain; a `known` entry carries what a binding does (§4).
   - *M0.* (17) A11 could not pass in M0, which may not touch `src/`; it has two halves, the second M1's. (18) M0 commits the rig first; the late-row stop compares transcript-bearing rows by uuid after a stated point; which session is live is decided by a unique prompt; missing evidence is inconclusive.
   - *Other machines.* (19) The viewer seals the listing's id and the endpoint reads it, so an endpoint that kept the listing under the first id could not deliver to the successor. §7 is redesigned: the listing stays the engine's, a capable viewer keeps the address and names the running session on the wire, any other viewer sees today's behaviour.
6. **2026-12-01, the author, from finding 9's second half.** A live holder of the old id is more than a veto on deletion: it means someone resumed X after the move, and X's later turns would be ignored as a superseded transcript's. Design §3 adds "A superseded session that runs again is its own session again", with X's last summary kept in its entry so the row can be made at once. For a MAWS that was not running when X was resumed, Design §1 counts a `continued-in` row only while it is the transcript's last word. Together they replace what had been M0's fourth stop condition (the terminal live on X again); that case is now designed for, and M0's questions 4, 9 and 10 inform it.

## Outcomes & Retrospective

Pending: written at the finish, after the whole-branch review.
